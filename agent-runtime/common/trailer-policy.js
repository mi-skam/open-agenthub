'use strict';

// Avoid putting callback credentials in command arguments. A missing or older hub
// must leave Git usable and must never be treated as consent to add a trailer.
fetch(process.env.AGENTHUB_CALLBACK_URL + '/commit-trailer', {
  headers: { 'X-Agent-Token': process.env.AGENTHUB_CALLBACK_TOKEN },
  signal: AbortSignal.timeout(2000),
  redirect: 'error'
}).then(async response => {
  if (response.ok && await response.text() === '1') process.stdout.write('1');
}).catch(() => {});
