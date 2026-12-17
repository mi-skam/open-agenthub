// -----------------------------------------------------------------------------
// Open AgentHub Enterprise Edition — keeping a user's IdP groups current.
// Part of the Enterprise Edition; NOT covered by the AGPL-3.0 license of the
// open-core. Source-available under the Open AgentHub Enterprise License
// (see ee/LICENSE); a valid subscription is required for production use.
// -----------------------------------------------------------------------------
using System.Collections.Concurrent;

namespace AgentHub.Api.Ee.Identity;

/// <summary>
/// Mirrors a signed-in user's IdP groups into <see cref="UserGroupStore"/>, at most once per
/// <see cref="GroupSourceOptions.Refresh"/> per user and replica. The schedule doubles as the
/// cache of a userinfo source: one call per user per interval, not per request.
/// </summary>
/// <remarks>
/// When the source cannot be read, the last synced groups stay in force for
/// <see cref="GroupSourceOptions.MaxStale"/> and are dropped after that, and the next attempt
/// waits <see cref="GroupSourceOptions.RetryAfterFailure"/>. Retrying on every request instead
/// would put a timed-out userinfo call in front of each request of every signed-in user for as
/// long as the provider is down.
/// </remarks>
public sealed class IdpGroupSync
{
    private readonly IGroupSource _source;
    private readonly UserGroupStore _store;
    private readonly GroupSourceOptions _options;
    private readonly ILogger<IdpGroupSync> _log;
    private readonly TimeProvider _time;
    private readonly ConcurrentDictionary<string, DateTimeOffset> _due = new(StringComparer.Ordinal);

    public IdpGroupSync(IGroupSource source, UserGroupStore store, GroupSourceOptions options,
        ILogger<IdpGroupSync> log, TimeProvider? time = null)
    {
        _source = source;
        _store = store;
        _options = options;
        _log = log;
        _time = time ?? TimeProvider.System;
    }

    /// <summary>Syncs the owner's groups when due; returns the lookup, or null when not due.</summary>
    public async Task<GroupLookup?> SyncIfDueAsync(string owner, HttpContext ctx, CancellationToken ct)
    {
        var now = _time.GetUtcNow();
        if (_due.TryGetValue(owner, out var due) && now < due) return null;
        // Claimed before the read so concurrent requests of the same user do not all call the
        // provider; a request that loses the race simply skips this round.
        _due[owner] = now + _options.Refresh;

        GroupLookup lookup;
        try { lookup = await _source.ReadAsync(ctx, ct); }
        catch (Exception e) when (e is not OperationCanceledException)
        {
            lookup = GroupLookup.Unavailable(e.GetType().Name);
        }

        if (lookup.Groups is { } groups)
        {
            await _store.ReplaceGroupsAsync(owner, groups, ct);
            return lookup;
        }

        _due[owner] = now + _options.RetryAfterFailure;
        var dropped = await _store.ExpireIdpGroupsAsync(owner, _options.MaxStale, ct);
        if (dropped > 0)
            _log.LogWarning("Groups of {Owner} could not be read from {Source} ({Reason}) for longer than {Minutes} min; "
                + "dropped their {Count} IdP group membership(s) until the source answers again.",
                AgentHub.Api.Auth.ApiKeyFailureLimiter.LogSafe(owner), _options.Source, lookup.Failure, _options.MaxStale.TotalMinutes, dropped);
        else
            _log.LogWarning("Groups of {Owner} could not be read from {Source} ({Reason}); keeping the last synced groups.",
                AgentHub.Api.Auth.ApiKeyFailureLimiter.LogSafe(owner), _options.Source, lookup.Failure);
        return lookup;
    }

    /// <summary>Forgets the schedule so a failed store write is retried on the next request.</summary>
    public void Reset(string owner) => _due.TryRemove(owner, out _);
}
