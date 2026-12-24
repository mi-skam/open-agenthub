// -----------------------------------------------------------------------------
// Open AgentHub Enterprise Edition — Session sharing.
// Part of the Enterprise Edition; NOT covered by the AGPL-3.0 license of the
// open-core. Source-available under the Open AgentHub Enterprise License
// (see ee/LICENSE); a valid subscription is required for production use.
// -----------------------------------------------------------------------------
using System.Security.Claims;
using System.Threading.RateLimiting;
using Microsoft.AspNetCore.RateLimiting;

namespace AgentHub.Api.Ee.Sharing;

public static class SharingRecipientSearch
{
    public const string Policy = "sharing-recipient-search";
    public const string GroupPolicy = "sharing-group-search";

    private static string Partition(HttpContext context)
        => context.User.FindFirstValue("preferred_username")
            ?? context.User.FindFirstValue(ClaimTypes.NameIdentifier)
            ?? context.Connection.RemoteIpAddress?.ToString() ?? "anonymous";

    public static IServiceCollection AddSharingRecipientSearch(this IServiceCollection services)
    {
        services.AddRateLimiter(options =>
        {
            options.RejectionStatusCode = StatusCodes.Status429TooManyRequests;
            options.AddPolicy(Policy, context => RateLimitPartition.GetFixedWindowLimiter(
                Partition(context),
                _ => new FixedWindowRateLimiterOptions
                {
                    PermitLimit = 30, Window = TimeSpan.FromMinutes(1), QueueLimit = 0
                }));
            // Group names are not a directory of people, and the dialog asks on every pause in
            // typing (also on focus), so 30 a minute would run dry within one search. 120 still
            // stops a script from walking the name space quickly.
            options.AddPolicy(GroupPolicy, context => RateLimitPartition.GetFixedWindowLimiter(
                Partition(context),
                _ => new FixedWindowRateLimiterOptions
                {
                    PermitLimit = 120, Window = TimeSpan.FromMinutes(1), QueueLimit = 0
                }));
        });
        return services;
    }
}
