// Speech to text, on this computer: the app records (host.audio), and a Whisper model in a worker of the plugin's own writes down
// what was said. Nothing of the sound leaves the computer, and the model is among the plugin's files: nothing is fetched.
export const MODEL = 'Xenova/whisper-base.en'
/** What Whisper writes for a silence or a noise, which is no message: "[BLANK_AUDIO]", "(wind blowing)", and the like. */
export const spoken = (text) => String(text ?? '').replace(/\[[^\]]*\]|\([^)]*\)/g, ' ').replace(/\s+/g, ' ').trim()
const SHORTEST = 16000 * 0.3
const HOLD = 'Hold the microphone while you speak'
/** Whisper writes words for a silence too ("you", "Thank you."): what never rose above this is not given to it. */
const QUIET = 0.01
const silent = (samples) => { for (const v of samples) if (v > QUIET || v < -QUIET) return false; return true }
const words = (e) => (e instanceof Error ? e.message : String(e))

/**
 * `heard(text)`: what was said, once it is written down. `changed()`: `state` or `said` is another.
 * state: idle, starting (the microphone is asked for), listening, writing (the model works).
 */
export function createVoice({ host, heard, changed, makeWorker = () => new Worker(new URL('./stt-worker.js', import.meta.url), { type: 'module' }) }) {
  let state = 'idle', said = '', recording, worker, next = 0
  const waiting = new Map()
  const set = (to, text = '') => { state = to; said = text; changed() }
  const lost = (why) => { for (const w of waiting.values()) w.reject(new Error(why)); waiting.clear(); worker?.terminate?.(); worker = undefined }
  function start() {
    if (worker) return
    const w = worker = makeWorker()
    w.onmessage = ({ data: m }) => {
      if (m.t === 'text') { waiting.get(m.id)?.resolve(m.text); waiting.delete(m.id) }
      else if (m.t === 'failed') { if (m.id === undefined) lost(m.error); else { waiting.get(m.id)?.reject(new Error(m.error)); waiting.delete(m.id) } }
    }
    w.onerror = (e) => { lost(e?.message || 'The speech model could not be started') }
    w.postMessage({ t: 'load', model: MODEL })
  }
  const write = (samples) => new Promise((resolve, reject) => {
    const id = ++next
    waiting.set(id, { resolve, reject })
    worker.postMessage({ t: 'write', id, samples }, [samples.buffer])
  })
  /** the button is held: a release that comes before the microphone is there gives it up */
  let holding = false
  return {
    get state() { return state },
    get said() { return said },
    /** The microphone's button goes down: listens for as long as it is held. */
    async hold() {
      if (state !== 'idle') return
      holding = true
      set('starting', 'Starting the microphone')
      try {
        // the model is made ready while the person speaks
        start()
        const r = await host.audio.record()
        if (!holding) { void r.cancel().catch(() => undefined); return set('idle', HOLD) }
        recording = r
        set('listening', 'Listening. Release to send.')
      } catch (e) {
        holding = false
        set('idle', words(e))
      }
    },
    /** The button is let go: what was said is written down and sent. */
    async release() {
      holding = false
      if (state !== 'listening') return
      const r = recording
      recording = undefined
      set('writing', 'Writing down what you said')
      try {
        const samples = await r.stop()
        if (samples.length < SHORTEST) return set('idle', HOLD)
        if (silent(samples)) return set('idle', 'Nothing was heard')
        const text = spoken(await write(samples))
        if (!text) return set('idle', 'Nothing was heard')
        set('idle')
        heard(text)
      } catch (e) {
        set('idle', words(e))
      }
    },
    /** Ends listening, and keeps nothing of it. */
    cancel() {
      holding = false
      const r = recording
      recording = undefined
      if (r) void r.cancel().catch(() => undefined)
      if (state === 'listening' || state === 'starting') set('idle')
    },
  }
}
