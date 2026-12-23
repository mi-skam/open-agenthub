// Detector check: the same payloads, rendered the unsafe way. If __hit stays empty here, the
// proof could not tell a safe renderer from a broken detector.
import mermaid from 'mermaid'
import { markdownPayloads, mermaidPayloads } from './payloads.js'

window.__hits = []
window.__hit = id => window.__hits.push(id)
document.getElementById('raw').innerHTML = markdownPayloads
mermaid.initialize({ startOnLoad: false, securityLevel: 'loose' })
const sources = mermaidPayloads.split(/```mermaid\n|\n```/).filter(s => s.trim())
let n = 0
for (const source of sources) {
  try {
    const { svg, bindFunctions } = await mermaid.render(`control-${++n}`, source)
    const holder = document.createElement('div')
    holder.innerHTML = svg
    document.getElementById('loose').appendChild(holder)
    bindFunctions?.(holder)
  } catch { /* a payload this version does not parse */ }
}
document.getElementById('status').textContent = 'mounted'
