<script setup>
// An example agent team as an org chart (#692). Real markup rather than a picture: screen readers
// get the nesting as nested lists, the colours follow the theme, and at phone width the tree
// turns into an indented list instead of shrinking into unreadable boxes.
defineProps({ team: { type: Object, required: true }, label: { type: String, required: true } })
</script>
<template>
  <div class="team-chart" data-team-chart>
    <ul class="level root" :aria-label="label">
      <li>
        <div class="node lead"><strong>{{ team.name }}</strong><span v-if="team.note">{{ team.note }}</span></div>
        <ul v-if="team.children?.length" class="level">
          <li v-for="member in team.children" :key="member.name">
            <div class="node"><strong>{{ member.name }}</strong><span v-if="member.note">{{ member.note }}</span></div>
            <ul v-if="member.children?.length" class="level leaves">
              <li v-for="worker in member.children" :key="worker.name"><div class="node worker"><strong>{{ worker.name }}</strong></div></li>
            </ul>
          </li>
        </ul>
      </li>
    </ul>
  </div>
</template>
<style scoped>
.team-chart { container-type: inline-size; overflow-x: auto; }
ul { list-style: none; margin: 0; padding: 0; }
.node { display: inline-flex; flex-direction: column; gap: 2px; padding: 8px 12px; border: 1px solid var(--border-3); border-radius: var(--radius); background: var(--panel-2); color: var(--text); font-size: 13px; text-align: center; min-width: 0; }
.node strong { color: var(--strong); font-weight: 700; }
.node span { color: var(--muted); font-size: 12px; }
.node.lead { border-color: var(--accent); }
.node.worker { padding: 5px 10px; background: var(--panel); }

/* Tree: each level is a row under its parent, joined by lines drawn with borders. */
.level { display: flex; justify-content: center; position: relative; padding-top: 18px; }
/* Padding, not gap, between siblings: the connector over them is drawn per item and must meet. */
.level > li { padding: 0 6px; }
/* Siblings share the row equally, so a long note does not make one box wider than its neighbours. */
.level:not(.root) > li > .node { align-self: stretch; justify-content: flex-start; }
.root { padding-top: 0; }
.level > li { display: flex; flex-direction: column; align-items: center; position: relative; flex: 1 1 0; min-width: 0; }
.root > li { flex: none; }
.level:not(.root) > li::before { content: ''; position: absolute; top: -9px; left: 0; right: 0; border-top: 1px solid var(--border-3); }
.level:not(.root) > li:first-child::before { left: 50%; }
.level:not(.root) > li:last-child::before { right: 50%; }
.level:not(.root) > li:only-child::before { display: none; }
.level:not(.root) > li::after { content: ''; position: absolute; top: -9px; left: 50%; height: 9px; border-left: 1px solid var(--border-3); }
.level:not(.root)::before { content: ''; position: absolute; top: 0; left: 50%; height: 9px; border-left: 1px solid var(--border-3); }
.leaves { padding-top: 14px; }
.leaves > li { padding: 0 3px; }

/* Narrow: an indented list with a guide line, readable at 390 px without horizontal scrolling. */
@container (max-width: 560px) {
  .level, .leaves { display: block; padding: 0 0 0 18px; margin-top: 6px; border-left: 1px solid var(--border-3); }
  .root { padding-left: 0; border-left: none; margin-top: 0; }
  .level > li { display: block; margin-top: 6px; padding: 0; }
  .level::before, .level > li::before, .level > li::after { display: none; }
  .node { text-align: left; display: flex; }
}
</style>
