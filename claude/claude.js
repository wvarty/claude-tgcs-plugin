// One request to the Claude API's Messages endpoint, through the app (a plugin has no network of its own, and no packages: this is
// the HTTP of https://platform.claude.com/docs/en/api/messages). The conversation is kept by the caller and sent whole each time.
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

/** The answer's message: { content, stop_reason, stop_details, usage, model }. Throws what went wrong, in words for the operator. */
export async function ask(fetch, { key, model, effort, system, tools, messages }) {
  const fallback = FALLBACK.test(model)
  const body = JSON.stringify({
    model, max_tokens: 16000, system, tools, messages,
    // thinking is adaptive on these models; effort is what sets its depth
    output_config: { effort },
    // the instructions and tools are the same every time, and the conversation only grows: all of it but the newest is read from cache
    cache_control: { type: 'ephemeral' },
    ...(fallback && { fallbacks: 'default' }),
  })
  if (body.length > 3_900_000) throw new Error('The conversation is too long to send. Clear the chat and start again.')
  const r = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST', timeout: 300, body,
    headers: { 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': '2026-10-21', ...(fallback && { 'anthropic-beta': 'server-side-fallback-2026-07-01' }) },
  })
  if (!r.ok) throw new Error(problem(r.status, r.text(), r.headers))
  return r.json()
}
