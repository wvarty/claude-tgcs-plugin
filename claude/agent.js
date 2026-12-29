// The conversation: what the operator asks, what Claude answers and the tools it calls, until it has nothing more to call.
// The messages sent to the API only ever grow (what Claude thought is sent back as it came), and every tool call is answered,
// also when it was refused or stopped. `items` is the same as the operator reads it.
import { byName, definitions } from './tools.js'

const MOST = 60_000
/** A tool's result as Claude reads it: JSON, said to be cut where it is too long. */
// MAVLink's 64-bit fields (time_usec) come as BigInt, which JSON does not take
export const plain = (_, v) => (typeof v === 'bigint' ? (Number.isSafeInteger(Number(v)) ? Number(v) : String(v)) : v)
export const told = (value) => {
  const text = typeof value === 'string' ? value : JSON.stringify(value ?? null, plain)
  return text.length > MOST ? `${text.slice(0, MOST)}\n[cut: ${text.length - MOST} more characters. Ask for less at a time.]` : text
}
const message = (e) => (e instanceof Error ? e.message : String(e))

const defer = () => { let resolve; const promise = new Promise((r) => { resolve = r }); return { promise, resolve } }
const SAID = Symbol('said')

/**
 * `ask(messages)`: one request, answered with the API's message. `approve(item)`: the operator's yes or no to a tool that writes.
 * `changed()`: something in `items` is new. `host`: the plugin's.
 *
 * What the operator writes while it works is not kept for later: a call that waits for their yes is refused by it, and it goes to
 * Claude with the results of the calls it is on. Stopping ends the turn at once; an answer that comes after that is dropped.
 */
export function createAgent({ host, ask, approve, changed }) {
  const messages = [], items = [], pending = []
  const usage = { input: 0, output: 0 }
  let busy = false, controller = new AbortController(), wake = defer()
  const add = (item) => { items.push(item); changed(); return item }
  /** what happened in the app since the last message, told to Claude with the next one and not before */
  const context = []
  const drain = () => [...context.splice(0), ...pending.splice(0)].map((text) => ({ type: 'text', text }))
  const stopped = () => new Promise((resolve) => { controller.signal.addEventListener('abort', () => { resolve(undefined) }, { once: true }) })

  /** One tool call: refused, or run once, and what came of it. */
  const call = async (block) => {
    const tool = byName.get(block.name), input = block.input ?? {}, stop = controller.signal
    const item = add({ kind: 'tool', id: block.id, name: block.name, input, state: 'run', writes: tool?.ask === true, summary: tool?.describe?.(input) })
    const done = (state, result, error = false) => {
      Object.assign(item, { state, result })
      changed()
      return { type: 'tool_result', tool_use_id: block.id, content: told(result), ...(error && { is_error: true }) }
    }
    const instead = () => done('denied', 'Not run: the operator wrote a message instead of allowing this. It follows; answer it before proposing this again.', true)
    if (!tool) return done('error', `There is no tool named ${block.name}`, true)
    if (stop.aborted) return done('denied', 'The operator stopped the conversation before this ran.', true)
    if (tool.ask) {
      if (pending.length) return instead()
      item.state = 'ask'
      changed()
      const yes = await Promise.race([approve(item), wake.promise, stopped()])
      if (yes === SAID) return instead()
      if (yes !== true || stop.aborted) return done('denied', stop.aborted ? 'The operator stopped the conversation before this ran.' : 'The operator refused this. Do not try it again unless they ask for it.', true)
      item.state = 'run'
      changed()
    }
    try {
      return done('done', await tool.run(host, input, stop))
    } catch (e) {
      // told as it is, and not tried again here: whether to is the operator's and Claude's to settle
      return done('error', message(e), true)
    }
  }
  /** What reads may run together; what writes goes one at a time, in Claude's order. */
  const run = async (blocks) => {
    const results = new Map()
    await Promise.all(blocks.filter((b) => !byName.get(b.name)?.ask).map(async (b) => { results.set(b.id, await call(b)) }))
    for (const b of blocks) if (!results.has(b.id)) results.set(b.id, await call(b))
    return blocks.map((b) => results.get(b.id))
  }
  // The answer as it is written: one item that grows, shown at most a dozen times a second, and gone as the whole answer is there.
  let live, due
  const typing = (text) => {
    if (!text.trim()) return
    if (!live) { live = { kind: 'text', text, live: true }; items.push(live) } else live.text = text
    due ??= setTimeout(() => { due = undefined; changed() }, 80)
  }
  const typed = () => {
    clearTimeout(due)
    due = undefined
    if (live) items.splice(items.indexOf(live), 1)
    live = undefined
  }
  const turn = async () => {
    const stop = controller.signal
    messages.push({ role: 'user', content: drain() })
    for (let round = 0; round < 60 && !stop.aborted; round++) {
      const asking = ask(messages, typing, stop)
      // one that is given up ends with an error nobody waits for
      asking.catch(() => undefined)
      const answer = await Promise.race([asking, stopped()]).finally(typed)
      if (stop.aborted || !answer) break
      usage.input += (answer.usage?.input_tokens ?? 0) + (answer.usage?.cache_read_input_tokens ?? 0) + (answer.usage?.cache_creation_input_tokens ?? 0)
      usage.output += answer.usage?.output_tokens ?? 0
      messages.push({ role: 'assistant', content: answer.content })
      for (const b of answer.content) if (b.type === 'text' && b.text.trim()) add({ kind: 'text', text: b.text })
      if (answer.stop_reason === 'tool_use') {
        // every call is answered, also when stopped; what the operator wrote meanwhile goes after the results
        const results = await run(answer.content.filter((b) => b.type === 'tool_use'))
        messages.push({ role: 'user', content: [...results, ...drain()] })
        continue
      }
      if (answer.stop_reason === 'pause_turn') continue
      if (answer.stop_reason === 'refusal') add({ kind: 'note', tone: 'bad', text: `Claude declined this request${answer.stop_details?.explanation ? `: ${answer.stop_details.explanation}` : '.'}` })
      else if (answer.stop_reason === 'max_tokens') add({ kind: 'note', tone: 'caution', text: 'The answer was cut at its length limit. Ask it to continue.' })
      return
    }
    if (!stop.aborted) return
    // what was written and not yet sent stays in the conversation, for when they next ask
    const rest = drain()
    if (rest.length) messages.push({ role: 'user', content: rest })
    add({ kind: 'note', tone: 'caution', text: 'Stopped.' })
  }
  const work = async () => {
    if (busy) return
    busy = true
    while (pending.length) {
      controller = new AbortController()
      try { await turn() } catch (e) { add({ kind: 'note', tone: 'bad', text: message(e) }) }
    }
    busy = false
    changed()
  }
  const agent = {
    items, usage, definitions,
    get busy() { return busy },
    send(text) {
      add({ kind: 'user', text })
      pending.push(text)
      wake.resolve(SAID)
      wake = defer()
      void work()
    },
    /** Something the operator did in the app: shown in the chat, and sent with their next message. Asks Claude nothing by itself. */
    note(shown, told) {
      if (context.at(-1) === told) return
      context.push(told)
      if (context.length > 20) context.shift()
      add({ kind: 'note', text: shown })
    },
    halt() { if (busy) { controller.abort(); changed() } },
    clear() { pending.length = 0; context.length = 0; agent.halt(); messages.length = 0; items.length = 0; usage.input = usage.output = 0; changed() },
  }
  return agent
}
