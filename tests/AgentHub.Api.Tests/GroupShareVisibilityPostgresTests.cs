using System.Security.Claims;
using AgentHub.Api.Admin;
using AgentHub.Api.Ee.Identity;
using AgentHub.Api.Ee.Sharing;
using AgentHub.Api.Models;
using AgentHub.Api.Persistence;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging.Abstractions;
using Xunit;

namespace AgentHub.Api.Tests;

/// <summary>
/// #754 against the real store: which groups a session owner can find and share with under
/// <c>Ee:Groups:ShareVisibility</c>, that a share with a group the owner is not in grants its
/// members exactly the chosen role and nothing to anybody else, and that the search answers only
/// the session's owner, with names only.
/// </summary>
public class GroupShareVisibilityPostgresTests
{
    private sealed record Rig(PostgresSharingDatabase Database, SessionAccessService Access,
        SessionSharingService Sessions, GroupShareVisibility Visibility) : IAsyncDisposable
    {
        public ValueTask DisposeAsync() => Database.DisposeAsync();

        public async Task<SessionAccessLevel> LevelAsync(string principal, string session)
            => (await Access.ResolveUserAsync(principal, session))?.Level ?? SessionAccessLevel.None;

        public SharingController Controller(string caller) => new(Sessions)
        {
            ControllerContext = new ControllerContext
            {
                HttpContext = new DefaultHttpContext
                {
                    User = new ClaimsPrincipal(new ClaimsIdentity([new Claim("preferred_username", caller)], "test"))
                }
            }
        };
    }

    // alice: IdP "release". bob: IdP "ops". carol: AgentHub "finance". "ghost" is only mapped to a
    // role, so nobody is in it. root is an admin through Ee:Admins and in no group.
    private static async Task<Rig> CreateAsync(GroupShareScope scope, bool licensed = true)
    {
        var database = await PostgresSharingDatabase.CreateAsync();
        foreach (var user in new[] { "alice", "bob", "carol", "dave", "root" })
            await database.AddUserAsync(user);
        await database.Groups.ReplaceGroupsAsync("alice", ["release"]);
        await database.Groups.ReplaceGroupsAsync("bob", ["ops"]);
        var finance = GroupClaims.ManagedKey("finance");
        await database.Groups.CreateManagedGroupAsync(finance, "root");
        await database.Groups.AddManagedMemberAsync(finance, "carol", "root");
        await database.Groups.SetGroupRoleAsync("ghost", UserGroupStore.UserRole);
        foreach (var (owner, id) in new[] { ("alice", "s1"), ("bob", "b1"), ("root", "r1") })
            await database.UpsertSessionAsync(new SessionRecord
            {
                Id = id, Owner = owner, Title = id, Mode = SessionMode.Interactive,
                ClaudeSessionId = $"claude-{id}", CallbackToken = $"callback-{id}"
            });

        var license = new FakeEnterpriseLicense(licensed);
        var admins = new AdminAccess(
            new ConfigurationBuilder().AddInMemoryCollection([new("Ee:Admins", "root")]).Build(),
            NullLogger<AdminAccess>.Instance, []);
        var visibility = new GroupShareVisibility(database.Groups, admins, scope);
        return new Rig(database, new SessionAccessService(database.Shares, license),
            new SessionSharingService(database.Shares, license, null, visibility), visibility);
    }

    [PostgreSqlFact]
    public async Task All_FindsEveryExistingGroup_OwnFirst_AndSharesWithAForeignGroupAtExactlyTheChosenRole()
    {
        await using var rig = await CreateAsync(GroupShareScope.All);

        // Every group that exists, from both sources; alice's own first; a role-only name is not a group.
        Assert.Equal(["release", "agenthub:finance", "ops"], await rig.Visibility.SearchAsync("alice", ""));
        Assert.Equal(["agenthub:finance"], await rig.Visibility.SearchAsync("alice", "FIN"));
        // The prefix is not part of what is matched, so "agenthub" does not list every AgentHub group.
        Assert.Empty(await rig.Visibility.SearchAsync("alice", "agenthub"));

        var share = await rig.Sessions.ShareWithGroupAsync("alice", "s1", "ops", ShareRole.Viewer);
        Assert.Equal("ops", share.Group);
        // The member gets the chosen role and no more; the sharer gains nothing on the group's side.
        Assert.Equal(SessionAccessLevel.Viewer, await rig.LevelAsync("bob", "s1"));
        Assert.Equal(SessionAccessLevel.None, await rig.LevelAsync("alice", "b1"));
        Assert.Equal(SessionAccessLevel.None, await rig.LevelAsync("carol", "s1"));
        Assert.Equal(SessionAccessLevel.None, await rig.LevelAsync("dave", "s1"));
        Assert.Contains("s1", (await rig.Sessions.ListSharedWithAsync("bob")).Select(s => s.Id));
        await rig.Sessions.ShareWithGroupAsync("alice", "s1", "agenthub:finance", ShareRole.Collaborator);
        Assert.Equal(SessionAccessLevel.Collaborator, await rig.LevelAsync("carol", "s1"));
        Assert.Equal(SessionAccessLevel.Viewer, await rig.LevelAsync("bob", "s1"));

        // A group nobody is in, or that does not exist, cannot be named (a typo must not wait for a group).
        await Assert.ThrowsAsync<ArgumentException>(() => rig.Sessions.ShareWithGroupAsync("alice", "s1", "ghost", ShareRole.Viewer));
        await Assert.ThrowsAsync<ArgumentException>(() => rig.Sessions.ShareWithGroupAsync("alice", "s1", "Ops", ShareRole.Viewer));
        // Only the owner, and somebody else's session id says nothing about the group.
        await Assert.ThrowsAsync<KeyNotFoundException>(() => rig.Sessions.ShareWithGroupAsync("dave", "s1", "ops", ShareRole.Viewer));
        await Assert.ThrowsAsync<KeyNotFoundException>(() => rig.Sessions.ShareWithGroupAsync("dave", "s1", "nope", ShareRole.Viewer));
        // Only the two share roles exist; anything else is refused before it reaches a row.
        await Assert.ThrowsAsync<ArgumentException>(() => rig.Sessions.ShareWithGroupAsync("alice", "s1", "ops", (ShareRole)7));
    }

    [PostgreSqlFact]
    public async Task Member_LimitsUsersToTheirOwnGroups_WhileAdminsSeeEveryGroup()
    {
        await using var rig = await CreateAsync(GroupShareScope.Member);

        Assert.Equal(["release"], await rig.Visibility.SearchAsync("alice", ""));
        Assert.Empty(await rig.Visibility.SearchAsync("dave", ""));
        var refused = await Assert.ThrowsAsync<ArgumentException>(() =>
            rig.Sessions.ShareWithGroupAsync("alice", "s1", "ops", ShareRole.Viewer));
        Assert.Contains("belong to", refused.Message);
        Assert.Equal(SessionAccessLevel.None, await rig.LevelAsync("bob", "s1"));
        await rig.Sessions.ShareWithGroupAsync("alice", "s1", "release", ShareRole.Viewer);

        Assert.Equal(["agenthub:finance", "ops", "release"], await rig.Visibility.SearchAsync("root", ""));
        await rig.Sessions.ShareWithGroupAsync("root", "r1", "ops", ShareRole.Viewer);
        Assert.Equal(SessionAccessLevel.Viewer, await rig.LevelAsync("bob", "r1"));
    }

    [PostgreSqlFact]
    public async Task SearchEndpoint_AnswersOnlyTheOwner_WithNamesOnly_AndNeedsALicence()
    {
        await using (var rig = await CreateAsync(GroupShareScope.All))
        {
            var ok = Assert.IsType<OkObjectResult>(await rig.Controller("alice").ListGroups("s1", "e", rig.Visibility, default));
            Assert.Equal(["release", "agenthub:finance"], Assert.IsAssignableFrom<IReadOnlyList<string>>(ok.Value));
            Assert.IsType<NotFoundResult>(await rig.Controller("bob").ListGroups("s1", "", rig.Visibility, default));
            Assert.IsType<NotFoundResult>(await rig.Controller("alice").ListGroups("missing", "", rig.Visibility, default));
        }
        await using (var unlicensed = await CreateAsync(GroupShareScope.All, licensed: false))
        {
            var refused = Assert.IsType<ObjectResult>(await unlicensed.Controller("alice").ListGroups("s1", "", unlicensed.Visibility, default));
            Assert.Equal(StatusCodes.Status402PaymentRequired, refused.StatusCode);
            await Assert.ThrowsAsync<LicenseRequiredException>(() =>
                unlicensed.Sessions.ShareWithGroupAsync("alice", "s1", "ops", ShareRole.Viewer));
        }
    }

    [Theory]
    [InlineData(null, GroupShareScope.All)]
    [InlineData("", GroupShareScope.All)]
    [InlineData("all", GroupShareScope.All)]
    [InlineData(" Member ", GroupShareScope.Member)]
    public void Scope_IsReadFromConfiguration(string? raw, GroupShareScope expected)
        => Assert.Equal(expected, GroupShareVisibility.ScopeFrom(
            new ConfigurationBuilder().AddInMemoryCollection([new("Ee:Groups:ShareVisibility", raw)]).Build()));

    [Fact]
    public void Scope_Misspelt_StopsTheBackend()
        => Assert.Throws<InvalidOperationException>(() => GroupShareVisibility.ScopeFrom(
            new ConfigurationBuilder().AddInMemoryCollection([new("Ee:Groups:ShareVisibility", "everyone")]).Build()));
}
