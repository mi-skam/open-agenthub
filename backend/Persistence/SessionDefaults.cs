namespace AgentHub.Api.Persistence;

public sealed record SessionDefaults(bool AutoApprove, bool ChartDefault, bool Overridden);

// Read on creation so a change made through one replica takes effect on every replica.
public sealed class SessionDefaultsStore(IConfiguration configuration)
{
    private readonly Npgsql.NpgsqlDataSource _db = PostgresDataSources.Shared(configuration);
    private readonly bool _chartDefault = configuration.GetValue("AgentHub:DefaultAutoApprove", true);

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
