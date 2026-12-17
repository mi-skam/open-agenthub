using System.Security.Cryptography;
using System.Text;
using AgentHub.Api.Storage;
using Microsoft.Extensions.Configuration;

namespace AgentHub.Api.Services;

/// <summary>
/// The newest part of a provider transcript, read without loading the rest (#620).
/// </summary>
/// <param name="Text">Whole JSONL lines from <see cref="StartByte"/> to the end.</param>
/// <param name="StartByte">Where <see cref="Text"/> starts in the object; zero when nothing was cut.</param>
public sealed record TranscriptTail(string Text, long StartByte)
{
    public const int DefaultMiB = 8;
    public const int MinMiB = 1;
    // An upper bound, so that a slip such as 800 cannot bring back the whole-file reads the
    // window exists to prevent; memory per read grows with the window (docs/transcripts.md).
    public const int MaxMiB = 64;

    /// <summary>The configured window in bytes, clamped.</summary>
    public static int Bytes(int mib) => Math.Clamp(mib, MinMiB, MaxMiB) * 1024 * 1024;

    public static int Bytes(IConfiguration configuration)
        => Bytes(configuration.GetValue("AgentHub:HistoryMaxMiB", DefaultMiB));

    /// <summary>
    /// How much of a transcript the hub reads to show a conversation, by default. The object in storage is
    /// the provider's whole file and has no size limit: the pod uploads it as it is. Reading it
    /// whole into one string per page exhausted the heap of a backend held to the chart's 512 Mi
    /// limit: a 47 MB transcript failed now and then, a 190 MB one on every open. 8 MiB of JSONL
    /// is roughly 1,400 conversation entries; docs/transcripts.md has the measurements.
    /// </summary>
    public const int MaxBytes = DefaultMiB * 1024 * 1024;

    public bool Cut => StartByte > 0;

    /// <summary>
    /// The first line of a stored copy that was cut to the window, by the pod or by
    /// <see cref="TranscriptHistoryTrim"/>. Without it a trimmed copy reads like a whole one, and
    /// the Workspace would end "Load earlier" at a turn from the middle of the conversation
    /// without saying that what came before is gone. The parsers ignore its type; the resume
    /// endpoint and the pod's catch-up drop it, because it is not part of the CLI's file. The
    /// pod writes the same bytes (TRIMMED_LINE in agent-runtime/common/server.js).
    /// </summary>
    public const string TrimmedLine = "{\"type\":\"agenthub_history_trimmed\"}\n";
    public static readonly int TrimmedLineBytes = Encoding.UTF8.GetByteCount(TrimmedLine);

    // A copy read from its start: one that begins with the trimmed line is cut.
    private static TranscriptTail FromStart(string text)
        => text.StartsWith(TrimmedLine, StringComparison.Ordinal)
            ? new TranscriptTail(text[TrimmedLine.Length..], TrimmedLineBytes) : new TranscriptTail(text, 0);

    /// <summary>
    /// The last <paramref name="maxBytes"/> of an object (or of its first <paramref name="end"/>
    /// bytes), starting at its first whole line, or null when there is no object. One HEAD and one ranged GET; a store that cannot report a
    /// size (test fakes, no storage) is read whole and cut the same way.
    /// </summary>
    public static async Task<TranscriptTail?> ReadAsync(IArtifactStore store, string key, int maxBytes, CancellationToken ct,
        long? end = null)
    {
        var head = await store.HeadAsync(key, ct);
        var size = end is { } limit && head is not null ? Math.Min(limit, head.Size) : head?.Size;
        if (size is null || size <= maxBytes)
        {
            if (end is not null && size is { } small)
            {
                // The first bytes up to a join, short enough to keep whole.
                await using var part = await store.OpenReadRangeAsync(key, 0, small, ct);
                if (part is null) return null;
                using var reader = new StreamReader(part, Encoding.UTF8);
                return FromStart(await reader.ReadToEndAsync(ct));
            }
            var text = await store.GetTextAsync(key, ct);
            if (text is null) return null;
            // A store that cannot report a size: cut the text at the end asked for, then as usual.
            if (end is { } stop) text = Encoding.UTF8.GetString(Encoding.UTF8.GetBytes(text).AsSpan(0, (int)Math.Min(stop, Encoding.UTF8.GetByteCount(text))));
            return FromText(text, maxBytes);
        }
        // One byte before the window shows whether it starts on a line boundary; without it the
        // first whole line would be dropped whenever the cut happened to fall right after a newline.
        var from = size.Value - maxBytes - 1;
        var buffer = new byte[maxBytes + 1];
        var read = 0;
        await using (var stream = await store.OpenReadRangeAsync(key, from, buffer.Length, ct))
        {
            if (stream is null) return null;
            int count;
            while (read < buffer.Length && (count = await stream.ReadAsync(buffer.AsMemory(read), ct)) > 0) read += count;
        }
        var newline = Array.IndexOf(buffer, (byte)'\n', 0, read);
        // A single line longer than the window: nothing whole to show from it.
        if (newline < 0) return new TranscriptTail("", size.Value);
        // A newline byte never occurs inside a UTF-8 sequence, so the rest decodes on its own.
        return new TranscriptTail(Encoding.UTF8.GetString(buffer, newline + 1, read - newline - 1), from + newline + 1);
    }

    /// <summary>
    /// Where the first line that starts with <paramref name="line"/> begins in the object's first
    /// <paramref name="before"/> bytes, or -1. Streams the object in chunks, so memory stays flat
    /// however long it is; for the rare case where a join has to be found outside the window.
    /// </summary>
    public static async Task<long> FindLineAsync(IArtifactStore store, string key, string line, long before, CancellationToken ct)
    {
        var needle = Encoding.UTF8.GetBytes("\n" + line);
        await using var stream = await store.OpenReadAsync(key, ct);
        if (stream is null) return -1;
        // The object's first line has no newline in front of it; a leading one stands in for it.
        var buffer = new byte[1024 * 1024 + needle.Length];
        buffer[0] = (byte)'\n';
        var kept = 1;
        long position = -1; // object offset of buffer[0]
        while (true)
        {
            var read = await stream.ReadAsync(buffer.AsMemory(kept), ct);
            var length = kept + read;
            var at = buffer.AsSpan(0, length).IndexOf(needle);
            if (at >= 0) return position + at + 1 < before ? position + at + 1 : -1;
            if (read == 0 || position + length >= before) return -1;
            // Keep the last needle-length bytes: a match may straddle two chunks.
            kept = Math.Min(needle.Length - 1, length);
            buffer.AsSpan(length - kept, kept).CopyTo(buffer);
            position += length - kept;
        }
    }

    /// <summary>The same cut applied to text already in memory (the Postgres copy, a test fake).</summary>
    public static TranscriptTail FromText(string text, int maxBytes)
    {
        if (Encoding.UTF8.GetByteCount(text) <= maxBytes) return FromStart(text);
        var bytes = Encoding.UTF8.GetBytes(text);
        var from = bytes.Length - maxBytes - 1;
        var newline = Array.IndexOf(bytes, (byte)'\n', from);
        if (newline < 0) return new TranscriptTail("", bytes.Length);
        return new TranscriptTail(Encoding.UTF8.GetString(bytes, newline + 1, bytes.Length - newline - 1), newline + 1);
    }

    /// <summary>
    /// The first entry of a cut conversation: says that older messages are not shown, and gives
    /// the window an identity. <see cref="ConversationPage"/> takes the first boundary as the
    /// conversation's id, so when the window moves on (a new upload of a running session's
    /// file) the Workspace reloads instead of reading entry offsets that now mean other entries.
    /// </summary>
    public static TranscriptEntry Marker(string firstLine)
        => new("boundary", "Earlier messages are not shown: only the newest part of a long history is loaded.", null,
            "window:" + Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(firstLine)))[..16]);

    public static string FirstLine(string text)
    {
        var newline = text.IndexOf('\n');
        return newline < 0 ? text : text[..newline];
    }
}
