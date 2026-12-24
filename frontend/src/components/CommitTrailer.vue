<script setup>
import { computed, onMounted, ref } from 'vue'
import { api } from '../api.js'

const props = defineProps({ scope: { type: String, default: 'session' } })
const model = defineModel({ type: Boolean, default: null })
const policy = ref(null)
const busy = ref(false)
const error = ref('')
const admin = props.scope === 'instance'
const locked = computed(() => !admin && (policy.value.enterprise || !policy.value.instance))
const checked = computed(() => {
  if (admin || locked.value) return policy.value.instance
  return props.scope === 'session' ? model.value ?? policy.value.personal : policy.value.personal
})
async function load(value) {
  busy.value = true
  error.value = ''
  try {
    policy.value = await (value === undefined ? api.trailer() : api.setTrailer(value, admin))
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
    <span><b>Commit trailer</b> — Adds one line naming Open AgentHub to commits agents make and to terminal commits.
      <template v-if="locked">Managed by your administrator.</template>
      <template v-else-if="admin">{{ policy.enterprise ? 'Applies to everyone.' : 'Users can opt out when enabled.' }}</template>
      <template v-else>You can turn it off.</template>
      Applies at session start.</span>
  </label>
  <p v-if="error" role="status">{{ error }}</p>
</template>

<style scoped>
label.trailer { display: flex; align-items: center; gap: .5rem; min-height: var(--composer-hit); cursor: pointer; }
.trailer input { flex: none; width: auto; }
</style>
