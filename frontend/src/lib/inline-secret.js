import { ref, watch } from 'vue'
import { secretSelectionFor } from './secrets.js'

export function useInlineSecret(project, stored, options, selected, grants, current, emit) {
  const secretOpen = ref(false)
  const secretsLoaded = ref(false)

  // Polling replaces project objects every five seconds. Only a different project or the
  // initial load should reset choices, never an appended secret or a fresh copy of the list.
  watch([() => project.value ? project.value.id ?? '__new__' : null, secretsLoaded], () => {
    selected.value = secretSelectionFor(current(), options.value, !!project.value)
  })

  function secretCreated(secret, updated) {
    stored.value = [...stored.value, secret]
    if (updated) {
      emit('project-updated', updated)
      selected.value.push(secret.id)
    } else {
      grants.value.push({ secretId: secret.id, inheritToChildren: false })
    }
  }
  return { secretOpen, secretsLoaded, secretCreated }
}
