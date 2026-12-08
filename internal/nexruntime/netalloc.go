package nexruntime

// Container networking: each container gets its own network namespace
// (created via `ip netns`), a /30 veth pair from 10.89.0.0/16, a default
// route through the host side, outbound MASQUERADE, and DNAT rules for
// every published port (PREROUTING for external traffic, OUTPUT for
// host-local hairpin so `localhost:<port>` still reaches the server).
//
// Allocations persist in <root>/netalloc.json so restarts and agent
// reboots re-use the same IPs and re-create rules idempotently.

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"sync"

	"github.com/eliaslennig/NexMCPanel/internal/runtime"
)

const (
	netnsRunDir   = "/var/run/netns"
	netAllocFile = "netalloc.json"
	// 16 third-octets * 64 fourth-octet slots of /30 = 1024 containers.
	netMaxIndex = 16 * 64
)

type portAlloc struct {
	Proto     string `json:"proto"` // tcp|udp
	Host      int    `json:"host"`
	Container int    `json:"container"`
}

type netAlloc struct {
	Index       int         `json:"index"`
	ContainerIP string      `json:"container_ip"`
	HostIP      string      `json:"host_ip"`
	Netns       string      `json:"netns"`
	Ports       []portAlloc `json:"ports,omitempty"`
}

// ifaces derives the interface names from the allocation index. IFNAMSIZ
// is 16 — container names ("nex-"+12 hex) are far too long, so names are
// index-based: host side "nv<i>", container side "nvp<i>".
func (a *netAlloc) ifaces() (veth, peer string) {
	return fmt.Sprintf("nv%d", a.Index), fmt.Sprintf("nvp%d", a.Index)
}

var (
	netAllocMu sync.Mutex
)

// netAllocPath returns the allocation database file.
func (d *DriverImpl) netAllocPath() string {
	return filepath.Join(d.root, netAllocFile)
}

// loadNetAllocs reads the allocation db; missing file = empty.
func (d *DriverImpl) loadNetAllocs() (map[string]*netAlloc, error) {
	b, err := os.ReadFile(d.netAllocPath())
	if err != nil {
		if os.IsNotExist(err) {
			return map[string]*netAlloc{}, nil
		}
		return nil, err
	}
	var m map[string]*netAlloc
	if err := json.Unmarshal(b, &m); err != nil {
		return nil, err
	}
	if m == nil {
		m = map[string]*netAlloc{}
	}
	return m, nil
}

func (d *DriverImpl) saveNetAllocs(m map[string]*netAlloc) error {
	b, err := json.MarshalIndent(m, "", "  ")
	if err != nil {
		return err
	}
	tmp := d.netAllocPath() + ".tmp"
	if err := os.WriteFile(tmp, b, 0o644); err != nil {
		return err
	}
	return os.Rename(tmp, d.netAllocPath())
}

// netIP derives host/container IPs for allocation index i.
// index i → 10.89.(i/64).((i%64)*4 + {0,1,2})/30: net .0, host .1, ctr .2.
func netIPs(i int) (netIP, hostIP, ctrIP string) {
	third := i / 64
	fourth := (i % 64) * 4
	base := fmt.Sprintf("10.89.%d.%d", third, fourth)
	return base, base[:len(base)-1] + "1", base[:len(base)-1] + "2"
}

// ip runs an ip(8) command, returning combined output on failure.
func ip(args ...string) error {
	cmd := exec.Command("ip", args...)
	out, err := cmd.CombinedOutput()
	if err != nil {
		return fmt.Errorf("ip %s: %w: %s", strings.Join(args, " "), err, strings.TrimSpace(string(out)))
	}
	return nil
}

// ipt runs an iptables command in the given table.
func ipt(table string, args ...string) error {
	full := append([]string{"-t", table}, args...)
	cmd := exec.Command("iptables", full...)
	out, err := cmd.CombinedOutput()
	if err != nil {
		return fmt.Errorf("iptables %s: %w: %s", strings.Join(full, " "), err, strings.TrimSpace(string(out)))
	}
	return nil
}

// iptEnsure adds an iptables rule only if it isn't already present (-C check).
func iptEnsure(table, chain string, rule ...string) error {
	if err := ipt(table, append([]string{"-C", chain}, rule...)...); err == nil {
		return nil // already exists
	}
	return ipt(table, append([]string{"-A", chain}, rule...)...)
}

// iptDel removes an iptables rule, ignoring "rule not found".
func iptDel(table, chain string, rule ...string) {
	_ = ipt(table, append([]string{"-D", chain}, rule...)...)
}

// publishedPorts expands a spec into the full port list to publish.
func publishedPorts(spec *runtime.Spec) []portAlloc {
	var out []portAlloc
	for host, ctr := range spec.Ports {
		out = append(out, portAlloc{Proto: "tcp", Host: host, Container: ctr})
	}
	for _, p := range spec.UDPPorts {
		out = append(out, portAlloc{Proto: "udp", Host: p, Container: p})
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].Proto != out[j].Proto {
			return out[i].Proto < out[j].Proto
		}
		return out[i].Host < out[j].Host
	})
	return out
}

func portKey(p portAlloc) string {
	return p.Proto + ":" + strconv.Itoa(p.Host) + ":" + strconv.Itoa(p.Container)
}

// portInUse reports whether the host already listens on port/proto by
// scanning /proc/net/{tcp,tcp6,udp,udp6} — catches services iptables
// would otherwise silently shadow via DNAT.
func portInUse(port int, proto string) bool {
	files := []string{"/proc/net/tcp", "/proc/net/tcp6"}
	if proto == "udp" {
		files = []string{"/proc/net/udp", "/proc/net/udp6"}
	}
	want := fmt.Sprintf(":%04X", port)
	for _, f := range files {
		b, err := os.ReadFile(f)
		if err != nil {
			continue
		}
		for _, line := range strings.Split(string(b), "\n")[1:] {
			fields := strings.Fields(line)
			if len(fields) < 4 {
				continue
			}
			// local_address is field 1; st==0A is LISTEN (07 for udp).
			if strings.HasSuffix(fields[1], want) && (fields[3] == "0A" || (proto == "udp" && fields[3] == "07")) {
				return true
			}
		}
	}
	return false
}

// ensureNetwork creates (idempotently) the container's netns, veth pair,
// addressing, routes and iptables rules. Called by Start before the shim
// spawns `runc run`, which joins the namespace via its path.
func (d *DriverImpl) ensureNetwork(ctx context.Context, name string, ports []portAlloc) error {
	netAllocMu.Lock()
	defer netAllocMu.Unlock()

	allocs, err := d.loadNetAllocs()
	if err != nil {
		return fmt.Errorf("netalloc load: %w", err)
	}
	a, ok := allocs[name]
	var oldPorts []portAlloc
	if ok {
		oldPorts = a.Ports
	}
	if !ok {
		// Allocate the lowest free /30 index.
		used := map[int]bool{}
		for _, x := range allocs {
			used[x.Index] = true
		}
		idx := -1
		for i := 0; i < netMaxIndex; i++ {
			if !used[i] {
				idx = i
				break
			}
		}
		if idx < 0 {
			return fmt.Errorf("no free container network slots (%d max)", netMaxIndex)
		}
		_, hostIP, ctrIP := netIPs(idx)
		a = &netAlloc{
			Index: idx, ContainerIP: ctrIP, HostIP: hostIP,
			Netns: netnsRunDir + "/nex-" + name,
			Ports: ports,
		}
		allocs[name] = a
		if err := d.saveNetAllocs(allocs); err != nil {
			return err
		}
	} else {
		// Keep stored ports in sync with the current spec (ports may have
		// changed in the panel between restarts); stale DNAT rules for
		// removed ports are cleaned up below.
		a.Ports = ports
	}

	// Reject port conflicts against other containers and host listeners.
	for _, p := range a.Ports {
		for other, oa := range allocs {
			if other == name {
				continue
			}
			for _, op := range oa.Ports {
				if op.Proto == p.Proto && op.Host == p.Host {
					return fmt.Errorf("port %d/%s already allocated to container %s", p.Host, p.Proto, other)
				}
			}
		}
		if portInUse(p.Host, p.Proto) {
			return fmt.Errorf("host port %d/%s already in use", p.Host, p.Proto)
		}
	}

	// ip_forward must be on for DNAT/MASQUERADE to work.
	if b, err := os.ReadFile("/proc/sys/net/ipv4/ip_forward"); err != nil || strings.TrimSpace(string(b)) != "1" {
		_ = exec.Command("sysctl", "-w", "net.ipv4.ip_forward=1").Run()
	}

	ns := "nex-" + name
	if a.Netns == "" {
		a.Netns = netnsRunDir + "/" + ns
	}
	// 1. Network namespace (persistent named ns; survives agent restarts).
	if _, err := os.Stat(a.Netns); os.IsNotExist(err) {
		if err := ip("netns", "add", ns); err != nil {
			return fmt.Errorf("netns add: %w", err)
		}
	}
	// /var/run is a symlink to /run on Debian/Ubuntu; if iproute2 created
	// a real /var/run/netns dir while only /run/netns has the bind mount,
	// reconcile so the spec's namespace path resolves.
	if _, err := os.Stat(netnsRunDir + "/" + ns); err != nil {
		if _, err2 := os.Stat("/run/netns/" + ns); err2 == nil {
			_ = os.Symlink("/run/netns", netnsRunDir)
		}
	}

	veth, peer := a.ifaces()

	// 2. veth pair: host end stays, peer moves into the container ns.
	if err := ip("link", "show", veth); err != nil {
		if err := ip("link", "add", veth, "type", "veth", "peer", "name", peer); err != nil {
			return fmt.Errorf("veth create: %w", err)
		}
		if err := ip("link", "set", peer, "netns", ns); err != nil {
			return fmt.Errorf("veth move: %w", err)
		}
	}

	// 3. Host side addressing.
	if err := ip("addr", "replace", a.HostIP+"/30", "dev", veth); err != nil {
		return fmt.Errorf("host addr: %w", err)
	}
	if err := ip("link", "set", veth, "up"); err != nil {
		return fmt.Errorf("host link up: %w", err)
	}

	// 4. Container side addressing + default route via host veth IP.
	nsExec := func(args ...string) error {
		return ip(append([]string{"netns", "exec", ns}, args...)...)
	}
	if err := nsExec("ip", "addr", "replace", a.ContainerIP+"/30", "dev", peer); err != nil {
		return fmt.Errorf("container addr: %w", err)
	}
	if err := nsExec("ip", "link", "set", peer, "up"); err != nil {
		return fmt.Errorf("container link up: %w", err)
	}
	if err := nsExec("ip", "link", "set", "lo", "up"); err != nil {
		return fmt.Errorf("container lo up: %w", err)
	}
	if err := nsExec("ip", "route", "replace", "default", "via", a.HostIP); err != nil {
		return fmt.Errorf("container route: %w", err)
	}

	// 5. iptables: outbound masquerade + inbound DNAT per published port.
	subnet := a.ContainerIP + "/32"
	if err := iptEnsure("nat", "POSTROUTING", "-s", subnet, "-j", "MASQUERADE"); err != nil {
		return fmt.Errorf("iptables masquerade: %w", err)
	}
	for _, p := range a.Ports {
		dnat := []string{"-p", p.Proto, "--dport", strconv.Itoa(p.Host), "-j", "DNAT", "--to-destination", fmt.Sprintf("%s:%d", a.ContainerIP, p.Container)}
		// PREROUTING: external + other containers' traffic.
		if err := iptEnsure("nat", "PREROUTING", dnat...); err != nil {
			return fmt.Errorf("iptables dnat prerouting %d/%s: %w", p.Host, p.Proto, err)
		}
		// OUTPUT + -o lo: host-local clients (127.0.0.1 AND the host's own
		// LAN IP both egress lo) hitting <host>:<port> get DNAT'd into the
		// container — preserves the "localhost reaches the game" UX.
		outRule := []string{"-o", "lo", "-p", p.Proto, "--dport", strconv.Itoa(p.Host), "-j", "DNAT", "--to-destination", fmt.Sprintf("%s:%d", a.ContainerIP, p.Container)}
		if err := iptEnsure("nat", "OUTPUT", outRule...); err != nil {
			return fmt.Errorf("iptables dnat output %d/%s: %w", p.Host, p.Proto, err)
		}
	}
	// FORWARD: allow new connections to the container and return traffic.
	if err := iptEnsure("filter", "FORWARD", "-d", subnet, "-j", "ACCEPT"); err != nil {
		return fmt.Errorf("iptables forward in: %w", err)
	}
	if err := iptEnsure("filter", "FORWARD", "-s", subnet, "-j", "ACCEPT"); err != nil {
		return fmt.Errorf("iptables forward out: %w", err)
	}

	// Remove DNAT rules for ports no longer published (spec changed).
	current := map[string]bool{}
	for _, p := range a.Ports {
		current[portKey(p)] = true
	}
	for _, op := range oldPorts {
		if current[portKey(op)] {
			continue
		}
		dnat := []string{"-p", op.Proto, "--dport", strconv.Itoa(op.Host), "-j", "DNAT", "--to-destination", fmt.Sprintf("%s:%d", a.ContainerIP, op.Container)}
		iptDel("nat", "PREROUTING", dnat...)
		iptDel("nat", "OUTPUT", append([]string{"-o", "lo"}, dnat...)...)
	}

	if err := d.saveNetAllocs(allocs); err != nil {
		return err
	}
	return nil
}

// teardownNetwork removes iptables rules, the veth pair and the netns,
// then frees the allocation. Called by Remove.
func (d *DriverImpl) teardownNetwork(ctx context.Context, name string) {
	netAllocMu.Lock()
	defer netAllocMu.Unlock()

	allocs, err := d.loadNetAllocs()
	if err != nil {
		return
	}
	a, ok := allocs[name]
	if !ok {
		return
	}
	subnet := a.ContainerIP + "/32"
	veth, _ := a.ifaces()
	// iptables cleanup (same rule shapes as ensureNetwork).
	iptDel("nat", "POSTROUTING", "-s", subnet, "-j", "MASQUERADE")
	for _, p := range a.Ports {
		dnat := []string{"-p", p.Proto, "--dport", strconv.Itoa(p.Host), "-j", "DNAT", "--to-destination", fmt.Sprintf("%s:%d", a.ContainerIP, p.Container)}
		iptDel("nat", "PREROUTING", dnat...)
		iptDel("nat", "OUTPUT", append([]string{"-o", "lo"}, dnat...)...)
	}
	iptDel("filter", "FORWARD", "-d", subnet, "-j", "ACCEPT")
	iptDel("filter", "FORWARD", "-s", subnet, "-j", "ACCEPT")

	_ = ip("link", "del", veth)
	_ = ip("netns", "del", "nex-"+name)

	delete(allocs, name)
	_ = d.saveNetAllocs(allocs)
}

// EnsureIPForward is a best-effort sysctl at agent startup; ensureNetwork
// also self-heals it per start.
func EnsureIPForward() {
	if b, err := os.ReadFile("/proc/sys/net/ipv4/ip_forward"); err == nil && strings.TrimSpace(string(b)) == "1" {
		return
	}
	_ = exec.Command("sysctl", "-w", "net.ipv4.ip_forward=1").Run()
}

// hostPortListeners returns "tcp:25565" style entries for conflict checks
// done at the API layer if needed later.
func hostPortListeners() (map[string]bool, error) {
	out := map[string]bool{}
	for proto, files := range map[string][]string{
		"tcp": {"/proc/net/tcp", "/proc/net/tcp6"},
		"udp": {"/proc/net/udp", "/proc/net/udp6"},
	} {
		for _, f := range files {
			b, err := os.ReadFile(f)
			if err != nil {
				continue
			}
			for _, line := range strings.Split(string(b), "\n")[1:] {
				fields := strings.Fields(line)
				if len(fields) < 4 || (fields[3] != "0A" && !(proto == "udp" && fields[3] == "07")) {
					continue
				}
				if idx := strings.LastIndex(fields[1], ":"); idx >= 0 {
					if p, err := strconv.ParseUint(fields[1][idx+1:], 16, 16); err == nil {
						out[fmt.Sprintf("%s:%d", proto, p)] = true
					}
				}
			}
		}
	}
	return out, nil
}
