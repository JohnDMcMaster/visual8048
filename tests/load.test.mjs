// load.test.mjs [first] [states] [cycles]: game states loaded into the transistors, which then run the ROM next to the instruction model.
import fs from 'fs'; import { makeChip, Lockstep } from '../js/chip.js'; import { CPU } from '../js/cpu.js';
const D = new URL('../', import.meta.url).pathname, rd = f => { const b = fs.readFileSync(D + f); return b.buffer.slice(b.byteOffset, b.byteOffset + b.length); };
const [first = 0, count = 40, cyc = 40] = process.argv.slice(2).map(Number), meta = JSON.parse(fs.readFileSync(D + 'data/meta.json')), rom = new Uint8Array(rd('data/rom.bin'));
const chip = await makeChip(rd('engine/engine.wasm'), rd('data/net.bin'), meta), L = new Lockstep(chip, rom), c = new CPU(rom); chip.prepare(first + 1);
const t0 = c => { const d = c - 120000, k = Math.floor(d / 28), w = [0, 1, 0, 0, 0, 1, 1, 0, 1, 1]; return d >= 0 && k < 10 ? w[k] : 1; }, p1 = c => c < 150000 ? 255 : 255 ^ [0x88, 0x21, 0x14, 0x42, 0][Math.floor(c / 60000) % 5];
const input = c => { c.t0 = t0(c.cycles); c.p1in = p1(c.cycles); }; L.input = input; let ram = 0, T = 0, n = 0; const seen = new Set();
const same = m => { for (let a = 0; a < 64; a++) if (chip.ramByte(a) !== m[a]) ram++; };
for (let k = 0; k < count; k++) {
  const goal = 119000 + (first + k * 6) * 5231 + k * 13; while (c.cycles < goal) { input(c); c.step(); }
  const stop = c.cycles + 150000; while (seen.has(c.pc) && c.cycles < stop) { input(c); c.step(); }   // prefer code the transistors have not run yet
  const t = performance.now(); L.load(c.state); same(c.ram); for (let i = 0; i < cyc || !L.boundary; i++) { L.cycle(); n++; seen.add(L.ref.at); } const m = L.ref.ram.slice(); for (let h = 0; h < 12; h++) L.half(); same(m); /* the last write lands early in the next cycle */ T += performance.now() - t;
}
console.log(`states ${count}, ${n} machine cycles, ${seen.size} of 429 instructions of the ROM, checks ${L.checks}, wrong ${L.wrong.length}, wrong RAM bytes ${ram}, ${(T / count).toFixed(0)} ms per state`, L.wrong.slice(0, 6)); if (L.wrong.length || ram) process.exit(1);
