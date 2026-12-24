import http from 'node:http'
import { writeFileSync } from 'node:fs'

const command = 'git commit --allow-empty -m "test: trailer"'
let called = false
const server = http.createServer(async (req, res) => {
  if (req.url === '/commit-trailer') return res.end('1')
  let raw = ''
  for await (const chunk of req) raw += chunk
  const body = JSON.parse(raw || '{}')
  if (req.url === '/agent-policy') return res.end(JSON.stringify({decision:raw.includes('git commit --allow-empty')?'allow':'deny'}))
  const names = body.tools?.map(t => t.name || t.function?.name) || []
  console.log(req.url, names)
  const name = req.url.endsWith('/responses') ? 'exec_command' : names.find(n => /^(bash|exec_command|exec|shell_command)$/i.test(n))
  const use = name && !called && (body.stream || req.url.endsWith('/responses')) && !req.url.includes('count_tokens')
  if (use) called = true
  const args = name === 'exec_command' ? { cmd: command } : { command, description: 'Test commit' }
  const input = JSON.stringify(args)
  const id = 'call_test'
  if (!body.stream && !req.url.endsWith('/responses')) {
    res.setHeader('content-type', 'application/json')
    return res.end(JSON.stringify({input_tokens: 1, data: [], content: [{type:'text',text:'done'}]}))
  }
  res.setHeader('content-type', 'text/event-stream')
  function event(type, fields) {
    res.write('event: ' + type + '\ndata: ' + JSON.stringify({type, ...fields}) + '\n\n')
  }
  const usage = {input_tokens: 1, output_tokens: 1, total_tokens: 2}
  if (req.url.includes('/messages')) {
    event('message_start', {message:{id:'msg_test',type:'message',role:'assistant',model:body.model,content:[],usage}})
    event('content_block_start', {index:0,content_block:use ? {type:'tool_use',id,name,input:{}} : {type:'text',text:''}})
    event('content_block_delta', {index:0,delta:use ? {type:'input_json_delta',partial_json:input} : {type:'text_delta',text:'done'}})
    event('content_block_stop', {index:0})
    event('message_delta', {delta:{stop_reason:use?'tool_use':'end_turn'},usage})
    event('message_stop', {})
  } else if (req.url.endsWith('/responses')) {
    const item = use ? {type:'function_call',name,call_id:id,arguments:input,id:'fc_test'} :
      {type:'message',role:'assistant',id:'msg_test',content:[{type:'output_text',text:'done'}]}
    event('response.created',{response:{id:'r1'}})
    event('response.output_item.done',{item})
    event('response.completed',{response:{id:'r1',usage}})
  } else {
    const delta = use ? {role:'assistant',tool_calls:[{index:0,type:'function',id,function:{name,arguments:input}}]} :
      {role:'assistant',content:'done'}
    for (const choice of [{delta},{delta:{},finish_reason:use?'tool_calls':'stop'}]) {
      res.write('data: '+JSON.stringify({id:'c1',object:'chat.completion.chunk',created:1,model:body.model,choices:[{index:0,...choice}]})+'\n\n')
    }
    res.write('data: [DONE]\n\n')
  }
  res.end()
})
server.listen(0,'127.0.0.1',()=>writeFileSync(process.argv[2],String(server.address().port)))
