"""export.py NETS.json : writes ../data from the released layout k456 (archive/v22/work/xk456) and the register map of findnets.py.
net.bin    N u32, M u32, cap f64[N], W/L f64[M], a g b dep u16[M] each          (input of the engine)
layout.bin per layer (meta.layers: name, first, count in vertices): x u16, y u16, node u16, 0 u16; three vertices are a triangle
nodebox.bin bounding box per node
dev.bin    per transistor x y S G D dep W L, u16 each                            (for clicking)
meta.json  pads, registers, RAM cells, blocks, layers;  rom.bin, rom.json"""
import re; from fast import *; import numpy as np, klayout.db as k; from chip import pads; from PIL import Image
O=R/'data'; O.mkdir(exist_ok=True); names,caps,dev,rows=network(); ix={n:i for i,n in enumerate(names)}; N,M=len(names),len(dev); assert N<16384
a=np.array([d[:4] for d in dev],'<u2'); open(O/'net.bin','wb').write(np.array([N,M],'<u4').tobytes()+np.array(caps,'<f8').tobytes()+np.array([d[4] for d in dev],'<f8').tobytes()+a.T.tobytes())
L={}
for line in open(B/'pieces.tsv'):
    lay,n,p=line.rstrip().split('\t')
    if int(n) not in ix: continue
    for c in k.Polygon.from_s(p).decompose_convex():
        q=[(t.x,t.y,ix[int(n)],0) for t in c.each_point()]
        for i in range(1,len(q)-1): L.setdefault(lay,[]).extend((q[0],q[i],q[i+1]))
order=['diff','buried','poly','contact','metal']; print({l:len(L[l])//3 for l in L}); lays=[]; first=0
with open(O/'layout.bin','wb') as f:
    for l in order: v=np.array(L[l]); assert v.min()>=0 and v.max()<65536; f.write(v.astype('<u2').tobytes()); lays.append(dict(name=l,first=first,count=len(v))); first+=len(v)
np.array([[round(float(r['x'])),round(float(r['y'])),*d[:4],min(65535,round(float(r['W'])*10)),min(65535,round(float(r['L'])*10))] for r,d in zip(rows,dev)],'<u2').tofile(O/'dev.bin')
m=json.load(open(sys.argv[1]))['match']; reg={}
def follow_keys():        # nodes that react when keys pull P1 low (pads, their buffers, input lines): not usable as the port latch
    v=[]
    for low in (0,1):
        f=Fast(); f.power(pads(str(B)))
        for i in range(12): f.put(f'P1{i%8}',0 if low else None)
        for i in range(900):
            if i==180: f.put('RESET_N',1)
            f.clock()
        v.append(np.ctypeslib.as_array(f.l.values(),(N,)).copy())
    return {ix[x] for x in pads(str(B)).values() if x in ix}|set(map(int,np.where(v[0]!=v[1])[0]))
PN=follow_keys(); print('nodes that follow the keys',len(PN))
def pick(key,phase):     # node whose agreement window contains this half clock (counted from the fall of ALE of the cycle, 30 per cycle) with the most room
    z={}
    for dl,ph,j,inv in m[key]: z.setdefault((j,inv),set()).add(dl*30+ph)
    c=[(min(phase-min(t),max(t)-phase),j,inv) for (j,inv),t in z.items() if phase in t and j not in PN]; assert c,key; r=max(c,key=lambda q:(q[0],-q[2])); return [r[1],r[2]]
ph=dict(PC=2,IR=20,A=38,T=50,P1=22,P2=22,BS=46,F0=46,C=50,AC=50,F1=46,MB=46)   # when each register is read
for r,pre,n in [('PC','FA',12),('IR','IR',8),('A','A',8),('T','T',8),('P1','P1.',8),('P2','P2.',8)]: reg[r]=dict(phase=ph[r],bits=[pick(f'{pre}{i}',ph[r]) for i in range(n)])
for r in ('C','AC','F0','BS','F1','MB'): reg[r]=dict(phase=ph[r],bits=[pick(r,ph[r])])
ram=[]
from extract import Probes
import swsim.ports as P
os_=[] ; import os; cwd=os.getcwd(); os.chdir(V/'swsim'); cells=[t[5:7] for t in P.ports(Probes(B))]; os.chdir(cwd); st={}
for q,r in cells: st[ix[q]]=ix[r]; st[ix[r]]=ix[q]
for adr in range(64):
    w=[]
    for b in range(8):
        z={(j,inv) for _,_,j,inv in m[f'RAM{adr:02X}.{b}'] if j in st}; t={j for j,inv in z if not inv}; f={j for j,inv in z if inv}; assert len(t)==1 and len(f)==1 and st[min(t)]==min(f),(adr,b,z); w.append([min(t),min(f)])
    ram.append(w)
blocks=[dict(name=r['name'],box=[int(r[c]) for c in ('left','top','right','bottom')],confidence=r['confidence']) for r in csv.DictReader(open(V/'arch/blocks.csv'))]
pad={n:dict(node=ix[v],x=x,y=y) for (n,v),(x,y) in zip(pads(str(B)).items(),[(int(r['x']),int(r['y'])) for r in csv.DictReader(open(V/'pads.csv'))]) if v in ix}
bb=np.zeros((N,4),'<u2')
for n in json.load(open(B/'nets.json')):
    if n['id'] in ix: bb[ix[n['id']]]=n['bbox']
bb.tofile(O/'nodebox.bin')   # left top right bottom of every node
json.dump(dict(build='k456',width=27310,height=27588,nodes=N,transistors=M,layers=lays,pads=pad,reg=reg,ram=ram,blocks=blocks),open(O/'meta.json','w'),separators=(',',':'))
(O/'rom.bin').write_bytes((V/'rom/rom.bin').read_bytes())
lst=[]
for l in open(V/'rom/rom.lst'):
    t=re.match(r'[* ] ([0-9A-F]{3})  ((?:[0-9A-F]{2} )*[0-9A-F]{2}) +(\d) +(\S.*?)(?: *; *(.*))?$',l.rstrip())
    if t: lst.append([int(t[1],16),t[2],int(t[3]),t[4],re.sub(r'\|? *\d+ incoming t.*|\| v8.*|^v8 .*|inferred.*','',t[5] or '').strip(' |')])
json.dump(lst,open(O/'rom.json','w'),separators=(',',':')); print('listing',len(lst),'instructions')
z=5; s=2**(7-z)   # photo and scan: zoom level 5 of the map, a quarter of full size, then reduced
for src,dst in (('real_die','die'),('plot','plot')):
    w,h=27310//s,27588//s; im=Image.new('RGB',(w,h))
    for i in range(w//250+1):
        for j in range(h//250+1):
            t=P/f'map/{src}-tiles/{z}/{i}/{j}.jpg'
            if t.exists(): im.paste(Image.open(t),(i*250,j*250))
    im.resize((4055,4096),Image.LANCZOS).save(O/f'{dst}.jpg',quality=82)
