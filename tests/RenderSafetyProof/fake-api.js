// Stands in for frontend/src/api.js so the real components render in the browser without a
// backend. Every payload enters through the same props/fetch results the backend would supply.
export const state = { transcript: '', files: new Map(), wsData: '' }
const noop = async () => null
export const api = new Proxy({
  getTranscript: async () => state.transcript,
  issueSessionFileStream: async () => ({ url: '' })
}, { get: (target, key) => target[key] ?? noop })
export const auth = {}
export const config = {}
export const getSessionFileContent = async (_s, id) => state.files.get(id)
export const getSharedSessionFileContent = async (_t, id) => state.files.get(id)
export const sharedSessionFileContentUrl = () => ''
export const getSharedTranscript = async () => state.transcript
export const getSharedConversation = noop
export const getSharedSession = noop
export const getSharedWorkspaceDiff = noop
export const terminalUrl = async () => 'ws://render-safety.invalid/terminal'
export const sharedTerminalUrl = () => 'ws://render-safety.invalid/terminal'
export const shellUrl = async () => 'ws://render-safety.invalid/shell'
export const browserUrl = async () => ''
export const sharedBrowserUrl = () => ''
