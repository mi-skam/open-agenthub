// The server's own sentence from an { error } body, for messages a person has to act on
// (e.g. "This would leave no admin"); anything else falls back to the raw "status body"
// that api.js puts into the Error.
export function errorText(e) {
  const raw = String(e?.message ?? e)
  const match = /^\d{3} (.*)$/s.exec(raw)
  try { return JSON.parse(match[1]).error || raw } catch { return raw }
}

const MAX_ERROR_LENGTH = 300

// A sentence for a toast (#603). errorText() hands back the raw "status body" whenever the body
// is not an { error } object, and a proxy in front of a restarting backend answers with a whole
// HTML page, which then ended up on screen. This keeps the server's own sentence where there is
// one and otherwise says what happened in words, with the status for a bug report.
export function readableError(e) {
  const raw = String(e?.message ?? e ?? '')
  if (e?.name === 'TypeError' || /^(Failed to fetch|NetworkError|Load failed)/i.test(raw)) {
    return 'The server cannot be reached. Check your connection; the page keeps trying.'
  }
  const match = /^(\d{3}) ?(.*)$/s.exec(raw)
  const status = Number(e?.status) || (match ? Number(match[1]) : 0)
  const body = match ? match[2].trim() : raw.trim()
  let sentence = ''
  try { sentence = String(JSON.parse(body)?.error || '') } catch { /* not JSON */ }
  if (!sentence && status === 401) sentence = 'Your sign-in has expired. Sign in again.'
  if (!sentence && [502, 503, 504].includes(status)) sentence = `The server is not responding right now (HTTP ${status}). The page keeps trying.`
  if (!sentence && status && (!body || body.startsWith('<') || body.startsWith('{'))) sentence = `The request failed (HTTP ${status}).`
  if (!sentence) sentence = body || 'Something went wrong.'
  return sentence.length > MAX_ERROR_LENGTH ? sentence.slice(0, MAX_ERROR_LENGTH - 1) + '…' : sentence
}
