using System.Text.Json;
using System.Text.RegularExpressions;
using AgentHub.Api.Files;
using AgentHub.Api.Persistence;
using AgentHub.Api.Services;

namespace AgentHub.Api.Chat;

public sealed record ChatFile(string Name, long Size, Func<CancellationToken, Task<HttpResponseMessage>> Download);
public sealed record ChatAttachments(string Principal, IReadOnlyList<Func<CancellationToken, Task<ChatFile>>> Files);

public sealed partial class ChatFiles(ISessionFileService files, SessionFileOptions limits,
    ISessionTerminalAttachments terminal, ILogger<ChatFiles> log)
{
    public const string ClientName = "chat-files";

    // Match the composer's terminal-safe alphabet before the name becomes part of a pasted path.
    [GeneratedRegex("[^A-Za-z0-9._-]+")]
    private static partial Regex UnsafeName();

    public async Task<string> UploadAsync(SessionRecord session, ChatAttachments batch, CancellationToken ct)
    {
        if (batch.Files.Count == 0 || batch.Files.Count > Math.Min(5, limits.MaxMessageFiles))
            throw new SessionFileException("attachment_count_exceeded");
        var actor = new SessionFileActor(session.Id, session.Owner, batch.Principal, true, session.Owner == batch.Principal);
        var pending = new List<(string Id, ChatFile File)>();
        var ready = new List<string>();
        var remaining = limits.MaxMessageBytes;
        try
        {
            // Reserve the entire batch before retrieving content. A quota refusal on the
            // last item must not leave the earlier ones uploaded without their caption.
            foreach (var resolve in batch.Files)
            {
                var file = await resolve(ct);
                if (file.Size < 0 || file.Size > remaining) throw new SessionFileException("file_too_large");
                remaining -= file.Size;
                var name = UnsafeName().Replace(file.Name, "-").TrimStart('-', '.');
                var mime = SessionFileValidator.MimeForName(name);
                // Opaque Workspace files have no content detector. Chat accepts only
                // formats the completion step can identify from their bytes.
                if (mime == "application/octet-stream") throw new SessionFileException("unsupported_file_type");
                var reserved = await files.ReserveAsync(actor, new(name, mime, file.Size, null, "user"), ct);
                pending.Add((reserved.File.Id, file));
            }
            foreach (var (id, file) in pending)
            {
                using var response = await file.Download(ct);
                response.EnsureSuccessStatusCode();
                if (response.Content.Headers.ContentLength is long length && length != file.Size)
                    throw new SessionFileException("storage_verification_failed");
                await using var stream = await response.Content.ReadAsStreamAsync(ct);
                await files.PutPodContentAsync(actor, id, stream, file.Size, ct);
                await files.CompleteAsync(actor, id, ct);
                ready.Add(id);
            }
        }
        finally
        {
            using var cleanup = new CancellationTokenSource(TimeSpan.FromSeconds(10));
            foreach (var (id, _) in pending.Skip(ready.Count))
            {
                try { await files.CancelUploadAsync(actor, id, cleanup.Token); }
                catch (Exception) { log.LogWarning("Could not release chat upload {Id}", id); }
            }
        }

        if (await terminal.MaterializeAsync(session, ready, ct) is not { Status: 200 } result)
            throw new SessionFileException("attachments_unavailable");
        using var doc = JsonDocument.Parse(result.Body);
        var paths = doc.RootElement.GetProperty("attachments").EnumerateArray()
            .Select(item => item.GetProperty("path").GetString()).ToArray();
        if (paths.Length != ready.Count || paths.Any(string.IsNullOrWhiteSpace))
            throw new SessionFileException("attachments_unavailable");
        return string.Join(" ", paths);
    }

    public static string Refusal(string code) => code switch
    {
        "session_file_count_exceeded" or "session_file_bytes_exceeded" => "Session file quota reached. Remove files and try again.",
        "file_too_large" or "attachment_bytes_exceeded" => "File too large. Send a smaller file within the Workspace upload limit.",
        "attachment_count_exceeded" => "Too many files. Send fewer files together.",
        "content_type_mismatch" or "unsupported_file_type" => "Unsupported file or contents do not match the file type.",
        "attachments_unavailable" => "Files uploaded but the agent could not open them. Check Files in the Workspace.",
        _ => "Could not download or verify the file. Check bot access or upload it in the Workspace."
    };
}
