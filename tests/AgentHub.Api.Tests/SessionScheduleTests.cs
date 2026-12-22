using AgentHub.Api.Models;
using AgentHub.Api.Services;
using Xunit;

namespace AgentHub.Api.Tests;

public sealed class SessionScheduleTests
{
    [Theory]
    [InlineData("")]
    [InlineData("60 * * * *")]
    [InlineData("0 6 * * Monday")]
    [InlineData("* * * *")]
    [InlineData("0 0 0 * * *")]
    [InlineData("TZ=Etc/UTC 0 0 * * *")]
    public void CreateAndUpdateRejectInvalidSchedules(string expression)
        => Assert.Throws<ArgumentException>(() => SessionSchedule.Normalize(SessionMode.Scheduled, expression));

    [Fact]
    public void ScheduleRequiresScheduledMode()
    {
        Assert.Throws<ArgumentException>(() => SessionSchedule.Normalize(SessionMode.Interactive, "0 6 * * *"));
        Assert.Throws<ArgumentException>(() => SessionSchedule.Normalize(SessionMode.Scheduled, null));
        Assert.Null(SessionSchedule.Normalize(SessionMode.Interactive, null));
    }

    [Theory]
    [InlineData("0 6 * * 1-5", "2026-10-23T06:00:00Z")]
    [InlineData("@daily", "2026-10-23T00:00:00Z")]
    [InlineData("0 6 1 * 1", "2026-10-26T06:00:00Z")]
    [InlineData("0 6 */2 * 1", "2026-10-23T06:00:00Z")]
    [InlineData("0 6 ? * MON", "2026-10-26T06:00:00Z")]
    public void NextOccurrenceFollowsUtcAndControllerDaySemantics(string expression, string expected)
        => Assert.Equal(DateTimeOffset.Parse(expected), SessionSchedule.NextRun(expression, DateTimeOffset.Parse("2026-10-22T10:00:00Z")));

    [Fact]
    public void InvalidLegacyScheduleDoesNotBreakListing()
        => Assert.Null(SessionSchedule.NextRun("invalid", DateTimeOffset.UtcNow));

    [Fact]
    public void ScheduleDoesNotBypassScheduledRuntimeGuards()
    {
        var record = new AgentHub.Api.Persistence.SessionRecord
        {
            Id = "scheduled", Owner = "alice", Title = "Scheduled", Mode = SessionMode.Scheduled,
            Agent = AgentKind.Claude, AuthMode = AgentAuthMode.Subscription,
            AgentSessionId = "thread", CallbackToken = "token"
        };
        SessionUpdateValidator.Validate(record, new UpdateSessionRequest { Schedule = "0 9 * * *" });
        Assert.Throws<ArgumentException>(() => SessionUpdateValidator.Validate(record,
            new UpdateSessionRequest { Schedule = "0 9 * * *", CpuLimit = "4" }));
        Assert.Throws<ArgumentException>(() => SessionUpdateValidator.Validate(record,
            new UpdateSessionRequest { MemoryLimit = "8Gi" }));
    }

    [Fact]
    public void RemoteUpdateForwardsSchedule()
        => Assert.Equal("0 9 * * *", new RemoteUpdateSessionRequest { Schedule = "0 9 * * *" }.ToUpdate().Schedule);

    [Theory]
    [InlineData("Europe/Berlin", "30 2 * * *", "2026-03-28T02:00Z", "2026-03-30T00:30Z")]
    [InlineData("Europe/Berlin", "30 2 * * *", "2026-10-24T23:00Z", "2026-10-25T00:30Z")]
    [InlineData("Europe/Berlin", "30 2 * * *", "2026-10-25T00:45Z", "2026-10-25T01:30Z")]
    [InlineData("America/New_York", "30 2 * * *", "2026-03-07T08:00Z", "2026-03-09T06:30Z")]
    [InlineData("America/New_York", "30 1 * * *", "2026-11-01T04:30Z", "2026-11-01T05:30Z")]
    [InlineData("America/New_York", "30 1 * * *", "2026-11-01T05:30Z", "2026-11-01T06:30Z")]
    [InlineData("Europe/Berlin", "0 8 * * 1-5", "2026-03-27T07:00Z", "2026-03-30T06:00Z")]
    [InlineData("Etc/UTC", "0 8 * * 1-5", "2026-03-27T08:00Z", "2026-03-30T08:00Z")]
    public void NextInstant(string zone, string cron, string after, string expected)
    {
        Assert.Equal(zone, SessionSchedule.ValidateZone(SessionMode.Scheduled, zone));
        Assert.Equal(DateTimeOffset.Parse(expected), SessionSchedule.NextRun(cron, DateTimeOffset.Parse(after), zone));
    }

    [Fact]
    public void ZoneDefaultsAndValidation()
    {
        Assert.Equal("Etc/UTC", SessionSchedule.ValidateZone(SessionMode.Scheduled, null));
        foreach (var zone in new[] { "", "Local", "Earth/Nowhere", "Europe/../UTC", "europe/berlin" })
            Assert.Throws<ArgumentException>(() => SessionSchedule.ValidateZone(SessionMode.Scheduled, zone));
        Assert.Throws<ArgumentException>(() => SessionSchedule.ValidateZone(SessionMode.Interactive, "Etc/UTC"));
    }
}
