// The board around the chip: serial terminal on P2.7, keys on port 1, commands on T0. Behaviour as in archive/v22/rom/play.py.
import { CPU } from './cpu.js';
export const BIT = 28, UP = 8, LEFT = 4, RIGHT = 2, DOWN = 1;   // machine cycles per serial bit; key bits (active low on the pins)
export class Screen {   // 80 x 24, VT52 style
  constructor() { this.c = new Uint8Array(1920); this.k = new Uint8Array(1920); this.clear(); this.esc = false; }
  clear() { this.c.fill(32); this.k.fill(0); this.x = this.y = 0; }
  down() { if (this.y < 23) this.y++; else { this.c.copyWithin(0, 80); this.c.fill(32, 1840); this.k.copyWithin(0, 80); } }
  put(c, tag = 0) {
    if (this.esc) { this.esc = false; const k = String.fromCharCode(c); if (k === 'A') this.y = Math.max(0, this.y - 1); else if (k === 'B') this.y = Math.min(23, this.y + 1); else if (k === 'C') this.x = Math.min(79, this.x + 1); else if (k === 'D') this.x = Math.max(0, this.x - 1); else if (k === 'H') this.x = this.y = 0; else if (k === 'E') this.clear(); }
    else if (c === 27) this.esc = true; else if (c === 10) this.down(); else if (c === 13) this.x = 0;
    else if (c === 8) { if (this.x) this.x--; else if (this.y) { this.x = 79; this.y--; } }
    else if (c >= 32) { const i = this.y * 80 + this.x; this.c[i] = c; this.k[i] = tag; if (++this.x === 80) { this.x = 0; this.down(); } }
  }
  get state() { return { c: this.c.slice(), k: this.k.slice(), x: this.x, y: this.y, esc: this.esc }; }
  set state(s) { this.c.set(s.c); this.k.set(s.k); this.x = s.x; this.y = s.y; this.esc = s.esc; }
}
export class Uart {   // decodes the P2.7 pin alone: call once per machine cycle with its level
  constructor(out) { this.out = out; this.n = -1; }
  sample(v) { if (this.n < 0) { if (!v) { this.n = 0; this.w = 0; this.i = 0; } return; } if (++this.n === (this.i + .5) * BIT) { this.w |= v << this.i; if (++this.i === 10) { this.n = -1; let p = 0; for (let b = 1; b < 9; b++) p ^= this.w >> b & 1; this.out(this.w >> 1 & 127, !(this.w & 1) && (this.w >> 9 & 1) === 1 && !p); } } }
}
export class Game {
  constructor(rom, onchar) { this.cpu = new CPU(rom); this.screen = new Screen(); this.onchar = onchar; this.keys = { rx: 0, start: -1e9, held: [0, 0], until: [0, 0] }; this.tx = 0; this.txn = 0; this.solo = true; this.p2 = 255; }
  get waiting() { const p = this.cpu.pc; return (p === 0x383 || p === 0x384 || p === 0x386) && this.cpu.cycles > this.keys.start + 12 * BIT; }
  send(ch) { if (!this.waiting) return false; const v = ch.charCodeAt(0); let p = 0; for (let i = 0; i < 7; i++) p ^= v >> i & 1; this.keys.rx = v << 1 | p << 8 | 512; this.keys.start = this.cpu.cycles + 50; return true; }
  steer(pl, d) { this.keys.held[pl] = d; this.keys.until[pl] = this.cpu.cycles + 70000; }   // held for less than one move, the program looks once or a few times per move
  input() {   // pin levels for the next instruction
    const c = this.cpu, k = this.keys, i = Math.floor((c.cycles - k.start) / BIT); c.t0 = i >= 0 && i < 10 ? k.rx >> i & 1 : 1;
    for (let p = 0; p < 2; p++) if (c.cycles > k.until[p]) k.held[p] = 0; c.p1in = 255 ^ (k.held[0] << 4 | k.held[1]);
  }
  wrote() { const c = this.cpu; if (c.op !== 0x9a && c.op !== 0x8a) return; this.tx |= (c.p2 >> 7) << this.txn; if (++this.txn === 10) { const v = this.tx >> 1 & 127; this.tx = this.txn = 0; this.char(v); } }
  char(v) { const t = this.tag(); this.screen.put(v, t); this.onchar?.(v, t); }
  tag() { return this.cpu.psw & 32 ? 2 : 1; }                      // F0 = whose move it is; only used to colour the trails
  get between() { return this.txn === 0; }                         // no character on the line
  run(cycles) { const c = this.cpu, end = c.cycles + cycles; while (c.cycles < end) { this.input(); c.step(); this.wrote(); } if (this.solo) this.autopilot(); }
  // Player 2 by computer (not in the ROM): away from walls and trails, towards the longest clear run.
  autopilot() {
    const c = this.cpu, x = 18 - c.ram[4], y = c.ram[5]; if (this.waiting || x < 0 || x > 18 || y > 10) return; const g = this.screen.c, free = (a, b) => a >= 0 && a < 19 && b >= 0 && b < 11 && g[(1 + 2 * b) * 80 + 2 + 4 * a] === 32, cur = c.ram[1] & 15; let best = 0, dir = 0;
    for (const [d, dx, dy] of [[UP, 0, -1], [LEFT, -1, 0], [RIGHT, 1, 0], [DOWN, 0, 1]]) { let n = 0; while (free(x + dx * (n + 1), y + dy * (n + 1))) n++; const w = n + (d === cur ? 2 : 0); if (n && w > best) { best = w; dir = d; } } if (dir) this.steer(1, dir);
  }
  get state() { return { cpu: this.cpu.state, screen: this.screen.state, keys: structuredClone(this.keys), solo: this.solo }; }
  set state(s) { this.cpu.state = s.cpu; this.screen.state = s.screen; this.keys = structuredClone(s.keys); this.solo = s.solo; this.tx = this.txn = 0; }
}
