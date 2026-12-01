'use strict';

// Apprend le poids du consensus bookmaker à partir des seuls pronostics
// dont la prédiction et la disponibilité du résultat sont horodatées avant/après le match.
function learnMarketWeight(history, options = {}) {
  const prior = Number.isFinite(options.prior) ? options.prior : 0.65;
  const minMatches = Number.isInteger(options.minMatches) ? options.minMatches : 30;
  const rows = (history || []).filter(e => {
    if (!e || !Array.isArray(e.modelP) || !Array.isArray(e.marketP) ||
        e.modelP.length !== 3 || e.marketP.length !== 3 ||
        !e.modelP.every(Number.isFinite) || !e.marketP.every(Number.isFinite) ||
        !Array.isArray(e.r) || e.r.length !== 2 ||
        !e.r.every(Number.isFinite)) return false;
    const a=e.modelP.reduce((s,v)=>s+v,0),b=e.marketP.reduce((s,v)=>s+v,0);
    return a>0 && b>0 && e.modelP.every(v=>v>=0) && e.marketP.every(v=>v>=0);
  });
  if (rows.length < minMatches) return prior;
  let best=prior,bestLoss=Infinity;
  for(let weight=.35;weight<=.850001;weight+=.025){
    let loss=0;
    for(const e of rows){
      const a=e.modelP.reduce((s,v)=>s+v,0),b=e.marketP.reduce((s,v)=>s+v,0);
      const p=e.modelP.map((v,i)=>(1-weight)*v/a+weight*e.marketP[i]/b);
      const outcome=e.r[0]>e.r[1]?0:e.r[0]===e.r[1]?1:2;
      loss-=Math.log(Math.max(1e-12,p[outcome]));
    }
    if(loss<bestLoss){bestLoss=loss;best=weight;}
  }
  const reliability=rows.length/(rows.length+80);
  const shrunk=prior*(1-reliability)+best*reliability;
  return Math.max(.45,Math.min(.80,Math.round(shrunk*1000)/1000));
}
module.exports={learnMarketWeight};
