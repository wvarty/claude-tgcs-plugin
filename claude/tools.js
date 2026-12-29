// What Claude may do: each of the plugin interface's reads and writes as a tool. `ask`: the operator approves it first, with `describe`
// as what they are asked. Nothing here retries: what the vehicle answers, or refuses, is what Claude is told.
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const obj = (properties, required = []) => ({ type: 'object', properties, required, additionalProperties: false })
const num = (description) => ({ type: 'number', description }), str = (description) => ({ type: 'string', description }), int = (description) => ({ type: 'integer', description })
const ITEM = obj({
  command: int('MAV_CMD id: 16 waypoint, 22 takeoff, 21 land, 20 return to launch, 17 loiter unlimited, 19 loiter time, 178 change speed, 177 do jump, 201 set ROI'),
  frame: int('MAV_FRAME: 3 altitude relative to home (the usual), 0 absolute, 10 above terrain'),
  p1: num('param 1'), p2: num('param 2'), p3: num('param 3'), p4: num('param 4'), lat: num('degrees'), lng: num('degrees'), alt: num('meters'),
}, ['command', 'lat', 'lng', 'alt'])
const item = (i) => ({ command: Math.round(i.command), frame: Math.round(i.frame ?? 3), p1: i.p1 ?? 0, p2: i.p2 ?? 0, p3: i.p3 ?? 0, p4: i.p4 ?? 0, lat: i.lat, lng: i.lng, alt: i.alt })
const items = (list) => {
  if (!Array.isArray(list) || !list.length) throw new Error('items: a list of mission items')
  for (const i of list) for (const k of ['command', 'lat', 'lng', 'alt']) if (!Number.isFinite(i?.[k])) throw new Error(`each item needs a number for ${k}`)
  return list.map(item)
}
const need = (v, what, ok = (x) => typeof x === 'string' && x.length > 0) => { if (!ok(v)) throw new Error(`${what} is missing or wrong`); return v }
const finite = (v, what) => need(v, what, Number.isFinite)
const STATE = ['mode', 'armed', 'roll', 'pitch', 'yaw', 'nav_roll', 'nav_pitch', 'alt', 'altasl', 'groundspeed', 'airspeed', 'verticalspeed', 'lat', 'lng', 'battery_voltage', 'battery_remaining', 'current',
  'gpsstatus', 'satcount', 'gpshdop', 'wp_dist', 'wpno', 'DistToHome', 'HomeLocation', 'ch3percent', 'wind_dir', 'wind_vel', 'ekfstatus', 'vibex', 'vibey', 'vibez', 'linkqualitygcs', 'firmware']

/** meters between two places, on a sphere */
export const distance = (a, b) => {
  const r = Math.PI / 180, h = Math.sin((b.lat - a.lat) * r / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin((b.lng - a.lng) * r / 2) ** 2
  return 2 * 6371000 * Math.asin(Math.sqrt(h))
}
/** min, max, mean and last of each numeric field, of the messages gathered. */
export function summary(seen) {
  const out = {}
  for (const m of seen) {
    const s = (out[m.name] ??= { count: 0, fields: {} })
    s.count++
    for (const [k, v] of Object.entries(m.data)) {
      if (typeof v !== 'number' || !Number.isFinite(v)) continue
      const f = (s.fields[k] ??= { min: v, max: v, sum: 0 })
      f.min = Math.min(f.min, v); f.max = Math.max(f.max, v); f.sum += v; f.last = v
    }
  }
  for (const s of Object.values(out)) for (const [k, f] of Object.entries(s.fields)) s.fields[k] = { min: f.min, max: f.max, mean: +(f.sum / s.count).toPrecision(6), last: f.last }
  return out
}

const PLACE = obj({ lat: num('degrees'), lng: num('degrees') }, ['lat', 'lng'])
const place = (p) => (Number.isFinite(p?.lat) && Number.isFinite(p?.lng) ? { lat: p.lat, lng: p.lng } : undefined)
const places = (list) => (Array.isArray(list) ? list.slice(0, 2000).flatMap((p) => place(p) ?? []) : [])
/** the layers show_on_map has drawn, so that all can be cleared */
const layers = new Set()
/** `selected(text)`: set by the plugin, told when the operator presses an object that show_on_map drew */
export const mapEvents = { selected: undefined }
const round = (v, places) => Math.round(v * 10 ** places) / 10 ** places
export const TOOLS = [
  { name: 'get_vehicle_state', description: 'The selected vehicle\'s state now, as the ground station has it (Mission Planner\'s CurrentState names, in the operator\'s display units). With no fields: mode, armed, attitude, position, speeds, battery, GPS, navigation. A field that is not known is left out.',
    input_schema: obj({ fields: { type: 'array', items: { type: 'string' }, description: 'CurrentState names to read in place of the usual ones' } }),
    async run(host, { fields }) {
      if (!host.vehicle) return { connected: false }
      const names = Array.isArray(fields) && fields.length ? fields.slice(0, 80).map(String) : STATE
      // the first reading of a name asks the app to keep it up to date; it is there a moment later
      for (const n of names) void host.cs[n]
      await wait(400)
      return { connected: true, vehicle: host.vehicle, vehicles: host.vehicles.length, state: Object.fromEntries(names.map((n) => [n, host.cs[n]]).filter(([, v]) => v !== undefined)) }
    } },
  { name: 'get_params', description: 'The values of parameters by their exact names, as the ground station has them from the vehicle. One that is not known comes back null (wrong name, or the parameters were not read yet).',
    input_schema: obj({ names: { type: 'array', items: { type: 'string' }, description: 'e.g. ["ATC_RAT_RLL_P", "ATC_RAT_RLL_D"]' } }, ['names']),
    async run(host, { names }) { return Object.fromEntries(await Promise.all(need(names, 'names', Array.isArray).slice(0, 200).map(async (n) => [n, (await host.params.get(String(n))) ?? null]))) } },
  { name: 'watch_messages', description: 'Listens to the vehicle\'s MAVLink messages of these names for some seconds, then returns for each how many came and the min, max, mean and last of every numeric field, and a few raw samples if asked. Use it to see how the vehicle behaves (ATTITUDE, PID_TUNING, NAV_CONTROLLER_OUTPUT, VIBRATION, RC_CHANNELS, SERVO_OUTPUT_RAW, VFR_HUD, ...). Angles are radians and rates rad/s as MAVLink has them.',
    input_schema: obj({ names: { type: 'array', items: { type: 'string' } }, seconds: num('1 to 20; 5 with none'), samples: int('raw messages to return, spread over the time; 0 with none, 40 at most') }, ['names']),
    async run(host, { names, seconds = 5, samples = 0 }, signal) {
      const seen = []
      const off = host.mavlink.subscribe(need(names, 'names', Array.isArray).slice(0, 12).map(String), (m) => { if (!host.vehicle || m.vehicle.key === host.vehicle.key) seen.push({ name: m.name, time: m.time, data: m.data }) })
      const until = Date.now() + Math.min(20, Math.max(1, Number(seconds) || 5)) * 1000
      while (Date.now() < until && !signal?.aborted) await wait(100)
      off()
      const n = Math.min(40, Math.max(0, Math.round(samples) || 0)), step = Math.max(1, Math.floor(seen.length / (n || 1)))
      return { seconds: Math.round((seconds || 5) * 10) / 10, messages: summary(seen), ...(n > 0 && { samples: seen.filter((_, i) => i % step === 0).slice(0, n) }) }
    } },
  { name: 'read_plan', description: 'The mission on the PLAN screen (the editor), home left out. It may differ from what is in the vehicle.', input_schema: obj({}),
    async run(host) { return { items: await host.plan.items() } } },
  { name: 'read_vehicle_mission', description: 'Reads the mission stored in the vehicle. Item 0 is home.', input_schema: obj({}),
    async run(host) { return { items: await host.mission.read() } } },
  { name: 'list_logs', description: 'The log files in the ground station\'s log folder (.tlog, .bin, .log, .ulg), newest first.', input_schema: obj({ limit: int('20 with none') }),
    async run(host, { limit = 20 }) { return (await host.logs.list()).slice(0, Math.min(200, Math.max(1, Math.round(limit) || 20))).map((l) => ({ name: l.name, kB: Math.round(l.size / 1024), modified: new Date(l.modified).toISOString() })) } },
  { name: 'read_log', description: 'Reads a log by a name of list_logs. With no types: what message types it holds, with their fields and counts. With types: rows of those types (values in the order of their fields), 400 at most at a time; page with `from`.',
    input_schema: obj({ name: str('a name of list_logs'), types: { type: 'array', items: { type: 'string' } }, from: int('first row; 0 with none'), count: int('rows; 200 with none, 400 at most') }, ['name']),
    async run(host, { name, types, from = 0, count = 200 }) {
      const log = await host.logs.open(need(name, 'name'))
      try {
        if (!Array.isArray(types) || !types.length) return { kind: log.kind, messages: log.count, startMs: log.start, endMs: log.end, types: log.types }
        return await log.rows(types.map(String), Math.max(0, Math.round(from) || 0), Math.min(400, Math.max(1, Math.round(count) || 200)))
      } finally { await log.close() }
    } },

  { name: 'get_pois', description: 'The points of interest (POIs) the operator put on the map, with their names and places. Use it when they speak of a place by its name or of something they marked on the map.', input_schema: obj({}),
    async run(host) { return { pois: await host.map.pois() } } },
  { name: 'get_terrain', description: 'The ground\'s height in meters above sea level at places, from the ground station\'s own elevation data. Nothing is asked of the vehicle. Give `points`, or `from` and `to` with `samples` for a profile along the straight line between them (distance in meters from `from`). A height of null: no data there. Use this for terrain clearance, not TERRAIN_CHECK.',
    input_schema: obj({ points: { type: 'array', items: obj({ lat: num('degrees'), lng: num('degrees') }, ['lat', 'lng']) }, from: obj({ lat: num('degrees'), lng: num('degrees') }, ['lat', 'lng']), to: obj({ lat: num('degrees'), lng: num('degrees') }, ['lat', 'lng']), samples: int('places along the line, both ends included; 20 with none, 200 at most') }),
    async run(host, { points, from, to, samples = 20 }) {
      const line = from && to
      const n = Math.min(200, Math.max(2, Math.round(samples) || 20))
      const places = line ? Array.from({ length: n }, (_, i) => ({ lat: from.lat + (to.lat - from.lat) * i / (n - 1), lng: from.lng + (to.lng - from.lng) * i / (n - 1) })) : need(points, 'points, or from and to', (x) => Array.isArray(x) && x.length > 0).slice(0, 500)
      const heights = await host.map.elevation(places)
      const total = line ? distance(from, to) : 0
      const rows = places.map((p, i) => ({ lat: +p.lat.toFixed(6), lng: +p.lng.toFixed(6), ...(line && { distance: Math.round(total * i / (n - 1)) }), height: heights[i] == null ? null : Math.round(heights[i]) }))
      const known = rows.filter((r) => r.height !== null)
      return { ...(line && { length: Math.round(total) }), ...(known.length && { highest: known.reduce((a, b) => (b.height > a.height ? b : a)), lowest: known.reduce((a, b) => (b.height < a.height ? b : a)) }), points: rows }
    } },
  { name: 'simulator_status', description: 'Whether the app\'s own simulator (ArduPilot SITL, the SITL screen) runs or is starting, what vehicle it is, and whether the app is connected to it.', input_schema: obj({}),
    run: (host) => host.sitl.status() },

  { name: 'set_plan', description: 'Replaces the mission on the PLAN screen with these items (home left out). Nothing is sent to the vehicle: the operator sees it on the map and can undo it. Use write_vehicle_mission to send a mission to the vehicle.',
    input_schema: obj({ items: { type: 'array', items: ITEM } }, ['items']),
    async run(host, a) { const list = items(a.items); await host.plan.set(list); return { planItems: list.length } } },
  { name: 'show_on_map', description: 'Draws on the FLY and PLAN maps to show the operator places, routes and areas: points, lines, filled areas and circles, each with its own colour. Objects are grouped in named layers; a call replaces the objects of its layer and leaves other layers as they are, so separate shapes can be separate objects or separate layers. A layer with no objects is cleared; clear_all removes every layer first. With share_with_tak the layer is also sent to TAK devices on the Cursor on Target output, and removed there when it is cleared; without it the drawing stays in this app. When the operator presses an object on the map you are told which, with their next message. A drawing only: nothing is sent to the vehicle.',
    input_schema: obj({
      layer: str('name of the layer, "main" with none'),
      clear_all: { type: 'boolean', description: 'remove every layer this tool drew before drawing' },
      share_with_tak: { type: 'boolean', description: 'also send this layer to TAK (needs the app\'s Cursor on Target output running); only when the operator asks for it' },
      objects: { type: 'array', items: obj({
        id: str('its own within the layer; its position in the list with none'),
        lat: num('degrees: the point, or the circle\'s center. Not needed for a line or an area'), lng: num('degrees'),
        type: str('Cursor on Target type, for what is more than a mark, e.g. a-f-G-U-C friendly ground unit, a-h-G hostile ground, a-n-A neutral air, a-u-G unknown; drawn as TAK draws it, a MIL-STD-2525 frame in the color of its side (leave color out). A spot, a drawing or a circle with none'),
        course: num('degrees true, of one that moves'), speed: num('m/s, of one that moves'),
        name: str('short label written on the map'), remarks: str('shown when the pointer is on it'),
        line: { type: 'array', items: PLACE, description: 'an open line through these places, 2 or more' },
        polygon: { type: 'array', items: PLACE, description: 'a closed area, 3 or more corners, not repeated at the end' },
        radius: num('meters: a true circle around lat, lng'),
        color: str('of the mark and the line: #rrggbb, or a theme color as {status.good}, {status.caution}, {status.bad}, {accent.color}; the accent with none'),
        fill: str('of an area or a circle, as color; the same as color with none'),
        opacity: num('of the fill, 0 to 1; 0.2 with none, 0 for an outline alone'),
        width: num('of the line in pixels, 2 with none'),
      }) },
    }),
    async run(host, { layer = 'main', clear_all = false, share_with_tak = false, objects = [] }) {
      const name = String(layer).replace(/[^\w-]/g, '_').slice(0, 40) || 'main'
      if (clear_all) { for (const l of layers) host.map.set(`claude-${l}`, []); layers.clear() }
      const list = objects.slice(0, 500).flatMap((o, i) => {
        const at = place(o), line = places(o?.line), polygon = places(o?.polygon)
        const radius = Number.isFinite(o?.radius) && o.radius > 0 && at ? o.radius : undefined
        if (!at && line.length < 2 && polygon.length < 3) return []
        return [{
          id: String(o.id ?? i), ...(at && { at }), ...(typeof o.type === 'string' && /^[\w-]{1,60}$/.test(o.type) && { type: o.type }),
          ...(Number.isFinite(o.course) && { course: o.course }), ...(Number.isFinite(o.speed) && { speed: o.speed }), ...(o.name && { name: String(o.name).slice(0, 60) }), ...(o.remarks && { remarks: String(o.remarks).slice(0, 300) }),
          ...(line.length > 1 && { line }), ...(polygon.length > 2 && { polygon }), ...(radius && { radius }),
          // a unit with no color has the color of its side, as TAK draws it
          ...(typeof o.color === 'string' ? { color: o.color } : !/^a-/.test(o.type ?? '') && { color: '{accent.color}' }), ...(typeof o.fill === 'string' && { fill: o.fill }),
          ...(Number.isFinite(o.opacity) && { opacity: Math.min(1, Math.max(0, o.opacity)) }), ...(Number.isFinite(o.width) && { width: Math.min(20, Math.max(1, o.width)) }),
        }]
      })
      host.map.set(`claude-${name}`, list, {
        ...(share_with_tak && { share: true }),
        onSelect: (id) => {
          const o = list.find((x) => x.id === id), at = o?.at ?? o?.polygon?.[0] ?? o?.line?.[0]
          if (o) mapEvents.selected?.(`${o.name ?? id} (layer ${name}, id ${id}${at ? `, ${round(at.lat, 6)}, ${round(at.lng, 6)}` : ''})`)
        },
      })
      if (list.length) layers.add(name)
      else layers.delete(name)
      return { layer: name, shown: list.length, ...(share_with_tak && { sharedWithTak: true }), ...(list.length < objects.length && { skipped: objects.length - list.length }), layers: [...layers] }
    } },
  { name: 'get_tak_objects', description: 'Reads what TAK devices have sent to the app\'s Cursor on Target output, as it is now: units with their callsign, type (a-f friendly, a-h hostile, a-n neutral, a-u unknown), course and speed, and marks, lines, areas and circles drawn in TAK. They are on the operator\'s maps too. Empty while that output does not run or nothing was received.',
    input_schema: obj({ name: str('only those whose name or id contains this') }),
    async run(host, { name }) {
      const all = await host.map.tak(), like = typeof name === 'string' ? name.toLowerCase() : ''
      const found = all.filter((o) => !like || `${o.name ?? ''} ${o.id}`.toLowerCase().includes(like))
      return { count: found.length, objects: found.slice(0, 200).map(({ color: _c, fill: _f, opacity: _o, width: _w, ...o }) => o), ...(found.length > 200 && { more: found.length - 200 }),
        ...(!all.length && { note: 'Nothing received. The Cursor on Target output (Tools) must be connected for TAK objects to arrive.' }) }
    } },
  { name: 'notify_operator', description: 'Puts a line among the vehicle\'s messages; warning and worse also show on the HUD and are spoken. For something the operator must see while they look at the flight, not for chat.',
    input_schema: obj({ text: str('short'), severity: { type: 'string', enum: ['critical', 'error', 'warning', 'notice', 'info'] } }, ['text']),
    async run(host, { text, severity = 'notice' }) { host.ui.notify(need(text, 'text').slice(0, 200), severity); return { shown: true } } },

  { name: 'start_simulator', ask: true, description: 'Starts the app\'s own simulator (ArduPilot SITL) with a vehicle and connects the app to it, after the operator approves it. A simulator that runs is stopped first; a real vehicle that is connected stays. Returns once the vehicle is heard (the first start of a firmware downloads it, which can take a minute). Use this instead of telling the operator to start one.',
    input_schema: obj({ vehicle: { type: 'string', enum: ['copter', 'plane', 'rover', 'sub'] }, model: str('frame or model as SITL names it, e.g. quadplane, heli, hexa; the vehicle\'s own with none'),
      lat: num('home, degrees; the SITL screen\'s place with none'), lng: num('home, degrees'), heading: num('degrees'), speedup: num('1 with none'), wipe: { type: 'boolean', description: 'start from default parameters' } }, ['vehicle']),
    describe: (a) => `Start the simulator: ${a.vehicle}${a.model ? ` (${a.model})` : ''}${Number.isFinite(a.lat) ? ` at ${a.lat}, ${a.lng}` : ''}${a.wipe ? ', default parameters' : ''}`,
    run: (host, { vehicle, model, lat, lng, heading, speedup, wipe }) => host.sitl.start({ vehicle, ...(model && { model }), ...(Number.isFinite(lat) && Number.isFinite(lng) && { home: { lat, lng, ...(Number.isFinite(heading) && { heading }) } }), ...(speedup && { speedup }), ...(wipe && { wipe }) }) },
  { name: 'stop_simulator', ask: true, description: 'Stops the app\'s own simulator and disconnects from it, after the operator approves it.', input_schema: obj({}),
    describe: () => 'Stop the simulator', async run(host) { await host.sitl.stop(); return { stopped: true } } },
  { name: 'set_param', ask: true, description: 'Writes one parameter to the vehicle, after the operator approves it. Returns the value before, and the value the ground station has after. Read the parameter first, change one thing at a time, and keep the old value so that it can be put back.',
    input_schema: obj({ name: str('exact parameter name'), value: num('the new value'), reason: str('one line for the operator: why this value') }, ['name', 'value', 'reason']),
    describe: (a) => `Set ${a.name} = ${a.value}`,
    async run(host, { name, value }) {
      const previous = (await host.params.get(need(name, 'name'))) ?? null
      await host.params.set(name, finite(value, 'value'))
      await wait(600)
      return { name, previous, requested: value, now: (await host.params.get(name)) ?? null }
    } },
  { name: 'set_mode', ask: true, description: 'Changes the vehicle\'s flight mode, after the operator approves it. Returns the vehicle\'s answer.',
    input_schema: obj({ mode: str('as the firmware names it: Loiter, AltHold, Auto, Guided, RTL, Land, FBWA, ...'), reason: str('one line for the operator') }, ['mode', 'reason']),
    describe: (a) => `Change mode to ${a.mode}`, run: (host, { mode }) => host.mavlink.setMode(need(mode, 'mode')) },
  { name: 'arm_disarm', ask: true, description: 'Arms or disarms the vehicle, after the operator approves it. Returns the vehicle\'s answer. Never forced.',
    input_schema: obj({ arm: { type: 'boolean' }, reason: str('one line for the operator') }, ['arm', 'reason']),
    describe: (a) => (a.arm ? 'ARM the vehicle' : 'DISARM the vehicle'), run: (host, { arm }) => host.mavlink.arm(need(arm, 'arm', (x) => typeof x === 'boolean')) },
  { name: 'fly_to', ask: true, description: 'Guided mode to a place, after the operator approves it. Altitude is meters above home.',
    input_schema: obj({ lat: num('degrees'), lng: num('degrees'), alt: num('meters above home'), reason: str('one line for the operator') }, ['lat', 'lng', 'alt', 'reason']),
    describe: (a) => `Fly to ${a.lat?.toFixed?.(6)}, ${a.lng?.toFixed?.(6)} at ${a.alt} m above home (Guided)`,
    async run(host, { lat, lng, alt }) { await host.mavlink.flyTo({ lat: finite(lat, 'lat'), lng: finite(lng, 'lng') }, finite(alt, 'alt')); return { sent: true } } },
  { name: 'send_command', ask: true, description: 'Sends a MAVLink COMMAND_LONG to the vehicle, after the operator approves it. Returns the vehicle\'s answer (MAV_RESULT). For what the other tools do not cover: takeoff (22), change speed (178), set servo (183), start the mission (300), ...',
    input_schema: obj({ command: int('MAV_CMD id'), params: { type: 'array', items: { type: 'number' }, description: 'param1 to param7; those left out are 0' }, what: str('what it does, in plain words, for the operator') }, ['command', 'what']),
    describe: (a) => `${a.what} (MAV_CMD ${a.command}, params ${JSON.stringify(a.params ?? [])})`,
    run: (host, { command, params = [] }) => host.mavlink.command(Math.round(finite(command, 'command')), params.slice(0, 7).map(Number)) },
  { name: 'send_message', ask: true, description: 'Sends one MAVLink message to the vehicle by its name and fields, after the operator approves it. Nobody waits for an answer. Only where no other tool fits.',
    input_schema: obj({ name: str('e.g. SET_POSITION_TARGET_GLOBAL_INT'), fields: { type: 'object', description: 'the message\'s fields by their names' }, what: str('what it does, in plain words, for the operator') }, ['name', 'fields', 'what']),
    describe: (a) => `${a.what} (${a.name} ${JSON.stringify(a.fields ?? {})})`,
    async run(host, { name, fields }) { await host.mavlink.send(need(name, 'name'), need(fields, 'fields', (x) => x && typeof x === 'object')); return { sent: true } } },
  { name: 'write_vehicle_mission', ask: true, description: 'Writes a mission to the vehicle, replacing the one it has, after the operator approves it. Item 0 must be home (a waypoint at the home position: take it from read_vehicle_mission or the state\'s HomeLocation). Put the mission on the PLAN screen with set_plan first, so that the operator sees what they approve.',
    input_schema: obj({ items: { type: 'array', items: ITEM }, reason: str('one line for the operator') }, ['items', 'reason']),
    describe: (a) => `Write a mission of ${a.items?.length ?? 0} items to the vehicle, replacing the one it has`,
    async run(host, a) { const list = items(a.items); await host.mission.write(list); return { written: list.length } } },
]
/** As the API takes them. */
export const definitions = TOOLS.map(({ name, description, input_schema }) => ({ name, description, input_schema }))
export const byName = new Map(TOOLS.map((t) => [t.name, t]))
