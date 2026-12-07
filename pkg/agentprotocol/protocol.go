// Package agentprotocol defines the wire protocol between the NEX control
// plane (nex-api) and node agents (nex-agent).
//
// Transport: a single outbound WebSocket from the agent to
// wss://<panel>/api/v1/agent/connect, authenticated with the node token.
// All messages are JSON text frames with a "type" discriminator.
package agentprotocol

import "encoding/json"

// Message types sent by the agent to the API.
const (
	MsgHello        = "hello"         // agent -> api: registration/capabilities
	MsgHeartbeat    = "heartbeat"     // agent -> api: periodic health metrics
	MsgJobResult    = "job_result"    // agent -> api: terminal job status
	MsgJobProgress  = "job_progress"  // agent -> api: progress update
	MsgLogLine      = "log"           // agent -> api: server console output line
	MsgServerStatus = "server_status" // agent -> api: observed container state
	MsgFSResult     = "fs_result"     // agent -> api: response to fs request
	MsgPong         = "pong"
)

// Message types sent by the API to the agent.
const (
	MsgJob          = "job"   // api -> agent: execute a lifecycle/maintenance job
	MsgFSRequest    = "fs"    // api -> agent: file operation on a server dir
	MsgConsoleInput = "stdin" // api -> agent: write a line to server stdin
	MsgPing         = "ping"
)

// Envelope is the common frame. Payload is decoded per Type.
type Envelope struct {
	Type    string          `json:"type"`
	ID      string          `json:"id,omitempty"` // correlation id for request/response
	Payload json.RawMessage `json:"payload,omitempty"`
}

// Hello is sent once after connect (and on reconnect).
type Hello struct {
	NodeID      string   `json:"node_id"`
	AgentVer    string   `json:"agent_version"`
	OS          string   `json:"os"`
	Arch        string   `json:"arch"`
	Hostname    string   `json:"hostname"`
	CPUCores    int      `json:"cpu_cores"`
	MemoryBytes int64    `json:"memory_bytes"`
	DiskBytes   int64    `json:"disk_bytes"`
	DiskUsed    int64    `json:"disk_used_bytes"`
	Games       []string `json:"games"`
}

// Heartbeat is sent every ~15s.
type Heartbeat struct {
	CPUPercent  float64      `json:"cpu_percent"`
	MemoryBytes int64        `json:"memory_bytes"`
	MemoryUsed  int64        `json:"memory_used_bytes"`
	DiskBytes   int64        `json:"disk_bytes"`
	DiskUsed    int64        `json:"disk_used_bytes"`
	LoadAvg1    float64      `json:"load_avg_1"`
	Servers     []ServerStat `json:"servers"`
}

// ServerStat is per-server resource usage reported by the agent.
type ServerStat struct {
	ServerID      string  `json:"server_id"`
	ContainerID   string  `json:"container_id,omitempty"`
	Status        string  `json:"status"`
	CPUPercent    float64 `json:"cpu_percent"`
	MemoryBytes   int64   `json:"memory_bytes"`
	MemoryUsed    int64   `json:"memory_used_bytes"`
	DiskUsedBytes int64   `json:"disk_used_bytes,omitempty"`
}

// Job is dispatched to the agent for execution.
type Job struct {
	ID       string `json:"id"`
	Type     string `json:"type"` // e.g. server.install, server.start, backup.create
	ServerID string `json:"server_id,omitempty"`
	Attempt  int    `json:"attempt"`
	// Server carries the server row snapshot needed to execute the job.
	Server *ServerSpec `json:"server,omitempty"`
	// Params are job-type specific validated arguments.
	Params map[string]string `json:"params,omitempty"`
	// BackupID links backup jobs to their backup row.
	BackupID string `json:"backup_id,omitempty"`
}

// InstallStep is one validated installation action from a template.
// Only whitelisted step types are permitted; steps never contain shell code.
type InstallStep struct {
	Type    string   `json:"type"`              // minecraft_java | paper | folia | velocity | waterfall | travertine | purpur | fabric | forge | neoforge | spigot | quilt | bungeecord | java_container | download | write_file | mkdir
	Version string   `json:"version,omitempty"` // minecraft_*: MC version or "latest"
	URL     string   `json:"url,omitempty"`     // download: https URL
	Dest    string   `json:"dest,omitempty"`    // download: filename relative to server dir
	Path    string   `json:"path,omitempty"`    // write_file/mkdir: relative path
	Content string   `json:"content,omitempty"` // write_file: literal content
	Image   string   `json:"image,omitempty"`   // java_container: container image
	Jar     string   `json:"jar,omitempty"`     // java_container: jar filename inside server dir
	Args    []string `json:"args,omitempty"`    // java_container: arguments after the jar
}

// ServerSpec is the runtime view of a game server row.
type ServerSpec struct {
	ID           string            `json:"id"`
	Name         string            `json:"name"`
	Game         string            `json:"game"`
	Version      string            `json:"version"`
	TemplateID   string            `json:"template_id,omitempty"`
	MemoryMB     int               `json:"memory_mb"`
	MemoryMinMB  int               `json:"memory_min_mb,omitempty"`
	CPUPercent   int               `json:"cpu_percent"`
	DiskMB       int               `json:"disk_mb"`
	Ports        []int             `json:"ports"`
	Env          map[string]string `json:"env"`
	Startup      string            `json:"startup"`
	Image        string            `json:"image"`
	Dir          string            `json:"dir"` // absolute host path for server data
	ContainerID  string            `json:"container_id,omitempty"`
	InstallSteps []InstallStep     `json:"install_steps,omitempty"`
	WorkDir      string            `json:"work_dir,omitempty"`  // in-container path, default /data
	UDPPorts     []int             `json:"udp_ports,omitempty"` // UDP ports to publish (host==container)
}

// JobResult reports terminal job state.
type JobResult struct {
	JobID       string `json:"job_id"`
	Success     bool   `json:"success"`
	Error       string `json:"error,omitempty"`
	ContainerID string `json:"container_id,omitempty"`
	// Data carries job-type specific result fields (e.g. backup size/checksum).
	Data json.RawMessage `json:"data,omitempty"`
}

// JobProgress reports progress percentage for long jobs.
type JobProgress struct {
	JobID    string `json:"job_id"`
	Progress int    `json:"progress"`
	Message  string `json:"message,omitempty"`
}

// LogLine is one console output line from a running server.
type LogLine struct {
	ServerID string `json:"server_id"`
	Line     string `json:"line"`
	Stream   string `json:"stream"` // stdout | stderr
}

// ServerStatusChange reports an observed container state transition.
type ServerStatusChange struct {
	ServerID    string `json:"server_id"`
	Status      string `json:"status"` // installing|starting|running|stopping|stopped|crashed|error
	ContainerID string `json:"container_id,omitempty"`
	ExitCode    int    `json:"exit_code,omitempty"`
}

// FSRequest asks the agent to perform a file operation under a server dir.
type FSRequest struct {
	ID       string `json:"id"` // must match Envelope.ID
	ServerID string `json:"server_id"`
	Op       string `json:"op"`                // list|read|write|delete|mkdir|rename|stat|upload_begin...
	Path     string `json:"path"`              // relative to server dir
	Content  string `json:"content,omitempty"` // base64 for write/upload
	NewPath  string `json:"new_path,omitempty"`
	Offset   int64  `json:"offset,omitempty"`
	Size     int64  `json:"size,omitempty"`
	// Pattern is the case-insensitive name filter for op "search".
	Pattern string `json:"pattern,omitempty"`
	// Dir optionally pins the absolute server directory (set by the API).
	Dir string `json:"dir,omitempty"`
}

// FSResult is the agent's response to an FSRequest.
type FSResult struct {
	ID       string    `json:"id"`
	OK       bool      `json:"ok"`
	Error    string    `json:"error,omitempty"`
	Entries  []FSEntry `json:"entries,omitempty"`
	Content  string    `json:"content,omitempty"` // base64
	Size     int64     `json:"size,omitempty"`
	IsDir    bool      `json:"is_dir,omitempty"`
	Modified int64     `json:"modified,omitempty"` // unix seconds
}

// FSEntry describes one directory entry.
type FSEntry struct {
	Name     string `json:"name"`
	IsDir    bool   `json:"is_dir"`
	Size     int64  `json:"size"`
	Modified int64  `json:"modified"`
}

// Stdin writes a command line to a server's console.
type Stdin struct {
	ServerID string `json:"server_id"`
	Line     string `json:"line"`
}

// Ping/Pong keepalive.
type Ping struct {
	TS int64 `json:"ts"`
}
type Pong struct {
	TS int64 `json:"ts"`
}

// Encode wraps payload in an envelope.
func Encode(msgType, id string, payload any) ([]byte, error) {
	raw, err := json.Marshal(payload)
	if err != nil {
		return nil, err
	}
	return json.Marshal(Envelope{Type: msgType, ID: id, Payload: raw})
}

// Decode parses an envelope and unmarshals its payload into out (if non-nil).
func Decode(data []byte, out any) (Envelope, error) {
	var env Envelope
	if err := json.Unmarshal(data, &env); err != nil {
		return env, err
	}
	if out != nil && len(env.Payload) > 0 {
		if err := json.Unmarshal(env.Payload, out); err != nil {
			return env, err
		}
	}
	return env, nil
}
