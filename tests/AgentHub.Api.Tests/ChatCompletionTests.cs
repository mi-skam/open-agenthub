using AgentHub.Api.Chat;
using AgentHub.Api.Models;
using Xunit;

namespace AgentHub.Api.Tests;

public class ChatCompletionTests
{
    [Fact]
    public void SummaryTakesLastNonemptyLineAndKeepsSurrogatePairsIntact()
    {
        Assert.Equal("finish", ChatCompletions.Line("start\n  finish \r\n\n"));
        Assert.Equal(new string('x', 198) + "…", ChatCompletions.Line(new string('x', 198) + "🚀more"));
    }

    [PostgreSqlFact]
    public async Task OnlyAnUnansweredChannelCanClaimOnceAcrossReplicas()
    {
        await using var db = await PostgresSharingDatabase.CreateAsync(pooling: false);
        await db.AddSessionAsync("alice", "s1");
        var store = new ChatCompletions(db.Configuration);
        var other = new ChatCompletions(db.Configuration);
        await store.InitializeAsync();
        var session = (await db.Sessions.GetByIdAsync("s1"))!;
        session.Mode = SessionMode.Interactive;
        foreach (var platform in new[] { "telegram", "slack" })
        {
            await store.BeginAsync("s1", "alice", platform, default);
            await other.QueueAsync(session, platform, "first", default);
        }
        await other.AnsweredAsync(session, "telegram", default);
        await store.QueueAsync(session, "telegram", "late", default);
        await store.QueueAsync(session, "slack", "last", default);
        Assert.Null(await other.ClaimAsync(default));
        await Task.Delay(3100);
        var claims = await Task.WhenAll(store.ClaimAsync(default), other.ClaimAsync(default));
        Assert.Equal(("s1", "alice", "slack", "last"), Assert.Single(claims, c => c.HasValue)!.Value);
        await store.ResetAsync("s1", false, default);
        Assert.False(await other.TrackedAsync("s1", default));
    }
}
