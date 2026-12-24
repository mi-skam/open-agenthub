<script setup>
import { computed, onMounted, ref } from 'vue'
import { api } from '../api.js'

const props = defineProps({ scope: { type: String, default: 'session' } })
const model = defineModel({ type: Boolean, default: null })
const policy = ref(null)
const busy = ref(false)
const saved = ref(false)
const error = ref('')
const admin = props.scope === 'instance'
const locked = computed(() => !admin && policy.value.enterprise)
const checked = computed(() => {
  if (admin || locked.value) return policy.value.instance
  return props.scope === 'session' ? model.value ?? true : policy.value.personal
})
async function load(value) {
  busy.value = true
  saved.value = false
  error.value = ''
  try {
    policy.value = await (value === undefined ? api.trailer() : api.setTrailer(value, admin))
    saved.value = value !== undefined
  } catch {
    error.value = 'Could not load or save the commit trailer setting.'
  } finally { busy.value = false }
}
function change(event) {
  if (props.scope === 'session') model.value = event.target.checked
  else {
    const value = event.target.checked
    event.target.checked = checked.value
    load(value)
  }
}
onMounted(() => load())
</script>

<template>
  <label v-if="policy" class="check trailer">
    <input type="checkbox" :checked="checked" :disabled="busy || locked" @change="change">
    <span><b>Commit trailer</b> — Adds this line to commits agents make and to terminal commits.
      <code>Generated-with: Open AgentHub (https://open-agenthub.github.io)</code>
      Skipped when the repository has a commit-message hook.
      <template v-if="locked">Set by your administrator.</template>
      <template v-else-if="admin">{{ policy.enterprise ? 'Applies to all users and sessions on this instance.' : 'Users can turn it off for themselves.' }}</template>
      <template v-else-if="!policy.instance">Off for everyone. You can still save your preference.</template>
      <template v-else-if="scope === 'session' && !policy.personal">Off in Settings → Interface. You can still save your session preference.</template>
      <template v-else>You can turn it off.</template>
      Applies at session start.</span>
  </label>
  <p v-if="saved" role="status">Commit preference saved.</p>
  <p v-if="error" role="status">{{ error }}</p>
</template>

<style scoped>
label.trailer { display: flex; align-items: flex-start; gap: 10px; min-height: var(--composer-hit); cursor: pointer; }
.trailer input { flex: none; width: auto; }
.trailer span { min-width: 0; color: var(--text); }
.trailer code { display: block; font-family: var(--mono); overflow-wrap: anywhere; margin-block: .5em; }
</style>
