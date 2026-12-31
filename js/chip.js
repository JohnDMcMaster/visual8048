// The transistors. Chip: engine + pads. Lockstep: Chip next to the instruction model, one machine cycle at a time.
import { CPU } from './cpu.js';
const PINS = { EA: 0, SS_N: 1, INT_N: 1, T0: 1, T1: 1, RESET_N: 0 };
export class Chip {
  constructor(instance, netbuf, meta) {
    const e = this.e = instance.exports, [N, M] = new Uint32Array(netbuf, 0, 2), cap = new Float64Array(netbuf, 8, N), wl = new Float64Array(netbuf, 8 + 8 * N, M), d = new Uint16Array(netbuf, 8 + 8 * (N + M), 4 * M);
    this.meta = meta; this.N = N; e.begin(N); cap.forEach((c, i) => e.node(i, c)); for (let j = 0; j < M; j++) e.fet(d[j], d[M + j], d[2 * M + j], d[3 * M + j], wl[j]);
    this.pad = {}; for (const k in meta.pads) this.pad[k] = meta.pads[k].node;
    this.val = new Int8Array(e.memory.buffer, e.values(), N); this.heat = new Uint8Array(e.memory.buffer, e.heats(), N);
    this.db = [...Array(8)].map((_, i) => 'DB' + i); this.halves = 0;
  }
  put(p, v) { this.e.drive(this.pad[p], v ?? -1, 0); }
  pin(p) { return this.val[this.pad[p]]; }
  // Power-up: every node starts with a random charge, then only the pins are driven.
  power(seed = 1) {
    const e = this.e; e.finish(seed); this.put('VCC', 1); this.put('VDD', 1); this.put('VSS', 0); for (const p in PINS) this.put(p, PINS[p]);
    let r = seed * 2654435761 >>> 0; const rnd = () => (r ^= r << 13, r ^= r >>> 17, r ^= r << 5, r >>> 9 & 1), fix = new Set(['VCC', 'VDD', 'VSS', 'XTAL1', 'XTAL2', ...Object.keys(PINS)].map(p => this.pad[p]));
    for (let i = 0; i < this.N; i++) if (!fix.has(i)) e.drive(i, rnd(), 1); e.advance(400);
    for (let i = 0; i < this.N; i++) if (!fix.has(i)) e.drive(i, -1, 1); e.advance(300);
    this.halves = 0; this.lat = null; this.ale = 0; this.mem = null; this.bus = false;
  }
  half() { const x = this.halves++ & 1 ? 0 : 1; this.put('XTAL1', x); this.put('XTAL2', 1 - x); this.e.advance(60); this.board(); }
  // External program memory (only while mem is set): latches the address when ALE falls, drives the bus while PSEN is low.
  board() {
    const a = this.pin('ALE'); this.fell = this.ale === 1 && a === 0; this.ale = a;
    if (this.fell) this.lat = this.db.reduce((s, p, i) => s | this.pin(p) << i, 0) | this.pin('P20') << 8 | this.pin('P21') << 9 | this.pin('P22') << 10 | this.pin('P23') << 11;
    const on = !!this.mem && this.lat !== null && this.pin('PSEN_N') === 0;
    if (on || this.bus) this.db.forEach((p, i) => this.put(p, on ? (this.mem[this.lat] ?? 0) >> i & 1 : null)); this.bus = on;
  }
  // Release reset like a board that is synchronised to ALE, stop in the half clock in which ALE falls for the fetch at 000.
  reset() { let k = -1; this.put('RESET_N', 0); while (this.halves < 420) this.half(); while (!this.fell) this.half(); for (k = 0; k < 6; k++) this.half(); this.put('RESET_N', 1); do this.half(); while (!this.fell); }
  reg(name) { return this.meta.reg[name].bits.reduce((s, [n, inv], i) => s | (this.val[n] ^ inv) << i, 0); }
  ramByte(a) { return this.meta.ram[a].reduce((s, [q], i) => s | this.val[q] << i, 0); }
  // Snapshot 0: reset done, EA high, about to fetch address 0 from the bus.
  prepare(seed = 1) { this.power(seed); this.mem = new Uint8Array(16); this.put('EA', 1); this.reset(); this.e.save(0); this.snap = this.halves; }
  // Load a state of the instruction model: the 64 RAM bytes are written into their cells, everything else goes in through the pins,
  // by a short program on the bus: MOV A,#p2; OUTL P2,A; MOV A,#psw; MOV PSW,A; MOV A,#a; JMP pc. Then EA goes low and the chip continues in its own ROM.
  load(s) {
    const e = this.e; e.restore(0); this.halves = this.snap; this.ale = 0; this.fell = true; this.bus = false; this.lat = 0;
    this.mem = Uint8Array.of(0x23, s.p2, 0x3a, 0x23, s.psw, 0xd7, 0x23, s.a, s.pc >> 8 << 5 | 4, s.pc & 255); this.put('T0', s.t0); this.setP1(s.p1in);
    const cells = this.meta.ram; for (let a = 0; a < 64; a++) for (let b = 0; b < 8; b++) { const v = s.ram[a] >> b & 1; e.drive(cells[a][b][0], v, 1); e.drive(cells[a][b][1], 1 - v, 1); }
    e.advance(60); for (const w of cells) for (const [q, r] of w) { e.drive(q, -1, 1); e.drive(r, -1, 1); } e.advance(60);
    for (let h = 0; h < 11 * 30; h++) { if (h === 10 * 30 + Chip.EA_PHASE) { this.put('EA', 0); this.mem = null; } this.half(); }
  }
  setP1(v) { for (let i = 0; i < 8; i++) this.put('P1' + i, v >> i & 1 ? null : 0); }   // a key pulls its pin low, otherwise the pin floats on the chip's own pull-up
}
Chip.EA_PHASE = 20;
export class Lockstep {
  constructor(chip, rom, ref = new CPU(rom)) { this.chip = chip; this.ref = ref; this.regs = {}; this.clear(); this.input = () => {}; }
  clear() { this.checks = 0; this.wrong = []; this.left = 0; this.phase = 0; this.prev = null; this.regs = {}; }
  load(s) { this.chip.load(s); this.ref.state = s; this.fresh = false; this.p1in = s.p1in; this.left = 0; this.phase = 0; this.prev = null; }
  boot(seed) { const c = this.chip; c.power(seed); c.reset(); this.ref.reset(); this.clear(); this.fresh = true; this.p1in = undefined; for (let a = 0; a < 64; a++) this.ref.ram[a] = c.ramByte(a); }   // RAM, accumulator and carries are random after power-up: the model takes over what the chip woke up with
  check(what, got, want) { this.checks++; if (got !== want && this.wrong.length < 50) this.wrong.push({ what, got, want, at: this.ref.at, cycle: this.ref.cycles }); return got; }
  // One half clock. Phase 0 is the half clock in which ALE falls; the chip is there after load() and reset().
  half() {
    const c = this.chip, r = this.ref, g = this.regs, h = this.phase;
    if (h === 0 && this.left === 0) { this.input(r); c.put('T0', r.t0); if (r.p1in !== this.p1in) c.setP1(this.p1in = r.p1in); this.old = this.prev; this.table = [0xa3, 0xb3, 0xe3].includes(r.rom[r.pc & 1023]) ? (r.rom[r.pc & 1023] === 0xe3 ? 0x300 : (r.pc + 1) & 0xf00) | r.a : -1; this.n = this.left = r.step(); this.prev = { a: r.a, psw: r.psw, p1: r.p1, p2: r.p2 }; }
    const i = this.n - this.left, first = i === 0;
    if (h === 2) g.PC = this.check('PC', c.reg('PC'), i && this.table >= 0 ? this.table : (r.at & 0x800) | ((r.at + i) & 0x7ff))   /* MOVP, MOVP3, JMPP read their table in the second cycle */;
    if (first && this.old) { if (this.fresh) { if (h === 8) r.a = this.prev.a = this.old.a = c.reg('A'); if (h === 20) { for (const o of [r, this.prev, this.old]) o.psw = (o.psw & 0x3f) | c.reg('C') << 7 | c.reg('AC') << 6; this.fresh = false; } } if (h === 7) { g.P1 = this.check('P1', c.reg('P1'), this.old.p1); g.P2 = this.check('P2', c.reg('P2'), this.old.p2); } if (h === 8) g.A = this.check('A', c.reg('A'), this.old.a); if (h === 16) { g.F0 = this.check('F0', c.reg('F0'), this.old.psw >> 5 & 1); g.BS = this.check('BS', c.reg('BS'), this.old.psw >> 4 & 1); } if (h === 20) { g.C = this.check('C', c.reg('C'), this.old.psw >> 7); g.AC = this.check('AC', c.reg('AC'), this.old.psw >> 6 & 1); g.T = c.reg('T'); } }
    if (h === 20) g.IR = this.check('IR', c.reg('IR'), r.op);
    c.half(); if (++this.phase === 30) { this.phase = 0; this.left--; return true; } return false;
  }
  cycle() { while (!this.half()); }
  get boundary() { return this.phase === 0 && this.left === 0; }
}
export async function makeChip(wasm, net, meta) { const m = await WebAssembly.instantiate(wasm, {}); return new Chip(m.instance, net, meta); }
