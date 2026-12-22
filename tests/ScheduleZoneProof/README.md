# Schedule time zones

Use the isolated PostgreSQL, OIDC, Vite and Kubernetes setup in ../OnboardingProof/README.md.
Enable job and cronjob alongside the other controllers. Use only a disposable browser and database.
Run with the original build first, then restart the updated backend against the same database.
Keep the first session for the upgrade check. Use a second fixture account for the updated run.

```sh
NODE_PATH=/opt/session-agent/node_modules CDP="$CDP" UI="$UI" OUT="$HOME/rig/before" USER_NAME=carol node tests/ScheduleZoneProof/run.cjs
```

Repeat with OUT pointing to a fresh directory and USER_NAME=bob. Compare the guide, New and Edit
at both widths and themes. The script opens Edit through the app's Vue handler to avoid depending
on sidebar visibility. Check the printed session IDs against the CronJobs in agenthub-sessions.
