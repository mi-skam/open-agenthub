using System.Net;
using AgentHub.Api.Browser;
using k8s.Models;
using Xunit;

namespace AgentHub.Api.Tests;

public sealed class KubernetesAgentPodIdentityResolverTests
{
    [Fact]
    public void Matches_RequiresRunningAgentWithExactSessionAndIp()
    {
        var pods = new[]
        {
            Pod("session-1", "agent", "Running", "10.0.0.8"),
            Pod("session-2", "agent", "Running", "10.0.0.9"),
            Pod("session-1", "browser", "Running", "10.0.0.10")
        };

        Assert.True(KubernetesAgentPodIdentityResolver.MatchesLivePod(
            pods, "session-1", IPAddress.Parse("10.0.0.8")));
        Assert.False(KubernetesAgentPodIdentityResolver.MatchesLivePod(
            pods, "session-1", IPAddress.Parse("10.0.0.9")));
        Assert.False(KubernetesAgentPodIdentityResolver.MatchesLivePod(
            pods, "session-1", IPAddress.Parse("10.0.0.10")));
    }

    [Fact]
    public void Matches_RejectsForeignPodThatCopiesSessionLabels()
    {
        var impostor = Pod("session-1", "agent", "Running", "10.0.0.12", "foreign-pod");

        Assert.False(KubernetesAgentPodIdentityResolver.MatchesLivePod(
            [impostor], "session-1", IPAddress.Parse("10.0.0.12")));
    }

    [Fact]
    public void Matches_RejectsPendingOrTerminatingPods()
    {
        var pending = Pod("session-1", "agent", "Pending", "10.0.0.8");
        var terminating = Pod("session-1", "agent", "Running", "10.0.0.8");
        terminating.Metadata.DeletionTimestamp = DateTime.UtcNow;

        Assert.False(KubernetesAgentPodIdentityResolver.MatchesLivePod(
            [pending, terminating], "session-1", IPAddress.Parse("10.0.0.8")));
    }

    [Fact]
    public void ScheduledDeliveryRequiresTheActiveJobAndSessionToken()
    {
        var pod = Pod("s1", "agent", "Running", "10.0.0.8", "session-s1-123-run");
        pod.Metadata.OwnerReferences = [new() { Kind = "Job", Name = "session-s1-123", Uid = "current", Controller = true }];
        pod.Spec = new V1PodSpec { Containers = [new() { Name = "agent",
            Env = [new() { Name = "AGENTHUB_CALLBACK_TOKEN", Value = "proof" }] }] };
        var job = new V1ObjectReference { Kind = "Job", Name = "session-s1-123", Uid = "current" };
        var ip = IPAddress.Parse("10.0.0.8");
        bool Matches(string token = "proof") =>
            KubernetesAgentPodIdentityResolver.MatchesScheduledAgent(pod, [job], "s1", ip, token);
        Assert.True(Matches());
        Assert.False(KubernetesAgentPodIdentityResolver.MatchesLivePod([pod], "s1", ip));
        Assert.False(Matches("different"));
        Assert.False(KubernetesAgentPodIdentityResolver.MatchesScheduledAgent(pod, [job], "s1", IPAddress.Loopback, "proof"));
        job.Uid = "previous";
        Assert.False(Matches());
        job.Uid = "current";
        pod.Metadata.DeletionTimestamp = DateTime.UtcNow;
        Assert.False(Matches());
    }

    private static V1Pod Pod(string session, string component, string phase, string ip, string? name = null) => new()
    {
        Metadata = new V1ObjectMeta(name: name ?? $"session-{session}", labels: new Dictionary<string, string>
        {
            ["agenthub.dev/session"] = session,
            ["agenthub.dev/component"] = component
        }),
        Status = new V1PodStatus(phase: phase, podIP: ip)
    };
}
