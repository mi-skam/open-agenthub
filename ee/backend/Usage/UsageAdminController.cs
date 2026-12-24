// -----------------------------------------------------------------------------
// Open AgentHub Enterprise Edition — Admin API for usage limits & group roles.
// Part of the Enterprise Edition; NOT covered by the AGPL-3.0 license of the
// open-core. Source-available under the Open AgentHub Enterprise License
// (see ee/LICENSE); a valid subscription is required for production use.
// -----------------------------------------------------------------------------
using System.Security.Claims;
using AgentHub.Api.Admin;
using AgentHub.Api.Ee.Identity;
using AgentHub.Api.Licensing;
using AgentHub.Api.Persistence;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace AgentHub.Api.Ee.Usage;

/// <summary>
/// Enterprise admin API: monthly API budgets (global / per group / per user) and the
/// group→role mapping (groups are read from the OAuth token at login). Every action
/// requires a valid enterprise license (402 otherwise) and an admin caller (403).
/// </summary>
[ApiController]
[Authorize]
[Route("api/ee/admin")]
public sealed class UsageAdminController : ControllerBase
{
    private readonly IEnterpriseLicense _license;
    private readonly AdminAccess _access;
    private readonly UsageLimitStore _limits;
    private readonly UserGroupStore _groups;
    private readonly IUserRoleStore _roles;
    private readonly UserDirectory _dir;

    public UsageAdminController(IEnterpriseLicense license, AdminAccess access,
        UsageLimitStore limits, UserGroupStore groups, IUserRoleStore roles, UserDirectory dir,
        ILogger<UsageAdminController>? log = null)
    {
        _log = log ?? Microsoft.Extensions.Logging.Abstractions.NullLogger<UsageAdminController>.Instance;
        _license = license;
        _access = access;
        _limits = limits;
        _groups = groups;
        _roles = roles;
        _dir = dir;
    }

    private readonly ILogger<UsageAdminController> _log;

    private string Owner =>
        User.FindFirstValue("preferred_username") ?? User.FindFirstValue(ClaimTypes.NameIdentifier) ?? "dev";

    private ObjectResult? LicenseFailure()
        => _license.Enabled
            ? null
            : StatusCode(StatusCodes.Status402PaymentRequired,
                new { error = "An active enterprise license is required." });

    private async Task<IActionResult?> GateAsync(CancellationToken ct)
    {
        if (LicenseFailure() is { } payment) return payment;
        if (!await _access.IsAdminAsync(Owner, ct)) return Forbid();
        return null;
    }

    // ---------------------------------------------------------------- Limits

    [HttpGet("limits")]
    public async Task<IActionResult> ListLimits(CancellationToken ct)
    {
        if (await GateAsync(ct) is { } fail) return fail;
        return Ok(await _limits.ListAsync(ct));
    }

    public sealed record SetLimitReq(string Scope, string? Target, double LimitUsd);

    [HttpPut("limits")]
    public async Task<IActionResult> SetLimit([FromBody] SetLimitReq req, CancellationToken ct)
    {
        if (await GateAsync(ct) is { } fail) return fail;
        try { await _limits.SetAsync(req.Scope, req.Target ?? "", req.LimitUsd, ct); }
        catch (ArgumentException e) { return BadRequest(new { error = e.Message }); }
        return Ok(await _limits.ListAsync(ct));
    }

    [HttpDelete("limits/{scope}")]
    public async Task<IActionResult> DeleteLimit(string scope, [FromQuery] string? target, CancellationToken ct)
    {
        if (await GateAsync(ct) is { } fail) return fail;
        try
        {
            return await _limits.DeleteAsync(scope, target ?? "", ct) ? NoContent() : NotFound();
        }
        catch (ArgumentException e) { return BadRequest(new { error = e.Message }); }
    }

    // ---------------------------------------------------------------- Groups & roles

    /// <summary>All known groups (IdP, created here, or only mapped to a role) with member counts.</summary>
    [HttpGet("groups")]
    public async Task<IActionResult> ListGroups(CancellationToken ct)
    {
        if (await GateAsync(ct) is { } fail) return fail;
        return Ok(await _groups.ListGroupsAsync(ct));
    }

    public sealed record SetRoleReq(string? Role);

    /// <summary>Maps a group to a role ("admin" | "user"); null clears the mapping.</summary>
    [HttpPut("groups/{group}/role")]
    public async Task<IActionResult> SetGroupRole(string group, [FromBody] SetRoleReq req, CancellationToken ct)
    {
        if (await GateAsync(ct) is { } fail) return fail;
        if (string.IsNullOrWhiteSpace(group)) return BadRequest(new { error = "Group name is required." });
        if (req.Role is not (null or UserGroupStore.AdminRole or UserGroupStore.UserRole))
            return BadRequest(new { error = $"Unknown role '{req.Role}'." });
        var name = GroupName(group);
        if (name.Length == 0) return BadRequest(new { error = "Group name is required." });

        await using (await _roles.LockAsync(ct))
        {
            var previous = await _groups.GetGroupRoleAsync(name, ct);
            await _groups.SetGroupRoleAsync(name, req.Role, ct);
            // Unmapping or downgrading the only admin group can leave nobody able to reach the
            // admin area; check the outcome with the real precedence rules and undo it if so.
            var known = await _dir.ListAsync(ct);
            if (!await _access.KeepsAnAdminAsync(known.Select(u => u.Owner), ct))
            {
                await _groups.SetGroupRoleAsync(name, previous, ct);
                return Conflict(new { error = "This would leave no admin. Make someone else an admin first." });
            }
            if (previous != req.Role)
                await _roles.AuditAsync(Owner, "group", name, previous, req.Role, ct);
        }
        return Ok(await _groups.ListGroupsAsync(ct));
    }

    // Routing decodes everything in a path segment except %2F, which it leaves encoded so it
    // cannot split the segment. Keycloak subgroup paths ("team/sub") contain slashes, and left
    // as "team%2Fsub" the mapping would never match a member.
    private static string Safe(string? value) => AgentHub.Api.Auth.ApiKeyFailureLimiter.LogSafe(value);

    private static string GroupName(string? routeValue)
        => GroupClaims.Normalize(Uri.UnescapeDataString(routeValue ?? ""));

    // ---------------------------------------------------------------- Groups created here

    public sealed record CreateGroupReq(string? Name);

    /// <summary>
    /// Creates a group in the admin area. It is a group of its own even when the identity
    /// provider has one of the same name: its key is "agenthub:" + name, and every share, role
    /// and limit names exactly one of the two. See docs/enterprise-groups.md.
    /// </summary>
    [HttpPost("groups")]
    public async Task<IActionResult> CreateGroup([FromBody] CreateGroupReq req, CancellationToken ct)
    {
        if (await GateAsync(ct) is { } fail) return fail;
        var name = GroupClaims.Normalize(req.Name ?? "");
        if (name.Length == 0) return BadRequest(new { error = "Group name is required." });
        if (name.Length > 200 || name.Any(char.IsControl))
            return BadRequest(new { error = "A group name has at most 200 characters and no control characters." });
        if (GroupClaims.IsManaged(name)) name = GroupClaims.DisplayName(name);
        if (name.Length == 0) return BadRequest(new { error = "Group name is required." });
        if (!await _groups.CreateManagedGroupAsync(GroupClaims.ManagedKey(name), Owner, ct))
            return Conflict(new { error = $"A group named {name} was already created here." });
        _log.LogInformation("Admin {Actor} created group {Group}", Safe(Owner), Safe(GroupClaims.ManagedKey(name)));
        return Ok(await _groups.ListGroupsAsync(ct));
    }

    /// <summary>Deletes a group created here (by key), its members and everything granted to it.</summary>
    [HttpDelete("groups/{group}")]
    public async Task<IActionResult> DeleteGroup(string group, CancellationToken ct)
    {
        if (await GateAsync(ct) is { } fail) return fail;
        var name = GroupName(group);
        if (!GroupClaims.IsManaged(name)) return NotFound(new { error = "Only groups created here can be deleted." });
        await using (await _roles.LockAsync(ct))
        {
            var members = await _groups.ListManagedMembersAsync(name, ct);
            if (!await _groups.DeleteManagedGroupAsync(name, ct)) return NotFound();
            // Deleting an admin-mapped group takes admin rights from its members; refuse it when
            // that leaves nobody, exactly as unmapping the role would be refused.
            if (!await _access.KeepsAnAdminAsync((await _dir.ListAsync(ct)).Select(u => u.Owner), ct))
            {
                await _groups.CreateManagedGroupAsync(name, Owner, ct);
                foreach (var member in members) await _groups.AddManagedMemberAsync(name, member.Owner, Owner, ct);
                return Conflict(new { error = "This would leave no admin. Make someone else an admin first." });
            }
            var role = await _groups.GetGroupRoleAsync(name, ct);
            await _groups.RevokeGrantsAsync(name, ct);
            if (role is not null) await _roles.AuditAsync(Owner, "group", name, role, null, ct);
        }
        _log.LogInformation("Admin {Actor} deleted group {Group}", Safe(Owner), Safe(name));
        return NoContent();
    }

    public sealed record GroupMembers(string Name, string DisplayName, bool Managed,
        IReadOnlyList<ManagedGroupMember> Members, IReadOnlyList<string> IdpMembers);

    /// <summary>Members of a group: added here (editable) for an AgentHub group, reported by the IdP (read-only) otherwise.</summary>
    [HttpGet("groups/{group}/members")]
    public async Task<IActionResult> ListMembers(string group, CancellationToken ct)
    {
        if (await GateAsync(ct) is { } fail) return fail;
        return Ok(await MembersAsync(GroupName(group), ct));
    }

    public sealed record MemberCandidate(string Owner, string? Email, string? DisplayName, bool Member);

    /// <summary>
    /// Users an admin can add to a group created here (#753): signed-in users whose username,
    /// name or email contains the query, each marked when already a member so the picker shows
    /// them without offering them twice. Admin-only like every action here; an admin already sees
    /// all users under Users &amp; seats, so this widens nothing. At most 20, because the picker
    /// narrows as the admin types instead of paging.
    /// </summary>
    [HttpGet("groups/{group}/candidates")]
    public async Task<IActionResult> MemberCandidates(string group, [FromQuery] string? query, CancellationToken ct)
    {
        if (await GateAsync(ct) is { } fail) return fail;
        var name = GroupName(group);
        if (!await _groups.ManagedGroupExistsAsync(name, ct)) return NotFound();
        var text = query?.Trim() ?? "";
        if (text.Length > 254) return Ok(Array.Empty<MemberCandidate>());
        var members = (await _groups.ListManagedMembersAsync(name, ct))
            .Select(m => m.Owner).ToHashSet(StringComparer.Ordinal);
        var users = await _dir.SearchAsync(text, 20, ct);
        return Ok(users.Select(u => new MemberCandidate(u.Owner, u.Email, u.DisplayName, members.Contains(u.Owner))).ToList());
    }

    /// <summary>Adds a known user to a group created here.</summary>
    [HttpPut("groups/{group}/members/{owner}")]
    public async Task<IActionResult> AddMember(string group, string owner, CancellationToken ct)
    {
        if (await GateAsync(ct) is { } fail) return fail;
        var name = GroupName(group);
        if (!await _groups.ManagedGroupExistsAsync(name, ct))
            return NotFound(new { error = $"{name} was not created here; members of IdP groups come from the identity provider." });
        // Only users who have signed in: owner names are case-sensitive keys elsewhere, and a
        // typo would otherwise create a membership that silently matches nobody.
        var target = (await _dir.ListAsync(ct))
            .FirstOrDefault(u => string.Equals(u.Owner, owner, StringComparison.OrdinalIgnoreCase));
        if (target is null) return NotFound(new { error = $"No user {owner} has signed in yet." });
        if (!await _groups.AddManagedMemberAsync(name, target.Owner, Owner, ct)) return NotFound();
        _log.LogInformation("Admin {Actor} added {Member} to group {Group}", Safe(Owner), Safe(target.Owner), Safe(name));
        return Ok(await MembersAsync(name, ct));
    }

    /// <summary>Removes a member added here; IdP members can only be removed at the provider.</summary>
    [HttpDelete("groups/{group}/members/{owner}")]
    public async Task<IActionResult> RemoveMember(string group, string owner, CancellationToken ct)
    {
        if (await GateAsync(ct) is { } fail) return fail;
        var name = GroupName(group);
        await using (await _roles.LockAsync(ct))
        {
            if (!await _groups.RemoveManagedMemberAsync(name, owner, ct)) return NotFound();
            if (!await _access.KeepsAnAdminAsync((await _dir.ListAsync(ct)).Select(u => u.Owner), ct))
            {
                await _groups.AddManagedMemberAsync(name, owner, Owner, ct);
                return Conflict(new { error = "This would leave no admin. Make someone else an admin first." });
            }
        }
        _log.LogInformation("Admin {Actor} removed {Member} from group {Group}", Safe(Owner), Safe(owner), Safe(name));
        return Ok(await MembersAsync(name, ct));
    }

    private async Task<GroupMembers> MembersAsync(string name, CancellationToken ct)
        => new(name, GroupClaims.DisplayName(name), await _groups.ManagedGroupExistsAsync(name, ct),
            await _groups.ListManagedMembersAsync(name, ct), await _groups.ListIdpMembersAsync(name, ct));
}
