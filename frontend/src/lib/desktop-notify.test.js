// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, it, expect } from 'vitest'
import { detectAlerts, showAlert } from './desktop-notify.js'

// Session shape as stored by App.vue's refresh() (api.listSessions()):
// { id, title, phase: 'Running'|'Pending'|'Scheduled'|'Succeeded'|'Failed'|'Paused', questionPending, mode, ... }
const s = (id, over = {}) => ({ id: String(id), title: 't' + id, questionPending: false, phase: 'Running', ...over })

describe('detectAlerts', () => {
  // #601: a share is news only to the recipient's list, so it alerts once, when it first appears.
  it('alerts once for a session newly shared with the caller', () => {
    const shared = s(9, { title: 'Release checklist', accessRole: 'Viewer', sharedBy: 'alice' })
    expect(detectAlerts([s(1)], [s(1), shared])).toEqual([{ id: '9', title: 'Release checklist', kind: 'shared', by: 'alice' }])
    expect(detectAlerts([s(1), shared], [s(1), shared])).toEqual([])
  })

  it('alerts once per newly shared project, not per session in it', () => {
    const p = (id, over = {}) => s(id, { accessRole: 'Collaborator', sharedBy: 'alice', sharedViaProject: 'Platform', ...over })
    expect(detectAlerts([], [p(1), p(2)])).toEqual([{ id: '1', title: 'Platform', kind: 'shared-project', by: 'alice' }])
    // A session added later to a project that is already shared is not a new share.
    expect(detectAlerts([p(1), p(2)], [p(1), p(2), p(3)])).toEqual([])
    // The same project name from another owner is another share.
    expect(detectAlerts([p(1)], [p(1), p(4, { sharedBy: 'carol' })]).map(a => a.by)).toEqual(['carol'])
  })

  it('does not alert for own new sessions or children reached through a known share', () => {
    expect(detectAlerts([], [s(1), s(2, { accessRole: 'Owner' })])).toEqual([])
    expect(detectAlerts([], [s(3, { accessRole: 'Viewer', sharedBy: 'alice', inheritedFrom: '9' })])).toEqual([])
  })

  it('fires once when a question becomes pending', () => {
    const prev = [s(1)], next = [s(1, { questionPending: true })]
    expect(detectAlerts(prev, next)).toEqual([{ id: '1', title: 't1', kind: 'question' }])
    // no repeat while the question is still pending
    expect(detectAlerts(next, next)).toEqual([])
  })

  // #361: an open question dialog alerts with its question, once, whether or not the hub also
  // marked the session pending in the same poll.
  it('fires once with the question when a question dialog opens', () => {
    const prev = [s(1), s(2)]
    const next = [s(1, { questionOpen: true, questionTitle: 'Which database?' }), s(2, { questionOpen: true, questionPending: true })]
    expect(detectAlerts(prev, next)).toEqual([
      { id: '1', title: 't1', kind: 'question', question: 'Which database?' },
      { id: '2', title: 't2', kind: 'question' }
    ])
    expect(detectAlerts(next, next)).toEqual([])
    // A pending reply that follows an alerted dialog is the same question.
    expect(detectAlerts([s(1, { questionOpen: true })], [s(1, { questionOpen: true, questionPending: true })])).toEqual([])
  })

  it('fires on transitions into Succeeded and Failed', () => {
    const prev = [s(1), s(2)]
    const next = [s(1, { phase: 'Succeeded' }), s(2, { phase: 'Failed' })]
    expect(detectAlerts(prev, next).map(a => a.kind)).toEqual(['finished', 'failed'])
    // terminal phases do not re-fire on the next poll
    expect(detectAlerts(next, next)).toEqual([])
  })

  it('never alerts for sessions not in the previous snapshot', () => {
    expect(detectAlerts([], [s(1, { questionPending: true, phase: 'Failed' })])).toEqual([])
  })

  it('ignores sessions that disappeared', () => {
    expect(detectAlerts([s(1)], [])).toEqual([])
  })

  it('does not alert while a session keeps running', () => {
    expect(detectAlerts([s(1)], [s(1)])).toEqual([])
    expect(detectAlerts([s(1)], [s(1, { phase: 'Paused' })])).toEqual([])
  })

  it('ignores unexpected phases that happen to be Object.prototype keys', () => {
    expect(detectAlerts([s(1)], [s(1, { phase: 'constructor' })])).toEqual([])
  })
})

describe('showAlert', () => {
  let created

  function stubNotification({ permission = 'granted', throws = false } = {}) {
    created = []
    globalThis.Notification = class {
      static permission = permission
      constructor(title, options) {
        if (throws) throw new Error('Illegal constructor')
        created.push({ title, ...options })
      }
      close() {}
    }
  }

  const setHidden = hidden =>
    Object.defineProperty(document, 'hidden', { value: hidden, configurable: true })

  beforeEach(() => {
    localStorage.clear()
    localStorage.setItem('desktopNotify', '1')
    stubNotification()
    setHidden(true)
  })
  afterEach(() => { delete globalThis.Notification })

  it('constructs a tagged notification when enabled, granted and hidden', () => {
    showAlert({ id: '7', title: 'deploy', kind: 'question' })
    expect(created).toEqual([{ title: 'Open AgentHub', body: 'Session deploy is waiting for your reply.', tag: 'agenthub-7' }])
  })

  it('says what an open question dialog asks (#361)', () => {
    showAlert({ id: '7', title: 'deploy', kind: 'question', question: 'Which database?' })
    expect(created[0].body).toBe('Session deploy asks: Which database?')
  })

  it('names who shared a session or a project (#601)', () => {
    showAlert({ id: '9', title: 'Release checklist', kind: 'shared', by: 'alice' })
    showAlert({ id: '3', title: 'Platform', kind: 'shared-project', by: 'alice' })
    showAlert({ id: '4', title: 'Docs', kind: 'shared' })
    expect(created.map(n => n.body)).toEqual([
      'alice shared session Release checklist with you.',
      'alice shared project Platform with you.',
      'Someone shared session Docs with you.'
    ])
  })

  it('does nothing while the tab is visible', () => {
    setHidden(false)
    showAlert({ id: '7', title: 'deploy', kind: 'finished' })
    expect(created).toEqual([])
  })

  it('does nothing when disabled or permission is missing', () => {
    localStorage.setItem('desktopNotify', '0')
    showAlert({ id: '7', title: 'deploy', kind: 'finished' })
    stubNotification({ permission: 'denied' })
    localStorage.setItem('desktopNotify', '1')
    showAlert({ id: '7', title: 'deploy', kind: 'finished' })
    expect(created).toEqual([])
  })

  it('never throws when the Notification constructor throws', () => {
    stubNotification({ throws: true })
    expect(() => showAlert({ id: '7', title: 'deploy', kind: 'failed' })).not.toThrow()
  })

  it('falls back to the id when a session has no title', () => {
    showAlert({ id: '9', title: '', kind: 'failed' })
    expect(created[0].body).toBe('Session 9 failed.')
  })
})
