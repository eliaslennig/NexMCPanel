package agentprotocol

import (
	"encoding/json"
	"testing"
)

func TestEncodeDecodeRoundtrip(t *testing.T) {
	spec := &ServerSpec{
		ID: "srv-1", Name: "test", Game: "minecraft_java", Version: "1.21.4",
		MemoryMB: 2048, Ports: []int{25565}, Env: map[string]string{"A": "b"},
		Startup: "java -jar server.jar", Image: "img", Dir: "/data/srv-1",
	}
	job := &Job{ID: "job-1", Type: "server.start", ServerID: "srv-1", Server: spec}

	data, err := Encode(MsgJob, job.ID, job)
	if err != nil {
		t.Fatal(err)
	}
	var decoded Job
	env, err := Decode(data, &decoded)
	if err != nil {
		t.Fatal(err)
	}
	if env.Type != MsgJob {
		t.Fatalf("type = %q", env.Type)
	}
	if decoded.Server == nil || decoded.Server.ID != "srv-1" {
		t.Fatal("server spec not decoded")
	}
	if decoded.Server.MemoryMB != 2048 {
		t.Fatalf("memory = %d", decoded.Server.MemoryMB)
	}
}

func TestDecodeUnknownTypeStillParses(t *testing.T) {
	data, _ := Encode("custom.thing", "", map[string]int{"x": 1})
	if _, err := Decode(data, nil); err != nil {
		t.Fatal(err)
	}
	var m map[string]int
	if _, err := Decode(data, &m); err != nil {
		t.Fatal(err)
	}
	if m["x"] != 1 {
		t.Fatal("payload mismatch")
	}
}

func TestJobResultData(t *testing.T) {
	res := JobResult{JobID: "j1", Success: true, Data: json.RawMessage(`{"size_bytes":42}`)}
	data, err := Encode(MsgJobResult, "", res)
	if err != nil {
		t.Fatal(err)
	}
	var out JobResult
	if _, err := Decode(data, &out); err != nil {
		t.Fatal(err)
	}
	if string(out.Data) != `{"size_bytes":42}` {
		t.Fatalf("data = %s", out.Data)
	}
}
