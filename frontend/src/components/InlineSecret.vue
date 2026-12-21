<script setup>
import { computed, nextTick, ref, watch } from 'vue'
import { api } from '../api.js'
import { DELIVERIES } from '../lib/secrets.js'

const props = defineProps({ project: Object, chosen: Array, disabled: Boolean })
const emit = defineEmits(['created'])
const open = defineModel('open', { type: Boolean, default: false })
const name = ref('')
const delivery = ref('env')
const value = ref('')
const projectScope = ref(false)
const saving = ref(false)
const error = ref('')
const trigger = ref(null)
const first = ref(null)
const duplicate = computed(() => props.chosen.some(s => s.name === name.value.trim() && s.delivery === delivery.value))

watch(() => props.project?.id, () => { projectScope.value = false })

function toggle(show) {
  open.value = show
  name.value = value.value = error.value = ''
  delivery.value = 'env'
  projectScope.value = false
  nextTick(() => (show ? first : trigger).value?.focus())
}

// A password input strips line breaks. Keep a pasted key intact and show only a placeholder.
const multiline = computed(() => /[\r\n]/.test(value.value))
function paste(event) {
  const text = event.clipboardData?.getData('text/plain')
  if (text && /[\r\n]/.test(text)) {
    event.preventDefault()
    value.value = text
  }
}

async function save() {
  if (props.disabled || saving.value || duplicate.value || !name.value.trim() || !value.value) return
  saving.value = true
  error.value = ''
  const project = projectScope.value && props.project
  try {
    const secret = await api.upsertSecret({ name: name.value.trim(), delivery: delivery.value, value: value.value })
    value.value = ''
    let updated
    if (project) {
      try {
        updated = await api.updateProject(project.id, { secretIds: [...(project.secretIds || []), secret.id] })
      } catch {
        // The store write already succeeded. Retrying it would create another namesake.
        toggle(false)
        error.value = 'Secret saved for this session. Could not confirm project access. Check Projects before continuing.'
        emit('created', secret)
        return
      }
    }
    emit('created', secret, updated)
    toggle(false)
  } catch (e) {
    error.value = e.status === 400 ? e.message : 'Could not confirm the save. Check Secrets in Settings before retrying.'
  } finally { saving.value = false }
}
</script>

<template>
  <div class="inline-secret">
    <button v-if="!open" ref="trigger" type="button" :disabled="disabled" @click="toggle(true)">+ Add secret</button>
    <form v-else aria-label="Add secret" @submit.prevent="save" @keydown.esc.stop="!saving && toggle(false)">
      <div class="fields">
        <label>Name<input ref="first" v-model="name" required maxlength="64" :disabled="saving" autocomplete="off" /></label>
        <label>Delivered as<select v-model="delivery" :disabled="saving">
          <option v-for="d in DELIVERIES" :key="d.value" :value="d.value">{{ d.label }}</option>
        </select></label>
        <label v-if="project?.id">Scope<select v-model="projectScope" :disabled="saving">
          <option :value="false">Personal · This session</option>
          <option :value="true">Project · {{ project.name }}</option>
        </select></label>
        <label>Value<input type="password" :value="multiline ? '' : value" :disabled="saving"
          :placeholder="multiline ? 'Multi-line value pasted' : ''" autocomplete="new-password" spellcheck="false"
          @paste="paste" @input="value = $event.target.value" /></label>
      </div>
      <p v-if="duplicate" role="alert">This session already receives that name with the same delivery.</p>
      <p v-else-if="!value" class="hint">Enter a value to save the secret.</p>
      <p class="hint">Saved immediately in Settings &gt; Secrets, even if you cancel.
        <strong v-if="projectScope">Sessions following this project and their children will receive it.</strong>
        <template v-else>Only this session will receive it by default.</template>
      </p>
      <div class="actions">
        <button class="primary" :disabled="saving || !name.trim() || !value || duplicate">Save secret</button>
        <button type="button" :disabled="saving" @click="toggle(false)">Cancel</button>
      </div>
    </form>
    <p v-if="error" role="alert">{{ error }}</p>
  </div>
</template>

<style scoped>
.inline-secret { margin-block: 14px; }
.fields { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
.actions { display: flex; gap: 10px; }
input, select { margin-top: 6px; }
.hint { color: var(--muted-2); font-size: 13px; }
[role=alert] { color: var(--danger); }
@media (max-width: 760px) {
  .fields { grid-template-columns: minmax(0, 1fr); }
  button, input, select { min-height: 44px; }
}
</style>
