<script setup>
import { accountLimitLabel, accountOptionLabel, accountShortLabel, isAccountExhausted } from '../../lib/agent.js'

defineProps({
  account: Object,
  accounts: Array,
  type: String,
  switchable: Boolean,
  busy: Boolean
})
defineEmits(['choose'])
</script>

<template>
  <select v-if="switchable" data-session-account aria-label="Switch provider account"
    :title="accountOptionLabel(account) || type" :value="account?.id || ''" :disabled="busy" @change="$emit('choose', $event)">
    <option v-if="!account" value="" disabled>{{ type }}</option>
    <option v-for="a in accounts" :key="a.id" :value="a.id" :title="accountOptionLabel(a)">
      {{ accountShortLabel(a, accounts) }}{{ isAccountExhausted(a) ? ' (' + accountLimitLabel(a) + ')' : '' }}
    </option>
  </select>
  <span v-else-if="account || type" data-session-account :title="accountOptionLabel(account) || type">
    {{ accountShortLabel(account) || type }}
  </span>
</template>

<style scoped>
[data-session-account] { max-width: min(16ch, 25vw); min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; font-size: 12px; padding: 4px 8px; border: 1px solid var(--border-2); border-radius: 8px; color: var(--text); background: var(--panel); }
select { cursor: pointer; }
</style>
