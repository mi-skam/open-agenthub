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
    /// The last <paramref name="maxBytes"/> of an object, starting at its first whole line, or
    /// null when there is no object. One HEAD and one ranged GET; a store that cannot report a
    /// size (test fakes, no storage) is read whole and cut the same way.
    /// </summary>
    public static async Task<TranscriptTail?> ReadAsync(IArtifactStore store, string key, int maxBytes, CancellationToken ct)
    {
        var head = await store.HeadAsync(key, ct);
        if (head is null || head.Size <= maxBytes)
        {
            var text = await store.GetTextAsync(key, ct);
            return text is null ? null : FromText(text, maxBytes);
        }
        // One byte before the window shows whether it starts on a line boundary; without it the
        // first whole line would be dropped whenever the cut happened to fall right after a newline.
        var from = head.Size - maxBytes - 1;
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
        if (newline < 0) return new TranscriptTail("", head.Size);
        // A newline byte never occurs inside a UTF-8 sequence, so the rest decodes on its own.
        return new TranscriptTail(Encoding.UTF8.GetString(buffer, newline + 1, read - newline - 1), from + newline + 1);
    }

    /// <summary>The same cut applied to text already in memory (the Postgres copy, a test fake).</summary>
    public static TranscriptTail FromText(string text, int maxBytes)
    {
        if (Encoding.UTF8.GetByteCount(text) <= maxBytes) return new TranscriptTail(text, 0);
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
