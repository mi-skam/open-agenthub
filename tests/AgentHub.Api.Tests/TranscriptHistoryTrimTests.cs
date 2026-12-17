using System.Text;
using AgentHub.Api.Models;
using AgentHub.Api.Persistence;
using AgentHub.Api.Services;
using AgentHub.Api.Storage;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging.Abstractions;
using Xunit;

namespace AgentHub.Api.Tests;

/// <summary>
/// The one-time trim of stored transcript copies above the history window (#620): only the
/// readable copy, only of sessions nothing can upload to, idempotent, one replica at a time.
/// </summary>
public class TranscriptHistoryTrimTests
{
    private const int Window = 1024 * 1024;

    private static string Lines(int from, int count) =>
        string.Concat(Enumerable.Range(from, count).Select(i => $"{{\"type\":\"user\",\"message\":{{\"content\":\"turn {i} {new string('x', 300)}\"}}}}\n"));

    private static string Key(string id, string name = "transcript.jsonl") => $"sessions/u-owner/{id}/{name}";

    private static TranscriptHistoryTrim Trim(Store store, Locks locks, params string[] busy)
        => new(store, new Sessions("idle", "busy", "locked", "gen"), locks,
            new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?> { ["AgentHub:HistoryMaxMiB"] = "1" }).Build(),
            NullLogger<TranscriptHistoryTrim>.Instance, hasProducer: (id, _) => Task.FromResult(busy.Contains(id)));

    [Fact]
    public async Task An_idle_session_keeps_the_newest_window_of_its_copy_and_nothing_else_changes()
    {
        var whole = Lines(0, 10_000);
        var store = new Store
        {
            [Key("idle")] = whole,
            [Key("idle", "claude-state.tgz")] = whole,
            [Key("idle", "scrollback.log")] = whole,
            [Key("gen", "executions/2/transcript.jsonl")] = whole,
        };
        var result = await Trim(store, new Locks()).RunAsync(default);

        Assert.True(result.Ran);
        Assert.Equal(2, result.Trimmed);
        var kept = store.Text(Key("idle"));
        var expected = TranscriptTail.TrimmedLine + TranscriptTail.FromText(whole, Window - TranscriptTail.TrimmedLineBytes).Text;
        Assert.Equal(expected, kept);
        Assert.True(Encoding.UTF8.GetByteCount(kept) <= Window);
        Assert.EndsWith(Lines(9_999, 1), kept);
        Assert.Equal(expected, store.Text(Key("gen", "executions/2/transcript.jsonl")));
        Assert.Equal(whole, store.Text(Key("idle", "claude-state.tgz")));
        Assert.Equal(whole, store.Text(Key("idle", "scrollback.log")));
        Assert.Equal(["application/x-ndjson", "application/x-ndjson"], store.Puts.Select(p => p.ContentType));
    }

    [Fact]
    public async Task A_second_pass_finds_everything_within_the_window()
    {
        var store = new Store { [Key("idle")] = Lines(0, 10_000), [Key("gen")] = Lines(0, 3) };
        var trim = Trim(store, new Locks());
        await trim.RunAsync(default);
        var puts = store.Puts.Count;

        var again = await trim.RunAsync(default);

        Assert.Equal(0, again.Trimmed);
        Assert.Equal(2, again.Within);
        Assert.Equal(puts, store.Puts.Count);
    }

    [Fact]
    public async Task Sessions_that_may_still_upload_or_are_locked_or_unknown_are_left_alone()
    {
        var whole = Lines(0, 10_000);
        var store = new Store { [Key("busy")] = whole, [Key("locked")] = whole, [Key("orphan")] = whole };

        var result = await Trim(store, new Locks("locked"), "busy").RunAsync(default);

        Assert.Equal(0, result.Trimmed);
        Assert.Equal(3, result.Skipped);
        Assert.Empty(store.Puts);
    }

    [Fact]
    public async Task Only_one_replica_runs_a_pass()
    {
        var store = new Store { [Key("idle")] = Lines(0, 10_000) };
        var result = await Trim(store, new Locks(TranscriptHistoryTrim.PassLock)).RunAsync(default);
        Assert.False(result.Ran);
        Assert.Empty(store.Puts);
    }

    private sealed class Locks(params string[] held) : ISessionExpiryLock
    {
        public Task<IAsyncDisposable?> TryAcquireAsync(string sessionId, CancellationToken ct = default)
            => Task.FromResult(held.Contains(sessionId) ? null : (IAsyncDisposable?)new Released());
        private sealed class Released : IAsyncDisposable { public ValueTask DisposeAsync() => ValueTask.CompletedTask; }
    }

    private sealed class Store : IArtifactStore
    {
        private readonly SortedDictionary<string, byte[]> _objects = new(StringComparer.Ordinal);
        public readonly List<(string Key, string? ContentType)> Puts = [];
        public string this[string key] { set => _objects[key] = Encoding.UTF8.GetBytes(value); }
        public string Text(string key) => Encoding.UTF8.GetString(_objects[key]);

        public string PresignPut(string key, TimeSpan ttl) => throw new NotSupportedException();
        public string PresignGet(string key, TimeSpan ttl) => throw new NotSupportedException();
        public Task DeleteAsync(string key, CancellationToken ct = default) => Task.CompletedTask;
        public Task<string?> GetTextAsync(string key, CancellationToken ct = default)
            => Task.FromResult(_objects.TryGetValue(key, out var bytes) ? Encoding.UTF8.GetString(bytes) : null);
        public Task<ArtifactObjectInfo?> HeadAsync(string key, CancellationToken ct = default)
            => Task.FromResult(_objects.TryGetValue(key, out var bytes) ? new ArtifactObjectInfo(bytes.Length, null) : null);
        public Task<Stream?> OpenReadRangeAsync(string key, long from, long length, CancellationToken ct = default)
            => Task.FromResult<Stream?>(_objects.TryGetValue(key, out var bytes)
                ? new MemoryStream(bytes, (int)from, (int)Math.Min(length, bytes.Length - from), writable: false) : null);
        public async Task<bool> TryPutStreamAsync(string key, Stream content, string? contentType, long? contentLength = null, CancellationToken ct = default)
        {
            using var copy = new MemoryStream();
            await content.CopyToAsync(copy, ct);
            _objects[key] = copy.ToArray();
            Puts.Add((key, contentType));
            return true;
        }
        public async IAsyncEnumerable<string> ListSessionPrefixesAsync([System.Runtime.CompilerServices.EnumeratorCancellation] CancellationToken ct = default)
        {
            await Task.Yield();
            foreach (var prefix in _objects.Keys.Select(k => string.Join('/', k.Split('/').Take(3)) + "/").Distinct().ToList()) yield return prefix;
        }
        public async IAsyncEnumerable<ArtifactListing> ListObjectsAsync(string prefix, [System.Runtime.CompilerServices.EnumeratorCancellation] CancellationToken ct = default)
        {
            await Task.Yield();
            foreach (var (key, bytes) in _objects.Where(o => o.Key.StartsWith(prefix, StringComparison.Ordinal)).ToList())
                yield return new ArtifactListing(key, bytes.Length);
        }
    }

    private sealed class Sessions(params string[] ids) : ISessionStore
    {
        private SessionRecord? Find(string id) => ids.Contains(id)
            ? new SessionRecord { Id = id, Owner = "owner", Title = "t", Mode = SessionMode.Interactive, CallbackToken = "t" } : null;
        public Task InitializeAsync(CancellationToken ct = default) => Task.CompletedTask;
        public Task UpsertAsync(SessionRecord r, CancellationToken ct = default) => Task.CompletedTask;
        public Task<SessionRecord?> GetAsync(string owner, string id, CancellationToken ct = default) => Task.FromResult(Find(id));
        public Task<SessionRecord?> GetByIdAsync(string id, CancellationToken ct = default) => Task.FromResult(Find(id));
        public Task<SessionRecord?> GetByCallbackTokenAsync(string token, CancellationToken ct = default) => Task.FromResult<SessionRecord?>(null);
        public Task<IReadOnlyList<SessionRecord>> ListAsync(string owner, CancellationToken ct = default) => Task.FromResult<IReadOnlyList<SessionRecord>>([]);
        public Task UpdateStatusAsync(string id, string status, CancellationToken ct = default) => Task.CompletedTask;
        public Task SetQuestionPendingAsync(string id, bool pending, CancellationToken ct = default) => Task.CompletedTask;
        public Task SetScrollbackAsync(string id, string text, CancellationToken ct = default) => Task.CompletedTask;
        public Task<string?> GetScrollbackAsync(string id, CancellationToken ct = default) => Task.FromResult<string?>(null);
        public Task DeleteAsync(string id, CancellationToken ct = default) => Task.CompletedTask;
    }
}
