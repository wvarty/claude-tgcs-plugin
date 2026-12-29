// The page's own script: the microphone is held to speak. It tells the plugin's worker when the button goes down and when it is let
// go, by the pointer or by Space or Enter; everything else of the page is drawn and heard by the worker.
let held = false
const mic = (at) => (at instanceof Element ? at.closest('#mic') : null)
const down = () => { if (!held) { held = true; plugin.send({ mic: 'down' }) } }
const up = () => { if (held) { held = false; plugin.send({ mic: 'up' }) } }

document.addEventListener('pointerdown', (e) => {
  const el = e.button === 0 ? mic(e.target) : null
  if (!el) return
  // the release comes here wherever the pointer is by then
  try { el.setPointerCapture(e.pointerId) } catch { /* a pointer that is gone already */ }
  down()
})
for (const type of ['pointerup', 'pointercancel']) document.addEventListener(type, up)
document.addEventListener('keydown', (e) => { if ((e.key === ' ' || e.key === 'Enter') && !e.repeat && mic(e.target)) { e.preventDefault(); down() } })
document.addEventListener('keyup', (e) => { if (e.key === ' ' || e.key === 'Enter') up() })
addEventListener('blur', up)
document.addEventListener('visibilitychange', () => { if (document.hidden) up() })
// a press on it is no click of a form
document.addEventListener('click', (e) => { if (mic(e.target)) e.preventDefault() })
