<script setup>
// The open decision requests of this session (#613), above its conversation: where the link a
// chat relay posts (/s/<id>?decision=<id>) lands, and where someone already watching the session
// answers without going back to Home. Same answers, same rules as the Home inbox.
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { api } from '../api.js'

const props = defineProps({ sessionId: { type: String, required: true } })
const decisions = ref([])
const texts = ref({})
const busy = ref('')
const errors = ref({})
const focused = new URLSearchParams(location.search).get('decision')
let timer

const open = computed(() => decisions.value.filter(d => d.status === 'pending'))

async function refresh() {
  try { decisions.value = (await api.listSessionDecisions(props.sessionId)) || [] } catch { /* older backend */ }
}

async function answer(d, body) {
  busy.value = d.id
  errors.value = { ...errors.value, [d.id]: '' }
  try { await api.answerDecision(d.id, body) } catch (e) {
    errors.value = { ...errors.value, [d.id]: e.status === 409 ? 'Already answered elsewhere.' : String(e.message || e) }
  } finally {
    busy.value = ''
    await refresh()
  }
}

function sendText(d) {
  const text = (texts.value[d.id] || '').trim()
  if (text) answer(d, { text })
}

onMounted(() => {
  refresh()
  // The agent is blocked in its tool call while this is open; the same cadence as the approvals.
  timer = setInterval(refresh, 5000)
})
onBeforeUnmount(() => clearInterval(timer))
watch(() => props.sessionId, refresh)
</script>

<template>
  <section v-for="d in open" :key="d.id" class="decision" :class="{ focused: d.id === focused }" :data-decision-banner="d.id">
    <div class="head"><b>The agent asks you to decide:</b> {{ d.question }}<span v-if="d.urgency === 'high'" class="urgent">urgent</span></div>
    <div v-if="d.context" class="context">{{ d.context }}</div>
    <div v-if="d.canAnswer" class="actions">
      <button v-for="(option, n) in d.options" :key="n" type="button" :class="{ primary: n === 0 }" :disabled="busy === d.id"
        :data-decision-option="n" @click="answer(d, { option: n })">{{ option }}</button>
      <form v-if="d.allowText" class="text" @submit.prevent="sendText(d)">
        <input v-model="texts[d.id]" :disabled="busy === d.id" :placeholder="d.options.length ? 'Or type an answer…' : 'Type your answer…'" aria-label="Your answer" data-decision-text />
        <button type="submit" :disabled="busy === d.id || !(texts[d.id] || '').trim()">Send</button>
      </form>
    </div>
    <div v-else class="dim">The owner or a collaborator answers this.</div>
    <p v-if="errors[d.id]" class="err" role="alert">{{ errors[d.id] }}</p>
  </section>
</template>

<style scoped>
.decision { margin: 8px 12px; padding: 10px 12px; border: 1px solid var(--warn); border-radius: 10px; background: var(--panel); font-size: 13px; display: flex; flex-direction: column; gap: 8px; }
.decision.focused { box-shadow: 0 0 0 2px var(--warn); }
.head { overflow-wrap: anywhere; }
.urgent { margin-left: 8px; color: var(--bg); background: var(--danger); border-radius: 6px; padding: 0 6px; font-weight: 700; font-size: 11px; }
.context { white-space: pre-wrap; color: var(--muted); max-height: 8em; overflow-y: auto; overflow-wrap: anywhere; }
.actions { display: flex; flex-wrap: wrap; gap: 8px; }
.actions button { padding: 5px 12px; font-size: 12px; min-height: 32px; }
.text { display: flex; gap: 8px; flex: 1 1 220px; min-width: 0; }
.text input { flex: 1; min-width: 0; }
.dim { color: var(--muted-2); font-size: 12px; }
.err { color: var(--danger); font-size: 12px; margin: 0; }
@media (max-width: 560px) { .actions button { flex: 1 1 100%; min-height: 44px; } }
</style>
