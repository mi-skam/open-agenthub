// Proof host for the Workspace layout (#579): the REAL SessionsController (pending approvals, their
// decisions, PATCH autoApprove with its "allow what is pending" step) and the REAL
// SessionModelsController with SessionModelSwitch (#478) on the real Postgres stores and sharing
// rules. Kubernetes is replaced only where it answers "is this pod running and where" (the session
// agent runs on 127.0.0.1:AGENT_PORT) and where PATCH stores the flag on the session row, which the
// Kubernetes service does for a running session without touching its pod. The signed-in user is
// switched with POST /__as/{user}.
using System.Net;
using System.Reflection;
using System.Security.Claims;
using System.Text.Encodings.Web;
using AgentHub.Api.Browser;
using AgentHub.Api.Controllers;
using AgentHub.Api.Ee.Sharing;
using AgentHub.Api.Licensing;
using AgentHub.Api.Models;
using AgentHub.Api.Permissions;
using AgentHub.Api.Persistence;
using AgentHub.Api.Services;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Mvc.ApplicationParts;
using Microsoft.AspNetCore.Mvc.Controllers;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;

var b = WebApplication.CreateBuilder(args);
b.Configuration["AgentHub:AgentPort"] = Environment.GetEnvironmentVariable("AGENT_PORT") ?? "7681";
b.Services.AddControllers().AddApplicationPart(typeof(SessionModelsController).Assembly)
    .ConfigureApplicationPartManager(m => m.FeatureProviders.Add(new Only())).AddControllersAsServices();
b.Services.AddAuthentication("t").AddScheme<AuthenticationSchemeOptions, As>("t", _ => { });
b.Services.AddAuthorization();
b.Services.AddSingleton<ISessionStore, PostgresSessionStore>();
b.Services.AddSingleton<UserDirectory>();
b.Services.AddSingleton<PostgresProjectStore>();
b.Services.AddSingleton<AgentHub.Api.Ee.Identity.UserGroupStore>();
b.Services.AddSingleton(sp => new SessionShareStore(sp.GetRequiredService<IConfiguration>(), NullLogger<SessionShareStore>.Instance));
b.Services.AddSingleton<ISessionAccessStore>(sp => sp.GetRequiredService<SessionShareStore>());
b.Services.AddSingleton<IEnterpriseLicense>(new Lic());
b.Services.AddSingleton<ISessionAccessService, SessionAccessService>();
b.Services.AddSingleton<IModelCatalogStore, PostgresModelCatalogStore>();
b.Services.AddSingleton<PermissionStore>();
b.Services.AddSingleton<ISessionService>(sp => { var p = DispatchProxy.Create<ISessionService, LivePod>(); ((LivePod)(object)p).Store = sp.GetRequiredService<ISessionStore>(); return p; });
b.Services.AddSingleton<IAgentPodRequests>(_ => new AgentPodRequests(new HttpClient(), new Loopback()));
b.Services.AddTransient<ISessionModelCatalogs, SessionModelCatalogs>();
b.Services.AddTransient<ISessionModelSwitch, SessionModelSwitch>();
var app = b.Build();
foreach (var init in new Func<Task>[] {
    () => app.Services.GetRequiredService<ISessionStore>().InitializeAsync(),
    () => app.Services.GetRequiredService<UserDirectory>().InitializeAsync(),
    () => app.Services.GetRequiredService<PostgresProjectStore>().InitializeAsync(),
    () => app.Services.GetRequiredService<AgentHub.Api.Ee.Identity.UserGroupStore>().InitializeAsync(),
    () => app.Services.GetRequiredService<SessionShareStore>().InitializeAsync(),
    () => app.Services.GetRequiredService<PermissionStore>().InitializeAsync(),
    () => app.Services.GetRequiredService<IModelCatalogStore>().InitializeAsync() })
    await init();
app.UseAuthentication(); app.UseAuthorization();
app.MapPost("/__as/{user}", (string user) => { As.User = user; return Results.Ok(new { user }); }).AllowAnonymous();
// A running Codex session of alice's on an API key, shared with bob as viewer and carol as collaborator.
app.MapPost("/__seed", async (ISessionStore store, UserDirectory users, SessionShareStore shares, string token) =>
{
    foreach (var user in new[] { "alice", "bob", "carol" }) await users.RecordLoginAsync(user, $"{user}@example.com", user);
    var record = await store.GetByIdAsync("room-session") ?? new SessionRecord { Id = "room-session", Owner = "alice", CallbackToken = token };
    record.Title = "Workspace room proof"; record.Mode = SessionMode.Interactive; record.Agent = AgentKind.Codex;
    record.AuthMode = AgentAuthMode.ApiKey; record.Status = "Running"; record.AutoApprove = false; record.ModelName = null;
    await store.UpsertAsync(record);
    await shares.UpsertDirectAsync("alice", record.Id, "bob", ShareRole.Viewer);
    await shares.UpsertDirectAsync("alice", record.Id, "carol", ShareRole.Collaborator);
    return Results.Ok();
}).AllowAnonymous();
// A tool request as the hub records it when the agent's hook asks (InternalController does the same
// CreateAsync); the summary is a long shell command, as a real Bash request carries.
app.MapPost("/__permission", async (PermissionStore permissions, string id, string tool, string summary) =>
{
    await permissions.CreateAsync(new PermissionRequest { Id = id, SessionId = "room-session", Owner = "alice", Tool = tool, Summary = summary });
    return Results.Ok();
}).AllowAnonymous();
app.MapGet("/__permission/{id}", async (PermissionStore permissions, string id) =>
    Results.Json(new { decision = (await permissions.GetAsync(id, "room-session"))?.Decision ?? "pending" })).AllowAnonymous();
// What the session row says now, for the stand-in hub's /api/sessions answer.
app.MapGet("/__session", async (ISessionStore store) =>
{
    var row = await store.GetByIdAsync("room-session");
    return Results.Json(new { modelName = row?.ModelName, autoApprove = row?.AutoApprove ?? false });
}).AllowAnonymous();
app.MapControllers();
app.Run("http://127.0.0.1:" + (Environment.GetEnvironmentVariable("HOST_PORT") ?? "8081"));

sealed class Only : IApplicationFeatureProvider<ControllerFeature>
{
    static readonly Type[] Kept = { typeof(SessionModelsController), typeof(SessionsController) };
    public void PopulateFeature(IEnumerable<ApplicationPart> parts, ControllerFeature feature)
    {
        foreach (var controller in feature.Controllers.Where(c => !Kept.Contains(c.AsType())).ToList())
            feature.Controllers.Remove(controller);
    }
}

public class LivePod : DispatchProxy
{
    public ISessionStore Store = null!;
    static SessionInfo Info(SessionRecord r) => new()
    {
        Id = r.Id, Owner = r.Owner, Title = r.Title, Mode = r.Mode, Phase = "Running", PodIp = "127.0.0.1",
        Agent = r.Agent, AuthMode = r.AuthMode, ModelName = r.ModelName, AutoApprove = r.AutoApprove
    };
    protected override object? Invoke(MethodInfo? method, object?[]? args)
    {
        switch (method!.Name)
        {
            case nameof(ISessionService.GetSessionAsync):
                return Get((string)args![0]!, (string)args[1]!);
            case nameof(ISessionService.UpdateSessionAsync):
                return Update((string)args![0]!, (string)args[1]!, (UpdateSessionRequest)args[2]!);
            default: throw new NotSupportedException(method.Name);
        }
    }
    async Task<SessionInfo?> Get(string owner, string id)
        => await Store.GetByIdAsync(id) is { } r && r.Owner == owner ? Info(r) : null;
    // What KubernetesSessionService.UpdateSessionAsync does with this field for a running session:
    // it stores the flag; the hook reads it per request.
    async Task<SessionInfo> Update(string owner, string id, UpdateSessionRequest req)
    {
        var r = await Store.GetByIdAsync(id);
        if (r is null || r.Owner != owner) throw new KeyNotFoundException();
        if (req.AutoApprove is { } on) r.AutoApprove = on;
        await Store.UpsertAsync(r);
        return Info(r);
    }
}

sealed class Loopback : IAgentPodIdentityResolver
{
    public Task<bool> IsLiveSessionPodAsync(string sessionId, IPAddress sourceIp, CancellationToken ct = default) =>
        Task.FromResult(IPAddress.IsLoopback(sourceIp));
}

sealed class As(IOptionsMonitor<AuthenticationSchemeOptions> o, ILoggerFactory l, UrlEncoder e)
    : AuthenticationHandler<AuthenticationSchemeOptions>(o, l, e)
{
    public static volatile string User = "alice";
    protected override Task<AuthenticateResult> HandleAuthenticateAsync()
        => Task.FromResult(AuthenticateResult.Success(new AuthenticationTicket(
            new ClaimsPrincipal(new ClaimsIdentity(new[] { new Claim("preferred_username", User) }, "t")), "t")));
}

sealed class Lic : IEnterpriseLicense
{
    public LicenseStatus Status => new() { Valid = true, Present = true, Plan = "test", Seats = 10 };
    public bool Enabled => true;
    public Task ReloadAsync(CancellationToken ct = default) => Task.CompletedTask;
}
