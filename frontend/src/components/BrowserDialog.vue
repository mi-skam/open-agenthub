<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useId } from 'vue'
import { browserDialog } from '../api.js'

const props = defineProps({ sessionId: String, sharedToken: String })
const title = useId()
const message = useId()
const pending = ref(null)
const host = computed(() => pending.value?.origin ? new URL(pending.value.origin).host : 'Unknown site')
const promptText = ref('')
const input = ref(null)
const ok = ref(null)
const form = ref(null)
const busy = ref(false)
const failed = ref(false)
let timer
let revision = 0
let previousFocus
let disposed = false

function restoreFocus() {
  if (form.value?.contains(document.activeElement)) previousFocus?.focus()
}

async function refresh() {
  const current = ++revision
  try {
    const { pending: dialog } = await browserDialog(props.sessionId, props.sharedToken, {})
    if (disposed || current !== revision) return
    if (dialog?.id === pending.value?.id) {
      // The frame event may arrive just after the first read. Keep typed text and focus.
      if (dialog?.origin) pending.value.origin = dialog.origin
      return
    }
    if (!dialog) restoreFocus()
    else if (!pending.value) previousFocus = document.activeElement
    pending.value = dialog
    failed.value = false
    if (dialog) {
      promptText.value = dialog.defaultPrompt
      await nextTick()
      // A background page must not capture keystrokes meant for the conversation.
      if (form.value?.closest('[data-browser-pane]')?.contains(document.activeElement)) {
        const target = input.value || ok.value
        target.focus()
        input.value?.select()
      }
    }
  } catch {
    // A transient disconnect must not discard a partially typed answer.
  } finally {
    if (!disposed && current === revision) timer = setTimeout(refresh, 1000)
  }
}

async function answer(accept) {
  if (busy.value || !pending.value) return
  clearTimeout(timer)
  revision++
  busy.value = true
  const { id, type } = pending.value
  try {
    await browserDialog(props.sessionId, props.sharedToken, {
      id, accept, promptText: accept && type === 'prompt' ? promptText.value : undefined
    })
    restoreFocus()
    pending.value = null
  } catch (error) {
    failed.value = error.status !== 409
  } finally {
    busy.value = false
    if (!disposed) void refresh()
  }
}

onMounted(refresh)
onBeforeUnmount(() => {
  disposed = true
  clearTimeout(timer)
})
</script>

<template>
  <div v-if="pending" class="shade">
    <form ref="form" role="dialog" :aria-labelledby="title" :aria-describedby="message"
      class="answer-controls" @submit.prevent="answer(true)" @keydown.esc.stop.prevent="answer(false)">
      <strong :id="title" :title="host">
        <bdi>{{ host }}</bdi>
        <span>{{ pending.type === 'beforeunload' ? 'asks: Leave site?' : 'says' }}</span>
      </strong>
      <div :id="message" class="message" tabindex="0">{{ pending.type === 'beforeunload' ? 'Changes you made may not be saved.' : pending.message }}</div>
      <input v-if="pending.type === 'prompt'" ref="input" v-model="promptText" maxlength="4096"
        autocomplete="off" :aria-labelledby="message">
      <span v-if="failed" role="alert">Could not send your answer. Try again.</span>
      <div class="actions">
        <button v-if="pending.type !== 'alert'" type="button" :aria-disabled="busy" @click="answer(false)">Cancel</button>
        <button ref="ok" type="submit" class="primary" :aria-disabled="busy">{{ pending.type === 'beforeunload' ? 'Leave' : 'OK' }}</button>
      </div>
    </form>
  </div>
</template>

<style scoped>
.shade { position: absolute; inset: 34px 0 0; display: grid; place-items: center; background: var(--pane-canvas); padding: 1rem; grid-template-rows: minmax(0, 1fr); grid-template-columns: minmax(0, 1fr); }
form.answer-controls { display: grid; grid-template-columns: minmax(0, 1fr); width: min(100%, 26rem); max-height: 100%; overflow: auto; gap: calc(2 * var(--composer-gap)); padding: 1rem; background: var(--panel); color: var(--text); border: 1px solid var(--border-2); border-radius: var(--radius-lg); box-shadow: 0 1rem 2rem var(--shadow-md); }
strong { display: flex; gap: .3em; white-space: nowrap; }
bdi { overflow: hidden; text-overflow: ellipsis; }
.message { white-space: pre-wrap; overflow-wrap: anywhere; max-height: 30vh; overflow: auto; }
.actions { display: flex; justify-content: flex-end; gap: var(--composer-gap); }
.actions button { min-width: max(5em, var(--composer-hit)); }
</style>
