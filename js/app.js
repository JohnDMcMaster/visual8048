import { Game, BIT, UP, LEFT, RIGHT, DOWN } from './game.js'; import { View, pinName } from './view.js';
const $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)], hex = (v, n = 2) => v === null || v === undefined ? '–'.repeat(n) : v.toString(16).toUpperCase().padStart(n, '0');
const RATE = 9600 * BIT;            // machine cycles per second in play mode: the terminal at 9600 baud
const ROUTINES = [[0x000, 'Waiting for a command'], [0x018, 'New round: clearing the field'], [0x028, 'Drawing the border'], [0x057, "Next player's turn"], [0x078, 'Waiting for the next move, polling the keys'], [0x082, 'Moving the cursor to the player'], [0x0a6, 'Choosing the direction'], [0x100, 'Marking who won'], [0x200, 'Reading the keys on port 1'], [0x219, 'Checking for walls and trails'], [0x257, 'Crash!'], [0x281, 'Drawing the border'], [0x28a, 'Moving the cursor'], [0x299, 'Drawing the trail'], [0x2b3, 'Crash!'], [0x2c7, 'Moving the cursor'], [0x2cb, 'Crash!'], [0x2d2, 'Moving the cursor'], [0x30f, 'Crash: counting the point'], [0x31b, 'Showing the scores'], [0x349, 'Moving the cursor'], [0x363, 'Setting the scores to 0'], [0x36c, 'Showing the scores'], [0x37b, 'Sending a text from the ROM'], [0x383, 'Waiting for a key on T0'], [0x38a, 'Receiving a key on T0'], [0x3ad, 'Sending a character on P2.7'], [0x3db, 'Sending a character: waiting one bit time']];
const doing = pc => { let r = ''; for (const [a, t] of ROUTINES) if (pc >= a) r = t; return r; };
const get = async (f, kind) => { const r = await fetch(f); if (!r.ok) throw new Error(`${f}: ${r.status}`); return r[kind](); };
async function main() {
  if (location.protocol === 'file:') throw new Error('Open this page through a web server: run ./serve.sh and go to http://localhost:8048');
  const [meta, layout, net, dev, boxes, romb, list, wasm] = await Promise.all([get('data/meta.json', 'json'), get('data/layout.bin', 'arrayBuffer'), get('data/net.bin', 'arrayBuffer'), get('data/dev.bin', 'arrayBuffer'), get('data/nodebox.bin', 'arrayBuffer'), get('data/rom.bin', 'arrayBuffer'), get('data/rom.json', 'json'), get('engine/engine.wasm', 'arrayBuffer')]);
  const rom = new Uint8Array(romb), D = new Uint16Array(dev), box = new Uint16Array(boxes), view = new View($('#gl'), $('#over'), meta, layout, box), boxOf = n => box.subarray(n * 4, n * 4 + 4);
  $('#counts').textContent = `${meta.transistors.toLocaleString('en')} transistors and ${meta.nodes.toLocaleString('en')} wires`;
  // ---- names of nodes
  const name = new Map(); const say = (n, t) => { if (!name.has(n)) name.set(n, t); };
  for (const p in meta.pads) say(meta.pads[p].node, p === 'VSS' ? 'Ground (VSS)' : p === 'VCC' ? '+5 V (VCC)' : 'Pin ' + pinName(p));
  const LONG = { PC: 'Address bit', IR: 'Instruction register bit', A: 'Accumulator bit', T: 'Timer bit', P1: 'Port 1 latch, bit', P2: 'Port 2 latch, bit', C: 'Carry flag', AC: 'Half-carry flag', F0: 'Flag F0', BS: 'Register bank select', F1: 'Flag F1', MB: 'Memory bank flag' };
  for (const r in meta.reg) meta.reg[r].bits.forEach(([n], i) => say(n, meta.reg[r].bits.length > 1 ? `${LONG[r]} ${i}` : LONG[r]));
  meta.ram.forEach((w, a) => w.forEach(([q, r], b) => { say(q, `RAM ${hex(a)}, bit ${b}`); say(r, `RAM ${hex(a)}, bit ${b}, inverted side`); }));
  // ---- the game on the instruction model
  let mode = 'play', paused = false, speed = 0, worker, ready = false, inflight = false, lookDue = 0, sel = -1, waiting = true, lastLook = null, chipWaiting = false, moving = false, panelAt = 0;
  const game = new Game(rom); game.run(1);
  // ---- terminal
  const crt = $('#crt').getContext('2d'); let screenDirty = true;
  const PH = ['#8fe3a2', '#59d8e8', '#ffa257'];
  function drawScreen() {
    const s = game.screen, W = 1200, H = 648, cw = W / 82, ch = H / 25.2; crt.fillStyle = '#0a100c'; crt.fillRect(0, 0, W, H); crt.font = `600 ${ch * .82}px ui-monospace, "DejaVu Sans Mono", Menlo, Consolas, monospace`; crt.textAlign = 'center'; crt.textBaseline = 'middle';
    for (let y = 0; y < 24; y++) for (let x = 0; x < 80; x++) { const c = s.c[y * 80 + x]; if (c === 32) continue; const X = (x + 1) * cw, Y = (y + .6) * ch, t = c === 47 || c === 92 || c === 42 ? s.k[y * 80 + x] : 0;
      if (c === 37) { crt.fillStyle = '#2f6b40'; crt.fillRect(X, Y, cw + .5, ch + .5); } else { crt.fillStyle = c === 33 ? '#ff5b47' : PH[t]; crt.fillText(String.fromCharCode(c), X + cw / 2, Y + ch / 2); } }
    crt.fillStyle = '#8fe3a2aa'; crt.fillRect((s.x + 1) * cw, (s.y + .6) * ch + ch * .82, cw, ch * .12);
  }
  // ---- panels
  const regs = $('#regs'), R = [['PC', 'Address', 3], ['IR', 'Instruction', 2], ['A', 'Accumulator', 2], ['P1', 'Port 1', 2], ['P2', 'Port 2', 2], ['FL', 'Flags', 0]], cellOf = {};
  for (const [k, t] of R) { const tr = regs.insertRow(); tr.innerHTML = `<th scope="row">${t}</th><td class="h"></td><td class="b"></td>`; cellOf[k] = tr; tr.cells[1].onclick = tr.cells[2].onclick = () => k !== 'FL' && show(meta.reg[k].bits.map(b => b[0]), t); }
  const ram = $('#ram'), rb = []; for (let a = 0; a < 64; a++) { if (a % 8 === 0) { const s = document.createElement('span'); s.textContent = hex(a); ram.append(s); } const b = document.createElement('button'); b.textContent = '00'; b.title = a < 8 ? `Register R${a}` : a < 24 ? (a < 20 ? 'Stack' : ({ 20: 'Score of player 1', 21: 'Score of player 2', 22: 'Speed', 23: 'Field, last byte' })[a]) : a < 32 ? `Register R${a - 24} of bank 1` : 'Field: one bit per occupied cell'; b.setAttribute('aria-label', `RAM byte ${hex(a)}`); b.onclick = () => show(meta.ram[a].map(w => w[0]), `RAM ${hex(a)}`); ram.append(b); rb.push(b); }
  const pins = $('#pins'), pb = {}; for (const p in meta.pads) if (!['VSS', 'VCC', 'VDD', 'VBB_TEST', 'XTAL2'].includes(p)) { const b = document.createElement('button'); b.textContent = pinName(p); b.onclick = () => { choose(meta.pads[p].node); view.goto(boxOf(meta.pads[p].node), 3); }; pins.append(b); pb[p] = b; }
  const code = $('#code'), byAddr = new Map(list.map((l, i) => [l[0], i])), rows = [...Array(9)].map(() => { const li = document.createElement('li'); li.innerHTML = '<span></span><b></b><span></span>'; code.append(li); return li; }); let top = 0;
  const pretty = s => s.replace(/0x([0-9A-F]+)/g, '$1h').replace(',', ', ');
  function panels(m) {
    const g = m.regs; for (const [k, , n] of R) { const [, h, b] = cellOf[k].cells; if (k === 'FL') { h.textContent = ''; b.innerHTML = [['C', 'C'], ['AC', 'AC'], ['F0', 'F0'], ['BS', 'BS']].map(([r, t]) => g[r] ? `<b>${t}</b>` : t).join(' '); continue; } const v = g[k]; h.textContent = hex(v, n); const w = meta.reg[k].bits.length; b.innerHTML = v === null || v === undefined ? '' : [...v.toString(2).padStart(w, '0')].map(c => c === '1' ? '<b>1</b>' : '0').join(''); }
    m.ram.forEach((v, a) => { const t = hex(v), b = rb[a]; const n = b.textContent !== t; if (n) b.textContent = t; b.classList.toggle('new', n); }); for (const p in pb) pb[p].classList.toggle('hi', m.pins[p] === 1);
    const i = byAddr.get(m.at); $('#now').textContent = doing(m.at); if (i !== undefined) { if (i < top + 1 || i > top + 7) top = Math.max(0, Math.min(list.length - 9, i - 3)); rows.forEach((li, j) => { const l = list[top + j]; li.className = top + j === i ? 'on' : ''; li.children[0].textContent = hex(l[0], 3); li.children[1].textContent = pretty(l[3]); li.children[2].textContent = l[4]; }); }
    const p = $('#proof'); p.className = m.wrong ? 'bad' : 'ok'; p.textContent = m.wrong ? `${m.wrong} of ${m.checks.toLocaleString('en')} comparisons with the model differ. Last: ${m.bad.map(x => `${x.what} ${hex(x.got)} instead of ${hex(x.want)} at ${hex(x.at, 3)}`)[0] ?? ''}` : `Transistors and model agree in all ${m.checks.toLocaleString('en')} comparisons` + (mode === 'chip' && m.rate > 5 && !paused && !speed ? `. ${Math.round(m.rate)} machine cycles per second` : '');
    if (sel >= 0) level();
  }
  // ---- clicking wires
  const card = $('#card'); let group = null, cardText = null;
  const near = n => { const s = new Set(); for (let i = 0; i < D.length; i += 8) { if (D[i + 3] === n) { s.add(D[i + 2]); s.add(D[i + 4]); } } s.delete(meta.pads.VSS.node); s.delete(meta.pads.VCC.node); s.delete(n); return s; };
  function level() { const v = lastLook?.values[sel]; const e = card.querySelector('.lv'); if (e) e.textContent = v === 1 ? 'high' : v === 0 ? 'low' : 'unknown'; }
  function choose(n, layer) {
    group = null; if (n === null || n === undefined || n < 0) { sel = -1; card.hidden = true; view.select(-1); return; } sel = n; let gates = 0, ends = 0, load = 0; for (let i = 0; i < D.length; i += 8) { if (D[i + 3] === n) D[i + 5] && (D[i + 2] === n || D[i + 4] === n) ? load++ : gates++; if (D[i + 2] === n || D[i + 4] === n) ends++; }
    const N = near(n); view.select(n, N); card.hidden = false; card.innerHTML = `<button class="x" aria-label="Close">×</button><h2></h2><p>Now <b class="lv"></b>${layer ? `, clicked on ${{ diff: 'diffusion', poly: 'poly', metal: 'metal', contact: 'a contact', buried: 'a buried contact' }[layer]}` : ''}</p><p>Controls <b>${gates}</b> transistor${gates === 1 ? '' : 's'} and is a source or drain of <b>${ends}</b>.${load ? ' It has its own pull-up.' : ''}</p>${N.size ? '<p>Tinted: what it switches.</p>' : ''}<div class="more"><button class="go">Zoom to it</button></div>`;
    card.querySelector('h2').textContent = name.get(n) ?? `Wire ${n}`; card.querySelector('.x').onclick = () => choose(-1); card.querySelector('.go').onclick = () => view.goto(boxOf(n), 1.6); level();
  }
  function show(nodes, title) { choose(-1); group = nodes; const b = [65535, 65535, 0, 0]; const small = nodes.map(boxOf); for (const q of small) { b[0] = Math.min(b[0], q[0]); b[1] = Math.min(b[1], q[1]); b[2] = Math.max(b[2], q[2]); b[3] = Math.max(b[3], q[3]); } view.select(65000, nodes); view.goto(b, 1.25); card.hidden = false; card.innerHTML = `<button class="x" aria-label="Close">×</button><h2></h2><p>${nodes.length} wires, tinted.</p>`; card.querySelector('h2').textContent = title; card.querySelector('.x').onclick = () => choose(-1); }
  view.onpick = p => choose(p ? p.node : -1, p?.layer);
  // ---- worker
  worker = new Worker('js/worker.js', { type: 'module' }); worker.onerror = e => fail(e.message || 'The simulation stopped.');
  worker.onmessage = ({ data: m }) => {
    if (m.t === 'ready') { ready = true; $('#loading').hidden = true; }
    else if (m.t === 'look') { if (m.mode === 'play') { inflight = false; lookDue = performance.now() + Math.max(40, m.ms); if (mode !== 'play') return; } else { if (mode !== 'chip') return; if (m.waiting !== chipWaiting) { chipWaiting = m.waiting; hints(); } } lastLook = m; const calm = m.mode === 'play' || (!paused && (!speed || speed >= 30)); view.state(m.values, m.heat, calm, !paused, m.mode === 'chip'); if (!calm || performance.now() - panelAt > 330) { panelAt = performance.now(); panels(m); } }
    else if (m.t === 'char') { game.screen.put(m.c, m.tag); screenDirty = true; }
    else if (m.t === 'left') { game.state = { ...m.game, screen: game.screen.state }; moving = false; mode = 'play'; paused = false; last = performance.now(); ui(); }
  };
  worker.postMessage({ t: 'init', wasm, net, meta, rom });
  // ---- modes and buttons
  function ui() { const c = mode === 'chip'; $('#m-play').setAttribute('aria-checked', !c); $('#m-chip').setAttribute('aria-checked', c); $('#chipctl').hidden = !c; $('#pause').textContent = paused ? 'Run' : 'Pause'; $('#modetext').textContent = c ? 'The transistors run the ROM on their own. The terminal shows only what they send on pin P2.7, about one character every second and a half.' : 'The game runs at full speed. The chip shows short stretches of it, run on the transistors.'; hints(); }
  function hints() { const w = mode === 'chip' ? chipWaiting : game.waiting; $('#start').disabled = $('#zero').disabled = !w; const two = $('#solo').checked ? '' : ' Player 2: <kbd>←</kbd> <kbd>↑</kbd> <kbd>↓</kbd> <kbd>→</kbd> or <kbd>I</kbd> <kbd>J</kbd> <kbd>K</kbd> <kbd>L</kbd>.'; $('#help').innerHTML = `Steer with <kbd>W</kbd> <kbd>A</kbd> <kbd>S</kbd> <kbd>D</kbd>${$('#solo').checked ? ' or the arrow keys' : ''}.${two} ${w ? '<kbd>1</kbd> to <kbd>9</kbd> starts a round.' : ''}`; }
  const send = ch => { if (mode === 'chip') worker.postMessage({ t: 'send', ch }); else if (game.send(ch)) hints(); }, steer = (player, d) => { if (mode === 'chip') worker.postMessage({ t: 'steer', player, d }); else game.steer(player, d); };
  $('#m-chip').onclick = () => { if (mode === 'chip' || !ready || moving) return; let n = 0; while (!game.between && n++ < 5000) { game.input(); game.cpu.step(); game.wrote(); } mode = 'chip'; paused = false; chipWaiting = game.waiting; screenDirty = true; worker.postMessage({ t: 'enter', game: game.state, paused, speed }); ui(); };
  $('#m-play').onclick = () => { if (mode === 'play' || moving) return; moving = true; $('#modetext').textContent = 'Finishing the character on the line…'; worker.postMessage({ t: 'leave' }); };
  const run = p => { paused = p; worker.postMessage({ t: 'run', paused, speed }); ui(); };
  $('#pause').onclick = () => run(!paused); $('#pace').onchange = e => { speed = +e.target.value; run(paused); }; $$('[data-step]').forEach(b => b.onclick = () => { if (!paused) run(true); worker.postMessage({ t: 'step', by: b.dataset.step }); });
  $('#boot').onclick = () => { game.screen.clear(); game.screen.esc = false; screenDirty = true; chipWaiting = false; hints(); worker.postMessage({ t: 'boot', paused, speed }); };
  $('#start').onclick = () => { send($('#level').value); $('#crt').focus({ preventScroll: true }); }; $('#zero').onclick = () => send('R'); $('#solo').onchange = e => { game.solo = e.target.checked; worker.postMessage({ t: 'solo', on: game.solo }); hints(); }; $('#crt').onclick = () => $('#crt').focus();
  $$('#pad button').forEach(b => b.onpointerdown = () => steer(0, +b.dataset.d));
  $$('#layers button[data-l]').forEach(b => b.onclick = () => { const l = b.dataset.l, on = b.getAttribute('aria-pressed') !== 'true'; b.setAttribute('aria-pressed', on); view.show[l] = on; if (l === 'diff') view.show.buried = on; view.dirty = true; }); $('#back').onchange = e => view.setBack(e.target.value); $('#activity').oninput = e => { view.activity = e.target.value / 100; try { localStorage.activity = e.target.value; } catch {} }; try { if (localStorage.activity) { $('#activity').value = localStorage.activity; view.activity = $('#activity').value / 100; } } catch {} $('#fit').onclick = () => view.fit();
  addEventListener('keydown', e => {
    if (e.ctrlKey || e.altKey || e.metaKey || e.shiftKey && e.key.startsWith('Arrow') || /SELECT|INPUT|TEXTAREA/.test(e.target.tagName) && e.target.type !== 'checkbox' && e.key.startsWith('Arrow')) return; const k = e.key.toLowerCase(), one = $('#solo').checked ? 0 : 1;
    const wasd = { w: UP, a: LEFT, s: DOWN, d: RIGHT }[k], arrow = { arrowup: UP, arrowleft: LEFT, arrowdown: DOWN, arrowright: RIGHT }[k], ijkl = { i: UP, j: LEFT, k: DOWN, l: RIGHT }[k];
    if (wasd) steer(0, wasd); else if (arrow) { steer(one, arrow); e.preventDefault(); } else if (ijkl && one) steer(1, ijkl); else if (/^[1-9]$/.test(k)) send(k); else if (k === 'r') send('R'); else if (k === 'escape') choose(-1); });
  // ---- main loop
  let last = performance.now(); game.onchar = () => { screenDirty = true; };
  function frame(t) {
    requestAnimationFrame(frame); const dt = Math.min(50, Math.max(0, t - last)); last = t;
    if (mode === 'play' && ready) { game.run(Math.round(RATE * dt / 1000)); if (game.waiting !== waiting) { waiting = game.waiting; hints(); } if (!inflight && performance.now() >= lookDue) { inflight = true; worker.postMessage({ t: 'look', cpu: game.cpu.state }); } }
    if (screenDirty) { screenDirty = false; drawScreen(); } view.frame(dt);
  }
  document.addEventListener('visibilitychange', () => { if (mode === 'chip') worker.postMessage({ t: 'run', paused: paused || document.hidden, speed }); });   // no heat for a hidden tab
  ui(); drawScreen(); requestAnimationFrame(frame); window.visual8048 = { game, view, choose, meta, get last() { return lastLook; }, get mode() { return mode; } };
}
function fail(t) { const l = $('#loading'); l.hidden = false; l.textContent = t; }
main().catch(e => { console.error(e); fail(e.message); });
