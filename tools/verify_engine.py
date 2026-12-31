"""verify_engine.py [machine_cycles] [seed]: engine.c against swsim/strict, every node after every half clock."""
import sys,types,ctypes as ct,time; from fast import *
p=V/'swsim/sim.py'; m=types.ModuleType('sim'); m.__file__=str(V/'swsim/strict/sim.py'); sys.modules['sim']=m; exec(compile(p.read_text(),str(p),'exec'),m.__dict__)
from chip import Chip
n=int(sys.argv[1]) if len(sys.argv)>1 else 60; seed=int(sys.argv[2]) if len(sys.argv)>2 else 1
c=Chip(str(B)); f=Fast(); assert c.sim.names==f.names
for k,v in dict(EA=0,SS_N=1,INT_N=1,T0=1,T1=1,RESET_N=0).items(): c.put(k,v)
c.wake(seed); f.power(c.pad,seed); N=len(f.names); rd=m._read; ptr=c.sim.ptr
def cmp(t):
    a=f.l.values(); bad=[i for i in range(N) if a[i]!=rd(ptr,i)]
    if bad: sys.exit(f'DIFFERENT at half clock {t}: {len(bad)} nodes, first {bad[:5]}')
cmp(0); t1=t2=0
for h in range(30*n):
    if h==360: c.put('RESET_N',1); f.put('RESET_N',1)
    t=time.perf_counter(); c.half(1-h%2); u=time.perf_counter(); f.half(1-h%2); w=time.perf_counter(); t1+=u-t; t2+=w-u; cmp(h+1)
print(f'seed {seed}: {n} machine cycles, {N} nodes x {30*n} half clocks identical; strict {n/t1:.0f}, engine {n/t2:.0f} machine cycles/s')
