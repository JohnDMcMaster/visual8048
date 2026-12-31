// Runs the transistors, away from the page. Two jobs:
// 'play': takes the state of the running game again and again, loads it into the chip and runs the ROM on from there for a short window.
// 'chip': the chip runs alone; its P2.7 pin is the only source of what the terminal shows.
import { makeChip, Lockstep } from './chip.js'; import { Game, Uart } from './game.js';
let chip, look, game, solo, uart, mode = 'idle', busy = false, speed = 0, paused = true, dirty = false, last = 0, cyclesDone = 0, checks = 0, wrong = 0;
const WINDOW = 16;   // machine cycles shown per look
function report(L, extra = {}) {
  const values = chip.val.slice(), heat = chip.heat.slice(); chip.heat.fill(0); const ram = new Uint8Array(64); for (let a = 0; a < 64; a++) ram[a] = chip.ramByte(a);
  const pins = {}; for (const p in chip.pad) pins[p] = chip.pin(p); checks += L.checks; wrong += L.wrong.length; const bad = L.wrong.slice(0, 3); L.checks = 0; L.wrong = [];
  postMessage({ t: 'look', mode, values, heat, ram, pins, regs: { ...L.regs }, at: L.ref.at, op: L.ref.op, cycle: L.ref.cycles, phase: L.phase, checks, wrong, bad, ...extra }, [values.buffer, heat.buffer, ram.buffer]);
}
const settle = L => { for (const k of ['PC', 'IR', 'A', 'T', 'C', 'AC', 'F0', 'BS', 'P1', 'P2']) if (L.regs[k] === undefined) L.regs[k] = null; };
const tick = new MessageChannel(); tick.port1.onmessage = () => slice();
function schedule(ms = 0) { if (!busy) { busy = true; ms ? setTimeout(slice, ms) : tick.port2.postMessage(0); } }
function step() {   // one half clock in chip mode
  if (solo.phase === 0 && solo.left === 0) { if (game.solo) game.autopilot(); }
  const L = solo, end = L.half(); if (L.phase === 20) uart.sample(chip.pin('P27')); if (end) cyclesDone++; dirty = true; return end;
}
function slice() {
  busy = false; if (mode !== 'chip' || paused) return; const now = performance.now();
  if (speed > 0) { step(); flush(); schedule(1000 / speed); return; }        // speed: half clocks per second, 0 = as fast as possible
  while (performance.now() - now < 20) for (let i = 0; i < 30; i++) step();
  for (let n = 1 + (Math.random() * 4 | 0); n--;) while (!step());   // stop at the end of a cycle, not always the same one of a loop
  chip.heat.fill(0); while (!step());                                // the picture shows what this single machine cycle switched
  flush(); schedule();
}
function flush() { if (!dirty) return; dirty = false; const now = performance.now(), dt = now - last; report(solo, { waiting: game.waiting, rate: dt < 1000 && dt > 0 ? cyclesDone * 1000 / dt : 0 }); cyclesDone = 0; last = now; }
onmessage = async ({ data: m }) => {
  if (m.t === 'init') {
    chip = await makeChip(m.wasm, m.net, m.meta); chip.prepare(1 + (Math.random() * 1e6 | 0)); chip.heat.fill(0);
    look = new Lockstep(chip, m.rom); game = new Game(m.rom); game.char = () => {}; solo = new Lockstep(chip, m.rom, game.cpu); solo.input = () => game.input();
    uart = new Uart((c, ok) => { const t = game.tag(); game.screen.put(c, t); postMessage({ t: 'char', c, tag: t, ok }); }); postMessage({ t: 'ready' });
  } else if (m.t === 'look') {          // play mode: one look at the running game
    if (mode === 'chip') return; mode = 'play'; const t = performance.now(); look.load(m.cpu); chip.heat.fill(0); look.regs = {}; for (let i = 0; i < WINDOW || !look.boundary; i++) look.cycle(); settle(look); report(look, { ms: performance.now() - t });
  } else if (m.t === 'enter') {         // chip mode from the state of the game
    mode = 'chip'; game.state = m.game; solo.load(m.game.cpu); solo.checks = 0; solo.regs = {}; uart.n = -1; chip.heat.fill(0); paused = m.paused; speed = m.speed; last = performance.now(); dirty = true; settle(solo); flush(); schedule();
  } else if (m.t === 'boot') {          // power off and on: random charge on every node, then the real reset sequence
    mode = 'chip'; solo.boot(1 + (Math.random() * 1e6 | 0)); game.screen.clear(); game.keys.start = -1e9; game.keys.until = [0, 0]; uart.n = -1; chip.heat.fill(0); paused = m.paused; speed = m.speed; last = performance.now(); dirty = true; settle(solo); flush(); schedule();
  } else if (m.t === 'leave') {         // hand the game back: finish the instruction and the character on the line
    if (mode !== 'chip') return; paused = true; for (let i = 0; i < 600 && (uart.n >= 0 || !solo.boundary); i++) while (!step()); mode = 'idle'; postMessage({ t: 'left', game: game.state });
  } else if (m.t === 'run') { paused = m.paused; if (m.speed !== undefined) speed = m.speed; last = performance.now(); cyclesDone = 0; if (!paused) schedule(); }
  else if (m.t === 'step') { if (mode !== 'chip') return; chip.heat.fill(0); if (m.by === 'half') step(); else if (m.by === 'cycle') while (!step()); else do while (!step()); while (!solo.boundary); flush(); }
  else if (m.t === 'steer') game.steer(m.player, m.d); else if (m.t === 'send') game.send(m.ch); else if (m.t === 'solo') game.solo = m.on;
};
