// Starts the branch's real backend in OIDC mode against the rig's Postgres and rootless
// kube-apiserver. No object storage: the guide does not touch Files, and leaving S3 out keeps
// the rig to what this proof needs.
// Run: UI=https://<pod-ip>:5173 node backend.mjs <AgentHub.Api.dll>
import { spawn } from 'node:child_process'
import fs from 'node:fs'
const [dll] = process.argv.slice(2)
const RIG = process.env.RIG || process.env.HOME + '/rig/ux'
const ui = process.env.UI
if (!dll || !ui) throw new Error('usage: UI=https://<pod-ip>:5173 node backend.mjs <AgentHub.Api.dll>')
const env = {
  ...process.env,
  ASPNETCORE_URLS: 'http://127.0.0.1:8080', ASPNETCORE_ENVIRONMENT: 'Production',
  ConnectionStrings__Postgres: process.env.PG || 'Host=127.0.0.1;Port=54329;Username=postgres;Database=onboarding692',
  AgentHub__Namespace: 'agenthub-sessions', AgentHub__CallbackBaseUrl: 'http://127.0.0.1:8080', AgentHub__AgentPort: '7699',
  AgentHub__ClaudeAgentImage: 'registry.example.com/agent-claude:proof', AgentHub__CodexAgentImage: 'registry.example.com/agent-codex:proof',
  AgentHub__AgentImage: 'registry.example.com/agent:proof',
  Browser__Enabled: process.env.BROWSER || 'false',
  Oidc__Authority: `${ui}/__identity`, Oidc__ClientId: 'agenthub', Oidc__RequireHttpsMetadata: 'false', Ee__Admins: 'alice',
  // The backend fetches the OIDC metadata over the rig's self-signed HTTPS origin.
  SSL_CERT_FILE: `${RIG}/bundle.crt`,
  DataProtection__CertificatePem: fs.readFileSync(`${RIG}/dp.crt`, 'utf8'), DataProtection__PrivateKeyPem: fs.readFileSync(`${RIG}/dp.key`, 'utf8')
}
const child = spawn(process.env.DOTNET || 'dotnet', [dll], { env, stdio: ['ignore', 'inherit', 'inherit'] })
child.on('exit', code => process.exit(code ?? 1))
for (const s of ['SIGTERM', 'SIGINT']) process.on(s, () => child.kill(s))
