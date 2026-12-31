// boot.test.mjs [seed] [cycles]: power-up with random charge, real reset, then the ROM, with nothing but the pins driven.
import fs from 'fs'; import { makeChip, Lockstep } from '../js/chip.js';
const D = new URL('../', import.meta.url).pathname, rd = f => { const b = fs.readFileSync(D + f); return b.buffer.slice(b.byteOffset, b.byteOffset + b.length); }, [seed = 1, n = 1500] = process.argv.slice(2).map(Number);
const chip = await makeChip(rd('engine/engine.wasm'), rd('data/net.bin'), JSON.parse(fs.readFileSync(D + 'data/meta.json'))), L = new Lockstep(chip, new Uint8Array(rd('data/rom.bin')));
let c = 0, w = 0; for (let k = 0; k < 6; k++) { L.boot(seed * 100 + k); for (let i = 0; i < n; i++) L.cycle(); c += L.checks; w += L.wrong.length; if (L.wrong.length) console.log('power-up', seed * 100 + k, L.wrong.slice(0, 3)); } console.log(`6 power-ups, ${n} cycles each: checks ${c}, wrong ${w}`); if (w) process.exit(1);
