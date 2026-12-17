<template>
  <button type="button" class="composer-icon">
    <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none"
      stroke="currentColor" stroke-width="2" stroke-linecap="round">
      <slot><path d="M4 12h16M12 4v16" /></slot>
    </svg>
  </button>
</template>

<style scoped>
button.composer-icon {
  display: grid;
  place-items: center;
  flex: none;
  width: var(--composer-target);
  height: var(--composer-target);
  padding: 0;
  border-radius: 9px;
}
</style>
