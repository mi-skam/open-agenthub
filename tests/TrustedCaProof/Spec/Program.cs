using System.Security.Cryptography;
using System.Text;
using AgentHub.Api.Browser;
using AgentHub.Api.Containers;
using AgentHub.Api.Models;
using AgentHub.Api.Persistence;
using AgentHub.Api.Services;
using k8s.Models;

// Writes what the REAL factories emit with agent.trustedCaConfigMap set, so the proof runs those
// exact scripts and variables in the real images: the agent pod's trusted-ca init script, the
// agent's and git-clone's environment, the helper pod's init script and environment, and the
// browser pod's policy script. Usage: dotnet run -- <out-dir> <ca.crt>
var outDir = args[0];
var pem = File.ReadAllText(args[1]);
Directory.CreateDirectory(outDir);
var summary = new StringBuilder();

var request = new CreateSessionRequest
{
    Agent = AgentKind.Claude, AuthMode = AgentAuthMode.Subscription, Mode = SessionMode.Interactive,
    Repos = [new RepoRef { Url = "https://tlssrv:8443/repo.git" }]
};
var record = new SessionRecord { Id = "proof", Owner = "owner", Title = "Proof", Mode = SessionMode.Interactive, Agent = AgentKind.Claude, AuthMode = AgentAuthMode.Subscription, AgentSessionId = "proof", CallbackToken = "proof" };
var runtime = new AgentPodRuntimeSettings { AgentPort = 7681, MaxCpu = "2", MaxMemory = "4Gi", TrustedCaConfigMap = "company-ca" };
var context = new PodBuildContext
{
    Owner = "owner", CredentialsSecretName = "creds", ClaudeCredentialSecretName = "claude", CodexCredentialSecretName = "codex",
    CursorCredentialSecretName = "cursor", OpenClawCredentialSecretName = "openclaw", OpenCodeCredentialSecretName = "opencode",
    CallbackUrl = "http://callback.example.com", StatePutUrl = "", StateGetUrl = "", ScrollbackPutUrl = "", TranscriptPutUrl = "",
    RuntimeImages = new AgentRuntimeImages("claude", "codex", "cursor", "openclaw", "opencode", "Always"),
    Runtime = runtime
};
var agentPod = AgentPodSpecFactory.Build(record, request, context);
summary.AppendLine("agent pod init order: " + string.Join(", ", agentPod.InitContainers.Select(c => c.Name)));
var build = agentPod.InitContainers.Single(c => c.Name == "trusted-ca");
Write("agent-init.sh", build.Command[2]);
summary.AppendLine($"agent trusted-ca image: {build.Image}; mounts: {Mounts(build)}");
var agent = agentPod.Containers.Single();
summary.AppendLine($"agent mounts: {Mounts(agent)}");
Write("agent-env.sh", Exports(agent.Env));
var clone = agentPod.InitContainers.Single(c => c.Name == "git-clone");
summary.AppendLine($"git-clone mounts: {Mounts(clone)}");
Write("clone-env.sh", Exports(clone.Env.Where(e => e.Name == "GIT_SSL_CAINFO")));

var options = new SessionContainerOptions { Enabled = true };
var (helper, _) = SessionContainerSpecFactory.BuildPod(options, runtime, "proof", false,
    new ContainerRunRequest { Name = "probe", Image = "python:3.12-bookworm" }, pem);
var helperInit = helper.Spec.InitContainers.Single();
Write("helper-init.sh", helperInit.Command[2]);
summary.AppendLine($"helper trusted-ca image: {helperInit.Image}; env: {string.Join(",", helperInit.Env.Select(e => e.Name))}; mounts: {Mounts(helperInit)}");
summary.AppendLine($"helper mounts: {Mounts(helper.Spec.Containers.Single())}");
Write("helper-env.sh", Exports(helper.Spec.Containers.Single().Env));

var browserPod = BrowserPodSpecFactory.Build(new SessionRecord { Id = "proof", Owner = "owner", CallbackToken = "x", AgentSessionId = "x" },
    BrowserLease.Pending("proof", "lease", [1]), new BrowserPodContext
    {
        Namespace = "agenthub-sessions", ControlNamespace = "agenthub", CallbackUrl = "http://callback.example.com", LeaseToken = "t",
        AgentPodIp = System.Net.IPAddress.Parse("10.0.0.8"), Options = new BrowserOptions { TrustedCaConfigMap = "company-ca" }
    }).Pod;
var policy = browserPod.Spec.InitContainers.Single(c => c.Name == "trusted-ca");
Write("browser-policy.sh", policy.Command[2]);
summary.AppendLine($"browser trusted-ca image: {policy.Image}; mounts: {Mounts(policy)}");
summary.AppendLine($"browser mounts: {Mounts(browserPod.Spec.Containers.Single())}");
// The browser pod as the factory builds it, with and without the setting, for a real kubelet.
foreach (var (name, configMap) in new[] { ("browser-ca", "company-ca"), ("browser-plain", "") })
{
    var built = BrowserPodSpecFactory.Build(new SessionRecord { Id = name, Owner = "owner", CallbackToken = "x", AgentSessionId = "x" },
        BrowserLease.Pending(name, "lease", [1]), new BrowserPodContext
        {
            Namespace = "agenthub-sessions", ControlNamespace = "agenthub", CallbackUrl = "http://callback.example.com", LeaseToken = "t",
            AgentPodIp = System.Net.IPAddress.Parse("10.0.0.8"),
            Options = new BrowserOptions { Image = Environment.GetEnvironmentVariable("BROWSER_IMAGE") ?? "ghcr.io/open-agenthub/open-agenthub/browser:latest", TrustedCaConfigMap = configMap }
        });
    var objects = new List<object> { built.Pod };
    objects.AddRange(built.Policies);
    File.WriteAllText(Path.Combine(outDir, $"{name}.json"), k8s.KubernetesJson.Serialize(new { apiVersion = "v1", kind = "List", items = objects.Select(o => o switch
    {
        V1Pod pod => (object)new { apiVersion = "v1", kind = "Pod", pod.Metadata, pod.Spec },
        V1NetworkPolicy np => new { apiVersion = "networking.k8s.io/v1", kind = "NetworkPolicy", np.Metadata, np.Spec },
        _ => o
    }) }));
}
File.WriteAllText(Path.Combine(outDir, "spec-summary.txt"), summary.ToString());
Console.Write(summary);

void Write(string name, string text)
{
    File.WriteAllText(Path.Combine(outDir, name), text);
    summary.AppendLine($"{name} sha256={Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(text)))}");
}
static string Mounts(V1Container c) => string.Join(" ", c.VolumeMounts.Select(m => $"{m.MountPath}{(m.ReadOnlyProperty == true ? "(ro)" : "")}"));
static string Exports(IEnumerable<V1EnvVar> env) => string.Join("\n", env
    .Where(e => e.Name is "SSL_CERT_FILE" or "REQUESTS_CA_BUNDLE" or "CURL_CA_BUNDLE" or "GIT_SSL_CAINFO" or "NODE_EXTRA_CA_CERTS")
    .Select(e => $"export {e.Name}='{e.Value}'")) + "\n";
