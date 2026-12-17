import { describe, it, expect } from 'vitest'
import { repoShortName, sessionMatches } from './text.js'

describe('repoShortName', () => {
  it('strips https host and .git', () => {
    expect(repoShortName('https://gitlab.example.com/team/app.git')).toBe('team/app')
  })
  it('strips ssh prefix', () => {
    expect(repoShortName('git@github.com:org/repo.git')).toBe('org/repo')
  })
  it('handles empty', () => {
    expect(repoShortName('')).toBe('')
  })
})

describe('sessionMatches', () => {
  const s = { title: 'Fix billing', repoUrl: 'https://x/team/pay.git', mode: 'Autonomous', agent: 'Codex', authMode: 'ApiKey', repos: [{ url: 'https://x/team/pay.git' }] }
  it('matches empty query', () => expect(sessionMatches(s, '')).toBe(true))
  it('matches by title', () => expect(sessionMatches(s, 'billing')).toBe(true))
  it('matches by repo', () => expect(sessionMatches(s, 'pay')).toBe(true))
  it('matches by mode', () => expect(sessionMatches(s, 'autonomous')).toBe(true))
  it('matches by agent', () => expect(sessionMatches(s, 'codex')).toBe(true))
  it('matches by authentication label', () => expect(sessionMatches(s, 'api key')).toBe(true))
  it('matches Cursor agent', () => {
    expect(sessionMatches({ ...s, agent: 'Cursor', authMode: 'Subscription' }, 'cursor')).toBe(true)
  })
  it('no match', () => expect(sessionMatches(s, 'zzz')).toBe(false))
  // #601: the sanitised shape of a session shared with the caller.
  const shared = { title: 'Release checklist', repositoryUrls: ['https://example.com/team/widgets.git'], sharedBy: 'alice', sharedViaProject: 'Platform', accessRole: 'Viewer' }
  it('matches a shared session by repository', () => expect(sessionMatches(shared, 'widgets')).toBe(true))
  it('matches a shared session by who shared it', () => expect(sessionMatches(shared, 'alice')).toBe(true))
  it('matches a shared session by its project', () => expect(sessionMatches(shared, 'platform')).toBe(true))
})

import { initials } from './text.js'

describe('initials', () => {
  it('takes first letters of two words', () => expect(initials('Mira Berger')).toBe('MB'))
  it('splits usernames on separators', () => expect(initials('mira.berger')).toBe('MB'))
  it('single word gives one letter', () => expect(initials('dev')).toBe('D'))
  it('handles empty', () => expect(initials('')).toBe('?'))
})

import { sessionRepoUrl, sessionRepoUrls } from './text.js'

describe('sessionRepoUrls', () => {
  it('reads own and shared shapes without duplicates', () => {
    expect(sessionRepoUrls({ repoUrl: 'https://x/a.git', repos: [{ url: 'https://x/a.git' }, { url: 'https://x/b.git' }] })).toEqual(['https://x/a.git', 'https://x/b.git'])
    expect(sessionRepoUrl({ repositoryUrls: ['https://example.com/team/widgets.git'] })).toBe('https://example.com/team/widgets.git')
    expect(sessionRepoUrl({})).toBe('')
    expect(sessionRepoUrl(null)).toBe('')
  })
})
