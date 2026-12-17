import { describe, expect, it } from 'vitest'
import { groupLabel, groupName, isAgentHubGroup } from './groups.js'

describe('group keys', () => {
  it('tells the two "finance" groups apart', () => {
    expect(groupLabel('agenthub:finance')).toBe('finance · AgentHub')
    expect(groupLabel('finance')).toBe('finance · identity provider')
    expect(groupName('agenthub:team/sub')).toBe('team/sub')
    expect(isAgentHubGroup('finance')).toBe(false)
  })
})
