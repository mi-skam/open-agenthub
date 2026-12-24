# Session commit trailer

Use a session PATH wrapper with Git's native --trailer for explicit messages. Git adds the line before signing and keeps sign-off handling. A prompt cannot cover terminal commands. Templates miss -m and a shared hooks path would hide repository hooks. Installing chained hooks would modify checkouts and race hook managers.

Skip repositories with message hooks, custom hooks paths, templates or trailer configuration. Even a well-formed trailer can violate local lint rules. Retrying a failed commit could repeat hook side effects. Leave unknown options, editor input and history operations alone.
