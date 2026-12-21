# #692 First-run guide: concept (Phase 1, for review)

Audience: people who are not developers too. Texts short, outcome first; technical
prerequisites appear in one short line, with details behind "More".

## (a) Where it appears, and where progress is stored

- **First visit, automatically**: on Home, as a full-height guide panel (it replaces the Home
  body; the sidebar stays). It appears only when the signed-in user has **no sessions of their
  own and no stored guide state**. Existing users who already have sessions are never ambushed
  after the upgrade.
- **Re-open anytime**: a "Getting started" item in the sidebar nav (under Home / Usage, also
  on the collapsed rail as "?"), and a "Show the getting-started guide" button in Settings →
  Interface. Re-opening starts at the path chooser and shows ticks on steps already done.
- **Skippable everywhere**: every screen has "Skip guide" (top right) and "Back"; Esc closes.
  Skip stores `dismissed`; the guide then stays out of the way until re-opened from the nav.
- **Progress per user, server-side**: `GET/PUT /api/me/onboarding` storing a small JSON
  (`{ version, dismissedAt, path, done: ["signin","demo-browser",...], demoSessionIds: [] }`)
  in a new `user_onboarding` row keyed by user (Postgres; deleted with the account purge).
  *Why not localStorage*: the owner asked for "per user". The same person uses phone and
  desktop (the 24/7 path depends on it, answers come via phone); a browser-local flag would show
  the guide again on every new device and after clearing site data, and would not let the guide
  find its own demo sessions to clean up. *Fallback*: an older backend without the endpoint
  → the frontend keeps the state in localStorage, so the UI never breaks during a rolling upgrade.
- No telemetry beyond this state; no external calls except the demo sessions the user starts.

## (b) Screen-by-screen flow

### 0 · Welcome / choose a goal
"What would you like to get done first?"  — three cards, by outcome:
1. **Build or improve something** — "An agent works on your code or app and shows you every change."
2. **Get a recurring browser task done** — "An agent uses a real browser for research or data collection — you watch live."
3. **Set up a personal work assistant** — "Research, drafts and follow-ups. It keeps working when your laptop is closed."
Footer: "Not sure? Start with 3." · "Skip guide".
Short line under the cards: "Agents here are AI coding tools (Claude Code, Codex …) that run
on this server, signed in with **your own** provider account."

### 1 · Sign in to an AI provider (shared by all paths, auto-ticked when already done)
"Your agents need your own AI account." Status chips read from the existing endpoints
(`/credentials/accounts`, stored API-key flags): "Claude ✓ signed in" / "Codex – not yet".
Two cards:
- **Claude** — *Subscription* (Pro/Max/Team): "You sign in once inside your first session: it
  shows a 'Sign in to Claude Code' card — open the page, sign in, paste the code." (static
  illustration of the real CliSignInNotice, light/dark). *API key*: "Settings → Credentials →
  API keys" (button opens it in place, guide resumes after).
- **Codex** — *ChatGPT plan*: "The session shows a link and a one-time code; enter it on the
  OpenAI page." Note in small text: "This signs the Codex agent in with your plan — it is not the
  ChatGPT web app." *API key*: same as above.
"More" expands: logins are saved as accounts and reused by later sessions; several accounts
possible (Settings → Credentials → Provider logins); the admin may provide a shared key.
Agents the admin disabled are not offered.

### Path 1 — Build or improve something
1. **Connect GitHub or GitLab** — skipped (ticked) when a provider is connected. Button "Connect"
   opens Settings → Connected accounts. If the admin has configured no git host
   (`config.gitEnabled` false): "Your administrator has not connected a git host. You can add a
   personal access token under Credentials, or ask them." (no admin-only step for normal users).
2. **How a session starts** — three annotated mini-cards, no live form: *Task* (plain language),
   *Repository* (pick one), *Agent* (Claude / Codex). Text: "You review changes in the diff view
   before anything is pushed."
3. **Your first outcome** — copyable prompt:
   "Look at this repository and suggest the three smallest improvements with the biggest benefit.
   Explain each in two sentences. Ask me before you change anything."
   Button "Open New session with this task" → opens the normal New session page with the task
   prefilled (via a prop/draft hand-off only; no changes inside the dialog, see coordination).

### Path 2 — Get a recurring browser task done
1. **See it live (demo)** — "Start a short demo: an agent opens example.com in its browser and
   tells you what it sees." Button "Start demo" (the only external call, user-triggered).
   Creates the demo session (d) and opens it with the Browser pane visible. The guide stays as a
   slim bar on top: "Watch the browser on the right. You can click into it any time." [Next].
2. **What it can do there** — 4 short bullets: read and compare pages · fill forms · collect data
   into a table or file (Files) · hand over to you for a login or 2-factor code ("take over" the
   browser), then continue.
3. **Your first outcome** — copyable prompt:
   "Collect five suitable offers for [what you need] from public pages. Make a comparison table
   with price, key facts and the source link for each. Don't sign in anywhere and don't buy
   anything." + "Make it recurring: add a schedule in the session settings" (one line).

### Path 3 — Set up a personal work assistant
Title: **"Your AI assistant — even when your laptop is closed"**. Subline: "Runs on this
AgentHub server with your own provider sign-in. Keep it running as long as the server runs."
(no availability promise, no product-name claims).
1. **Try it (demo)** — "Start a demo assistant: it introduces itself and asks you one question."
   Creates the assistant demo (d). The question appears as a card in **Needs you** on Home;
   the slim guide bar points there: "This is where agents ask you. Answer it here, on your phone,
   or in Telegram/Slack."
2. **Reach it from your phone** — Telegram / Slack / Signal cards, only for relays the instance
   has enabled (`config.telegramEnabled` …); button opens Settings → Notifications. If none is
   enabled: "Your administrator can enable Telegram or Slack." Small print: "A session appears
   in chat once it asks you something."
3. **Make it regular** — "Give it a schedule (e.g. every weekday at 8:00) — it then runs on its
   own and reports back." One illustrated line; button opens New session (no prefilled cron).
4. **Your first outcome** — copyable prompt:
   "Compare [3 concrete options] for [my goal]. First ask me about missing must-have criteria.
   Deliver a table with cost, fit and sources and a reasoned recommendation. Get my decision
   before you contact anyone, buy or publish anything."

### Last screen (all paths) — Projects and teams (optional)
"Start with one agent. When you want more: a **project** bundles related sessions, and several
of its agents can work together as a team — they message each other, and ask you in Needs you."
Org chart (example 1, marked "Example roles"):

```
              ┌─────────────────────────┐
              │  Lead                   │  short brief → one-page decision
              └───────────┬─────────────┘
              ┌───────────┴───────────┐
      ┌───────┴──────┐        ┌───────┴──────┐
      │  Research    │        │  Reviewer    │
      │ sources +    │        │ checks the   │
      │ options      │        │ counter-args │
      └──────────────┘        └──────────────┘
```
Expandable "How far it can go" (example 2, larger, "illustration, not a promise"):
Lead → team leads Development / Marketing / Sales / Support → 1–2 workers each.
Notes: "Each agent is its own session and uses your provider account (costs add up). Sessions in
a project are not shared with other people automatically; sharing a project with colleagues is
an **Enterprise** feature." (EE badge, existing LicenseGate wording.)
Copyable team prompt (draft below) + "Done" (stores completion) / "Back to Home".

## (c) Team prompt (draft, copyable)

> You are the lead of a small team for one job: prepare a well-reasoned decision on
> [question]. Work in this project.
> 1. First ask me (decision_request) for the must-have criteria and a budget limit: how many
>    helper sessions you may start (at most 2) and when they must stop. Do not start any
>    before I confirm.
> 2. After I confirm, start two helper sessions in this project with session_create, each with
>    a clear role description and auto-delete after one day:
>    – "Research": find 3–5 options with sources, report to you with agent_send.
>    – "Reviewer": check the research for weak points and counter-arguments, report to you.
> 3. Collect their reports in your inbox, write a one-page decision (options, table with
>    cost/fit/sources, recommendation, open risks) and send it to me.
> 4. Do not contact anyone outside this team, buy, sign in anywhere or publish anything.
>    Ask me first.
> 5. When done, stop the helpers (session_delete) and tell me.

The larger example gets no prompt of its own (deliberately: a team of ~10 costs real money; the
text says "grow the small team step by step").

## (d) Demo sessions: what is started, and cleanup

Only on "Start demo"; nothing is started by just opening the guide.
- Agent: the one the user signed in with in step 1 (Claude preferred, else Codex); account and
  defaults as for any new session (admin session defaults apply).
- **Browser demo**: Interactive, chat interface, no repository, no project; title
  "Demo · Browser"; prompt "Open https://example.com in your browser. Describe the page in two
  sentences, then wait." Opens the session with the Browser pane.
- **Assistant demo**: Interactive, chat interface; title "Demo · Assistant"; prompt "Introduce
  yourself in three sentences as my work assistant. Then use decision_request to ask me which of
  these I want first: a research summary, a draft e-mail, or a weekly to-do list. Do the chosen
  one in a few lines and stop."
- If the user is not signed in yet, the demo session itself shows the provider sign-in card —
  that *is* the sign-in step, shown in its real place.
- **Cleanup**: created with `autoDeleteAfterSeconds: 7200`, `autoDeleteFrom: lastActivity` (existing expiry
  feature), so a forgotten demo disappears on its own; ids stored in the guide state; the last
  screen and the re-opened guide show "Remove demo sessions (2)" which deletes them with the
  normal delete call. The session list shows them with the usual expiry badge.
- Admin limits (session caps, budgets) apply unchanged; an error is shown in the guide with
  "Skip this step".

## (e) Sketches

Desktop 1440 (Home with guide, sidebar visible):
```
┌──────────────┬──────────────────────────────────────────────────────────────┐
│ Open AgentHub│  Getting started                    Step 1 of 4   Skip guide │
│ + Give task  │  ● ● ○ ○                                                     │
│ ◈ Home       │  What would you like to get done first?                      │
│ ∿ Usage      │  ┌──────────────────┐┌──────────────────┐┌──────────────────┐│
│ ? Getting    │  │ </> Build or     ││ ◎ Get a recurring││ ☼ Set up a       ││
│   started    │  │ improve something││ browser task done││ personal work    ││
│ SESSIONS     │  │ An agent works on││ Research or data ││ assistant        ││
│ …            │  │ your code …      ││ collection, live ││ Even when your   ││
│              │  └──────────────────┘└──────────────────┘│ laptop is closed │|
│              │                                          └──────────────────┘│
│ ⚙ profile    │  Agents run on this server with your own AI account.  More ▾ │
└──────────────┴──────────────────────────────────────────────────────────────┘
```
Desktop, demo running (guide as slim bar above the session):
```
│  Demo · Browser — Watch the browser on the right.  ← Back   Next →   Skip ✕ │
│ ┌───────── conversation ─────────┐┌──────────── browser ─────────────────┐ │
```
Phone 390 (cards stacked, actions pinned to the bottom, 44 px targets):
```
┌──────────────────────────┐
│ Getting started   Skip ✕ │
│ ● ● ○ ○                  │
│ What would you like to   │
│ get done first?          │
│ ┌──────────────────────┐ │
│ │ </> Build or improve │ │
│ └──────────────────────┘ │
│ ┌──────────────────────┐ │
│ │ ◎ Recurring browser  │ │
│ └──────────────────────┘ │
│ ┌──────────────────────┐ │
│ │ ☼ Work assistant     │ │
│ └──────────────────────┘ │
├──────────────────────────┤
│ [ Back ]       [ Next → ]│
│ ☰ Home                   │
└──────────────────────────┘
```

## Implementation notes

- New `OnboardingGuide.vue` (+ `lib/onboarding.js` for state/prompts), mounted from App.vue in
  place of HomeView when active, and the slim bar above TerminalView for demo steps. Reuses
  existing tokens, buttons, cards, focus-trap and copy pattern; no edits inside the composer
  (#686), NeedsYouInbox (#687) or NewSessionDialog internals (#688/#693): the prefilled task is
  handed over as an `initialPrompt` prop on the New session page — one added prop, nothing else
  (if #693 lands first, I merge onto it).
- Backend: `OnboardingController` (`GET/PUT /api/me/onboarding`, 8 KiB cap, validated JSON
  shape), EF entity + migration, account purge deletes the row. Tests in AgentHub.Api.Tests.
- Docs: `docs/onboarding-guide.md` (decisions: server-side state vs local, trigger rule,
  demo lifecycle via auto-delete, why no prompt for the large team). Website PR for the in-app
  help page (#694 reuses the light screenshots).
