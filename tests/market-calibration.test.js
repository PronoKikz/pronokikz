'use strict';
const assert=require('node:assert/strict');
const {learnMarketWeight}=require('../market-calibration');
assert.equal(learnMarketWeight([]),.65,'prior prudent sans historique');
assert.equal(learnMarketWeight([{modelP:[.5,.25,.25],marketP:[.5,.25,.25],r:[1,0]}]),.65,'ne pas surapprendre sur un petit échantillon');
const history=[];
for(let i=0;i<120;i++){
 const market=[.72,.16,.12],model=[.35,.35,.30];
 // Résultats simulés cohérents avec le marché : favori gagnant dans 72% des observations.
 const outcome=i%25<18?0:i%25<22?1:2;
 history.push({modelP:model,marketP:market,r:outcome===0?[2,0]:outcome===1?[1,1]:[0,2]});
}
const weight=learnMarketWeight(history);
assert.ok(weight>.65&&weight<=.80,'le poids doit s’orienter vers la source la mieux calibrée, sans dépasser 80%');
const malformed=learnMarketWeight([...history,{modelP:[NaN,0,1],marketP:[1,0,0],r:[1,0]}]);
assert.equal(malformed,weight,'les données invalides doivent être ignorées');
console.log('OK — calibration du consensus bookmaker');
