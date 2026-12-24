using AgentHub.Api.Persistence;
using Xunit;

namespace AgentHub.Api.Tests;

public class CommitTrailerTests
{
    [PostgreSqlFact]
    public async Task Admin_policy_is_edition_specific_and_personal_preferences_are_private()
    {
        await using var db = await PostgresSharingDatabase.CreateAsync();
        var community = new SessionDefaultsStore(db.Configuration);
        var enterprise = new SessionDefaultsStore(db.Configuration, new FakeEnterpriseLicense(true));
        Assert.True((await community.TrailerAsync("one", default)).Resolve(null));
        await community.SetTrailerAsync("one", false, default);
        Assert.False((await community.TrailerAsync("one", default)).Resolve(null));
        Assert.False((await community.TrailerAsync("one", default)).Resolve(true));
        await community.SetTrailerAsync(null, true, default);
        Assert.False((await community.TrailerAsync("one", default)).Resolve(true));
        Assert.False((await enterprise.TrailerAsync("one", default)).Resolve(true));
        Assert.True((await community.TrailerAsync("two", default)).Resolve(null));
        Assert.False((await community.TrailerAsync("two", default)).Resolve(false));
        await community.SetTrailerAsync(null, false, default);
        Assert.False((await community.TrailerAsync("two", default)).Resolve(true));
        Assert.False((await enterprise.TrailerAsync("two", default)).Resolve(true));
        await enterprise.SetTrailerAsync(null, true, default);
        Assert.True((await enterprise.TrailerAsync("one", default)).Resolve(false));
        Assert.False((await community.TrailerAsync("two", default)).Resolve(true));
    }
}
