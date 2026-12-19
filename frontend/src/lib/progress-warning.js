import { inject, provide, reactive, ref } from 'vue'

const key = Symbol('progress warning')

// The sidebar, settings and conversion card can act after the terminal has unmounted.
// Keep the last runtime report per session for the lifetime of this signed-in app.
function createWarnings() {
  const withheld = reactive(new Set())
  const dialog = ref(null)
  function confirm(id, action) {
    return !withheld.has(id) || dialog.value?.ask(action)
  }
  return { withheld, dialog, confirm }
}

export function provideProgressWarnings() {
  const warnings = createWarnings()
  provide(key, warnings)
  return warnings
}

export function useProgressWarnings() {
  return inject(key, createWarnings, true)
}
