// Writes a long synthetic provider transcript in the line shapes the pinned CLIs write, so the
// hub parses it exactly as a real one: Claude Code records (user / assistant with tool_use / user
// with tool_result and the duplicated toolUseResult) or Codex rollout records (session_meta,
// response_item messages and function calls, event_msg duplicates).
// Run: node generate.mjs <claude|codex> <turns> <out.jsonl>
import fs from 'node:fs'
const [provider, turnsArg, out] = process.argv.slice(2)
const turns = Number(turnsArg)
const fd = fs.openSync(out, 'w')
const filler = (n, seed) => {
  const words = ['const', 'value', 'return', 'session', 'history', 'await', 'function', 'result', 'error', 'transcript']
  let s = ''
  for (let i = 0; s.length < n; i++) s += words[(i * 7 + seed) % words.length] + (i % 12 === 11 ? '\n' : ' ')
  return s.slice(0, n)
}
const write = o => fs.writeSync(fd, JSON.stringify(o) + '\n')
const ts = i => new Date(Date.UTC(2026, 11, 1) + i * 1000).toISOString()
if (provider === 'codex') write({ timestamp: ts(0), type: 'session_meta', payload: { id: '0199a0b0-0000-7000-8000-000000000620', cwd: '/workspace/repo', cli_version: '0.166.0' } })
for (let t = 0; t < turns; t++) {
  const prompt = `Turn ${t}: please continue with step ${t} of the refactoring. ` + filler(300, t)
  if (provider === 'claude') {
    write({ type: 'user', uuid: `u${t}`, timestamp: ts(t), sessionId: 's620', cwd: '/workspace/repo', message: { role: 'user', content: prompt } })
    for (let k = 0; k < 6; k++) {
      const id = `toolu_${t}_${k}`
      write({ type: 'assistant', uuid: `a${t}_${k}`, timestamp: ts(t), message: { role: 'assistant', content: [{ type: 'tool_use', id, name: k % 2 ? 'Read' : 'Bash', input: { command: `cat src/file_${t}_${k}.js`, description: filler(200, k) } }] } })
      const output = filler(6000, t + k)
      write({ type: 'user', uuid: `r${t}_${k}`, timestamp: ts(t), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: output }] }, toolUseResult: { stdout: output, stderr: '', interrupted: false } })
    }
    write({ type: 'assistant', uuid: `f${t}`, timestamp: ts(t), message: { role: 'assistant', content: [{ type: 'text', text: `Done with step ${t}.\n\n` + filler(1500, t) }] } })
  } else {
    write({ timestamp: ts(t), type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: prompt }] } })
    write({ timestamp: ts(t), type: 'event_msg', payload: { type: 'user_message', message: prompt } })
    for (let k = 0; k < 6; k++) {
      const call = `call_${t}_${k}`
      write({ timestamp: ts(t), type: 'response_item', payload: { type: 'function_call', name: 'shell', arguments: JSON.stringify({ command: ['bash', '-lc', `cat src/file_${t}_${k}.js`] }), call_id: call } })
      const output = filler(6000, t + k)
      write({ timestamp: ts(t), type: 'response_item', payload: { type: 'function_call_output', call_id: call, output: JSON.stringify({ output, metadata: { exit_code: 0 } }) } })
      write({ timestamp: ts(t), type: 'event_msg', payload: { type: 'exec_command_end', call_id: call, stdout: output, exit_code: 0 } })
    }
    const answer = `Done with step ${t}.\n\n` + filler(1500, t)
    write({ timestamp: ts(t), type: 'response_item', payload: { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: answer }] } })
    write({ timestamp: ts(t), type: 'event_msg', payload: { type: 'agent_message', message: answer } })
  }
}
fs.closeSync(fd)
console.log(out, fs.statSync(out).size, 'bytes')
