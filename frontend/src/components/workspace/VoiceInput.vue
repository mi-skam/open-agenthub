<script setup>
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { api } from '../../api.js'

const props = defineProps({ mode: { type: String, required: true } })
const browser = props.mode === 'browser'
const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition
const notice = browser
  ? "Audio is processed by your browser's speech service and may be sent to the browser vendor’s servers outside this hub. Start dictation?"
  : 'Your recording goes through this hub to the transcription service chosen by your administrator. It may be external. Review the text before sending. Start recording?'
const emit = defineEmits(['busy', 'transcript'])
const mime = navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== 'undefined' &&
  ['audio/webm', 'audio/mp4', 'audio/ogg'].find(type => MediaRecorder.isTypeSupported?.(type))
const supported = browser ? window.isSecureContext && !!Recognition : !!mime
const state = ref('idle')
const message = ref('')
const label = computed(() => {
  if (!supported && browser) return 'Browser speech recognition requires HTTPS and a supported browser.'
  if (!supported) return 'Dictation requires HTTPS and a browser with microphone recording support.'
  if (state.value === 'recording') return 'Stop dictation and transcribe'
  if (state.value !== 'idle') return 'Cancel dictation'
  return 'Dictate message'
})
let current
function consent() {
  // A hub notice must never count as consent to send audio to the browser vendor.
  const key = 'agenthub.dictationNotice.' + props.mode
  try { if (sessionStorage.getItem(key) === 'accepted') return true } catch {}
  if (!window.confirm(notice)) return false
  try { sessionStorage.setItem(key, 'accepted') } catch {}
  return true
}

function release(stream) {
  stream?.getTracks().forEach(track => track.stop())
}
function cancel() {
  const run = current
  current = null
  run?.controller.abort()
  run?.recognition?.abort()
  clearTimeout(run?.timer)
  release(run?.stream)
  state.value = 'idle'
  message.value = ''
  emit('busy', false)
}
function fail(run, reason) {
  if (current !== run) return
  cancel()
  message.value = reason
}
function stop() {
  state.value = 'transcribing'
  message.value = 'Transcribing…'
  clearTimeout(current.timer)
  if (current.recognition) {
    const run = current
    run.timer = setTimeout(() => fail(run, 'Speech recognition timed out.'), 15000)
    run.recognition.stop()
    return
  }
  if (current.recorder.state !== 'inactive') current.recorder.stop()
  release(current.stream)
}
function recognize(run) {
  const recognition = run.recognition = new Recognition()
  recognition.lang = navigator.language
  run.timer = setTimeout(() => fail(run, 'Speech recognition did not start. Try again.'), 30000)
  recognition.onstart = () => {
    if (current !== run) return
    clearTimeout(run.timer)
    state.value = 'recording'
    message.value = 'Listening… Pause to finish or press the microphone.'
    run.timer = setTimeout(stop, 45000)
  }
  recognition.onresult = event => {
    if (current !== run) return
    const words = Array.from(event.results).filter(result => result.isFinal)
      .map(result => result[0].transcript).join(' ').trim()
    if (!words) return
    cancel()
    emit('transcript', words)
  }
  recognition.onerror = () => fail(run, 'Speech recognition failed. Check microphone permission or type your message.')
  recognition.onend = () => fail(run, 'No speech detected. Try again.')
  recognition.start()
}
async function toggle() {
  if (state.value === 'recording') return stop()
  if (current) return cancel()
  if (!consent()) return
  const run = current = { controller: new AbortController() }
  state.value = 'requesting'
  message.value = 'Waiting for microphone permission…'
  emit('busy', true)
  try {
    if (browser) return recognize(run)
    run.stream = await navigator.mediaDevices.getUserMedia({ audio: true })
    // Permission may arrive after switching sessions or cancelling the prompt.
    if (current !== run) return release(run.stream)
    const recorder = run.recorder = new MediaRecorder(run.stream, { mimeType: mime, audioBitsPerSecond: 64000 })
    const chunks = []
    recorder.ondataavailable = event => chunks.push(event.data)
    recorder.onerror = () => fail(run, 'Recording failed. Check your microphone.')
    recorder.onstop = async () => {
      if (current !== run) return
      if (state.value !== 'transcribing') return fail(run, 'Recording interrupted. Try again.')
      const audio = new Blob(chunks, { type: mime })
      if (!audio.size || audio.size > 1048576) return fail(run, 'Try recording a shorter phrase.')
      try {
        const words = (await api.transcribe(audio, run.controller.signal)).trim()
        if (current !== run) return
        if (!words) return fail(run, 'No speech detected. Try again.')
        cancel()
        emit('transcript', words)
      } catch { fail(run, 'Transcription failed. Try again or type your message.') }
    }
    recorder.start()
    state.value = 'recording'
    message.value = 'Recording up to 45 seconds. Press the microphone to finish.'
    run.timer = setTimeout(stop, 45000)
  } catch { fail(run, 'Microphone unavailable. Check your browser permissions.') }
}
function hide() {
  if (document.hidden) cancel()
}
onMounted(() => document.addEventListener('visibilitychange', hide))
onBeforeUnmount(() => {
  document.removeEventListener('visibilitychange', hide)
  cancel()
})
</script>
<template>
  <button type="button" class="voice-input" :disabled="!supported" :aria-label="label" :title="label"
    :class="{ recording: state === 'recording' }" @click="toggle" @keydown.esc.prevent="cancel">
    <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
      <rect x="9" y="2" width="6" height="12" rx="3" />
      <path d="M5 10v1a7 7 0 0 0 14 0v-1M12 18v4M8 22h8" />
    </svg>
  </button>
  <button v-if="state === 'recording'" type="button" @click="cancel">Discard</button>
  <span role="status">{{ supported ? message : label }}</span>
</template>
<style scoped>
.voice-input { display: grid; place-items: center; min-width: 36px; min-height: 36px; padding: 5px; }
.recording { color: var(--danger, var(--danger-strong)); border-color: currentColor; }
span:empty { display: none; }
@media (pointer: coarse) { .voice-input { min-width: 44px; min-height: 44px; } }
</style>
