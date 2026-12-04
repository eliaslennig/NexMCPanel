package agent

import (
	"os"
	"runtime"
	"strconv"
	"strings"
	"time"
)

// Metrics samples host resource usage. On Linux it reads /proc; disk stats
// come from a platform-specific statfs implementation.
type Metrics struct {
	CPUPercent  float64
	MemoryBytes int64
	MemoryUsed  int64
	DiskBytes   int64
	DiskUsed    int64
	LoadAvg1    float64
}

type sampler struct {
	prevCPU  uint64
	prevIdle uint64
	prevTime time.Time
}

func newSampler() *sampler { return &sampler{} }

// Sample returns current host metrics; CPU percent is computed between calls.
func (s *sampler) Sample(dataDir string) Metrics {
	m := Metrics{MemoryBytes: totalMemory(), MemoryUsed: usedMemory(), LoadAvg1: loadAvg()}
	m.DiskBytes, m.DiskUsed = diskUsage(dataDir)
	m.CPUPercent = s.cpuPercent()
	return m
}

func totalMemory() int64 {
	if runtime.GOOS != "linux" {
		return 0
	}
	if b, err := os.ReadFile("/proc/meminfo"); err == nil {
		for _, line := range strings.Split(string(b), "\n") {
			if strings.HasPrefix(line, "MemTotal:") {
				fields := strings.Fields(line)
				if len(fields) >= 2 {
					kb, _ := strconv.ParseInt(fields[1], 10, 64)
					return kb * 1024
				}
			}
		}
	}
	return 0
}

func usedMemory() int64 {
	if runtime.GOOS != "linux" {
		return 0
	}
	var total, avail int64
	if b, err := os.ReadFile("/proc/meminfo"); err == nil {
		for _, line := range strings.Split(string(b), "\n") {
			fields := strings.Fields(line)
			if len(fields) < 2 {
				continue
			}
			kb, _ := strconv.ParseInt(fields[1], 10, 64)
			switch fields[0] {
			case "MemTotal:":
				total = kb * 1024
			case "MemAvailable:":
				avail = kb * 1024
			}
		}
		if total > 0 && avail >= 0 {
			return total - avail
		}
	}
	return 0
}

func loadAvg() float64 {
	if runtime.GOOS != "linux" {
		return 0
	}
	b, err := os.ReadFile("/proc/loadavg")
	if err != nil {
		return 0
	}
	fields := strings.Fields(string(b))
	if len(fields) == 0 {
		return 0
	}
	v, _ := strconv.ParseFloat(fields[0], 64)
	return v
}

func (s *sampler) cpuPercent() float64 {
	if runtime.GOOS != "linux" {
		return 0
	}
	b, err := os.ReadFile("/proc/stat")
	if err != nil {
		return 0
	}
	for _, line := range strings.Split(string(b), "\n") {
		if !strings.HasPrefix(line, "cpu ") {
			continue
		}
		fields := strings.Fields(line)[1:]
		var vals [8]uint64
		for i := 0; i < 8 && i < len(fields); i++ {
			vals[i], _ = strconv.ParseUint(fields[i], 10, 64)
		}
		total := vals[0] + vals[1] + vals[2] + vals[3] + vals[4] + vals[5] + vals[6] + vals[7]
		idleAll := vals[3] + vals[4]
		now := time.Now()
		if s.prevTime.IsZero() {
			s.prevCPU, s.prevIdle, s.prevTime = total, idleAll, now
			return 0
		}
		dTotal := total - s.prevCPU
		dIdle := idleAll - s.prevIdle
		s.prevCPU, s.prevIdle, s.prevTime = total, idleAll, now
		if dTotal == 0 {
			return 0
		}
		return float64(dTotal-dIdle) / float64(dTotal) * 100.0
	}
	return 0
}
