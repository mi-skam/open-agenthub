using System.Net.Http.Headers;
using System.Text.Json;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace AgentHub.Api.Controllers;

public sealed record Dictation(Uri Endpoint, string Model, string? Key)
{
    // A typo in the private URL must never divert audio to a browser vendor.
    public static string Mode(IConfiguration config) =>
        !string.IsNullOrWhiteSpace(config["Dictation:Endpoint"])
            ? From(config) is null ? "off" : "hub"
            : bool.TryParse(config["Dictation:BrowserSpeechRecognition"], out var enabled) && enabled
                ? "browser" : "off";

    public static Dictation? From(IConfiguration config) =>
        Uri.TryCreate(config["Dictation:Endpoint"], UriKind.Absolute, out var url)
        && url.Scheme is "http" or "https" && url.UserInfo == "" && url.Fragment == ""
        && config["Dictation:Model"]?.Trim() is { Length: > 0 } model
            ? new(url, model, config["Dictation:ApiKey"]) : null;

    public static void Register(IServiceCollection services)
    {
        // A redirect could replay the recording elsewhere. Do not share service cookies across users.
        services.AddHttpClient("dictation", client =>
        {
            client.Timeout = TimeSpan.FromSeconds(45);
            client.MaxResponseContentBufferSize = 64 * 1024;
        }).ConfigurePrimaryHttpMessageHandler(() => new HttpClientHandler
        {
            AllowAutoRedirect = false, UseCookies = false
        }).RemoveAllLoggers();
    }
}

[ApiController, Authorize, Route("api/dictation")]
public sealed class DictationController(IConfiguration config, IHttpClientFactory clients) : ControllerBase
{
    // Bound both in-flight audio and demand on a small local speech service.
    private static readonly SemaphoreSlim Slots = new(4);
    private const int Limit = 1024 * 1024;

    [HttpPost, RequestSizeLimit(Limit)]
    public async Task<IActionResult> Transcribe([FromQuery] string? language, CancellationToken ct)
    {
        if (Dictation.From(config) is not { } target) return NotFound();
        if (Request.ContentLength is not (> 0 and <= Limit)) return BadRequest();
        if (language is not { Length: 2 } || !language.All(char.IsAsciiLetterLower)) return BadRequest();
        var type = Request.ContentType?.Split(';')[0];
        var extension = type switch { "audio/webm" => "webm", "audio/mp4" => "mp4", "audio/ogg" => "ogg", _ => null };
        if (extension is null) return StatusCode(415);
        if (!Slots.Wait(0)) return StatusCode(429);
        try
        {
            var bytes = new byte[Request.ContentLength.Value];
            await Request.Body.ReadExactlyAsync(bytes, ct);
            using var form = new MultipartFormDataContent();
            var audio = new ByteArrayContent(bytes);
            audio.Headers.ContentType = new MediaTypeHeaderValue(type!);
            form.Add(audio, "file", $"speech.{extension}");
            form.Add(new StringContent(target.Model), "model");
            form.Add(new ByteArrayContent(System.Text.Encoding.ASCII.GetBytes(language)), "language");
            using var client = clients.CreateClient("dictation");
            if (!string.IsNullOrWhiteSpace(target.Key))
                client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", target.Key);
            using var response = await client.PostAsync(target.Endpoint, form, ct);
            if (!response.IsSuccessStatusCode) return StatusCode(502);
            using var json = JsonDocument.Parse(await response.Content.ReadAsByteArrayAsync(ct));
            if (json.RootElement.ValueKind != JsonValueKind.Object ||
                !json.RootElement.TryGetProperty("text", out var text) || text.ValueKind != JsonValueKind.String)
                return StatusCode(502);
            return Ok(new { text = text.GetString() });
        }
        catch (OperationCanceledException) when (!ct.IsCancellationRequested) { return StatusCode(504); }
        catch (HttpRequestException) { return StatusCode(502); }
        catch (JsonException) { return StatusCode(502); }
        finally { Slots.Release(); }
    }
}
