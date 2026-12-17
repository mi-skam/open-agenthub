using AgentHub.Api.Chat;
using AgentHub.Api.Chat.Telegram;
using AgentHub.Api.Models;
using Xunit;

namespace AgentHub.Api.Tests;

public class ChatFollowUpTests
{
    [Theory]
    [InlineData(SessionMode.Autonomous, "Succeeded", true)]
    [InlineData(SessionMode.Autonomous, "Failed", true)]
    [InlineData(SessionMode.Autonomous, "Paused", false)]
    [InlineData(SessionMode.Autonomous, "Running", false)]
    [InlineData(SessionMode.Scheduled, "Scheduled", false)]
    [InlineData(SessionMode.Scheduled, "Succeeded", true)]
    [InlineData(SessionMode.Interactive, "Failed", false)]
    public void OnlyFinishedRunsCanStartFromChat(SessionMode mode, string phase, bool expected)
    {
        var session = new SessionInfo { Id = "s", Owner = "alice", Title = "Task", Mode = mode, Phase = phase };
        Assert.Equal(expected, ChatFollowUps.Qualifies(session));
    }

    [Theory]
    [InlineData("private", "12")]
    [InlineData("group", null)]
    [InlineData("supergroup", null)]
    public void AGroupMemberIsNotAPrivateSender(string kind, string? expected)
    {
        var update = TelegramUpdate.Parse($$$"""
            {"message":{"chat":{"id":12,"type":"{{{kind}}}"},"from":{"id":12},"text":"Continue"}}
            """);
        Assert.NotNull(update);
        Assert.Equal(expected, update.PrivateSender);
    }

    [PostgreSqlFact]
    public async Task ScheduleBurstReusesOnlyALiveCopyAcrossReplicas()
    {
        await using var db = await PostgresSharingDatabase.CreateAsync(pooling: false);
        await db.AddSessionAsync("alice", "source");
        await db.AddSessionAsync("alice", "copy");
        var first = new ChatCompletions(db.Configuration);
        var second = new ChatCompletions(db.Configuration);
        await first.InitializeAsync();
        Assert.Null(await second.RecentCopyAsync("source", default));
        await first.RememberCopyAsync("source", "copy", default);
        Assert.Equal("copy", await second.RecentCopyAsync("source", default));
        await db.Sessions.DeleteAsync("copy");
        Assert.Null(await first.RecentCopyAsync("source", default));
    }
}
