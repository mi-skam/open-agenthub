// The real decision-request path for the #613 proof: InternalController (the agent's callback,
// authenticated by the session's callback token), DecisionsController (people's API), the
// Postgres stores and the real sharing access rules. Only the sign-in is a stand-in: the
// X-Proof-User header names the user, so one run can act as owner, collaborator, viewer and
// stranger. Relays are a recording notifier and observer, written to the host's output.
// For the browser proof (#613 part B) the page cannot set that header: requests without it act as
// the user last chosen with POST /__as/{user}, and a few stubs answer the app's startup calls.
// The inbox data and every answer still go through the real NeedsYouController,
// DecisionsController and PermissionStore.
using System.Reflection;
using System.Security.Claims;
using System.Text.Encodings.Web;
using AgentHub.Api.Controllers;
using AgentHub.Api.Ee.Sharing;
using AgentHub.Api.Licensing;
using AgentHub.Api.Models;
using AgentHub.Api.Notifications;
using AgentHub.Api.Permissions;
using AgentHub.Api.Persistence;
using AgentHub.Api.Services;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Mvc.ApplicationParts;
using Microsoft.AspNetCore.Mvc.Controllers;
using Microsoft.Extensions.Options;

var builder = WebApplication.CreateBuilder(args);
var service = DispatchProxy.Create<ISessionService, Unused>();
builder.Services.AddAuthentication("proof").AddScheme<AuthenticationSchemeOptions, ProofAuth>("proof", null);
builder.Services.AddAuthorization();
builder.Services.AddControllers().AddApplicationPart(typeof(InternalController).Assembly)
    .ConfigureApplicationPartManager(m => m.FeatureProviders.Add(new Only(typeof(InternalController), typeof(DecisionsController), typeof(NeedsYouController))))
    .AddControllersAsServices();
builder.Services.AddSingleton<PostgresSessionStore>();
builder.Services.AddSingleton<ISessionStore>(s => s.GetRequiredService<PostgresSessionStore>());
builder.Services.AddSingleton<SessionShareStore>();
builder.Services.AddSingleton<ISessionAccessStore>(s => s.GetRequiredService<SessionShareStore>());
builder.Services.AddSingleton<IEnterpriseLicense, ProofLicense>();
builder.Services.AddSingleton<ISessionAccessService, SessionAccessService>();
builder.Services.AddSingleton<ISessionSharingService>(s => new SessionSharingService(
    s.GetRequiredService<SessionShareStore>(), s.GetRequiredService<IEnterpriseLicense>(), null));
builder.Services.AddSingleton<IDecisionRequestStore, PostgresDecisionRequestStore>();
builder.Services.AddSingleton<ISecretRequestStore, PostgresSecretRequestStore>();
builder.Services.AddSingleton<INotifier, RecordingRelay>();
builder.Services.AddSingleton<IDecisionObserver, RecordingRelay>();
builder.Services.AddSingleton<DecisionRequestService>();
builder.Services.AddSingleton<PermissionStore>();
builder.Services.AddTransient<InternalController>(s => new InternalController(
    s.GetRequiredService<ISessionStore>(), s.GetServices<INotifier>(), service, null!, [], [], null!, null!,
    configuration: s.GetRequiredService<IConfiguration>(), decisions: s.GetRequiredService<DecisionRequestService>()));
var app = builder.Build();

var sessions = app.Services.GetRequiredService<PostgresSessionStore>();
await sessions.InitializeAsync();
var users = new UserDirectory(builder.Configuration);
await users.InitializeAsync();
foreach (var user in new[] { "alice", "carol", "victor", "mallory" })
    await users.RecordLoginAsync(user, $"{user}@example.com", user);
await new PostgresProjectStore(builder.Configuration).InitializeAsync();
await new AgentHub.Api.Ee.Identity.UserGroupStore(builder.Configuration).InitializeAsync();
var shares = app.Services.GetRequiredService<SessionShareStore>();
await shares.InitializeAsync();
await app.Services.GetRequiredService<IDecisionRequestStore>().InitializeAsync();
await app.Services.GetRequiredService<ISecretRequestStore>().InitializeAsync();
var permissions = app.Services.GetRequiredService<PermissionStore>();
await permissions.InitializeAsync();
foreach (var agent in new[] { "claude", "codex" })
{
    await sessions.UpsertAsync(new SessionRecord
    {
        Id = $"s-{agent}", Owner = "alice", Title = $"{agent} deploy bot", CallbackToken = $"proof-token-{agent}", Status = "Running"
    });
    await shares.UpsertDirectAsync("alice", $"s-{agent}", "carol", ShareRole.Collaborator);
    await shares.UpsertDirectAsync("alice", $"s-{agent}", "victor", ShareRole.Viewer);
}
app.UseAuthentication();
app.UseAuthorization();
app.MapControllers();
app.MapGet("/__session/{id}", async (string id) => await sessions.GetByIdAsync(id) is { } r
    ? Results.Ok(new { r.Id, r.QuestionPending }) : Results.NotFound());
app.MapPost("/__as/{user}", (string user) => { ProofAuth.Current = user; return Results.Ok(new { user }); });
app.MapPost("/__seed/approval/{session}/{id}", async (string session, string id, string? tool, string? summary) =>
{
    var record = await sessions.GetByIdAsync(session);
    if (record is null) return Results.NotFound();
    await permissions.CreateAsync(new PermissionRequest { Id = id, SessionId = session, Owner = record.Owner, Tool = tool ?? "Bash", Summary = summary });
    await sessions.SetQuestionPendingAsync(session, true);
    return Results.Ok();
});
app.MapGet("/__approval/{id}", async (string id) => Results.Ok(new { decision = await permissions.GetDecisionAsync(id) }));
// Startup calls of the web app this proof does not test.
app.MapGet("/api/config", () => Results.Ok(new { authority = "", authMode = "insecureDev" }));
app.MapGet("/api/projects", () => Results.Ok(Array.Empty<object>()));
app.MapGet("/api/session-organization/order", () => Results.Ok(Array.Empty<object>()));
app.MapGet("/api/admin/access", (HttpContext c) => Results.Ok(new { isAdmin = false, adminDesignated = true, user = c.User.Identity?.Name }));
app.MapGet("/api/sessions", async (HttpContext c) =>
{
    var owned = await sessions.ListAsync(User(c));
    await c.Response.WriteAsJsonAsync(owned.Select(r => SessionView(r, "Owner", null)).ToList());
});
app.MapGet("/api/sessions/shared", async (HttpContext c, ISessionSharingService sharing) =>
{
    var list = new List<object>();
    foreach (var shared in await sharing.ListSharedWithAsync(User(c)))
        if (await sessions.GetByIdAsync(shared.Id) is { } r) list.Add(SessionView(r, shared.AccessRole, shared.SharedBy));
    return Results.Ok(list);
});
// The Workspace's own approval endpoint (SessionsController), reduced to its owner check and the
// store call it makes; SessionsController needs the whole Kubernetes session service.
app.MapPost("/api/sessions/{id}/permissions/{reqId}", async (HttpContext c, string id, string reqId, PermissionBody body) =>
{
    if (await sessions.GetAsync(User(c), id) is null) return Results.NotFound();
    var resolved = await permissions.ResolveAsync(reqId, body.Decision, id);
    if (resolved is null) return Results.Conflict();
    if ((await permissions.GetPendingRequestsAsync(id)).Count == 0) await sessions.SetQuestionPendingAsync(id, false);
    return Results.Ok(new { decision = body.Decision });
});
app.MapGet("/api/sessions/{id}/permissions", async (string id) =>
    Results.Ok((await permissions.GetPendingRequestsAsync(id)).Select(p => new { id = p.Id, tool = p.Tool, summary = p.Summary }).ToList()));

static string User(HttpContext c) => c.User.FindFirstValue("preferred_username") ?? throw new UnauthorizedAccessException();
static object SessionView(SessionRecord r, string role, string? sharedBy) => new
{
    id = r.Id, title = r.Title, owner = r.Owner, mode = "Interactive", uiMode = "terminal", phase = r.Status,
    questionPending = r.QuestionPending, accessRole = role, sharedBy, createdAt = r.CreatedAt, lastActivityAt = r.LastActivityAt,
    canWrite = role != "Viewer"
};

app.Run(Environment.GetEnvironmentVariable("PROOF_URL") ?? "http://127.0.0.1:8613");

record PermissionBody(string Decision);

sealed class ProofAuth(IOptionsMonitor<AuthenticationSchemeOptions> o, ILoggerFactory l, UrlEncoder e)
    : AuthenticationHandler<AuthenticationSchemeOptions>(o, l, e)
{
    public static string? Current { get; set; }

    protected override Task<AuthenticateResult> HandleAuthenticateAsync()
    {
        var user = Request.Headers["X-Proof-User"].ToString();
        if (string.IsNullOrEmpty(user)) user = Current ?? "";
        if (string.IsNullOrEmpty(user)) return Task.FromResult(AuthenticateResult.NoResult());
        var identity = new ClaimsIdentity([new Claim("preferred_username", user), new Claim(ClaimTypes.Name, user)], "proof");
        return Task.FromResult(AuthenticateResult.Success(new AuthenticationTicket(new ClaimsPrincipal(identity), "proof")));
    }
}

/// <summary>Stands in for Telegram/Slack: prints what a relay would post and every close.</summary>
sealed class RecordingRelay : INotifier, IDecisionObserver
{
    public Task NotifyAsync(SessionRecord s, string eventType, string message, CancellationToken ct = default)
    { Console.WriteLine($"RELAY {eventType} {s.Id}: {message}"); return Task.CompletedTask; }
    public Task OpenedAsync(SessionRecord session, DecisionRequest request, CancellationToken ct = default)
    { Console.WriteLine($"OBSERVER opened {request.Id} {session.Id}"); return Task.CompletedTask; }
    public Task ResolvedAsync(DecisionRequest request, CancellationToken ct = default)
    { Console.WriteLine($"OBSERVER {request.Status} {request.Id} by {request.AnsweredBy} via {request.AnsweredVia}"); return Task.CompletedTask; }
}

public class Unused : DispatchProxy
{
    protected override object? Invoke(MethodInfo? method, object?[]? args) =>
        throw new InvalidOperationException($"Unexpected service call: {method?.Name}");
}

sealed class ProofLicense : IEnterpriseLicense
{
    public LicenseStatus Status => new() { Present = true, Valid = true, Plan = "proof", Seats = 5 };
    public bool Enabled => true;
    public Task ReloadAsync(CancellationToken ct = default) => Task.CompletedTask;
}

sealed class Only(params Type[] keep) : IApplicationFeatureProvider<ControllerFeature>
{
    public void PopulateFeature(IEnumerable<ApplicationPart> parts, ControllerFeature feature)
    {
        foreach (var type in feature.Controllers.Where(t => !keep.Contains(t.AsType())).ToArray())
            feature.Controllers.Remove(type);
    }
}
