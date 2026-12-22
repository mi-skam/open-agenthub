using AgentHub.Api.Otel;
using AgentHub.Api.Usage;
using Xunit;

namespace AgentHub.Api.Tests;

public class ClaudePricingTests
{
    [Theory]
    [InlineData("claude-fable-5-2", 8, 40, 10, 0.20)]
    [InlineData("claude-mythos-5-2", 8, 40, 10, 0.20)]
    [InlineData("claude-fable-5-1", 10, 50, 12.50, 0.25)]
    [InlineData("claude-mythos-5-1", 10, 50, 12.50, 0.25)]
    [InlineData("claude-fable-5", 10, 50, 12.50, 1)]
    [InlineData("claude-mythos-5", 10, 50, 12.50, 1)]
    [InlineData("claude-opus-5-6", 4, 20, 5, 0.20)]
    [InlineData("claude-opus-5-5", 4, 20, 5, 0.20)]
    [InlineData("claude-opus-4-8", 5, 25, 6.25, 0.50)]
    [InlineData("claude-opus-4-7", 5, 25, 6.25, 0.50)]
    [InlineData("claude-opus-4-6", 5, 25, 6.25, 0.50)]
    [InlineData("claude-opus-4-5", 5, 25, 6.25, 0.50)]
    [InlineData("claude-opus-9", 5, 25, 6.25, 0.50)]
    [InlineData("claude-opus-4-1-20250805", 15, 75, 18.75, 1.50)]
    [InlineData("claude-opus-4-1", 15, 75, 18.75, 1.50)]
    [InlineData("claude-opus-4-0", 15, 75, 18.75, 1.50)]
    [InlineData("claude-opus-4-20250514", 15, 75, 18.75, 1.50)]
    [InlineData("claude-3-opus-20240229", 15, 75, 18.75, 1.50)]
    [InlineData("claude-sonnet-5-6", 2, 10, 2.50, 0.10)]
    [InlineData("claude-sonnet-5-5", 2, 10, 2.50, 0.10)]
    [InlineData("claude-sonnet-5", 2, 10, 2.50, 0.20)]
    [InlineData("claude-sonnet-4-6", 3, 15, 3.75, 0.30)]
    [InlineData("claude-sonnet-4-5", 3, 15, 3.75, 0.30)]
    [InlineData("claude-sonnet-4-20250514", 3, 15, 3.75, 0.30)]
    [InlineData("claude-3-7-sonnet", 3, 15, 3.75, 0.30)]
    [InlineData("claude-3-5-sonnet", 3, 15, 3.75, 0.30)]
    [InlineData("claude-3-sonnet", 3, 15, 3.75, 0.30)]
    [InlineData("claude-haiku-5-5", 0.10, 0.50, 0.125, 0.01)]
    [InlineData("claude-haiku-4-5-20251001", 1, 5, 1.25, 0.10)]
    [InlineData("claude-3-5-haiku-20241022", 0.8, 4, 1, 0.08)]
    [InlineData("claude-3-haiku-20240307", 0.25, 1.25, 0.3125, 0.025)]
    [InlineData("vendor.CLAUDE-OPUS-5-6[1m]", 4, 20, 5, 0.20)]
    [InlineData("claude-opus-4", 15, 75, 18.75, 1.50)]
    [InlineData("claude-opus-4-10", 5, 25, 6.25, 0.50)]
    [InlineData("claude-sonnet-5-9", 3, 15, 3.75, 0.30)]
    [InlineData("unknown", 3, 15, 3.75, 0.30)]
    [InlineData("", 3, 15, 3.75, 0.30)]
    [InlineData(null, 3, 15, 3.75, 0.30)]
    public void PricesEachTokenType(string? model, double input, double output, double write, double read)
    {
        Assert.Equal((input, output), ClaudePricing.Rates(model));
        Assert.Equal(input, ClaudePricing.EstimateUsd(model, 1_000_000, 0, 0, 0), 9);
        Assert.Equal(output, ClaudePricing.EstimateUsd(model, 0, 1_000_000, 0, 0), 9);
        Assert.Equal(write, ClaudePricing.EstimateUsd(model, 0, 0, 0, 1_000_000), 9);
        Assert.Equal(read, ClaudePricing.EstimateUsd(model, 0, 0, 1_000_000, 0), 9);
    }

    [Fact]
    public void EstimateUsd_Delta_SumsPerModelBuckets()
    {
        var delta = new SessionUsageDelta { SessionId = "s" };
        delta.ModelTokens["claude-opus-4-8"] = new ModelTokenUsage { InputTokens = 2_000_000 };  // $10
        delta.ModelTokens["claude-haiku-4-5"] = new ModelTokenUsage { OutputTokens = 1_000_000 }; // $5
        Assert.Equal(15, ClaudePricing.EstimateUsd(delta), 6);
    }

    [Fact]
    public void EstimateUsd_Delta_FallsBackToAggregates_WhenNoModelBuckets()
    {
        // Old pods without the model attribute still yield a non-zero estimate (Sonnet rates).
        var delta = new SessionUsageDelta
        {
            SessionId = "s",
            InputTokens = 1_000_000,
            OutputTokens = 1_000_000
        };
        Assert.Equal(3 + 15, ClaudePricing.EstimateUsd(delta), 6);
    }
}
