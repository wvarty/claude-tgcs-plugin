import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createAgent, told } from '../claude/agent.js'
import { ask, events, message } from '../claude/claude.js'
import { byName, definitions, mapEvents, summary, TOOLS } from '../claude/tools.js'
import { chat, marked, micPatch, page, tabPage } from '../claude/view.js'
import { createVoice, spoken } from '../claude/voice.js'
import plugin from '../claude/index.js'

const text = (t) => ({ content: [{ type: 'text', text: t }], stop_reason: 'end_turn', usage: { input_tokens: 10, output_tokens: 5 } })
const uses = (...calls) => ({ content: calls.map(([name, input], i) => ({ type: 'tool_use', id: `t${i}${name}`, name, input })), stop_reason: 'tool_use', usage: {} })
/** A body that gives `texts` one after another, as a server does. */
const body = (...texts) => new ReadableStream({ start(c) { for (const t of texts) c.enqueue(new TextEncoder().encode(t)); c.close() } })
const event = (e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`
/** A message as the events the API streams it in: its text in two parts, a tool's input as the text of its JSON. */
const streamed = (m) => [
  { type: 'message_start', message: { id: 'msg_1', role: 'assistant', model: 'claude-opus-5-6', content: [], stop_reason: null, usage: { input_tokens: m.usage?.input_tokens ?? 0, output_tokens: 1 } } },
  ...m.content.flatMap((b, index) => {
    const half = Math.ceil((b.text ?? '').length / 2), input = JSON.stringify(b.input ?? {})
    return [
      { type: 'content_block_start', index, content_block: b.type === 'text' ? { type: 'text', text: '' } : b.type === 'tool_use' ? { ...b, input: {} } : { ...b, thinking: '', signature: '' } },
      ...(b.type === 'text' ? [b.text.slice(0, half), b.text.slice(half)].filter(Boolean).map((text) => ({ type: 'content_block_delta', index, delta: { type: 'text_delta', text } }))
        : b.type === 'tool_use' ? [input.slice(0, 5), input.slice(5)].filter(Boolean).map((partial_json) => ({ type: 'content_block_delta', index, delta: { type: 'input_json_delta', partial_json } }))
          : [{ type: 'content_block_delta', index, delta: { type: 'thinking_delta', thinking: b.thinking } }, { type: 'content_block_delta', index, delta: { type: 'signature_delta', signature: b.signature } }]),
      { type: 'ping' },
      { type: 'content_block_stop', index },
    ]
  }),
  { type: 'message_delta', delta: { stop_reason: m.stop_reason, ...(m.stop_details && { stop_details: m.stop_details }) }, usage: { output_tokens: m.usage?.output_tokens ?? 0 } },
  { type: 'message_stop' },
]
const settle = async (agent) => { while (agent.busy) await new Promise((r) => setTimeout(r, 5)) }
/** A host whose parameters are `params`, which notes what was written. */
const fakeHost = (params = {}) => {
  const wrote = []
  return { wrote, vehicle: { key: 'v1' }, vehicles: [{ key: 'v1' }], cs: { mode: 'Loiter', roll: 1.5 },
    params: { get: async (n) => params[n], set: async (n, v) => { wrote.push([n, v]); params[n] = v } },
    mavlink: { setMode: async (mode) => ({ outcome: 'rejected', result: 4, text: `${mode} refused` }) },
    plan: { set: async (items) => { wrote.push(['plan', items.length]) } }, mission: { write: async () => { throw new Error('The vehicle refused item 2') } } }
}
const run = async (answers, { approve = async () => true, host = fakeHost() } = {}) => {
  const sent = []
  const agent = createAgent({ host, approve, changed() {}, ask: async (messages) => { sent.push(structuredClone(messages)); return answers.shift() } })
  return { agent, sent, host }
}

test('a write waits for the operator, runs once when allowed, and Claude is told what the vehicle has', async () => {
  const asked = []
  const { agent, sent, host } = await run([uses(['set_param', { name: 'ATC_RAT_RLL_P', value: 0.15, reason: 'slow response' }]), text('Done')],
    { host: fakeHost({ ATC_RAT_RLL_P: 0.135 }), approve: async (item) => { asked.push(item.summary); return true } })
  agent.send('raise roll P'); await settle(agent)
  assert.deepEqual(asked, ['Set ATC_RAT_RLL_P = 0.15'])
  assert.deepEqual(host.wrote, [['ATC_RAT_RLL_P', 0.15]])
  const result = sent[1].at(-1).content[0]
  assert.equal(result.type, 'tool_result'); assert.equal(result.tool_use_id, 't0set_param')
  assert.deepEqual(JSON.parse(result.content), { name: 'ATC_RAT_RLL_P', previous: 0.135, requested: 0.15, now: 0.15 })
  assert.deepEqual(agent.items.map((i) => i.kind), ['user', 'tool', 'text'])
})
test('a write that is refused is not run, and Claude is told so', async () => {
  const { agent, sent, host } = await run([uses(['set_param', { name: 'A', value: 1, reason: 'r' }]), text('ok')], { approve: async () => false })
  agent.send('x'); await settle(agent)
  assert.deepEqual(host.wrote, [])
  assert.equal(sent[1].at(-1).content[0].is_error, true)
  assert.equal(agent.items[1].state, 'denied')
})
test('every call of one answer is answered in one message, reads without asking, a failure as it was', async () => {
  let asks = 0
  const { agent, sent } = await run([uses(['get_params', { names: ['A', 'B'] }], ['write_vehicle_mission', { items: [{ command: 16, lat: 1, lng: 2, alt: 30 }], reason: 'r' }], ['nope', {}]), text('ok')],
    { host: fakeHost({ A: 3 }), approve: async () => { asks++; return true } })
  agent.send('x'); await settle(agent)
  const results = sent[1].at(-1).content
  assert.deepEqual(results.map((r) => r.tool_use_id), ['t0get_params', 't1write_vehicle_mission', 't2nope'])
  assert.equal(asks, 1)
  assert.deepEqual(JSON.parse(results[0].content), { A: 3, B: null })
  assert.match(results[1].content, /refused item 2/); assert.equal(results[1].is_error, true)
  assert.equal(results[2].is_error, true)
})
test('the vehicle’s answer to a mode change goes back as it came', async () => {
  const { agent, sent } = await run([uses(['set_mode', { mode: 'Auto', reason: 'r' }]), text('ok')])
  agent.send('x'); await settle(agent)
  assert.equal(JSON.parse(sent[1].at(-1).content[0].content).outcome, 'rejected')
})
test('what Claude answered is sent back whole, and the conversation only grows', async () => {
  const first = { content: [{ type: 'thinking', thinking: '', signature: 's' }, { type: 'text', text: 'hi' }], stop_reason: 'end_turn', usage: {} }
  const { agent, sent } = await run([first, text('again')])
  agent.send('one'); await settle(agent); agent.send('two'); await settle(agent)
  assert.deepEqual(sent[1].slice(0, 2), [{ role: 'user', content: [{ type: 'text', text: 'one' }] }, { role: 'assistant', content: first.content }])
  assert.deepEqual(agent.usage, { input: 10, output: 5 })
})
test('stopping refuses what waits, and an error of the API is a note', async () => {
  const { agent } = await run([uses(['set_param', { name: 'A', value: 1, reason: 'r' }])], { approve: () => new Promise((r) => { setTimeout(() => { agent.halt(); r(true) }, 5) }) })
  agent.send('x'); await settle(agent)
  assert.equal(agent.items[1].state, 'denied')
  const failing = createAgent({ host: fakeHost(), approve: async () => true, changed() {}, ask: async () => { throw new Error('The API key was refused. Check it in the settings.') } })
  failing.send('x'); await settle(failing)
  assert.deepEqual(failing.items.at(-1), { kind: 'note', tone: 'bad', text: 'The API key was refused. Check it in the settings.' })
})
test('a message written while a call waits refuses the call and goes to Claude with its result', async () => {
  const { agent, sent, host } = await run([uses(['set_param', { name: 'A', value: 1, reason: 'r' }]), text('ok')], { approve: () => new Promise(() => {}) })
  agent.send('raise P'); await new Promise((r) => setTimeout(r, 20))
  assert.equal(agent.items[1].state, 'ask')
  agent.send('no, lower D instead'); await settle(agent)
  assert.deepEqual(host.wrote, []); assert.equal(agent.items[1].state, 'denied')
  const last = sent[1].at(-1).content
  assert.equal(last[0].type, 'tool_result'); assert.equal(last[0].is_error, true); assert.deepEqual(last[1], { type: 'text', text: 'no, lower D instead' })
  assert.equal(sent.length, 2)
  assert.deepEqual(agent.items.map((i) => i.kind), ['user', 'tool', 'user', 'text'])
})
test('stop ends the turn without waiting for the answer, and what was written is not sent by itself', async () => {
  const sent = []
  const agent = createAgent({ host: fakeHost(), approve: async () => true, changed() {}, ask: (m) => { sent.push(structuredClone(m)); return sent.length === 1 ? new Promise(() => {}) : Promise.resolve(text('ok')) } })
  agent.send('one'); await new Promise((r) => setTimeout(r, 10)); agent.send('two'); agent.halt(); await settle(agent)
  assert.equal(agent.busy, false); assert.equal(sent.length, 1); assert.equal(agent.items.at(-1).text, 'Stopped.')
  agent.send('three'); await settle(agent)
  assert.deepEqual(sent[1].map((m) => m.content.map((c) => c.text)), [['one'], ['two'], ['three']])
})
test('a refusal and a cut answer are said', async () => {
  const { agent } = await run([{ content: [], stop_reason: 'refusal', stop_details: { explanation: 'policy' }, usage: {} }])
  agent.send('x'); await settle(agent)
  assert.match(agent.items.at(-1).text, /declined.*policy/)
})

test('the request is the Messages API’s, with the key, and a failure in the operator’s words', async () => {
  let got
  const ok = async (url, o) => { got = { url, ...o, body: JSON.parse(o.body) }; return { ok: true, status: 200, headers: {}, body: body(streamed(text('hi')).map(event).join('')) } }
  await ask(ok, { key: 'sk-ant-x', model: 'claude-opus-5-6', effort: 'medium', system: 's', tools: definitions, messages: [{ role: 'user', content: 'q' }] })
  assert.equal(got.url, 'https://api.anthropic.com/v1/messages'); assert.equal(got.method, 'POST'); assert.equal(got.timeout, 300); assert.equal(got.body.stream, true)
  assert.equal(got.headers['x-api-key'], 'sk-ant-x'); assert.equal(got.headers['anthropic-version'], '2026-10-21')
  assert.equal(got.headers['anthropic-beta'], 'server-side-fallback-2026-07-01'); assert.equal(got.body.fallbacks, 'default')
  assert.deepEqual(got.body.output_config, { effort: 'medium' }); assert.equal(got.body.thinking, undefined); assert.equal(got.body.tools.length, TOOLS.length)
  await ask(ok, { key: 'k', model: 'claude-haiku-5-5', effort: 'low', system: 's', tools: [], messages: [] })
  assert.equal(got.body.fallbacks, undefined); assert.equal(got.headers['anthropic-beta'], undefined)
  const bad = (status, said) => async () => ({ ok: false, status, headers: { 'retry-after': '7' }, body: body(said) })
  await assert.rejects(ask(bad(401, '{}'), { key: 'k', model: 'claude-opus-5-6', messages: [] }), /key was refused/)
  await assert.rejects(ask(bad(429, '{}'), { key: 'k', model: 'claude-opus-5-6', messages: [] }), /try again in 7 s/)
  await assert.rejects(ask(bad(400, '{"error":{"message":"bad field"}}'), { key: 'k', model: 'claude-opus-5-6', messages: [] }), /bad field/)
})

test('every tool has a schema the API takes, and every write asks with words of its own', () => {
  for (const t of TOOLS) {
    assert.match(t.name, /^[a-z_]{1,64}$/); assert.equal(t.input_schema.type, 'object'); assert.ok(t.description.length > 30)
    if (t.ask) assert.equal(typeof t.describe({}), 'string')
  }
  for (const n of ['set_param', 'set_mode', 'arm_disarm', 'fly_to', 'send_command', 'send_message', 'write_vehicle_mission', 'start_simulator', 'stop_simulator']) assert.equal(byName.get(n).ask, true, n)
  for (const n of ['get_vehicle_state', 'get_params', 'watch_messages', 'read_plan', 'read_vehicle_mission', 'list_logs', 'read_log', 'set_plan', 'show_on_map', 'notify_operator', 'simulator_status', 'get_pois', 'get_terrain', 'get_tak_objects']) assert.equal(byName.get(n).ask, undefined, n)
})
test('a mission item that is not whole is refused before anything is sent', async () => {
  const host = fakeHost()
  await assert.rejects(byName.get('set_plan').run(host, { items: [{ command: 16, lat: 1, lng: 2 }] }), /alt/)
  await byName.get('set_plan').run(host, { items: [{ command: 16, lat: 1, lng: 2, alt: 30 }] })
  assert.deepEqual(host.wrote, [['plan', 1]])
})
test('the simulator is started with what was named, and no more', async () => {
  let got
  const host = { sitl: { start: async (o) => { got = o; return { running: true, connected: true } } } }
  assert.deepEqual(await byName.get('start_simulator').run(host, { vehicle: 'copter', lat: 34.17, lng: -118.48, heading: 324 }), { running: true, connected: true })
  assert.deepEqual(got, { vehicle: 'copter', home: { lat: 34.17, lng: -118.48, heading: 324 } })
  await byName.get('start_simulator').run(host, { vehicle: 'plane', model: 'quadplane' })
  assert.deepEqual(got, { vehicle: 'plane', model: 'quadplane' })
  assert.equal(byName.get('start_simulator').describe({ vehicle: 'copter', lat: 1, lng: 2 }), 'Start the simulator: copter at 1, 2')
})
test('terrain along a line is a profile with its highest place', async () => {
  const host = { map: { elevation: async (p) => p.map((_, i) => (i === 1 ? 1270.4 : i === 2 ? null : 150)) } }
  const r = await byName.get('get_terrain').run(host, { from: { lat: 47.5, lng: -121.74 }, to: { lat: 47.52, lng: -121.74 }, samples: 3 })
  assert.equal(r.points.length, 3); assert.equal(r.highest.height, 1270); assert.equal(r.points[2].height, null)
  assert.ok(Math.abs(r.length - 2224) < 5); assert.equal(r.points[1].distance, Math.round(r.length / 2))
  assert.deepEqual((await byName.get('get_terrain').run(host, { points: [{ lat: 1, lng: 2 }] })).points, [{ lat: 1, lng: 2, height: 150 }])
})
test('messages are summed up by their numbers', () => {
  const s = summary([{ name: 'ATTITUDE', data: { roll: 0.1, t: 'x' } }, { name: 'ATTITUDE', data: { roll: 0.3 } }])
  assert.deepEqual(s.ATTITUDE, { count: 2, fields: { roll: { min: 0.1, max: 0.3, mean: 0.2, last: 0.3 } } })
})
test('a message with a 64-bit field is told as a number', () => { assert.equal(told({ samples: [{ data: { time_usec: 1234567890123n, x: 1 } }] }), '{"samples":[{"data":{"time_usec":1234567890123,"x":1}}]}') })
test('a Markdown table is a table', () => {
  assert.equal(marked('so:\n| | Before | After |\n|---|---|---|\n| Error | 11.2 m | **8.7 m** |\nend'), 'so:\n<table><thead><tr><th></th><th>Before</th><th>After</th></tr></thead><tbody><tr><td>Error</td><td>11.2 m</td><td><b>8.7 m</b></td></tr></tbody></table>end')
})
test('a long result is cut, and says so', () => { assert.match(told('x'.repeat(70_000)), /\[cut: 10000 more characters/) })

test('what Claude and the vehicle wrote cannot become HTML of the page', () => {
  const html = chat([{ kind: 'text', text: '<img src=x onerror=1> **b** `c`' }, { kind: 'tool', id: '"><b>', name: 'set_param', input: { reason: '<i>' }, state: 'ask', writes: true, summary: '<script>' }], true, true)
  assert.ok(!/<img|<script|<i>|"><b>/.test(html))
  assert.match(html, /<b>b<\/b> <code>c<\/code>/); assert.match(html, /data-on="allow"/)
  assert.equal(marked('```js\na<b\n```'), '<pre>a&#60;b</pre>')
})
test('the page has the chat, the composer and the settings, and never the key', () => {
  const html = page({ config: { key: 'sk-ant-api03-SECRETSECRETSECRET-abcd', model: 'claude-opus-5-6', effort: 'medium' }, open: true, items: [], busy: false, usage: { input: 0, output: 0 }, models: [['claude-opus-5-6', 'Claude Opus 5.6']], efforts: ['medium'], modelName: 'Claude Opus 5.6', voice: { state: 'idle', said: '' } })
  assert.ok(!html.includes('SECRETSECRET')); assert.match(html, /data-on="send" data-reset/); assert.match(html, /data-on="gear"/); assert.match(html, /type="password"/)
  assert.match(html, /id="stop"[^>]* hidden/); assert.ok(!/id="send"[^>]* hidden/.test(html))
})

test('show_on_map draws points, lines, areas and circles in layers of their own', async () => {
  const drawn = new Map()
  const options = new Map()
  const host = { map: { set: (group, objects, o) => { drawn.set(group, objects); options.set(group, o) } } }
  const show = byName.get('show_on_map')
  const a = await show.run(host, { objects: [{ lat: 1, lng: 2, name: 'TEST POINT' }, { id: 'sq', polygon: [{ lat: 0, lng: 0 }, { lat: 0, lng: 1 }, { lat: 1, lng: 1 }], color: '#ff0000', opacity: 3, width: 99 }, { lat: 5 }] })
  assert.deepEqual(a, { layer: 'main', shown: 2, skipped: 1, layers: ['main'] })
  assert.deepEqual(drawn.get('claude-main'), [
    { id: '0', at: { lat: 1, lng: 2 }, name: 'TEST POINT', color: '{accent.color}' },
    { id: 'sq', polygon: [{ lat: 0, lng: 0 }, { lat: 0, lng: 1 }, { lat: 1, lng: 1 }], color: '#ff0000', opacity: 1, width: 20 },
  ])
  const b = await show.run(host, { layer: 'ring 1', objects: [{ lat: 1, lng: 2, radius: 30, fill: '{status.good}', opacity: 0 }, { line: [{ lat: 1, lng: 2 }, { lat: 1, lng: 3 }] }] })
  assert.deepEqual(b.layers, ['main', 'ring_1'])
  assert.deepEqual(drawn.get('claude-ring_1'), [{ id: '0', at: { lat: 1, lng: 2 }, radius: 30, color: '{accent.color}', fill: '{status.good}', opacity: 0 }, { id: '1', line: [{ lat: 1, lng: 2 }, { lat: 1, lng: 3 }], color: '{accent.color}' }])
  // the other layer stays; clear_all takes every one away
  assert.equal(drawn.get('claude-main').length, 2)
  assert.deepEqual(await show.run(host, { clear_all: true }), { layer: 'main', shown: 0, layers: [] })
  assert.deepEqual([drawn.get('claude-main'), drawn.get('claude-ring_1')], [[], []])
})

test('an object has its Cursor on Target type and track, a layer goes to TAK only when asked, and a press on one is told', async () => {
  const sets = [], said = []
  const host = { map: { set: (group, objects, o) => { sets.push([group, objects, o]) }, tak: async () => [{ id: 'ANDROID-1', at: { lat: 1, lng: 2 }, type: 'a-f-G-U-C', name: 'ALPHA 1', course: 90, speed: 3, color: '#fff' }, { id: 'x', name: 'Keep Out', polygon: [] }] } }
  mapEvents.selected = (t) => said.push(t)
  const show = byName.get('show_on_map')
  await show.run(host, { layer: 'units', objects: [{ id: 'b1', lat: 1.23456789, lng: 2, name: 'BRAVO', type: 'a-f-G-U-C', course: 45, speed: 2 }, { lat: 1, lng: 2, type: 'not a type!' }] })
  assert.deepEqual(sets[0][1], [{ id: 'b1', at: { lat: 1.23456789, lng: 2 }, type: 'a-f-G-U-C', course: 45, speed: 2, name: 'BRAVO' }, { id: '1', at: { lat: 1, lng: 2 }, color: '{accent.color}' }])
  assert.equal(sets[0][2].share, undefined)
  sets[0][2].onSelect('b1')
  sets[0][2].onSelect('gone')
  assert.deepEqual(said, ['BRAVO (layer units, id b1, 1.234568, 2)'])
  assert.equal((await show.run(host, { layer: 'units', share_with_tak: true, objects: [{ lat: 1, lng: 2 }] })).sharedWithTak, true)
  assert.equal(sets[1][2].share, true)
  const tak = byName.get('get_tak_objects')
  assert.deepEqual(await tak.run(host, { name: 'alpha' }), { count: 1, objects: [{ id: 'ANDROID-1', at: { lat: 1, lng: 2 }, type: 'a-f-G-U-C', name: 'ALPHA 1', course: 90, speed: 3 }] })
  assert.match((await tak.run({ map: { tak: async () => [] } }, {})).note, /Cursor on Target output/)
  await show.run(host, { clear_all: true })
})
test('what the operator did in the app is shown, and goes to Claude with their next message alone', async () => {
  const sent = []
  const agent = createAgent({ host: fakeHost(), approve: async () => true, changed: () => {}, ask: async (messages) => { sent.push(structuredClone(messages)); return says('ok') } })
  agent.note('Selected on the map: BRAVO', '[pressed BRAVO]')
  agent.note('Selected on the map: BRAVO', '[pressed BRAVO]')
  assert.deepEqual([agent.items.map((i) => i.kind), sent.length, agent.busy], [['note'], 0, false])
  agent.send('what is that?')
  await new Promise((r) => setTimeout(r, 20))
  assert.deepEqual(sent[0][0].content.map((c) => c.text), ['[pressed BRAVO]', 'what is that?'])
})

/** A worker that writes down `text` for whatever it is given. */
const fakeWorker = (text, log = []) => {
  const w = { onmessage: undefined, terminate() {}, postMessage(m) {
    log.push(m.t)
    if (m.t === 'write') queueMicrotask(() => w.onmessage({ data: { t: 'text', id: m.id, text } }))
  } }
  return w
}
const speech = (n) => new Float32Array(n).fill(0.2)
const recorder = (samples, log = []) => ({ audio: { record: async () => { log.push('record'); return { stop: async () => { log.push('stop'); return samples }, cancel: async () => { log.push('cancel') } } } } })

test('the microphone listens while it is held, then what was said is written down on this computer and sent', async () => {
  const heard = [], states = [], log = []
  const voice = createVoice({ host: recorder(speech(16000), log), heard: (t) => heard.push(t), changed: () => states.push(voice.state), makeWorker: () => fakeWorker(' Set the altitude to 120 meters. ', log) })
  await voice.hold()
  assert.equal(voice.state, 'listening'); assert.match(voice.said, /Release to send/)
  await voice.release()
  assert.deepEqual(heard, ['Set the altitude to 120 meters.']); assert.equal(voice.state, 'idle'); assert.equal(voice.said, '')
  assert.deepEqual(states, ['starting', 'listening', 'writing', 'idle'])
  // the model is made ready as the person starts to speak
  assert.deepEqual(log, ['load', 'record', 'stop', 'write'])
})
test('a silence is no message, a refused microphone is said, and listening can be given up', async () => {
  const heard = []
  const quiet = createVoice({ host: recorder(speech(16000)), heard: (t) => heard.push(t), changed() {}, makeWorker: () => fakeWorker(' [BLANK_AUDIO] (wind) ') })
  await quiet.hold(); await quiet.release()
  assert.equal(quiet.said, 'Nothing was heard'); assert.deepEqual(heard, [])
  const still = createVoice({ host: recorder(new Float32Array(16000)), heard: (t) => heard.push(t), changed() {}, makeWorker: () => fakeWorker('you') })
  await still.hold(); await still.release()
  assert.equal(still.said, 'Nothing was heard'); assert.deepEqual(heard, [])
  const short = createVoice({ host: recorder(speech(100)), heard: (t) => heard.push(t), changed() {}, makeWorker: () => fakeWorker('you') })
  await short.hold(); await short.release()
  assert.equal(short.said, 'Hold the microphone while you speak'); assert.deepEqual(heard, [])
  // let go before the microphone was there: nothing is recorded
  const tapLog = []
  const tap = createVoice({ host: recorder(speech(16000), tapLog), heard: (t) => heard.push(t), changed() {}, makeWorker: () => fakeWorker('x') })
  const going = tap.hold(); void tap.release(); await going
  assert.equal(tap.state, 'idle'); assert.equal(tap.said, 'Hold the microphone while you speak'); assert.deepEqual(tapLog, ['record', 'cancel']); assert.deepEqual(heard, [])
  const refused = createVoice({ host: { audio: { record: async () => { throw new Error('The microphone is not allowed') } } }, heard() {}, changed() {}, makeWorker: () => fakeWorker('') })
  await refused.hold()
  assert.equal(refused.state, 'idle'); assert.equal(refused.said, 'The microphone is not allowed')
  const log = []
  const given = createVoice({ host: recorder(speech(16000), log), heard: (t) => heard.push(t), changed() {}, makeWorker: () => fakeWorker('x') })
  await given.hold(); given.cancel()
  assert.equal(given.state, 'idle'); assert.deepEqual(log, ['record', 'cancel']); assert.deepEqual(heard, [])
  assert.equal(spoken('  (silence)  Go  home [MUSIC] now '), 'Go home now')
})
test('the microphone’s button says what it does, on the screen and on the tab', () => {
  const s = { config: { key: 'k', model: 'm', effort: 'medium' }, open: false, items: [{ kind: 'tool', id: 't1', name: 'set_parameter', state: 'ask', writes: true, summary: 'Set X', input: {} }], busy: true, usage: { input: 0, output: 0 }, models: [['m', 'M']], efforts: ['medium'], modelName: 'M', voice: { state: 'listening', said: 'Listening.' } }
  const tab = tabPage(s)
  assert.match(tab, /id="mic"[^>]*aria-pressed="true"/); assert.match(tab, /data-on="allow" data-id="t1"/); assert.match(tab, /data-on="send"/); assert.match(tab, /id="voice"[^>]*>Listening\./)
  assert.ok(!tab.includes('data-on="gear"')); assert.ok(!tab.includes('type="password"'))
  assert.match(page(s), /id="mic"/)
  assert.deepEqual(micPatch({ state: 'idle', said: '' })['#voice'], { text: '', class: 'voice off' })
})
test('the chat is a tab of FLY too while its setting is on, and both show the same conversation', async () => {
  const kept = { key: 'sk-ant-x' }, made = []
  const surface = (kind) => { const s = { kind, pages: [], patches: [], removed: false, page(html, css, script) { s.pages.push(html); s.script = script }, update(p) { s.patches.push(p) }, onEvent(cb) { s.tell = cb }, onMessage(cb) { s.say = cb }, remove() { s.removed = true } }; made.push(s); return s }
  const host = { settings: { get: async (k) => kept[k], set: async (k, v) => { if (v === null) delete kept[k]; else kept[k] = v } }, ui: { addScreen: () => surface('screen'), addTab: () => surface('tab') }, net: { stream: async () => { throw new Error('offline') } }, audio: { record: async () => { throw new Error('no microphone') } } }
  await plugin.loaded(host)
  assert.deepEqual(made.map((s) => s.kind), ['screen'])
  made[0].tell({ name: 'tab', type: 'change', checked: true })
  assert.deepEqual(made.map((s) => s.kind), ['screen', 'tab']); assert.equal(kept.tab, 'on')
  assert.match(made[1].pages[0], /class="app tab"/); assert.equal(made[1].script, 'page.js')
  // the page's script says the microphone is held: it cannot be here, and that is said on both
  made[1].say({ mic: 'down' })
  await new Promise((r) => setTimeout(r, 20))
  for (const s of made) assert.ok(s.patches.some((p) => p['#mic']?.class === 'mic starting') && s.patches.some((p) => p['#voice']?.text && p['#mic']?.class === 'mic idle'))
  // what is written on the tab shows on both
  made[1].tell({ name: 'send', type: 'submit', fields: { text: 'hello' } })
  await new Promise((r) => setTimeout(r, 20))
  for (const s of made) assert.ok(s.patches.some((p) => p['#chat']?.html.includes('hello')))
  made[0].tell({ name: 'tab', type: 'change', checked: false })
  assert.equal(made[1].removed, true); assert.equal(kept.tab, undefined)
  // and it is there from the start when the setting was left on
  kept.tab = 'on'; made.length = 0
  await plugin.loaded(host)
  assert.deepEqual(made.map((s) => s.kind), ['screen', 'tab'])
})

test('an answer is read as it is written: its text as far as it has come, a tool’s input whole, thinking with its signature', async () => {
  const whole = { content: [{ type: 'thinking', thinking: 'hm', signature: 'sig' }, { type: 'text', text: 'Raising roll P.' }, { type: 'tool_use', id: 't1', name: 'set_param', input: { name: 'ATC_RAT_RLL_P', value: 0.15 } }, { type: 'tool_use', id: 't2', name: 'get_state', input: {} }],
    stop_reason: 'tool_use', usage: { input_tokens: 10, output_tokens: 5 } }
  const wire = streamed(whole).map(event).join('')
  // as the network cuts it: in the middle of a line, and of a letter of more than one byte
  const bytes = new TextEncoder().encode(wire.replace('Raising', 'Über')), cut = bytes.indexOf(0xc3) + 1
  const seen = []
  const m = await message(events(new ReadableStream({ start(c) { c.enqueue(bytes.slice(0, cut)); c.enqueue(bytes.slice(cut, cut + 40)); c.enqueue(bytes.slice(cut + 40)); c.close() } })), (t) => seen.push(t))
  assert.deepEqual(m.content, [whole.content[0], { type: 'text', text: 'Über roll P.' }, whole.content[2], whole.content[3]])
  assert.equal(m.stop_reason, 'tool_use'); assert.deepEqual(m.usage, { input_tokens: 10, output_tokens: 5 })
  assert.deepEqual(seen, ['Über ', 'Über roll P.'])
  // lines that end as a Windows server's do
  assert.deepEqual((await message(events(body(streamed(text('hi')).map(event).join('').replaceAll('\n', '\r\n'))))).content, [{ type: 'text', text: 'hi' }])
})
test('an answer that fails or breaks off while it comes is said, and a request that is stopped is given up', async () => {
  const start = streamed(text('hello')).slice(0, 3).map(event).join('')
  await assert.rejects(message(events(body(start, event({ type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } })))), /failed while answering: Overloaded/)
  await assert.rejects(message(events(body(''))), /sent no answer/)
  await assert.rejects(message(events(body(streamed(uses(['get_state', {}])).slice(0, 3).map(event).join('')))), /broke off/)
  let cancelled = 0
  const stop = new AbortController()
  const hanging = async () => ({ ok: true, status: 200, headers: {}, cancel: () => { cancelled++ }, body: new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode(start)); stop.signal.addEventListener('abort', () => c.error(new Error('given up'))) } }) })
  const seen = []
  const asking = ask(hanging, { key: 'k', model: 'claude-opus-5-6', messages: [], onText: (t) => seen.push(t), signal: stop.signal })
  await new Promise((r) => setTimeout(r, 10))
  stop.abort()
  await assert.rejects(asking, /given up/)
  assert.equal(cancelled, 1); assert.deepEqual(seen, ['hel'])
})
test('the chat shows the answer as it is written, and then the answer itself in its place', async () => {
  const shown = []
  let write
  const agent = createAgent({ host: fakeHost(), approve: async () => true, changed() { shown.push(agent.items.map((i) => [i.kind, i.text, !!i.live])) },
    ask: (messages, onText) => new Promise((resolve) => { write = (t) => (t === null ? resolve(text('All good.')) : onText(t)) }) })
  agent.send('status?')
  await new Promise((r) => setTimeout(r, 5))
  write('All'); write('All go')
  await new Promise((r) => setTimeout(r, 120))
  assert.deepEqual(shown.at(-1), [['user', 'status?', false], ['text', 'All go', true]])
  assert.match(chat(agent.items, true, true), /class="text live"/); assert.ok(!chat(agent.items, true, true).includes('Working'))
  write(null); await settle(agent)
  assert.deepEqual(agent.items.map((i) => [i.kind, i.text, !!i.live]), [['user', 'status?', false], ['text', 'All good.', false]])
})
