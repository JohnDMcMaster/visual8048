// Switch-level NMOS engine for the browser. Same algorithm, evaluation order and arithmetic as
// archive/v22/swsim/strict/sim.cpp in binary mode (tools/verify_engine.py compares every node); flat arrays instead of vectors.
// Freestanding C: builds to WebAssembly without a standard library, and to a normal shared library for the check.
#define API __attribute__((visibility("default")))
#define MAXN 13500
#define MAXM 20000
#define MAXG 48
typedef unsigned char u8; typedef unsigned short u16; typedef unsigned u32;
typedef struct { u16 o, g; } Edge;   // hot part, 4 bytes: o = other node | dep<<15, g = gate node | tied<<15
#define OTHER(e) ((e).o&0x7fff)
#define GATE(e) ((e).g&0x7fff)
#define DEP(e) ((e).o>>15)
#define TIED(e) ((e).g>>15)
static int N, M;
static double cap[MAXN], v[MAXN];
static signed char value[MAXN], pin_[MAXN], drv[MAXN], frc[MAXN], nxt[MAXN];
static u8 queued[MAXN], seen[MAXN], high_[MAXN]; static int flips[MAXN];
static Edge E[2*MAXM]; static double W[2*MAXM][2];   // W: conductance with low / high gate
static int es[MAXN+1];
static u16 F[4*MAXM]; static int fs[MAXN+1];
static int todo_[2][MAXN], *todo=todo_[0], *work=todo_[1], nt, nw;
static int group[MAXN], ng, highq[MAXN], nh, *changes, nc, *visited, nv, late[MAXN], nl, flipped[MAXN], nf;
static int chbuf[4*MAXN], vibuf[8*MAXN];
static u32 rng; static int settled_;
static u8 heat[MAXN]; static u32 toggles; static int track=1;
#define X (-1)
static inline int coin(void){ rng^=rng<<13; rng^=rng>>17; rng^=rng<<5; return rng&4; }
static inline double dabs(double a){ return __builtin_fabs(a); }
static inline void q(int i){ if(!queued[i]){ queued[i]=1; todo[nt++]=i; } }
// ---- set-up
static int ta[MAXM],tg[MAXM],tb[MAXM],td[MAXM]; static double tw[MAXM];
API int max_nodes(void){ return MAXN; }
API void begin(int n){ N=n; M=0; }
API void node(int i,double c){ cap[i]=c; }
API void fet(int a,int g,int b,int dep,double wl){ ta[M]=a; tg[M]=g; tb[M]=b; td[M]=dep; tw[M++]=wl; }
API void finish(u32 seed){
  for(int i=0;i<=N;i++) es[i]=fs[i]=0;
  for(int j=0;j<M;j++){ if(ta[j]==tb[j]) continue; int t=tg[j]==ta[j]||tg[j]==tb[j]; es[ta[j]+1]++; es[tb[j]+1]++; if(!td[j]||!t) fs[tg[j]+1]+=2; }
  for(int i=0;i<N;i++){ es[i+1]+=es[i]; fs[i+1]+=fs[i]; }
  static int ep[MAXN],fp[MAXN]; for(int i=0;i<N;i++){ ep[i]=es[i]; fp[i]=fs[i]; }
  for(int j=0;j<M;j++){ int a=ta[j],b=tb[j],g=tg[j]; if(a==b) continue; int t=g==a||g==b; double w=tw[j];
    int d=td[j]; for(int z=0;z<2;z++){ int k=ep[z?b:a]++; E[k].o=(u16)((z?a:b)|d<<15); E[k].g=(u16)(g|t<<15); W[k][0]=d?w*.15:w; W[k][1]=d?w*.8:w; }
    if(!td[j]||!t){ F[fp[g]++]=(u16)a; F[fp[g]++]=(u16)b; } }
  changes=chbuf; visited=vibuf; nt=nl=nf=0; rng=seed?seed:2463534242u; toggles=0;
  for(int i=0;i<N;i++){ value[i]=pin_[i]=drv[i]=frc[i]=nxt[i]=X; queued[i]=seen[i]=high_[i]=0; flips[i]=0; heat[i]=0; }
  for(int i=0;i<N;i++) q(i);
}
static inline void affect(int i,int pc){
  for(int k=fs[i];k<fs[i+1];k++){ int j=F[k]; if(pin_[j]==X) q(j); }
  for(int k=es[i];k<es[i+1];k++){ Edge e=E[k]; if((pc||(!DEP(e)&&value[GATE(e)]==X))&&pin_[OTHER(e)]==X) q(OTHER(e)); }
}
API void drive(int i,int val,int force){
  int old=pin_[i]; if(force) frc[i]=(signed char)val; else drv[i]=(signed char)val;
  pin_[i]=frc[i]==X?drv[i]:frc[i];
  if(pin_[i]!=old){ if(pin_[i]!=X) value[i]=pin_[i]; q(i); affect(i,1); }
}
static inline double cond(int k){ Edge e=E[k]; int g=GATE(e); return W[k][TIED(e)?pin_[g]==1:value[g]==1]; }
static inline void push(int i){ seen[i]=1; high_[i]=0; group[ng++]=i; }
static int fixed_stage(int root){
  if(es[root+1]-es[root]==1){ Edge e=E[es[root]]; if(!DEP(e)&&value[GATE(e)]==1&&pin_[OTHER(e)]==X) root=OTHER(e); }
  int leaf=-1; double p0=0,p1=0;
  for(int k=es[root];k<es[root+1];k++){ Edge e=E[k]; int g=value[GATE(e)];
    if(!DEP(e)&&g==0) continue;
    if(g==X&&!(DEP(e)&&TIED(e))) return 0;
    int o=OTHER(e),p=pin_[o];
    if(p==X){ if(!DEP(e)&&leaf<0&&es[o+1]-es[o]==1){ leaf=o; continue; } return 0; }
    if(!p) p0+=cond(k); else p1+=cond(k);   // binary: a gated edge that got here passes a high
  }
  double sum=p0+p1;
  if(sum){ double d=p1-p0; nxt[root]=dabs(d)<=sum*.00002?(value[root]>0?value[root]:0):d>0;
    if(value[root]!=nxt[root]) changes[nc++]=root;
    if(leaf>=0){ nxt[leaf]=nxt[root]; if(value[leaf]!=nxt[leaf]) changes[nc++]=leaf; seen[leaf]=seen[root]=1; visited[nv++]=leaf; visited[nv++]=root; }
  } else if(leaf>=0) return 0;
  return 1;
}
static void solve(int root){
  if(fixed_stage(root)) return;
  ng=0; push(root); int drives=0,boundary=-1; double p0=0,p1=0,c=0,lo=0,hi=0;
  for(int j=0;j<ng;j++){ int i=group[j]; c+=cap[i]; if(value[i]==1) lo+=cap[i]; if(value[i]!=0) hi+=cap[i];
    for(int k=es[i];k<es[i+1];k++){ Edge e=E[k]; int o=OTHER(e);
      if(!DEP(e)&&value[GATE(e)]!=1) continue;
      int p=pin_[o];
      if(p!=X){ if(boundary==-1) boundary=i; else if(boundary!=i) boundary=-2; if(!p){ p0+=cond(k); drives|=1; } else { p1+=cond(k); drives|=2; } }
      else if(!seen[o]) push(o);
    } }
  if(drives==3&&boundary>=0){ double x=p1/(p0+p1); for(int j=0;j<ng;j++) v[group[j]]=x; }
  else if(drives==3){
    for(int j=0;j<ng;j++) v[group[j]]=.5;
    // conducting edges are collected once; the relaxation itself is unchanged
    static double w[2*MAXM],den[MAXN]; static int to[2*MAXM],gs[MAXN+1]; int m=0;
    for(int j=0;j<ng;j++){ int i=group[j]; gs[j]=m; double d=0;
      for(int k=es[i];k<es[i+1];k++){ Edge e=E[k]; if(!DEP(e)&&value[GATE(e)]!=1) continue; int o=OTHER(e); double x=cond(k); w[m]=x; to[m++]=pin_[o]==X?o:MAXN+pin_[o]; d+=x; }
      den[j]=d; }
    gs[ng]=m;
    for(int s=0;s<40;s++){ double err=0;
      for(int j=0;j<ng;j++){ double sum=0; for(int k=gs[j];k<gs[j+1];k++) sum+=w[k]*(to[k]>=MAXN?(double)(to[k]-MAXN):v[to[k]]);
        double x=den[j]?sum/den[j]:.5,d=dabs(x-v[group[j]]); if(d>err) err=d; v[group[j]]=x; }
      if(ng==1||err<1e-4) break; }
  }
  int charge=lo>c*.5?1:hi<c*.5?0:X;
  for(int j=0;j<ng;j++){ int i=group[j],r=drives==3?(v[i]>.50001?1:v[i]<.49999?0:X):drives==0?charge:drives-1;
    if(r==X) r=value[i]==X?0:value[i];
    nxt[i]=(signed char)r; if(value[i]!=r) changes[nc++]=i; visited[nv++]=i; }
}
API int advance(int limit){
  int rounds=0;
  for(int k=0;k<nf;k++) flips[flipped[k]]=0;
  nf=0;
  { int n=nl; nl=0; for(int k=0;k<n;k++) q(late[k]); }
  while(nt&&rounds<limit){
    rounds++; int*t=work; work=todo; nw=nt; todo=t; nt=0; nc=nv=0;
    for(int k=0;k<nw;k++){ int i=work[k]; queued[i]=0; if(pin_[i]==X&&!seen[i]) solve(i); }
    for(int k=0;k<nv;k++) seen[visited[k]]=0;
    double fast=0,l=1e30,h=0;
    if(rounds>10) for(int k=0;k<nc;k++){ int i=changes[k]; if(flips[i]>=10){ if(cap[i]<l) l=cap[i]; if(cap[i]>h) h=cap[i]; } }
    if(h>3*l) fast=__builtin_sqrt(l*h);
    for(int k=0;k<nc;k++){ int i=changes[k];
      if(!flips[i]) flipped[nf++]=i;
      if(++flips[i]>10){
        if(flips[i]>16){ late[nl++]=i; continue; }
        if(fast?cap[i]>fast:coin()){ flips[i]--; q(i); continue; } }
      value[i]=nxt[i]; if(track){ heat[i]=heat[i]<255?heat[i]+1:255; toggles++; }
      affect(i,0); }
  }
  settled_=nt==0; return rounds;
}
API int settled(void){ return settled_; }
API int get(int i){ return value[i]; }
API signed char*values(void){ return value; }
API u8*heats(void){ return heat; }
API u32 toggle_count(void){ u32 t=toggles; toggles=0; return t; }
API void set_seed(u32 s){ if(s) rng=s; }
// Save and restore the complete state between two half clocks. Layout: header, then per node arrays.
static signed char save_[4][3*MAXN+64]; static int sl[4][4],slist[4][2*MAXN]; static u32 srng[4];
API void save(int s){ for(int i=0;i<N;i++){ save_[s][i]=value[i]; save_[s][MAXN+i]=drv[i]; } int k=0; for(int i=0;i<nt;i++) slist[s][k++]=todo[i]; for(int i=0;i<nl;i++) slist[s][k++]=late[i]; sl[s][0]=nt; sl[s][1]=nl; srng[s]=rng; }
API void restore(int s){ while(nt) queued[todo[--nt]]=0; for(int i=0;i<N;i++){ value[i]=save_[s][i]; pin_[i]=drv[i]=save_[s][MAXN+i]; frc[i]=X; }
  for(int k=0;k<nf;k++) flips[flipped[k]]=0;
  nf=0; nl=0; for(int i=0;i<sl[s][0];i++) q(slist[s][i]); for(int i=0;i<sl[s][1];i++) late[nl++]=slist[s][sl[s][0]+i]; rng=srng[s]; }
