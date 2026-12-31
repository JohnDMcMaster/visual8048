"""fast.py: Chip (pins only) on engine/libengine.so, same node numbers as archive/v22/swsim/sim.py. B = build that the app shows."""
import csv,ctypes as ct,json,os,sys
from pathlib import Path
R=Path(__file__).resolve().parents[1]; P=Path(os.environ.get('PLOT8048',Path.home()/'buffer/ic/intel_8048_plot')); V=P/'archive/v22'; B=V/'work/xk456'
sys.path[:0]=[str(V),str(V/'swsim'),str(V/'rom')]
def network(d=B):
    caps={n['id']:sum(n['area'].get(z,0) for z in ('diff','poly','metal')) or 1 for n in json.load(open(d/'nets.json'))}
    D=list(csv.DictReader(open(d/'devices.csv')))
    for r in D:
        for k in 'SGD': caps.setdefault(int(r[k]),1.)
    names=list(caps); ix={n:i for i,n in enumerate(names)}
    return names,[float(caps[n]) for n in names],[(ix[int(r['S'])],ix[int(r['G'])],ix[int(r['D'])],int(r['model']=='dep'),float(r['W'])/float(r['L'])) for r in D],D
class Fast:
    def __init__(s,d=B,lib=None):
        s.l=l=ct.CDLL(str(lib or R/'engine/libengine.so')); l.node.argtypes=[ct.c_int,ct.c_double]; l.fet.argtypes=[ct.c_int]*4+[ct.c_double]; l.values.restype=ct.POINTER(ct.c_byte); l.heats.restype=ct.POINTER(ct.c_ubyte)
        s.names,s.caps,s.dev,s.rows=network(d); s.ix={n:i for i,n in enumerate(s.names)}; l.begin(len(s.names))
        for i,c in enumerate(s.caps): l.node(i,c)
        for f in s.dev: l.fet(*f)
        s.t=0
    def power(s,pad,seed=1):
        import random; s.pad=pad; l=s.l; l.finish(seed+12345); s.put('VCC',1); s.put('VDD',1); s.put('VSS',0)
        for p,v in dict(EA=0,SS_N=1,INT_N=1,T0=1,T1=1,RESET_N=0).items(): s.put(p,v)
        r=random.Random(seed); fix={pad[n] for n in("VCC","VDD","VSS","XTAL1","XTAL2","RESET_N","EA","SS_N","INT_N","T0","T1")}; K=[i for i,n in enumerate(s.names) if n not in fix]
        for i in K: l.drive(i,r.randint(0,1),1)
        l.advance(400)
        for i in K: l.drive(i,-1,1)
        l.advance(300)
    def put(s,n,v): s.l.drive(s.ix[s.pad[n]],-1 if v is None else v,0)
    def pin(s,n): return s.l.get(s.ix[s.pad[n]])
    def half(s,x): s.put('XTAL1',x); s.put('XTAL2',1-x); s.l.advance(60); s.t+=1
    def clock(s): s.half(1); s.half(0)
