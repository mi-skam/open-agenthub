<script setup>
import CommitTrailer from "./CommitTrailer.vue"
import { onMounted, ref } from 'vue'
import { api } from '../api.js'

const settings = ref(null)
const busy = ref(false)
const error = ref('')
async function update(value) {
  busy.value = true
  error.value = ''
  try {
    settings.value = await (value === undefined ? api.sessionDefaults() : api.setSessionDefaults(value))
  } catch (e) { error.value = e.message }
  finally { busy.value = false }
}
onMounted(() => update())
</script>

<template>
  <section>
    <h2>Session defaults</h2>
    <p>With auto-approve on, new sessions run tools without asking, including as root.
      Owners can change this for each session. Existing sessions keep their setting.</p>
    <template v-if="settings">
      <label>Auto-approve
        <select :value="settings.overridden ? String(settings.autoApprove) : 'chart'" :disabled="busy"
          @change="update($event.target.value === 'chart' ? null : $event.target.value === 'true')">
          <option value="chart">Use chart default ({{ settings.chartDefault ? 'on' : 'off' }})</option>
          <option value="true">On</option>
          <option value="false">Off</option>
        </select>
      </label>
      <p role="status">{{ busy ? 'Saving…' : settings.autoApprove ? 'Auto-approve on' : 'Auto-approve off' }}</p>
    </template>
    <h3>Commits</h3>
    <CommitTrailer scope="instance" />
    <p v-if="error" role="alert">{{ error }}</p>
  </section>
</template>
