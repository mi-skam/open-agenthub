// Standard sanitiser test inputs for every place that renders agent, user or file content
// (#748). Kept in one list so a new renderer is tested against the same inputs as the old ones.
// Each payload would call window.__hit if any of it ran; assertInert checks the rendered DOM for
// everything that could make it run.

const run = id => `window.__hit('${id}')`

export const MARKDOWN_PAYLOADS = {
  script: `<script>${run('script')}</script>`,
  imgOnerror: `<img src=x onerror="${run('img')}">`,
  svgOnload: `<svg onload="${run('svg')}"><script>${run('svg-script')}</script></svg>`,
  iframeSrcdoc: `<iframe srcdoc="<script>parent.${run('srcdoc')}</script>"></iframe>`,
  javascriptLink: `[click](javascript:${run('js-link')})`,
  javascriptLinkMixedCase: `[click](JaVaScRiPt:${run('js-link-case')})`,
  javascriptLinkEntity: `[click](&#106;avascript:${run('js-link-entity')})`,
  dataLink: `[click](data:text/html,<script>${run('data-link')}</script>)`,
  // No spaces or ")" so the link pattern accepts it as a url.
  attributeBreakout: '[x](https://example.com/"onmouseover="window.__hit`attr`"x=")',
  // ** spanning into a generated href: the strong tags land inside the attribute, which must stay
  // quoted, so no attribute the author controls can appear.
  emphasisShift: `**[a](https://example.com/**) " onclick="${run('strong-shift')}" **`,
  codeSpan: '`<img src=x onerror=' + run('code-span') + '>`',
  table: `| a | b |\n|---|---|\n| <img src=x onerror="${run('table')}"> | ok |`,
  quote: `> <img src=x onerror="${run('quote')}">`,
  task: `- [x] <img src=x onerror="${run('task')}">`,
  heading: `# <img src=x onerror="${run('heading')}">`,
  fence: '```\n<script>' + run('fence') + '</script>\n```',
  mermaidFence: '```mermaid\ngraph TD\n  A["<img src=x onerror=' + run('mermaid') + '>"] --> B\n  click A "javascript:' + run('mermaid-click') + '"\n```',
  rawAnchor: `<a href="javascript:${run('raw-anchor')}">raw anchor</a>`,
  formAction: `<form action="javascript:${run('form')}"><button>go</button></form>`,
  style: '<style>@import url(https://example.com/x.css)</style>',
  nulSentinel: `a\u0000 0\u0000 <img src=x onerror="${run('nul')}"> \`x\``
}

export const ALL_MARKDOWN_PAYLOADS = Object.values(MARKDOWN_PAYLOADS).join('\n\n')

const EXECUTABLE_TAGS = new Set(['script', 'iframe', 'frame', 'object', 'embed', 'form', 'style', 'link', 'meta', 'base', 'svg', 'math', 'img', 'video', 'audio', 'foreignobject'])
const URL_ATTRIBUTES = ['href', 'src', 'xlink:href', 'action', 'formaction', 'data', 'srcdoc', 'srcset', 'poster']

/**
 * Throws unless nothing in `root` can run script: no executable element, no event handler
 * attribute, and no link other than http(s). `allow` names tags a caller legitimately renders
 * (an image preview), which must then still carry no handler.
 */
export function assertInert(root, { allow = [] } = {}) {
  const problems = []
  for (const el of root.querySelectorAll('*')) {
    const tag = el.tagName.toLowerCase()
    if (EXECUTABLE_TAGS.has(tag) && !allow.includes(tag)) problems.push(`<${tag}>`)
    for (const attribute of el.attributes) {
      if (/^on/i.test(attribute.name)) problems.push(`${tag}[${attribute.name}]`)
    }
    for (const name of URL_ATTRIBUTES) {
      const value = el.getAttribute(name)
      if (value == null) continue
      if (name === 'srcdoc') { problems.push(`${tag}[srcdoc]`); continue }
      if (!/^(https?:\/\/|blob:|data:image\/(png|jpeg|gif|webp|svg\+xml);)/i.test(value.trim())) problems.push(`${tag}[${name}=${value.slice(0, 40)}]`)
    }
  }
  if (problems.length) throw new Error('Executable content survived rendering: ' + problems.join(', '))
}
