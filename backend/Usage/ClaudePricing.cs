using AgentHub.Api.Otel;

namespace AgentHub.Api.Usage;

/// <summary>
/// Static Anthropic API price table used to estimate what a session's tokens WOULD have cost
/// on the API — an estimate, never spend. Who pays is decided by <see cref="UsageBilling"/>; the
/// cost Claude Code reports is its own price-table figure for a subscription login as well.
///
/// Rates are USD per million tokens. Unrecognised versions retain the family estimate,
/// and missing or unrecognised families use Sonnet 4 rates.
/// </summary>
public static class ClaudePricing
{
    // https://platform.claude.com/docs/en/about-claude/pricing (2026-12-22).
    // Cache hits no longer have a single multiplier. OTLP aggregates writes across TTLs
    // and requests, so use standard context and the default five-minute write price.
    private readonly record struct Price(double Input, double Output, double Write, double Read);
    private static readonly Price Fallback = new(3, 15, 3.75, 0.30);

    // Check versions before families so older pods and custom model prefixes still match.
    private static readonly (string Needle, Price Price)[] Rules =
    {
        ("fable-5-2", new(8, 40, 10, 0.20)),
        ("mythos-5-2", new(8, 40, 10, 0.20)),
        ("fable-5-1", new(10, 50, 12.50, 0.25)),
        ("mythos-5-1", new(10, 50, 12.50, 0.25)),
        ("fable", new(10, 50, 12.50, 1)),
        ("mythos", new(10, 50, 12.50, 1)),
        ("opus-5-6", new(4, 20, 5, 0.20)),
        ("opus-5-5", new(4, 20, 5, 0.20)),
        ("opus-4-1", new(15, 75, 18.75, 1.50)),
        ("opus-4-0", new(15, 75, 18.75, 1.50)),
        ("3-opus", new(15, 75, 18.75, 1.50)),
        ("opus-4", new(15, 75, 18.75, 1.50)),
        ("opus", new(5, 25, 6.25, 0.50)),
        ("haiku-5-5", new(0.10, 0.50, 0.125, 0.01)),
        ("3-5-haiku", new(0.8, 4, 1, 0.08)),
        ("3-haiku", new(0.25, 1.25, 0.3125, 0.025)),
        ("haiku", new(1, 5, 1.25, 0.10)),
        ("sonnet-5-6", new(2, 10, 2.50, 0.10)),
        ("sonnet-5-5", new(2, 10, 2.50, 0.10)),
        ("sonnet-5", new(2, 10, 2.50, 0.20)),
    };

    private static Price Lookup(string? model)
    {
        if (string.IsNullOrEmpty(model)) return Fallback;
        foreach (var (needle, price) in Rules)
        {
            var index = model.IndexOf(needle, StringComparison.OrdinalIgnoreCase);
            if (index < 0) continue;
            // Do not mistake a new minor release for a base model, or 4.10 for 4.1.
            var suffix = model.AsSpan(index + needle.Length);
            // Dated snapshots append -YYYYMMDD to the version.
            if (char.IsAsciiDigit(needle[^1]) && !(suffix.Length >= 9 && suffix.StartsWith("-20")) &&
                (suffix is [>= '0' and <= '9', ..] or ['-', >= '0' and <= '9', ..]))
                continue;
            return price;
        }
        return Fallback;
    }

    public static (double Input, double Output) Rates(string? model)
    {
        var price = Lookup(model);
        return (price.Input, price.Output);
    }

    /// <summary>Estimated API cost (USD) for one model's token counts.</summary>
    public static double EstimateUsd(string? model, long input, long output, long cacheRead, long cacheCreation)
    {
        var price = Lookup(model);
        return (input * price.Input + output * price.Output
                + cacheRead * price.Read + cacheCreation * price.Write) / 1_000_000d;
    }

    /// <summary>
    /// Estimated API cost (USD) for a whole usage delta, summed over its per-model buckets.
    /// Deltas from pods older than the per-model breakdown have an empty ModelTokens map; the
    /// aggregate counters are then priced at the fallback rate so estimates never drop to 0.
    /// </summary>
    public static double EstimateUsd(SessionUsageDelta delta)
    {
        if (delta.ModelTokens.Count == 0)
            return EstimateUsd(null, delta.InputTokens, delta.OutputTokens,
                delta.CacheReadTokens, delta.CacheCreationTokens);

        double sum = 0;
        foreach (var (model, t) in delta.ModelTokens)
            sum += EstimateUsd(model, t.InputTokens, t.OutputTokens, t.CacheReadTokens, t.CacheCreationTokens);
        return sum;
    }
}
