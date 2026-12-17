using AgentHub.Api.Models;
using AgentHub.Api.Persistence;
using AgentHub.Api.Services;
using Microsoft.Extensions.Logging.Abstractions;
using Xunit;

namespace AgentHub.Api.Tests;

/// <summary>
/// #621 against a real Postgres: which sessions the recovery pass looks at, that a deleted session
/// takes its interruption along, and that two backend replicas sharing one database restart a lost
/// session once — through the real advisory lock.
/// </summary>
public class SessionInterruptionPostgresTests
{
    private static async Task Add(PostgresPurgeDatabase db, string id, string status, SessionMode mode = SessionMode.Interactive)
    {
        await db.Sessions.UpsertAsync(new SessionRecord { Id = id, Owner = "alice", CallbackToken = "cb-" + id, Mode = mode });
        await db.Sessions.UpdateStatusAsync(id, status);
    }

    [PostgreSqlFact]
    public async Task Candidates_AreRunningSessions_AndThoseBeingRestarted()
    {
        await using var db = await PostgresPurgeDatabase.CreateAsync();
        var store = new PostgresSessionInterruptionStore(db.Config);
        await store.InitializeAsync();
        await Add(db, "running", SessionStatus.Running);
        await Add(db, "done", SessionStatus.Succeeded);
        await Add(db, "paused", SessionStatus.Paused);
        await Add(db, "scheduled", SessionStatus.Running, SessionMode.Scheduled);
        await Add(db, "restarting", SessionStatus.Pending);
        await Add(db, "gaveup", SessionStatus.Paused);
        var now = DateTime.UtcNow;
        await store.UpsertAsync(new("restarting", SessionInterruption.Restarting, 2, now, now, now.AddMinutes(1), "x"));
        await store.UpsertAsync(new("gaveup", SessionInterruption.GaveUp, 5, now, now, null, "why"));

        Assert.Equal(["restarting", "running"], (await store.ListCandidateIdsAsync()).Order());

        var rows = await store.GetManyAsync(["restarting", "gaveup", "running"]);
        Assert.Equal(2, rows["restarting"].Attempts);
        Assert.Equal("why", rows["gaveup"].Reason);
        Assert.False(rows.ContainsKey("running"));

        // A deleted session takes its interruption with it.
        await db.Sessions.DeleteAsync("restarting");
        Assert.Null(await store.GetAsync("restarting"));
    }

    [PostgreSqlFact]
    public async Task TwoReplicas_RestartALostSessionOnce()
    {
        await using var db = await PostgresPurgeDatabase.CreateAsync();
        var store = new PostgresSessionInterruptionStore(db.Config);
        await store.InitializeAsync();
        await Add(db, "lost", SessionStatus.Running);
        var runtime = new SlowRuntime();
        SessionInterruptionRecoveryService Replica() => new(new PostgresSessionInterruptionStore(db.Config), db.Sessions,
            runtime, new PostgresSessionExpiryLock(db.Config), new SessionInterruptionOptions(),
            NullLogger<SessionInterruptionRecoveryService>.Instance);

        await Task.WhenAll(Replica().RunOnceAsync(CancellationToken.None), Replica().RunOnceAsync(CancellationToken.None));

        Assert.Equal(1, runtime.Restarts);
        Assert.Equal(1, (await store.GetAsync("lost"))!.Attempts);
    }

    private sealed class SlowRuntime : ISessionRecoveryRuntime
    {
        private int _restarts;
        public int Restarts => _restarts;
        public Task<IReadOnlyDictionary<string, k8s.Models.V1Pod>> ListAgentPodsAsync(CancellationToken ct = default)
            => Task.FromResult<IReadOnlyDictionary<string, k8s.Models.V1Pod>>(new Dictionary<string, k8s.Models.V1Pod>());
        public Task<k8s.Models.V1Pod?> ReadAgentPodAsync(string sessionId, CancellationToken ct = default)
            => Task.FromResult<k8s.Models.V1Pod?>(null);
        public Task RemoveLostPodAsync(string sessionId, CancellationToken ct = default) => Task.CompletedTask;
        public async Task RestartInterruptedAsync(SessionRecord record, CancellationToken ct = default)
        {
            Interlocked.Increment(ref _restarts);
            // Long enough that the other replica's pass reaches the lock while this one holds it.
            await Task.Delay(1500, ct);
        }
    }
}
