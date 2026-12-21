<script setup>
import { computed, nextTick, onBeforeUnmount, ref } from 'vue'
import { GLOSSARY } from '../lib/onboarding.js'

// A product word with its one-sentence meaning (#700). A toggletip rather than a title tooltip:
// a title shows neither on touch nor reliably on keyboard focus, and the people the guide is for
// meet these words for the first time on a phone as often as on a desktop.
const props = defineProps({ term: { type: String, required: true } })
const entry = computed(() => GLOSSARY[props.term])
const id = `glossary-${props.term}-${Math.random().toString(36).slice(2, 8)}`
const open = ref(false)
const pinned = ref(false)
const root = ref(null)
const pop = ref(null)
const shift = ref(0)

async function show() {
  if (open.value) return
  open.value = true
  shift.value = 0
  document.addEventListener('keydown', onEscape, true)
  document.addEventListener('pointerdown', onOutside, true)
  await nextTick()
  // Kept inside the window: next to the right edge of a phone screen the card would otherwise
  // stick out and give the whole guide a horizontal scrollbar.
  const rect = pop.value?.getBoundingClientRect()
  if (rect) shift.value = Math.min(0, window.innerWidth - 16 - rect.right) || Math.max(0, 16 - rect.left)
}
function hide() {
  open.value = false
  pinned.value = false
  document.removeEventListener('keydown', onEscape, true)
  document.removeEventListener('pointerdown', onOutside, true)
}
function toggle() { if (pinned.value) hide(); else { pinned.value = true; void show() } }
// Hover only for a mouse: on touch the tap that follows would close what the hover just opened.
function enter(event) { if (event.pointerType === 'mouse') void show() }
function leave(event) { if (event.pointerType === 'mouse' && !pinned.value) hide() }
// Captured on the document, so the guide's own Escape (which skips the guide on its first screen)
// never sees the key that only meant "close this".
function onEscape(event) {
  if (event.key !== 'Escape') return
  event.preventDefault(); event.stopPropagation()
  hide()
}
function onOutside(event) { if (!root.value?.contains(event.target)) hide() }
onBeforeUnmount(hide)
</script>
<template>
  <span ref="root" class="term" :data-glossary="term" @pointerenter="enter" @pointerleave="leave">
    <button type="button" class="term-btn" :aria-expanded="open ? 'true' : 'false'" :aria-controls="id" @click="toggle"><slot /></button>
    <span :id="id" class="term-live" role="status">
      <span v-if="open" ref="pop" class="term-pop" :style="{ transform: `translateX(${shift}px)` }" data-glossary-pop>
        <strong>{{ entry.term }}</strong> {{ entry.text }}
      </span>
    </span>
  </span>
</template>
<style scoped>
.term { position: relative; display: inline; }
/* Reads as part of the sentence, with the dotted line that says "there is more here". The vertical
   padding enlarges the target without changing the line height. */
.term-btn { display: inline; min-height: 0; padding: 3px 1px; margin: -3px -1px; border: none; border-radius: 3px; background: none;
  color: inherit; font: inherit; font-weight: inherit; text-decoration: underline dotted; text-decoration-color: var(--accent);
  text-underline-offset: 3px; cursor: help; }
/* No hover fill: the padding that makes the target 44 px tall reaches into the lines above and
   below, and a fill there covers their text. The underline turning solid is the hover cue. */
.term-btn:hover, .term-btn[aria-expanded="true"] { background: none; color: inherit; text-decoration-style: solid; }
.term-btn:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
/* No gap below the word: the pointer must be able to move onto the card without leaving the term,
   or the card would close on the way (WCAG 1.4.13, hoverable). */
.term-pop { position: absolute; left: 0; top: 100%; z-index: 5; display: block; width: max-content; max-width: min(300px, calc(100vw - 32px));
  margin-top: 0; padding: 10px 12px; border: 1px solid var(--border-2); border-radius: var(--radius); background: var(--panel);
  color: var(--text); font-size: 13px; font-weight: 400; line-height: 1.45; text-align: left; white-space: normal;
  box-shadow: 0 6px 20px color-mix(in srgb, var(--text) 14%, transparent); }
.term-pop strong { color: var(--strong); }
/* Touch targets on a phone are 44 px (#654); inline padding keeps the sentence's line height. */
@media (max-width: 760px) {
  .term-btn { padding: 13px 4px; margin: -13px -4px; }
}
</style>
