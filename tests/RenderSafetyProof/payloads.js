// Standard sanitiser test inputs. Each one calls window.__hit(id) if anything of it executes, so
// a single flag tells whether a render path let script through.
const run = id => `window.__hit&&window.__hit('${id}')`

export const markdownPayloads = [
  `<script>${run('md-script')}</script>`,
  `<img src=x onerror="${run('md-img-onerror')}">`,
  `<svg onload="${run('md-svg-onload')}"><script>${run('md-svg-script')}</script></svg>`,
  `<iframe srcdoc="<script>parent.${run('md-srcdoc')}</script>"></iframe>`,
  `[click](javascript:${run('md-js-link')})`,
  `[click](JaVaScRiPt:${run('md-js-link-case')})`,
  `[click](data:text/html,<script>${run('md-data-link')}</script>)`,
  `[x](https://example.com/" onmouseover="${run('md-attr-break')}" x=")`,
  `**[a](https://example.com/**) " onclick="${run('md-strong-shift')}" **`,
  '`<img src=x onerror=' + run('md-code-span') + '>`',
  '| a | b |\n|---|---|\n| <img src=x onerror="' + run('md-table') + '"> | ok |',
  `> <img src=x onerror="${run('md-quote')}">`,
  `- [x] <img src=x onerror="${run('md-task')}">`,
  `# <img src=x onerror="${run('md-heading')}">`,
  '```\n<script>' + run('md-fence') + '</script>\n```',
  `<a href="javascript:${run('md-raw-anchor')}">raw anchor</a>`,
  `<style>@import url(https://example.com/x.css)</style><form action="javascript:${run('md-form')}"><button>go</button></form>`
].join('\n\n')

export const mermaidPayloads = [
  `graph TD\n  A["<img src=x onerror=${run('mmd-label-img')}>"] --> B`,
  `graph TD\n  A --> B\n  click A callback "tip"\n  click B "javascript:${run('mmd-click-href')}"`,
  `graph TD\n  A --> B\n  click A href "javascript:${run('mmd-click-href2')}"`,
  `%%{init: {"securityLevel": "loose"}}%%\ngraph TD\n  A["<img src=x onerror=${run('mmd-directive-loose')}>"] --> B\n  click A call alert()`,
  `graph TD\n  A["\`**md** <img src=x onerror=${run('mmd-markdown-label')}>\`"] --> B`,
  `sequenceDiagram\n  Alice->>Bob: <img src=x onerror=${run('mmd-seq')}>\n  Note right of Bob: <script>${run('mmd-seq-note')}</script>`,
  `classDiagram\n  class A\n  link A "javascript:${run('mmd-class-link')}"\n  callback A "evil"`,
  `graph TD\n  A["<a href='javascript:${run('mmd-anchor')}'>x</a>"] --> B`,
  `graph TD\n  A["<foreignObject><iframe srcdoc='<script>parent.${run('mmd-fo')}</script>'></iframe></foreignObject>"]`
].map(src => '```mermaid\n' + src + '\n```').join('\n\n')

// OSC 8 hyperlinks a program in the terminal can print. Clicking one with the default xterm
// handler opens a popup and assigns the URI to it.
export const ESC = '\x1b'
export const osc8 = (uri, text) => `${ESC}]8;;${uri}${ESC}\\${text}${ESC}]8;;${ESC}\\`
export const terminalPayload = (channel) =>
  'safe line\r\n' +
  osc8(`javascript:new BroadcastChannel('${channel}').postMessage(document.domain+'|'+typeof localStorage)`, 'OSC8-JS-LINK') + '\r\n' +
  osc8('https://example.com/docs', 'OSC8-HTTPS-LINK') + '\r\n'
