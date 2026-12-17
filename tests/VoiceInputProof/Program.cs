using AgentHub.Api.Controllers;
using Microsoft.AspNetCore.Authentication;
using System.Security.Claims;

var builder = WebApplication.CreateBuilder(args);
builder.Configuration["Dictation:Endpoint"] = "http://127.0.0.1:8080/audio/transcriptions";
builder.Configuration["Dictation:Model"] = "local";
builder.Configuration["Dictation:ApiKey"] = "proof-only";
Dictation.Register(builder.Services);
builder.Services.AddControllers();
builder.Services.AddAuthentication("proof").AddCookie("proof");
var app = builder.Build();
app.MapControllers();
app.MapGet("/api/login", async (HttpContext ctx) =>
    await ctx.SignInAsync(new ClaimsPrincipal(new ClaimsIdentity("proof"))));
app.MapPost("/audio/transcriptions", async (HttpRequest request) =>
{
    var form = await request.ReadFormAsync();
    var file = form.Files.GetFile("file");
    if (request.Headers.Authorization != "Bearer proof-only" || request.Headers.ContainsKey("Cookie") ||
        form["model"] != "local" || form["language"] != "de" ||
        file is not { ContentType: "audio/webm", Length: > 1000 }) return Results.BadRequest();
    Console.WriteLine($"Received {file.Length} bytes of {file.ContentType}, language de");
    return Results.Ok(new { text = "Entwurf prüfen" });
});
app.Run("http://127.0.0.1:8080");
