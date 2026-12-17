using AgentHub.Api.Ee.Identity;
using AgentHub.Api.Ee.Sharing;
using AgentHub.Api.Models;
using AgentHub.Api.Persistence;
using Xunit;

namespace AgentHub.Api.Tests;

/// <summary>
/// #630 against the real store: a session shared with a group opens for its members, live, from
/// both group sources; leaving the group, an IdP sync that went stale, deleting the AgentHub group
/// or removing the share closes it; an IdP group never reaches a share made for the AgentHub group
/// of the same name, nor the reverse.
/// </summary>
public class SessionGroupSharePostgresTests
{
    private sealed record Rig(
        PostgresSharingDatabase Database,
        SessionAccessService Access,
        SessionSharingService Sessions) : IAsyncDisposable
    {
        public ValueTask DisposeAsync() => Database.DisposeAsync();
        public UserGroupStore Groups => Database.Groups;

        public Task AddAsync(string owner, string id, string? parent = null)
            => Database.UpsertSessionAsync(new SessionRecord
            {
                Id = id,
                Owner = owner,
                Title = id,
                Mode = SessionMode.Interactive,
                ClaudeSessionId = $"claude-{id}",
                CallbackToken = $"callback-{id}",
                ParentSessionId = parent
            });

        public async Task<SessionAccessLevel> LevelAsync(string principal, string session)
            => (await Access.ResolveUserAsync(principal, session))?.Level ?? SessionAccessLevel.None;

        public async Task<string[]> ListedAsync(string principal)
            => (await Sessions.ListSharedWithAsync(principal)).Select(session => session.Id).Order().ToArray();
    }

    private static async Task<Rig> CreateAsync(bool licensed = true)
    {
        var database = await PostgresSharingDatabase.CreateAsync();
        foreach (var user in new[] { "alice", "bob", "carol", "dave" })
            await database.AddUserAsync(user);
        var license = new FakeEnterpriseLicense(licensed);
        return new Rig(
            database,
            new SessionAccessService(database.Shares, license),
            new SessionSharingService(database.Shares, license, "https://hub.example.com"));
    }

    [PostgreSqlFact]
    public async Task IdpGroupShare_OpensForMembers_AndClosesWhenTheyLeaveOrTheSyncGoesStale()
    {
        await using var rig = await CreateAsync();
        await rig.AddAsync("alice", "s1");
        await rig.AddAsync("alice", "child", "s1");
        await rig.AddAsync("alice", "other");
        await rig.Groups.ReplaceGroupsAsync("alice", ["release"]);
        await rig.Groups.ReplaceGroupsAsync("bob", ["release"]);
        await rig.Groups.ReplaceGroupsAsync("carol", ["release"]);
        await rig.Groups.ReplaceGroupsAsync("dave", ["other-team"]);

        // Only a group the owner is in can be named.
        await Assert.ThrowsAsync<ArgumentException>(() =>
            rig.Sessions.ShareWithGroupAsync("alice", "s1", "other-team", ShareRole.Viewer));
        // Only the owner can share.
        await Assert.ThrowsAsync<KeyNotFoundException>(() =>
            rig.Sessions.ShareWithGroupAsync("bob", "s1", "release", ShareRole.Viewer));

        var created = await rig.Sessions.ShareWithGroupAsync("alice", "s1", "release", ShareRole.Viewer);
        Assert.Equal("release", created.Group);

        var opened = await rig.Access.ResolveUserAsync("bob", "s1");
        Assert.Equal(SessionAccessLevel.Viewer, opened!.Level);
        Assert.Equal("release", opened.SharedViaGroup);
        Assert.Equal(SessionAccessLevel.None, await rig.LevelAsync("dave", "s1"));
        Assert.Equal(SessionAccessLevel.None, await rig.LevelAsync("bob", "other"));
        Assert.Equal(SessionAccessLevel.Owner, await rig.LevelAsync("alice", "s1"));
        // A child is shared with whoever its parent is shared with (#410).
        var child = await rig.Access.ResolveUserAsync("bob", "child");
        Assert.Equal("s1", child!.InheritedFrom);
        Assert.Equal("release", child.SharedViaGroup);

        var listed = await rig.Sessions.ListSharedWithAsync("bob");
        Assert.Equal(["child", "s1"], listed.Select(session => session.Id).Order());
        var top = listed.Single(session => session.Id == "s1");
        Assert.Equal("release", top.SharedViaGroup);
        Assert.Equal("alice", top.SharedBy);
        Assert.Equal("Viewer", top.AccessRole);
        Assert.Empty(await rig.ListedAsync("alice"));
        Assert.True(await rig.Database.Shares.IsSharedAsync("s1"));
        Assert.True(await rig.Database.Shares.IsSharedAsync("child"));
        Assert.False(await rig.Database.Shares.IsSharedAsync("other"));

        var overview = await rig.Sessions.ListAsync("alice", "s1");
        Assert.Equal(["release"], overview.Groups!.Select(group => group.Group));
        Assert.Empty(overview.Users);

        // A role change reaches every member at once.
        await rig.Sessions.ShareWithGroupAsync("alice", "s1", "release", ShareRole.Collaborator);
        Assert.Equal(SessionAccessLevel.Collaborator, await rig.LevelAsync("carol", "s1"));

        // The IdP no longer reports bob in the group: closed at that sync.
        await rig.Groups.ReplaceGroupsAsync("bob", []);
        Assert.Equal(SessionAccessLevel.None, await rig.LevelAsync("bob", "s1"));
        Assert.Empty(await rig.ListedAsync("bob"));

        // The source stops answering for carol: once her last sync is older than MaxStale the
        // groups are dropped, and the session with them (fail closed).
        await Task.Delay(20);
        Assert.Equal(0, await rig.Groups.ExpireIdpGroupsAsync("carol", TimeSpan.FromHours(1)));
        Assert.Equal(SessionAccessLevel.Collaborator, await rig.LevelAsync("carol", "s1"));
        Assert.Equal(1, await rig.Groups.ExpireIdpGroupsAsync("carol", TimeSpan.Zero));
        Assert.Equal(SessionAccessLevel.None, await rig.LevelAsync("carol", "s1"));
    }

    [PostgreSqlFact]
    public async Task AgentHubGroupShare_IsNotReachedByTheIdpGroupOfTheSameName_AndDiesWithTheGroup()
    {
        await using var rig = await CreateAsync();
        await rig.AddAsync("alice", "s1");
        var ops = GroupClaims.ManagedKey("ops");
        await rig.Groups.CreateManagedGroupAsync(ops, "root");
        await rig.Groups.AddManagedMemberAsync(ops, "alice", "root");
        await rig.Groups.AddManagedMemberAsync(ops, "bob", "root");
        // carol is in the identity provider's "ops", and the provider even tries the key.
        await rig.Groups.ReplaceGroupsAsync("carol", GroupClaims.Extract(["ops", "agenthub:ops", "/agenthub:ops"]));

        await rig.Sessions.ShareWithGroupAsync("alice", "s1", ops, ShareRole.Viewer);
        Assert.Equal(SessionAccessLevel.Viewer, await rig.LevelAsync("bob", "s1"));
        Assert.Equal(ops, (await rig.Access.ResolveUserAsync("bob", "s1"))!.SharedViaGroup);
        Assert.Equal(SessionAccessLevel.None, await rig.LevelAsync("carol", "s1"));
        Assert.Empty(await rig.ListedAsync("carol"));
        // And the reverse: alice is not in the IdP "ops", so she cannot share with it.
        await Assert.ThrowsAsync<ArgumentException>(() =>
            rig.Sessions.ShareWithGroupAsync("alice", "s1", "ops", ShareRole.Viewer));

        // Removal in the admin area closes the session on the next request, no sign-in needed.
        await rig.Groups.RemoveManagedMemberAsync(ops, "bob");
        Assert.Equal(SessionAccessLevel.None, await rig.LevelAsync("bob", "s1"));
        await rig.Groups.AddManagedMemberAsync(ops, "bob", "root");
        Assert.Equal(SessionAccessLevel.Viewer, await rig.LevelAsync("bob", "s1"));

        // Deleting the group revokes the share, so a group created again under the name starts empty.
        await rig.Groups.DeleteManagedGroupAsync(ops);
        await rig.Groups.RevokeGrantsAsync(ops);
        Assert.Empty((await rig.Sessions.ListAsync("alice", "s1")).Groups!);
        await rig.Groups.CreateManagedGroupAsync(ops, "root");
        await rig.Groups.AddManagedMemberAsync(ops, "dave", "root");
        Assert.Equal(SessionAccessLevel.None, await rig.LevelAsync("dave", "s1"));
        Assert.False(await rig.Database.Shares.IsSharedAsync("s1"));
    }

    [PostgreSqlFact]
    public async Task PersonAndGroupShares_TheStrongerWins_AndRemovingOneLeavesTheOther()
    {
        await using var rig = await CreateAsync();
        await rig.AddAsync("alice", "s1");
        await rig.Groups.ReplaceGroupsAsync("alice", ["release"]);
        await rig.Groups.ReplaceGroupsAsync("bob", ["release"]);

        await rig.Sessions.ShareWithUserAsync("alice", "s1", "bob", ShareRole.Viewer);
        await rig.Sessions.ShareWithGroupAsync("alice", "s1", "release", ShareRole.Collaborator);
        var both = await rig.Access.ResolveUserAsync("bob", "s1");
        Assert.Equal(SessionAccessLevel.Collaborator, both!.Level);
        Assert.Equal("release", both.SharedViaGroup);
        Assert.Equal(["s1"], await rig.ListedAsync("bob"));

        // Equal roles: the share for the person is the reason given.
        await rig.Sessions.ShareWithUserAsync("alice", "s1", "bob", ShareRole.Collaborator);
        Assert.Null((await rig.Access.ResolveUserAsync("bob", "s1"))!.SharedViaGroup);

        await rig.Sessions.UnshareUserAsync("alice", "s1", "bob");
        Assert.Equal(SessionAccessLevel.Collaborator, await rig.LevelAsync("bob", "s1"));
        await rig.Sessions.UnshareGroupAsync("alice", "s1", "release");
        Assert.Equal(SessionAccessLevel.None, await rig.LevelAsync("bob", "s1"));
        await Assert.ThrowsAsync<KeyNotFoundException>(() => rig.Sessions.UnshareGroupAsync("alice", "s1", "release"));
    }

    [PostgreSqlFact]
    public async Task TheOwnerCanRemoveAGroupShare_AfterLeavingTheGroup_AndDeletingTheSessionLeavesNoRow()
    {
        await using var rig = await CreateAsync();
        await rig.AddAsync("alice", "s1");
        await rig.AddAsync("alice", "s2");
        await rig.Groups.ReplaceGroupsAsync("alice", ["release"]);
        await rig.Groups.ReplaceGroupsAsync("bob", ["release"]);
        await rig.Sessions.ShareWithGroupAsync("alice", "s1", "release", ShareRole.Viewer);
        await rig.Sessions.ShareWithGroupAsync("alice", "s2", "release", ShareRole.Viewer);

        await rig.Groups.ReplaceGroupsAsync("alice", []);
        // The grant stays (as a project share does) and can still be taken back.
        Assert.Equal(SessionAccessLevel.Viewer, await rig.LevelAsync("bob", "s1"));
        await rig.Sessions.UnshareGroupAsync("alice", "s1", "release");
        Assert.Equal(SessionAccessLevel.None, await rig.LevelAsync("bob", "s1"));

        await rig.Database.Shares.DeleteForSessionAsync("s2");
        Assert.Equal(0L, await rig.Database.ScalarAsync<long>("SELECT count(*) FROM session_group_shares"));
    }

    [PostgreSqlFact]
    public async Task WithoutALicence_AGroupShareOpensNothing_AndCannotBeMade()
    {
        await using var licensed = await CreateAsync();
        await licensed.AddAsync("alice", "s1");
        await licensed.Groups.ReplaceGroupsAsync("alice", ["release"]);
        await licensed.Groups.ReplaceGroupsAsync("bob", ["release"]);
        await licensed.Sessions.ShareWithGroupAsync("alice", "s1", "release", ShareRole.Collaborator);

        var license = new FakeEnterpriseLicense(false);
        var access = new SessionAccessService(licensed.Database.Shares, license);
        var sessions = new SessionSharingService(licensed.Database.Shares, license, null);
        Assert.Null(await access.ResolveUserAsync("bob", "s1"));
        await Assert.ThrowsAsync<LicenseRequiredException>(() =>
            sessions.ShareWithGroupAsync("alice", "s1", "release", ShareRole.Viewer));
        await Assert.ThrowsAsync<LicenseRequiredException>(() => sessions.ListSharedWithAsync("bob"));
        // The stored grant applies again once the licence is back.
        Assert.Equal(SessionAccessLevel.Collaborator, await licensed.LevelAsync("bob", "s1"));
    }
}
