# Shared SDK dependency resolution

The session runtime and standalone MCP server install the same SDK with separate
lockfiles. Refresh compatible transitive versions in both lockfiles so that
`npm ci` installs the patched versions in both environments.

The SDK's existing ranges accept these versions. An override would duplicate
that constraint and could unnecessarily restrict future updates. Updating the
SDK itself would change a wider dependency graph without being needed for the
refresh.

The shipped MCP servers use the SDK's stdio transport. The session runtime's
separate HTTP listener uses Node's HTTP server directly. Keep the transitive
resolutions current even when the SDK's HTTP example stack is outside the
application's runtime paths.

For #617, the same approach applies to cross-spawn in both SDK lockfiles and
to the frontend's diagram sanitizer and test tooling. The existing frontend
overrides already allow the patched glob and minimatch releases. Keep those
overrides unchanged because removing them would restore older parent ranges.
A full lockfile refresh would mix unrelated upgrades into this patch.
