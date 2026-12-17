using System.Security.Claims;
using AgentHub.Api.Services;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace AgentHub.Api.Controllers;

/// <summary>
/// People's side of <c>decision_request</c> (docs/decision-requests.md): the open requests of
/// every session the caller can see, one session's history, and the answer. Who may answer is
/// decided in <see cref="DecisionRequestService"/>, the same for this API and the chat relays.
/// </summary>
[ApiController]
[Authorize]
public sealed class DecisionsController(DecisionRequestService decisions) : ControllerBase
{
    private string? Principal =>
        User.FindFirstValue("preferred_username") ?? User.FindFirstValue(ClaimTypes.NameIdentifier);

    /// <summary>Open requests of the caller's sessions and of sessions shared with them, oldest first.</summary>
    [HttpGet("api/decisions")]
    public async Task<IActionResult> List(CancellationToken ct)
    {
        if (Principal is not { } principal) return Unauthorized();
        Response.Headers.CacheControl = "no-store";
        return Ok(await decisions.ListPendingAsync(principal, ct));
    }

    [HttpGet("api/decisions/{id}")]
    public async Task<IActionResult> Get(string id, CancellationToken ct)
    {
        if (Principal is not { } principal) return Unauthorized();
        Response.Headers.CacheControl = "no-store";
        return await decisions.GetAsync(principal, id, ct) is { } view ? Ok(view) : NotFound();
    }

    /// <summary>One session's requests of every state, newest first: the audit of who decided what.</summary>
    [HttpGet("api/sessions/{sessionId}/decisions")]
    public async Task<IActionResult> History(string sessionId, CancellationToken ct)
    {
        if (Principal is not { } principal) return Unauthorized();
        Response.Headers.CacheControl = "no-store";
        return await decisions.HistoryAsync(principal, sessionId, ct) is { } list ? Ok(list) : NotFound();
    }

    /// <summary>
    /// Answers with an option's index or typed text. 403 for a viewer, 404 for a session the
    /// caller cannot see, 409 when the request was answered, withdrawn or expired meanwhile.
    /// </summary>
    [HttpPost("api/decisions/{id}/answer")]
    public async Task<IActionResult> Answer(string id, [FromBody] DecisionAnswerBody body, CancellationToken ct)
    {
        if (Principal is not { } principal) return Unauthorized();
        try
        {
            var closed = await decisions.AnswerAsync(principal, id, body, "web", ct);
            return await decisions.GetAsync(principal, closed.Id, ct) is { } view ? Ok(view) : NotFound();
        }
        catch (DecisionRefusedException refused)
        {
            return StatusCode(refused.Status, new { error = refused.Code });
        }
    }
}
