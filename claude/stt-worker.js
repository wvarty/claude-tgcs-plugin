// The worker that writes down what was said: Whisper by transformers.js (vendor/, Apache-2.0), as WebAssembly on one thread.
// The model is among the plugin's own files (vendor/models): nothing is fetched from anywhere else.
// A worker of its own, since the model keeps its thread busy for seconds, and the app ends a plugin that does not answer.
let model

async function load(name) {
  const { pipeline, env } = await import('./vendor/transformers.min.js')
  env.allowLocalModels = true
  env.allowRemoteModels = false
  env.localModelPath = new URL('./vendor/models/', import.meta.url).href
  env.backends.onnx.wasm.wasmPaths = new URL('./vendor/', import.meta.url).href
  env.backends.onnx.wasm.numThreads = 1
  const asr = await pipeline('automatic-speech-recognition', name, { dtype: 'q8', device: 'wasm' })
  postMessage({ t: 'ready' })
  return asr
}

onmessage = ({ data: m }) => {
  if (m.t === 'load') {
    model ??= load(m.model)
    model.catch((e) => { model = undefined; postMessage({ t: 'failed', error: `The speech model could not be loaded: ${e?.message ?? e}` }) })
  } else if (m.t === 'write') {
    void (async () => {
      try {
        if (!model) throw new Error('The speech model is not loaded')
        const asr = await model
        const out = await asr(m.samples, { chunk_length_s: 30, stride_length_s: 5 })
        postMessage({ t: 'text', id: m.id, text: Array.isArray(out) ? out.map((o) => o.text).join(' ') : out.text })
      } catch (e) {
        postMessage({ t: 'failed', id: m.id, error: `What you said could not be written down: ${e?.message ?? e}` })
      }
    })()
  }
}
