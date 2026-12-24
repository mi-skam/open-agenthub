using AgentHub.Api.Ee.Sharing;
using Microsoft.AspNetCore.Mvc;

namespace AgentHub.Api.Browser;

public sealed record BrowserDialogRequest(string? Id, bool? Accept, string? PromptText);
public sealed record BrowserDialog(string Id, string Type, string? Origin, string Message, string DefaultPrompt);
public sealed record BrowserDialogState(BrowserDialog? Pending);

public static class BrowserDialogApi
{
    public const int MaxRequestBytes = 65536;

    public static Task<IActionResult> ForViewerAsync(ControllerBase controller, SessionAccessResult? access,
        BrowserDialogRequest request, IBrowserService browsers, IBrowserRuntimeClient runtime, CancellationToken ct)
    {
        if (access is null) return Task.FromResult<IActionResult>(controller.NotFound());
        if (!SessionAccessRules.CanWriteTerminal(access.Level))
            return Task.FromResult<IActionResult>(controller.StatusCode(StatusCodes.Status403Forbidden));
        return RunAsync(controller, access.Session.Id, request, browsers, runtime, ct);
    }

    public static async Task<IActionResult> RunAsync(ControllerBase controller, string id, BrowserDialogRequest request,
        IBrowserService browsers, IBrowserRuntimeClient runtime, CancellationToken ct)
    {
        controller.Response.Headers.CacheControl = "no-store";
        if ((request.Id is null) != (request.Accept is null) || request.PromptText?.Length > 4096 ||
            (request.Id is not null && !Guid.TryParseExact(request.Id, "D", out _))) return controller.BadRequest();
        var connection = await browsers.GetConnectionAsync(id, ct);
        if (connection is null) return controller.Conflict();
        try
        {
            var state = await runtime.DialogAsync(connection.PodIp, request, ct);
            return state is null ? controller.NoContent() : controller.Ok(state);
        }
        catch (HttpRequestException e) when (e.StatusCode == System.Net.HttpStatusCode.Conflict)
        {
            return controller.Conflict();
        }
        catch (HttpRequestException) { return controller.StatusCode(StatusCodes.Status502BadGateway); }
        catch (OperationCanceledException) when (!ct.IsCancellationRequested)
        {
            return controller.StatusCode(StatusCodes.Status502BadGateway);
        }
    }
}
