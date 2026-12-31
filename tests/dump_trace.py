"""Reference traces of sim48.py for core.test.mjs: random programs and the game with key presses."""
import sys,json,random; from pathlib import Path; sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'tools')); sys.argv=['x','none']
src=(Path(__file__).resolve().parents[1]/'tools/findnets.py').read_text().split("\nif sys.argv[1]=='run'")[0]; exec(src)
P=[]; rec=lambda c:[c.pc,c.a,c.psw,c.f1&1,c.timer,c.port[1],c.port[2],c.cycles,sum(v*(i+1) for i,v in enumerate(c.ram))]
for s in range(100,140):
    try: rom,ref,ir,names=program(random.Random(s),2500)
    except EOFError: continue
    c=CPU(rom); c.rom=rom; T=[]
    while c.cycles<2400: c.step(); T.append(rec(c))
    P.append(dict(rom=rom.hex(),trace=T))
# the game: key '1' at 120,000 cycles, directions change every 60,000; every 7th instruction is recorded
def t0(n): n-=120000; k=n//28; v=ord('1'); w=[0]+[v>>i&1 for i in range(7)]+[v.bit_count()&1,1]; return w[k] if 0<=n and k<10 else 1
def p1(n): return 255 if n<150000 else 255^[0x88,0x21,0x14,0x42,0][n//60000%5]
rom=(V/'rom/rom.bin').read_bytes(); c=CPU(rom); T=[]; n=0
while c.cycles<900000:
    c.t0=t0(c.cycles); c.pins[1]=p1(c.cycles); c.step(); n+=1
    if n%7==0: T.append(rec(c))
P.append(dict(rom=rom.hex(),trace=T,game=1)); sys.stdout.write(json.dumps(P))
