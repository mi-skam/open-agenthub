using System.Security.Claims;
using AgentHub.Api.Controllers;
using AgentHub.Api.Models;
using AgentHub.Api.Persistence;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Xunit;

namespace AgentHub.Api.Tests;

public sealed class OnboardingTests
{
    [Theory]
    [InlineData("unknown-path", null)]
    [InlineData(null, "has space")]
    [InlineData(null, "")]
    public void Validate_RefusesUnknownPathsAndFreeText(string? path, string? step)
    {
        var state = new OnboardingState { Path = path, Done = step is null ? [] : [step] };
        Assert.NotNull(state.Validate());
    }

    [Fact]
    public void Validate_CapsTheListsSoTheRowCannotServeAsStorage()
    {
        Assert.NotNull(new OnboardingState { Done = Enumerable.Range(0, 33).Select(i => $"s{i}").ToList() }.Validate());
        Assert.NotNull(new OnboardingState { DemoSessionIds = Enumerable.Range(0, 9).Select(i => $"d{i}").ToList() }.Validate());
        Assert.NotNull(new OnboardingState { Done = [new string('a', 65)] }.Validate());
        // The step names exactly as the frontend writes them (lib/onboarding.js).
        Assert.Null(new OnboardingState { Path = "browser", Done = ["goal", "browser:browser-demo", "assistant:team"], DemoSessionIds = ["abc-123"] }.Validate());
    }

    [PostgreSqlFact]
    public async Task StatePersistsPerOwner_NewUserReads204_AndThePurgeRemovesIt()
    {
        await using var db = await PostgresPurgeDatabase.CreateAsync();
        var store = new OnboardingStore(db.Config); await store.InitializeAsync();
        var alice = Controller(store, "alice");
        var bob = Controller(store, "bob");

        Assert.IsType<NoContentResult>(await alice.Get(default));
        var dismissed = DateTimeOffset.Parse("2026-12-21T10:00:00Z");
        Assert.IsType<NoContentResult>(await alice.Put(new OnboardingState
            { Path = "assistant", Done = ["assistant:signin"], DemoSessionIds = ["s1"], DismissedAt = dismissed }, default));
        Assert.IsType<BadRequestObjectResult>(await alice.Put(new OnboardingState { Path = "nope" }, default));

        var read = Assert.IsType<OnboardingState>(Assert.IsType<OkObjectResult>(await alice.Get(default)).Value);
        Assert.Equal("assistant", read.Path);
        Assert.Equal(["assistant:signin"], read.Done);
        Assert.Equal(["s1"], read.DemoSessionIds);
        Assert.Equal(dismissed, read.DismissedAt);
        Assert.IsType<NoContentResult>(await bob.Get(default));

        await db.CreatePurgeStore().PurgeAsync("alice", []);
        Assert.Null(await store.GetAsync("alice"));
    }

    private static OnboardingController Controller(OnboardingStore store, string user) => new(store)
    {
        ControllerContext = new ControllerContext
        {
            HttpContext = new DefaultHttpContext { User = new ClaimsPrincipal(new ClaimsIdentity([new Claim("preferred_username", user)], "test")) }
        }
    };
}
