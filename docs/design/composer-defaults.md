# Session identity and tool approval

The account follows the model between the composer and its fallback toolbars.
Use the mounted or explicitly selected login before the provider default. A default
can change while an older session still runs on its original account. Reuse the
owner's confirmation and restart path. Looking up accounts for a recipient could
show the recipient's own login. Named shares therefore carry only the auth mode,
and link reads omit even that field.

Resolve omitted auto-approval at creation for every mode. A dialog-only default
would leave API clients with different behaviour. A database override takes
precedence over the chart until an admin clears it. Reading it at creation avoids
stale per-replica caches. Store the resulting boolean on the session so changing
the default cannot silently change existing sessions on restart. The dialog
submits the choice shown, including an explicit opt-out if defaults cannot load.
Conversion and duplication retain their own rules.

## Release note

New sessions run tools without asking unless auto-approve is turned off.
Clear **Auto approve** before starting a session, or change **Settings → Session
defaults** as an administrator. The chart value is `agent.defaultAutoApprove`
(default `true`). Existing sessions keep their setting.
