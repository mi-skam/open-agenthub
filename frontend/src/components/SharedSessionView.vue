<script setup>
import { onMounted, onUnmounted, ref } from 'vue'
import { getSharedSession } from '../api.js'
import TerminalView from './TerminalView.vue'

const props = defineProps({ token: { type: String, required: true } })
const session = ref(null)
const error = ref('')

let refreshTimer
let refreshing = false
let active = false
async function refresh() {
  if (refreshing || !active) return
  refreshing = true
  try {
    const next = await getSharedSession(props.token)
    if (active) { session.value = next; error.value = '' }
  } catch (e) {
    if (active) {
      if ([401, 403, 404].includes(e.status)) session.value = null
      error.value = [403, 404].includes(e.status)
        ? 'This share link is invalid, expired, or revoked. Ask the session owner for a new link.'
        : e.status === 401 ? 'Sign in to open this shared session.' : 'Could not load the shared session. Retrying…'
    }
  } finally { refreshing = false }
}
onMounted(async () => {
  active = true
  await refresh()
  if (active) refreshTimer = setInterval(refresh, 2000)
})
onUnmounted(() => { active = false; clearInterval(refreshTimer) })
</script>

<template>
  <main class="shared-view">
    <!-- No header strip (#648): the session bar at the bottom names the session, and its menu says
         that it is shared, in which role and by whom. -->
    <TerminalView v-if="session" :session="session" :shared-token="token" show-title />
    <div v-else class="shared-state" :class="{ error: error }">{{ error || 'Loading shared session…' }}</div>
  </main>
</template>

<style scoped>
.shared-view { display: flex; flex-direction: column; height: 100%; background: var(--bg); }
.shared-state { margin: auto; color: var(--muted); }
.shared-state.error { color: var(--danger); }
</style>
