<script setup>
import SessionMenu from './workspace/SessionMenu.vue'
import SessionIcon from './SessionIcon.vue'
import { canPause, questionTooltip, sessionStatus, statusStyle } from '../lib/status.js'
import { sessionCapabilities } from '../lib/access.js'
import { authLabel } from '../lib/agent.js'
import { formatRemaining, isExpiringSoon } from '../lib/expiry.js'
import { groupLabel } from '../lib/groups.js'
import { nextTick, ref, watch } from 'vue'

const moreActions = [
  ['organize', 'Organize session'], ['duplicate', 'Duplicate session'], ['edit', 'Edit session'],
  ['share', 'Share session'], ['remove', 'Delete session']
]
const props = defineProps({ sessions: Array, active: String })
defineEmits(['select', 'remove', 'resume', 'pause', 'edit', 'duplicate', 'share', 'organize', 'drag-session', 'drop-session'])

// A session picked near the bottom of the sidebar grows by its actions on a touch screen; without
// this the new lines, the very reason for the tap, sat below the fold of the drawer.
const list = ref(null)
watch(() => props.active, id => {
  if (id) void nextTick(() => [...(list.value?.children || [])].find(row => row.dataset.sessionRow === id)?.scrollIntoView?.({ block: 'nearest' }))
}, { immediate: true })
</script>
<template>
  <ul ref="list" class="list"><li v-for="s in sessions" :key="s.id" :class="{ active: s.id === active, nested: s.nestDepth > 0 }" :style="s.nestDepth ? { '--nest': s.nestDepth } : null" :data-session-row="s.id" :data-child-of="s.nestDepth ? s.parentSessionId : null" :draggable="sessionCapabilities(s).canManage" @dragstart="$emit('drag-session', $event, s.id)" @dragover.prevent @drop.stop.prevent="$emit('drop-session', $event, s)" @click="$emit('select', s.id)">
    <!-- An open question dialog (#361) gets a marker of its own, not the blinking "your turn" dot. -->
    <span v-if="s.questionOpen" class="question" :title="questionTooltip(s)" :aria-label="questionTooltip(s)" data-session-question>?</span>
    <span v-else class="dot" :class="{ ask: s.questionPending }" :style="{ background: statusStyle(s).color }"></span>
    <div class="info">
      <!-- The row takes the click; this button is its keyboard stop. Where only the selected row
           shows actions, a row had no focusable element left and could not be reached with Tab. -->
      <div class="title"><button type="button" class="pick" :title="s.title" :aria-current="s.id === active ? 'true' : null" data-session-pick>{{ s.title }}</button></div>
      <!-- Only a marker: the full diagnostic wrapped over a dozen lines here and pushed the other
           sessions out of view. The selected session's Workspace shows it in full. -->
      <div v-if="s.failureReason" class="startup-failure" data-session-failure-marker>Cannot start · open for details</div>
      <div v-if="s.secretsWithdrawn" class="startup-failure" data-secrets-withdrawn>Secrets withdrawn · open to retry</div>
      <div v-if="s.scheduleSecretsOutdated" class="startup-failure" data-schedule-secrets-outdated>Schedule secrets outdated · open to update</div>
      <div v-if="s.scheduleMoveUnfinished" class="startup-failure" data-schedule-move-unfinished>Move unfinished · schedule paused</div>
      <div v-if="s.description" class="desc" data-session-description>{{ s.description }}</div>
      <div class="meta"><span v-if="s.sharedBy" class="owner">by {{ s.sharedBy }} · </span><span class="st" :style="{ color: statusStyle(s).color }" :title="questionTooltip(s) || null">{{ sessionStatus(s) }}</span><span v-if="s.mode && s.mode !== sessionStatus(s)"> · {{ s.mode }}</span><span v-if="s.agent"> · {{ s.agent }}<template v-if="s.authMode"> / {{ authLabel(s.authMode) }}</template></span><span v-if="s.accessRole && s.accessRole !== 'Owner'" class="role"> · {{ s.accessRole }}</span><span v-if="s.sharedViaProject" class="owner" data-shared-via-project> · via project {{ s.sharedViaProject }}</span><span v-else-if="s.sharedViaGroup" class="owner" data-shared-via-group> · via group {{ groupLabel(s.sharedViaGroup) }}</span><span v-if="s.parentTitle" class="child" :title="'Child of ' + s.parentTitle" data-child-marker> · child of {{ s.parentTitle }}</span><span v-if="s.schedule" class="cron"> · ▶ {{ s.schedule }} {{ s.timeZone || 'Etc/UTC' }}</span><span v-if="s.expiresAt" class="expires" :class="{ soon: isExpiringSoon(s.expiresAt) }" data-expires-at> · <SessionIcon name="expiry" /> {{ formatRemaining(s.expiresAt) }}</span></div>
    </div>
    <span v-if="sessionCapabilities(s).canManage" class="acts">
      <button class="act touch" title="Organize session" aria-label="Organize session" @click.stop="$emit('organize', s.id)">⋮</button>
      <button v-if="canPause(s)" class="act" title="Pause session" aria-label="Pause session" @click.stop="$emit('pause', s.id)">❚❚</button>
      <span v-if="s.outdatedImage" class="status touch">outdated image</span>
      <button v-if="s.canResume" class="act" title="Resume session" aria-label="Resume session" @click.stop="$emit('resume', s.id)">▶</button>
      <button class="act touch" title="Duplicate session" @click.stop="$emit('duplicate', s.id)" aria-label="Duplicate session"><SessionIcon name="duplicate" /></button>
      <button class="act touch" title="Edit session" aria-label="Edit session" @click.stop="$emit('edit', s.id)"><span aria-hidden="true">✎</span></button>
      <button class="act touch" title="Share session" aria-label="Share session" @click.stop="$emit('share', s.id)"><span aria-hidden="true">↗</span></button>
      <!-- A ✕ read as "close" on a touch screen, where there is no tooltip to say otherwise. -->
      <button class="act del touch" title="Delete session" aria-label="Delete session" @click.stop="$emit('remove', s.id)"><SessionIcon name="delete" /></button>
      <SessionMenu class="more" placement="sidebar" label="More session actions"
        :attention="s.outdatedImage ? 'outdated image' : ''" @click.stop>
        <span v-if="s.outdatedImage" class="status">outdated image</span>
        <button v-for="[action, label] in moreActions" :key="action" type="button" class="menu-item"
          :class="{ del: action === 'remove' }" :aria-label="label" data-menu-closes @click="$emit(action, s.id)">{{ label }}</button>
      </SessionMenu>
    </span>
  </li><li v-if="!sessions.length" class="none">No sessions yet.</li></ul>
</template>
<style scoped>
.startup-failure { color: var(--danger); font-size: 11px; margin-top: 1px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.list { list-style: none; margin: 0; padding: 0 0 4px; }
.list li { position: relative; display: flex; align-items: flex-start; gap: 9px; padding: 8px 6px 8px 8px; border-radius: 9px; margin-bottom: 1px; cursor: pointer; --row-bg: var(--sidebar); }
.list li:hover, .list li:focus-within { --row-bg: var(--hover); background: var(--row-bg); }
.list li.active { --row-bg: var(--panel-2); background: var(--row-bg); }
.dot { width: 7px; height: 7px; border-radius: 50%; flex: none; margin-top: 6px; }
.dot.ask { animation: blink 1.1s steps(2, start) infinite; }
.question { width: 14px; height: 14px; margin: 1px -3px 0 -4px; border-radius: 50%; flex: none; display: grid; place-items: center; background: var(--warn); color: var(--sidebar); font-size: 10px; font-weight: 800; line-height: 1; cursor: help; }
@keyframes blink { 50% { opacity: .25; } }
.info { flex: 1; min-width: 0; }
.title { font-size: 13px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.pick { display: block; width: 100%; padding: 0; border: 0; background: none; color: inherit; font: inherit; font-weight: inherit; text-align: left; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; cursor: pointer; }
.pick:hover { border: 0; background: none; }
.pick:focus-visible { outline-offset: -2px; }
.desc { font-size: 11px; color: var(--muted-2); margin-top: 1px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.meta { font-size: 11px; color: var(--muted-3); margin-top: 2px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.st { font-weight: 700; }
.role, .owner { color: var(--accent); }
.child { color: var(--muted-2); }
/* Children of a shared session sit under it (#410); capped so a deep chain keeps its title. */
.list li.nested { padding-left: calc(8px + min(var(--nest), 4) * 12px); }
.cron { color: var(--sched); }
.expires { color: var(--muted); }
.expires.soon { color: var(--warn); font-weight: 700; }
/* Idle rows need the full title width (#179). Bring the controls into flow before revealing
   them, and hide them immediately on exit so they never fade over the expanding text (#678). */
.acts { position: absolute; right: 6px; display: flex; gap: 1px; opacity: 0; pointer-events: none; }
li.active .acts, li:hover .acts, li:focus-within .acts { position: static; }
.acts .touch { display: none; }
.more :deep(.menu-btn) { width: 24px; height: 24px; border-radius: 6px; border: 0; background: none; color: var(--muted-3); }
.more :deep(.menu-btn:hover) { background: var(--border-2); color: var(--text); }
.more :deep(.panel) { min-width: max-content; }
.menu-item { padding: 7px 10px; text-align: left; border: none; background: none; color: var(--text); font-size: 12px; }
.menu-item:hover, .menu-item:focus-visible { background: var(--panel-2); }
.menu-item.del { color: var(--danger); }
li:hover .acts, li:focus-within .acts { opacity: 1; pointer-events: auto; transition: opacity .12s; }
/* 24 px, the pointer target minimum (#654); 44 px where the row is touched (below). */
.act { width: 24px; height: 24px; display: flex; align-items: center; justify-content: center; font-size: 10px; border-radius: 6px; border: none; background: none; color: var(--muted-3); padding: 0; font-weight: 400; }
.act:hover { background: var(--border-2); color: var(--text); }
/* The rounded corners are not hit-tested, so without this square a tap or click near a corner
   of the promised target fell through to the row and selected the session instead. */
.act { position: relative; }
.act::before, .more :deep(.menu-btn)::before { content: ''; position: absolute; inset: 0; }
.act.del:hover { background: color-mix(in srgb, var(--danger) 12%, transparent); color: var(--danger); }
/* A touch screen, or the phone's navigation drawer: these are tapped, not pointed at, and with
   no hover the selected row is the only way to reach them. Floated over the row as above, seven
   44 px targets were wider than the sidebar and covered the whole title and status, so the
   selected session showed only icons (#675). Here they wrap onto their own lines under the
   title, as the project's controls do, and only the selected row has them: a row grows when it
   is tapped, never under a pointer. */
@media (hover: none), (max-width: 760px) {
  .list li { flex-wrap: wrap; row-gap: 2px; }
  .acts { flex-wrap: wrap; width: 100%; transition: none; }
  .acts .more { display: none; }
  .acts .touch { display: flex; }
  li:not(.active) .acts { display: none; }
  li.active .acts { opacity: 1; pointer-events: auto; }
  .act { width: 44px; height: 44px; font-size: 13px; }
}
.none { color: var(--muted-3); font-size: 12px; padding: 8px; cursor: default; }
.none:hover { background: none; }
</style>
