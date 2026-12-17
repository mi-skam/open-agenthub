using System.Net;
using System.Security.Claims;
using System.Security.Cryptography;
using System.Text;
using AgentHub.Api.Ee.Identity;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Options;
using Microsoft.IdentityModel.JsonWebTokens;
using Microsoft.IdentityModel.Protocols;
using Microsoft.IdentityModel.Protocols.OpenIdConnect;
using Microsoft.IdentityModel.Tokens;
using Xunit;

namespace AgentHub.Api.Tests;

/// <summary>
/// #602: reading a user's groups from the access token, the ID token or the userinfo endpoint.
/// The ID token is held to the bearer's issuer and keys, the client id and the bearer's subject;
/// userinfo to its subject and a timeout. Every refusal is "unavailable", never "no groups".
/// </summary>
public sealed class GroupSourceTests : IDisposable
{
    private const string Issuer = "https://idp.example.com";
    private readonly RSA _rsa = RSA.Create(2048);
    private readonly RSA _foreignRsa = RSA.Create(2048);
    private RsaSecurityKey Key => new(_rsa) { KeyId = "k1" };

    public void Dispose()
    {
        _rsa.Dispose();
        _foreignRsa.Dispose();
    }

    [Fact]
    public void Options_ParseEachSource_AndRefuseATypo()
    {
        static GroupSourceOptions Parse(string? source) => GroupSourceOptions.From(new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?> { ["Ee:Groups:Source"] = source, ["Oidc:ClientId"] = "hub" })
            .Build());

        Assert.Equal(GroupSourceKind.AccessToken, Parse(null).Source);
        Assert.Equal(GroupSourceKind.IdToken, Parse("idToken").Source);
        Assert.Equal(GroupSourceKind.Userinfo, Parse("UserInfo").Source);
        Assert.Equal("hub", Parse(null).ClientId);
        Assert.Throws<InvalidOperationException>(() => Parse("id-token"));
    }

    [Fact]
    public void IdpGroups_CanNeverTakeTheKeyOfAnAgentHubGroup()
    {
        Assert.Equal(["finance", "team/sub"],
            GroupClaims.Extract(["finance", "agenthub:finance", "/AgentHub:ops", "/team/sub"]));
        Assert.Equal("finance", GroupClaims.DisplayName(GroupClaims.ManagedKey("finance")));
    }

    [Fact]
    public async Task AccessToken_ReadsTheBearerClaim()
    {
        var source = Source(new GroupSourceOptions { Source = GroupSourceKind.AccessToken });
        var ctx = Request("alice", new Claim("groups", "devs"), new Claim("groups", "/leads"));

        Assert.Equal(["devs", "leads"], (await source.ReadAsync(ctx, default)).Groups);
    }

    [Fact]
    public async Task IdToken_IsAcceptedOnlyForThisClient_ThisSubject_AndWhileValid()
    {
        var source = Source(new GroupSourceOptions { Source = GroupSourceKind.IdToken, ClientId = "agenthub" });

        var ok = Request("alice");
        ok.Request.Headers[GroupSourceOptions.IdTokenHeader] = IdToken("alice", "agenthub", """["devs","leads"]""");
        Assert.Equal(["devs", "leads"], (await source.ReadAsync(ok, default)).Groups);

        foreach (var (token, reason) in new[]
        {
            (IdToken("alice", "other-app", """["devs"]"""), "rejected"),
            (IdToken("mallory", "agenthub", """["admins"]"""), "subject"),
            (IdToken("alice", "agenthub", """["devs"]""", expires: DateTime.UtcNow.AddMinutes(-10)), "rejected"),
            (IdToken("alice", "agenthub", """["devs"]""", key: new RsaSecurityKey(_foreignRsa) { KeyId = "k1" }), "rejected"),
            ("", "no ID token"),
        })
        {
            var ctx = Request("alice");
            if (token.Length > 0) ctx.Request.Headers[GroupSourceOptions.IdTokenHeader] = token;
            var lookup = await source.ReadAsync(ctx, default);
            Assert.Null(lookup.Groups);
            Assert.Contains(reason, lookup.Failure);
        }
    }

    [Fact]
    public async Task Userinfo_IsCalledWithTheBearer_AndHeldToItsSubject()
    {
        string? sentAuthorization = null;
        var handler = new StubHandler(request =>
        {
            sentAuthorization = request.Headers.Authorization?.ToString();
            return Json("""{"sub":"alice","groups":["devs",42,{"x":1}]}""");
        });
        var source = Source(new GroupSourceOptions { Source = GroupSourceKind.Userinfo }, handler);

        var lookup = await source.ReadAsync(Request("alice"), default);

        Assert.Equal(["devs", "42"], lookup.Groups);
        Assert.Equal("Bearer access-token", sentAuthorization);
        Assert.Equal("https://idp.example.com/userinfo", handler.LastUri);
    }

    [Fact]
    public async Task Userinfo_AnyRefusal_IsUnavailable_NotAnEmptyList()
    {
        var cases = new (Func<HttpRequestMessage, Task<HttpResponseMessage>> answer, string reason)[]
        {
            (_ => Task.FromResult(Json("""{"sub":"mallory","groups":["admins"]}""")), "subject"),
            (_ => Task.FromResult(new HttpResponseMessage(HttpStatusCode.InternalServerError)), "500"),
            (_ => Task.FromResult(Json("not json")), "invalid JSON"),
            (_ => throw new HttpRequestException("refused", null, HttpStatusCode.BadGateway), "unreachable"),
            (async request => { await Task.Delay(TimeSpan.FromSeconds(30), CancellationToken.None); return Json("{}"); }, "within 1 s"),
        };
        foreach (var (answer, reason) in cases)
        {
            var source = Source(new GroupSourceOptions { Source = GroupSourceKind.Userinfo, UserinfoTimeout = TimeSpan.FromSeconds(1) },
                new StubHandler(answer));
            var lookup = await source.ReadAsync(Request("alice"), default);
            Assert.Null(lookup.Groups);
            Assert.Contains(reason, lookup.Failure);
        }
    }

    [Fact]
    public async Task Userinfo_WithoutTheGroupsClaim_IsAnEmptyList()
    {
        var source = Source(new GroupSourceOptions { Source = GroupSourceKind.Userinfo },
            new StubHandler(_ => Json("""{"sub":"alice"}""")));
        Assert.Equal([], (await source.ReadAsync(Request("alice"), default)).Groups);
    }

    private GroupSource Source(GroupSourceOptions options, StubHandler? handler = null)
    {
        var discovery = new OpenIdConnectConfiguration { Issuer = Issuer, UserInfoEndpoint = Issuer + "/userinfo" };
        discovery.SigningKeys.Add(Key);
        var bearer = new JwtBearerOptions
        {
            ConfigurationManager = new StaticConfigurationManager<OpenIdConnectConfiguration>(discovery)
        };
        return new GroupSource(options, new StubFactory(handler ?? new StubHandler(_ => Json("{}"))), new Monitor(bearer));
    }

    private static DefaultHttpContext Request(string sub, params Claim[] claims)
    {
        var ctx = new DefaultHttpContext();
        ctx.User = new ClaimsPrincipal(new ClaimsIdentity(
            claims.Append(new Claim(ClaimTypes.NameIdentifier, sub)).Append(new Claim("preferred_username", sub)), "Bearer"));
        ctx.Request.Headers.Authorization = "Bearer access-token";
        return ctx;
    }

    private string IdToken(string sub, string audience, string groupsJson, DateTime? expires = null, SecurityKey? key = null)
    {
        var exp = expires ?? DateTime.UtcNow.AddMinutes(10);
        var payload = $$"""
            {"iss":"{{Issuer}}","sub":"{{sub}}","aud":"{{audience}}","groups":{{groupsJson}},
             "iat":{{new DateTimeOffset(exp.AddMinutes(-20)).ToUnixTimeSeconds()}},
             "nbf":{{new DateTimeOffset(exp.AddMinutes(-20)).ToUnixTimeSeconds()}},
             "exp":{{new DateTimeOffset(exp).ToUnixTimeSeconds()}}}
            """;
        return new JsonWebTokenHandler().CreateToken(payload,
            new SigningCredentials(key ?? Key, SecurityAlgorithms.RsaSha256));
    }

    private static HttpResponseMessage Json(string body)
        => new(HttpStatusCode.OK) { Content = new StringContent(body, Encoding.UTF8, "application/json") };

    private sealed class StubHandler(Func<HttpRequestMessage, Task<HttpResponseMessage>> answer) : HttpMessageHandler
    {
        public StubHandler(Func<HttpRequestMessage, HttpResponseMessage> answer) : this(r => Task.FromResult(answer(r))) { }
        public string? LastUri { get; private set; }

        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
        {
            LastUri = request.RequestUri?.ToString();
            return await answer(request).WaitAsync(ct);
        }
    }

    private sealed class StubFactory(HttpMessageHandler handler) : IHttpClientFactory
    {
        public HttpClient CreateClient(string name) => new(handler, disposeHandler: false);
    }

    private sealed class Monitor(JwtBearerOptions value) : IOptionsMonitor<JwtBearerOptions>
    {
        public JwtBearerOptions CurrentValue => value;
        public JwtBearerOptions Get(string? name) => value;
        public IDisposable? OnChange(Action<JwtBearerOptions, string?> listener) => null;
    }
}
