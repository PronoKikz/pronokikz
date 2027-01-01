'use strict';

// Contrôle global 1N2 + BTTS : appliqué à tous les matchs non verrouillés.
// Une cote n'est utilisée que si le marché est explicitement associé et horodaté avant le coup d'envoi.
const { model: poissonModel } = require('./predictor');
const r3 = n => Math.round(n * 1000) / 1000;
const valid = p => Array.isArray(p) && p.length === 3 && p.every(n => Number.isFinite(n) && n >= 0 && n <= 1) && p.reduce((a,b)=>a+b,0) > 0;
const normalize = p => { const s=p.reduce((a,b)=>a+b,0); return p.map(v=>r3(v/s)); };
const rank = p => [['1',p[0]],['N',p[1]],['2',p[2]]].sort((a,b)=>b[1]-a[1]);
function finalPick(p) {
  const sorted=rank(p), doubles=[['1N',p[0]+p[1]],['N2',p[1]+p[2]],['12',p[0]+p[2]]].sort((a,b)=>b[1]-a[1]);
  return (sorted[0][0]==='1'||sorted[0][0]==='2') && sorted[0][1]>=.56 && sorted[0][1]-sorted[1][1]>=.12
    ? sorted[0][0] : sorted[0][0]==='N' && sorted[0][1]>=.55 ? 'N' : doubles[0][0];
}
function kickoffMs(m) {
  const iso=Date.parse(m.kickoffAt||'');
  if(Number.isFinite(iso))return iso;
  if(m.d&&m.h) { const t=Date.parse(m.d+'T'+m.h+':00+01:00'); if(Number.isFinite(t))return t; }
  return NaN;
}
function auditMatch(match, now=Date.now(), marketWeight=.70) {
  const weight=Number.isFinite(marketWeight)?Math.max(.35,Math.min(.85,marketWeight)):.70;
  if(!match || match.lock || match.r) return match;
  const baseline=valid(match.expertP)?match.expertP:
    match.raw&&valid([match.raw.p1,match.raw.pN,match.raw.p2])?[match.raw.p1,match.raw.pN,match.raw.p2]:
    valid(match.b0)?match.b0:[match.p1,match.pN,match.p2];
  if(!valid(baseline)) return {...match,probabilityStatus:'invalid',probabilityWarning:'Probabilités 1N2 absentes ou invalides'};
  const model=normalize(baseline);
  const stamp=Date.parse(match.mkOddsAt||'');
  const kickoff=kickoffMs(match);
  const marketFresh=Number.isFinite(stamp)&&stamp<=now+5*60*1000&&now-stamp<=24*60*60*1000&&
    Number.isFinite(kickoff)&&stamp<kickoff&&
    ['matched','probabilities-only'].includes(match.marketStatus)&&valid(match.mkp);
  let p=model, status=match.expertMarketReviewed?'manual-market-reviewed':'model-checked', warning=null, market=null;
  if(marketFresh) {
    market=normalize(match.mkp);
    const mr=rank(model)[0][0], kr=rank(market)[0][0];
    const gap=Math.abs(Math.max(...model)-Math.max(...market));
    if(mr!==kr && gap>=.12) warning='Désaccord important entre modèle statistique et marché : favori à vérifier';
    p=normalize(model.map((v,i)=>(1-weight)*v+weight*market[i]));
    status='market-checked';
  } else if(!match.expertMarketReviewed&&(match.marketStatus==='unmatched'||match.marketStatus==='quotes-incomplete'||match.marketStatus==='unverified-time')) {
    warning='Cotes non validées : estimation issue du modèle seul';
  }

  // Recalcul systématique du BTTS à partir des xG stockés, au lieu de conserver
  // une ancienne probabilité éventuellement issue d'une version antérieure du modèle.
  let bttsFields={bttsAuditStatus:'missing-xg'};
  const x=match.x;
  if(match.expertBtts===true&&Number.isFinite(match.btts)&&match.btts>=0&&match.btts<=1) {
    bttsFields={btts:r3(match.btts),bttsModel:r3(match.btts),bttsAuditStatus:'expert-market-reviewed',
      bttsAuditAt:new Date(now).toISOString(),bttsPrevious:null,bttsWarning:null};
  } else if(Array.isArray(x)&&x.length===2&&x.every(v=>Number.isFinite(v)&&v>0&&v<=8)) {
    const recalculated=poissonModel(x[0],x[1]).btts;
    const previous=Number(match.btts);
    bttsFields={
      btts:r3(recalculated),
      bttsModel:r3(recalculated),
      bttsAuditStatus:'model-recalculated',
      bttsAuditAt:new Date(now).toISOString(),
      bttsPrevious: Number.isFinite(previous)?r3(previous):null,
      bttsWarning: Number.isFinite(previous)&&Math.abs(previous-recalculated)>=.08
        ?'Ancienne probabilité BTTS écartée : recalcul effectué depuis les buts attendus.' : null
    };
  }
  const sorted=rank(p);
  return {...match,...bttsFields,p1:p[0],pN:p[1],p2:p[2],b0:p,fin:finalPick(p),
    marketP:market||match.marketP,probabilityStatus:status,probabilityWarning:warning,
    probabilityAuditAt:new Date(now).toISOString(),
    probabilityFavorite:sorted[0][0]};
}
function auditMatches(matches, now=Date.now(), marketWeight=.70) {
  let checked=0, market=0, warnings=0, invalid=0, bttsChecked=0, bttsWarnings=0, bttsMissingXg=0;
  const result=(Array.isArray(matches)?matches:[]).map(m=>{
    const next=auditMatch(m,now,marketWeight);
    if(next!==m && !m.lock && !m.r) {
      checked++;
      if(next.probabilityStatus==='market-checked')market++;
      if(next.probabilityWarning)warnings++;
      if(next.probabilityStatus==='invalid')invalid++;
      if(next.bttsAuditStatus==='model-recalculated'){bttsChecked++;if(next.bttsWarning)bttsWarnings++;}
      if(next.bttsAuditStatus==='missing-xg')bttsMissingXg++;
    }
    return next;
  });
  return {matches:result,summary:{checked,market,warnings,invalid,bttsChecked,bttsWarnings,bttsMissingXg}};
}
module.exports={auditMatch,auditMatches,finalPick,normalize};
