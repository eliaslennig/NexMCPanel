import { PageHero } from '../components/ui';
import { DocsLayout } from '../components/DocsLayout';

export default function Development() {
  return (
    <>
      <PageHero kicker="Docs" title="Development" sub="Contributions welcome. The full dev guide lives in the repo." />
      <DocsLayout>
        <h2>Stack</h2>
        <table>
          <thead><tr><th>Component</th><th>Tech</th><th>Path</th></tr></thead>
          <tbody>
            <tr><td>Control plane</td><td>Go: REST API, WebSockets, auth, jobs</td><td><code>cmd/nex-api</code>, <code>internal/</code></td></tr>
            <tr><td>Node agent</td><td>Go: executes jobs via NexRuntime (own container runtime)</td><td><code>cmd/nex-agent</code>, <code>internal/nexruntime</code></td></tr>
            <tr><td>Container shim</td><td>Go: per-container supervisor (runc exec, console, logs)</td><td><code>cmd/nex-shim</code></td></tr>
            <tr><td>Scheduler</td><td>Go: persistent job dispatcher</td><td><code>cmd/nex-scheduler</code></td></tr>
            <tr><td>CLI</td><td>Go admin client</td><td><code>cmd/nex-cli</code></td></tr>
            <tr><td>Panel</td><td>React + TypeScript + Vite + Tailwind</td><td><code>apps/panel</code></td></tr>
            <tr><td>Site</td><td>React + TypeScript + Vite</td><td><code>apps/site</code></td></tr>
            <tr><td>Database</td><td>PostgreSQL, embedded migrations</td><td><code>migrations/</code></td></tr>
            <tr><td>Protocol</td><td>Shared agent wire format</td><td><code>pkg/agentprotocol</code></td></tr>
            <tr><td>API docs</td><td>OpenAPI spec</td><td><code>api/openapi.yaml</code></td></tr>
          </tbody>
        </table>

        <h2>Run locally</h2>
        <pre><code>{`# 1. PostgreSQL (any recent version)
createdb nex

# 2. API on :8080 (applies migrations automatically)
export NEX_DATABASE_URL=postgres://user:pass@localhost:5432/nex?sslmode=disable
go run ./cmd/nex-api

# 3. Panel dev server on :5173
cd apps/panel && npm install && npm run dev

# 4. Site dev server on :5174
cd apps/site && npm install && npm run dev`}</code></pre>
        <p>The first registered account becomes admin. Enroll a local node from <strong>Nodes &rarr; New node</strong> in the dev panel.</p>

        <h2>Test &amp; build</h2>
        <pre><code>{`go test ./...                                    # Go tests
cd apps/panel && npm run build                   # panel production build
cd apps/site && npm run build                    # site production build
for b in nex-api nex-agent nex-scheduler nex-cli; do
  CGO_ENABLED=0 GOOS=linux GOARCH=amd64 \\
    go build -trimpath -ldflags="-s -w" -o bin/$b ./cmd/$b
done`}</code></pre>

        <h2>Contributing</h2>
        <ul>
          <li>Open an issue first for bigger changes so we can align on approach.</li>
          <li>Match the existing code style; keep commits focused.</li>
          <li>The panel UI has 20+ locale files; new user-facing strings need keys in all of them (English fallback covers the rest).</li>
        </ul>
        <p>Full details: <a href="https://github.com/eliaslennig/NexMCPanel/blob/main/docs/development.md" target="_blank" rel="noopener">docs/development.md</a> and <a href="https://github.com/eliaslennig/NexMCPanel/blob/main/docs/architecture.md" target="_blank" rel="noopener">docs/architecture.md</a> in the repo.</p>
      </DocsLayout>
    </>
  );
}
