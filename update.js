// Pronokikz : modèle statistique + apprentissage + cotes du marché (facultatif).
// Données : forme (5 et 10 derniers), domicile/extérieur, buts marqués/encaissés, attaque/défense,
// confrontations directes (saison en cours + précédente), jours de repos.
// Apprentissage : chaque prono est enregistré, comparé au résultat réel, et les écarts par championnat
// (buts totaux, avantage du domicile) corrigent progressivement les prochains calculs.
// Absences, enjeux : ajustés à la main dans expert.js (champ aj).
try { require('dotenv').config(); } catch (e) { if (e.code !== 'MODULE_NOT_FOUND') throw e; }
const fs=require('fs');
const K=process.env.FOOTBALL_DATA_API_KEY || process.env.FOOTBALL_DATA_KEY,OD=process.env.APIFOOTBALL_API_KEY,CODES=[...new Set([...(process.env.LEAGUES||'FL1,PL,PD,SA,BL1,CL,PPL,DFB,CIT,CDR').split(','),'FL2','CDR'])].filter(c=>c!=='ELC'&&c!=='DED');
if(!K){console.error('Clé Football Data manquante : renseigne FOOTBALL_DATA_API_KEY (ou FOOTBALL_DATA_KEY) dans .env ou dans les secrets GitHub.');process.exit(1)}
// DFB-Pokal et Coppa Italia sont récupérées par Football-Data ; aucun marché bookmaker n'est inventé sans correspondance validée.
const SPORT={DFB:'cup',CIT:'cup',CDR:'cup',FL1:'soccer_france_ligue_one',FL2:'soccer_france_ligue_two',PL:'soccer_epl',PD:'soccer_spain_la_liga',SA:'soccer_italy_serie_a',BL1:'soccer_germany_bundesliga',CL:'soccer_uefa_champs_league',PPL:'soccer_portugal_primeira_liga',DED:'soccer_netherlands_eredivisie',ELC:'soccer_efl_champ',UWCL:'soccer_uefa_champs_league_women',NATIONS:'soccer_uefa_nations_league'};
const get=async(p,n=0)=>{const r=await fetch('https://api.football-data.org/v4'+p,{headers:{'X-Auth-Token':K}});if(r.status===429&&n<3){console.log('limite atteinte, pause 65 s');await new Promise(z=>setTimeout(z,65000));return get(p,n+1)}if(!r.ok)throw new Error(p+' -> '+r.status);return r.json()};
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const tz={timeZone:'Europe/Paris'},day=d=>new Intl.DateTimeFormat('en-CA',tz).format(d),off=n=>new Date(Date.now()+n*864e5);
const teamAliases={
 'turkiye':'turquie','turkey':'turquie','turquie':'turquie','bayernmunich':'bayernmunchen','fcbayernmunich':'bayernmunchen','cologne':'1fckoln','koln':'1fckoln','fckoln':'1fckoln','italy':'italie','italie':'italie','croatia':'croatie','croatie':'croatie','belgium':'belgique','belgique':'belgique','spain':'espagne','espagne':'espagne',
 'czechia':'tchequie','czechrepublic':'tchequie','tchequie':'tchequie',
 'cotedivoire':'cotedivoire','ivorycoast':'cotedivoire',
 'korearepublic':'coreedusud','southkorea':'coreedusud','koreadusud':'coreedusud',
 'koreademocraticpeoplesrepublic':'coreedunord','northkorea':'coreedunord',
 'unitedstates':'etatsunis','usa':'etatsunis','us':'etatsunis','etatsunis':'etatsunis',
 'unitedarabemirates':'emiratsarabesunis','uae':'emiratsarabesunis','emiratsarabesunis':'emiratsarabesunis',
 'netherlands':'paysbas','holland':'paysbas','paysbas':'paysbas',
 'england':'angleterre','scotland':'ecosse','wales':'paysdegalles',
 'bosniaandherzegovina':'bosnieherzegovine','bosnia':'bosnieherzegovine',
 'northmacedonia':'macedoinedunord','macedonia':'macedoinedunord',
 'clubatleticodemadrid':'atleticomadrid','atleticodemadrid':'atleticomadrid','realsportingdegijon':'sportinggijon','sportingdegijon':'sportinggijon','arosasc':'arosa','cadizcf':'cadiz',
 'clubatleticodemadrid':'atleticomadrid','atleticodemadrid':'atleticomadrid',
 'realsportingdegijon':'sportinggijon','sportingdegijon':'sportinggijon',
 'capeverde':'capvert','curacao':'curacao',
  'manunited':'manchesterunited','manutd':'manchesterunited','manchesterutd':'manchesterunited',
  'mancity':'manchestercity','manc':'manchestercity',
  'brightonhove':'brightonhovealbion','brightonandhovealbion':'brightonhovealbion'
};
const nz=s=>{const v=String(s||'').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/[^a-z0-9]/g,'');return teamAliases[v]||v};
const same=(a,b)=>{a=nz(a);b=nz(b);return !!a&&!!b&&(a.includes(b)||b.includes(a))};
function findOddsMatch(events,home,away){
 // Les réponses API peuvent contenir une entrée vide : l'ignorer plutôt que faire échouer toute la génération.
 const valid=Array.isArray(events)?events.filter(e=>e&&typeof e==='object'):[];
 const direct=valid.find(e=>same(e.h,home)&&same(e.a,away));
 if(direct)return direct;
 const reverse=valid.find(e=>same(e.h,away)&&same(e.a,home));
 if(!reverse)return null;
 return {...reverse,h:home,a:away,p:Array.isArray(reverse.p)?[reverse.p[2],reverse.p[1],reverse.p[0]]:reverse.p,
  quotes:reverse.quotes?{h2h:reverse.quotes.h2h?{home:reverse.quotes.h2h.away,draw:reverse.quotes.h2h.draw,away:reverse.quotes.h2h.home}:reverse.quotes.h2h,totals:reverse.quotes.totals}:reverse.quotes};
}
const { model } = require('./predictor');

const r3=x=>Math.round(x*1000)/1000,r=(x,y)=>y?x/y:0,sum=a=>a.reduce((s,v)=>s+v,0);
// Poisson + correction Dixon-Coles ; sortie : 1N2, BTTS, +1,5, +2,5, scores les plus probables
const HL=70,fin=m=>m.status==='FINISHED'&&m.score&&m.score.fullTime&&m.score.fullTime.home!=null;
function stats(ms){const now=Date.now(),T={},t=id=>T[id]||(T[id]={w:0,gf:0,ga:0,pts:0,hw:0,hgf:0,hga:0,hpts:0,aw:0,agf:0,aga:0,apts:0,last:[],lastDate:0,g:0});let SH=0,SA=0,SW=0;
 ms.filter(fin).sort((a,b)=>a.utcDate.localeCompare(b.utcDate)).forEach(m=>{
  const hg=m.score.fullTime.home,ag=m.score.fullTime.away,H=t(m.homeTeam.id),A=t(m.awayTeam.id),ph=hg>ag?3:hg==ag?1:0,pa=ag>hg?3:ag==hg?1:0,dt=new Date(m.utcDate).getTime(),w=Math.pow(.5,(now-dt)/864e5/HL);
  H.w+=w;H.gf+=w*hg;H.ga+=w*ag;H.pts+=w*ph;H.hw+=w;H.hgf+=w*hg;H.hga+=w*ag;H.hpts+=w*ph;H.last.push(ph);H.lastDate=dt;H.g++;
  A.w+=w;A.gf+=w*ag;A.ga+=w*hg;A.pts+=w*pa;A.aw+=w;A.agf+=w*ag;A.aga+=w*hg;A.apts+=w*pa;A.last.push(pa);A.lastDate=dt;A.g++;
  SH+=w*hg;SA+=w*ag;SW+=w});
 T.avg={h:r(SH,SW)||1.5,a:r(SA,SW)||1.2};return T}
const meetsOf=ms=>ms.filter(fin).map(m=>({h:m.homeTeam.id,a:m.awayTeam.id,hg:m.score.fullTime.home,ag:m.score.fullTime.away,t:new Date(m.utcDate).getTime()}));
function h2h(meets,hid,aid){const L=meets.filter(m=>(m.h===hid&&m.a===aid)||(m.h===aid&&m.a===hid)).sort((a,b)=>b.t-a.t).slice(0,6);let w=0,d=0,l=0,gd=0;
 L.forEach(m=>{const hg=m.h===hid?m.hg:m.ag,ag=m.h===hid?m.ag:m.hg;hg>ag?w++:hg==ag?d++:l++;gd+=hg-ag});return{w,d,l,n:L.length,gd:L.length?gd/L.length:0}}
// apprentissage : correction progressive par championnat (buts totaux, avantage du domicile)
function calib(hist,lg){const a=hist.filter(e=>e.lg===lg&&e.x),n=a.length;if(n<20)return{n,gf:1,hf:1};
 const sa=sum(a.map(e=>e.r[0]+e.r[1])),sp=sum(a.map(e=>e.x[0]+e.x[1])),ha=sum(a.map(e=>e.r[0])),hp=sum(a.map(e=>e.x[0]));if(!sa||!sp||!hp)return{n,gf:1,hf:1};
 const k=n/(n+40),cl=(v,lo,hi)=>Math.max(lo,Math.min(hi,v));
 return{n,gf:r3(1+cl(sa/sp-1,-.15,.15)*k),hf:r3(1+cl((ha/sa)/(hp/sp)-1,-.1,.1)*k)}}
// Calibration apprise sur l'historique : facteur de nuls et « température » (>1 = plus de contraste entre favori et outsider).
function temp(hist){const a=hist.filter(e=>(e.q||e.p)&&e.r),n=a.length;if(n<15)return{n,T:1,dr:1};
 const pd=a.reduce((s,e)=>s+(e.q||e.p)[1],0)/n,ad=a.filter(e=>e.r[0]===e.r[1]).length/n,k=n/(n+60),cl=(v,lo,hi)=>Math.max(lo,Math.min(hi,v));
 const dr=1+cl((ad/(pd||.25))-1,-.25,.25)*k;let best=1,bl=1e9;
 for(let T=.8;T<=1.6001;T+=.02){let l=0;a.forEach(e=>{const q=e.q||e.p,o=e.r[0]>e.r[1]?0:e.r[0]==e.r[1]?1:2,w=[q[0],q[1]*dr,q[2]].map(p=>Math.pow(Math.max(p,1e-6),T)),s=w[0]+w[1]+w[2];l-=Math.log(w[o]/s)});if(l<bl){bl=l;best=T}}
 return{n,T:r3(1+(best-1)*k),dr:r3(dr)}}
const adj1x2=(x,TT)=>{const w=[x.p1,x.pN*TT.dr,x.p2].map(p=>Math.pow(Math.max(p,1e-6),TT.T)),s=w[0]+w[1]+w[2];return w.map(v=>v/s)};
function predict(H,A,avg,when,hh,cal){
 const P=3,mid=(avg.h+avg.a)/2,sh=(s,n,a)=>(s+P*a)/(n+P);
 const mix=(venue,n,tot,w,ref,venRef)=>.5*sh(venue,n,venRef)/venRef+.5*sh(tot,w,ref)/ref;
 const attH=mix(H.hgf,H.hw,H.gf,H.w,mid,avg.h),defH=mix(H.hga,H.hw,H.ga,H.w,mid,avg.a);
 const attA=mix(A.agf,A.aw,A.gf,A.w,mid,avg.a),defA=mix(A.aga,A.aw,A.ga,A.w,mid,avg.h);
 let lh=avg.h*attH*defA,la=avg.a*attA*defH;
 const p5=x=>x.last.slice(-5),p10=x=>x.last.slice(-10),mean=(a,d)=>a.length?sum(a)/a.length:d,fg=x=>.6*mean(p5(x),1.35)+.4*mean(p10(x),1.35);
 const R=(x,v,vb)=>(.20*(r(x.pts,x.w)-1.35)+.20*(fg(x)-1.35)+.15*(v-vb)+.15*r(x.gf-x.ga,x.w)*.8)/.70;
 let d=R(H,H.hw>=2?r(H.hpts,H.hw):r(H.pts,H.w),1.5)-R(A,A.aw>=2?r(A.apts,A.aw):r(A.pts,A.w),1.1);
 if(hh.n>=2)d+=.10*Math.max(-3,Math.min(3,hh.gd));
 lh*=Math.exp(.08*d);la*=Math.exp(-.08*d);
 const rest=x=>x.lastDate?(when-x.lastDate)/864e5:7;if(rest(H)<3)lh*=.96;if(rest(A)<3)la*=.96;
 lh=Math.max(.3,lh*cal.gf*cal.hf);la=Math.max(.3,la*cal.gf/cal.hf);
 return{...model(lh,la),fm:[sum(p5(H)),sum(p5(A))],f10:[sum(p10(H)),sum(p10(A))],ng:[H.g,A.g],hh:[hh.w,hh.d,hh.l],x:[Math.round(lh*100)/100,Math.round(la*100)/100]}}
function aggregate(hist){const z=()=>({n:0,h:0,b:0,no:0,o:0,br:0,ll:0}),G={tot:z(),lg:{},bk:{'moins de 45 %':{n:0,h:0},'45 à 60 %':{n:0,h:0},'plus de 60 %':{n:0,h:0}}},E=[0,.2,.35,.5,.65,.8,1.01],cal=E.slice(0,-1).map((lo,i)=>({a:lo,b:Math.min(1,E[i+1]),n:0,sp:0,h:0}));
 hist.filter(isTemporallyVerified).forEach(e=>{const[p1,pN,p2]=e.p,o=e.r[0]>e.r[1]?0:e.r[0]==e.r[1]?1:2,mx=Math.max(p1,pN,p2),hit=e.p.indexOf(mx)===o?1:0,
  bt=(e.b>=.5)==(e.r[0]>0&&e.r[1]>0)?1:0,br=e.p.reduce((s,p,i)=>s+(p-(i===o?1:0))**2,0),ll=-Math.log(Math.max(1e-6,e.p[o]));
  [G.tot,G.lg[e.lg]||(G.lg[e.lg]=z())].forEach(t=>{t.n++;t.h+=hit;t.b+=bt;t.br+=br;t.ll+=ll;if(e.o!=null){t.no++;t.o+=(e.o>=.5)==(e.r[0]+e.r[1]>2)?1:0}});
  const k=mx<.45?'moins de 45 %':mx<=.6?'45 à 60 %':'plus de 60 %';G.bk[k].n++;G.bk[k].h+=hit;
  e.p.forEach((p,i)=>{const c=cal.find(c=>p>=c.a&&p<c.b);if(c){c.n++;c.sp+=p;c.h+=i===o?1:0}})});
 G.cal=cal.filter(c=>c.n>0).map(c=>({a:c.a,b:c.b,n:c.n,p:r3(c.sp/c.n),f:r3(c.h/c.n)}));return G}
let apifootballOddsPromise=null;
async function oddsFor(code){
 if(!OD)return [];
 if(!apifootballOddsPromise)apifootballOddsPromise=require('./apifootball-odds').fetchOdds(OD);
 return apifootballOddsPromise;
}
// Mélange les probabilités du modèle avec les probabilités implicites du marché.
 // Le marché p est déjà normalisé sans marge bookmaker dans oddsFor().
 // Pondération équilibrée : 55 % consensus bookmaker, 45 % modèle statistique, pour limiter la dépendance à une cote ponctuelle ou périmée.
function blendMarketOdds(m,ev,marketWeight=.70){
 if(m&&m.expertFixed){
  if(!ev||!Array.isArray(ev.p)||ev.p.length!==3)return {...m,mkOdds:ev&&ev.quotes||m.mkOdds||null,mkOddsAt:ev&&ev.oddsAt||m.mkOddsAt};
  const sum=ev.p.reduce((a,b)=>a+b,0),market=sum>0?ev.p.map(x=>r3(x/sum)):null;
  return {...m,mk:market?1:m.mk,mkp:market||m.mkp,mkOdds:ev.quotes||m.mkOdds||null,mkOddsAt:ev.oddsAt||m.mkOddsAt,marketStatus:market?'matched':'unmatched',marketP:market||m.marketP};
 }
 if(!ev||!Array.isArray(ev.p)||ev.p.length!==3)return {...m,mkOdds:ev&&ev.quotes||m.mkOdds||null,mkOddsAt:ev&&ev.oddsAt||m.mkOddsAt};
 const base=m.expertP&&{p1:m.expertP[0],pN:m.expertP[1],p2:m.expertP[2]}||m.raw||{p1:m.p1,pN:m.pN,p2:m.p2};
 const model=[base.p1,base.pN,base.p2],modelSum=model.reduce((x,y)=>x+(Number.isFinite(y)?y:0),0),market=ev.p,marketSum=market.reduce((x,y)=>x+y,0);
 if(!model.every(Number.isFinite)||modelSum<=0||!market.every(Number.isFinite)||market.some(x=>x<0)||marketSum<=0)return {...m,mkOdds:ev.quotes||null,mkOddsAt:ev.oddsAt||m.mkOddsAt};
 const normalizedMarket=market.map(x=>x/marketSum),mixed=model.map((x,i)=>(1-marketWeight)*x/modelSum+marketWeight*normalizedMarket[i]),z=mixed.reduce((x,y)=>x+y,0),p=mixed.map(x=>r3(x/z));
 const rank=[['1',p[0]],['N',p[1]],['2',p[2]]].sort((x,y)=>y[1]-x[1]),doubles=[['1N',p[0]+p[1]],['N2',p[1]+p[2]],['12',p[0]+p[2]]].sort((x,y)=>y[1]-x[1]);
 const fin=(rank[0][0]==='1'||rank[0][0]==='2')&&rank[0][1]>=.56&&rank[0][1]-rank[1][1]>=.12?rank[0][0]:rank[0][0]==='N'&&rank[0][1]>=.55?'N':doubles[0][0];
 return {...m,raw:m.raw||{p1:r3(model[0]/modelSum),pN:r3(model[1]/modelSum),p2:r3(model[2]/modelSum)},mk:1,mkp:normalizedMarket.map(r3),mkOdds:ev.quotes||null,mkOddsAt:ev.oddsAt||new Date().toISOString(),b0:p,p1:p[0],pN:p[1],p2:p[2],fin,marketStatus:'matched',marketP:normalizedMarket.map(r3)};
}
// Buteur : priorité à l'analyse OpenAI, avec repli statistique si la clé API est absente ou l'IA indisponible.
const { pickScorer } = require('./scorer');
const { learnMarketWeight } = require('./market-calibration');
const { buildHistoryEntry, isTemporallyVerified } = require('./history');
const { auditMatches } = require('./probability-guard');
// Avis d'experts : lus dans expert.js et appliqués AVANT le coup d'envoi seulement
let EXPL=[],MANUAL_EXTRA=[];try{const cfg=require('vm').runInNewContext(fs.readFileSync('expert.js','utf8')+';({EXPERTS,EXTRA})')||{};EXPL=cfg.EXPERTS||[];MANUAL_EXTRA=cfg.EXTRA||[]}catch(e){console.log('expert.js illisible : '+e.message)}
function applyExperts(m){
 // Les corrections fixes sont prioritaires sur les cotes : elles ne sont jamais remélangées.
 const e=EXPL.find(x=>x&&typeof x==='object'&&(!x.d||x.d===m.d)&&same(m.home,x.h)&&same(m.away,x.a));
 let model=m.raw&&[m.raw.p1,m.raw.pN,m.raw.p2].every(Number.isFinite)?[m.raw.p1,m.raw.pN,m.raw.p2]:(Array.isArray(m.b0)?m.b0.slice(0,3):[m.p1,m.pN,m.p2]),expertAdjusted=false;
 if(e&&Array.isArray(e.p)&&e.p.length===3&&e.p.every(v=>Number.isFinite(v)&&v>=0)){const z=e.p.reduce((a,b)=>a+b,0);if(z>0){model=e.p.map(v=>v/z);expertAdjusted=true;}}
 else if(e&&Number.isFinite(e.aj)&&e.aj!==0){const k=Math.max(-.2,Math.min(.2,e.aj*.1));model[0]=Math.max(.02,model[0]+k);model[2]=Math.max(.02,model[2]-k);const z=model.reduce((a,b)=>a+b,0);if(z>0)model=model.map(v=>v/z);expertAdjusted=true;}
 let market=null;const stamp=m.mkOddsAt?Date.parse(m.mkOddsAt):NaN,age=Date.now()-stamp,candidate=Number.isFinite(stamp)&&age>=-300000&&age<=24*60*60*1000?(Array.isArray(m.mkp)?m.mkp:(Array.isArray(e&&e.marketP)?e.marketP:null)):null;
 if(candidate&&candidate.length===3&&candidate.every(v=>Number.isFinite(v)&&v>=0)){const z=candidate.reduce((a,b)=>a+b,0);if(z>0)market=candidate.map(v=>v/z);}
 if(e&&e.fixed)market=null;
 let probs=market?model.map((v,i)=>.30*v+.70*market[i]):model;const total=probs.reduce((a,b)=>a+b,0);if(total>0)probs=probs.map(v=>v/total);
 const p=probs.map(r3),rank=[['1',p[0]],['N',p[1]],['2',p[2]]].sort((a,b)=>b[1]-a[1]),doubles=[['1N',p[0]+p[1]],['N2',p[1]+p[2]],['12',p[0]+p[2]]].sort((a,b)=>b[1]-a[1]);
 const fin=(rank[0][0]==='1'||rank[0][0]==='2')&&rank[0][1]>=.56&&rank[0][1]-rank[1][1]>=.12?rank[0][0]:rank[0][0]==='N'&&rank[0][1]>=.55?'N':doubles[0][0];
 return {...m,expertP:model.map(r3),b0:p,p1:p[0],pN:p[1],p2:p[2],fin,expertManual:!!(e&&e.fin),expertAdjusted,expertFixed:!!(e&&e.fixed),expertMarketBlend:!!market,marketP:market||m.marketP,ex:(e&&e.ex)||m.ex||'',bt:e&&e.bt?e.bt:m.bt,expertBtts:!!(e&&Number.isFinite(e.btts)&&e.btts>=0&&e.btts<=1),expertMarketReviewed:!!(e&&e.marketReviewed),btts:e&&Number.isFinite(e.btts)&&e.btts>=0&&e.btts<=1?r3(e.btts):m.btts,sv:1};
}
(async()=>{
 const today=day(new Date()),from=day(off(-3)),last=day(off(6)),now=new Date(),hourKey=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Paris',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit'}).format(now),parisWallNow=Date.parse(new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Paris',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit'}).format(now).replace(' ','T')+'Z'),S=now.getMonth()>=7?now.getFullYear():now.getFullYear()-1;
 const pj=fs.existsSync('data.json')?JSON.parse(fs.readFileSync('data.json')):{};
 const prev=(pj.matches||[]).filter(m=>m.lg!=='Championship'&&m.lg!=='Eredivisie'),hist=(pj.hist||[]).filter(e=>e.lg!=='Championship'&&e.lg!=='Eredivisie'),verifiedHist=hist.filter(isTemporallyVerified),old=Object.fromEntries(prev.map(m=>[m.id,m])),TT=temp(verifiedHist),MARKET_WEIGHT=learnMarketWeight(verifiedHist);
 let fx=(await get(`/matches?dateFrom=${from}&dateTo=${off(7).toISOString().slice(0,10)}`)).matches
  .filter(f=>CODES.includes(f.competition.code)&&day(new Date(f.utcDate))>=from&&day(new Date(f.utcDate))<=last);
 // La liste globale /matches peut ne pas remonter certaines compétitions selon le périmètre
 // de l'abonnement Football-Data. Interroger aussi directement FL2 et la Coupe du Roi.
 try{
  const cdr=(await get(`/competitions/CDR/matches?dateFrom=${from}&dateTo=${off(7).toISOString().slice(0,10)}`)).matches||[];
  const inRange=cdr.filter(f=>day(new Date(f.utcDate))>=from&&day(new Date(f.utcDate))<=last);
  const ids=new Set(fx.map(f=>String(f.id))),missing=inRange.filter(f=>!ids.has(String(f.id)));
  if(missing.length)fx.push(...missing);
  console.log('Coupe du Roi : '+inRange.length+' rencontres reçues directement, '+missing.length+' ajoutées au flux.');
 }catch(e){console.log('Coupe du Roi : récupération directe indisponible : '+e.message)}
 try{
  const fl2=(await get(`/competitions/FL2/matches?dateFrom=${from}&dateTo=${off(7).toISOString().slice(0,10)}`)).matches||[];
  const inRange=fl2.filter(f=>day(new Date(f.utcDate))>=from&&day(new Date(f.utcDate))<=last);
  const ids=new Set(fx.map(f=>String(f.id))),missing=inRange.filter(f=>!ids.has(String(f.id)));
  if(missing.length)fx.push(...missing);
  console.log('Ligue 2 : '+inRange.length+' rencontres reçues directement, '+missing.length+' ajoutées au flux.');
 }catch(e){console.log('Ligue 2 : récupération directe indisponible : '+e.message)}
 const st={},sc={},oc={},CAL={},out=[],seen=new Set(),cal=lg=>CAL[lg]||(CAL[lg]=calib(hist,lg));
 const loadStats=async c=>{if(!st[c]){try{await sleep(6500);const cur=(await get('/competitions/'+c+'/matches?status=FINISHED')).matches||[];let formMatches=cur,pm=[];
   if(c==='CDR'){
    // En Coupe du Roi, beaucoup de clubs n'ont pas encore trois matchs de coupe :
    // compléter leur forme avec la Liga, sans inventer de statistiques.
    try{await sleep(6500);const liga=(await get('/competitions/PD/matches?status=FINISHED')).matches||[];formMatches=[...cur,...liga];console.log('Coupe du Roi : forme calculée sur '+cur.length+' matchs de coupe et '+liga.length+' matchs de Liga.')}catch(e){console.log('Forme Liga pour la Coupe du Roi indisponible : '+e.message)}
   }
   st[c]=stats(formMatches);
   try{await sleep(6500);pm=(await get('/competitions/'+c+'/matches?season='+(S-1)+'&status=FINISHED')).matches||[]}catch(e){console.log('saison précédente '+c+' : '+e.message)}
   st[c].meets=[...meetsOf(cur),...meetsOf(pm)]}catch(e){console.log('stats '+c+' : '+e.message);st[c]={}}}return st[c]};

 for(const f of fx){
  const c=f.competition.code,started=new Date(f.utcDate).getTime()<=Date.now()||!['TIMED','SCHEDULED'].includes(f.status);let m=old[f.id];
  if(!m&&started)continue;                       // aucun prono n'est créé après le coup d'envoi
  if(m&&!m.lock&&started)m={...m,lock:1};        // gel définitif au coup d'envoi : plus aucune modification du prono
  if(!m){
   const T=await loadStats(c),H=T[f.homeTeam.id],A=T[f.awayTeam.id];if(!H||!A||H.g<3||A.g<3)continue;
   const x=predict(H,A,T.avg,new Date(f.utcDate).getTime(),h2h(T.meets||[],f.homeTeam.id,f.awayTeam.id),cal(f.competition.name));
   const cq=adj1x2(x,TT).map(r3);
   m={id:f.id,lg:f.competition.name,home:f.homeTeam.shortName||f.homeTeam.name,away:f.awayTeam.shortName||f.awayTeam.name,
    p1:cq[0],pN:cq[1],p2:cq[2],btts:r3(x.btts),o25:r3(x.o25),o15:r3(x.o15),scs:x.scs,fm:x.fm,f10:x.f10,ng:x.ng,hh:x.hh,x:x.x,q:[r3(x.p1),r3(x.pN),r3(x.p2)],
    raw:{p1:cq[0],pN:cq[1],p2:cq[2],o25:r3(x.o25)},b0:cq.slice(),
    ia:'Estimation : forme, niveau, domicile/extérieur, attaque/défense, confrontations, repos.'}}
  if(!m.lock){
   // 1) cotes du marché (une fois par jour)
   const kickoff=Date.parse(m.d+'T'+m.h+':00Z'),minutesToKickoff=(kickoff-parisWallNow)/60000,refreshKey=minutesToKickoff>=0&&minutesToKickoff<=90?'pre-'+Math.floor(now.getTime()/600000):'hour-'+hourKey;
   if(OD&&SPORT[c]&&m.mkAt!==refreshKey){
    if(!oc[c]){try{oc[c]=await oddsFor(c)}catch(e){console.log(e.message);oc[c]=[]}}
    const ev=findOddsMatch(oc[c],f.homeTeam.name||f.homeTeam.shortName,f.awayTeam.name||f.awayTeam.shortName);
    m={...m,mkAt:refreshKey};
    if(ev){m={...m,mkOdds:ev.quotes||null,mkOddsAt:ev.oddsAt||new Date().toISOString()};
     if(ev.p){const raw=m.raw||{p1:m.p1,pN:m.pN,p2:m.p2,o25:m.o25};
      m={...m,raw,mk:1,mkp:ev.p.map(r3),b0:[r3((1-MARKET_WEIGHT)*raw.p1+MARKET_WEIGHT*ev.p[0]),r3((1-MARKET_WEIGHT)*raw.pN+MARKET_WEIGHT*ev.p[1]),r3((1-MARKET_WEIGHT)*raw.p2+MARKET_WEIGHT*ev.p[2])],o25:ev.o!=null&&raw.o25!=null?r3(.5*raw.o25+.5*ev.o):m.o25}}}
   }
   // 3) avis d'experts (aj, fin, buteur manuel) puis horodatage du prono
   m={...applyExperts(m),pt:new Date().toISOString()};
   }
  const ft=f.score&&f.score.fullTime,liveScore=ft&&ft.home!=null?[ft.home,ft.away]:(m.liveScore||null);
  out.push({...m,d:day(new Date(f.utcDate)),h:new Intl.DateTimeFormat('fr-FR',{...tz,hour:'2-digit',minute:'2-digit'}).format(new Date(f.utcDate)),
   hc:f.homeTeam.crest||'',ac:f.awayTeam.crest||'',r:(f.status==='FINISHED'&&ft&&ft.home!=null)?[ft.home,ft.away]:null,
   liveStatus:f.status,liveScore,liveMinute:f.minute??null,liveAdded:f.injuryTime??null,
   liveUpdatedAt:new Date().toISOString(),liveSource:'football-data.org',kickoffAt:f.utcDate,resultAvailableAt:m.resultAvailableAt||(f.status==='FINISHED'&&ft&&ft.home!=null?new Date().toISOString():null)});seen.add(f.id)}
 // Ligue 2 : secours ESPN, l'accès Football-Data à FL2 renvoie 403 avec la clé actuelle.
 try{
  const dates=Array.from({length:53},(_,i)=>day(off(i-45)).replace(/-/g,''));
  const packs=await Promise.all(dates.map(async date=>{try{
   const r=await fetch('https://site.api.espn.com/apis/site/v2/sports/soccer/fra.2/scoreboard?dates='+date);
   if(!r.ok)throw new Error('HTTP '+r.status);const j=await r.json();return j.events||[];
  }catch(e){console.log('Ligue 2 ESPN '+date+' : '+e.message);return []}}));
  const events=[...new Map(packs.flat().map(e=>[String(e.id),e])).values()];
  const parsed=events.map(e=>{const c=(e.competitions||[])[0],ts=c&&c.competitors||[],h=ts.find(t=>t.homeAway==='home'),a=ts.find(t=>t.homeAway==='away'),s=(c&&c.status&&c.status.type)||(e.status&&e.status.type)||{};
   if(!h||!a||!h.team||!a.team||!e.date)return null;
   return {e,h,a,done:!!s.completed,hs:h.score==null?null:Number(h.score),as:a.score==null?null:Number(a.score),date:new Date(e.date),hid:String(h.team.id),aid:String(a.team.id),hn:h.team.displayName||h.team.name,an:a.team.displayName||a.team.name};
  }).filter(x=>x&&Number.isFinite(x.date.getTime()));
  const T={},team=id=>T[id]||(T[id]={w:0,gf:0,ga:0,pts:0,hw:0,hgf:0,hga:0,hpts:0,aw:0,agf:0,aga:0,apts:0,last:[],lastDate:0,g:0});
  let sh=0,sa=0,sw=0;const meets=[];
  parsed.filter(e=>e.done&&Number.isFinite(e.hs)&&Number.isFinite(e.as)).sort((a,b)=>a.date-b.date).forEach(e=>{
   const H=team(e.hid),A=team(e.aid),ph=e.hs>e.as?3:e.hs===e.as?1:0,pa=e.as>e.hs?3:e.as===e.hs?1:0,t=e.date.getTime();
   Object.assign(H,{w:H.w+1,gf:H.gf+e.hs,ga:H.ga+e.as,pts:H.pts+ph,hw:H.hw+1,hgf:H.hgf+e.hs,hga:H.hga+e.as,hpts:H.hpts+ph,last:[...H.last,ph],lastDate:t,g:H.g+1});
   Object.assign(A,{w:A.w+1,gf:A.gf+e.as,ga:A.ga+e.hs,pts:A.pts+pa,aw:A.aw+1,agf:A.agf+e.as,aga:A.aga+e.hs,apts:A.apts+pa,last:[...A.last,pa],lastDate:t,g:A.g+1});
   sh+=e.hs;sa+=e.as;sw++;meets.push({h:e.hid,a:e.aid,hg:e.hs,ag:e.as,t});
  });
  const avg={h:sw?sh/sw:1.35,a:sw?sa/sw:1.1},lgOdds=OD?await oddsFor('FL2').catch(e=>{console.log('Cotes Ligue 2 : '+e.message);return[]}):[];
  // Ligue 2 ESPN : les données disponibles ne couvrent qu'une fenêtre récente.
  // On ramène donc les buts attendus vers la moyenne du championnat selon la taille
  // réelle de l'échantillon, pour éviter qu'une série de 5 matchs crée un faux 75 %.
  const stabilizeFl2=(px,H,A)=>{
   const n=Math.min(H.g||0,A.g||0),weight=n/(n+6);
   const clamp=(v,lo,hi)=>Math.max(lo,Math.min(hi,v));
   const priorH=avg.h||1.35,priorA=avg.a||1.1;
   const lh=clamp(priorH+(px.x[0]-priorH)*weight,.55,2.35);
   const la=clamp(priorA+(px.x[1]-priorA)*weight,.45,2.35);
   return {...model(lh,la),x:[r3(lh),r3(la)],sample:n,weight:r3(weight)};
  };
  const oldFl2=Object.fromEntries(prev.filter(m=>String(m.id).startsWith('fl2-espn-')).map(m=>[String(m.id),m]));let added=0,fl2MarketMatched=0;
  // Les noms d'équipes peuvent différer entre ESPN et APIFootball, ou l'ordre domicile/extérieur être inversé.
  const findFl2Odds=(home,away)=>{
   const direct=lgOdds.find(q=>same(q.h,home)&&same(q.a,away));
   if(direct)return direct;
   const reverse=lgOdds.find(q=>same(q.h,away)&&same(q.a,home));
   if(!reverse)return null;
   const quotes=reverse.quotes?{...reverse.quotes,h2h:reverse.quotes.h2h?{home:reverse.quotes.h2h.away,draw:reverse.quotes.h2h.draw,away:reverse.quotes.h2h.home}:reverse.quotes.h2h}:null;
   return {...reverse,h:home,a:away,p:reverse.p?[reverse.p[2],reverse.p[1],reverse.p[0]]:null,quotes};
  };
  for(const e of parsed){const d=day(e.date);if(d<from||d>last)continue;
   const id='fl2-espn-'+e.e.id,oldFl=oldFl2[id],started=e.date.getTime()<=Date.now()||e.done;if(started&&!oldFl)continue;
   const blank=()=>({w:0,gf:0,ga:0,pts:0,hw:0,hgf:0,hga:0,hpts:0,aw:0,agf:0,aga:0,apts:0,last:[],lastDate:0,g:0});
   const H=T[e.hid]||blank(),A=T[e.aid]||blank(),basePx=predict(H,A,avg,e.date.getTime(),h2h(meets,e.hid,e.aid),cal('Ligue 2')),px=stabilizeFl2(basePx,H,A);
   const score=e.done&&Number.isFinite(e.hs)&&Number.isFinite(e.as)?[e.hs,e.as]:null;
   let m={id,lg:'Ligue 2',home:e.hn,away:e.an,d,h:new Intl.DateTimeFormat('fr-FR',{...tz,hour:'2-digit',minute:'2-digit'}).format(e.date),hc:e.h.team.logo||'',ac:e.a.team.logo||'',
    p1:r3(px.p1),pN:r3(px.pN),p2:r3(px.p2),btts:r3(px.btts),o25:r3(px.o25),o15:r3(px.o15),scs:px.scs,fm:px.fm,f10:px.f10,ng:px.ng,hh:px.hh,x:px.x,r:score,lock:started?1:0,
    ia:'Pronostic Ligue 2 via ESPN : forme récente, buts marqués/encaissés et avantage domicile. Buts attendus lissés selon '+px.sample+' matchs récents.'+(Math.min(H.g,A.g)<6?' Échantillon court : probabilité ramenée vers la moyenne du championnat.':'')+(OD?' Cotes bookmakers intégrées uniquement si disponibles.':' Cotes bookmakers indisponibles : estimation statistique prudente.'),pt:new Date().toISOString(),b0:[r3(px.p1),r3(px.pN),r3(px.p2)]};
   if(started&&oldFl)m={...m,...oldFl,d,h:m.h,r:score||oldFl.r||null,lock:1};
   else{const ev=findFl2Odds(e.hn,e.an);if(ev){m=blendMarketOdds(m,ev,.70);fl2MarketMatched++}else{m={...m,marketStatus:OD?'unmatched':'missing_api_key',ia:m.ia+' ATTENTION : aucune cote bookmaker 1N2 récupérée pour ce match ; probabilité issue du modèle statistique seul, confiance réduite.'}}m=applyExperts(m)}
   out.push(m);seen.add(id);added++;
  }
  console.log('Ligue 2 ESPN : '+parsed.length+' événements, '+sw+' matchs de forme, '+added+' matchs ajoutés, '+fl2MarketMatched+' marchés bookmakers associés sur '+added+' matchs. Clé APIFOOTBALL_API_KEY '+(OD?'présente':'absente')+'.');
 }catch(e){console.log('Ligue 2 ESPN indisponible : '+e.message)}
 // Ligue des champions féminine UEFA : calendrier et résultats via le scoreboard ESPN.
 // Les matchs sont ajoutés au flux principal avec un modèle statistique dédié à la compétition.
 try {
  const seasonStart=new Date().getMonth()>=6?new Date().getFullYear():new Date().getFullYear()-1;
  const fromDate=String(seasonStart)+'0901',toDate=String(seasonStart+1)+'0630';
  // ESPN n'accepte pas toujours les plages de dates pour cette compétition : une requête par journée.
  const dates=['20260922','20260923','20260930','20261001','20261028','20261029',
   '20261110','20261111','20261112','20261118','20261119','20261216'];
  const packs=await Promise.all(dates.map(async date=>{
   const url='https://site.api.espn.com/apis/site/v2/sports/soccer/uefa.wchampions/scoreboard?dates='+date;
   const response=await fetch(url,{headers:{'Accept':'application/json'}});
   if(!response.ok){console.log('ESPN UWCL '+response.status+' sur '+date);return []}
   const json=await response.json();
   return Array.isArray(json.events)?json.events:[];
  }));
  const events=[...new Map(packs.flat().map(e=>[String(e.id),e])).values()];
  const parsed=events.map(e=>{
   const comp=(e.competitions||[])[0],teams=comp&&comp.competitors||[];
   const home=teams.find(t=>t.homeAway==='home'),away=teams.find(t=>t.homeAway==='away');
   if(!home||!away||!home.team||!away.team||!e.date)return null;
   const status=comp.status&&comp.status.type,done=!!(status&&status.completed);
   const hs=home.score==null?null:Number(home.score),as=away.score==null?null:Number(away.score);
   const clock=comp.status&&comp.status.displayClock||'';
   const period=comp.status&&comp.status.period||null;
   const desc=String(status&&status.description||'');
   const state=String(status&&status.state||'');
   const minuteMatch=String(clock).match(/^(\\d+)/);
   const liveMinute=minuteMatch?Number(minuteMatch[1]):null;
   const liveStatus=done?'FINISHED':/half.?time|halftime/i.test(desc)?'PAUSED':state==='in'?'IN_PLAY':state==='pre'?'TIMED':null;
   return {event:e,home,away,done,hs,as,date:new Date(e.date),liveStatus,liveMinute,period,
    homeName:home.team.displayName||home.team.name||'Domicile',
    awayName:away.team.displayName||away.team.name||'Extérieur'};
  }).filter(e=>e&&Number.isFinite(e.date.getTime()));
  const completed=parsed.filter(e=>e.done&&Number.isFinite(e.hs)&&Number.isFinite(e.as));
  const form={};
  const teamStat=name=>form[nz(name)]||Object.entries(form).find(([key])=>same(key,name))?.[1]||(form[nz(name)]={gf:0,ga:0,n:0});
  let goals=0,teamGames=0;
  completed.forEach(e=>{
   const h=teamStat(e.homeName),a=teamStat(e.awayName);
   h.gf+=e.hs;h.ga+=e.as;h.n++;
   a.gf+=e.as;a.ga+=e.hs;a.n++;
   goals+=e.hs+e.as;teamGames+=2;
  });
  const avgGoals=teamGames?goals/teamGames:2.8;
  const uwclOld=Object.fromEntries(prev.filter(m=>String(m.id).startsWith('uwcl-')).map(m=>[String(m.id),m]));
  let uwclOdds=[];if(OD){try{uwclOdds=await oddsFor('UWCL')}catch(e){console.log('cotes UWCL : '+e.message)}}
  for(const e of parsed){
   const d=day(e.date);
   if(d<day(off(-14))||d>day(off(45)))continue;
   const id='uwcl-'+e.event.id,oldW=uwclOld[id];
   const started=e.date.getTime()<=Date.now()||e.done;
   // Ne jamais créer rétroactivement un pronostic pour un match déjà commencé.
   if(started&&!oldW)continue;
   const h=teamStat(e.homeName),a=teamStat(e.awayName);
   // Lissage conservateur : les clubs ont peu de matchs dans cette compétition.
   const base=Math.max(1.8,Math.min(3.8,avgGoals||2.8));
   const smooth=(v,n)=>((v||0)+base*3)/(n+3);
   const hgf=smooth(h.gf,h.n),hga=smooth(h.ga,h.n),agf=smooth(a.gf,a.n),aga=smooth(a.ga,a.n);
   const lh=Math.max(.25,Math.min(3.8,1.48*(hgf/base)*(aga/base)));
   const la=Math.max(.25,Math.min(3.8,1.12*(agf/base)*(hga/base)));
   const px=model(lh,la);
   const score=e.done&&Number.isFinite(e.hs)&&Number.isFinite(e.as)?[e.hs,e.as]:null;
   let m={
    id,lg:"Ligue des champions féminine",home:e.homeName,away:e.awayName,
    d,h:new Intl.DateTimeFormat('fr-FR',{...tz,hour:'2-digit',minute:'2-digit'}).format(e.date),
    hc:e.home.team.logo||'',ac:e.away.team.logo||'',
    p1:r3(px.p1),pN:r3(px.pN),p2:r3(px.p2),
    btts:r3(px.btts),o25:r3(px.o25),o15:r3(px.o15),scs:px.scs,
    x:[r3(lh),r3(la)],fm:[h.n,a.n],ng:[h.n,a.n],r:score,lock:started?1:0,
    ia:'Pronostic statistique UWCL : résultats de la phase de ligue, buts marqués/encaissés et avantage du terrain. '+(Math.min(h.n,a.n)<3?'Échantillon limité : estimation indicative.':'Forme issue des matchs déjà joués dans la compétition.'),
    pt:new Date().toISOString(),b0:[r3(px.p1),r3(px.pN),r3(px.p2)]
   };
   if(started&&oldW){
    m={...m,...oldW,d,h:m.h,r:score||oldW.r||null,lock:1};
    // Toujours reprendre le statut live ESPN : ne pas conserver un ancien chrono après le coup de sifflet final.
    if(e.liveStatus){
     m.liveStatus=e.liveStatus;
     m.liveScore=Number.isFinite(e.hs)&&Number.isFinite(e.as)?[e.hs,e.as]:(oldW.liveScore||null);
     m.liveMinute=e.liveStatus==='IN_PLAY'?e.liveMinute:null;
     m.liveAdded=null;
     m.liveUpdatedAt=new Date().toISOString();
     m.liveSource='ESPN';
    }
   } else {
    const ev=findOddsMatch(uwclOdds,e.homeName,e.awayName);
    if(ev)m=blendMarketOdds(m,ev,.70);
    m=applyExperts(m);
   }
   out.push(m);seen.add(id);
  }
  console.log('Ligue des champions féminine :',parsed.length,'rencontres ESPN,',completed.length,'terminées');
 } catch(e) {
  console.log('Ligue des champions féminine indisponible pour cette mise à jour : '+e.message);
 }
 // Ligue des nations UEFA : calendrier et scores via le scoreboard public ESPN.
 // Les rencontres sont normalisées dans le même format que les autres compétitions.
 try {
  const ranges=['20260924','20260925','20260926','20260927','20260928','20260929','20261001','20261002','20261003','20261004','20261005','20261006','20261112','20261113','20261114','20261115','20261116','20261117'];
  const packs=await Promise.all(ranges.map(async date=>{
   const url='https://site.api.espn.com/apis/site/v2/sports/soccer/uefa.nations/scoreboard?dates='+date;
   const response=await fetch(url,{headers:{'Accept':'application/json'}});
   if(!response.ok){console.log('ESPN '+response.status+' sur '+date);return []}
   const json=await response.json();
   return Array.isArray(json.events)?json.events:[];
  }));
  const events=[...new Map(packs.flat().map(e=>[String(e.id),e])).values()];
  const parsed=events.map(e=>{
   const comp=(e.competitions||[])[0],teams=comp&&comp.competitors||[];
   const home=teams.find(t=>t.homeAway==='home'),away=teams.find(t=>t.homeAway==='away');
   if(!home||!away||!home.team||!away.team)return null;
   const status=comp.status&&comp.status.type;
   const done=!!(status&&status.completed);
   const hs=home.score==null?null:Number(home.score),as=away.score==null?null:Number(away.score);
   return {event:e,comp,home,away,done,hs,as,date:new Date(e.date),homeName:home.team.displayName||home.team.name||'Domicile',awayName:away.team.displayName||away.team.name||'Extérieur'};
  }).filter(Boolean);
  const completed=parsed.filter(e=>e.done&&Number.isFinite(e.hs)&&Number.isFinite(e.as));
  const form={};
  const teamStat=name=>form[name]||(form[name]={gf:0,ga:0,n:0});
  let goals=0,teamGames=0;
  completed.forEach(e=>{
   const h=teamStat(e.homeName),a=teamStat(e.awayName);
   h.gf+=e.hs;h.ga+=e.as;h.n++;
   a.gf+=e.as;a.ga+=e.hs;a.n++;
   goals+=e.hs+e.as;teamGames+=2;
  });
  const avgGoals=teamGames?goals/teamGames:1.25;
  const nationsOld=Object.fromEntries(prev.filter(m=>String(m.id).startsWith('nations-')).map(m=>[String(m.id),m]));
  let nationsOdds=[];if(OD){try{nationsOdds=await oddsFor('NATIONS');console.log('Cotes Nations :',nationsOdds.length,'événements reçus ;',parsed.filter(e=>nationsOdds.some(q=>same(q.h,e.homeName)&&same(q.a,e.awayName))).length,'correspondances ESPN ; exemples API :',nationsOdds.slice(0,5).map(q=>q.h+' - '+q.a).join(' | '))}catch(e){console.log('cotes Nations : '+e.message)}}else{console.log('Cotes Nations : APIFOOTBALL_API_KEY absente')}
  for(const e of parsed){
   const d=day(e.date);
   if(d<day(off(-14))||d>day(off(30)))continue;
   const id='nations-'+e.event.id,oldN=nationsOld[id];
   const h=teamStat(e.homeName),a=teamStat(e.awayName);
   // Lissage sur trois matchs : évite les probabilités extrêmes avec peu de recul.
   const base=Math.max(.8,avgGoals||1.25),smooth=(v,n)=>((v||0)+base*3)/(n+3);
   const hgf=smooth(h.gf,h.n),hga=smooth(h.ga,h.n),agf=smooth(a.gf,a.n),aga=smooth(a.ga,a.n);
   const lh=Math.max(.25,Math.min(3.8,1.35*(hgf/base)*(aga/base)));
   const la=Math.max(.25,Math.min(3.8,1.15*(agf/base)*(hga/base)));
   const px=model(lh,la);
   const started=e.date.getTime()<=Date.now()||e.done;
   const score=e.done&&Number.isFinite(e.hs)&&Number.isFinite(e.as)?[e.hs,e.as]:null;
   let m={
    id,lg:'Ligue des nations UEFA',home:e.homeName,away:e.awayName,
    d,h:new Intl.DateTimeFormat('fr-FR',{...tz,hour:'2-digit',minute:'2-digit'}).format(e.date),
    hc:e.home.team.logo||'',ac:e.away.team.logo||'',
    p1:r3(px.p1),pN:r3(px.pN),p2:r3(px.p2),
    btts:r3(px.btts),o25:r3(px.o25),scs:px.scs,
    x:[r3(lh),r3(la)],fm:[h.n,a.n],ng:[h.n,a.n],
    r:score,lock:started?1:0,
    ia:'Pronostic statistique ESPN : résultats récents de la Ligue des nations et modèle de buts attendus. '+(Math.min(h.n,a.n)<3?'Historique limité : estimation indicative.':'Forme basée sur les matchs déjà joués dans la compétition.'),
    pt:new Date().toISOString(),b0:[r3(px.p1),r3(px.pN),r3(px.p2)]
   };
   if(started&&oldN){
    m={...m,...oldN,d,h:m.h,r:score||oldN.r||null,lock:1};
    // Un résultat ESPN confirmé est définitif : ne jamais conserver un ancien
    // statut IN_PLAY/PAUSED ni un ancien score live après la fin du match.
    const finalScore=score||oldN.r||null;
    if(e.done&&finalScore){
     m.liveStatus='FINISHED';m.liveScore=finalScore;m.liveMinute=null;m.liveAdded=null;
     m.liveUpdatedAt=new Date().toISOString();m.liveSource='ESPN';
    }
   } else {
    const ev=findOddsMatch(nationsOdds,e.homeName,e.awayName);
    if(ev)m=blendMarketOdds(m,ev,.70);
    m=applyExperts(m);
   }
   out.push(m);seen.add(id);
  }
  console.log('Ligue des nations UEFA :',parsed.length,'rencontres ESPN,',completed.length,'terminées');
 } catch(e) {
  console.log('Ligue des nations UEFA indisponible pour cette mise à jour : '+e.message);
 }
 // UEFA Europa League et Conference League : calendrier, scores et pronostics via ESPN.
 // Les probabilités utilisent les résultats de la phase de ligue, avec lissage pour les petits échantillons.
 try {
  const seasonStart=new Date().getMonth()>=6?new Date().getFullYear():new Date().getFullYear()-1;
  const nextYear=seasonStart+1;
  const competitions=[
   {slug:'uefa.europa',prefix:'uel-',name:'Ligue Europa',dates:['0916','0917','1015','1022','1105','1126','1210'].map(x=>String(seasonStart)+x).concat([String(nextYear)+'0121',String(nextYear)+'0128'])},
   {slug:'uefa.europa.conf',prefix:'uecl-',name:'Ligue Conférence',dates:['1015','1022','1105','1126','1210','1217'].map(x=>String(seasonStart)+x)}
  ];
  let europeanOdds=[];
  if(OD){try{europeanOdds=await oddsFor('EUROPA')}catch(e){console.log('Cotes UEFA : '+e.message)}}
  for(const competition of competitions){
   const packs=await Promise.all(competition.dates.map(async date=>{
    try{const response=await fetch('https://site.api.espn.com/apis/site/v2/sports/soccer/'+competition.slug+'/scoreboard?dates='+date+'&limit=500',{headers:{Accept:'application/json'}});
     if(!response.ok)throw new Error('HTTP '+response.status);const json=await response.json();return Array.isArray(json.events)?json.events:[];
    }catch(e){console.log(competition.name+' ESPN '+date+' : '+e.message);return []}
   }));
   const events=[...new Map(packs.flat().map(e=>[String(e.id),e])).values()];
   const parsed=events.map(event=>{
    const comp=(event.competitions||[])[0],teams=comp&&comp.competitors||[],home=teams.find(t=>t.homeAway==='home'),away=teams.find(t=>t.homeAway==='away');
    if(!home||!away||!home.team||!away.team||!event.date)return null;
    const status=(comp&&comp.status&&comp.status.type)||(event.status&&event.status.type)||{},done=!!status.completed;
    const hs=home.score==null?null:Number(home.score),as=away.score==null?null:Number(away.score);
    const clock=comp&&comp.status&&comp.status.displayClock||'',description=String(status.description||''),state=String(status.state||'');
    const minuteMatch=String(clock).match(/^(\\d+)/),liveMinute=minuteMatch?Number(minuteMatch[1]):null;
    const liveStatus=done?'FINISHED':/postponed/i.test(description)?'POSTPONED':/cancelled|canceled/i.test(description)?'CANCELLED':/half.?time|halftime/i.test(description)?'PAUSED':state==='in'?'IN_PLAY':state==='pre'?'TIMED':null;
    return {event,home,away,done,hs,as,date:new Date(event.date),homeName:home.team.displayName||home.team.name||'Domicile',awayName:away.team.displayName||away.team.name||'Extérieur',liveStatus,liveMinute};
   }).filter(e=>e&&Number.isFinite(e.date.getTime()));
   const form={},team=name=>form[name]||(form[name]={gf:0,ga:0,n:0});let totalGoals=0,totalWeight=0;
   parsed.filter(e=>e.done&&Number.isFinite(e.hs)&&Number.isFinite(e.as)).sort((a,b)=>a.date-b.date).forEach(e=>{
    const weight=Math.pow(.5,Math.max(0,(Date.now()-e.date.getTime())/864e5)/70),h=team(e.home.team.id),a=team(e.away.team.id);
    h.gf+=weight*e.hs;h.ga+=weight*e.as;h.n+=weight;a.gf+=weight*e.as;a.ga+=weight*e.hs;a.n+=weight;
    totalGoals+=weight*(e.hs+e.as);totalWeight+=weight;
   });
   const avgGoals=totalWeight?totalGoals/(2*totalWeight):1.35,oldComp=Object.fromEntries(prev.filter(m=>String(m.id).startsWith(competition.prefix)).map(m=>[String(m.id),m]));
   let added=0,marketMatched=0;
   for(const e of parsed){
    const d=day(e.date);if(d<day(off(-14))||d>day(off(45)))continue;
    const id=competition.prefix+e.event.id,oldMatch=oldComp[id],started=e.date.getTime()<=Date.now()||e.liveStatus==='IN_PLAY'||e.done;
    if(started&&!oldMatch)continue;
    const H=form[e.home.team.id]||{gf:0,ga:0,n:0},A=form[e.away.team.id]||{gf:0,ga:0,n:0};
    const smooth=(value,n)=>((value||0)+avgGoals*3)/(n+3),clamp=(v,lo,hi)=>Math.max(lo,Math.min(hi,v));
    const lh=clamp(avgGoals*1.08*(smooth(H.gf,H.n)/avgGoals)*(smooth(A.ga,A.n)/avgGoals),.25,3.8);
    const la=clamp(avgGoals*.92*(smooth(A.gf,A.n)/avgGoals)*(smooth(H.ga,H.n)/avgGoals),.25,3.8);
    const px=model(lh,la),prob=adj1x2(px,TT).map(r3),score=e.done&&Number.isFinite(e.hs)&&Number.isFinite(e.as)?[e.hs,e.as]:null;
    let m={id,lg:competition.name,home:e.homeName,away:e.awayName,d,h:new Intl.DateTimeFormat('fr-FR',{...tz,hour:'2-digit',minute:'2-digit'}).format(e.date),
     hc:e.home.team.logo||'',ac:e.away.team.logo||'',p1:prob[0],pN:prob[1],p2:prob[2],btts:r3(px.btts),o25:r3(px.o25),o15:r3(px.o15),scs:px.scs,
     x:[r3(lh),r3(la)],fm:[H.n,A.n],ng:[H.n,A.n],r:score,lock:started?1:0,raw:{p1:prob[0],pN:prob[1],p2:prob[2],o25:r3(px.o25)},b0:prob.slice(),
     ia:'Pronostic statistique ESPN : résultats de la phase de ligue, buts marqués/encaissés et avantage du terrain. '+(Math.min(H.n,A.n)<3?'Échantillon limité : estimation indicative, confiance réduite.':'Forme issue des matchs européens déjà joués.'),pt:new Date().toISOString()};
    if(started&&oldMatch){
     m={...m,...oldMatch,d,h:m.h,r:score||oldMatch.r||null,lock:1};
     if(e.liveStatus){m.liveStatus=e.liveStatus;m.liveScore=score||(oldMatch.liveScore||null);m.liveMinute=e.liveStatus==='IN_PLAY'?e.liveMinute:null;m.liveAdded=null;m.liveUpdatedAt=new Date().toISOString();m.liveSource='ESPN'}
    }else{
     const ev=findOddsMatch(europeanOdds,e.homeName,e.awayName);
     if(ev){m=blendMarketOdds(m,ev,.70);marketMatched++}else if(OD)m.marketStatus='unmatched';
     m=applyExperts(m);
    }
    out.push(m);seen.add(id);added++;
   }
   console.log(competition.name+' : '+parsed.length+' événements ESPN, '+parsed.filter(e=>e.done).length+' terminés, '+added+' matchs ajoutés, '+marketMatched+' cotes 1N2 associées.');
  }
 }catch(e){console.log('Compétitions UEFA indisponibles pour cette mise à jour : '+e.message)}
 // Coupes nationales : ESPN fournit calendrier, résultats et scores en direct.
 // Les probabilités sont calculées à partir des matchs déjà joués dans chaque coupe ;
 // aucune cote bookmaker n'est simulée.
 try {
  const seasonStart=new Date().getMonth()>=6?new Date().getFullYear():new Date().getFullYear()-1;
  const fromDate=String(seasonStart)+'0801';
  const toDate=off(45).toISOString().slice(0,10).replace(/-/g,'');
  const cups=[
   {slug:'ger.dfb_pokal',prefix:'dfb-espn-',name:'Coupe d’Allemagne'},
   {slug:'ita.coppa_italia',prefix:'citi-espn-',name:'Coupe d’Italie'},
   {slug:'esp.copa_del_rey',prefix:'cdr-espn-',name:'Coupe du Roi (Espagne)'},
   {slug:'fra.coupe_de_france',prefix:'cdf-espn-',name:'Coupe de France'},
   {slug:'eng.league_cup',prefix:'eflc-espn-',name:'Coupe de la Ligue anglaise (EFL Cup)'}
  ];
  const domesticData={};
  const espnTeamLogos={};
  try{
   const tr=await fetch('https://site.api.espn.com/apis/site/v2/sports/soccer/esp.copa_del_rey/teams?limit=500');
   if(!tr.ok)throw new Error('HTTP '+tr.status);
   const tj=await tr.json(),rows=(tj.sports||[]).flatMap(s=>s.leagues||[]).flatMap(l=>l.teams||[]);
   rows.forEach(row=>{const t=row.team||row,logo=t.logo||(t.logos||[])[0]?.href||(t.id?'https://a.espncdn.com/i/teamlogos/soccer/500/'+t.id+'.png':'');
    if(logo)[t.displayName,t.name,t.shortDisplayName,t.abbreviation].filter(Boolean).forEach(n=>espnTeamLogos[nz(n)]=logo);
   });
   console.log('Écussons ESPN Coupe du Roi : '+Object.keys(espnTeamLogos).length+' variantes récupérées.');
  }catch(e){console.log('Liste des écussons ESPN Coupe du Roi indisponible : '+e.message)}
  for(const [slug,leagueCode] of [['ger.dfb_pokal','BL1'],['ita.coppa_italia','SA'],['esp.copa_del_rey','PD'],['fra.coupe_de_france','FL1']]){
   try{
    const response=await get('/competitions/'+leagueCode+'/matches?status=FINISHED');
    const form={},logos={};let totalGoals=0,totalWeight=0;
    const stat=name=>form[nz(name)]||(form[nz(name)]={gf:0,ga:0,n:0});
    for(const match of response.matches||[]){
     if(!fin(match))continue;
     const hg=match.score.fullTime.home,ag=match.score.fullTime.away;
     const weight=Math.pow(.5,Math.max(0,(Date.now()-new Date(match.utcDate).getTime())/864e5)/70);
     const H=stat(match.homeTeam.name||match.homeTeam.shortName),A=stat(match.awayTeam.name||match.awayTeam.shortName);
     H.gf+=weight*hg;H.ga+=weight*ag;H.n+=weight;
     A.gf+=weight*ag;A.ga+=weight*hg;A.n+=weight;
     totalGoals+=weight*(hg+ag);totalWeight+=2*weight;
    }
    try{
     const teams=(await get('/competitions/'+leagueCode+'/teams')).teams||[];
     teams.forEach(team=>{if(team.name&&team.crest)logos[nz(team.name)]=team.crest;if(team.shortName&&team.crest)logos[nz(team.shortName)]=team.crest});
    }catch(e){console.log('Logos '+leagueCode+' indisponibles : '+e.message)}
    domesticData[slug]={form,logos,avgGoals:totalWeight?totalGoals/totalWeight:2.7};
    console.log('Forme domestique '+leagueCode+' : '+Object.keys(form).length+' clubs, '+Object.keys(logos).length+' logos.');
   }catch(e){console.log('Forme domestique '+leagueCode+' indisponible : '+e.message);domesticData[slug]={form:{},logos:{},avgGoals:2.7}}
  }
  for(const cup of cups){
   let events=[];
   // ESPN ne renvoie pas toujours les coupes avec une plage de dates : interroger
   // chaque journée séparément pour la Copa del Rey.
   const queryDates=['esp.copa_del_rey','eng.league_cup','fra.coupe_de_france'].includes(cup.slug)
    ?Array.from({length:46},(_,i)=>day(off(i)).replace(/-/g,''))
    :[fromDate+'-'+toDate];
   for(const dates of queryDates){
    try{
     const response=await fetch('https://site.api.espn.com/apis/site/v2/sports/soccer/'+cup.slug+'/scoreboard?dates='+dates,{headers:{'Accept':'application/json'}});
     if(!response.ok)throw new Error('HTTP '+response.status);
     const json=await response.json();events.push(...(Array.isArray(json.events)?json.events:[]));
    }catch(err){if(cup.slug!=='esp.copa_del_rey'||dates===queryDates[0])console.warn('ESPN coupe indisponible ('+cup.slug+', '+dates+') : '+err.message)}
   }
   events=[...new Map(events.map(e=>[String(e.id),e])).values()];
   const parsed=events.map(e=>{
    const comp=(e.competitions||[])[0],teams=comp&&comp.competitors||[];
    const home=teams.find(t=>t.homeAway==='home'),away=teams.find(t=>t.homeAway==='away');
    if(!home||!away||!home.team||!away.team||!e.date)return null;
    const status=comp.status&&comp.status.type,done=!!(status&&status.completed);
    const hs=home.score==null?null:Number(home.score),as=away.score==null?null:Number(away.score);
    const clock=comp.status&&comp.status.displayClock||'',desc=String(status&&status.description||''),state=String(status&&status.state||'');
    const mm=String(clock).match(/^(\\d+)/);
    const liveStatus=done?'FINISHED':/half.?time|halftime/i.test(desc)?'PAUSED':state==='in'?'IN_PLAY':state==='pre'?'TIMED':null;
    return {event:e,home,away,done,hs,as,date:new Date(e.date),liveStatus,liveMinute:mm?Number(mm[1]):null,
     homeName:home.team.displayName||home.team.name||'Domicile',awayName:away.team.displayName||away.team.name||'Extérieur'};
   }).filter(e=>e&&Number.isFinite(e.date.getTime()));
   parsed.forEach(e=>{if(e.home.team.logo)espnTeamLogos[nz(e.homeName)]=e.home.team.logo;if(e.away.team.logo)espnTeamLogos[nz(e.awayName)]=e.away.team.logo});
   // Secours calendrier officiel : certains flux ESPN ne renvoient pas les journées futures
   // lorsqu'on demande une plage de dates. On complète uniquement les affiches vérifiées.
   const fallback={
    'ger.dfb_pokal':[
     ['2026-12-01','18:00','VfB Stuttgart','Dynamo Dresden'],['2026-12-01','18:00','Holstein Kiel','1. FC Köln'],
     ['2026-12-01','20:45','Bayern München','Hertha BSC'],['2026-12-01','20:45','Borussia Mönchengladbach','SV Darmstadt 98'],
     ['2026-12-02','18:00','Bayer Leverkusen','RB Leipzig'],['2026-12-02','18:00','1. FC Kaiserslautern','SC Freiburg'],
     ['2026-12-02','20:45','Eintracht Frankfurt','Borussia Dortmund'],['2026-12-02','20:45','VfL Bochum','FC Augsburg']
    ],
    'ita.coppa_italia':[
     ['2026-12-01','20:00','Inter','Genoa'],['2026-12-02','20:00','Como','Cremonese'],
     ['2026-12-03','20:00','Juventus','Sassuolo'],['2026-12-15','20:00','Bologna','Palermo'],
     ['2026-12-16','20:00','Napoli','Fiorentina'],['2027-01-12','20:00','Roma','Hellas Verona'],
     ['2027-01-13','20:00','Milan','Monza'],['2027-01-26','20:00','Atalanta','Udinese']
    ],
    'esp.copa_del_rey':[
     ['2026-12-15','19:00','CE Europa','Málaga CF'],['2026-12-15','19:00','Zamora CF','Real Betis'],
     ['2026-12-15','21:00','FC Cartagena','Sevilla FC'],['2026-12-15','21:00','Antequera CF','Villarreal CF'],
     ['2026-12-15','21:00','Real Zaragoza','FC Barcelona'],
     ['2026-12-16','19:00','CD Castellón','Albacete Balompié'],['2026-12-16','19:00','Girona FC','Deportivo Alavés'],
     ['2026-12-16','19:00','Reus FC Reddis','Real Sociedad'],['2026-12-16','21:00','UE Sant Andreu','Valencia CF'],
     ['2026-12-16','21:00','CD Mirandés','RC Deportivo'],['2026-12-16','21:00','CF Rayo Majadahonda','CA Osasuna'],
     ['2026-12-16','21:00','Arosa SC','Club Atlético de Madrid'],
     ['2026-12-17','19:00','Cádiz CF','Real Sporting de Gijón'],
     ['2026-12-17','21:00','Granada CF','Athletic Club'],['2026-12-17','21:00','Real Ávila CF','Real Madrid CF']
    ]
   }[cup.slug]||[];
   for(const [date,time,homeName,awayName] of fallback){
    const kickoff=new Date(date+'T'+time+':00+01:00');
    if(!Number.isFinite(kickoff.getTime())||kickoff<off(-14)||kickoff>off(45))continue;
    const exists=parsed.some(e=>day(e.date)===date&&same(e.homeName,homeName)&&same(e.awayName,awayName));
    if(exists)continue;
    const team=(name)=>({displayName:name,name,logo:''});
    parsed.push({event:{id:'fallback-'+cup.prefix+date+'-'+homeName.replace(/[^a-z0-9]/gi,'')},
     home:{team:team(homeName),score:null},away:{team:team(awayName),score:null},
     done:false,hs:null,as:null,date:kickoff,liveStatus:'TIMED',liveMinute:null,homeName,awayName});
   }
   const completed=parsed.filter(e=>e.done&&Number.isFinite(e.hs)&&Number.isFinite(e.as));
   const domestic=domesticData[cup.slug]||{form:{},logos:{},avgGoals:2.7};
   let cupOdds=[];if(OD&&cup.slug!=='eng.league_cup'){try{cupOdds=await oddsFor(cup.slug)}catch(err){console.log('Cotes '+cup.name+' indisponibles : '+err.message)}}
   const form={...domestic.form};let goals=domestic.avgGoals*2,teamGames=2;
   const teamStat=name=>form[nz(name)]||Object.entries(form).find(([key])=>same(key,name))?.[1]||(form[nz(name)]={gf:0,ga:0,n:0});
   const knownCupLogos={'bayern munchen':'https://crests.football-data.org/5.png','hertha bsc':'https://crests.football-data.org/9.png','sv darmstadt 98':'https://crests.football-data.org/99.png',
     'real betis':'https://crests.football-data.org/90.png','sevilla fc':'https://crests.football-data.org/559.png','villarreal cf':'https://crests.football-data.org/94.png',
     'fc barcelona':'https://crests.football-data.org/81.png','real sociedad':'https://crests.football-data.org/92.png','girona fc':'https://crests.football-data.org/298.png',
     'deportivo alaves':'https://crests.football-data.org/263.png','valencia cf':'https://crests.football-data.org/95.png','ca osasuna':'https://crests.football-data.org/79.png',
     'club atletico de madrid':'https://crests.football-data.org/78.png','athletic club':'https://crests.football-data.org/77.png','real madrid cf':'https://crests.football-data.org/86.png',
     'granada cf':'https://crests.football-data.org/83.png','cadiz cf':'https://crests.football-data.org/264.png'};
   const logoFor=name=>espnTeamLogos[nz(name)]||Object.entries(espnTeamLogos).find(([k])=>same(k,name))?.[1]||domestic.logos[nz(name)]||Object.entries(domestic.logos).find(([k])=>nz(k)===nz(name)||nz(k).includes(nz(name))||nz(name).includes(nz(k)))?.[1]||knownCupLogos[nz(name)]||'';
   completed.forEach(e=>{
    const h=teamStat(e.homeName),a=teamStat(e.awayName);
    h.gf+=e.hs;h.ga+=e.as;h.n++;a.gf+=e.as;a.ga+=e.hs;a.n++;
    goals+=e.hs+e.as;teamGames+=2;
   });
   const avgGoals=teamGames?goals/teamGames:2.7;
   const smooth=(v,n)=>((v||0)+avgGoals*3)/(n+3);
   const cupOld=Object.fromEntries(prev.filter(m=>String(m.id).startsWith(cup.prefix)).map(m=>[String(m.id),m]));
   let added=0;
   for(const e of parsed){
    const d=day(e.date);
    if(d<day(off(-14))||d>day(off(45)))continue;
    const id=cup.prefix+e.event.id,prior=cupOld[id],started=e.date.getTime()<=Date.now()||e.done;
    if(started&&!prior)continue;
    const H=teamStat(e.homeName),A=teamStat(e.awayName);
    const hgf=smooth(H.gf,H.n),hga=smooth(H.ga,H.n),agf=smooth(A.gf,A.n),aga=smooth(A.ga,A.n);
    // Si les flux de statistiques ne couvrent pas un club (cas fréquent en coupe),
    // utiliser une force d'équipe distincte plutôt que le même 1.42 / 1.12 pour tous.
    const strength={
     'vfb stuttgart':1.48,'dynamo dresden':.78,'holstein kiel':1.02,'1. fc koln':1.16,'1. fckoln':1.16,
     'bayern munchen':2.18,'hertha bsc':.91,'borussia monchengladbach':1.30,'sv darmstadt 98':.91,
     'bayer leverkusen':1.72,'rb leipzig':1.63,'1. fc kaiserslautern':.86,'sc freiburg':1.25,
     'eintracht frankfurt':1.38,'borussia dortmund':1.62,'vfl bochum':.88,'fc augsburg':1.08,
     'inter':2.15,'genoa':.88,'como':1.15,'cremonese':.86,'juventus':1.82,'sassuolo':1.02,
     'bologna':1.38,'palermo':.91,'napoli':1.76,'fiorentina':1.32,'roma':1.62,'hellas verona':.90,
     'milan':1.70,'monza':.92,'atalanta':1.66,'udinese':1.12,
     'ce europa':.72,'malaga cf':.92,'zamora cf':.68,'real betis':1.42,'fc cartagena':.84,'sevilla fc':1.34,
     'antequera cf':.70,'villarreal cf':1.42,'real zaragoza':1.00,'fc barcelona':1.90,'barcelona':1.90,
     'cd castellon':.90,'castellon':.90,'albacete balompie':.92,'girona fc':1.36,'girona':1.36,'deportivo alaves':1.04,
     'reus fc reddis':.68,'reus fcr':.68,'real sociedad':1.40,'ue sant andreu':.65,'valencia cf':1.22,
     'cd mirandes':.88,'rc deportivo':1.03,'deportivo':1.03,'cf rayo majadahonda':.64,'rayo majadahonda':.64,
     'ca osasuna':1.18,'arosa sc':.62,'arosa':.62,'club atletico de madrid':1.68,'atletico madrid':1.68,
     'cadiz cf':.90,'cadiz':.90,'real sporting de gijon':1.00,'sporting gijon':1.00,'granada cf':.95,
     'athletic club':1.42,'real avila cf':.65,'real madrid cf':2.00,'real madrid':2.00,'fc andorra':.85,'cd tenerife':.95,
     'paris saint germain':2.05,'psg':2.05,'olympique de marseille':1.68,'marseille':1.68,'as monaco':1.62,'monaco':1.62,
     'lille osc':1.55,'losc lille':1.55,'lille':1.55,'olympique lyonnais':1.55,'lyon':1.55,'rc lens':1.58,'lens':1.58,
     'stade rennais':1.48,'rennes':1.48,'stade brestois 29':1.42,'brest':1.42,'ogc nice':1.40,'nice':1.40,
     'rc strasbourg alsace':1.38,'strasbourg':1.38,'toulouse fc':1.28,'toulouse':1.28,'fc lorient':1.20,'lorient':1.20,
     'fc nantes':1.18,'nantes':1.18,'angers sco':1.12,'angers':1.12,'le havre ac':1.08,'le havre':1.08,
     'aj auxerre':1.12,'auxerre':1.12,'estac troyes':1.14,'troyes':1.14,'stade de reims':1.22,'reims':1.22,
     'as saint etienne':1.20,'saint etienne':1.20,'montpellier hsc':1.18,'montpellier':1.18,'fc annecy':.98,
     'stade lavallois':.94,'red star fc':1.02,'red star':1.02,'as nancy lorraine':.98,'nancy':.98,
     'fc rouen 1899':.98,'fc rouen':.98,'us orleans':.94,'orleans':.94,'us quevilly rouen':.88,
     'us concarneau':.90,'fc sochaux':1.00,'sochaux':1.00,'le mans fc':1.02,'le mans':1.02,
     'fc versailles':.96,'versaille':.96,'valenciennes fc':1.02,'valenciennes':1.02,'as cannes':.92,
     'nimes olympique':.98,'nimes':.98,'paris fc':1.28,'clermont foot 63':1.04,'clermont':1.04,
     'fc annecy':.98,'fc fleury 91':.92,'us bourg en bresse':.94,'bourg en bresse':.94,
     'aviron bayonnais':.88,'saint pierre de milizac':.72,'la saint pierre de milizac':.72,
     'lannion fc':.78,'voltigeurs de chateaubriant':.78,'chateaubriant':.78,'fc saint paul en jarez':.62,
     'us reipertswiller':.66,'us oberlauterbach':.64,'stade bordelais':.76,'ca pontarlier':.72,
     'cosne ucs':.68,'fc bressuire':.70,'les genets danglet':.74,'sable fc':.76,'fc limonest':.82,
     'fc chambly oise':.82,'sas epinal':.82,'us castanet':.68,'fc riviera':.68,'racing besancon':.82,
     'racing club de france':.92,'fc saint pryve saint hilaire':.80,'us pays de saint omer':.70,
     'us marseille endoume catalans':.72,'es thaon':.72,'co les ulis':.70,'saint ouen laumone':.68,
     'ce europa':.72,'malaga cf':.92,'zamora cf':.68,'real betis':1.42,'fc cartagena':.84,'sevilla fc':1.34,
     'antequera cf':.70,'villarreal cf':1.42,'real zaragoza':1.00,'fc barcelona':1.90,'barcelona':1.90,
     'cd castellon':.90,'castellon':.90,'albacete balompie':.92,'girona fc':1.36,'girona':1.36,'deportivo alaves':1.04,
     'reus fc reddis':.68,'reus fcr':.68,'real sociedad':1.40,'ue sant andreu':.65,'valencia cf':1.22,
     'cd mirandes':.88,'rc deportivo':1.03,'deportivo':1.03,'cf rayo majadahonda':.64,'rayo majadahonda':.64,
     'ca osasuna':1.18,'arosa sc':.62,'arosa':.62,'club atletico de madrid':1.68,'atletico madrid':1.68,
     'cadiz cf':.90,'cadiz':.90,'real sporting de gijon':1.00,'sporting gijon':1.00,'granada cf':.95,
     'athletic club':1.42,'real avila cf':.65,'real madrid cf':2.00,'real madrid':2.00,'fc andorra':.85,'cd tenerife':.95
    };
    const rating=(name,S)=>{
     const key=nz(name),base=strength[key]??Object.entries(strength).find(([k])=>nz(k)===key||nz(k).includes(key)||key.includes(nz(k)))?.[1]??1;
     const played=Number(S.n)||0;
     if(played<2)return base;
     const gf=Number(S.gf)/played,ga=Number(S.ga)/played;
     const formFactor=Math.max(.78,Math.min(1.22,1+(gf-1.35)*.10-(ga-1.25)*.08));
     return base*.65+base*formFactor*.35;
    };
    const ratio=rating(e.homeName,H)/Math.max(.5,rating(e.awayName,A));
    const lh=Math.max(.30,Math.min(3.8,1.48*Math.sqrt(ratio)));
    const la=Math.max(.25,Math.min(3.8,1.12/Math.sqrt(ratio)));
    const px=model(lh,la),score=e.done&&Number.isFinite(e.hs)&&Number.isFinite(e.as)?[e.hs,e.as]:null;
    let m={id,lg:cup.name,home:e.homeName,away:e.awayName,d,
     h:new Intl.DateTimeFormat('fr-FR',{...tz,hour:'2-digit',minute:'2-digit'}).format(e.date),
     hc:e.home.team.logo||logoFor(e.homeName),ac:e.away.team.logo||logoFor(e.awayName),
     p1:r3(px.p1),pN:r3(px.pN),p2:r3(px.p2),btts:r3(px.btts),o25:r3(px.o25),o15:r3(px.o15),scs:px.scs,
     x:[r3(lh),r3(la)],fm:[H.n,A.n],ng:[H.n,A.n],r:score,lock:started?1:0,
     ia:'Modèle statistique de coupe : résultats déjà joués, buts marqués/encaissés et avantage du terrain. Échantillon parfois limité ; cotes bookmaker non disponibles.',
     pt:new Date().toISOString(),b0:[r3(px.p1),r3(px.pN),r3(px.p2)]};
    if(started&&prior){
     m={...m,...prior,d,h:m.h,r:score||prior.r||null,lock:1};
     if(e.liveStatus){
      m.liveStatus=e.liveStatus;m.liveScore=Number.isFinite(e.hs)&&Number.isFinite(e.as)?[e.hs,e.as]:(prior.liveScore||null);
      m.liveMinute=e.liveStatus==='IN_PLAY'?e.liveMinute:null;m.liveAdded=null;m.liveUpdatedAt=new Date().toISOString();m.liveSource='ESPN';
     }
    }else m=applyExperts(m);
    const marketEvent=findOddsMatch(cupOdds,e.homeName,e.awayName);
    if(marketEvent){
     if(marketEvent.hc&&!m.hc)m.hc=marketEvent.hc;
     if(marketEvent.ac&&!m.ac)m.ac=marketEvent.ac;
     if(Array.isArray(marketEvent.p))m=blendMarketOdds(m,marketEvent,.70);
    }
    out.push(m);seen.add(id);added++;
   }
   console.log(cup.name+' ESPN : '+parsed.length+' événements, '+completed.length+' terminés, '+added+' rencontres ajoutées.');
  }
 }catch(e){console.log('Coupes nationales ESPN indisponibles : '+e.message)}
 // Matchs manuels : intégrer les rencontres déclarées dans expert.js, absentes des flux API.
 for(const extra of MANUAL_EXTRA){
  if(!extra||!extra.id||!extra.d||extra.d<from||extra.d>last)continue;
  const id=String(extra.id);
  if(seen.has(id)||out.some(m=>m.d===extra.d&&same(m.home,extra.home)&&same(m.away,extra.away)))continue;
  const oldManual=old[id],kickoff=new Date(extra.d+'T'+(extra.h||'12:00')+':00+01:00').getTime();
  const started=Number.isFinite(kickoff)&&kickoff<=Date.now();
  let manual={...extra,id,lg:extra.lg||'Matchs internationaux',lock:started?1:0,pt:new Date().toISOString()};
  if(started&&oldManual)manual={...manual,...oldManual,id,lock:1,r:oldManual.r||manual.r||null};
  else manual=applyExperts(manual);
  out.push(manual);seen.add(id);
 }
 // enregistrement définitif : un prono terminé entre dans l'historique une seule fois et n'est JAMAIS modifié ensuite
 const ids=new Set(hist.map(e=>e.i));
 out.forEach(m=>{if(m.r&&m.p1!=null&&(m.lock||m.pt)&&!ids.has(m.id)){hist.push(buildHistoryEntry(m, null));ids.add(m.id)}});
 const H2=hist.slice(-3000),keep=day(off(-14));
 const combined=[...out,...prev.filter(m=>!seen.has(m.id)&&m.d&&m.d>=keep)];
 const identity=m=>[m.d||'',[nz(m.home),nz(m.away)].sort().join('|')].join('|');
 const unique=new Map();
 combined.forEach(original=>{
  if(!original||!original.home||!original.away)return;
  const {bt,btp,btSource,btAt,...m}=original,key=identity(m),prior=unique.get(key);
  if(!prior||(!prior.r&&m.r)||(!prior.p1&&m.p1))unique.set(key,m);
 });
 const allRaw=[...unique.values()].sort((a,b)=>(a.d+a.h).localeCompare(b.d+b.h));
 const audit=auditMatches(allRaw);
 const all=audit.matches;
 console.log('Contrôle global des probabilités : '+audit.summary.checked+' matchs vérifiés, '+audit.summary.market+' recoupés avec le marché, '+audit.summary.warnings+' alertes 1N2, '+audit.summary.invalid+' invalides | BTTS recalculés : '+audit.summary.bttsChecked+', écarts signalés : '+audit.summary.bttsWarnings+', sans xG : '+audit.summary.bttsMissingXg+'.');
 const verifiedH2=H2.filter(isTemporallyVerified),learn={};[...new Set(verifiedH2.map(e=>e.lg))].forEach(lg=>{learn[lg]=calib(verifiedH2,lg)});learn._g=TT;
 fs.writeFileSync('data.json',JSON.stringify({updatedAt:new Date().toISOString(),matches:all,hist:H2}));
 const fr=new Intl.DateTimeFormat('fr-FR',{...tz,weekday:'long',day:'numeric',month:'long',year:'numeric'}).format(new Date());
 fs.writeFileSync('data.js',`const DATE=${JSON.stringify(fr)};\nconst TODAY=${JSON.stringify(today)};\nconst UPDATED=${JSON.stringify(new Date().toISOString())};\nconst STAT=${JSON.stringify(aggregate(H2))};\nconst LEARN=${JSON.stringify(learn)};\nconst M=${JSON.stringify(all)};\n`);
 const nb={};all.forEach(m=>nb[m.d]=(nb[m.d]||0)+1);console.log(all.length+' matchs',JSON.stringify(nb),'| calibration T='+TT.T+' nuls×'+TT.dr+' (n='+TT.n+')'+' | poids marché='+MARKET_WEIGHT,'| historique',H2.length,OD?'| cotes marché activées':'| sans cotes marché');
})().catch(e=>{console.error(e&&e.stack?e.stack:e);process.exit(1)});

// Déclenchement de la synchronisation des résultats terminés du 24/11/2026.

// Relance technique du calendrier et des scores du 01/12/2026.

// Déclenchement manuel de la synchronisation des résultats du 03/12/2026.

// Relance de la génération des pronostics après correction de la configuration experts du 06/12/2026.
