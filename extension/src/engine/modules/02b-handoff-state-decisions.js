'use strict';
// HANDOFF decisions below are pure. Alias synchronization mutates only its
// caller-owned in-memory map; no Chrome, storage, or Send effects occur here.
// Callers retain authorization, session, STOP, and Send fences.
function cs3HandoffControlDecision(old,action,options={},now=Date.now){
 const phase=old.phase;
 let next={...old};
 if(options.manualConfirmedAt!==null&&options.manualConfirmedAt!==undefined)
  next.manualConfirmedAt=options.manualConfirmedAt;
 if(action==='PAUSE'){
  if(!['wait-foreground','wait-open','wait-send'].includes(phase))return {error:'not-counting'};
  next={...next,phase:'paused',resumePhase:phase,
   remainingMs:phase==='wait-foreground'?HANDOFF_OPEN_MS:Math.max(0,(old.dueAt||0)-now()),
   dueAt:null,pauseReason:options.pauseReason??null};
 }else if(action==='RESUME'){
  if(phase!=='paused')return {error:'not-paused'};
  if(old.source==='configured-continuation-limit')return {error:'configured-maximum-reached'};
  next={...next,phase:old.resumePhase||'wait-open',
   dueAt:old.resumePhase==='wait-foreground'?null:now()+Math.max(0,old.remainingMs||0),
   resumePhase:null,pauseReason:null};
 }else if(action==='NOW'){
  if(!['wait-open','wait-send','paused'].includes(phase))return {error:'not-waiting'};
  if(old.source==='configured-continuation-limit')return {error:'configured-maximum-reached'};
  const resumePhase=phase==='paused'?(old.resumePhase||'wait-open'):phase;
  next={...next,phase:resumePhase,dueAt:now(),resumePhase:null,remainingMs:0,
   ...(resumePhase==='wait-open'?{skipOpenDelay:true,openNowRequestedAt:now()}: {})};
 }else if(action==='STOP'){
  if(['submitted','sending'].includes(phase))return {error:'already-sent-or-uncertain'};
  next={...next,phase:'stopped',dueAt:null,stoppedAt:now(),
   stopReason:options.stopReason===undefined?'explicit-user-stop':options.stopReason,stoppedDuringPhase:phase,
   stoppedSourceTabId:old.sourceTabId};
 }
 // Preserve the old behavior even for unknown internal actions: no-op state.
 return {next};
}
function cs3HandoffCriticalTransition(from,to){
 return (from==='wait-foreground'&&to==='wait-open')||
  (from==='wait-open'&&['opening','wait-foreground'].includes(to))||
  (from==='opening'&&['drafting','wait-foreground'].includes(to))||
  (from==='drafting'&&to==='wait-foreground')||
  (from==='drafting'&&to==='wait-send')||
  (from==='wait-send'&&to==='sending')||
  (from==='sending'&&to==='submitted');
}
function cs3HandoffFencedTransition(old,from,patch,transferId){
 return !old||old.phase!==from||old.transferId!==transferId?null:{...old,...patch};
}
// Update all pre-existing same-conversation aliases and the canonical key.
// Mutates ONLY the supplied in-memory dictionary; persistence is caller-owned.
function cs3SyncHandoffAliases(items,conv,next){
 for(const key of Object.keys(items))if(items[key]?.conversation===conv)items[key]=next;
 items[conv]=next;
 return items;
}
