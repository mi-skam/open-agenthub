import { api } from '../api.js'

// The getting-started guide (#692, docs/onboarding-guide.md). Every visible text lives in this
// file so a wording change is one edit here, not a hunt through the component.

export const GUIDE_VERSION = 1
const LOCAL_KEY = 'agenthub.onboarding'

export const PATHS = [
  {
    key: 'build', icon: '</>', title: 'Build or improve something',
    text: 'An agent works on your code or app and shows you every change before it is kept.'
  },
  {
    key: 'browser', icon: '◎', title: 'Get a recurring browser task done',
    text: 'An agent uses a real browser for research or data collection. You watch it live.'
  },
  {
    key: 'assistant', icon: '☼', title: 'Set up a personal work assistant',
    text: 'Research, drafts and follow-ups. It keeps working when your laptop is closed.'
  }
]

// Steps per path. `signin` is shared; `team` is the optional last screen of every path.
export const STEPS = {
  build: ['goal', 'signin', 'git', 'session', 'outcome', 'team'],
  browser: ['goal', 'signin', 'browser-demo', 'browser-can', 'outcome', 'team'],
  assistant: ['goal', 'signin', 'assistant-demo', 'reach', 'schedule', 'outcome', 'team']
}

export const PROMPTS = {
  build: 'Look at this repository and suggest the three smallest improvements with the biggest benefit. Explain each in two sentences. Ask me before you change anything.',
  browser: 'Collect five suitable offers for [what you need] from public pages. Make a comparison table with price, key facts and the source link for each. Do not sign in anywhere and do not buy anything.',
  assistant: 'Compare [3 concrete options] for [my goal]. First ask me about missing must-have criteria. Deliver a table with cost, fit and sources and a reasoned recommendation. Get my decision before you contact anyone, buy or publish anything.',
  team: [
    'You are the lead of a small team for one job: prepare a well-reasoned decision on [question]. Work in this project.',
    '1. First ask me with decision_request for the must-have criteria and a limit: how many helper sessions you may start (at most 2) and when they must stop. Do not start any before I confirm.',
    '2. After I confirm, start two helper sessions in this project with session_create, each with a clear description of its role and auto-delete after one day:',
    '   - "Research": find 3 to 5 options with sources and report to you with agent_send.',
    '   - "Reviewer": check the research for weak points and counter-arguments and report to you.',
    '3. Collect their reports from your inbox, write a one-page decision (options, a table with cost, fit and sources, your recommendation, open risks) and send it to me.',
    '4. Do not contact anyone outside this team, buy, sign in anywhere or publish anything. Ask me first.',
    '5. When you are done, delete the helper sessions with session_delete and tell me.'
  ].join('\n')
}

// The small team is the first example; the larger one is an illustration only, which is why it
// gets no prompt of its own: a team of ten costs real money and should be grown step by step.
export const SMALL_TEAM = {
  name: 'Lead', note: 'Writes a one-page decision',
  children: [
    { name: 'Research', note: 'Finds sources and options' },
    { name: 'Reviewer', note: 'Checks the counter-arguments' }
  ]
}
export const LARGE_TEAM = {
  name: 'Lead', note: 'Sets goals, reports to you',
  children: [
    { name: 'Development lead', note: 'Plans the work', children: [{ name: 'Coder' }, { name: 'Tester' }] },
    { name: 'Marketing lead', note: 'Plans campaigns', children: [{ name: 'Writer' }] },
    { name: 'Sales lead', note: 'Prepares offers', children: [{ name: 'Researcher' }] },
    { name: 'Support lead', note: 'Answers questions', children: [{ name: 'Helper' }] }
  ]
}

// The demos run as ordinary sessions on the user's own account. They delete themselves two hours
// after their last activity, so a demo that is walked away from does not linger in the list.
export const DEMO_AUTO_DELETE_SECONDS = 2 * 60 * 60
export const DEMOS = {
  browser: {
    step: 'browser-demo',
    title: 'Demo · Browser',
    prompt: 'Open https://example.com in your browser. Describe the page in two sentences, then wait for me.'
  },
  assistant: {
    step: 'assistant-demo',
    title: 'Demo · Assistant',
    prompt: 'Introduce yourself in three sentences as my work assistant. Then use decision_request to ask me which of these I want first: a short research summary, a draft e-mail, or a weekly to-do list. Do the one I choose in a few lines, then stop.'
  }
}

export function emptyState() {
  return { version: GUIDE_VERSION, path: null, done: [], demoSessionIds: [], dismissedAt: null, completedAt: null }
}

function normalize(state) {
  const base = emptyState()
  if (!state || typeof state !== 'object') return base
  return {
    ...base,
    path: PATHS.some(p => p.key === state.path) ? state.path : null,
    done: Array.isArray(state.done) ? state.done.filter(s => typeof s === 'string').slice(0, 32) : [],
    demoSessionIds: Array.isArray(state.demoSessionIds) ? state.demoSessionIds.filter(s => typeof s === 'string').slice(0, 8) : [],
    dismissedAt: state.dismissedAt || null,
    completedAt: state.completedAt || null
  }
}

function readLocal() {
  try { return JSON.parse(localStorage.getItem(LOCAL_KEY) || 'null') } catch { return null }
}
function writeLocal(state) {
  try { localStorage.setItem(LOCAL_KEY, JSON.stringify(state)) } catch { /* the guide works without it */ }
}

// Returns { state, stored }. `stored` is false for a user who never touched the guide, which is
// the only case in which it opens by itself. A backend without the endpoint (a rolling upgrade)
// answers 404; the browser's copy then stands in so the guide neither breaks nor nags.
export async function loadGuideState() {
  try {
    const remote = await api.getOnboarding()
    return remote ? { state: normalize(remote), stored: true } : { state: emptyState(), stored: false }
  } catch (e) {
    const local = readLocal()
    if (e?.status === 404 || e?.status === 405) return { state: normalize(local), stored: !!local }
    // Any other failure: do not open the guide on a guess, an outage is not a first visit.
    return { state: normalize(local), stored: true }
  }
}

export async function saveGuideState(state) {
  const clean = normalize(state)
  writeLocal(clean)
  try { await api.saveOnboarding(clean) } catch { /* kept in this browser; the guide stays usable */ }
  return clean
}

export function markDone(state, step) {
  return state.done.includes(step) ? state : { ...state, done: [...state.done, step] }
}

// Opens by itself only for someone who has never seen it and owns no session yet: a person who
// has been using AgentHub before this release must not be greeted by a tutorial.
export function shouldAutoOpen({ stored, sessions }) {
  if (stored) return false
  return !(sessions || []).some(s => !s.accessRole || s.accessRole === 'Owner')
}

// Which of the two main agents the user can start right away, and how. Subscription wins when a
// login is stored; with only a key, the demo uses the key; with nothing, Subscription lets the
// session show its own sign-in card, which is the sign-in step in its real place.
export function signInStatus(status = {}) {
  return {
    Claude: { subscription: !!status.claudeSubscription, apiKey: !!status.anthropicApiKey },
    Codex: { subscription: !!status.codexSubscription, apiKey: !!status.openAiApiKey }
  }
}

export function demoAgent(status = {}, allowed = ['Claude', 'Codex']) {
  const s = signInStatus(status)
  const ready = agent => s[agent].subscription || s[agent].apiKey
  const agent = ['Claude', 'Codex'].find(a => allowed.includes(a) && ready(a)) || ['Claude', 'Codex'].find(a => allowed.includes(a)) || 'Claude'
  const authMode = !s[agent]?.subscription && s[agent]?.apiKey ? 'ApiKey' : 'Subscription'
  return { agent, authMode }
}

export function demoPayload(kind, status, allowed) {
  const demo = DEMOS[kind]
  return {
    title: demo.title,
    mode: 'Interactive',
    // The backend knows 'terminal' and 'chat' only; the Workspace view is chosen on the client
    // (initialUi), exactly as New session does it.
    uiMode: 'terminal',
    prompt: demo.prompt,
    ...demoAgent(status, allowed),
    autoDeleteAfterSeconds: DEMO_AUTO_DELETE_SECONDS,
    autoDeleteFrom: 'lastActivity'
  }
}
