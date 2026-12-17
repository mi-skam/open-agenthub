using System.Text;
using AgentHub.Api.Models;
using AgentHub.Api.Persistence;
using AgentHub.Api.Services;
using AgentHub.Api.Storage;
using k8s;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging.Abstractions;
using Xunit;

namespace AgentHub.Api.Tests;

/// <summary>
/// A long session's transcript is read from its tail, never whole (#620): the object in storage
/// has no size limit, and reading it into one string exhausted the backend's heap.
/// </summary>
public class TranscriptTailTests
{
    private static string Line(int turn, int size = 200) =>
        $"{{\"type\":\"user\",\"message\":{{\"role\":\"user\",\"content\":\"turn {turn} {new string('x', size)}\"}}}}\n";

    private static string Lines(int from, int count, int size = 200) =>
        string.Concat(Enumerable.Range(from, count).Select(i => Line(i, size)));

    [Fact]
    public void Text_within_the_limit_is_kept_as_it_is()
    {
        var text = Lines(0, 3);
        var tail = TranscriptTail.FromText(text, text.Length);
        Assert.Equal(text, tail.Text);
        Assert.False(tail.Cut);
    }

    [Fact]
    public void A_cut_keeps_whole_lines_only()
    {
        var text = Lines(0, 10);
        var tail = TranscriptTail.FromText(text, Line(0).Length * 3 + 5);
        Assert.Equal(Lines(7, 3), tail.Text);
        Assert.Equal(Line(0).Length * 7, tail.StartByte);
    }

    [Fact]
    public void A_cut_right_after_a_newline_keeps_that_line()
    {
        var text = Lines(0, 10);
        var tail = TranscriptTail.FromText(text, Line(0).Length * 3);
        Assert.Equal(Lines(7, 3), tail.Text);
    }

    [Fact]
    public void A_single_line_longer_than_the_limit_shows_nothing()
    {
        var tail = TranscriptTail.FromText(Line(0, 5_000), 1_000);
        Assert.Equal("", tail.Text);
        Assert.True(tail.Cut);
    }

    [Fact]
    public async Task A_large_object_is_read_with_one_ranged_request()
    {
        var text = Lines(0, 1_000);
        var store = new RangeStore { ["k"] = text };
        var tail = await TranscriptTail.ReadAsync(store, "k", 10_000, default);
        Assert.Equal(TranscriptTail.FromText(text, 10_000), tail);
        Assert.Equal([(text.Length - 10_001L, 10_001L)], store.Ranges);
        Assert.Equal(0, store.WholeReads);
    }

    [Fact]
    public async Task The_conversation_of_a_long_session_is_its_newest_part_behind_a_marker()
    {
        var turns = TranscriptTail.MaxBytes / Line(0).Length * 3;
        var whole = Lines(0, turns);
        var store = new RangeStore { [Key] = whole };
        var service = Service(store, new Sessions());

        var entries = (await service.GetConversationAsync("alice", "s"))!;

        Assert.Equal("boundary", entries[0].Role);
        Assert.StartsWith("window:", entries[0].Tool);
        Assert.StartsWith($"turn {turns - 1} ", entries[^1].Text);
        Assert.Equal(NativeTranscript.Parse(TranscriptTail.FromText(whole, TranscriptTail.MaxBytes).Text).Count, entries.Count - 1);
        Assert.True(entries.Count - 1 < turns / 2);
        Assert.Equal(0, store.WholeReads);
        var page = ConversationPage.FromEntries("s", "Paused", entries, -1, 500);
        Assert.StartsWith("window:", page.ConversationId);
    }

    [Fact]
    public async Task A_short_conversation_has_no_marker()
    {
        var store = new RangeStore { [Key] = Lines(0, 3) };
        var entries = (await Service(store, new Sessions()).GetConversationAsync("alice", "s"))!;
        Assert.Equal(3, entries.Count);
        Assert.DoesNotContain(entries, e => e.Role == "boundary");
    }

    // The resume endpoint (#146) still hands the pod the whole file, streamed, with the same
    // join of object and database tail as on whole strings.
    [Theory]
    [InlineData("current")]
    [InlineData("frozen-overlapping")]
    [InlineData("frozen-apart")]
    [InlineData("database-older-than-window")]
    [InlineData("database-older-and-diverging")]
    [InlineData("database-only")]
    public async Task The_resume_file_is_streamed_with_the_same_join_as_before(string shape)
    {
        var turns = TranscriptTail.MaxBytes / Line(0).Length * 2;
        var whole = Lines(0, turns);
        var (stored, tail) = shape switch
        {
            "current" => (whole, Lines(turns - 20, 20)),
            "frozen-overlapping" => (whole, Lines(turns - 5, 30)),
            "frozen-apart" => (whole, Lines(turns + 100, 3)),
            // The database copy ends before the window starts: the join lies outside the window.
            "database-older-than-window" => (whole, Lines(100, 3)),
            // ...and continues differently from the object there: the rule cuts the object at the join.
            "database-older-and-diverging" => (whole, Lines(100, 2) + Lines(5_000_000, 2)),
            _ => (null, Lines(0, 3)),
        };
        var store = new RangeStore();
        if (stored is not null) store[Key] = stored;
        var service = Service(store, new Sessions { Tail = tail });

        await using var stream = (await service.OpenTranscriptFileAsync("alice", "s"))!;
        using var reader = new StreamReader(stream);
        var sent = await reader.ReadToEndAsync();

        var expected = await TranscriptReader.ReadTranscriptAsync(_ => Task.FromResult(stored), _ => Task.FromResult<string?>(tail));
        Assert.Equal(expected, sent);
        Assert.Equal(0, store.TextReads);
    }

    // The conversation shown is the newest window of the same joined text, never older turns
    // after newer ones (a database copy older than the window was appended after it once).
    [Theory]
    [InlineData("current")]
    [InlineData("frozen-overlapping")]
    [InlineData("frozen-apart")]
    [InlineData("database-older-than-window")]
    [InlineData("database-older-and-diverging")]
    public async Task The_conversation_shows_the_newest_part_of_the_same_join(string shape)
    {
        var turns = TranscriptTail.MaxBytes / Line(0).Length * 2;
        var whole = Lines(0, turns);
        var tail = shape switch
        {
            "current" => Lines(turns - 20, 20),
            "frozen-overlapping" => Lines(turns - 5, 30),
            "frozen-apart" => Lines(turns + 100, 3),
            "database-older-than-window" => Lines(100, 3),
            _ => Lines(100, 2) + Lines(5_000_000, 2),
        };
        var store = new RangeStore { [Key] = whole };
        var entries = (await Service(store, new Sessions { Tail = tail }).GetConversationAsync("alice", "s"))!;

        var joined = (await TranscriptReader.ReadTranscriptAsync(_ => Task.FromResult<string?>(whole), _ => Task.FromResult<string?>(tail)))!;
        var expected = NativeTranscript.Parse(joined).TakeLast(entries.Count - 1).Select(e => e.Text);
        Assert.Equal(expected, entries.Skip(1).Select(e => e.Text));
        Assert.Equal(0, store.TextReads);
    }

    // #620: a copy trimmed to the window fits it, so only its first line says it was cut.
    [Fact]
    public async Task A_trimmed_copy_shows_the_marker_and_resumes_without_its_line()
    {
        var kept = Lines(500, 20);
        var store = new RangeStore { [Key] = TranscriptTail.TrimmedLine + kept };
        var service = Service(store, new Sessions());

        var entries = (await service.GetConversationAsync("alice", "s"))!;
        Assert.Equal("boundary", entries[0].Role);
        Assert.Equal(21, entries.Count);

        await using var stream = (await service.OpenTranscriptFileAsync("alice", "s"))!;
        using var reader = new StreamReader(stream);
        Assert.Equal(kept, await reader.ReadToEndAsync());
    }

    [Fact]
    public async Task An_unknown_session_has_no_resume_file()
        => Assert.Null(await Service(new RangeStore(), new Sessions()).OpenTranscriptFileAsync("alice", "other"));

    // The service keys objects by a hash of the owner, not the name.
    private static readonly string Key = IArtifactStore.TranscriptKey(
        "u-" + Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(Encoding.UTF8.GetBytes("alice")))[..16].ToLowerInvariant(), "s");

    private static KubernetesSessionService Service(IArtifactStore store, ISessionStore sessions)
        => new(new ConfigurationBuilder().Build(), sessions, null!, store, null!, null!, null!, null!, null!, null!,
            null!, null!, NullLogger<KubernetesSessionService>.Instance,
            cluster: new Kubernetes(new KubernetesClientConfiguration { Host = "http://127.0.0.1:1" }));

    private sealed class RangeStore : IArtifactStore
    {
        private readonly Dictionary<string, byte[]> _objects = [];
        public readonly List<(long From, long Length)> Ranges = [];
        public int WholeReads;
        public int TextReads;
        public string this[string key] { set => _objects[key] = Encoding.UTF8.GetBytes(value); }

        public string PresignPut(string key, TimeSpan ttl) => throw new NotSupportedException();
        public string PresignGet(string key, TimeSpan ttl) => throw new NotSupportedException();
        public Task DeleteAsync(string key, CancellationToken ct = default) => Task.CompletedTask;
        public Task<string?> GetTextAsync(string key, CancellationToken ct = default)
        {
            if (!_objects.TryGetValue(key, out var bytes)) return Task.FromResult<string?>(null);
            TextReads++;
            WholeReads++;
            return Task.FromResult<string?>(Encoding.UTF8.GetString(bytes));
        }
        public Task<ArtifactObjectInfo?> HeadAsync(string key, CancellationToken ct = default)
            => Task.FromResult(_objects.TryGetValue(key, out var bytes) ? new ArtifactObjectInfo(bytes.Length, null) : null);
        public Task<Stream?> OpenReadAsync(string key, CancellationToken ct = default)
        {
            if (!_objects.TryGetValue(key, out var bytes)) return Task.FromResult<Stream?>(null);
            WholeReads++;
            return Task.FromResult<Stream?>(new MemoryStream(bytes, writable: false));
        }
        public Task<Stream?> OpenReadRangeAsync(string key, long from, long length, CancellationToken ct = default)
        {
            if (!_objects.TryGetValue(key, out var bytes)) return Task.FromResult<Stream?>(null);
            Ranges.Add((from, length));
            return Task.FromResult<Stream?>(new MemoryStream(bytes, (int)from, (int)Math.Min(length, bytes.Length - from), writable: false));
        }
    }

    private sealed class Sessions : ISessionStore
    {
        public string? Tail;
        private readonly SessionRecord _session = new() { Id = "s", Owner = "alice", Title = "t", Mode = SessionMode.Interactive, CallbackToken = "t" };
        public Task InitializeAsync(CancellationToken ct = default) => Task.CompletedTask;
        public Task UpsertAsync(SessionRecord r, CancellationToken ct = default) => Task.CompletedTask;
        public Task<SessionRecord?> GetAsync(string owner, string id, CancellationToken ct = default)
            => Task.FromResult(owner == "alice" && id == "s" ? _session : null);
        public Task<SessionRecord?> GetByIdAsync(string id, CancellationToken ct = default) => Task.FromResult(id == "s" ? _session : null);
        public Task<SessionRecord?> GetByCallbackTokenAsync(string token, CancellationToken ct = default) => Task.FromResult<SessionRecord?>(null);
        public Task<IReadOnlyList<SessionRecord>> ListAsync(string owner, CancellationToken ct = default) => Task.FromResult<IReadOnlyList<SessionRecord>>([]);
        public Task UpdateStatusAsync(string id, string status, CancellationToken ct = default) => Task.CompletedTask;
        public Task SetQuestionPendingAsync(string id, bool pending, CancellationToken ct = default) => Task.CompletedTask;
        public Task SetScrollbackAsync(string id, string text, CancellationToken ct = default) => Task.CompletedTask;
        public Task<string?> GetScrollbackAsync(string id, CancellationToken ct = default) => Task.FromResult<string?>(null);
        public Task<string?> GetTranscriptAsync(string id, CancellationToken ct = default) => Task.FromResult(Tail);
        public Task DeleteAsync(string id, CancellationToken ct = default) => Task.CompletedTask;
    }
}
