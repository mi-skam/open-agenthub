// Starts the real backend (insecure dev auth on loopback only) against the rig's Postgres and
// kube-apiserver. The data protection key pair is generated per run and never written to a
// tracked path or printed.
// Run: node backend.mjs <AgentHub.Api.dll> <scratch-dir>
import { spawn, execFileSync } from 'node:child_process'
import fs from 'node:fs'

const [dll, scratch] = process.argv.slice(2)
const key = scratch + '/dp.key', cert = scratch + '/dp.crt'
if (!fs.existsSync(cert)) {
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', key, '-out', cert,
    '-days', '2', '-subj', '/CN=proof'], { stdio: 'ignore' })
}
const env = {
  ...process.env,
  ASPNETCORE_URLS: 'http://127.0.0.1:8080', ASPNETCORE_ENVIRONMENT: 'Production',
  Auth__InsecureDevMode: 'true',
  ConnectionStrings__Postgres: process.env.PG || 'Host=127.0.0.1;Port=54329;Username=postgres;Database=agenthub758',
  DataProtection__CertificatePem: fs.readFileSync(cert, 'utf8'),
  DataProtection__PrivateKeyPem: fs.readFileSync(key, 'utf8'),
  AgentHub__Namespace: 'agenthub-sessions', AgentHub__CallbackBaseUrl: 'http://127.0.0.1:8080',
  AgentHub__ClaudeAgentImage: 'registry.example.com/agent-claude:proof',
  AgentHub__AgentImage: 'registry.example.com/agent:proof',
  AgentHub__AgentPort: '18999',
  Browser__Enabled: 'false'
}
const child = spawn(process.env.DOTNET || 'dotnet', [dll], { env, stdio: ['ignore', 'inherit', 'inherit'] })
child.on('exit', code => process.exit(code ?? 1))
for (const s of ['SIGTERM', 'SIGINT']) process.on(s, () => child.kill(s))
