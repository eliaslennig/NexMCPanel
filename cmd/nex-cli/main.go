// nex-cli is a small administrative command-line client for the NEX API.
package main

import (
	"bytes"
	"encoding/json"
	"flag"
	"fmt"
	"io"
	"net/http"
	"os"
	"time"
)

func main() {
	apiURL := flag.String("api", envOr("NEX_API_URL", "http://localhost:8080"), "NEX API base URL")
	token := flag.String("token", envOr("NEX_TOKEN", ""), "API token (nx_...) or leave empty for cookie auth")
	flag.Parse()

	args := flag.Args()
	if len(args) == 0 {
		usage()
		os.Exit(2)
	}

	var method, path string
	switch args[0] {
	case "health":
		method, path = http.MethodGet, "/api/v1/health"
	case "servers":
		method, path = http.MethodGet, "/api/v1/servers"
	case "nodes":
		method, path = http.MethodGet, "/api/v1/nodes"
	case "jobs":
		method, path = http.MethodGet, "/api/v1/jobs"
	case "templates":
		method, path = http.MethodGet, "/api/v1/templates"
	default:
		fmt.Fprintf(os.Stderr, "unknown command %q\n", args[0])
		usage()
		os.Exit(2)
	}

	req, err := http.NewRequest(method, *apiURL+path, nil)
	if err != nil {
		fatal(err)
	}
	if *token != "" {
		req.Header.Set("Authorization", "Bearer "+*token)
	}
	client := &http.Client{Timeout: 15 * time.Second}
	resp, err := client.Do(req)
	if err != nil {
		fatal(err)
	}
	defer resp.Body.Close()
	body, _ := io.ReadAll(resp.Body)
	var pretty bytes.Buffer
	if json.Indent(&pretty, body, "", "  ") == nil {
		fmt.Println(pretty.String())
	} else {
		fmt.Println(string(body))
	}
	if resp.StatusCode >= 400 {
		os.Exit(1)
	}
}

func usage() {
	fmt.Fprintln(os.Stderr, `nex-cli — NEX command line client

Usage: nex-cli [flags] <command>

Commands:
  health      API health check
  servers     List game servers
  nodes       List nodes
  jobs        List recent jobs
  templates   List install templates

Flags:
  -api URL    API base URL (default http://localhost:8080)
  -token T    API token`)
}

func fatal(err error) {
	fmt.Fprintln(os.Stderr, "nex-cli:", err)
	os.Exit(1)
}

func envOr(k, def string) string {
	if v := os.Getenv(k); v != "" {
		return v
	}
	return def
}
