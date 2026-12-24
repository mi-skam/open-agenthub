# Enterprise groups: where they come from and what makes two groups the same

Groups decide admin roles, usage limits, project shares, session shares (#630,
`session-sharing.md`) and library shares in the Enterprise Edition. Until #602 they came from one place: a claim of the bearer token the app sends
(`Ee:Groups:Claim`). Some identity providers put groups only into the ID token or only into the
userinfo response, and an admin could not form a group without asking whoever runs the
provider. This file records how both were added and which alternatives were turned down.

## Sources of identity-provider groups

`Ee:Groups:Source` (Helm `ee.groups.source`) picks one:

| Source | Read from | Checked |
|---|---|---|
| `accessToken` (default) | the claim of the validated bearer token | as before #602 |
| `idToken` | the claim of the ID token the app sends in `X-AgentHub-Id-Token` | signature and issuer against the bearer's discovery document, audience = `Oidc:ClientId`, lifetime, `sub` equal to the bearer's |
| `userinfo` | the provider's userinfo endpoint, called with the user's access token | `sub` equal to the bearer's (OIDC Core 5.3.2); JSON responses only |

**The app sends its ID token only when the backend asks for it** (`sendIdToken` in
`/api/config`). Sending it on every request regardless would put a second credential into every
header, proxy log and support bundle for nothing.

**An ID token must name this client and this user.** Without the audience check, an ID token
the same provider issued to another application would vouch for groups here; without the
subject check, one user's valid ID token next to another user's access token would hand over
the first user's groups.

**The source is read per user at most every `RefreshSeconds` (300) on each replica**, on the
first request after that. The schedule is also the userinfo cache: one call per user per
interval rather than per request. A separate response cache was rejected; it would add a second
expiry to reason about without saving a call.

**A misspelled source stops the backend (and fails `helm template`).** Falling back to the
access token instead would quietly read the wrong token, and every group share and admin
mapping would stop applying without an error anywhere.

### When the source cannot be read

Unavailable — userinfo times out (`UserinfoTimeoutSeconds`, 5), answers an error or a foreign
`sub`, the ID token is missing, expired or rejected — is never treated as "no groups":

1. The last synced IdP groups stay in force, and the next attempt waits
   `RetryAfterFailureSeconds` (60). Retrying on every request would put a timed-out userinfo call
   in front of every request of every signed-in user for as long as the provider is down.
2. Once the last successful sync is older than `MaxStaleMinutes` (60), the IdP groups are
   dropped until the source answers again. Every sync rewrites all of a user's rows, so the
   newest `updated_at` is the time of the last success; no extra table is needed.

Keeping the groups forever was rejected: someone removed from a group at the provider would
keep its access for as long as the provider stays unreachable. Dropping them on the first
failure was rejected too: a five-second provider hiccup would revoke admin rights and project
access for everyone who happened to make a request during it. `MaxStaleMinutes: 0` gives the
strict behaviour to whoever wants it.

## Groups created in the admin area

Admins create groups and add members under *Admin → Usage limits & groups*. Members must have
signed in once: owner names are keys everywhere else, and a typo would create a membership that
silently matches nobody.

**Add member is a type-ahead over signed-in users (#753)**, matching username, display name or
email anywhere in the text, with existing members listed but not pickable. Admins only: an admin
already sees every user under *Users & seats*, so substring matching discloses nothing new. The
share dialog's lookup answers non-admins and therefore stays exact (or prefix) matching; reusing
the admin search there would let any user enumerate the directory. Loading the whole user list
into the browser and filtering there was rejected: it grows with the instance and was the one
place that needed every user at once. A pick sends the exact username; typed text without a pick
is still sent as a username, so the old free entry keeps working. Suggestion rows are 44 px only
on coarse pointers, where a finger needs the height; on a mouse they would halve the number of
suggestions visible at once.

### An AgentHub group and an IdP group are never the same group

A group created here is stored under the key `agenthub:<name>`; an IdP group keeps its plain
name as key. Every share, role mapping and usage limit names exactly one key. The UI shows the
source next to the name ("finance · AgentHub", "finance · identity provider").

The first draft merged groups by name, so that an admin could add someone to an existing IdP
group. It was rejected in review: an IdP group created later with the same name would silently
inherit what had been granted to the AgentHub group, and the reverse. Neither side would see it
happen — the IdP administrator does not know the hub's shares, and the hub admin does not see
the IdP's new group until somebody signs in with it.

To make the separation hold even against a provider that emits the prefix,
`GroupClaims.Extract` drops every IdP group whose name starts with `agenthub:` (also after the
leading-slash normalisation). A namespace in a separate column was considered; it would have
meant changing every share, role and limit table and every query that reads them, where the key
prefix keeps all of them unchanged.

**Deleting an AgentHub group revokes everything granted to it** — role mapping, usage limit,
project, session and library shares. Otherwise a group created again under the same name would get the
same key and inherit them, which is the inheritance the separate keys exist to prevent.
Deleting a group, or removing a member, that would leave no admin is refused with 409, exactly
like unmapping the role (`docs/admin-roles.md`).

Linking an AgentHub group to an IdP group on purpose (visible and removable) is possible later;
it is left out until someone needs it.

### One view for every reader

All readers of memberships — project-share access, the share-visibility check (`session-sharing.md`, #754), library
shares, group roles, usage limits — read the `group_memberships` view, the union of
`user_groups` (IdP, replaced at each sync) and `managed_group_members` (changed only in the admin
area). A managed group therefore works wherever an IdP group does, and removing a member in the
admin area takes effect on that member's next request, without a new sign-in.

## Licence

Everything here is Enterprise. Without a valid licence the backend neither syncs groups nor
calls userinfo, the admin endpoints answer 402, and the readers self-gate as before: group roles
fall back to per-user roles and `Ee:Admins`, never to an error. Stored groups stay in the
database and apply again once a licence is back.

## Not covered

- Signed (JWT) userinfo responses: the endpoint must answer JSON. A JWT answer is reported as
  unavailable rather than parsed unverified.
- Nested claim paths (`realm_access.roles`): the claim must be a top-level member.
