// Proof host for #601: the recipient's session list with the production Sessions, Projects,
// session-sharing and project-sharing controllers over real Postgres stores and a real
// (rootless) kube-apiserver. Only the controllers the list pages call are registered.
using System.Security.Claims;
using System.Reflection;
using System.Text.Encodings.Web;
using AgentHub.Api.Browser;
using AgentHub.Api.Controllers;
using AgentHub.Api.Ee.Sharing;
using AgentHub.Api.Library;
using AgentHub.Api.Licensing;
using AgentHub.Api.Models;
using AgentHub.Api.Permissions;
using AgentHub.Api.Persistence;
using AgentHub.Api.Services;
using AgentHub.Api.Storage;
using k8s;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Mvc.ApplicationParts;
using Microsoft.AspNetCore.Mvc.Controllers;
using Microsoft.Extensions.Options;

var builder = WebApplication.CreateBuilder(args);
builder.Configuration["ConnectionStrings:Postgres"] = Environment.GetEnvironmentVariable("PROOF_POSTGRES")
    ?? "Host=127.0.0.1;Port=54329;Username=postgres;Database=proof601";
builder.Configuration["AgentHub:Namespace"] = "sharing-proof";
builder.Services.AddControllers()
    .AddJsonOptions(o => o.JsonSerializerOptions.Converters.Add(new System.Text.Json.Serialization.JsonStringEnumConverter()))
    .AddApplicationPart(typeof(SharingController).Assembly)
    .ConfigureApplicationPartManager(m => m.FeatureProviders.Add(new OnlyListControllers()));
var issuer = Environment.GetEnvironmentVariable("PROOF_ISSUER") ?? throw new InvalidOperationException("Set PROOF_ISSUER");
// Bearer requests are the browser's real OIDC tokens; the cookie scheme lets the seeding script
// act as the owner without a browser.
builder.Services.AddAuthentication("select")
    .AddPolicyScheme("select", "select", o => o.ForwardDefaultSelector = context =>
        context.Request.Headers.Authorization.ToString().StartsWith("Bearer ") ? "jwt" : "proof")
    .AddScheme<AuthenticationSchemeOptions, ProofAuth>("proof", _ => { })
    .AddJwtBearer("jwt", o => { o.Authority = issuer; o.Audience = "proof328"; o.RequireHttpsMetadata = false; o.MapInboundClaims = false; });
builder.Services.AddAuthorization();
builder.Services.AddSharingRecipientSearch();
builder.Services.AddSingleton<PermissionStore>();
builder.Services.AddSingleton<AgentHub.Api.Ee.Identity.UserGroupStore>();
builder.Services.AddSingleton<PostgresProjectStore>();
builder.Services.AddSingleton<IProjectStore>(s => s.GetRequiredService<PostgresProjectStore>());
builder.Services.AddSingleton<IBrowserService>(_ => DispatchProxy.Create<IBrowserService, StoppedBrowser>());
builder.Services.AddSingleton<ISessionService>(s => new KubernetesSessionService(
    builder.Configuration, s.GetRequiredService<PostgresSessionStore>(), s.GetRequiredService<PostgresProjectStore>(),
    new NullArtifactStore(), s.GetRequiredService<IBrowserService>(), null!, null!, null!, null!, null!,
    new InMemoryEphemeralApiMcpStore(), null!, s.GetRequiredService<ILogger<KubernetesSessionService>>(),
    cluster: new Kubernetes(KubernetesClientConfiguration.BuildConfigFromConfigFile(Environment.GetEnvironmentVariable("PROOF_KUBECONFIG")))));
builder.Services.AddSingleton<IEnterpriseLicense, ProofLicense>();
builder.Services.AddSingleton<UserDirectory>();
builder.Services.AddSingleton<PostgresSessionStore>();
builder.Services.AddSingleton<SessionShareStore>();
builder.Services.AddSingleton<ISessionShareStore>(s => s.GetRequiredService<SessionShareStore>());
builder.Services.AddSingleton<ISessionAccessStore>(s => s.GetRequiredService<SessionShareStore>());
builder.Services.AddSingleton<IProjectShareStore>(s => s.GetRequiredService<SessionShareStore>());
builder.Services.AddSingleton<ISessionAccessService, SessionAccessService>();
builder.Services.AddSingleton<ISessionSharingService>(s => new SessionSharingService(s.GetRequiredService<ISessionShareStore>(), s.GetRequiredService<IEnterpriseLicense>(), null));
builder.Services.AddSingleton<IProjectSharingService, ProjectSharingService>();
var app = builder.Build();

var users = app.Services.GetRequiredService<UserDirectory>();
await users.InitializeAsync();
await users.RecordLoginAsync("alice", "alice@example.com", "Alice");
await users.RecordLoginAsync("bob", "bob@example.com", "Bob");
var sessions = app.Services.GetRequiredService<PostgresSessionStore>();
await sessions.InitializeAsync();
var projects = app.Services.GetRequiredService<PostgresProjectStore>();
await projects.InitializeAsync();
await app.Services.GetRequiredService<PermissionStore>().InitializeAsync();
// Project grants may name a group, so the shared-list query joins user_groups.
await app.Services.GetRequiredService<AgentHub.Api.Ee.Identity.UserGroupStore>().InitializeAsync();
await app.Services.GetRequiredService<SessionShareStore>().InitializeAsync();

// Seeds are idempotent so the host can restart against the same database between baseline and
// branch runs; shares themselves are created by seed.mjs through the real endpoints.
if ((await projects.ListAsync("alice")).All(p => p.Name != "Platform"))
    await projects.CreateAsync("alice", new CreateProjectRequest("Platform", null));
var platform = (await projects.ListAsync("alice")).Single(p => p.Name == "Platform");
await sessions.UpsertAsync(new SessionRecord { Id = "alice-direct", Owner = "alice", CallbackToken = "proof-a1", Title = "Release checklist", Status = "Paused", RepoUrl = "https://example.com/team/widgets.git" });
await sessions.UpsertAsync(new SessionRecord { Id = "alice-project", Owner = "alice", CallbackToken = "proof-a2", Title = "Platform upgrade", Status = "Paused", ProjectId = platform.Id, RepoUrl = "https://example.com/team/platform.git" });
await sessions.UpsertAsync(new SessionRecord { Id = "alice-private", Owner = "alice", CallbackToken = "proof-a3", Title = "Alice private notes", Status = "Paused" });
await sessions.UpsertAsync(new SessionRecord { Id = "bob-own", Owner = "bob", CallbackToken = "proof-b1", Title = "Bob own session", Status = "Paused", RepoUrl = "https://example.com/bob/tools.git" });
Console.WriteLine($"platform project: {platform.Id}");

app.UseAuthentication();
app.UseAuthorization();
app.UseRateLimiter();
app.MapControllers();
app.MapPost("/__as/{user}", (string user, HttpContext ctx) => { ctx.Response.Cookies.Append("proof-user", user); return Results.Ok(); });
app.MapGet("/api/config", () => new { authMode = "oidc", authority = issuer, clientId = "proof328", scope = "openid profile" });
app.MapGet("/api/sessions/order", () => Array.Empty<string>());
app.MapGet("/api/admin/access", () => new { isAdmin = false });
app.Run(Environment.GetEnvironmentVariable("PROOF_URL") ?? "http://0.0.0.0:8080");

sealed class ProofAuth(IOptionsMonitor<AuthenticationSchemeOptions> options, ILoggerFactory logger, UrlEncoder encoder)
    : AuthenticationHandler<AuthenticationSchemeOptions>(options, logger, encoder)
{
    protected override Task<AuthenticateResult> HandleAuthenticateAsync()
    {
        var user = Request.Cookies["proof-user"];
        if (user is null) return Task.FromResult(AuthenticateResult.NoResult());
        return Task.FromResult(AuthenticateResult.Success(new AuthenticationTicket(
            new ClaimsPrincipal(new ClaimsIdentity([new Claim("preferred_username", user)], Scheme.Name)), Scheme.Name)));
    }
}

sealed class ProofLicense : IEnterpriseLicense
{
    public LicenseStatus Status => new() { Present = true, Valid = true, Plan = "proof", Seats = 3 };
    public bool Enabled => true;
    public Task ReloadAsync(CancellationToken ct = default) => Task.CompletedTask;
}

sealed class OnlyListControllers : IApplicationFeatureProvider<ControllerFeature>
{
    static readonly Type[] Kept = [typeof(SharingController), typeof(SharedSessionsController), typeof(SessionsController),
        typeof(ProjectsController), typeof(ProjectSharingController)];

    public void PopulateFeature(IEnumerable<ApplicationPart> parts, ControllerFeature feature)
    {
        foreach (var controller in feature.Controllers.Where(c => !Kept.Contains(c.AsType())).ToArray())
            feature.Controllers.Remove(controller);
    }
}

public class StoppedBrowser : DispatchProxy
{
    protected override object? Invoke(MethodInfo? method, object?[]? args) => method?.Name switch
    {
        "GetSummaryAsync" => Task.FromResult(BrowserSummary.Stopped),
        "GetSummariesAsync" => Task.FromResult<IReadOnlyDictionary<string, BrowserSummary>>(
            ((IReadOnlyCollection<string>)args![0]!).ToDictionary(id => id, _ => BrowserSummary.Stopped)),
        _ => throw new NotSupportedException(method?.Name)
    };
}
