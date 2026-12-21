namespace AgentHub.Api.Models;

/// <summary>A user's progress in the getting-started guide. Every field is bounded by
/// <see cref="OnboardingState.Validate"/>: the row is written by the browser, so it must not
/// become free storage for arbitrary data.</summary>
public sealed record OnboardingState
{
    public const int MaxDone = 32;
    public const int MaxDemoSessions = 8;
    public static readonly IReadOnlySet<string> Paths = new HashSet<string>(StringComparer.Ordinal) { "build", "browser", "assistant" };

    public int Version { get; init; } = 1;
    public string? Path { get; init; }
    public List<string> Done { get; init; } = [];
    public List<string> DemoSessionIds { get; init; } = [];
    public DateTimeOffset? DismissedAt { get; init; }
    public DateTimeOffset? CompletedAt { get; init; }

    /// <summary>The reason the state is refused, or null when it may be stored.</summary>
    public string? Validate()
    {
        if (Version is < 1 or > 100) return "Unknown guide version.";
        if (Path is not null && !Paths.Contains(Path)) return "Unknown guide path.";
        if (Done is null || Done.Count > MaxDone || Done.Any(step => !IsToken(step))) return "Done must list at most 32 step names.";
        if (DemoSessionIds is null || DemoSessionIds.Count > MaxDemoSessions || DemoSessionIds.Any(id => !IsToken(id)))
            return "Demo sessions must list at most 8 session ids.";
        return null;
    }

    // ':' joins a path and its step ("browser:browser-demo"); it is the one separator the guide uses.
    private static bool IsToken(string? value) =>
        !string.IsNullOrEmpty(value) && value.Length <= 64 && value.All(c => char.IsAsciiLetterOrDigit(c) || c is '-' or '_' or '.' or ':');
}
