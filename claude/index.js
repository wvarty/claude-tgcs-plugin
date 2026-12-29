// Claude: a chat with the Claude API that can read what a plugin can read of the vehicle, and change what a plugin can change,
// each change shown to the operator first and run only when they allow it.
import { createAgent } from './agent.js'
import { ask, EFFORTS, MODELS } from './claude.js'
import { definitions, mapEvents } from './tools.js'
import { chat, config as configHtml, meter, micPatch, page, STYLE, tabPage } from './view.js'
import { createVoice } from './voice.js'

// The same every time, so that it is read from cache: what changes (the vehicle's state) Claude reads with its tools.
const SYSTEM = `You are the assistant in TitanGCS, a ground control station for ArduPilot vehicles (Copter, Plane, Rover, Sub), talking with its operator. They may be flying while they read you: say what matters first, briefly, in plain text.

You work through tools. Reading tools run at once. Tools that change something on the vehicle (a parameter, the mode, arming, a command, a mission) are shown to the operator and run only if they allow each one; a refusal is their decision, so do not ask again for the same thing unless they tell you to. Never claim a change was made unless its tool returned a result that says so, and report what the vehicle answered.

Start from what is true now: read the vehicle's state, and the parameters you are about to reason about, before you advise or change anything. Parameter names differ between vehicle types and firmware versions; if a name comes back null, say so instead of guessing another.

Tuning in flight: this is a real aircraft. Change one parameter at a time, in small steps (usually 10 to 20 percent), and give the reason with each. Before the first change note the original values, and offer to put them back. After each change, watch the response (watch_messages with ATTITUDE, PID_TUNING where the vehicle sends it, VIBRATION, NAV_CONTROLLER_OUTPUT) and tell the operator what you saw before proposing the next. Ask them to make the test inputs you need (a roll doublet, a climb), and stop and say so at any sign of oscillation, saturation or loss of control: reducing the last change comes first. If the vehicle has an autotune mode that fits, say so.

Missions: build them on the PLAN screen with set_plan so the operator sees them on the map, and write to the vehicle only when they ask for that. Check altitudes, the frame, distances from home and the landing against what they asked for, and the ground under the route with get_terrain. Use show_on_map to point at a place.

The app has its own simulator (ArduPilot SITL). Check simulator_status, and start or stop it yourself with start_simulator and stop_simulator when the operator wants a simulated vehicle; do not send them to do it by hand.

The maps: show_on_map draws points, lines, areas and circles for the operator. get_tak_objects reads what TAK devices sent (units, marks, drawings); use it when they ask about TAK, a callsign or other units. Share a layer with TAK only when they ask for that: it goes to other people's devices.

You cannot see the map, the video or the HUD, only what the tools return. If you need something you cannot read, ask the operator.`

async function start(host) {
  const kept = async (name, among, fallback) => { const v = await host.settings.get(name); return among.includes(v) ? v : fallback }
  const config = { key: (await host.settings.get('key')) ?? '', model: await kept('model', MODELS.map(([id]) => id), MODELS[0][0]), effort: await kept('effort', EFFORTS, 'medium'), tab: (await host.settings.get('tab')) === 'on' }
  let open = !config.key
  const screen = host.ui.addScreen({ id: 'chat', title: 'Claude', icon: 'M12 3l2.2 6.8L21 12l-6.8 2.2L12 21l-2.2-6.8L3 12l6.8-2.2z' })
  /** where the chat is shown: the plugin's own screen, and the tab of FLY while that is wanted. Each is told of every change. */
  const shown = new Set([screen])
  let tab
  const update = (patch) => { for (const s of shown) s.update(patch) }
  /** the calls that wait for the operator, by their ids */
  const waiting = new Map()
  const answer = (id, yes) => { waiting.get(id)?.(yes); waiting.delete(id) }
  const state = () => ({ config, open, items: agent.items, busy: agent.busy, usage: agent.usage, models: MODELS, efforts: EFFORTS, modelName: MODELS.find(([id]) => id === config.model)[1], voice })
  const draw = (s) => s.page(s === screen ? page(state()) : tabPage(state()), STYLE, 'page.js')
  const agent = createAgent({
    host,
    ask: (messages, onText, signal) => ask(host.net.stream, { ...config, system: SYSTEM, tools: definitions, messages, onText, signal }),
    approve: (item) => new Promise((resolve) => { waiting.set(item.id, resolve) }),
    changed: () => update({ '#chat': { html: chat(agent.items, agent.busy, !!config.key) }, '#meter': meter(state().modelName, agent.usage), '#stop': { attr: { hidden: agent.busy ? null : '' } }, '#send': { attr: { hidden: agent.busy ? '' : null } } }),
  })
  mapEvents.selected = (what) => { agent.note(`Selected on the map: ${what}`, `[The operator pressed this object on the map, which you drew: ${what}]`) }
  const halt = () => { agent.halt(); for (const id of [...waiting.keys()]) answer(id, false) }
  const showConfig = (said = '') => update({ '#config': { html: configHtml(config, MODELS, EFFORTS), class: `config${open ? '' : ' off'}` }, '#gear': { class: `icon${open ? ' on' : ''}` }, '#saved': said, '#meter': meter(state().modelName, agent.usage) })
  /** What was written or said goes to Claude; without a key, the settings open on the plugin's screen. */
  const send = (text) => {
    if (!config.key) { open = true; return showConfig('Paste a key first') }
    agent.send(text)
  }
  const voice = createVoice({ host, heard: send, changed: () => update(micPatch(voice)) })
  const onEvent = (s) => (e) => {
    if (e.type === 'show') draw(s)
    else if (e.name === 'send' && e.type === 'submit') {
      const text = (e.fields?.text ?? '').trim()
      if (text) send(text)
    }
    else if (e.name === 'allow') answer(e.data.id, true)
    else if (e.name === 'deny') answer(e.data.id, false)
    else if (e.name === 'stop') halt()
    else if (e.name === 'gear') { open = !open; showConfig() }
    else if (e.name === 'clear') { halt(); agent.clear(); waiting.clear() }
    else if (e.name === 'forget') { config.key = ''; void host.settings.set('key', null); showConfig('The key was forgotten'); agent.clear() }
    else if (e.name === 'tab' && e.type === 'change') { config.tab = e.checked === true; void host.settings.set('tab', config.tab ? 'on' : null); showTab() }
    else if (e.name === 'config' && e.type === 'submit') {
      const f = e.fields ?? {}, key = (f.key ?? '').trim()
      if (key) { config.key = key; void host.settings.set('key', key) }
      if (MODELS.some(([id]) => id === f.model)) { config.model = f.model; void host.settings.set('model', f.model) }
      if (EFFORTS.includes(f.effort)) { config.effort = f.effort; void host.settings.set('effort', f.effort) }
      open = !config.key
      showConfig(config.key ? 'Saved' : 'Paste a key')
      update({ '#chat': { html: chat(agent.items, agent.busy, !!config.key) } })
    }
  }
  /** The chat a second time, as a tab of the FLY screen, while the setting asks for it: the same conversation, with its approvals. */
  function showTab() {
    if (config.tab && !tab) {
      tab = host.ui.addTab('chat', 'Claude')
      shown.add(tab)
      tab.onEvent(onEvent(tab))
      tab.onMessage(onMessage)
      draw(tab)
    } else if (!config.tab && tab) {
      shown.delete(tab)
      tab.remove()
      tab = undefined
    }
  }
  /** what the page's own script says (page.js): the microphone is held, and let go */
  const onMessage = (m) => { if (m?.mic === 'down') void voice.hold(); else if (m?.mic === 'up') void voice.release() }
  screen.onEvent(onEvent(screen))
  screen.onMessage(onMessage)
  draw(screen)
  showTab()
}

export default { async loaded(host) { await start(host) } }
