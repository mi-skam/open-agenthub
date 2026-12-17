// The real decision-request path for the #613 proof: InternalController (the agent's callback,
// authenticated by the session's callback token), DecisionsController (people's API), the
// Postgres stores and the real sharing access rules. Only the sign-in is a stand-in: the
// X-Proof-User header names the user, so one run can act as owner, collaborator, viewer and
// stranger. Relays are a recording notifier and observer, written to the host's output.
using System.Reflection;
using System.Security.Claims;
using System.Text.Encodings.Web;
using AgentHub.Api.Controllers;
using AgentHub.Api.Ee.Sharing;
using AgentHub.Api.Licensing;
using AgentHub.Api.Models;
using AgentHub.Api.Notifications;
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
    .ConfigureApplicationPartManager(m => m.FeatureProviders.Add(new Only(typeof(InternalController), typeof(DecisionsController))))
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
app.Run(Environment.GetEnvironmentVariable("PROOF_URL") ?? "http://127.0.0.1:8613");

sealed class ProofAuth(IOptionsMonitor<AuthenticationSchemeOptions> o, ILoggerFactory l, UrlEncoder e)
    : AuthenticationHandler<AuthenticationSchemeOptions>(o, l, e)
{
    protected override Task<AuthenticateResult> HandleAuthenticateAsync()
    {
        var user = Request.Headers["X-Proof-User"].ToString();
        if (string.IsNullOrEmpty(user)) return Task.FromResult(AuthenticateResult.NoResult());
        var identity = new ClaimsIdentity([new Claim("preferred_username", user)], "proof");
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
