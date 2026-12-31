"""findnets.py run SEED CYCLES OUT.npz | match OUT.json FILES : which node holds which register bit?
run: random program from external memory (pins only, EA=1), every node sampled each half clock of every machine cycle, next to the instruction model.
match: a node is a register bit if it agrees (or disagrees: inverted) with it in EVERY cycle of every run, at some fixed half clock and delay."""
import sys,json,random; import numpy as np; from fast import *
from sim48 import CPU,OPS,SIZE,advance
from chip import pads
def bits(name,x,n): return [(f'{name}{i}',x>>i&1) for i in range(n)]
def arch(c):
    o=bits('A',c.a,8)+bits('PC',c.pc,12)+bits('T',c.timer,8)+bits('P1.',c.port[1],8)+bits('P2.',c.port[2],8)+bits('SP',c.psw&7,3)+[('BS',c.psw>>4&1),('F0',c.psw>>5&1),('AC',c.psw>>6&1),('C',c.psw>>7&1),('F1',int(bool(c.f1))),('MB',c.mb)]
    for a in range(64): o+=bits(f'RAM{a:02X}.',c.ram[a],8)
    return o
def extra(pc,i,rom,new,old):
    # PC as the address being fetched, SP if it changes in the first cycle, IR = opcode of the instruction, FB = byte fetched
    sp=[v for k,v in new if k[:2]=='SP']; a=(pc&0x800)|((pc+i)&0x7ff)
    return bits('FA',a,12)+[(f'SQ{j}',v) for j,v in enumerate(sp)]+bits('IR',rom[pc],8)+bits('FB',rom[a],8)
def program(rnd,cycles):
    """The program is invented where the model first arrives, so it never leaves known ground."""
    rom=bytearray(4096); known=[False]*4096; c=CPU(rom); c.rom=rom; rows=[]; ir=[]
    cc=lambda:rnd.randrange(256)
    free=lambda x:not known[x] and not known[advance(x)]
    def emit(pc):
        two=not known[advance(pc)]; near=lambda x:known[x] or known[advance(x)] or known[advance(advance(x))]
        while 1:
            r=rnd.random(); R=rnd.randrange(8); sp=(c.psw-1)&7; back=(c.ram[9+2*sp]&15)<<8|c.ram[8+2*sp]
            if near(advance(pc)) or r<.10 or (pc&255)>250: b=[(4 if r<.05 or r>.3 else 0x14)|rnd.randrange(8)<<5,cc()]
            elif r<.26: b=[0xb8+rnd.randrange(2),rnd.randrange(64)]
            elif r<.50: b=[rnd.choice([0xa0,0xa1])]
            elif r<.62: b=[0x23,cc()]
            elif r<.66: b=[0xb8+rnd.randrange(2,8),cc()]
            elif r<.70: b=[0x68+R]
            elif r<.74: b=[rnd.choice([0x37,0x17,0x07,0x47,0x77,0xe7,0x67,0xf7,0x57])]
            elif r<.77: b=[rnd.choice([0x39,0x3a])]
            elif r<.81: b=[0xd7]
            elif r<.86: b=[rnd.choice([0xc5,0xd5,0x85,0x95,0xa5,0xb5,0x97,0xa7,0xe5,0xf5])]
            elif r<.90: b=[rnd.choice([0x62,0x42])]
            elif r<.97: b=[0xf8+R]
            else:
                b=[0x83]
                if not free(back): continue
            if len(b)==2 and not two: raise EOFError
            if b[0]&15==4 and not free(c.mb<<11|(b[0]&0xe0)<<3|b[1]): continue
            for x,v in zip([pc,advance(pc)],b): rom[x]=v; known[x]=True
            return
    pro=[x for a in range(63,-1,-1) for x in (0xb8,a,0xb0,cc())]   # the chip powers up with random RAM: write every byte first
    for x,v in enumerate(pro): rom[x]=v; known[x]=True
    while len(rows)<cycles:
        pc=c.pc
        if not known[pc]: emit(pc)
        before=arch(c); n=c.step(); 
        for i in range(n): rows.append([v for _,v in (arch(c) if i==n-1 else before)]+[v for _,v in extra(pc,i,rom,arch(c),before)]); ir.append((pc,rom[pc],i))
    return rom,np.array(rows[:cycles],np.uint8),ir[:cycles],[k for k,_ in arch(c)+extra(0,0,rom,arch(c),arch(c))]
class Board:
    """Program memory on the bus: address latched when ALE falls, byte driven while PSEN is low."""
    def __init__(s,f,rom): s.f,s.rom=f,rom; s.ale=s.lat=None; s.on=False; s.falls=[]
    def look(s,h):
        f=s.f; a=f.pin('ALE')
        if s.ale==1 and a==0: s.lat=sum(f.pin(f'DB{i}')<<i for i in range(8))|sum(f.pin(f'P2{i}')<<8+i for i in range(4)); s.falls.append((h,s.lat))
        s.ale=a; on=f.pin('PSEN_N')==0 and s.lat is not None
        if on!=s.on or on:
            for i in range(8): f.put(f'DB{i}',s.rom[s.lat]>>i&1 if on else None)
            s.on=on
def run(seed,cycles,out):
    rom,ref,ir,names=program(random.Random(seed),cycles); f=Fast(); f.power(pads(str(B)),seed); f.put('EA',1); b=Board(f,rom); N=len(f.names); rel=None; S=[]; h=0; val=np.ctypeslib.as_array(f.l.values(),(N,))
    while len(S)<30*cycles:
        if rel is None and h>=360 and b.falls and b.falls[-1][0]==h-6: rel=h; f.put('RESET_N',1); b.falls.clear()
        f.half(1-h%2); b.look(h); h+=1
        if rel is not None and b.falls: S.append(np.packbits(val>0))
    # S[0] = the half clock in which ALE fell for the first fetch at 000
    got=[a for _,a in b.falls][:cycles]; want=[]
    for pc,op,i in ir: want.append(pc if i==0 else None)
    bad=[i for i,(g,w) in enumerate(zip(got,want)) if w is not None and g!=w]
    [print('   ',i,'%03X %02X %s'%(ir[i][0],ir[i][1],OPS[ir[i][1]]),ir[i][2],'chip fetched %03X'%got[i]) for i in range(max(0,bad[0]-6),bad[0]+3)] if bad and bad[0]+3<cycles else 0; print('seed',seed,'fetches',len(got),'opcode addresses wrong',len(bad),bad[:5],'opcodes used',len({x[1] for x in ir}))
    np.savez(out,S=np.array(S,np.uint8).reshape(cycles,30,-1),ref=ref,names=names,N=N)
def phase(a):
    ph,files=a; S=[np.unpackbits(np.load(x)['S'][:,ph],axis=1)[:,:NN] for x in files]; r=[]
    for dl in (-1,0,1,2):   # node at cycle c+dl against the register after cycle c
        M=np.concatenate([s[300+dl:len(s)-3+dl] for s in S])
        for j,k in enumerate(x.tobytes() for x in np.packbits(M.T,axis=1)):
            for n,inv in want.get(k,()): r.append((n,dl,ph,j,inv))
    return r
def match(out,files):
    global want,NN; from multiprocessing import Pool; import re
    NN=int(np.load(files[0])['N']); P=[program(random.Random(int(re.search(r'n(\d+).npz',x)[1])),len(np.load(x)['ref'])) for x in files]; names=P[0][3]
    R=np.concatenate([p[1][300:-3] for p in P]); res={k:[] for k in names}; act=R.mean(0); want={}
    for inv in (0,1):       # history of a register bit (and of its complement) -> bits with that history
        for i,x in enumerate(np.packbits((R^inv).T,axis=1)):
            if 0<act[i]<1: want.setdefault(x.tobytes(),[]).append((names[i],inv))
    with Pool(6) as p:
        for r in p.imap(phase,[(h,files) for h in range(30)]):
            for n,*q in r: res[n].append(tuple(q))
    json.dump(dict(activity=dict(zip(names,map(float,act))),match=res),open(out,'w'))
    for k in [x for x in names if x[:3]!='RAM' and x[0]!='P']: 
        z={}
        for dl,ph,j,inv in res[k]: z.setdefault((j,inv),[]).append(dl*30+ph)
        print(k,'mean %.2f'%act[names.index(k)],{f'{"/" if v else ""}{j}':(min(t),max(t),len(t)) for (j,v),t in sorted(z.items(),key=lambda q:-len(q[1]))[:4]})
    print('RAM bits found',sum(bool(res[k]) for k in names if k.startswith('RAM')),'of 512; constant bits',sum(a in(0,1) for a in act))
if sys.argv[1]=='run': run(int(sys.argv[2]),int(sys.argv[3]),sys.argv[4])
else: match(sys.argv[2],sys.argv[3:])
