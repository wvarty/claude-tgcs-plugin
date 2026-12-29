// One request to the Claude API's Messages endpoint, through the app (a plugin has no packages: this is the HTTP of
// https://platform.claude.com/docs/en/api/messages), answered as a stream of events so that the text shows as it is written.
// The conversation is kept by the caller and sent whole each time.
export const MODELS = [['claude-opus-5-6', 'Claude Opus 5.6'], ['claude-sonnet-5-6', 'Claude Sonnet 5.6'], ['claude-haiku-5-5', 'Claude Haiku 5.5'], ['claude-fable-5-2', 'Claude Fable 5.2']]
export const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max']
// a request the model's safeguards decline is answered by another model in the same call; Haiku has no such fallback
const FALLBACK = /^claude-(opus|sonnet|fable)-/

const problem = (status, body, headers) => {
  let said
  try { said = JSON.parse(body).error?.message } catch { /* not JSON */ }
  if (status === 401) return 'The API key was refused. Check it in the settings.'
  if (status === 429) return `Rate limited${headers['retry-after'] ? `: try again in ${headers['retry-after']} s` : ''}. ${said ?? ''}`
  if (status === 529 || status >= 500) return `The Claude API is overloaded or failed (${status}). Try again. ${said ?? ''}`
  return `The Claude API refused the request (${status}): ${said ?? body.slice(0, 300)}`
}

const textOf = async (body) => {
  let text = ''
  const decoder = new TextDecoder()
  for (const reader = body.getReader(); ;) {
    const { done, value } = await reader.read()
    if (done) return text + decoder.decode()
    text += decoder.decode(value, { stream: true })
  }
}
/** The events of a streamed answer (server-sent events), each as the object its `data:` line holds. */
export async function* events(body) {
  const decoder = new TextDecoder(), reader = body.getReader()
  let kept = ''
  const of = (block) => {
    const data = block.split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trimStart()).join('\n')
    if (!data) return undefined
    try { return JSON.parse(data) } catch { return undefined }
  }
  for (;;) {
    const { done, value } = await reader.read()
    kept += (done ? decoder.decode() : decoder.decode(value, { stream: true })).replaceAll('\r\n', '\n')
    for (let end = kept.indexOf('\n\n'); end >= 0; end = kept.indexOf('\n\n')) {
      const e = of(kept.slice(0, end))
      kept = kept.slice(end + 2)
      if (e) yield e
    }
    if (done) { const e = of(kept); if (e) yield e; return }
  }
}
/**
 * The message a stream of events makes: what `content`, `stop_reason`, `stop_details`, `usage` and `model` would be without streaming.
 * `onText(text)`: the answer's text as far as it has come.
 */
export async function message(stream, onText = () => undefined) {
  let m
  const json = new Map()
  const said = () => m.content.filter((b) => b?.type === 'text').map((b) => b.text).join('\n\n')
  for await (const e of stream) {
    if (e.type === 'message_start') m = { ...e.message, content: [...(e.message.content ?? [])] }
    else if (e.type === 'error') throw new Error(`The Claude API failed while answering: ${e.error?.message ?? e.error?.type ?? 'unknown error'}`)
    else if (!m) continue
    else if (e.type === 'content_block_start') { m.content[e.index] = { ...e.content_block }; if (e.content_block.type === 'tool_use') json.set(e.index, '') }
    else if (e.type === 'content_block_delta') {
      const b = m.content[e.index], d = e.delta
      if (!b) continue
      if (d.type === 'text_delta') { b.text = (b.text ?? '') + d.text; onText(said()) }
      else if (d.type === 'input_json_delta') json.set(e.index, (json.get(e.index) ?? '') + d.partial_json)
      else if (d.type === 'thinking_delta') b.thinking = (b.thinking ?? '') + d.thinking
      else if (d.type === 'signature_delta') b.signature = d.signature
    } else if (e.type === 'content_block_stop') {
      // a tool's input comes as the text of its JSON, whole only now
      if (json.has(e.index)) { m.content[e.index].input = json.get(e.index) ? JSON.parse(json.get(e.index)) : {}; json.delete(e.index) }
    } else if (e.type === 'message_delta') { Object.assign(m, e.delta); m.usage = { ...m.usage, ...e.usage } }
  }
  if (!m) throw new Error('The Claude API sent no answer. Try again.')
  if (json.size) throw new Error('The answer broke off in the middle. Try again.')
  m.content = m.content.filter(Boolean)
  return m
}

/**
 * The answer's message: { content, stop_reason, stop_details, usage, model }, read as it comes. `stream`: the host's (`host.net.stream`).
 * `onText(text)`: the answer's text so far. `signal`: gives the request up. Throws what went wrong, in words for the operator.
 */
export async function ask(stream, { key, model, effort, system, tools, messages, onText, signal }) {
  const fallback = FALLBACK.test(model)
  const body = JSON.stringify({
    model, max_tokens: 16000, system, tools, messages, stream: true,
    // thinking is adaptive on these models; effort is what sets its depth
    output_config: { effort },
    // the instructions and tools are the same every time, and the conversation only grows: all of it but the newest is read from cache
    cache_control: { type: 'ephemeral' },
    ...(fallback && { fallbacks: 'default' }),
  })
  if (body.length > 3_900_000) throw new Error('The conversation is too long to send. Clear the chat and start again.')
  const r = await stream('https://api.anthropic.com/v1/messages', {
    // the wait is for the answer to begin: it then comes for as long as it takes
    method: 'POST', timeout: 300, body,
    headers: { 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': '2026-10-21', ...(fallback && { 'anthropic-beta': 'server-side-fallback-2026-07-01' }) },
  })
  const giveUp = () => { r.cancel?.() }
  if (signal?.aborted) giveUp()
  signal?.addEventListener('abort', giveUp, { once: true })
  try {
    if (!r.ok) throw new Error(problem(r.status, await textOf(r.body), r.headers))
    return await message(events(r.body), onText)
  } finally {
    signal?.removeEventListener('abort', giveUp)
  }
}
