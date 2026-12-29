// The chat as HTML, in the app's theme: what was said in its order, each tool call a card where it was made.
export const esc = (v) => String(v ?? '').replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`)
// the app's own cog (packages/ui/src/theme/icon-shapes.ts), so that it reads as the SETTINGS one does
const GEAR = '<path d="M9.84 5.34L9.97 2.46A9.75 9.75 0 0 1 14.03 2.46L14.16 5.34A7 7 0 0 1 16.68 6.8L19.25 5.48A9.75 9.75 0 0 1 21.27 8.99L18.85 10.54A7 7 0 0 1 18.85 13.46L21.27 15.01A9.75 9.75 0 0 1 19.25 18.52L16.68 17.2A7 7 0 0 1 14.16 18.66L14.03 21.54A9.75 9.75 0 0 1 9.97 21.54L9.84 18.66A7 7 0 0 1 7.32 17.2L4.75 18.52A9.75 9.75 0 0 1 2.73 15.01L5.15 13.46A7 7 0 0 1 5.15 10.54L2.73 8.99A9.75 9.75 0 0 1 4.75 5.48L7.32 6.8A7 7 0 0 1 9.84 5.34Z"/><circle cx="12" cy="12" r="3"/>'

// a microphone, on the app's grid of 24
const MIC = '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21M8.5 21h7"/>'
const VOICE = { idle: 'Hold to speak', starting: 'Starting the microphone', listening: 'Release to send', writing: 'Writing down what you said' }
/** The microphone's button as it is now, and the line under the chat that says what it does. */
export const micPatch = (v) => ({ '#mic': { class: `mic ${v.state}`, attr: { title: VOICE[v.state], 'aria-label': VOICE[v.state], 'aria-pressed': String(v.state === 'listening') } }, '#voice': { text: v.said, class: `voice${v.said ? '' : ' off'}` } })
const mic = (v) => `<button type="button" class="mic ${v.state}" id="mic" title="${VOICE[v.state]}" aria-label="${VOICE[v.state]}" aria-pressed="${v.state === 'listening'}"><svg viewBox="0 0 24 24">${MIC}</svg></button>`

export const STYLE = `
html,body{height:100%}body{padding:0;overflow:hidden}
.app{display:flex;flex-direction:column;height:100%;max-width:920px;margin:0 auto}
.bar{display:flex;align-items:center;gap:12px;padding:12px 20px 8px;flex:none}.bar h1{margin:0;font-size:18px}.bar .grow{flex:1}
.bar button.icon{width:32px;height:32px;padding:0;display:flex;align-items:center;justify-content:center}.bar button.icon.on{border-color:var(--cy);color:var(--cy)}
.bar svg{width:18px;height:18px;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round;pointer-events:none}
.config{margin:0 20px 8px;flex:none}.config.off{display:none}.config{padding:16px}.config form{display:grid;grid-template-columns:120px 1fr;gap:14px 12px;align-items:center;grid-auto-rows:minmax(30px,auto)}
.config input,.config select{width:100%;height:30px}.config label{color:var(--t2)}.config .acts{grid-column:2;display:flex;gap:8px;align-items:center;margin-top:8px}.config .acts button{height:30px}
/* the newest at the bottom, and kept in sight as more comes */
.scroll{flex:1;min-height:0;overflow:auto;display:flex;flex-direction:column-reverse;padding:0 20px}
.chat{display:flex;flex-direction:column;gap:10px;padding:8px 0 12px}
.empty{margin:auto;text-align:center;color:var(--t2);max-width:460px;padding:40px 0}.empty b{display:block;color:var(--t1);font-size:16px;margin-bottom:6px}
.user{align-self:flex-end;max-width:80%;background:var(--p3);border-radius:var(--r4);padding:8px 12px;white-space:pre-wrap;overflow-wrap:anywhere}
.text{white-space:pre-wrap;overflow-wrap:anywhere;line-height:1.5}.text table{white-space:normal;width:auto;margin:6px 0}.text td,.text th{padding-right:20px}
.text code{font-family:var(--mono),ui-monospace,monospace;background:var(--p3);border-radius:var(--r2);padding:1px 4px;font-size:12px}
pre{margin:6px 0;padding:8px 10px;background:var(--p1);border:1px solid var(--line-card);border-radius:var(--r3);font:12px/1.45 var(--mono),ui-monospace,monospace;overflow:auto;max-height:260px;white-space:pre-wrap;overflow-wrap:anywhere}
.tool{border:1px solid var(--line-card);background:var(--p2);border-radius:var(--r3);padding:8px 12px}
.tool.writes{border-left:3px solid var(--yl)}.tool.ask{border-color:var(--yl)}.tool.error,.tool.denied{border-left:3px solid var(--rd)}.tool.done.writes{border-left-color:var(--gn)}
.tool .head{display:flex;align-items:center;gap:8px}.tool .name{font-family:var(--mono),ui-monospace,monospace;font-size:12px;color:var(--t2)}
.tool .what{flex:1;min-width:0;font-weight:600;overflow-wrap:anywhere}.tool .why{color:var(--t2);margin:4px 0 0}
.tool .state{font-size:12px;color:var(--t2);white-space:nowrap}.tool.done .state{color:var(--gn)}.tool.error .state,.tool.denied .state{color:var(--rd)}.tool.ask .state{color:var(--yl)}
.tool .acts{display:flex;gap:8px;margin-top:8px}.tool details{margin-top:6px;font-size:12px;color:var(--t2)}.tool summary{cursor:pointer}
.note{font-size:12px;color:var(--t2)}.note.bad{color:var(--rd)}.note.caution{color:var(--yl)}
.working{color:var(--t2);font-size:12px}.working::after{content:'';animation:dots 1.2s steps(4,end) infinite}
@keyframes dots{0%{content:''}25%{content:'.'}50%{content:'..'}75%{content:'...'}}
.composer{display:flex;gap:8px;padding:8px 20px 16px;flex:none}.composer form{flex:1;display:flex;gap:8px}.composer input{flex:1;padding:9px 12px}.composer button{min-width:64px}.composer button[hidden]{display:none}
.composer .stop{display:flex;align-items:center;justify-content:center;border-color:var(--cy);color:var(--cy)}.composer .stop svg{width:16px;height:16px;fill:currentColor;pointer-events:none}
.composer .mic{touch-action:none;user-select:none;min-width:0;width:38px;padding:0;display:flex;align-items:center;justify-content:center;flex:none}
.composer .mic svg{width:18px;height:18px;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round;pointer-events:none}
.composer .mic.listening{background:var(--rd);border-color:transparent;color:var(--on);animation:listening 1.4s ease-in-out infinite}
.composer .mic.starting,.composer .mic.writing{opacity:.6}
@keyframes listening{50%{opacity:.6}}
.voice{flex:none;padding:0 20px;font-size:12px;color:var(--t2)}.voice.off{display:none}
.config label.check{display:flex;align-items:center;gap:8px;cursor:pointer;color:var(--t1);height:30px}.config label.check input{width:16px;height:16px}
/* as a tab of FLY: the chat and what is written to it, in the room a tab has */
.app.tab{max-width:none}.app.tab .scroll{padding:0 12px}.app.tab .composer{padding:8px 12px 12px}.app.tab .voice{padding:0 12px}.app.tab .user{max-width:92%}.app.tab .empty{padding:16px 0}`

const json = (v) => (typeof v === 'string' ? v : JSON.stringify(v, (_, x) => (typeof x === 'bigint' ? String(x) : x), 2) ?? '')
const WORD = { ask: 'Waiting for your approval', run: 'Running', done: 'Done', error: 'Failed', denied: 'Not run' }
const cells = (line) => line.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim())
/** Lines of | a | b | under a |---|---| line, as a table. The text is escaped already. */
const tables = (text) => text.replace(/(^|\n)(\|.*\|)[ \t]*\n\|[ \t:|-]+\|[ \t]*((?:\n\|.*\|[ \t]*)*)\n?/g, (_, lead, head, body) =>
  `${lead}<table><thead><tr>${cells(head).map((c) => `<th>${c}</th>`).join('')}</tr></thead><tbody>${body.split('\n').filter(Boolean).map((r) => `<tr>${cells(r).map((c) => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table>`)
/** A little of Markdown: code between fences and backticks, and bold. The rest as it was written. */
export const marked = (text) => esc(text).split(/```[a-z]*\n?/).map((part, i) => (i % 2 ? `<pre>${part.replace(/\n$/, '')}</pre>`
  : tables(part).replace(/`([^`\n]+)`/g, '<code>$1</code>').replace(/\*\*([^*\n]+)\*\*/g, '<b>$1</b>'))).join('')

const tool = (t) => `<div class="tool ${t.state}${t.writes ? ' writes' : ''}">
  <div class="head"><span class="what">${esc(t.summary ?? t.name)}</span>${t.summary ? `<span class="name">${esc(t.name)}</span>` : ''}<span class="state">${WORD[t.state]}</span></div>
  ${t.writes && (t.input.reason ?? t.input.what) && t.summary ? `<p class="why">${esc(t.input.reason ?? '')}</p>` : ''}
  ${t.state === 'ask' ? `<div class="acts"><button class="primary" data-on="allow" data-id="${esc(t.id)}">Allow</button><button data-on="deny" data-id="${esc(t.id)}">Deny</button></div>` : ''}
  <details><summary>${t.result === undefined ? 'Input' : 'Input and result'}</summary><pre>${esc(json(t.input))}</pre>${t.result === undefined ? '' : `<pre>${esc(json(t.result).slice(0, 6000))}</pre>`}</details></div>`
const one = (i) => (i.kind === 'user' ? `<div class="user">${esc(i.text)}</div>` : i.kind === 'text' ? `<div class="text${i.live ? ' live' : ''}">${marked(i.text)}</div>`
  : i.kind === 'tool' ? tool(i) : `<div class="note ${i.tone ?? ''}">${esc(i.text)}</div>`)
export const chat = (items, busy, hasKey) => (items.length ? items.map(one).join('') + (busy && !items.some((i) => i.state === 'ask' || i.live) ? '<div class="working">Working</div>' : '')
  : `<div class="empty"><b>${hasKey ? 'Ask about the vehicle' : 'Add your Claude API key'}</b>${hasKey
    ? 'Claude can read the vehicle’s state, parameters, messages, missions and logs. Anything it would change on the vehicle is shown to you first, and runs only when you allow it.'
    : 'Open the settings at the top right and paste a key from the Claude Console. It is kept on this computer.'}</div>`)

const k = (n) => (n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n))
export const meter = (model, usage) => `${esc(model)}${usage.input + usage.output ? `  ·  ${k(usage.input)} in, ${k(usage.output)} out` : ''}`
export const config = (c, models, efforts) => `<div class="card"><form data-on="config">
  <label for="key">API key</label><input id="key" name="key" type="password" autocomplete="off" placeholder="${c.key ? `Saved: ${esc(c.key.slice(0, 10))}…${esc(c.key.slice(-4))}. Paste another to replace it` : 'sk-ant-…'}">
  <label for="model">Model</label><select id="model" name="model">${models.map(([id, name]) => `<option value="${id}"${id === c.model ? ' selected' : ''}>${esc(name)}</option>`).join('')}</select>
  <label for="effort">Effort</label><select id="effort" name="effort">${efforts.map((e) => `<option${e === c.effort ? ' selected' : ''}>${e}</option>`).join('')}</select>
  <label for="tab">FLY screen</label><label class="check"><input type="checkbox" id="tab" data-on="tab"${c.tab ? ' checked' : ''}>Show the chat as a tab</label>
  <div class="acts"><button class="primary" type="submit">Save</button><button type="button" data-on="clear">Clear Chat</button>${c.key ? '<button type="button" data-on="forget">Forget Key</button>' : ''}<span class="t2" id="saved"></span></div>
  </form></div>`
const composer = (s) => `<div class="voice${s.voice.said ? '' : ' off'}" id="voice" role="status">${esc(s.voice.said)}</div>
  <div class="composer"><form data-on="send" data-reset><input name="text" placeholder="Ask Claude to check, tune or plan…" autocomplete="off" required aria-label="Message">${mic(s.voice)}<button class="primary" id="send" type="submit"${s.busy ? ' hidden' : ''}>Send</button>
    <button class="stop" id="stop" type="button" data-on="stop" title="Stop" aria-label="Stop"${s.busy ? '' : ' hidden'}><svg viewBox="0 0 24 24"><rect x="4" y="4" width="16" height="16" rx="2.5"/></svg></button></form></div>`
export const page = (s) => `<div class="app">
  <div class="bar"><h1>Claude</h1><span class="t2 n" id="meter">${meter(s.modelName, s.usage)}</span><span class="grow"></span>
    <button class="icon${s.open ? ' on' : ''}" id="gear" data-on="gear" title="Settings" aria-label="Settings"><svg viewBox="0 0 24 24">${GEAR}</svg></button></div>
  <div class="config${s.open ? '' : ' off'}" id="config">${config(s.config, s.models, s.efforts)}</div>
  <div class="scroll"><div class="chat" id="chat">${chat(s.items, s.busy, !!s.config.key)}</div></div>
  ${composer(s)}</div>`
/** The chat alone, for a tab of the FLY screen: what was said, the calls that wait to be allowed, and where to write or speak. The settings stay on the plugin's own screen. */
export const tabPage = (s) => `<div class="app tab"><div class="scroll"><div class="chat" id="chat">${chat(s.items, s.busy, !!s.config.key)}</div></div>
  ${composer(s)}</div>`
