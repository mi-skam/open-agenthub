// Pure helpers for session status + terminal-tab display (unit-tested).

/** Dot / badge colour per session phase (CSS custom properties). */
export const PHASE_COLORS = {
  Running: 'var(--running)',
  Pending: 'var(--accent)',
  Scheduled: 'var(--muted)',
  Succeeded: 'var(--ok)',
  Failed: 'var(--danger)',
  Paused: 'var(--paused)'
}

/** Colour for a phase, falling back to the muted colour for unknown phases. */
export function phaseColor(phase) {
  return PHASE_COLORS[phase] || 'var(--muted)'
}

/** A running/starting interactive or autonomous session can be paused. */
export function canPause(session) {
  if (!session || session.mode === 'Scheduled') return false
  return session.phase === 'Running' || session.phase === 'Pending'
}

/** Labels for the terminal tabs. */
export const TAB_LABELS = { agent: 'Agent', shell: 'Shell' }

/** Human label for a terminal tab kind. */
export function tabLabel(kind) {
  return TAB_LABELS[kind] || kind
}

/** Display status for a session row: phases mapped to the design's vocabulary, an open
 *  question dialog as "Question open" and a pending reply ("your turn", #343) as "Waiting". */
export function sessionStatus(session) {
  if (!session) return 'Unknown'
  if (session.questionOpen) return QUESTION_OPEN
  if (session.questionPending) return 'Waiting'
  return { Succeeded: 'Done', Pending: 'Starting' }[session.phase] || session.phase || 'Unknown'
}

export const QUESTION_OPEN = 'Question open'

/** Whether the session waits for the person: an open question dialog or a pending reply. A
 *  viewer of a shared session cannot answer either, so it never waits on them; its row still
 *  shows the status and the status filters still find it. */
export function needsYou(session) {
  if (session?.accessRole === 'Viewer') return false
  return Boolean(session?.questionOpen || session?.questionPending)
}

/** The tooltip over an open question dialog's marker: the question it asks (#361). */
export function questionTooltip(session) {
  if (!session?.questionOpen) return ''
  return session.questionTitle ? `Question open: ${session.questionTitle}` : 'Question open: the agent asks you to choose an answer'
}

/** Badge foreground/background per display status. */
export const STATUS_STYLES = {
  Running:   { color: 'var(--running)', bg: 'color-mix(in srgb, var(--ok) 10%, transparent)' },
  Starting:  { color: 'var(--accent)', bg: 'color-mix(in srgb, var(--accent) 10%, transparent)' },
  Waiting:   { color: 'var(--warn)', bg: 'color-mix(in srgb, var(--warn) 12%, transparent)' },
  [QUESTION_OPEN]: { color: 'var(--warn)', bg: 'color-mix(in srgb, var(--warn) 12%, transparent)' },
  Scheduled: { color: 'var(--sched)', bg: 'color-mix(in srgb, var(--sched) 10%, transparent)' },
  Paused:    { color: 'var(--paused)', bg: 'color-mix(in srgb, var(--muted) 10%, transparent)' },
  Done:      { color: 'var(--accent)', bg: 'color-mix(in srgb, var(--accent) 10%, transparent)' },
  Failed:    { color: 'var(--danger)', bg: 'color-mix(in srgb, var(--danger) 10%, transparent)' }
}

export function statusStyle(session) {
  return STATUS_STYLES[sessionStatus(session)] || { color: 'var(--muted)', bg: 'color-mix(in srgb, var(--muted) 10%, transparent)' }
}

/** Ended or scheduled sessions replace input with their saved-state notice. */
export function isSessionStopped(session) {
  return ['Paused', 'Succeeded', 'Failed', 'Stopped', 'Scheduled'].includes(session?.phase)
}
