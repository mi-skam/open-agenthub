using AgentHub.Api.Models;
using AgentHub.Api.Persistence;
using AgentHub.Api.Services;

// The CLI host observes Pending and launches the real runtime from its saved home.
// Keep the mode transition and the stored row identical to the service's conversion.
sealed class ResumeFixture(PostgresSessionStore store) : IAgentPodRequests
{
    private readonly HttpClient _client = new();
    public int Starts;
    public async Task<SessionInfo> InfoAsync(string id)
    {
        var row = (await store.GetByIdAsync(id))!;
        return new SessionInfo { Id = id, Title = row.Title, Owner = row.Owner, Agent = row.Agent,
            Phase = row.Status, Mode = row.Mode, ConvertedFrom = row.ConvertedFrom, PodIp = "127.0.0.1" };
    }

    public async Task<SessionInfo> CreateAsync(CreateSessionRequest request)
    {
        if (request.Mode != SessionMode.Interactive || request.AutoApprove != false ||
            request.Schedule is not null || request.Prompt is not null) throw new InvalidOperationException();
        Interlocked.Increment(ref Starts);
        var id = Guid.NewGuid().ToString("N")[..12];
        await store.UpsertAsync(new SessionRecord
        {
            Id = id, Title = request.Title, Owner = "alice", CallbackToken = "proof-copy-" + id,
            Mode = request.Mode, Agent = AgentKind.Claude, Status = "Pending"
        });
        return await InfoAsync(id);
    }

    public async Task<SessionInfo> ConvertAsync(string id, ConvertSessionRequest request)
    {
        var row = (await store.GetByIdAsync(id))!;
        SessionConversion.Apply(row, SessionConversion.Validate(row, row.Status, request));
        if (!request.Resume || row.AutoApprove) throw new InvalidOperationException();
        Interlocked.Increment(ref Starts);
        row.Status = "Pending";
        await store.UpsertAsync(row);
        return await InfoAsync(id);
    }

    public Task<HttpResponseMessage> SendAsync(string sessionId, HttpRequestMessage request, HttpCompletionOption completion,
        TimeSpan timeout, CancellationToken ct) => request.RequestUri?.Host == "127.0.0.1"
        ? _client.SendAsync(request, completion, ct) : throw new InvalidOperationException();
    public Task ConfirmAsync(string sessionId, string? podIp, CancellationToken ct) => throw new InvalidOperationException();
}
