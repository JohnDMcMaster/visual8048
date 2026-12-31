// The instruction model in js/cpu.js against archive/v22/rom/sim48.py: random programs, then 900,000 cycles of the game with keys.
import { execFileSync } from 'child_process'; import { CPU } from '../js/cpu.js';
const P = JSON.parse(execFileSync('python3', [new URL('dump_trace.py', import.meta.url).pathname], { maxBuffer: 1e9 })); let n = 0; const ops = new Set();
const t0 = c => { const d = c - 120000, k = Math.floor(d / 28), w = [0, 1, 0, 0, 0, 1, 1, 0, 1, 1]; return d >= 0 && k < 10 ? w[k] : 1; }, p1 = c => c < 150000 ? 255 : 255 ^ [0x88, 0x21, 0x14, 0x42, 0][Math.floor(c / 60000) % 5];
for (const { rom, trace, game } of P) {
  const c = new CPU(Uint8Array.from(Buffer.from(rom, 'hex')));
  for (const t of trace) {
    for (let k = 0; k < (game ? 7 : 1); k++) { if (game) { c.t0 = t0(c.cycles); c.p1in = p1(c.cycles); } c.step(); ops.add(c.op); n++; }
    const g = [c.pc, c.a, c.psw, c.f1, c.timer, c.p1, c.p2, c.cycles, c.ram.reduce((s, v, i) => s + v * (i + 1), 0)];
    if (g.join() !== t.join()) { console.log('DIFFERENT after', n, 'at', c.at.toString(16), 'op', c.op.toString(16), g, t); process.exit(1); }
  }
}
console.log('instruction model equals sim48.py:', P.length - 1, 'random programs and the game,', n, 'instructions,', ops.size, 'opcodes');
