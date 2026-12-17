using AgentHub.Api.Persistence;
using Xunit;

namespace AgentHub.Api.Tests;

public class AutoApproveDefaultTests
{
    [PostgreSqlFact]
    public async Task Admin_override_survives_new_store_and_can_return_to_chart_default()
    {
        await using var db = await PostgresSharingDatabase.CreateAsync();
        var config = db.Configuration;
        var defaults = new SessionDefaultsStore(config);
        Assert.Equal(new SessionDefaults(true, true, false), await defaults.ReadAsync(default));

        await defaults.SetAsync(false, default);
        Assert.Equal(new SessionDefaults(false, true, true), await new SessionDefaultsStore(config).ReadAsync(default));
        config["AgentHub:DefaultAutoApprove"] = "false";
        var changed = new SessionDefaultsStore(config);
        await changed.SetAsync(true, default);
        Assert.Equal(new SessionDefaults(true, false, true), await changed.ReadAsync(default));
        await changed.SetAsync(null, default);
        Assert.Equal(new SessionDefaults(false, false, false), await changed.ReadAsync(default));
    }
}
