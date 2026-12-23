# Scheduled session editing proof (#243)

The schedule belongs to the CronJob, whereas agent runtime settings are baked into its pod
template. A partial merge patch changes the schedule in place before storing it. Recreating
the CronJob was rejected because it risks active Jobs and their history; changing only the
database was rejected because the controller would keep using the old schedule. Runtime-field
edits remain rejected by SessionUpdateValidator.

The API returns nextRunAt as the next nominal instant in UTC,
not a guarantee: Forbid concurrency and cluster availability can delay or skip a run. The shared
parser validates before resources or records change. It supports five-field cron and calendar
aliases; day-of-month and day-of-week use the controller's OR semantics. Invalid legacy rows
return no estimate rather than failing a list request.

A database failure after the cluster patch can leave the stored schedule stale; retrying the
update reconciles it. No distributed transaction spans the API server and the database.

## Local schedules (#709)

Store the wall-clock cron and an IANA identifier together. A one-time offset conversion
drifts across seasonal changes and can even move the weekday. The existing schema runner
serializes the additive migration. A constant Etc/UTC default preserves old rows and inserts
from older replicas without guessing an owner's location or rewriting existing CronJobs.

REST and MCP accept `timeZone` alongside `schedule` on create (default `Etc/UTC`).
Updates retain omitted fields. Reads include both fields and `nextRunAt`. The form uses
`GET /api/sessions/schedule/preview` with both fields so browser and server cron parsers
cannot disagree. The controller and backend need current zone data.

A missing local minute has no occurrence. A repeated minute can match twice. Searching
only forward on a wall clock would miss the second 02:15 when the first 02:30 has passed.
Walk actual minutes inside the overlap and jump between cron matches everywhere else.

## The task after creation (#724)

A scheduled session's task is the one thing every run starts from, and before the first run
there is no conversation that shows it. It is therefore shown on the waiting view and in the
session details, three lines with "Show all" (two on a phone), not as a permanent banner over
the work area. Only the owner's session record carries it: a share's record never had the
prompt, and adding it would show recipients a task before any run they could read.

The task is editable, applied from the next run. It sits in the template as the agent
container's `AGENTHUB_PROMPT`, so an edit is one JSON Patch of that value, pinned by the
CronJob's resourceVersion and retried on a conflict like the secret block (#301). Jobs the
controller has already created hold their own copy of the template, so a run in progress keeps
its task. The patch runs before the schedule's and before anything is stored: a refused patch
is a 409 and changes nothing. Rejected: rebuilding the template from the record (it re-resolves
image, resources and credentials the owner did not touch), and storing the text without
patching (the record would disagree with every later run).

Only scheduled sessions take a new task; an interactive or autonomous one was handed its prompt
at its first start and never reads it again. Blank is refused, as on create. The system prompt
stays fixed for a scheduled session, as before; Duplicate carries both over as editable fields.
