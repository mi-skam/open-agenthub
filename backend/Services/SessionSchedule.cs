using NCrontab;
using AgentHub.Api.Models;

namespace AgentHub.Api.Services;

/// <summary>cron validation shared by create and update, and the next planned occurrence.</summary>
public static class SessionSchedule
{
    public static string? Normalize(SessionMode mode, string? value)
    {
        if (mode != SessionMode.Scheduled)
        {
            if (value is not null) throw new ArgumentException("Schedule is only available for Scheduled sessions.");
            return null;
        }
        if (string.IsNullOrWhiteSpace(value) || value.Length > 128)
            throw new ArgumentException("Schedule must be a cron expression (at most 128 characters).");
        var normalized = string.Join(' ', value.Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries));
        try { Parse(normalized); }
        catch (Exception error) when (error is CrontabException or ArgumentException)
        { throw new ArgumentException("Schedule must be a valid five-field cron expression.", error); }
        return normalized;
    }

    public static string ValidateZone(SessionMode mode, string? value)
    {
        if (value is null) return "Etc/UTC";
        if (mode != SessionMode.Scheduled)
            throw new ArgumentException("Time zone is only available for Scheduled sessions.");
        // The controller needs an exact zoneinfo name. Platform aliases and local-machine
        // pseudo-zones can resolve on the hub but fail on the API server.
        if (value.Length is 0 or > 128 || value is "Local" or "localtime" or "posixrules"
            || value.StartsWith("right/") || value.StartsWith("posix/")
            || value.Split('/').Any(part => part.Length == 0 || part.StartsWith('.'))
            || !TimeZoneInfo.TryFindSystemTimeZoneById(value, out var zone)
            || !zone.HasIanaId || zone.Id != value)
            throw new ArgumentException("Use an IANA time zone such as Europe/Berlin.");
        return value;
    }

    public static DateTimeOffset? NextRun(string? value, DateTimeOffset after, string timeZone = "Etc/UTC")
    {
        if (value is null) return null;
        try
        {
            var zone = TimeZoneInfo.FindSystemTimeZoneById(timeZone);
            var schedules = Parse(value);
            DateTime Next(DateTime local) => schedules.Min(s => s.GetNextOccurrence(local));

            var cursor = TimeZoneInfo.ConvertTime(after, zone).DateTime;
            // Inside a fold, the next matching minute can have an earlier wall time.
            // Walk real minutes only during the overlap, including the first minute out.
            if (zone.IsAmbiguousTime(cursor))
            {
                var instant = after.UtcDateTime.AddTicks(-(after.Ticks % TimeSpan.TicksPerMinute));
                do
                {
                    instant = instant.AddMinutes(1);
                    cursor = TimeZoneInfo.ConvertTime(new DateTimeOffset(instant), zone).DateTime;
                    if (Next(cursor.AddMinutes(-1)) == cursor) return instant;
                } while (zone.IsAmbiguousTime(cursor));
            }

            while ((cursor = Next(cursor)) != DateTime.MaxValue)
            {
                if (zone.IsInvalidTime(cursor)) continue;
                // Approaching a fold from outside, the larger offset occurs first.
                var offset = zone.IsAmbiguousTime(cursor)
                    ? zone.GetAmbiguousTimeOffsets(cursor).Max() : zone.GetUtcOffset(cursor);
                return new DateTimeOffset(cursor, offset).ToUniversalTime();
            }
            return null;
        }
        // Old rows were accepted by the API server alone. An unreadable legacy expression must
        // not make the entire session listing fail.
        catch (Exception error) when (error is CrontabException or ArgumentException or TimeZoneNotFoundException or InvalidTimeZoneException) { return null; }
    }

    private static CrontabSchedule[] Parse(string expression)
    {
        expression = expression switch
        {
            "@yearly" or "@annually" => "0 0 1 1 *",
            "@monthly" => "0 0 1 * *",
            "@weekly" => "0 0 * * 0",
            "@daily" or "@midnight" => "0 0 * * *",
            "@hourly" => "0 * * * *",
            _ => expression
        };
        var fields = expression.Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries);
        if (fields.Length != 5) throw new ArgumentException("Five fields required.");
        for (var i = 0; i < fields.Length; i++) fields[i] = fields[i].Replace('?', '*');
        // The parser also accepts abbreviated or full names that the controller rejects.
        // Keep the public syntax to the controller's three-letter month and weekday names.
        if (System.Text.RegularExpressions.Regex.Matches(string.Join(' ', fields), "[A-Za-z]+")
            .Any(match => match.Value.Length != 3))
            throw new ArgumentException("Use three-letter month and weekday names.");
        var parsed = CrontabSchedule.Parse(string.Join(' ', fields));
        // Kubernetes matches either day field when both are restricted; the parser intersects
        // them. Union two schedules so the displayed next run follows the controller's rule.
        if (!HasWildcard(fields[2]) && !HasWildcard(fields[4]))
        {
            var monthDay = (string[])fields.Clone(); monthDay[4] = "*";
            var weekDay = (string[])fields.Clone(); weekDay[2] = "*";
            return [CrontabSchedule.Parse(string.Join(' ', monthDay)), CrontabSchedule.Parse(string.Join(' ', weekDay))];
        }
        return [parsed];
    }

    private static bool HasWildcard(string field) => field.Split(',').Any(part =>
    {
        var pieces = part.Split('/');
        return pieces[0] == "*" && (pieces.Length == 1 || int.TryParse(pieces[1], out var step) && step == 1);
    });
}
