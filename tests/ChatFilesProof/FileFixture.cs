using AgentHub.Api.Chat;
using AgentHub.Api.Ee.Sharing;
using AgentHub.Api.Files;
using AgentHub.Api.Services;
using AgentHub.Api.Storage;
using System.Text.Json;

internal static class FileFixture
{
    internal static void Register(IServiceCollection services)
    {
        services.AddSingleton(new SessionFileOptions { MaxSessionFiles = 3 });
        services.AddSingleton<ISessionFileRegistry, PostgresSessionFileRegistry>();
        services.AddSingleton<ISessionShareStatus>(sp => sp.GetRequiredService<SessionShareStore>());
        services.AddSingleton<IProjectFileAccess, ProjectFileAccess>();
        services.AddSingleton<IAgentCallbackAuthorizer, AgentCallbackAuthorizer>();
        if (Environment.GetEnvironmentVariable("FILE_PROOF_S3") == "1")
            services.AddSingleton<IArtifactStore, S3ArtifactStore>();
        else services.AddSingleton<IArtifactStore, NullArtifactStore>();
        services.AddSingleton<IAgentFileClient, AgentFileClient>();
        services.AddSingleton<ISessionFileService, SessionFileService>();
        services.AddSingleton<ISessionTerminalAttachments, SessionTerminalAttachments>();
        services.AddSingleton<ChatFiles>();
    }

    internal static async Task MapAsync(WebApplication app)
    {
        await app.Services.GetRequiredService<ISessionFileRegistry>().InitializeAsync();
        int lookups = 0, downloads = 0;
        app.MapGet("/__counts", () => new { lookups, downloads });
        var photo = Convert.FromBase64String("/9j/4AAQSkZJRgABAQAAAQABAAD/2wCEABALDA4MChAODQ4SERATGCgaGBYWGDEjJR0oOjM9PDkzODdASFxOQERXRTc4UG1RV19iZ2hnPk1xeXBkeFxlZ2MBERISGBUYLxoaL2NCOEJjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY//AABEIAAEAAQMBEQACEQEDEQH/xAGiAAABBQEBAQEBAQAAAAAAAAAAAQIDBAUGBwgJCgsQAAIBAwMCBAMFBQQEAAABfQECAwAEEQUSITFBBhNRYQcicRQygZGhCCNCscEVUtHwJDNicoIJChYXGBkaJSYnKCkqNDU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6g4SFhoeIiYqSk5SVlpeYmZqio6Slpqeoqaqys7S1tre4ubrCw8TFxsfIycrS09TV1tfY2drh4uPk5ebn6Onq8fLz9PX29/j5+gEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoLEQACAQIEBAMEBwUEBAABAncAAQIDEQQFITEGEkFRB2FxEyIygQgUQpGhscEJIzNS8BVictEKFiQ04SXxFxgZGiYnKCkqNTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqCg4SFhoeIiYqSk5SVlpeYmZqio6Slpqeoqaqys7S1tre4ubrCw8TFxsfIycrS09TV1tfY2dri4+Tl5ufo6ery8/T19vf4+fr/2gAMAwEAAhEDEQA/AMWvLPvD/9k=");
        var pdf = "%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n2 0 obj\n<< /Type /Pages /Count 0 /Kids [] >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF"u8.ToArray();
        byte[] Bytes(string id) => id == "photo" ? photo : pdf;
        long Size(string id) => id == "huge" ? 100_000_000 : Bytes(id).Length;
        app.MapPost("/tg/botstand-in/getFile", (JsonElement body) =>
        {
            Interlocked.Increment(ref lookups);
            var id = body.GetProperty("file_id").GetString()!;
            return new { ok = true, result = new { file_path = "docs/" + id, file_size = Size(id) } };
        });
        app.MapGet("/tg/file/botstand-in/docs/{id}", (string id) =>
        {
            Interlocked.Increment(ref downloads);
            if (id == "redirect") return Results.Redirect("/slack/download/report");
            return Results.Bytes(Bytes(id));
        });
        app.MapGet("/slack/api/files.info", (HttpRequest request, string file) =>
        {
            if (request.Headers.Authorization != "Bearer xoxb-proof") throw new InvalidOperationException();
            Interlocked.Increment(ref lookups);
            return new { ok = true, file = new { id = file, name = file is "photo" or "bad" ? "photo.jpg" : "my report.pdf",
                size = Size(file), url_private_download = file == "external" ? "https://example.com/file" : "https://files.slack.com/download/" + file } };
        });
        app.MapGet("/slack/download/{id}", (HttpRequest request, string id) =>
        {
            if (request.Headers.Authorization != "Bearer xoxb-proof") throw new InvalidOperationException();
            Interlocked.Increment(ref downloads);
            if (id == "redirect") return Results.Redirect("/slack/download/report");
            return Results.Bytes(Bytes(id));
        });
    }
}
