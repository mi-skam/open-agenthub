import { createApp, h, nextTick } from 'vue'
import '@xterm/xterm/css/xterm.css'
import { Terminal } from '@xterm/xterm'
import { state } from './fake-api.js'
import { markdownPayloads, mermaidPayloads, terminalPayload } from './payloads.js'
import WorkspaceStream from '../../frontend/src/components/workspace/WorkspaceStream.vue'
import ConversationTimeline from '../../frontend/src/components/workspace/ConversationTimeline.vue'
import FilePreview from '../../frontend/src/components/FilePreview.vue'
import TerminalPane from '../../frontend/src/components/TerminalPane.vue'

// The bare library, as a control for the link check in TerminalPane.
window.__Terminal = Terminal
window.__hits = []
window.__hit = id => { window.__hits.push(id); document.title = 'EXECUTED ' + id }
// A javascript: URI that runs in a popup of this origin can reach us on a same-origin channel;
// receiving anything here proves the script ran with this app's origin.
window.__channelHits = []
new BroadcastChannel('render-safety-osc8').onmessage = e => window.__channelHits.push(String(e.data))

const text = markdownPayloads + '\n\n' + mermaidPayloads
const line = v => JSON.stringify(v) + '\n'
state.transcript =
  line({ type: 'user', agenthub_echo: true, message: { content: [{ type: 'text', text }] } }) +
  line({ type: 'assistant', message: { id: 'm1', content: [{ type: 'text', text }, { type: 'thinking', thinking: text }] } }) +
  line({ type: 'agenthub', subtype: 'exit', code: 0, signal: null })

const svg = `<svg xmlns="http://www.w3.org/2000/svg" onload="parent.__hit&&parent.__hit('svg-onload')"><script>parent.__hit&&parent.__hit('svg-script')</script><rect width="40" height="40" fill="red"/></svg>`
const html = `<script>parent.__hit&&parent.__hit('html-upload')</script>`
state.files.set('md', new Blob([text], { type: 'text/markdown' }))
state.files.set('svg', new Blob([svg], { type: 'image/svg+xml' }))
state.files.set('html', new Blob([html], { type: 'text/html' }))
state.files.set('pdf', new Blob([html], { type: 'text/html' }))
const file = (id, name, mimeType) => ({ id, name, mimeType, size: 10, state: 'Ready', previewState: 'None' })

class FakeSocket {
  static OPEN = 1
  constructor(url) {
    this.url = url; this.readyState = 1; this.binaryType = 'blob'
    setTimeout(() => { this.onopen?.(); this.onmessage?.({ data: terminalPayload('render-safety-osc8') }) }, 50)
  }
  send() {}
  close() {}
}
window.WebSocket = FakeSocket

const mountInto = (id, component, props) => createApp({ render: () => h(component, props) }).mount('#' + id)
mountInto('stream', WorkspaceStream, { session: { id: 's1', phase: 'Succeeded' } })
mountInto('timeline', ConversationTimeline, {
  sessionId: 's1',
  items: ['assistant', 'user', 'fleet'].map((role, index) => ({ index, role, label: role, text }))
})
mountInto('files-md', FilePreview, { sessionId: 's1', file: file('md', 'payload.md', 'text/markdown'), capabilities: {} })
mountInto('files-svg', FilePreview, { sessionId: 's1', file: file('svg', 'payload.svg', 'image/svg+xml'), capabilities: {} })
mountInto('files-html', FilePreview, { sessionId: 's1', file: file('html', 'payload.html', 'text/html'), capabilities: {} })
mountInto('files-pdf', FilePreview, { sessionId: 's1', file: file('pdf', 'payload.pdf', 'application/pdf'), capabilities: {} })
mountInto('terminal', TerminalPane, { session: { id: 's1', phase: 'Running', mode: 'Interactive' } })
await nextTick()
document.getElementById('status').textContent = 'mounted'
