// Actualisation légère des cotes uniquement, sans recalculer tous les pronostics.
// Le connecteur APIFootball limite get_odds à cinq jours ; voir apifootball-odds.js.
const fs = require('fs');
const { auditMatches } = require('./probability-guard');
const { learnMarketWeight } = require('./market-calibration');

(async () => {
const OD = process.env.APIFOOTBALL_API_KEY;
const SECONDARY_KEY = process.env.FOOTBALLODDS_API_KEY;
if (!OD && !SECONDARY_KEY) {
  throw new Error('Aucune clé de fournisseur de cotes configurée (APIFOOTBALL_API_KEY / FOOTBALLODDS_API_KEY). Aucune probabilité ne sera marquée comme vérifiée.');
}
const file = 'data.json';
if (!fs.existsSync(file)) throw new Error('data.json introuvable');
const payload = JSON.parse(fs.readFileSync(file, 'utf8'));
const matches = payload.matches || [];
const marketWeight = learnMarketWeight(payload.hist || [], { prior: 0.70, minMatches: 30 });
payload.marketWeight = marketWeight;
console.log('Calibration historique : '+Math.round(marketWeight*100)+' % marché / '+Math.round((1-marketWeight)*100)+' % moteur.');
const now = Date.now();
const wall = new Intl.DateTimeFormat('sv-SE', {timeZone:'Europe/Paris',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit'}).format(new Date()).replace(' ','T')+'Z';
const wallNow = Date.parse(wall);
const TEAM_ALIASES = {
  manunited:'manchesterunited', manutd:'manchesterunited', manchesterutd:'manchesterunited',
  mancity:'manchestercity', manc:'manchestercity',
  brightonhove:'brightonhovealbion', brightonandhovealbion:'brightonhovealbion'
};
const norm = s => {
  const value=String(s||'').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/[^a-z0-9]/g,'');
  return TEAM_ALIASES[value]||value;
};
const same = (a,b) => { const x=norm(a),y=norm(b); return !!x&&!!y&&(x.includes(y)||y.includes(x)); };
function findOddsMatch(events,home,away) {
  const freshest=list=>list.sort((a,b)=>(parseOddsTimestamp(b.oddsAt)||0)-(parseOddsTimestamp(a.oddsAt)||0))[0]||null;
  const direct=freshest(events.filter(e=>same(e.h,home)&&same(e.a,away)));
  if(direct)return direct;
  const reverse=freshest(events.filter(e=>same(e.h,away)&&same(e.a,home)));
  if(!reverse)return null;
  return {...reverse,h:home,a:away,p:Array.isArray(reverse.p)?[reverse.p[2],reverse.p[1],reverse.p[0]]:reverse.p,
    quotes:reverse.quotes?{h2h:reverse.quotes.h2h?{home:reverse.quotes.h2h.away,draw:reverse.quotes.h2h.draw,away:reverse.quotes.h2h.home}:reverse.quotes.h2h,totals:reverse.quotes.totals}:reverse.quotes};
}

// Second source: FootballOddsAPI. Never use its demo feed as market evidence.
function parseOddsTimestamp(value) {
  if (typeof value === 'number' || (typeof value === 'string' && /^\d+(\.\d+)?$/.test(value.trim()))) {
    let n=Number(value);
    if (!Number.isFinite(n) || n<=0) return null;
    if (n>1e12) n/=1000; // millisecondes Unix
    return n*1000;
  }
  const parsed=Date.parse(value);
  return Number.isFinite(parsed)?parsed:null;
}
function restoreModelOnly(match) {
  const base=Array.isArray(match.expertP)&&match.expertP.length===3&&match.expertP.every(Number.isFinite)
    ?match.expertP
    :match.raw&&[match.raw.p1,match.raw.pN,match.raw.p2].every(Number.isFinite)
      ?[match.raw.p1,match.raw.pN,match.raw.p2]:null;
  if(!base)return;
  const total=base.reduce((a,b)=>a+b,0);
  if(!(total>0)||base.some(v=>v<0))return;
  const p=base.map(v=>Math.round(v/total*1000)/1000);
  [match.p1,match.pN,match.p2]=p;
  match.b0=p;
  const rank=[['1',p[0]],['N',p[1]],['2',p[2]]].sort((a,b)=>b[1]-a[1]);
  const doubles=[['1N',p[0]+p[1]],['N2',p[1]+p[2]],['12',p[0]+p[2]]].sort((a,b)=>b[1]-a[1]);
  match.fin=(rank[0][0]!=='N'&&rank[0][1]>=.56&&rank[0][1]-rank[1][1]>=.12)?rank[0][0]:(rank[0][0]==='N'&&rank[0][1]>=.55?'N':doubles[0][0]);
  match.expertMarketBlend=false;
  delete match.marketP;
}
async function fetchFootballOddsApi() {
  const key=process.env.FOOTBALLODDS_API_KEY;
  if(!key){console.log('FootballOddsAPI ignorée : clé API absente, aucune donnée de démonstration utilisée.');return [];}
  const res=await fetch('https://footballoddsapi.com/v1/odds',{headers:{'X-Api-Key':key,Accept:'application/json'}});
  if(!res.ok) throw new Error('FootballOddsAPI HTTP '+res.status);
  const data=await res.json();
  if(!Array.isArray(data.fixtures)) throw new Error('FootballOddsAPI: réponse fixtures invalide');
  const now=Date.now();
  return data.fixtures.filter(f=>f.status==='prematch').map(f=>{
    const kickoff=parseOddsTimestamp(f.kickoff);
    if(!kickoff || kickoff<=now) return null;
    const rows=Object.values(f.odds||{}).map(v=>({v,updated:parseOddsTimestamp(v.updated)}))
      .filter(x=>x.updated && x.updated<=now+5*60*1000 && now-x.updated<=24*60*60*1000 && x.updated<kickoff &&
        Array.isArray(x.v['1x2'])&&x.v['1x2'].length===3&&x.v['1x2'].every(o=>Number.isFinite(o)&&o>1));
    if(!rows.length)return null;
    const probs=[0,0,0];
    for(const row of rows){const inv=row.v['1x2'].map(o=>1/o),sum=inv.reduce((a,b)=>a+b,0);inv.forEach((v,i)=>probs[i]+=v/sum);}
    const p=probs.map(v=>v/rows.length);
    return {h:f.home,a:f.away,p,oddsAt:new Date(Math.max(...rows.map(x=>x.updated))).toISOString(),source:'FootballOddsAPI',feeds:rows.length,kickoffAt:new Date(kickoff).toISOString()};
  }).filter(Boolean);
}

const due = matches.filter(m => {
  if (m.lock || m.r || m.expertFixed || !m.d || !m.h) return false;
  const kickoff = Date.parse(m.d+'T'+m.h+':00Z');
  const mins = (kickoff-wallNow)/60000;
  if (mins < 0 || mins > 5*24*60) return false;
  const interval = mins <= 15 ? 5*60000 : mins <= 120 ? 15*60000 : 30*60000;
  const last = Date.parse(m.marketCheckedAt || m.mkOddsAt || '');
  if (process.env.FORCE_ODDS_REFRESH === '1') return true;
  return !Number.isFinite(last) || now-last >= interval-30000;
});
console.log('Fenêtre de recherche serveur : '+due.length+' match(s) non verrouillé(s) dans les 5 prochains jours.');
if (!due.length) { console.log('Aucun match dans la fenêtre de 5 jours nécessitant une actualisation des cotes.'); process.exit(0); }
let apifootballOddsPromise=null;
async function fetchOdds() {
  if(!apifootballOddsPromise)apifootballOddsPromise=require('./apifootball-odds').fetchOdds(OD);
  return apifootballOddsPromise;
}
const [primaryEvents,secondaryEvents] = await Promise.allSettled([OD?fetchOdds():Promise.resolve([]),fetchFootballOddsApi()]);
const primary=primaryEvents.status==='fulfilled'?primaryEvents.value:[];
const secondary=secondaryEvents.status==='fulfilled'?secondaryEvents.value:[];
console.log('Sources cotes : APIFootball '+primary.length+' fixtures ; FootballOddsAPI '+secondary.length+' fixtures'+(secondaryEvents.status==='rejected'?' (erreur: '+secondaryEvents.reason.message+')':(!process.env.FOOTBALLODDS_API_KEY?' (source ignorée : clé absente)':''))+'.');
payload.oddsProviderStatus={
 checkedAt:new Date().toISOString(),
 apifootball:{enabled:!!OD,fixtures:primary.length,withOdds:primary.filter(e=>Array.isArray(e.p)).length},
 footballOddsApi:{enabled:!!SECONDARY_KEY,fixtures:secondary.length,missingKey:!SECONDARY_KEY}
};
const events=[...primary,...secondary];
// Ne pas transformer une absence totale de flux en contrôle réussi avec des matchs unmatched.
// On échoue avant toute écriture : les timestamps de contrôle ne doivent pas masquer la panne.
if (due.length && events.length === 0) {
  throw new Error('Aucun flux de cotes disponible : APIFootball et FootballOddsAPI ont renvoyé 0 fixture pour '+due.length+' match(s) à vérifier. Aucune donnée ni horodatage de marché modifié.');
}
let checked=0,matched=0,incomplete=0,unmatched=0;
for (const m of due) {
  const ev=findOddsMatch(events,m.home,m.away);
  m.marketCheckedAt=new Date().toISOString();
  checked++;
  if(!ev) {
    m.marketStatus='unmatched';
    delete m.mkOddsAt; delete m.mkOdds; delete m.mk; delete m.mkp; delete m.marketP; delete m.marketSource; delete m.marketFeeds;
    restoreModelOnly(m);
    unmatched++;
    console.log('Aucune correspondance de cotes : '+m.home+' - '+m.away+' ('+m.lg+')');
    continue;
  }
  // Une cote ne peut influencer le modèle que si son horodatage est vérifiable
  // et strictement antérieur au coup d'envoi réel du match.
  const kickoffAt=Date.parse(m.kickoffAt||(m.d&&m.h?(m.d+'T'+m.h+':00+01:00') : ''));
  const oddsAt=parseOddsTimestamp(ev.oddsAt);
  if(!Number.isFinite(kickoffAt)||!oddsAt||oddsAt>=kickoffAt||oddsAt>Date.now()+5*60*1000) {
    m.marketStatus='unverified-time';
    delete m.mkOddsAt; delete m.mkOdds; delete m.mk; delete m.mkp; delete m.marketP; delete m.marketSource; delete m.marketFeeds;
    restoreModelOnly(m);
    console.log('Cotes ignorées (horodatage non vérifiable ou postérieur au coup d’envoi) : '+m.home+' - '+m.away);
    unmatched++;
    continue;
  }
  m.mkOdds=ev.quotes||null;
  m.marketSource=ev.source||'APIFootball';
  m.marketFeeds=ev.feeds||null;
  if(Array.isArray(ev.p)&&ev.p.length===3&&ev.p.every(Number.isFinite)&&ev.p.every(v=>v>0)) {
    const base=m.expertP&&Array.isArray(m.expertP)&&m.expertP.length===3?{p1:m.expertP[0],pN:m.expertP[1],p2:m.expertP[2],o25:m.o25}:m.raw||{p1:m.p1,pN:m.pN,p2:m.p2,o25:m.o25};
    const model=[base.p1,base.pN,base.p2],total=model.reduce((a,x)=>a+(Number.isFinite(x)?x:0),0),marketTotal=ev.p.reduce((a,x)=>a+x,0);
    if(total>0&&marketTotal>0&&model.every(Number.isFinite)) {
      const market=ev.p.map(x=>x/marketTotal),probs=model.map((x,i)=>(1-marketWeight)*x/total+marketWeight*market[i]);
      const sum=probs.reduce((a,x)=>a+x,0),final=probs.map(x=>Math.round(x/sum*1000)/1000);
      m.mk=1;m.mkOddsAt=new Date(oddsAt).toISOString();m.mkp=market.map(x=>Math.round(x*1000)/1000);m.auditMarketWeight=marketWeight;
      m.b0=final;[m.p1,m.pN,m.p2]=final;m.marketStatus=ev.quotes?'matched':'probabilities-only';m.marketP=m.mkp;
      const ranked=[['1',m.p1],['N',m.pN],['2',m.p2]].sort((a,b)=>b[1]-a[1]),dc=[['1N',m.p1+m.pN],['N2',m.pN+m.p2],['12',m.p1+m.p2]].sort((a,b)=>b[1]-a[1])[0];
      m.fin=((ranked[0][0]==='1'||ranked[0][0]==='2')&&ranked[0][1]>=.56&&ranked[0][1]-ranked[1][1]>=.12)?ranked[0][0]:(ranked[0][0]==='N'&&ranked[0][1]>=.55?'N':dc[0]);
      if(ev.o!=null&&base.o25!=null)m.o25=Math.round(((1-marketWeight)*base.o25+marketWeight*ev.o)*1000)/1000;
      matched++;
    } else {
      m.marketStatus='quotes-incomplete';
      delete m.mkOddsAt; delete m.mkOdds; delete m.mk; delete m.mkp; delete m.marketP; delete m.marketSource; delete m.marketFeeds;
      restoreModelOnly(m);
      incomplete++;
    }
  } else {
    m.marketStatus='quotes-incomplete';
    delete m.mkOddsAt; delete m.mkOdds; delete m.mk; delete m.mkp; delete m.marketP; delete m.marketSource; delete m.marketFeeds;
    restoreModelOnly(m);
    incomplete++;
  }
}
if(checked) {
  const audit=auditMatches(payload.matches||[],Date.now(),marketWeight);
  payload.matches=audit.matches;
  console.log('Audit global après actualisation des cotes : '+audit.summary.checked+' matchs, '+audit.summary.market+' marchés validés, '+audit.summary.warnings+' alertes.');
  payload.updatedOddsAt=new Date().toISOString();
  fs.writeFileSync(file,JSON.stringify(payload));
  const dataJs='data.js';
  if(fs.existsSync(dataJs)) {
    let source=fs.readFileSync(dataJs,'utf8');
    const updated=source.replace(/const UPDATED=.*?;\n/,`const UPDATED=${JSON.stringify(payload.updatedOddsAt )};\n`)
      .replace(/const M=.*?;\n/,`const M=${JSON.stringify(matches)};\n`);
    if(updated===source) throw new Error('Impossible de synchroniser data.js : format généré inattendu');
    fs.writeFileSync(dataJs,updated);
  }
}
console.log('Contrôle cotes : '+checked+' match(s), '+matched+' avec consensus 1N2, '+incomplete+' avec cotes incomplètes, '+unmatched+' sans correspondance. Sources : APIFootball + FootballOddsAPI.');
})().catch(error => { console.error(error); process.exit(1); });
