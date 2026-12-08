import { Link } from 'react-router-dom';
import { PageHero } from '../components/ui';

interface Fv { lines?: { dot: string; text: string; right?: string; strong?: boolean }[]; metrics?: { label: string; value: string; warn?: boolean }[]; bars?: { pct: number; warn?: boolean }[]; foot?: { dot: string; text: string } }

function Visual({ v }: { v: Fv }) {
  return (
    <div className="feat-visual">
      {v.lines?.map((l, i) => (
        <div className="fv-line" key={i}>
          <span className="dot" style={{ background: l.dot }}></span>
          <span style={l.strong ? { color: 'var(--text)' } : undefined}>{l.text}</span>
          {l.right && <span style={{ marginLeft: 'auto', color: l.right.includes('latest') || l.right.includes('verified') ? 'var(--ok)' : l.right.includes('update') ? 'var(--warn)' : 'var(--faint)' }}>{l.right}</span>}
        </div>
      ))}
      {v.metrics?.map((m, i) => (
        <div key={i}>
          <div className="fv-metric"><span>{m.label}</span><span style={m.warn ? { color: 'var(--warn)' } : m.value.includes('verified') || m.value.includes('latest') ? { color: 'var(--ok)' } : undefined}>{m.value}</span></div>
          {v.bars?.[i] && <div className="fv-bar"><i style={{ width: `${v.bars[i].pct}%`, ...(v.bars[i].warn ? { background: 'linear-gradient(90deg,#7a4b12,var(--warn))' } : {}) }}></i></div>}
        </div>
      ))}
      {v.foot && (
        <div className="fv-line" style={{ marginTop: 6 }}>
          <span className="dot" style={{ background: v.foot.dot }}></span>{v.foot.text}
        </div>
      )}
    </div>
  );
}

const rows: { id: string; num: string; title: string; body: string; items: string[]; flip?: boolean; v: Fv }[] = [
  {
    id: 'console', num: '01 / CONSOLE', title: 'Live console that feels like the real thing',
    body: 'Watch your server boot, chat and crash in real time. Minecraft color codes and ANSI output render properly, commands go straight to stdin, and history is preserved across reconnects.',
    items: ['Error, chat and server log filters', 'Quick commands: say, op, whitelist, save-all', 'Offline-aware: shows "server offline" instead of stale logs'],
    v: { lines: [
      { dot: 'var(--ok)', text: '[12:04:31] Done (3.2s)! For help, type "help"' },
      { dot: 'var(--accent)', text: '<Steve> anyone at spawn?' },
      { dot: 'var(--warn)', text: '[Server] Steve joined the game' },
      { dot: 'var(--accent)', text: '> say Server restarts in 5 minutes' },
      { dot: 'var(--ok)', text: '[Server] Server restarts in 5 minutes' },
    ]},
  },
  {
    id: 'files', num: '02 / FILES', title: "A file manager that doesn't fight you", flip: true,
    body: 'Browse, edit, upload and download inside the server directory. Drag and drop whole folders for world imports, search recursively through thousands of files, and select multiple entries for batch operations.',
    items: ['Recursive filename search across the whole server', 'Folder upload with parallel workers and progress', 'Deep-linkable paths: every folder has its own URL', 'Multi-select + recursive delete, new file/folder modal, inline editing'],
    v: { metrics: [
      { label: 'world/region/r.0.0.mca', value: '4.2 MB' },
      { label: 'plugins/LuckPerms.jar', value: '7.8 MB' },
      { label: 'plugins/', value: '8 items' },
    ], foot: { dot: 'var(--ok)', text: 'Upload complete: 42/42 files' } },
  },
  {
    id: 'plugins', num: '03 / PLUGINS', title: 'Plugin browser powered by Modrinth',
    body: 'Search Modrinth without leaving the panel, install plugins with one click and see exactly what\'s on your server. Update detection tells you when a newer version exists.',
    items: ['Live Modrinth search with version/game filtering', 'Installed-plugin list read straight from plugins/', 'Works for Paper, Spigot, Fabric and friends'],
    v: { lines: [
      { dot: 'var(--accent)', text: 'LuckPerms', right: 'v5.4.141' },
      { dot: 'var(--accent)', text: 'ViaVersion', right: 'latest' },
      { dot: 'var(--accent)', text: 'WorldEdit', right: 'update available' },
      { dot: 'var(--accent)', text: 'Vault', right: 'v1.7.3' },
    ]},
  },
  {
    id: 'backups', num: '04 / BACKUPS', title: 'Snapshots you can actually trust', flip: true,
    body: 'Real .tar.gz archives with SHA-256 checksums, created and restored through the panel. Schedule them, keep the last N, or back up world folders only.',
    items: ['Manual and scheduled backups (interval configurable)', 'World-only mode for fast world snapshots', 'Checksum verification on restore'],
    v: { metrics: [
      { label: 'backup-2026-12-06.tar.gz', value: 'verified' },
      { label: 'world-only snapshot', value: '1.9 GB' },
      { label: 'retention', value: 'keep last 7' },
    ], foot: { dot: 'var(--ok)', text: 'Next scheduled run: in 6h 12m' } },
  },
  {
    id: 'stats', num: '05 / STATS', title: 'Know what your servers are doing',
    body: 'Live CPU, RAM and disk per server with history sparklines, plus node-level metrics. The agent samples real container stats, not guesses.',
    items: ['CPU as percent of the whole node, not per-core confusion', 'RAM and disk usage polled every few seconds', 'History sparklines for spotting trends and leaks'],
    v: { metrics: [
      { label: 'CPU', value: '6.3%' },
      { label: 'RAM', value: '20.4 / 24 GB', warn: true },
      { label: 'Disk', value: '31.2 GB' },
    ], bars: [{ pct: 6 }, { pct: 85, warn: true }, { pct: 34 }] },
  },
  {
    id: 'nodes', num: '06 / NODES', title: 'One panel, every machine you own', flip: true,
    body: 'Add VPS, dedicated servers or home machines as nodes. Agents connect outbound over WebSocket, so nodes behind NAT work without port forwarding.',
    items: ['One-click node enrollment with ready-made install script', 'RAM overcommit protection per node', 'CPU auto-scales with allocated RAM on server creation'],
    v: { lines: [
      { dot: 'var(--ok)', text: 'node-fra-01 · online · 48 GB RAM' },
      { dot: 'var(--ok)', text: 'home-lab · online · 64 GB RAM' },
      { dot: 'var(--faint)', text: 'node-nyc-02 · offline · 32 GB RAM' },
    ], foot: { dot: 'var(--accent)', text: '3 servers running across 2 nodes' } },
  },
  {
    id: 'users', num: '07 / ACCESS', title: 'Share servers without sharing everything',
    body: 'Admins control the platform. Regular users only see the servers you assign them, with per-server roles from read-only viewer to full member.',
    items: ['Per-server roles: viewer, member, custom permissions', 'Server creation is admin-only', 'No public registration; admins create every account'],
    v: { lines: [
      { dot: 'var(--ok)', text: 'admin · full access' },
      { dot: 'var(--accent)', text: 'lena · CityBuild: member' },
      { dot: 'var(--accent)', text: 'max · CityBuild: viewer' },
      { dot: 'var(--faint)', text: 'guest42 · no server access' },
    ]},
  },
  {
    id: 'isolation', num: '08 / RUNTIME', title: 'NexRuntime: our own container runtime', flip: true,
    body: 'Game servers run on NexRuntime — a container runtime we built ourselves. Image pulls, the content store, overlay filesystems, lifecycle and supervision are all our code. No Docker, no containerd, no third-party daemon to babysit.',
    items: ['OCI images pulled into our own verified content store', 'Per-server CPU and memory caps via cgroups v2', 'User namespaces: container root maps to an unprivileged host uid', 'Dedicated network namespace per server with published ports via DNAT', 'Seccomp syscall filtering + dropped capabilities + no-new-privileges', 'Servers run as uid 1000 — never root'],
    v: { lines: [
      { dot: 'var(--ok)', text: 'nex-81b3ba64 · running · 2 GB / 100% CPU' },
      { dot: 'var(--ok)', text: 'nex-36495f72 · running · 20 GB / 500% CPU' },
      { dot: 'var(--faint)', text: 'nex-test-lobby · stopped' },
    ], foot: { dot: 'var(--accent)', text: 'nexruntime · own image store · runc exec · no docker' } },
  },
  {
    id: 'updates', num: '09 / UPDATES', title: 'Updates itself while you sleep',
    body: 'A background updater checks for new releases every two minutes, verifies SHA-256, keeps rollback backups and applies them automatically. Running game servers are gracefully stopped first and started again after — console and commands keep working.',
    items: ['Zero-touch updates: agent, panel and API in one pass', 'Graceful server drain before restarts, auto-restart after', 'Rollback backups on every component; manual override on the Updates page'],
    v: { lines: [
      { dot: 'var(--ok)', text: 'auto-update · checking every 1m' },
      { dot: 'var(--accent)', text: 'v0.2.17 → downloading artifacts…' },
      { dot: 'var(--warn)', text: 'stopping 2 game servers gracefully' },
      { dot: 'var(--ok)', text: 'applied · backups kept · servers restarting' },
    ], foot: { dot: 'var(--ok)', text: 'last check: just now · up to date' } },
  },
];

export default function Features() {
  return (
    <>
      <PageHero kicker="Features" title="Built for the people who run the servers"
        sub="Every feature exists because running a Minecraft community needs it. No billing, no enterprise bloat." />
      <section style={{ paddingTop: 20 }}>
        <div className="wrap" style={{ maxWidth: 960 }}>
          {rows.map((r, i) => (
            <div key={r.id} id={r.id} className={`feat-row reveal ${r.flip ? 'flip' : ''} ${['', 'd1', 'd2'][i % 3]}`}>
              <div className="feat-text">
                <div className="feat-num">{r.num}</div>
                <h2>{r.title}</h2>
                <p>{r.body}</p>
                <ul>{r.items.map((it) => <li key={it}>{it}</li>)}</ul>
              </div>
              <Visual v={r.v} />
            </div>
          ))}
        </div>
      </section>
      <section className="cta-band alt">
        <div className="wrap">
          <div className="cta-card reveal">
            <h2>Ready to run it?</h2>
            <p>One command installs the whole stack on Debian or Ubuntu.</p>
            <div className="hero-ctas">
              <Link className="btn btn-primary" to="/install">Install guide</Link>
              <a className="btn btn-ghost" href="https://github.com/eliaslennig/NexMCPanel" target="_blank" rel="noopener">GitHub</a>
            </div>
          </div>
        </div>
      </section>
    </>
  );
}
