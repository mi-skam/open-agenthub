// -----------------------------------------------------------------------------
// Open AgentHub Enterprise Edition — Which groups a session can be shared with.
// Part of the Enterprise Edition; NOT covered by the AGPL-3.0 license of the
// open-core. Source-available under the Open AgentHub Enterprise License
// (see ee/LICENSE); a valid subscription is required for production use.
// -----------------------------------------------------------------------------
using AgentHub.Api.Admin;

namespace AgentHub.Api.Ee.Identity;

/// <summary><c>Ee:Groups:ShareVisibility</c>: which groups a non-admin can find and share with.</summary>
public enum GroupShareScope
{
    /// <summary>Every group of the instance, from both sources (the default since #754).</summary>
    All,
    /// <summary>Only the groups the sharing user is in (the behaviour before #754).</summary>
    Member
}

/// <summary>
/// Decides which groups a session owner may find and name in a group share (#754). Admins always
/// see every group; everybody else sees every group under <see cref="GroupShareScope.All"/> and
/// only their own under <see cref="GroupShareScope.Member"/>. Only names are disclosed, never who
/// is in a group. See docs/session-sharing.md, "Which groups a session can be shared with".
/// </summary>
public sealed class GroupShareVisibility(UserGroupStore groups, AdminAccess admins, GroupShareScope scope)
{
    public const int SearchLimit = 20;

    public GroupShareScope Scope { get; } = scope;

    /// <summary>
    /// Reads <c>Ee:Groups:ShareVisibility</c>. A misspelling stops the backend: falling back to
    /// "all" would widen what users see without anyone having chosen it, and falling back to
    /// "member" would quietly take away what the admin asked for.
    /// </summary>
    public static GroupShareScope ScopeFrom(IConfiguration cfg)
    {
        var raw = cfg["Ee:Groups:ShareVisibility"];
        if (string.IsNullOrWhiteSpace(raw)) return GroupShareScope.All;
        return raw.Trim().ToLowerInvariant() switch
        {
            "all" => GroupShareScope.All,
            "member" => GroupShareScope.Member,
            _ => throw new InvalidOperationException(
                $"Ee:Groups:ShareVisibility '{raw}' is not one of all, member.")
        };
    }

    private async Task<bool> SeesEveryGroupAsync(string owner, CancellationToken ct)
        => Scope == GroupShareScope.All || await admins.IsAdminAsync(owner, ct);

    /// <summary>Group keys matching the query that the owner may share with, own groups first.</summary>
    public async Task<IReadOnlyList<string>> SearchAsync(string owner, string? query, CancellationToken ct = default)
    {
        var text = query?.Trim() ?? "";
        if (text.Length > 200) return [];
        return await groups.SearchShareableAsync(owner, text, await SeesEveryGroupAsync(owner, ct), SearchLimit, ct);
    }

    /// <summary>
    /// Whether the owner may name this group in a share. Outside the owner's own groups it has to
    /// exist (created here, or reported by the provider for somebody): a typo would otherwise
    /// become a grant that waits for a group of that name to appear and then opens the session
    /// to it.
    /// </summary>
    public async Task<bool> MayShareWithAsync(string owner, string group, CancellationToken ct = default)
    {
        if (await groups.IsMemberAsync(owner, group, ct)) return true;
        return await SeesEveryGroupAsync(owner, ct) && await groups.GroupExistsAsync(group, ct);
    }
}
