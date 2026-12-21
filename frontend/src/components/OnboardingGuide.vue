<script setup>
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import { api, config } from '../api.js'
import { filterAgentOptions } from '../lib/agent.js'
import { readableError } from '../lib/errors.js'
import { DEMOS, LARGE_TEAM, PATHS, PROMPTS, SMALL_TEAM, STEPS, demoPayload, markDone, signInStatus } from '../lib/onboarding.js'
import TeamChart from './TeamChart.vue'

// The getting-started guide (#692, docs/onboarding-guide.md). It only explains and links: every
// setting it mentions is changed on its own settings page, and the only thing it starts itself is
// a demo session, after the person confirmed it.
const props = defineProps({
  state: { type: Object, required: true },
  // Where to resume: { path, step } — kept by the app while a demo session is open.
  resume: { type: Object, default: null },
  sessions: { type: Array, default: () => [] }
})
const emit = defineEmits(['update', 'close', 'settings', 'new', 'open-session', 'demo-started', 'step'])

const path = ref(props.resume?.path || null)
const index = ref(props.resume?.step ? Math.max(0, (STEPS[props.resume.path] || []).indexOf(props.resume.step)) : 0)
const steps = computed(() => path.value ? STEPS[path.value] : ['goal'])
const step = computed(() => steps.value[index.value] || 'goal')
const isLast = computed(() => index.value === steps.value.length - 1)
const heading = ref(null)

const credentialStatus = ref({})
const allowedAgents = ref(['Claude', 'Codex'])
const gitProviders = ref([])
const loaded = ref(false)
onMounted(async () => {
  const [status, allowed, providers] = await Promise.allSettled([
    api.getCredentialStatus(), api.getAllowedAgents(), config.gitEnabled ? api.gitProviders() : Promise.resolve([])
  ])
  if (status.status === 'fulfilled') credentialStatus.value = status.value || {}
  if (allowed.status === 'fulfilled') allowedAgents.value = filterAgentOptions(allowed.value?.agents).map(o => o.value).filter(a => a === 'Claude' || a === 'Codex')
  if (providers.status === 'fulfilled') gitProviders.value = providers.value || []
  loaded.value = true
})
const signIn = computed(() => signInStatus(credentialStatus.value))
const shownAgents = computed(() => allowedAgents.value.length ? allowedAgents.value : ['Claude'])
const gitConnected = computed(() => gitProviders.value.some(p => p.connected) || (credentialStatus.value.gitPats || []).length > 0)
const relays = computed(() => [
  config.telegramEnabled && 'Telegram', config.slackEnabled && 'Slack', config.signalEnabled && 'Signal'
].filter(Boolean))

// Focus follows the step, so keyboard and screen-reader users land on the new heading.
watch([path, index], async () => { emit('step', { path: path.value, step: step.value }); await nextTick(); heading.value?.focus() })
onMounted(async () => { await nextTick(); heading.value?.focus() })

function save(next) { emit('update', next) }
function choose(key) {
  path.value = key
  index.value = 1
  save({ ...markDone(props.state, 'goal'), path: key })
}
function next() {
  const done = markDone(props.state, `${path.value}:${step.value}`)
  if (isLast.value) { save({ ...done, completedAt: new Date().toISOString() }); emit('close'); return }
  save(done)
  index.value++
}
function back() {
  if (index.value <= 1) { path.value = null; index.value = 0; return }
  index.value--
}
function skip() {
  save({ ...props.state, dismissedAt: new Date().toISOString() })
  emit('close')
}
function stepDone(p, s) { return props.state.done.includes(`${p}:${s}`) }
function pathDone(p) { return stepDone(p, 'outcome') }
function onKey(event) { if (event.key === 'Escape') { event.preventDefault(); skip() } }

// Copy with a visible result; the text stays selectable in the box when the clipboard is refused.
const copied = ref('')
async function copy(key, text) {
  try { await navigator.clipboard.writeText(text); copied.value = key }
  catch { copied.value = `${key}:failed` }
}

// Demo: confirm first (it runs on the person's own provider account), then start it.
const confirming = ref(null)
const starting = ref(false)
const demoError = ref('')
const liveDemos = computed(() => props.state.demoSessionIds.filter(id => props.sessions.some(s => s.id === id)))
function demoFor(kind) {
  const title = DEMOS[kind].title
  return props.sessions.find(s => liveDemos.value.includes(s.id) && s.title === title) || null
}
async function startDemo(kind) {
  starting.value = true
  demoError.value = ''
  try {
    const session = await api.createSession(demoPayload(kind, credentialStatus.value, shownAgents.value))
    const nextState = markDone({ ...props.state, demoSessionIds: [...props.state.demoSessionIds.filter(id => id !== session.id), session.id].slice(-8) }, `${kind}:${DEMOS[kind].step}`)
    save(nextState)
    confirming.value = null
    emit('demo-started', { id: session.id, path: path.value, step: step.value })
  } catch (e) {
    demoError.value = `The demo could not be started: ${readableError(e)}`
  } finally { starting.value = false }
}
const removing = ref(false)
async function removeDemos() {
  removing.value = true
  const ids = liveDemos.value
  const failed = []
  for (const id of ids) { try { await api.deleteSession(id) } catch { failed.push(id) } }
  save({ ...props.state, demoSessionIds: failed })
  removing.value = false
}
const showLarge = ref(false)
const kind = computed(() => step.value === 'browser-demo' ? 'browser' : 'assistant')
</script>
<template>
  <section class="guide" aria-labelledby="guide-heading" data-onboarding-guide @keydown="onKey">
    <header class="guide-head">
      <div class="guide-title">
        <span class="eyebrow">Getting started</span>
        <span v-if="path" class="progress" :aria-label="`Step ${index + 1} of ${steps.length}`">
          <span v-for="(s, i) in steps" :key="s" class="dot" :class="{ on: i <= index }" aria-hidden="true"></span>
          <span class="count">{{ index + 1 }} / {{ steps.length }}</span>
        </span>
      </div>
      <button type="button" class="ghost skip" data-guide-skip @click="skip">Skip guide</button>
    </header>

    <div class="guide-body">
      <!-- 0 · Goal -->
      <template v-if="step === 'goal'">
        <h2 id="guide-heading" ref="heading" tabindex="-1">What would you like to get done first?</h2>
        <div class="paths" role="list">
          <button v-for="p in PATHS" :key="p.key" type="button" role="listitem" class="path card" :data-guide-path="p.key" @click="choose(p.key)">
            <span class="path-icon" aria-hidden="true">{{ p.icon }}</span>
            <strong>{{ p.title }}<span v-if="pathDone(p.key)" class="tick" aria-label="done"> ✓</span></strong>
            <span>{{ p.text }}</span>
          </button>
        </div>
        <p class="hint">Agents are AI tools such as Claude Code and Codex. They run on this AgentHub server and use <strong>your own</strong> AI account. Not sure? Start with the work assistant.</p>
      </template>

      <!-- Shared · Sign in -->
      <template v-else-if="step === 'signin'">
        <h2 id="guide-heading" ref="heading" tabindex="-1">Connect your AI account</h2>
        <p class="lead-text">Your agents work with your own account at the AI provider. Choose one way per provider — you only do this once.</p>
        <div class="cards">
          <article v-for="agent in shownAgents" :key="agent" class="card info" :data-guide-signin="agent">
            <h3>{{ agent === 'Claude' ? 'Claude' : 'Codex (OpenAI)' }}
              <span class="pill status" :class="{ ok: signIn[agent].subscription || signIn[agent].apiKey }">
                {{ signIn[agent].subscription ? 'Signed in' : signIn[agent].apiKey ? 'API key stored' : loaded ? 'Not yet' : '…' }}</span></h3>
            <p><strong>With a plan</strong> ({{ agent === 'Claude' ? 'Pro, Max or Team' : 'ChatGPT Plus, Pro or Team' }}): your first session shows a <em>Sign in</em> card.
              {{ agent === 'Claude' ? 'Open the page, sign in and paste the code you get.' : 'Open the link and enter the one-time code shown there.' }}</p>
            <div class="mock-signin" aria-hidden="true">
              <span class="mock-label">Preview</span>
              <strong>Sign in to {{ agent === 'Claude' ? 'Claude Code' : 'Codex' }}</strong>
              <span>1. {{ agent === 'Claude' ? 'Open the sign-in page and sign in.' : 'Open this link in your browser and sign in to your account.' }}</span>
              <span class="mock-action">{{ agent === 'Claude' ? 'Open sign-in page' : 'ABCD-1234' }}</span>
            </div>
            <p v-if="agent === 'Codex'" class="small">This signs the Codex agent in with your plan. It is not the ChatGPT app.</p>
            <p><strong>With an API key</strong> (pay per use):
              <button type="button" class="link" data-guide-open-credentials @click="emit('settings', 'credentials')">Add it under Settings → Credentials</button></p>
          </article>
        </div>
        <details class="more">
          <summary>More about sign-in</summary>
          <p>A sign-in is saved as an account and used again by later sessions. You can keep several accounts — for example a personal and a team plan — under Settings → Credentials → Provider logins. Your administrator may also provide a shared key.</p>
        </details>
      </template>

      <!-- Build · git -->
      <template v-else-if="step === 'git'">
        <h2 id="guide-heading" ref="heading" tabindex="-1">Connect where your code lives</h2>
        <p v-if="gitConnected" class="done-note" data-guide-git-done>✓ A git account is already connected. You can go on.</p>
        <template v-else-if="config.gitEnabled">
          <p class="lead-text">Connect GitHub or GitLab once, so agents can read your repository and propose changes.</p>
          <button type="button" class="primary" data-guide-connect-git @click="emit('settings', 'account')">Connect GitHub or GitLab</button>
        </template>
        <template v-else>
          <p class="lead-text">Your administrator has not connected a git service to AgentHub yet. You can add a personal access token under Settings → Credentials instead, or ask your administrator.</p>
          <button type="button" data-guide-open-credentials @click="emit('settings', 'credentials')">Open Credentials</button>
        </template>
      </template>

      <!-- Build · how a session starts -->
      <template v-else-if="step === 'session'">
        <h2 id="guide-heading" ref="heading" tabindex="-1">How you give an agent a task</h2>
        <ol class="cards three">
          <li class="card info"><h3>1 · Task</h3><p>Describe what you want in plain language.</p></li>
          <li class="card info"><h3>2 · Repository</h3><p>Pick the repository the agent should work in.</p></li>
          <li class="card info"><h3>3 · Agent</h3><p>Choose Claude or Codex — the one you signed in with.</p></li>
        </ol>
        <p class="hint">You see every change in the Changes view before anything is kept.</p>
      </template>

      <!-- Browser · demo / Assistant · demo -->
      <template v-else-if="step === 'browser-demo' || step === 'assistant-demo'">
          <h2 id="guide-heading" ref="heading" tabindex="-1">{{ kind === 'browser' ? 'See it live' : 'Your AI assistant — even when your laptop is closed' }}</h2>
          <p class="lead-text" v-if="kind === 'browser'">Start a short demo: an agent opens example.com in its own browser and tells you what it sees. You can watch and click into the browser at any time.</p>
          <template v-else>
            <p class="lead-text">It runs on this AgentHub server with your own AI account — as long as the server runs, it can keep working.</p>
            <p>Start a demo assistant: it introduces itself and asks you one question. The question appears under <strong>Needs you</strong> on Home.</p>
          </template>
          <div v-if="demoFor(kind)" class="done-note" data-guide-demo-running>✓ The demo is running.
            <button type="button" class="link" data-guide-open-demo @click="emit('open-session', { id: demoFor(kind).id, path, step })">Open it</button></div>
          <div v-else-if="confirming === kind" class="confirm card" role="group" aria-labelledby="guide-demo-confirm" data-guide-demo-confirm>
            <p id="guide-demo-confirm">The demo uses your AI account — a small amount of cost or plan quota. It deletes itself two hours after its last activity.</p>
            <div class="actions">
              <button type="button" class="primary" :disabled="starting" data-guide-demo-start @click="startDemo(kind)">{{ starting ? 'Starting…' : 'Start demo' }}</button>
              <button type="button" :disabled="starting" data-guide-demo-cancel @click="confirming = null">Cancel</button>
            </div>
          </div>
          <button v-else type="button" class="primary" :data-guide-demo="kind" @click="confirming = kind">Start the demo</button>
          <p v-if="demoError" class="err" role="alert">{{ demoError }}</p>
          <p class="hint">Not signed in yet? The demo shows the sign-in card first — that is the sign-in from the last step, in its real place.</p>
      </template>

      <!-- Browser · what it can do -->
      <template v-else-if="step === 'browser-can'">
        <h2 id="guide-heading" ref="heading" tabindex="-1">What an agent can do in the browser</h2>
        <ul class="bullets">
          <li>Read and compare web pages</li>
          <li>Fill in forms</li>
          <li>Collect data into a table or a file (you find it under Files)</li>
          <li>Hand over to you for a login or a security code, then carry on</li>
        </ul>
      </template>

      <!-- Assistant · reach it -->
      <template v-else-if="step === 'reach'">
        <h2 id="guide-heading" ref="heading" tabindex="-1">Answer from anywhere</h2>
        <p class="lead-text">When an agent needs a decision, it asks you under <strong>Needs you</strong> on Home. You can also answer from your phone.</p>
        <template v-if="relays.length">
          <p>This AgentHub can reach you in {{ relays.join(', ') }}.</p>
          <button type="button" class="primary" data-guide-open-notifications @click="emit('settings', 'notifications')">Connect a chat app</button>
          <p class="small">A session appears in the chat once it asks you something.</p>
        </template>
        <p v-else data-guide-no-relays>Chat apps such as Telegram or Slack are not set up on this AgentHub. Your administrator can enable them. Until then, open AgentHub in your phone's browser.</p>
      </template>

      <!-- Assistant · schedule -->
      <template v-else-if="step === 'schedule'">
        <h2 id="guide-heading" ref="heading" tabindex="-1">Make it regular</h2>
        <p class="lead-text">Give a session a schedule — for example every weekday at 8:00 — and it runs on its own and reports back. Choose <em>Scheduled</em> as the mode when you give an agent a task.</p>
        <p class="small">Scheduled runs use your AI account each time they run.</p>
      </template>

      <!-- Every path · first outcome -->
      <template v-else-if="step === 'outcome'">
        <h2 id="guide-heading" ref="heading" tabindex="-1">Your first real task</h2>
        <p class="lead-text">Copy this, replace the parts in [brackets], and give it to an agent.</p>
        <div class="prompt-box">
          <pre tabindex="0" :aria-label="'Example task'" data-guide-prompt>{{ PROMPTS[path] }}</pre>
          <div class="actions">
            <button type="button" class="primary" data-guide-use-prompt @click="emit('new', PROMPTS[path])">Give an agent this task</button>
            <button type="button" data-guide-copy @click="copy(path, PROMPTS[path])">{{ copied === path ? 'Copied ✓' : 'Copy' }}</button>
          </div>
          <p v-if="copied === `${path}:failed`" class="err" role="alert">Could not copy. Select the text and copy it.</p>
        </div>
        <p v-if="path === 'build'" class="hint">Pick your repository in the form before you start.</p>
      </template>

      <!-- Every path · projects and teams -->
      <template v-else-if="step === 'team'">
        <h2 id="guide-heading" ref="heading" tabindex="-1">Later: a team of agents</h2>
        <p class="lead-text">Start with one agent. When you want more: a <strong>project</strong> bundles related sessions, and its agents can work together as a team — they send each other messages and ask you under Needs you.</p>
        <figure class="team card">
          <figcaption><strong>Example: prepare a well-reasoned product decision</strong> <span class="pill muted-pill">example roles</span></figcaption>
          <TeamChart :team="SMALL_TEAM" label="Example team: a lead with a research agent and a reviewer" />
        </figure>
        <div class="prompt-box">
          <pre tabindex="0" aria-label="Example prompt for the team lead" data-guide-team-prompt>{{ PROMPTS.team }}</pre>
          <div class="actions">
            <button type="button" data-guide-copy-team @click="copy('team', PROMPTS.team)">{{ copied === 'team' ? 'Copied ✓' : 'Copy the lead prompt' }}</button>
          </div>
          <p v-if="copied === 'team:failed'" class="err" role="alert">Could not copy. Select the text and copy it.</p>
        </div>
        <p class="small">Give it to one session inside a project. Every agent in the team uses your AI account, so costs add up — the prompt asks you before it starts helpers.</p>
        <button type="button" class="link" :aria-expanded="showLarge ? 'true' : 'false'" data-guide-large-team @click="showLarge = !showLarge">{{ showLarge ? 'Hide' : 'Show' }} how far it can go</button>
        <figure v-if="showLarge" class="team card">
          <figcaption><strong>Illustration: a larger team</strong> <span class="pill muted-pill">example, not a promise</span></figcaption>
          <TeamChart :team="LARGE_TEAM" label="Illustration: a lead with four team leads and their workers" />
          <p class="small">Grow a team step by step and check the results and costs along the way.</p>
        </figure>
        <p class="small">Sessions in a project are not shared with other people automatically. Sharing a project with colleagues is part of the <span class="pill ee">Enterprise</span> edition.</p>
        <div v-if="liveDemos.length" class="done-note">
          <span>{{ liveDemos.length === 1 ? 'One demo session is' : `${liveDemos.length} demo sessions are` }} still there.</span>
          <button type="button" :disabled="removing" data-guide-remove-demos @click="removeDemos">{{ removing ? 'Removing…' : 'Remove demo sessions' }}</button>
        </div>
      </template>
    </div>

    <footer v-if="path" class="guide-foot">
      <button type="button" data-guide-back @click="back">← Back</button>
      <button type="button" class="primary" data-guide-next @click="next">{{ isLast ? 'Done' : 'Next →' }}</button>
    </footer>
  </section>
</template>
<style scoped>
.guide { flex: 1; min-width: 0; display: flex; flex-direction: column; min-height: 0; }
.guide-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 18px 28px 0; }
.guide-title { display: flex; align-items: center; gap: 16px; flex-wrap: wrap; min-width: 0; }
.eyebrow { font-size: 12px; font-weight: 700; letter-spacing: .08em; text-transform: uppercase; color: var(--section-label); }
.progress { display: inline-flex; align-items: center; gap: 5px; }
.dot { width: 8px; height: 8px; border-radius: 50%; background: var(--border-3); }
.dot.on { background: var(--accent); }
.count { font-family: var(--mono); font-size: 12px; color: var(--muted-2); margin-left: 6px; }
.skip { min-height: 32px; white-space: nowrap; flex-shrink: 0; }
.guide-body { flex: 1; min-height: 0; overflow-y: auto; padding: 12px 28px 24px; max-width: 980px; width: 100%; box-sizing: border-box; }
h2 { font-size: 26px; margin: 6px 0 12px; outline: none; }
h3 { font-size: 15px; margin: 0 0 8px; display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
p { line-height: 1.5; margin: 0 0 10px; }
.lead-text { font-size: 15px; color: var(--text); max-width: 64ch; }
.hint, .small { color: var(--muted-2); font-size: 13px; }
.paths { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 14px; margin: 8px 0 16px; }
.path { display: flex; flex-direction: column; align-items: flex-start; gap: 8px; padding: 18px; text-align: left; font-weight: 400; color: var(--text); min-height: 150px; }
.path:hover { border-color: var(--accent); background: var(--panel); }
.path strong { font-size: 16px; color: var(--strong); }
.path span { color: var(--muted); font-size: 13px; line-height: 1.45; }
.path-icon { font-family: var(--mono); font-size: 18px; color: var(--accent) !important; }
.tick { color: var(--ok) !important; font-size: 16px !important; }
.cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap: 14px; margin: 0 0 14px; padding: 0; list-style: none; }
.info { padding: 16px 18px; }
.info p { font-size: 13px; color: var(--muted); }
.info p strong { color: var(--text); }
.status { background: var(--badge); color: var(--muted); font-size: 11px; }
.status.ok { color: var(--ok); background: color-mix(in srgb, var(--ok) 12%, transparent); }
.mock-signin { display: flex; flex-direction: column; gap: 4px; padding: 10px 12px; margin: 0 0 10px; border: 1px dashed var(--border-3); border-radius: var(--radius); font-size: 12px; color: var(--muted); }
.mock-signin strong { color: var(--strong); }
.mock-signin { position: relative; }
.mock-label { position: absolute; top: 6px; right: 8px; font-size: 10px; letter-spacing: .08em; text-transform: uppercase; color: var(--section-label); }
/* A picture of the real card's action, not a control: outlined, so nobody tries to press it. */
.mock-action { align-self: flex-start; margin-top: 4px; padding: 2px 10px; border: 1px dashed var(--accent); border-radius: var(--radius); color: var(--accent); font-weight: 700; font-family: var(--mono); }
.link { border: none; background: none; padding: 0; color: var(--accent); font-weight: 600; font-size: inherit; text-align: left; min-height: 24px; }
.link:hover { background: none; color: var(--accent-2); text-decoration: underline; }
.more { margin-top: 4px; color: var(--muted); font-size: 13px; }
.more summary { cursor: pointer; color: var(--text); font-weight: 600; min-height: 24px; display: list-item; }
.more p { margin-top: 8px; }
.done-note { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; padding: 10px 14px; margin: 0 0 12px; border-radius: var(--radius); background: color-mix(in srgb, var(--ok) 10%, transparent); color: var(--text); }
.confirm { padding: 14px 16px; margin: 0 0 12px; max-width: 64ch; }
.actions { display: flex; gap: 10px; flex-wrap: wrap; }
.err { color: var(--danger); }
.bullets { margin: 0 0 12px; padding-left: 22px; line-height: 1.8; font-size: 15px; }
.prompt-box { margin: 0 0 12px; max-width: 760px; }
.prompt-box pre { white-space: pre-wrap; overflow-wrap: anywhere; margin: 0 0 10px; padding: 12px 14px; background: var(--input); border: 1px solid var(--border-2); border-radius: var(--radius); font: 13px/1.55 var(--mono); color: var(--code-text); user-select: all; }
.prompt-box pre:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.team { padding: 14px 16px; margin: 0 0 14px; max-width: 900px; }
.team figcaption { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-bottom: 12px; font-size: 14px; }
.muted-pill { background: var(--badge); color: var(--muted); }
.ee { background: color-mix(in srgb, var(--sched) 16%, transparent); color: var(--sched); }
.guide-foot { display: flex; justify-content: space-between; gap: 12px; padding: 12px 28px; border-top: 1px solid var(--border); background: var(--bg); }

@media (max-width: 900px) {
  .paths { grid-template-columns: 1fr; }
  .path { min-height: 0; }
}
@media (max-width: 760px) {
  .guide-head { padding: 12px 16px 0; }
  .guide-body { padding: 8px 16px 16px; }
  .guide-foot { padding: 8px 16px; }
  h2 { font-size: 22px; }
  /* Touch targets on a phone are 44 px (#654). */
  .guide button, .more summary { min-height: 44px; }
  .guide-foot button { flex: 1; }
}
</style>
