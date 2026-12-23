// @vitest-environment happy-dom
// #748: a program in the terminal can print OSC 8 hyperlinks with any uri. The pane sets no
// linkHandler, so xterm's own provider decides; its shipped build only turns http(s) uris into
// links unless allowNonHttpProtocols is set. A javascript: uri opened through xterm's default
// handler would run in a popup that shares the app's origin, so this pins that behaviour for the
// version we ship — the package's src/ tree lacks the check and is not what runs.
import { describe, expect, it } from 'vitest'
import { Terminal } from '@xterm/xterm'

const osc8 = (uri, text) => `\x1b]8;;${uri}\x1b\\${text}\x1b]8;;\x1b\\`

function linksOnLine(term, y) {
  // The OSC 8 provider is the one xterm registers itself.
  const providers = term._core._linkProviderService.linkProviders
  return Promise.all(providers.map(provider => new Promise(resolve => provider.provideLinks(y, resolve))))
    .then(results => results.flat().filter(Boolean).map(link => link.text))
}

async function written(term, data) {
  await new Promise(resolve => term.write(data, resolve))
}

describe('terminal OSC 8 links', () => {
  it('links http(s) uris and ignores javascript:, data: and vbscript:', async () => {
    const term = new Terminal({ cols: 80, rows: 10, allowProposedApi: false })
    term.open(document.createElement('div'))
    await written(term, [
      osc8('https://example.com/docs', 'https'),
      osc8('javascript:window.__hit()', 'javascript'),
      osc8('JavaScript:window.__hit()', 'javascript-case'),
      osc8('data:text/html,<script>window.__hit()</script>', 'data'),
      osc8('vbscript:msgbox', 'vbscript')
    ].join('\r\n'))
    expect(await linksOnLine(term, 1)).toEqual(['https://example.com/docs'])
    for (const y of [2, 3, 4, 5]) expect(await linksOnLine(term, y)).toEqual([])
    term.dispose()
  })
})
