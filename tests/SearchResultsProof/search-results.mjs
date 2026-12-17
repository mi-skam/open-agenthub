// Serves the Ctrl+K search (#622) from two checkouts side by side, so one browser can compare the
// result rows before and after. The full app needs a backend and a sign-in only to fill the
// session list, which here is a fixed list shaped like the owner's report: a long title and a long
// repository URL, plus a shared session and a title without spaces.
//
// The search sits in a copy of the app's top bar rules inside an iframe of a chosen width, because
// a remote session browser cannot be resized, and the iframe is what the media queries see. The
// page measures its own rendering and prints the numbers, so a snapshot of the page is the result.
//
//   node search-results.mjs <tooling frontend> <before frontend> <after frontend> [port]
//   open http://<this-host>:<port>/?v=before&w=1100   (v: before|after, w: iframe width in px)
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const [tooling, before, after, port = '5180'] = process.argv.slice(2)
const nm = (p) => pathToFileURL(join(tooling, 'node_modules', p)).href
const { createServer } = await import(nm('vite/dist/node/index.js'))
const vue = (await import(nm('@vitejs/plugin-vue/dist/index.mjs'))).default

const root = mkdtempSync(join(tmpdir(), 'search-results-'))
writeFileSync(join(root, 'index.html'), `<!doctype html><meta charset="utf-8"><title>Search results #622</title>
<style>body{font:13px system-ui;margin:12px;background:#222;color:#eee} iframe{border:1px solid #888;height:560px;background:#111} pre{white-space:pre-wrap}</style>
<div id="label"></div><iframe id="f"></iframe><pre id="out">measuring…</pre>
<script>
const q = new URLSearchParams(location.search), v = q.get('v') || 'after', w = q.get('w') || '1100'
document.getElementById('label').textContent = v + ' · ' + w + ' px'
const f = document.getElementById('f'); f.style.width = w + 'px'; f.src = '/frame.html?v=' + v
addEventListener('message', e => { document.getElementById('out').textContent = e.data })
</script>`)
writeFileSync(join(root, 'frame.html'), `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<style>
/* The top bar rules of App.vue, which are scoped there and so cannot be imported. */
.main { display: flex; flex-direction: column; min-width: 0; }
.mobile-sessions { display: none; }
.topbar { position: relative; height: 56px; flex-shrink: 0; border-bottom: 1px solid var(--border); display: flex; align-items: center; gap: 12px; padding: 0 24px; }
.spacer { flex: 1; }
.icon-btn { width: 34px; height: 34px; border-radius: 10px; border: none; background: none; display: flex; align-items: center; justify-content: center; color: var(--muted); font-size: 16px; padding: 0; }
.avatar { width: 34px; height: 34px; border-radius: 50%; background: #3d3a33; display: flex; align-items: center; justify-content: center; font-size: 12px; font-weight: 700; color: #d6d1c8; border: 2px solid var(--border); flex-shrink: 0; }
@media (max-width: 760px) { .mobile-sessions { display: block; } }
</style>
<div id="app"></div><script type="module" src="/main.js"></script>`)
writeFileSync(join(root, 'main.js'), `import { createApp, h, ref, nextTick } from 'vue'
import '/@fs${tooling}/src/style.css'
import Before from '/@fs${before}/src/components/SessionSearch.vue'
import After from '/@fs${after}/src/components/SessionSearch.vue'
const Search = new URLSearchParams(location.search).get('v') === 'before' ? Before : After
const sessions = [
  { id: 's1', title: 'Sales follow-up: draft the partner outreach plan and review the pricing tiers', phase: 'Running',
    agent: 'claude', authMode: 'subscription', createdAt: '2026-12-15T08:12:00Z',
    repoUrl: 'https://git.example.com/open-agenthub/ceo-assistant-sales-and-partnerships-workspace.git' },
  { id: 's2', title: 'Sales deck', phase: 'Paused', agent: 'codex', authMode: 'apiKey', sharedBy: 'alice', createdAt: '2026-11-02T14:40:00Z',
    repositoryUrls: ['https://git.example.com/team/sales-enablement-material-and-customer-references.git'] },
  { id: 's3', title: 'sales-pipeline-export-and-crm-synchronisation-for-the-regional-teams', phase: 'Running',
    agent: 'opencode', createdAt: '2026-12-17T07:05:00Z', repoUrl: 'https://git.example.com/a/b.git' }
]
const query = ref('sale'), box = ref(null)
createApp({ setup: () => () => h('div', { class: 'main' }, [h('header', { class: 'topbar' }, [
  h('button', { class: 'mobile-sessions' }, 'Sessions'),
  h(Search, { ref: box, sessions, modelValue: query.value, 'onUpdate:modelValue': v => { query.value = v } }),
  h('span', { class: 'spacer' }), h('button', { class: 'icon-btn' }, '⚙'), h('span', { class: 'avatar' }, 'MB')])]) }).mount('#app')
await nextTick(); box.value.focus(); await nextTick(); await new Promise(r => setTimeout(r, 300))
const list = document.querySelector('.results'), lines = []
const px = v => Math.round(v)
lines.push('dropdown: width ' + list.clientWidth + ', content width ' + list.scrollWidth + ' → horizontal scroll: ' + (list.scrollWidth > list.clientWidth ? 'YES' : 'no'))
for (const li of list.querySelectorAll('li')) {
  const t = li.querySelector('.r-title'), m = li.querySelector('.r-meta'), s = sessions.find(x => x.id === li.dataset.searchResult)
  const tr = t.getBoundingClientRect(), mr = m.getBoundingClientRect(), lh = parseFloat(getComputedStyle(t).lineHeight) || 17.5
  const shown = t.scrollWidth <= t.clientWidth + 1 && t.scrollHeight <= t.clientHeight + 1 && tr.right <= list.getBoundingClientRect().right
  lines.push(s.id + ': title width ' + px(tr.width) + 'px, ' + Math.round(tr.height / lh) + ' line(s), fully shown: ' + (shown ? 'yes' : 'NO (clipped)')
    + ', first line: ' + (tr.top < mr.top ? 'yes' : 'NO (beside the details)') + ', title size ' + getComputedStyle(t).fontSize + ' / details ' + getComputedStyle(m).fontSize
    + ', details clipped: ' + (m.scrollWidth > m.clientWidth + 1 ? 'YES' : 'no'))
}
lines.push('page horizontal scroll: ' + (document.documentElement.scrollWidth > innerWidth ? 'YES' : 'no'))
parent.postMessage(lines.join('\\n'), '*')`)

const server = await createServer({
  root, configFile: false, logLevel: 'error', plugins: [vue()],
  resolve: { alias: { vue: join(tooling, 'node_modules/vue') } },
  server: { host: '0.0.0.0', port: Number(port), strictPort: true, allowedHosts: true, fs: { allow: [root, tooling, before, after] } }
})
await server.listen()
console.log('serving the search comparison on port ' + port)
