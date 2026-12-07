// Package nexruntime is NexMCPanel's own container runtime.
//
// It replaces the Docker CLI driver with a self-contained implementation:
// OCI images are pulled into our own content store, root filesystems are
// assembled with overlayfs, and containers are launched through runc using
// generated OCI runtime specs. A tiny per-container shim process (nex-shim)
// supervises runc so containers and their console/log plumbing survive
// agent restarts.
//
// Only two external pieces remain: the runc binary (the OCI runtime
// reference implementation, a single ~2MB executable) and the kernel
// itself. Everything above that — image storage, layer extraction,
// filesystem assembly, lifecycle state, console, stats — is our code.
package nexruntime
