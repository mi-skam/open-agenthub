// Group keys (#602): a group created in the admin area is keyed "agenthub:<name>", an identity
// provider group by its plain name. Both can be called "finance", and they are different
// groups, so wherever a group is shown its source is shown with it.
export const AGENTHUB_PREFIX = 'agenthub:'

export function isAgentHubGroup(key) {
  return String(key || '').toLowerCase().startsWith(AGENTHUB_PREFIX)
}

export function groupName(key) {
  const k = String(key || '')
  return isAgentHubGroup(k) ? k.slice(AGENTHUB_PREFIX.length) : k
}

export function groupSource(key) {
  return isAgentHubGroup(key) ? 'AgentHub' : 'identity provider'
}

export function groupLabel(key) {
  return `${groupName(key)} · ${groupSource(key)}`
}
