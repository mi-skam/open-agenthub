namespace AgentHub.Api.Persistence;

public sealed record SessionDefaults(bool AutoApprove, bool ChartDefault, bool Overridden);

// Read on creation so a change made through one replica takes effect on every replica.
public sealed class SessionDefaultsStore(IConfiguration configuration, Licensing.IEnterpriseLicense? license = null)
{
    private readonly Npgsql.NpgsqlDataSource _db = PostgresDataSources.Shared(configuration);
    private readonly bool _chartDefault = configuration.GetValue("AgentHub:DefaultAutoApprove", true);

    // Keep edition overrides separate so switching to Enterprise never imports a Community opt-in.
    private static string InstanceKey(bool enterprise) => enterprise ? "enterprise" : "community";

    public async Task<TrailerSettings> TrailerAsync(string user, CancellationToken ct)
    {
        bool enterprise = license?.Enabled == true;
        await using var cmd = _db.CreateCommand("""
            SELECT (SELECT enabled FROM commit_trailer_settings WHERE scope = @instance),
                   (SELECT enabled FROM commit_trailer_settings WHERE scope = @account)
            """);
        cmd.Parameters.AddWithValue("instance", InstanceKey(enterprise));
        cmd.Parameters.AddWithValue("account", "user:" + user);
        await using var row = await cmd.ExecuteReaderAsync(ct);
        await row.ReadAsync(ct);
        return new(enterprise, row.IsDBNull(0) ? !enterprise : row.GetBoolean(0),
            row.IsDBNull(1) || row.GetBoolean(1));
    }

    public async Task SetTrailerAsync(string? user, bool enabled, CancellationToken ct)
    {
        await using var cmd = _db.CreateCommand("""
            INSERT INTO commit_trailer_settings(scope, enabled) VALUES (@scope, @enabled)
            ON CONFLICT (scope) DO UPDATE SET enabled = EXCLUDED.enabled
            """);
        cmd.Parameters.AddWithValue("scope", user == null ? InstanceKey(license?.Enabled == true) : "user:" + user);
        cmd.Parameters.AddWithValue("enabled", enabled);
        await cmd.ExecuteNonQueryAsync(ct);
    }

    public async Task<SessionDefaults> ReadAsync(CancellationToken ct)
    {
        await using var cmd = _db.CreateCommand("SELECT auto_approve FROM session_defaults WHERE singleton");
        var value = await cmd.ExecuteScalarAsync(ct) as bool?;
        return new(value ?? _chartDefault, _chartDefault, value.HasValue);
    }

    public async Task SetAsync(bool? value, CancellationToken ct)
    {
        await using var cmd = _db.CreateCommand(value.HasValue ? """
            INSERT INTO session_defaults (singleton, auto_approve) VALUES (true, @value)
            ON CONFLICT (singleton) DO UPDATE SET auto_approve = EXCLUDED.auto_approve
            """ : "DELETE FROM session_defaults WHERE singleton");
        if (value.HasValue) cmd.Parameters.AddWithValue("value", value.Value);
        await cmd.ExecuteNonQueryAsync(ct);
    }
}

public sealed record TrailerSettings(bool Enterprise, bool Instance, bool Personal)
{
    public bool Resolve(bool? session) => Instance && (Enterprise || (Personal && session != false));
}
