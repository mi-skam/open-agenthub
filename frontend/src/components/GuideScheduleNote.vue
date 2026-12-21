<script setup>
// What a schedule from the getting-started guide means (#700): the person's own time first, the
// UTC schedule it is stored as underneath, then the three things to know before switching it on.
// The exceptions to auto-approval sit under Details: they matter, but they are not what decides
// whether to try it.
defineProps({
  summary: { type: Object, required: true },
  zone: { type: String, required: true },
  // null while the instance's session defaults are still loading: no "off" promised on a guess.
  autoApprove: { type: Boolean, default: null }
})
</script>
<template>
  <div class="schedule-note" data-guide-schedule-note>
    <p class="local" data-guide-schedule-local>{{ summary.line }}</p>
    <p class="utc">In UTC: {{ summary.utc }} ({{ zone }} now). Schedules run in UTC, so your time is converted once, when you create the task, and the UTC time stays fixed. You can change it in the form.</p>
    <p>Scheduled runs work unattended. <em>Auto approve</em> is
      <strong data-guide-schedule-auto-approve>{{ autoApprove === null ? '…' : autoApprove ? 'on' : 'off' }}</strong> by default here.
      These instructions tell the agent what to do and avoid; they are not a technical restriction. Start with one manual run and review the result before scheduling it.</p>
    <details class="details">
      <summary>Details</summary>
      <p>With Auto approve on, tool-approval requests handled by AgentHub are approved automatically; the agent’s own checks and MCP restrictions still apply. With it off, requests that need approval wait for the session owner for a limited time — under Needs you, for agents that send them to AgentHub; unanswered requests expire and the requested action is denied.</p>
    </details>
  </div>
</template>
<style scoped>
.schedule-note { font-size: 13px; color: var(--muted-2); line-height: 1.5; }
.schedule-note p { margin: 0 0 6px; }
.local { color: var(--text); font-weight: 600; }
.details summary { cursor: pointer; color: var(--text); font-weight: 600; min-height: 24px; display: list-item; }
.details p { margin-top: 6px; }
@media (max-width: 760px) { .details summary { min-height: 44px; } }
</style>
