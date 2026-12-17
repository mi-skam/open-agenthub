// -----------------------------------------------------------------------------
// Open AgentHub Enterprise Edition — where a user's IdP groups are read from.
// Part of the Enterprise Edition; NOT covered by the AGPL-3.0 license of the
// open-core. Source-available under the Open AgentHub Enterprise License
// (see ee/LICENSE); a valid subscription is required for production use.
// -----------------------------------------------------------------------------
using System.Net.Http.Headers;
using System.Security.Claims;
using System.Text.Json;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.Extensions.Options;
using Microsoft.IdentityModel.JsonWebTokens;
using Microsoft.IdentityModel.Protocols;
using Microsoft.IdentityModel.Protocols.OpenIdConnect;
using Microsoft.IdentityModel.Tokens;

namespace AgentHub.Api.Ee.Identity;

/// <summary>Which token or endpoint carries the user's groups (<c>Ee:Groups:Source</c>).</summary>
public enum GroupSourceKind
{
    /// <summary>The access token the frontend sends as bearer — the behaviour before #602.</summary>
    AccessToken,
    /// <summary>The ID token, sent by the frontend in <see cref="GroupSourceOptions.IdTokenHeader"/>.</summary>
    IdToken,
    /// <summary>The provider's OIDC userinfo endpoint, called with the user's access token.</summary>
    Userinfo,
}

/// <summary>Settings under <c>Ee:Groups</c>. See docs/enterprise-groups.md.</summary>
public sealed class GroupSourceOptions
{
    public const string IdTokenHeader = "X-AgentHub-Id-Token";
    public const string HttpClientName = "oidc-userinfo";

    public GroupSourceKind Source { get; init; } = GroupSourceKind.AccessToken;
    public string Claim { get; init; } = GroupClaims.DefaultClaim;
    /// <summary>How often a signed-in user's IdP groups are read again.</summary>
    public TimeSpan Refresh { get; init; } = TimeSpan.FromMinutes(5);
    /// <summary>How long to wait before reading again after the source could not be read.</summary>
    public TimeSpan RetryAfterFailure { get; init; } = TimeSpan.FromMinutes(1);
    /// <summary>How long the last synced IdP groups stay in force while the source cannot be read.</summary>
    public TimeSpan MaxStale { get; init; } = TimeSpan.FromMinutes(60);
    public TimeSpan UserinfoTimeout { get; init; } = TimeSpan.FromSeconds(5);
    /// <summary>Overrides the discovery document's userinfo_endpoint; empty uses discovery.</summary>
    public string? UserinfoEndpoint { get; init; }
    /// <summary>The audience an ID token must carry: the frontend's client id.</summary>
    public string ClientId { get; init; } = "agenthub";

    public static GroupSourceOptions From(IConfiguration cfg)
    {
        var section = cfg.GetSection("Ee:Groups");
        var source = (section["Source"] ?? "").Trim();
        var kind = source.ToLowerInvariant() switch
        {
            "" or "accesstoken" or "access_token" or "token" => GroupSourceKind.AccessToken,
            "idtoken" or "id_token" => GroupSourceKind.IdToken,
            "userinfo" => GroupSourceKind.Userinfo,
            // Refusing to start beats silently falling back: a typo here would otherwise read the
            // wrong token, and every group-based share and admin mapping would quietly stop applying.
            _ => throw new InvalidOperationException(
                $"Ee:Groups:Source '{source}' is not one of accessToken, idToken, userinfo."),
        };
        static TimeSpan Seconds(IConfigurationSection s, string key, double fallback, double min)
            => TimeSpan.FromSeconds(Math.Max(min, s.GetValue(key, fallback)));
        return new GroupSourceOptions
        {
            Source = kind,
            Claim = string.IsNullOrWhiteSpace(section["Claim"]) ? GroupClaims.DefaultClaim : section["Claim"]!.Trim(),
            Refresh = Seconds(section, "RefreshSeconds", 300, 10),
            RetryAfterFailure = Seconds(section, "RetryAfterFailureSeconds", 60, 5),
            MaxStale = TimeSpan.FromMinutes(Math.Max(0, section.GetValue("MaxStaleMinutes", 60.0))),
            UserinfoTimeout = Seconds(section, "UserinfoTimeoutSeconds", 5, 1),
            UserinfoEndpoint = string.IsNullOrWhiteSpace(section["UserinfoEndpoint"]) ? null : section["UserinfoEndpoint"]!.Trim(),
            ClientId = cfg["Oidc:ClientId"] ?? "agenthub",
        };
    }
}

/// <summary>The outcome of reading a user's groups: the groups, or why they could not be read.</summary>
public sealed record GroupLookup(IReadOnlyList<string>? Groups, string? Failure)
{
    public static GroupLookup Of(IReadOnlyList<string> groups) => new(groups, null);
    public static GroupLookup Unavailable(string reason) => new(null, reason);
}

/// <summary>Reads the signed-in user's groups from the configured source.</summary>
public interface IGroupSource
{
    Task<GroupLookup> ReadAsync(HttpContext ctx, CancellationToken ct);
}

public sealed class GroupSource : IGroupSource
{
    private readonly GroupSourceOptions _options;
    private readonly IHttpClientFactory _http;
    private readonly IOptionsMonitor<JwtBearerOptions> _bearer;
    private readonly JsonWebTokenHandler _tokens = new();

    public GroupSource(GroupSourceOptions options, IHttpClientFactory http, IOptionsMonitor<JwtBearerOptions> bearer)
    {
        _options = options;
        _http = http;
        _bearer = bearer;
    }

    public Task<GroupLookup> ReadAsync(HttpContext ctx, CancellationToken ct) => _options.Source switch
    {
        GroupSourceKind.IdToken => FromIdTokenAsync(ctx, ct),
        GroupSourceKind.Userinfo => FromUserinfoAsync(ctx, ct),
        _ => Task.FromResult(GroupLookup.Of(GroupClaims.Extract(ctx.User, _options.Claim))),
    };

    // The same discovery document and signing keys that authenticate the bearer token, so the
    // ID token is held to the issuer the backend already trusts rather than to a second setting.
    private Task<OpenIdConnectConfiguration> DiscoveryAsync(CancellationToken ct)
    {
        var manager = _bearer.Get(JwtBearerDefaults.AuthenticationScheme).ConfigurationManager
            ?? throw new InvalidOperationException("OIDC discovery is not configured.");
        return manager.GetConfigurationAsync(ct);
    }

    private async Task<GroupLookup> FromIdTokenAsync(HttpContext ctx, CancellationToken ct)
    {
        var raw = ctx.Request.Headers[GroupSourceOptions.IdTokenHeader].ToString();
        if (string.IsNullOrWhiteSpace(raw)) return GroupLookup.Unavailable("the request carried no ID token");

        OpenIdConnectConfiguration discovery;
        try { discovery = await DiscoveryAsync(ct); }
        catch (Exception e) when (e is not OperationCanceledException || !ct.IsCancellationRequested)
        { return GroupLookup.Unavailable("discovery failed: " + e.GetType().Name); }

        var result = await _tokens.ValidateTokenAsync(raw, new TokenValidationParameters
        {
            ValidIssuer = discovery.Issuer,
            IssuerSigningKeys = discovery.SigningKeys,
            // An ID token is issued to the client, not to an API; checking the client id stops an
            // ID token minted for another application at the same provider from vouching for groups.
            ValidAudience = _options.ClientId,
            ValidateLifetime = true,
            ClockSkew = TimeSpan.FromMinutes(2),
        });
        if (!result.IsValid)
            return GroupLookup.Unavailable("ID token rejected: " + result.Exception?.GetType().Name);

        // Without this, a valid ID token of one user replayed next to another user's access token
        // would hand the second user the first one's groups.
        var token = (JsonWebToken)result.SecurityToken;
        if (!SameSubject(ctx.User, token.Subject))
            return GroupLookup.Unavailable("ID token subject does not match the access token");

        return GroupLookup.Of(ClaimValues(token, _options.Claim));
    }

    private async Task<GroupLookup> FromUserinfoAsync(HttpContext ctx, CancellationToken ct)
    {
        var accessToken = BearerToken(ctx);
        if (string.IsNullOrEmpty(accessToken)) return GroupLookup.Unavailable("no access token to call userinfo with");

        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(ct);
        timeout.CancelAfter(_options.UserinfoTimeout);
        try
        {
            var endpoint = _options.UserinfoEndpoint ?? (await DiscoveryAsync(timeout.Token)).UserInfoEndpoint;
            if (string.IsNullOrWhiteSpace(endpoint))
                return GroupLookup.Unavailable("the provider's discovery document names no userinfo_endpoint");

            using var request = new HttpRequestMessage(HttpMethod.Get, endpoint);
            request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", accessToken);
            request.Headers.Accept.Add(new MediaTypeWithQualityHeaderValue("application/json"));
            using var response = await _http.CreateClient(GroupSourceOptions.HttpClientName)
                .SendAsync(request, HttpCompletionOption.ResponseHeadersRead, timeout.Token);
            if (!response.IsSuccessStatusCode)
                return GroupLookup.Unavailable($"userinfo answered {(int)response.StatusCode}");
            if (response.Content.Headers.ContentType?.MediaType is { } type && !type.Contains("json", StringComparison.OrdinalIgnoreCase))
                return GroupLookup.Unavailable($"userinfo answered {type}; only a JSON response is supported");

            await using var body = await response.Content.ReadAsStreamAsync(timeout.Token);
            using var json = await JsonDocument.ParseAsync(body, cancellationToken: timeout.Token);
            if (json.RootElement.ValueKind != JsonValueKind.Object)
                return GroupLookup.Unavailable("userinfo did not answer a JSON object");
            // OIDC Core 5.3.2: the sub in the response must match the token's, or the response
            // may belong to someone else (a misrouted or substituted answer).
            var sub = json.RootElement.TryGetProperty("sub", out var s) && s.ValueKind == JsonValueKind.String ? s.GetString() : null;
            if (!SameSubject(ctx.User, sub))
                return GroupLookup.Unavailable("userinfo subject does not match the access token");

            return GroupLookup.Of(json.RootElement.TryGetProperty(_options.Claim, out var claim)
                ? GroupClaims.Extract(JsonValues(claim))
                : []);
        }
        catch (OperationCanceledException) when (!ct.IsCancellationRequested)
        {
            return GroupLookup.Unavailable($"userinfo did not answer within {_options.UserinfoTimeout.TotalSeconds:0} s");
        }
        catch (HttpRequestException e) { return GroupLookup.Unavailable("userinfo unreachable: " + e.HttpRequestError); }
        catch (JsonException) { return GroupLookup.Unavailable("userinfo answered invalid JSON"); }
        catch (InvalidOperationException e) { return GroupLookup.Unavailable("discovery failed: " + e.GetType().Name); }
        catch (IOException) { return GroupLookup.Unavailable("userinfo connection failed"); }
    }

    // The token this request was authenticated with: the Authorization header, or the query
    // parameter a browser WebSocket has to use (the JwtBearer handler accepts it on /ws only).
    private static string? BearerToken(HttpContext ctx)
    {
        var header = ctx.Request.Headers.Authorization.ToString();
        if (header.StartsWith("Bearer ", StringComparison.OrdinalIgnoreCase)) return header[7..].Trim();
        return ctx.Request.Path.StartsWithSegments("/ws") ? ctx.Request.Query["access_token"].ToString() : null;
    }

    private static bool SameSubject(ClaimsPrincipal user, string? sub)
    {
        // JwtBearer maps "sub" to NameIdentifier by default; accept either spelling.
        var expected = user.FindFirstValue("sub") ?? user.FindFirstValue(ClaimTypes.NameIdentifier);
        return !string.IsNullOrEmpty(sub) && string.Equals(expected, sub, StringComparison.Ordinal);
    }

    // The payload is read as JSON rather than through the token's claim set, which flattens an
    // array into separate claims for some value types and a string for others.
    private static IReadOnlyList<string> ClaimValues(JsonWebToken token, string claim)
    {
        using var payload = JsonDocument.Parse(Base64UrlEncoder.DecodeBytes(token.EncodedPayload));
        return payload.RootElement.TryGetProperty(claim, out var value)
            ? GroupClaims.Extract(JsonValues(value))
            : [];
    }

    // Providers send groups as an array of strings or as one string; numbers (some providers
    // emit numeric ids) are kept as text, and anything nested is ignored rather than stringified.
    private static IEnumerable<string> JsonValues(JsonElement value) => value.ValueKind switch
    {
        JsonValueKind.Array => value.EnumerateArray().SelectMany(JsonValues),
        JsonValueKind.String => [value.GetString()!],
        JsonValueKind.Number => [value.GetRawText()],
        _ => [],
    };
}
