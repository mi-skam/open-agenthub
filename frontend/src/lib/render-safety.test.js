// @vitest-environment happy-dom
// #748: every renderer of agent, user or file content, fed the standard sanitiser inputs.
import { describe, expect, it } from 'vitest'
import { renderMarkdown } from './markdown.js'
import { previewKind } from './files.js'
import { ALL_MARKDOWN_PAYLOADS, MARKDOWN_PAYLOADS, assertInert } from './render-safety.fixtures.js'

function render(source) {
  const root = document.createElement('div')
  root.innerHTML = renderMarkdown(source)
  return root
}

describe('renderMarkdown with hostile input', () => {
  it.each(Object.entries(MARKDOWN_PAYLOADS))('%s renders as inert text', (_, payload) => {
    assertInert(render(payload))
  })

  it('stays inert when every payload shares one message', () => {
    assertInert(render(ALL_MARKDOWN_PAYLOADS))
  })

  // The check has to be able to fail: the same inputs inserted as raw HTML must trip it.
  it.each(['script', 'imgOnerror', 'svgOnload', 'iframeSrcdoc', 'table', 'rawAnchor', 'formAction', 'style'])(
    'assertInert rejects %s inserted as raw HTML', name => {
      const root = document.createElement('div')
      root.innerHTML = MARKDOWN_PAYLOADS[name]
      expect(() => assertInert(root)).toThrow(/survived/)
    })

  it('shows the payload as text instead of dropping it', () => {
    expect(render(MARKDOWN_PAYLOADS.imgOnerror).textContent).toContain('<img src=x onerror=')
  })

  it('links only http(s) urls, opened without a reference back to the app', () => {
    const root = render([MARKDOWN_PAYLOADS.javascriptLink, MARKDOWN_PAYLOADS.dataLink,
      '[docs](https://example.com/docs)'].join('\n\n'))
    const links = [...root.querySelectorAll('a')]
    expect(links.map(a => a.getAttribute('href'))).toEqual(['https://example.com/docs'])
    expect(links[0].getAttribute('rel')).toBe('noopener noreferrer')
    expect(links[0].getAttribute('target')).toBe('_blank')
  })

  it('keeps a quote in a link url from closing the attribute', () => {
    const [link] = render(MARKDOWN_PAYLOADS.attributeBreakout).querySelectorAll('a')
    expect(link.getAttributeNames().sort()).toEqual(['href', 'rel', 'target'])
  })

  it('keeps emphasis that reaches into a generated link from adding attributes', () => {
    for (const link of render(MARKDOWN_PAYLOADS.emphasisShift).querySelectorAll('a')) {
      expect(link.getAttributeNames().sort()).toEqual(['href', 'rel', 'target'])
      expect(link.getAttribute('href')).toMatch(/^https:\/\/example\.com\//)
    }
  })

  // Mermaid reads the placeholder's textContent, so the source reaches it unescaped. What keeps a
  // diagram from running is mermaid's securityLevel (see mermaid.test.js) and its own sanitising.
  it('hands a mermaid fence over as escaped text in a placeholder', () => {
    const root = render(MARKDOWN_PAYLOADS.mermaidFence)
    const block = root.querySelector('pre.md-mermaid')
    expect(block.children).toHaveLength(1)
    expect(block.firstElementChild.tagName).toBe('CODE')
    expect(block.firstElementChild.children).toHaveLength(0)
    expect(block.textContent).toContain('<img src=x onerror=')
  })
})

describe('Files preview kinds for active content', () => {
  const ready = mimeType => ({ id: 'f', name: 'f', mimeType, state: 'Ready' })

  it('never previews HTML inline', () => {
    expect(previewKind(ready('text/html'))).toBe('download')
    expect(previewKind(ready('application/xhtml+xml'))).toBe('download')
    expect(previewKind(ready('text/javascript'))).toBe('download')
  })

  it('previews SVG only as an image', () => {
    expect(previewKind(ready('image/svg+xml'))).toBe('image')
  })
})
