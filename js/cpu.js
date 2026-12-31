// Intel 8048 instruction model, ported from archive/v22/rom/sim48.py (tests/core.test.mjs compares them step by step).
// Inputs t0, t1 and p1in are read at the start of an instruction and hold for all of it.
const ONE = new Set(); // opcodes that take one machine cycle
for (const [lo, hi] of [[0x10,0x12],[0x18,0x22],[0x28,0x32],[0x40,0x42],[0x48,0x52],[0x58,0x62],[0x68,0x72],[0x78,0x7f+1],[0xa0,0xa2],[0xa8,0xb0],[0xc8,0xd2],[0xd8,0xe0],[0xf0,0xf2],[0xf8,0x100]]) for (let i = lo; i < hi; i++) ONE.add(i);
for (const i of [0x00,0x05,0x07,0x15,0x17,0x25,0x27,0x35,0x37,0x42,0x45,0x47,0x55,0x57,0x62,0x65,0x67,0x75,0x77,0x85,0x95,0x97,0xa5,0xa7,0xb5,0xc5,0xc7,0xd5,0xd7,0xe5,0xe7,0xf5,0xf7]) ONE.add(i);
export const cyclesOf = op => ONE.has(op) ? 1 : 2;
const TWO = op => { const h = op >> 4, l = op & 15; return l === 4 || (l === 2 && (h & 1)) || (l === 3 && [0,1,2,4,5,13].includes(h)) || (l === 6 && ![0,10,13,6,12].includes(h)) || op === 0x26 || op === 0xc6 || (h === 14 && l > 7) || (h === 11 && (l > 7 || l < 2)) || ((h === 8 || h === 9) && l > 7 && l < 11); };
export const isTwoByte = TWO;
export class CPU {
  constructor(rom) { this.rom = rom; this.ram = new Uint8Array(64); this.reset(); }
  reset() { this.ram.fill(0); this.a = this.pc = this.f1 = this.mb = this.cycles = this.timer = this.prescale = this.tf = 0; this.mode = 0; this.psw = 8; this.p1 = this.p2 = 255; this.t0 = this.t1 = 1; this.lastT1 = 1; this.p1in = 255; }
  get state() { const { a, pc, f1, mb, cycles, timer, prescale, tf, mode, psw, p1, p2, t0, t1, lastT1, p1in } = this; return { a, pc, f1, mb, cycles, timer, prescale, tf, mode, psw, p1, p2, t0, t1, lastT1, p1in, ram: this.ram.slice() }; }
  set state(s) { const { ram, ...r } = s; Object.assign(this, r); this.ram.set(ram); }
  addr(n) { return (this.psw & 16 ? 24 : 0) + (n & 7); }
  burn(n) { while (n--) { this.cycles++; const p = this.lastT1; this.lastT1 = this.t1; if (this.mode === 1) { this.prescale = (this.prescale + 1) & 31; if (this.prescale) continue; } else if (this.mode !== 2 || !(p && !this.t1)) continue; this.timer = (this.timer + 1) & 255; if (!this.timer) this.tf = 1; } }
  push() { const s = this.psw & 7; this.ram[8 + 2 * s] = this.pc; this.ram[9 + 2 * s] = (this.pc >> 8) | (this.psw & 240); this.psw = (this.psw & 248) | ((s + 1) & 7); }
  pop(r) { const s = (this.psw - 1) & 7, hi = this.ram[9 + 2 * s]; this.pc = (hi & 15) << 8 | this.ram[8 + 2 * s]; this.psw = ((r ? hi : this.psw) & 240) | 8 | s; }
  add(v, c = 0) { const x = this.a + v + c, h = (this.a & 15) + (v & 15) + c; this.psw = (this.psw & 63) | (x > 255 ? 128 : 0) | (h > 15 ? 64 : 0); this.a = x & 255; }
  step() {
    const R = this.rom, M = this.ram, next = p => (p & 0x800) | ((p + 1) & 0x7ff), op = R[this.pc & (R.length - 1)], h = op >> 4, l = op & 15; let x = 0; this.op = op; this.at = this.pc;
    this.pc = next(this.pc); if (TWO(op)) { x = R[this.pc & (R.length - 1)]; this.pc = next(this.pc); }
    const n = cyclesOf(op); this.burn(n); const a = this.a, cy = this.psw >> 7, branch = t => { if (t) this.pc = (next(this.at) & 0xf00) | x; };
    if (l === 4) { if (h & 1) this.push(); this.pc = this.mb << 11 | (op & 0xe0) << 3 | x; return n; }
    if ((op & 31) === 18) { branch(a & (1 << (op >> 5))); return n; }
    if (h === 14 && l > 7) { const r = this.addr(l); branch(--M[r]); return n; }
    if ((l > 7 && [1,2,4,5,6,7,10,11,12,13,15].includes(h)) || (l < 2 && [1,2,3,4,5,6,7,10,11,13,15].includes(h))) {
      const r = l > 7 ? this.addr(l) : M[this.addr(l)] & 63, v = M[r];
      switch (h) { case 1: M[r]++; break; case 2: M[r] = a; this.a = v; break; case 3: M[r] = (v & 240) | (a & 15); this.a = (a & 240) | (v & 15); break; case 4: this.a |= v; break; case 5: this.a &= v; break; case 6: this.add(v); break; case 7: this.add(v, cy); break; case 10: M[r] = a; break; case 11: M[r] = x; break; case 12: M[r]--; break; case 13: this.a ^= v; break; case 15: this.a = v; }
      return n;
    }
    switch (op) {
      case 0x00: case 0x02: case 0x05: case 0x15: case 0x25: case 0x35: case 0x75: break;
      case 0x03: this.add(x); break; case 0x13: this.add(x, cy); break; case 0x07: this.a = (a - 1) & 255; break; case 0x17: this.a = (a + 1) & 255; break;
      case 0x09: this.a = this.p1 & this.p1in; break; case 0x0a: this.a = this.p2; break;
      case 0x23: this.a = x; break; case 0x27: this.a = 0; break; case 0x37: this.a = a ^ 255; break; case 0x39: this.p1 = a; break; case 0x3a: this.p2 = a; break;
      case 0x42: this.a = this.timer; break; case 0x43: this.a |= x; break; case 0x45: this.mode = 2; break; case 0x47: this.a = a >> 4 | (a & 15) << 4; break; case 0x53: this.a &= x; break;
      case 0x55: this.mode = 1; this.prescale = 0; break; case 0x65: this.mode = 0; break; case 0x62: this.timer = a; break;
      case 0x57: { let b = a; if ((a & 15) > 9 || this.psw & 64) b += 6; if (b > 0x9f || cy) { b += 0x60; this.psw |= 128; } this.a = b & 255; break; }
      case 0x67: this.psw = (this.psw & 127) | (a & 1) << 7; this.a = a >> 1 | cy << 7; break; case 0x77: this.a = a >> 1 | (a & 1) << 7; break;
      case 0xe7: this.a = (a << 1 & 255) | a >> 7; break; case 0xf7: this.psw = (this.psw & 127) | (a & 128); this.a = (a << 1 & 255) | cy; break;
      case 0x83: this.pop(0); break; case 0x93: this.pop(1); break;
      case 0x89: this.p1 |= x; break; case 0x8a: this.p2 |= x; break; case 0x99: this.p1 &= x; break; case 0x9a: this.p2 &= x; break;
      case 0x85: this.psw &= ~32; break; case 0x95: this.psw ^= 32; break; case 0x97: this.psw &= 127; break; case 0xa7: this.psw ^= 128; break; case 0xa5: this.f1 = 0; break; case 0xb5: this.f1 ^= 1; break;
      case 0xa3: this.a = R[((this.pc & 0xf00) | a) & (R.length - 1)]; break; case 0xe3: this.a = R[0x300 | a]; break; case 0xb3: this.pc = (this.pc & 0xf00) | R[((this.pc & 0xf00) | a) & (R.length - 1)]; break;
      case 0xc5: this.psw &= ~16; break; case 0xd5: this.psw |= 16; break; case 0xc7: this.a = this.psw; break; case 0xd7: this.psw = a | 8; break; case 0xd3: this.a ^= x; break; case 0xe5: this.mb = 0; break; case 0xf5: this.mb = 1; break;
      case 0x16: branch(this.tf); this.tf = 0; break; case 0x26: branch(!this.t0); break; case 0x36: branch(this.t0); break; case 0x46: branch(!this.t1); break; case 0x56: branch(this.t1); break;
      case 0x76: branch(this.f1); break; case 0x86: break; case 0x96: branch(a); break; case 0xb6: branch(this.psw & 32); break; case 0xc6: branch(!a); break; case 0xe6: branch(!cy); break; case 0xf6: branch(cy); break;
      default: throw new Error(`opcode ${op.toString(16)} at ${this.at.toString(16)} is not in this model`);
    }
    return n;
  }
}
