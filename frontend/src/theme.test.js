import { describe, expect, it } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { contrast } from './lib/contrast.js'

const SRC = fileURLToPath(new URL('.', import.meta.url))
const themeCss = readFileSync(join(SRC, 'theme.css'), 'utf8')

function tokens(selector) {
  const start = themeCss.indexOf(`${selector} {`)
  const body = themeCss.slice(start, themeCss.indexOf('\n}', start))
  return Object.fromEntries([...body.matchAll(/^\s*(--[\w-]+):\s*([^;]+);/gm)].map(m => [m[1], m[2].trim()]))
}
const dark = tokens(':root')
const light = tokens(':root[data-theme="light"]')
const LAYOUT = ['--radius', '--radius-lg', '--mono', '--ui', '--display']

describe('theme tokens (#609)', () => {
  it('defines every colour token in both themes', () => {
    const colours = Object.keys(dark).filter(name => !LAYOUT.includes(name)).sort()
    expect(Object.keys(light).sort()).toEqual(colours)
  })

  // Text on the surfaces it is actually used on. Adding a token pair here is cheaper than finding
  // the unreadable label in a screenshot.
  const TEXT_ON = {
    '--text': ['--bg', '--panel', '--panel-2', '--sidebar', '--input', '--hover'],
    '--btn-text': ['--bg', '--panel', '--panel-2'],
    '--code-text': ['--input'],
    '--muted': ['--bg', '--panel', '--panel-2', '--sidebar'],
    '--muted-2': ['--bg', '--panel', '--sidebar'],
    '--muted-3': ['--bg', '--panel', '--panel-2', '--sidebar'],
    '--faint': ['--bg', '--panel', '--panel-2', '--sidebar'],
    '--section-label': ['--sidebar', '--bg'],
    '--accent': ['--bg', '--panel', '--sidebar', '--info-surface'],
    '--accent-2': ['--info-surface', '--info-surface-2'],
    '--on-accent': ['--accent', '--accent-2'],
    '--on-danger': ['--danger'],
    '--ok': ['--bg', '--panel'],
    '--running': ['--bg', '--panel'],
    '--warn': ['--bg', '--panel', '--warn-surface', '--warn-fill', '--badge'],
    '--warn-text': ['--warn-surface', '--bg', '--panel'],
    '--danger': ['--bg', '--panel', '--danger-surface'],
    '--danger-strong': ['--warn-surface', '--panel'],
    '--sched': ['--bg', '--panel'],
    '--paused': ['--bg', '--panel'],
    '--pane-text': ['--pane-bg', '--pane-rail', '--pane-bar', '--pane-code'],
    '--pane-text-2': ['--pane-bar', '--pane-rail', '--pane-hover', '--danger-surface'],
    '--pane-muted': ['--pane-bg', '--pane-rail', '--pane-bar'],
    '--pane-dim': ['--pane-bg', '--pane-rail', '--pane-bar', '--pane-bar-2'],
    '--pane-strong': ['--pane-active', '--pane-selected', '--pane-bg'],
    '--diff-add-fg': ['--diff-add-bg'],
    '--diff-del-fg': ['--diff-del-bg'],
    '--diff-hunk': ['--pane-bar-2', '--bg'],
    '--diff-meta': ['--pane-bar-2', '--bg'],
    '--term-fg': ['--term-bg'],
    '--term-dim': ['--term-bg']
  }
  for (const [name, palette] of [['dark', dark], ['light', light]]) {
    it(`keeps text at 4.5:1 in the ${name} theme`, () => {
      const failures = []
      for (const [fg, surfaces] of Object.entries(TEXT_ON)) {
        for (const bg of surfaces) {
          const ratio = contrast(palette[fg], palette[bg])
          if (ratio < 4.5) failures.push(`${fg} on ${bg}: ${ratio.toFixed(2)}`)
        }
      }
      expect(failures).toEqual([])
    })

    it(`keeps input borders and the focus colour at 3:1 in the ${name} theme`, () => {
      expect(contrast(palette['--input-border'], palette['--input'])).toBeGreaterThanOrEqual(3)
      expect(contrast(palette['--accent'], palette['--bg'])).toBeGreaterThanOrEqual(3)
      expect(contrast(palette['--warn'], palette['--panel'])).toBeGreaterThanOrEqual(3)
    })
  }
})

// A colour written straight into a component is a colour the light theme cannot change. Every one
// of them turned into a dark patch on the light page before this check existed.
describe('no colour literals outside theme.css', () => {
  const COLOUR = /#[0-9a-fA-F]{3,8}\b|\b(?:rgba?|hsla?)\(|(?<![-\w])(?:white|black)(?![-\w])/g
  const files = readdirSync(SRC, { recursive: true })
    .filter(f => /\.(vue|css|js)$/.test(f) && !f.endsWith('.test.js'))
    .filter(f => !['theme.css', join('lib', 'theme.js'), join('lib', 'contrast.js')].includes(f))

  function styleOf(file, text) {
    const css = file.endsWith('.css') ? text : [...text.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map(m => m[1]).join('\n')
    return css.replace(/\/\*[\s\S]*?\*\//g, '')
  }

  it.each(files)('%s', file => {
    const text = readFileSync(join(SRC, file), 'utf8')
    const found = [...styleOf(file, text).matchAll(COLOUR)].map(m => m[0])
    // Colour strings in script code, e.g. a status style object: quoted hex or rgb().
    const script = file.endsWith('.css') ? '' : text.replace(/<style[^>]*>[\s\S]*?<\/style>/g, '')
    found.push(...[...script.matchAll(/['"`]#[0-9a-fA-F]{3,8}['"`]|\brgba?\(/g)].map(m => m[0]))
    expect(found).toEqual([])
  })
})
