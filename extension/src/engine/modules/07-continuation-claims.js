'use strict';
// v2.4.53: the extension-owned draft (the configured phrase it typed itself) may be re-used up to 3 times, >= 20 s apart.
// Before, exactly ONE reclaim was allowed; if that single attempt also failed (hidden/minimized tab, slow storage) the phrase
// stayed in the composer and Auto Continue waited forever ('waiting-for-empty-composer', DEBUG v2.4.52: 2 h at count 168).
// Only PRE-click failures reach this state, so retrying can never duplicate a Send; every other fence is unchanged.
// v2.4.55: the hard 3-attempt cap is replaced by backoff. The phrase still sitting in the composer proves it was never sent, so
// retrying is unbounded: first 3 attempts >= 20 s apart, every later attempt >= 120 s apart.
const CS3_OWNED_RECOVERY_FAST_ATTEMPTS=3,CS3_OWNED_RECOVERY_SPACING_MS=20000,CS3_OWNED_RECOVERY_SLOW_SPACING_MS=120000;
// v2.4.55: how far back a trusted user keystroke blocks adopting a marker-less phrase draft (the original claim time is not stored).
const CS3_OWNED_ADOPT_LOOKBACK_MS=30*60*1000;
function cs3OwnedRecoveryAllowed(pending){
 const attempts=Number(pending?.ownedDraftRecoveryAttempts)||0;
 if(attempts<=0)return true;
 const last=Number(pending?.ownedDraft?.recoveredAt)||0;
 const spacing=attempts<CS3_OWNED_RECOVERY_FAST_ATTEMPTS?CS3_OWNED_RECOVERY_SPACING_MS:CS3_OWNED_RECOVERY_SLOW_SPACING_MS;
 return Date.now()-last>=spacing;
}
// A pending send whose claim was RELEASED by a failed attempt at the very first
// page step (composer not located) provably never typed, inserted or clicked.
// CS3_PRECLICK_FAILED keeps phase:'pre-click' with claimedAt:null for the retry,
// which used to make the pending uncorrectable: if the reply then changed, both
// the automatic and the manual "click to sync" rebase were refused and the
// continuation stalled forever. Only this exact proof is accepted; any claimed,
// clicked, pre-click-failed or later-stage (insert/send-button/click) pending
// remains non-rebasable.
function cs3PendingBlocksRebase(p){
 if(!p||p.claimedAt)return true;
 if(p.phase==='pre-click')return p.failureStage!=='locate-editor';
 return ['clicked','pre-click-failed'].includes(p.phase);
}
async function cs3HandleContinueMessage(msg,sender,id){
 if(msg.type==='CS3_OBSERVE'){
  const signature=msg.signature,conversation=msg.conversation;
  // In the installed worker, the earlier conversation-ledger module supplies
  // the bounded Chrome read. Retain compatibility for isolated legacy test
  // harnesses that inject only currentConversation().
  const observeConversation=()=>typeof cs3BoundedObserveConversation==='function'?
   cs3BoundedObserveConversation(id):currentConversation(id);
  if(typeof signature!=='string'||!signature||typeof conversation!=='string'||!conversation)return {ok:false,error:'invalid-observation'};
  // New content sends a wall-clock deadline so a request delayed in the global
  // storage lane cannot revive an obsolete answer. Old content scripts without
  // this field remain compatible until their tabs are refreshed.
  const observationDeadlineAt=msg.observationDeadlineAt;
  if(observationDeadlineAt!==undefined&&(!Number.isSafeInteger(observationDeadlineAt)||observationDeadlineAt<=0))
   return {ok:false,error:'invalid-observation-deadline'};
  const observationExpired=()=>observationDeadlineAt!==undefined&&Date.now()>=observationDeadlineAt;
  if(observationExpired())return {ok:false,error:'observation-deadline-expired'};
  // The previous implementation made TWO separate global queue transactions:
  // claimConversation() and change(). Busy sibling tabs could delay the
  // countdown before it even appeared. Use one durable, atomic transaction,
  // retaining the same ownership, STOP and pending-send fences.
  if(await observeConversation()!==conversation)return {ok:false,error:'conversation-url-mismatch'};
  if(observationExpired())return {ok:false,error:'observation-deadline-expired'};
  return serializedObservation(async()=>{
   // An observation may have waited in the queue while the user navigated.
   if(observationExpired())return {ok:false,error:'observation-deadline-expired'};
   if(await observeConversation()!==conversation)return {ok:false,error:'conversation-url-mismatch'};
   if(observationExpired())return {ok:false,error:'observation-deadline-expired'};
   if(await emergencyStopped(id))return {ok:false,error:'tab-stopped'};
   if(observationExpired())return {ok:false,error:'observation-deadline-expired'};
   const snapshot=await (typeof cs3BoundedStorageGet==='function'?cs3BoundedStorageGet([SKEY,CKEY],'continuation-claim'):chrome.storage.local.get([SKEY,CKEY]));
   if(observationExpired())return {ok:false,error:'observation-deadline-expired'};
   const all=snapshot[SKEY]||{},ledgers=snapshot[CKEY]||{};
   // Snapshot before initializeLedger/applySubmittedCarry mutate either map.
   // Owner-only heartbeat refreshes must not re-write the entire tab map;
   // a new pending countdown still commits both keys in ONE serialized SET.
   const observationTabsBefore=JSON.stringify(all);
   const observationLedgersBefore=JSON.stringify(ledgers);
   // Carry/migration may update the canonical snapshot. Even if the reply
   // has already been observed, those one-time changes MUST still be written.
   const ledgerInitialized=!!initializeLedger(ledgers,all,conversation);
   const carryApplied=!!await applySubmittedCarry(all,ledgers,id,conversation);
   const local=all[String(id)],ledger=ledgers[conversation];
   // Explicit Auto Continue consent is scoped to the conversation where it
   // was enabled. A physical tab can navigate while its stored enabled flag
   // remains true. Reject that stale flag BEFORE assigning ownership or
   // overwriting local.conversation (which would erase the evidence).
   // Legacy records without a conversation field retain their established
   // compatibility; new records always carry their conversation identity.
   if(!local?.enabled||local.paused||
      (local.conversation&&local.conversation!==conversation))
    return {ok:false,error:'not-enabled'};
   // Empty TEXT is valid: the Send path resolves it to literal Continue.
   // Consent, owner, signature, maximum and clicked-send fences still apply.
   if(ledger.uncertainCrossTabSend)return {ok:false,error:'conversation-unconfirmed-send-from-closed-tab'};
   const foreignClaim=Object.entries(all).find(([otherId,row])=>Number(otherId)!==id&&
    legacyConversation(row)===conversation&&row?.pending?.conversation===conversation&&!!row.pending.claimedAt);
   if(foreignClaim)return {ok:false,error:'conversation-send-in-flight-another-tab',ownerTabId:Number(foreignClaim[0])};
   if(ledger.ownerTabId!==null&&ledger.ownerTabId!==id){
    // A hung read-only tab lookup must not stall the serialized storage
    // lane or silently authorize takeover of an unknown owner.
    const ownerLookup=typeof cs3BoundedOwnerTabLookup==='function'?
     await cs3BoundedOwnerTabLookup(ledger.ownerTabId):
     await chrome.tabs.get(ledger.ownerTabId).then(tab=>({status:'found',tab}),()=>({status:'missing'}));
    if(ownerLookup.status==='timeout'||ownerLookup.status==='unavailable')
     return {ok:false,error:'foreign-owner-lookup-unavailable'};
    const ownerAlive=ownerLookup.status==='found'&&
     conversationFromUrl(ownerLookup.tab.url)===conversation&&!!all[String(ledger.ownerTabId)]?.enabled;
    const previousPending=all[String(ledger.ownerTabId)]?.pending;
    const uncertainSend=previousPending?.conversation===conversation&&!!previousPending.claimedAt;
    if(ownerAlive&&(Date.now()-(ledger.ownerSeenAt||0)<180000||uncertainSend))
     return {ok:false,error:uncertainSend?'conversation-send-in-flight-another-tab':'conversation-active-in-another-tab',ownerTabId:ledger.ownerTabId};
   }
   const previous=mergedTab(local,ledger,conversation);
   const scheduleNew=!previous.pending?.claimedAt&&!previous.handoff&&!maximumReached(previous)&&
    previous.lastDone!==signature&&previous.pending?.signature!==signature;
   // Repeated observations can arrive after a page-side 3.5s timeout even
   // though the first observation has already stored the countdown. The old
   // path rewrote the ENTIRE tabs+conversations snapshot for every duplicate.
   // A matching, already-durable answer needs no write while the current
   // owner heartbeat is fresh. Preserve the 25s refresh and every migration,
   // carry, takeover, new pending or consent repair as a durable transaction.
   const ownerAge=Date.now()-(ledger.ownerSeenAt||0);
   const alreadyPersisted=!scheduleNew&&
    (previous.lastDone===signature||
     (previous.pending?.signature===signature&&previous.pending.conversation===conversation));
   const redundantObservation=alreadyPersisted&&!ledgerInitialized&&!carryApplied&&
    local.conversation===conversation&&ledger.ownerTabId===id&&
    Number.isFinite(ownerAge)&&ownerAge>=0&&ownerAge<25000;
   if(!redundantObservation){
    ledger.ownerTabId=id;ledger.ownerSeenAt=Date.now();
    local.conversation=conversation;
    if(scheduleNew){
     // No claimed click may be reauthorized by this observation. The content
     // monitor verifies a changed answer before reaching this operation.
     local.pending={signature,conversation,dueAt:Date.now()+previous.settings.delayMs};
     // The first countdown after an explicit Start may use that Start, once,
     // whatever the mode decides (timing.js, scActivationGrant).
     let modeChosenAt=null;
     if(typeof scActivationGrant==='function'&&Number.isFinite(msg.activationAt)){
      try{modeChosenAt=Number((await scContinuationChoice(conversation))?.at)||0}catch(_e){modeChosenAt=null}
     }
     // A Pause all pressed after the Start: that Start's grant is not used.
     // Numbers are compared only within the worker run that granted it.
     const pausedAllSince=!Number.isInteger(local.activationOrder)||local.activationWorker!==RELAY_WORKER_RUN||
      relayPauseAllOrder>local.activationOrder;
     const activationGrant=typeof scActivationGrant==='function'&&!pausedAllSince&&
      scActivationGrant(local,msg,conversation,{documentId:sender.documentId||null,modeChosenAt});
     if(local.activationReason==='user-enabled'&&Number.isFinite(local.activationAt))local.activationGrantUsed=local.activationAt;
     const reviewed=await scReviewPending({pending:local.pending,timingReceipt:local.timingReceipt,activationGrant},msg,true,sender.documentId);
     local.pending=reviewed.pending;
     if(reviewed.paused){
      local.paused=true;
      local.pending.pauseRemainingMs=previous.settings.delayMs;
     }
    }
   }
   // The session STOP/Pause veto and current tab URL may change during
   // applySubmittedCarry(), an owner lookup, or storage reads. An older
   // observation must never persist a countdown after either event.
   // This check is inside the single serialized transaction, directly
   // before commit; never release the lane while a write is in progress.
   if(userPausePendingTabs.has(id))return {ok:false,error:'user-pause-pending'};
   if(await emergencyStopped(id))return {ok:false,error:'tab-stopped'};
   if(observationExpired())return {ok:false,error:'observation-deadline-expired'};
   if(await observeConversation()!==conversation)return {ok:false,error:'conversation-url-mismatch'};
   if(observationExpired())return {ok:false,error:'observation-deadline-expired'};
   if(redundantObservation){
    // This is only a read acknowledgement: it cannot create a new pending
    // timer, transfer ownership, reset the counter or grant a Send claim.
    if(typeof storageQueueDiagnostics!=='undefined')storageQueueDiagnostics.observationNoopWritesAvoided++;
    return {ok:true,state:mergedTab(local,ledger,conversation)};
   }
   // Only modified maps belong in this durable commit. The two-key path
   // remains a SINGLE SET: never split countdown/owner changes across calls.
   // Do not use flags such as ledgerInitialized as proof of mutation: compare
   // the actual canonical objects, including in-place legacy/carry repairs.
   const observationTabsChanged=JSON.stringify(all)!==observationTabsBefore;
   const observationLedgersChanged=JSON.stringify(ledgers)!==observationLedgersBefore;
   const observationChanges={};
   if(observationTabsChanged)observationChanges[SKEY]=all;
   if(observationLedgersChanged)observationChanges[CKEY]=ledgers;
   if(observationTabsChanged||observationLedgersChanged){
    try{await chrome.storage.local.set(observationChanges)}
    catch(e){
     if(!cs3IsStorageQuotaError(e))throw e;
     // Fail closed if telemetry cannot be reclaimed; do not fabricate a
     // countdown. Retry ONCE after discarding only optional diagnostics.
     const released=await cs3EmergencyFreeDiagnosticSpace();
     if(!released.discardedKeys)return {ok:false,error:'storage-quota-no-disposable-diagnostics'};
     if(await emergencyStopped(id)||userPausePendingTabs.has(id)||
        await observeConversation()!==conversation)
      return {ok:false,error:'source-changed-during-quota-recovery'};
     if(observationExpired())return {ok:false,error:'observation-deadline-expired'};
     try{await chrome.storage.local.set(observationChanges)}
     catch(e2){return {ok:false,error:'storage-quota-after-telemetry-recovery: '+String(e2?.message||e2).slice(0,120)}}
    }
    if(typeof storageQueueDiagnostics!=='undefined'){
     if(observationTabsChanged&&observationLedgersChanged)storageQueueDiagnostics.observationDualKeyWrites=(storageQueueDiagnostics.observationDualKeyWrites||0)+1;
     else if(observationTabsChanged)storageQueueDiagnostics.observationTabsOnlyWrites=(storageQueueDiagnostics.observationTabsOnlyWrites||0)+1;
     else storageQueueDiagnostics.observationLedgersOnlyWrites=(storageQueueDiagnostics.observationLedgersOnlyWrites||0)+1;
    }
   }else if(typeof storageQueueDiagnostics!=='undefined')storageQueueDiagnostics.observationUnchangedWritesAvoided=(storageQueueDiagnostics.observationUnchangedWritesAvoided||0)+1;
   // A write might complete after its original page observation expired.
   // The already committed ledger remains serialized, but its late receipt
   // must not be treated as a fresh acknowledgement by the content script.
   if(observationExpired())return {ok:false,error:'observation-deadline-expired'};
   return {ok:true,state:mergedTab(local,ledger,conversation)};
  },'auto-continue-observe');
 }
 // When a still-unclaimed reply grows after its first render, its text signature changes.
 // Only reset the timer when the first 96 characters prove it is the same answer;
 // a previously attempted/clicked send is never eligible for automatic rebasing.
 // An explicitly clicked warning may replace a stale, unclaimed reply.
 // Unlike automatic REBASE, this does not assert two different texts are equal.
 // Revalidate the current visible reply and clean composer in the content page.
 if(msg.type==='CS3_MANUAL_REBASE_PENDING'){
  const {conversation,oldSignature,newSignature}=msg;
  if(typeof conversation!=='string'||!conversation||typeof oldSignature!=='string'||
     !oldSignature||typeof newSignature!=='string'||!newSignature||
     oldSignature===newSignature||conversationInSignature(oldSignature)!==conversation||
     conversationInSignature(newSignature)!==conversation)
   return {ok:false,error:'invalid-manual-resync'};
  const prior=await tabState(id),p=prior.pending;
  if(!prior.enabled||prior.paused||prior.handoff||cs3PendingBlocksRebase(p)||
     p.conversation!==conversation||p.signature!==oldSignature||
     prior.lastDone===newSignature||
     maximumReached(prior))
   return {ok:false,error:'manual-resync-not-permitted'};
  let probe=null;
  try{probe=await cs3SendBoundTabMessage(id,{type:'CS3_SAFE_RESUME',signature:newSignature,conversation})}
  catch(e){return {ok:false,error:'page-verification-unavailable'}}
  if(probe?.ok!==true||probe.safe!==true)
   return {ok:false,error:'latest-response-not-verified: '+(probe?.reason||'unknown')};
  const next=await change(id,async x=>{
   const pending=x.pending;
   if(!x.enabled||x.paused||x.handoff||cs3PendingBlocksRebase(pending)||
      pending.signature!==oldSignature||pending.conversation!==conversation||
      x.lastDone===newSignature||
      maximumReached(x))return x;
   const rebased={...x,pending:{...pending,signature:newSignature,
    phase:'scheduled',failureStage:null,claimedAt:null,
    dueAt:Date.now()+Math.max(1000,x.settings.delayMs),
    manuallyApprovedAt:Date.now(),rebaseCount:(pending.rebaseCount||0)+1}};
   return await scReviewPending(rebased,msg,true,sender.documentId);
  });
  return {ok:next.pending?.signature===newSignature,state:next,
   error:next.pending?.signature===newSignature?'':'pending-changed-before-resync'};
 }
 // A reply may continue rendering after a short first observation. For a
 // NOT-YET-CLAIMED countdown, adopt the latest independently verified,
 // completed assistant turn without requiring matching textual prefixes.
 // The page and worker both recheck the conversation and clean composer.
 // This NEVER reauthorizes a clicked or pre-click send.
 if(msg.type==='CS3_AUTO_REBASE_PENDING'){
  const {conversation,oldSignature,newSignature}=msg;
  if(typeof conversation!=='string'||!conversation||
     typeof oldSignature!=='string'||!oldSignature||
     typeof newSignature!=='string'||!newSignature||
     oldSignature===newSignature||
     conversationInSignature(oldSignature)!==conversation||
     conversationInSignature(newSignature)!==conversation)
   return {ok:false,error:'invalid-auto-rebase'};
  if(await currentConversation(id)!==conversation)
   return {ok:false,error:'conversation-url-mismatch'};
  if(await emergencyStopped(id))return {ok:false,error:'tab-stopped'};
  const prior=await tabState(id),p=prior.pending;
  if(!prior.enabled||prior.paused||prior.handoff||prior.securityHold||
     cs3PendingBlocksRebase(p)||
     p.conversation!==conversation||p.signature!==oldSignature||
     prior.lastDone===newSignature||maximumReached(prior))
   return {ok:false,error:'auto-rebase-not-permitted'};
  let probe;
  try{probe=await cs3SendBoundTabMessage(id,{type:'CS3_SAFE_RESUME',
    signature:newSignature,conversation})}
  catch(e){return {ok:false,error:'page-verification-unavailable'}}
  if(probe?.ok!==true||probe.safe!==true)
   return {ok:false,error:'latest-response-not-verified: '+(probe?.reason||'unknown')};
  // Only the existing unclaimed timer is replaced. Do not reset the countdown
  // to a full delay just because React changed the visible reply text.
  const next=await change(id,async x=>{
   const pp=x.pending;
   if(!x.enabled||x.paused||x.handoff||x.securityHold||
      cs3PendingBlocksRebase(pp)||pp.conversation!==conversation||
      pp.signature!==oldSignature||
      x.lastDone===newSignature||maximumReached(x))return x;
   // A draft-held reply that has been superseded by a verified new assistant
   // response must receive the FULL configured delay. The short 250ms
   // stability rebase is only appropriate for a continuing render of the
   // same unblocked assistant answer.
   const wasDraftHeld=pp.phase==='waiting-for-empty-composer';
   const rebased={...x,pending:{...pp,signature:newSignature,
    dueAt:wasDraftHeld?Date.now()+Math.max(1000,x.settings.delayMs):Math.max(Date.now()+250,pp.dueAt),
    phase:'scheduled',failureStage:null,autoRebasedAt:Date.now(),
    resumeFromUserDraft:wasDraftHeld,
    rebaseCount:(pp.rebaseCount||0)+1}};
   return await scReviewPending(rebased,msg,true,sender.documentId);
  });
  return {ok:next.pending?.signature===newSignature,state:next,
   error:next.pending?.signature===newSignature?'':'pending-changed'};
 }
 if(msg.type==='CS3_REBASE_PENDING'){
  const {conversation,oldSignature,newSignature}=msg;
  if(typeof conversation!=='string'||typeof oldSignature!=='string'||typeof newSignature!=='string'||
     oldSignature===newSignature||!sameAssistantAnswer(oldSignature,newSignature))
   return {ok:false,error:'not-the-same-assistant-reply'};
  const prior=await tabState(id),p=prior.pending;
  if(!prior.enabled||prior.paused||!p||p.claimedAt||p.phase==='clicked'||p.phase==='pre-click-failed'||
     p.conversation!==conversation||p.signature!==oldSignature||prior.lastDone===newSignature||
     maximumReached(prior))
   return {ok:false,error:'pending-not-safely-rebasable'};
  const next=await change(id,async x=>{
   const pp=x.pending;
   if(!x.enabled||x.paused||!pp||pp.claimedAt||pp.signature!==oldSignature||pp.conversation!==conversation||
      pp.phase==='clicked'||pp.phase==='pre-click-failed'||x.lastDone===newSignature||maximumReached(x))return x;
   const rebased={...x,pending:{...pp,signature:newSignature,dueAt:Date.now()+Math.max(1000,x.settings.delayMs),
     phase:'scheduled',failureStage:null,rebasedAt:Date.now(),rebaseCount:(pp.rebaseCount||0)+1}};
   return await scReviewPending(rebased,msg,true,sender.documentId);
  });
  return {ok:next.pending?.signature===newSignature,state:next,error:next.pending?.signature===newSignature?'':'pending-changed'};
 }
 // v2.4.17.3: the assistant reply re-rendered slightly (same answer, new text
 // signature) while the extension's OWN proven draft sat in the composer. The
 // normal rebase refuses because the composer is not empty, and the page then
 // mistook the extension's draft for user text and waited forever. Move ONLY
 // the signature of the unclaimed 'waiting-for-empty-composer' hold; the phase,
 // the proven ownedDraft and its single recovery attempt are kept, so the
 // existing CS3_RECLAIM_OWNED_DRAFT live-page proof still decides the send.
 if(msg.type==='CS3_REBASE_OWNED_DRAFT_PENDING'){
  const {conversation,oldSignature,newSignature,claimToken}=msg;
  if(sender.tab?.id!==id||typeof conversation!=='string'||!conversation||
     typeof oldSignature!=='string'||typeof newSignature!=='string'||
     !oldSignature||!newSignature||oldSignature===newSignature||
     typeof claimToken!=='string'||!claimToken||
     conversationInSignature(oldSignature)!==conversation||
     conversationInSignature(newSignature)!==conversation||
     !sameAssistantAnswer(oldSignature,newSignature))
   return {ok:false,error:'invalid-owned-draft-rebase'};
  if(userPausePendingTabs.has(id)||await emergencyStopped(id))return {ok:false,error:'tab-stopped'};
  if(await currentConversation(id)!==conversation)return {ok:false,error:'conversation-url-mismatch'};
  const eligible=x=>{
   const q=x?.pending,m=q?.ownedDraft;
   return !!x&&x.enabled&&!x.paused&&!x.handoff&&!x.securityHold&&!x.sendSafetyBlock&&
    !!q&&!q.claimedAt&&q.phase==='waiting-for-empty-composer'&&
    q.conversation===conversation&&q.signature===oldSignature&&
    q.claimToken===claimToken&&!!m?.ready&&!m.revoked&&m.claimToken===claimToken&&
    cs3OwnedRecoveryAllowed(q)&&x.lastDone!==newSignature&&!maximumReached(x);
  };
  const prior=await tabState(id);
  if(!eligible(prior))return {ok:false,error:'owned-draft-rebase-not-permitted'};
  const next=await change(id,async x=>{
   if(!eligible(x)||userPausePendingTabs.has(id))return x;
   const rebased={...x,pending:{...x.pending,signature:newSignature,
    ownedDraftRebasedAt:Date.now(),
    ownedDraftRebaseCount:(x.pending.ownedDraftRebaseCount||0)+1}};
   return await scReviewPending(rebased,msg,true,sender.documentId);
  });
  return {ok:next.pending?.signature===newSignature,state:next,
   error:next.pending?.signature===newSignature?'':'pending-changed'};
 }
 // A manually submitted prompt supersedes ONLY an unclaimed countdown that
 // was already held for the user's draft. Keep enabled=true, the same COUNT
 // and every safety fence; the next assistant reply is observed normally.
 if(msg.type==='CS3_MANUAL_PROMPT_SUBMITTED'){
  const {conversation,signature}=msg;
  if(typeof conversation!=='string'||!conversation||typeof signature!=='string'||!signature||
     conversationInSignature(signature)!==conversation)
   return {ok:false,error:'invalid-manual-prompt-proof'};
  if(await currentConversation(id)!==conversation||await emergencyStopped(id))
   return {ok:false,error:'conversation-no-longer-active'};
  const previous=await tabState(id),p=previous.pending;
  if(!previous.enabled||previous.paused||previous.securityHold||previous.handoff||
     !p||p.claimedAt||!['scheduled','waiting-for-empty-composer'].includes(p.phase||'scheduled')||
     p.conversation!==conversation||p.signature!==signature)
   return {ok:false,error:'no-unclaimed-user-draft-hold'};
  let probe;
  try{probe=await cs3SendBoundTabMessage(id,{type:'CS3_MANUAL_PROMPT_PROBE',conversation,signature})}
  catch(e){return {ok:false,error:'manual-user-turn-not-verified'}}
  if(!probe?.ok||probe.conversation!==conversation||
     probe.oldAssistantMatched!==true||probe.hasLastUser!==true||probe.composerEmpty!==true)
   return {ok:false,error:'manual-user-turn-not-proven'};
  const next=await change(id,x=>{
   const pp=x.pending;
   if(!x.enabled||x.paused||x.securityHold||x.handoff||
      !pp||pp.claimedAt||!['scheduled','waiting-for-empty-composer'].includes(pp.phase||'scheduled')||
      pp.conversation!==conversation||pp.signature!==signature)return x;
   return {...x,pending:null};
  });
  return {ok:next.enabled&&!next.pending,state:next,
   error:next.enabled&&!next.pending?'':'manual-state-changed'};
 }
 // A user-owned draft blocks auto-continue; the pending assistant turn stays scheduled.
 if(msg.type==='CS3_OWNED_DRAFT_READY'){
  const ownerTiming={receivedAt:Date.now()};
  const proofExpired=()=>Number.isSafeInteger(msg.sendFenceDeadlineAt)&&
   msg.sendFenceDeadlineAt>0&&Date.now()>=msg.sendFenceDeadlineAt;
  if(proofExpired())return {ok:false,error:'owned-draft-proof-deadline-expired'};
  // Do not persist merely an intention to type. The content script reports
  // only after the exact configured phrase is present in its own composer.
  if(sender.tab?.id!==id||!msg.claimToken||!msg.signature||!msg.conversation)
   return {ok:false,error:'invalid-owned-draft-proof'};
  if(userPausePendingTabs.has(id)||await emergencyStopped(id)||
     await currentConversation(id)!==msg.conversation)
   return {ok:false,error:'tab-or-conversation-stopped'};
  if(proofExpired())return {ok:false,error:'owned-draft-proof-deadline-expired'};
  ownerTiming.prechecksCompletedAt=Date.now();
  let ready=false;
  const next=await change(id,x=>{
   const p=x.pending;
   const phrase=(x.settings?.phrase||'').trim()||'Continue';
   if(proofExpired())return x;
   if(!x.enabled||x.paused||x.handoff||x.securityHold||x.sendSafetyBlock||
      !p||p.phase!=='pre-click'||!p.claimedAt||
      p.claimToken!==msg.claimToken||p.signature!==msg.signature||
      p.conversation!==msg.conversation||phrase!==String(msg.phrase||'').trim()||
      maximumReached(x))return x;
   ready=true;
   return {...x,pending:{...p,ownedDraft:{claimToken:p.claimToken,
    ready:true,readyAt:Date.now(),revoked:false}}};
  },null,true,'auto-continue-owned-draft');
  ownerTiming.durableWriteAt=Date.now();
  const validAtAck=!proofExpired();
  return {ok:ready&&validAtAck,state:next,error:!validAtAck?'owned-draft-proof-deadline-expired':ready?undefined:'claim-not-current',timing:ownerTiming};
 }
 if(msg.type==='CS3_OWNED_DRAFT_REVOKE'){
  if(sender.tab?.id!==id||typeof msg.conversation!=='string')
   return {ok:false,error:'invalid-draft-revocation-source'};
  let revoked=false;
  await change(id,x=>{
   const p=x.pending,m=p?.ownedDraft;
   // An edit report may be delayed behind unrelated storage writes. Never
   // revoke the marker of a newer Send attempt sharing this conversation.
   // Tokenless legacy markers accept only tokenless legacy requests.
   if(p?.conversation!==msg.conversation||!m||m.revoked||
      p.claimToken!==msg.claimToken||m.claimToken!==msg.claimToken)return x;
   revoked=true;
   return {...x,pending:{...p,ownedDraft:{...m,revoked:true}}};
  },null,true,'auto-continue-draft-revocation');
  return {ok:revoked,revoked,error:revoked?undefined:'draft-attempt-changed-or-absent'};
 }
 // v2.4.55: adopt a marker-less phrase draft left by a PRE-click failure of the same claim token (see CS3_PRECLICK_FAILED).
 // Nothing is typed or sent here; the worker re-verifies the live composer through CS3_OWNED_DRAFT_GUARD before writing the marker.
 if(msg.type==='CS3_ADOPT_OWNED_DRAFT'){
  if(sender.tab?.id!==id||!msg.conversation||!msg.signature||!msg.claimToken||
     userPausePendingTabs.has(id)||await emergencyStopped(id))
   return {ok:false,error:'invalid-or-stopped-request'};
  if(await currentConversation(id)!==msg.conversation)return {ok:false,error:'conversation-url-mismatch'};
  const adoptable=x=>{
   const q=x.pending,phraseNow=(x.settings?.phrase||'').trim()||'Continue';
   return !!x.enabled&&!x.paused&&!x.handoff&&!x.securityHold&&!x.sendSafetyBlock&&!!q&&
    q.phase==='waiting-for-empty-composer'&&!q.claimedAt&&!q.ownedDraft&&q.failureStage==='composer-not-empty'&&
    q.signature===msg.signature&&q.conversation===msg.conversation&&q.claimToken===msg.claimToken&&
    String(q.claimedPhrase||'').trim()===phraseNow&&!maximumReached(x);
  };
  const prev=await tabState(id);
  if(!adoptable(prev)||prev.conversation!==msg.conversation)return {ok:false,error:'not-adoptable'};
  let proof;
  try{proof=await cs3SendBoundTabMessage(id,{type:'CS3_OWNED_DRAFT_GUARD',
   conversation:msg.conversation,signature:msg.signature,
   phrase:(prev.settings?.phrase||'').trim()||'Continue',readyAt:Date.now()-CS3_OWNED_ADOPT_LOOKBACK_MS})}
  catch(_e){return {ok:false,error:'live-page-unavailable'};}
  if(!proof?.ok||proof.conversation!==msg.conversation||proof.signature!==msg.signature)
   return {ok:false,error:'live-exact-draft-not-proven'};
  if(userPausePendingTabs.has(id)||await emergencyStopped(id)||await currentConversation(id)!==msg.conversation)
   return {ok:false,error:'adopt-source-changed'};
  let adopted=false;
  const next=await change(id,x=>{
   if(!adoptable(x)||userPausePendingTabs.has(id))return x;
   adopted=true;
   return {...x,pending:{...x.pending,ownedDraft:{claimToken:x.pending.claimToken,ready:true,readyAt:Date.now(),revoked:false,inferred:true}}};
  },null,true,'auto-continue-owned-draft-adopt');
  return {ok:adopted,state:next,error:adopted?undefined:'state-changed-before-adopt'};
 }
 if(msg.type==='CS3_RECLAIM_OWNED_DRAFT'){
  // Reclaiming a previously inserted draft may wait for both live-page proof
  // and a serialized Chrome storage transaction. A late response must never
  // grant the page permission to click Send after its 25s window elapsed.
  const invalidDeadline=msg.reclaimDeadlineAt!==undefined&&
   (!Number.isSafeInteger(msg.reclaimDeadlineAt)||msg.reclaimDeadlineAt<=0);
  const expired=()=>msg.reclaimDeadlineAt!==undefined&&Date.now()>=msg.reclaimDeadlineAt;
  if(invalidDeadline)return {ok:false,error:'invalid-owned-draft-reclaim-deadline'};
  if(expired())return {ok:false,error:'owned-draft-reclaim-deadline-expired'};
  if(sender.tab?.id!==id||!msg.conversation||!msg.signature||!msg.claimToken||
     userPausePendingTabs.has(id)||await emergencyStopped(id))
   return {ok:false,error:'invalid-or-stopped-request'};
  if(await currentConversation(id)!==msg.conversation)
   return {ok:false,error:'conversation-url-mismatch'};
  if(expired())return {ok:false,error:'owned-draft-reclaim-deadline-expired'};
  const prev=await tabState(id),p=prev.pending,mark=p?.ownedDraft;
  if(expired())return {ok:false,error:'owned-draft-reclaim-deadline-expired'};
  if(!prev.enabled||prev.paused||prev.handoff||prev.securityHold||prev.sendSafetyBlock||
     !p||p.phase!=='waiting-for-empty-composer'||p.claimedAt||
     p.signature!==msg.signature||p.conversation!==msg.conversation||
     prev.conversation!==msg.conversation||await currentConversation(id)!==msg.conversation||
     !mark?.ready||mark.revoked||mark.claimToken!==msg.claimToken||
     p.claimToken!==msg.claimToken||!cs3OwnedRecoveryAllowed(p)||
     !Number.isFinite(mark.readyAt)||Date.now()-mark.readyAt>86400000||
     maximumReached(prev))return {ok:false,error:'no-proven-owned-draft'};
  if(expired())return {ok:false,error:'owned-draft-reclaim-deadline-expired'};
  let proof;
  try{proof=await cs3SendBoundTabMessage(id,{type:'CS3_OWNED_DRAFT_GUARD',
   conversation:msg.conversation,signature:msg.signature,
   phrase:(prev.settings?.phrase||'').trim()||'Continue',readyAt:mark.readyAt})}
  catch(_e){return {ok:false,error:'live-page-unavailable'};}
  if(expired())return {ok:false,error:'owned-draft-reclaim-deadline-expired'};
  if(!proof?.ok||proof.conversation!==msg.conversation||
     proof.signature!==msg.signature)
   return {ok:false,error:'live-exact-draft-not-proven'};
  if(userPausePendingTabs.has(id)||await emergencyStopped(id)||
     await currentConversation(id)!==msg.conversation)
   return {ok:false,error:'owned-draft-reclaim-source-changed'};
  if(expired())return {ok:false,error:'owned-draft-reclaim-deadline-expired'};
  const owner=await claimConversation(id,msg.conversation,true);
  if(!owner.ok)return owner;
  if(expired())return {ok:false,error:'owned-draft-reclaim-deadline-expired'};
  if(userPausePendingTabs.has(id)||await emergencyStopped(id)||
     await currentConversation(id)!==msg.conversation)
   return {ok:false,error:'owned-draft-reclaim-source-changed'};
  if(expired())return {ok:false,error:'owned-draft-reclaim-deadline-expired'};
  const at=Date.now(),token=at+'-owned-'+(++exactDraftClaimSequence);
  let reserved=false;
  const next=await change(id,(x,context)=>{
   const q=x.pending,m=q?.ownedDraft;
   // Recheck the original claim, active conversation, STOP/Pause and caller
   // deadline inside the exclusive transaction. Never reserve a stale Send.
   if(expired()||userPausePendingTabs.has(id)||context?.conversation!==msg.conversation||
      !x.enabled||x.paused||x.handoff||x.securityHold||x.sendSafetyBlock||
      !q||q.claimedAt||q.phase!=='waiting-for-empty-composer'||
      q.signature!==msg.signature||q.conversation!==msg.conversation||
      q.claimToken!==msg.claimToken||!m?.ready||m.revoked||
      m.claimToken!==msg.claimToken||!cs3OwnedRecoveryAllowed(q)||
      maximumReached(x))return x;
   reserved=true;
   // v2.4.56: rebind the marker to the NEW claim token; leaving the old one made every later ownedDraft.claimToken===p.claimToken check fail forever.
   return {...x,pending:{...q,phase:'pre-click',claimedAt:at,
    claimToken:token,ownedDraftRecoveryAttempts:(Number(q.ownedDraftRecoveryAttempts)||0)+1,
    ownedDraft:{...m,claimToken:token,recoveredAt:at}}};
  },null,true,'auto-continue-owned-draft-reclaim');
  // Chrome may finish a non-cancellable storage write after the page timed
  // out or navigated. Preserve that one-use pre-click fence for inspection,
  // but never return a late success that could initiate a Send click.
  if(expired())return {ok:false,error:'owned-draft-reclaim-deadline-expired',state:next};
  if(userPausePendingTabs.has(id)||await emergencyStopped(id)||
     await currentConversation(id)!==msg.conversation)
   return {ok:false,error:'owned-draft-reclaim-source-changed',state:next};
  return {ok:reserved&&next.pending?.claimToken===token&&
   next.pending?.phase==='pre-click'&&!!next.pending?.claimedAt,
   state:next,error:reserved?undefined:'state-changed-before-recovery'};
 }
 // Composer transition requests can be queued behind Chrome storage for longer
 // than the originating page's state remains true. Expire both transitions,
 // and order page observations monotonically so a stale BLOCKED cannot undo a
 // newer READY (or vice versa). These transitions never authorize Send.
 if(msg.type==='CS3_COMPOSER_BLOCKED'||msg.type==='CS3_COMPOSER_READY'){
  const ready=msg.type==='CS3_COMPOSER_READY';
  const deadline=msg.sendFenceDeadlineAt;
  if(deadline!==undefined&&(!Number.isSafeInteger(deadline)||deadline<=0))
   return {ok:false,error:'invalid-composer-transition-deadline'};
  const expired=()=>deadline!==undefined&&Date.now()>=deadline;
  if(expired())return {ok:false,error:'composer-transition-deadline-expired'};
  const observedAt=msg.composerObservedAt;
  if(observedAt!==undefined&&(!Number.isSafeInteger(observedAt)||observedAt<=0||
     observedAt>Date.now()+30000))return {ok:false,error:'invalid-composer-observation-time'};
  const previous=await tabState(id),p=previous.pending;
  if(expired())return {ok:false,error:'composer-transition-deadline-expired'};
  if(!previous.enabled||previous.paused||!p||p.claimedAt||
     p.signature!==msg.signature||p.conversation!==msg.conversation||
     previous.conversation!==msg.conversation||
     (ready?p.phase!=='waiting-for-empty-composer':false))
   return {ok:false,error:ready?'not-waiting-for-composer':'not-pending'};
  if(Number.isSafeInteger(p.composerStateObservedAt)&&
     (!Number.isSafeInteger(observedAt)||observedAt<=p.composerStateObservedAt))
   return {ok:false,error:'composer-transition-superseded'};
  if(userPausePendingTabs.has(id)||await emergencyStopped(id)||
     await currentConversation(id)!==msg.conversation)
   return {ok:false,error:'composer-transition-stopped-or-navigated'};
  if(expired())return {ok:false,error:'composer-transition-deadline-expired'};
  if(ready){
   let probe;
   try{probe=await cs3SendBoundTabMessage(id,{type:'CS3_SAFE_RESUME',signature:p.signature,conversation:p.conversation})}
   catch(e){return {ok:false,error:'cannot-verify-composer'}}
   if(!probe?.ok||!probe.safe)return {ok:false,error:'resume-unsafe: '+(probe?.reason||'unavailable')};
   if(expired())return {ok:false,error:'composer-transition-deadline-expired'};
   if(userPausePendingTabs.has(id)||await emergencyStopped(id)||
      await currentConversation(id)!==msg.conversation)
    return {ok:false,error:'composer-transition-stopped-or-navigated'};
  }
  let applied=false;
  const s=await change(id,x=>{
   const q=x.pending;
   if(expired()||userPausePendingTabs.has(id)||!x.enabled||x.paused||
      x.conversation!==msg.conversation||!q||q.claimedAt||
      q.signature!==p.signature||q.conversation!==p.conversation||
      q.dueAt!==p.dueAt||
      (ready?q.phase!=='waiting-for-empty-composer':q.phase==='waiting-for-empty-composer')||
      (Number.isSafeInteger(q.composerStateObservedAt)&&
       (!Number.isSafeInteger(observedAt)||observedAt<=q.composerStateObservedAt)))return x;
   applied=true;
   return {...x,pending:{...q,
    phase:ready?'scheduled':'waiting-for-empty-composer',
    ...(ready?{dueAt:Date.now()+Math.max(1000,x.settings.delayMs),failureStage:null}:
     {failureStage:'composer-not-empty'}),
    ...(Number.isSafeInteger(observedAt)?{composerStateObservedAt:observedAt}:{})}};
  },null,true,ready?'auto-continue-composer-ready':'auto-continue-composer-blocked');
  if(expired())return {ok:false,error:'composer-transition-deadline-expired',state:s};
  return {ok:applied,state:s,error:applied?undefined:'composer-transition-superseded-or-state-changed'};
 }
 // Up to three bounded in-place automatic retries per failed user request;
 // a further attempt stays manual, never an unbounded restart loop. Retry history is durable across polling and reloads.
 // A retry is NOT a new continuation prompt and must never increase count.
 // A response-stream error without a native Retry may strand a previous
 // extension-authored Continue. Allow at most ONE new Continue per conversation,
 // after independent live DOM proof and a durable pre-click/click fence.
 // A manually authored prompt, unknown delivery, CAPTCHA, visible Retry, or
 // uncleared Send claim never qualifies for this fallback.
 // v2.4.36: bounded repeat fence. A stream error that cut an assistant reply
 // ('assistant-partial') may be continued again after an earlier recovery was
 // CONFIRMED, at least 60s later, for a different failure, at most 5 per conversation.
 // Any uncertain (pre-click/clicked, unconfirmed) claim keeps the fence closed.
 const cs3ErrorKind=k=>k==='assistant-partial'||k==='retry-exhausted'?k:'user-continue';
 const errorFenceBlocks=(prev,kind,fingerprint,lastDone)=>{
  if(!prev)return false;
  // v2.4.37: retry-exhausted ladder: 3 continues max per answer era, each after
  // a CONFIRMED previous one (>=3 min), a different failure fingerprint.
  if(kind==='retry-exhausted'){
   if(prev.kind==='retry-exhausted'&&prev.ladderLastDone===lastDone)
    return !(prev.phase==='confirmed'&&(prev.ladderStep||0)<3&&
      Date.now()-(prev.confirmedAt||0)>=170000&&prev.fingerprint!==fingerprint);
   return prev.phase!=='confirmed'; // new era / other kind: only a confirmed claim may be superseded
  }
  if(kind==='assistant-partial'&&prev.phase==='confirmed'&&(prev.attempts||1)<5&&
     Date.now()-(prev.confirmedAt||0)>=60000&&prev.fingerprint!==fingerprint)return false;
  return true;
 };
 if(msg.type==='CS3_CLAIM_ERROR_CONTINUE'){
  if(typeof msg.conversation!=='string'||!msg.conversation||
     typeof msg.fingerprint!=='string'||!/^[0-9]+:[0-9]+:[0-9a-f]+$/.test(msg.fingerprint)||
     typeof msg.sourceSignature!=='string'||!msg.sourceSignature)
   return {ok:false,error:'invalid-failed-continuation'};
  if(userPausePendingTabs.has(id)||await emergencyStopped(id))return {ok:false,error:'user-stop-safety-hold'};
  const owner=await claimConversation(id,msg.conversation,true);
  if(!owner.ok)return owner;
  const prior=await tabState(id);
  if(!prior.enabled||prior.paused||prior.pending||prior.handoff||prior.securityHold||
     prior.sendSafetyBlock||maximumReached(prior)||(msg.kind!=='assistant-partial'&&prior.count<=0)||!prior.lastDone)
   return {ok:false,error:'unsafe-conversation-state'};
  if(errorFenceBlocks(prior.errorContinue,msg.kind,msg.fingerprint,prior.lastDone))return {ok:false,error:'already-attempted'};
  let proof;
  try{proof=await cs3SendBoundTabMessage(id,{type:'CS3_ERROR_CONTINUE_STATUS',kind:cs3ErrorKind(msg.kind)})}
  catch(_e){return {ok:false,error:'failed-response-proof-unavailable'}}
  if(proof?.ok!==true||proof.conversation!==msg.conversation||
     proof.fingerprint!==msg.fingerprint||proof.sourceSignature!==msg.sourceSignature||
     !proof.sourceExact||!proof.responseFailureNoRetry||!proof.composerSafe||
     !proof.generationIdle||!proof.noAssistantAfterUser||!proof.limitFree||!proof.securityFree)
   return {ok:false,error:'failed-response-not-verified'};
  // This transaction commits the *one-shot* fence before DOM insertion. It is
  // never erased after a lost ack, crash or click that cannot be confirmed.
  return serialized(async()=>{
   if(userPausePendingTabs.has(id)||await emergencyStopped(id)||
      await currentConversation(id)!==msg.conversation)
    return {ok:false,error:'source-changed-or-stopped'};
   const all=await read(SKEY,{}),ledgers=await read(CKEY,{});
   initializeLedger(ledgers,all,msg.conversation);
   const local=all[String(id)],ledger=ledgers[msg.conversation];
   const state=mergedTab(local,ledger,msg.conversation);
   if(!local?.enabled||local.paused||state.pending||state.handoff||
      state.securityHold||state.sendSafetyBlock||maximumReached(state)||
      (msg.kind!=='assistant-partial'&&state.count<=0)||!state.lastDone||errorFenceBlocks(ledger.errorContinue,msg.kind,msg.fingerprint,state.lastDone)||
      ledger.ownerTabId!==id)return {ok:false,error:'already-attempted-or-not-safe'};
   const claimId=Date.now()+'-'+(++deliveryRetryClaimSequence);
   ledger.errorContinue={conversation:msg.conversation,fingerprint:msg.fingerprint,
    sourceSignature:msg.sourceSignature,sourceTabId:id,claimId,kind:cs3ErrorKind(msg.kind),
    ladderStep:(()=>{const p=ledger.errorContinue;return msg.kind==='retry-exhausted'&&p?.kind==='retry-exhausted'&&p.ladderLastDone===state.lastDone?(p.ladderStep||0)+1:(msg.kind==='retry-exhausted'?1:0)})(),
    ladderLastDone:state.lastDone,
    attempts:(ledger.errorContinue?.attempts||0)+1,
    phase:'pre-click',claimedAt:Date.now()};
   await write(CKEY,ledgers);
   return {ok:true,claimId};
  });
 }
 if(msg.type==='CS3_MARK_ERROR_CONTINUE_CLICKED'){
  if(userPausePendingTabs.has(id)||await emergencyStopped(id))return {ok:false,error:'user-stopped'};
  const owner=await claimConversation(id,msg.conversation,true);
  if(!owner.ok)return owner;
  let proof;
  try{proof=await cs3SendBoundTabMessage(id,{type:'CS3_ERROR_CONTINUE_PRECLICK_STATUS',kind:cs3ErrorKind(msg.kind)})}
  catch(_e){return {ok:false,error:'preclick-page-unavailable'}}
  if(proof?.ok!==true||proof.conversation!==msg.conversation||
     proof.fingerprint!==msg.fingerprint||proof.sourceSignature!==msg.signature||!proof.sourceExact||
     !proof.responseFailureNoRetry||!proof.composerSafe||
     !proof.generationIdle||!proof.noAssistantAfterUser||!proof.limitFree||!proof.securityFree)
   return {ok:false,error:'preclick-page-not-safe'};
  return serialized(async()=>{
   if(userPausePendingTabs.has(id)||await emergencyStopped(id)||
      await currentConversation(id)!==msg.conversation)return {ok:false,error:'source-changed-or-stopped'};
   const all=await read(SKEY,{}),ledgers=await read(CKEY,{});
   const local=all[String(id)],ledger=ledgers[msg.conversation];
   const claim=ledger?.errorContinue,state=mergedTab(local,ledger,msg.conversation);
   if(!local?.enabled||local.paused||state.pending||state.handoff||
      state.securityHold||state.sendSafetyBlock||maximumReached(state)||
      claim?.phase!=='pre-click'||claim.claimId!==msg.claimId||
      claim.fingerprint!==msg.fingerprint||claim.sourceTabId!==id||
      claim.sourceSignature!==msg.signature||ledger.ownerTabId!==id)
    return {ok:false,error:'one-shot-click-not-authorized'};
   claim.phase='clicked';claim.clickedAt=Date.now();
   await write(CKEY,ledgers);
   return {ok:true};
  });
 }
 if(msg.type==='CS3_CONFIRM_ERROR_CONTINUE'){
  if(msg.evidence!=='confirmed-user-turn')
   return {ok:false,error:'no-send-confirmation-evidence'};
  return serialized(async()=>{
   const all=await read(SKEY,{}),ledgers=await read(CKEY,{});
   const local=all[String(id)],ledger=ledgers[msg.conversation];
   const claim=ledger?.errorContinue;
   if(!local||claim?.phase!=='clicked'||
      claim.claimId!==msg.claimId||claim.fingerprint!==msg.fingerprint||
      claim.sourceTabId!==id)return {ok:false,error:'confirmation-claim-mismatch'};
   claim.phase='confirmed';claim.confirmedAt=Date.now();
   // Count the new continuation once, only when a same-tab fresh click
   // witness has confirmed it, never when an error strip merely disappeared.
   // Peer tabs on the same conversation need a counter offset so that their
   // displayed counts do not jump. When no such peer is altered, saving the
   // entire canonical tab map again is unnecessary: the durable click fence
   // and count are in CKEY, which must always be written before success.
   const tabsBeforeConfirmation=JSON.stringify(all);
   isolateOtherTabCounts(all,msg.conversation,id,1);
   ledger.count=Math.max(0,ledger.count||0)+1;
   ledger.segmentCount=segmentCount(ledger)+1;
   const peerTabOffsetsChanged=JSON.stringify(all)!==tabsBeforeConfirmation;
   const confirmationChanges={[CKEY]:ledgers};
   if(peerTabOffsetsChanged)confirmationChanges[SKEY]=all;
   // If peer offsets were changed, keep them atomic with the counted send;
   // never split a dual-key confirmation into two writes.
   await chrome.storage.local.set(confirmationChanges);
   if(typeof storageQueueDiagnostics!=='undefined'){
    if(peerTabOffsetsChanged)storageQueueDiagnostics.errorContinueDualKeyWrites=(storageQueueDiagnostics.errorContinueDualKeyWrites||0)+1;
    else storageQueueDiagnostics.errorContinueLedgerOnlyWrites=(storageQueueDiagnostics.errorContinueLedgerOnlyWrites||0)+1;
   }
   return {ok:true,state:mergedTab(local,ledger,msg.conversation)};
  });
 }
 if(msg.type==='CS3_CLAIM_DELIVERY_RETRY'){
  if(typeof msg.conversation!=='string'||!msg.conversation||typeof msg.fingerprint!=='string'||
     !/^[0-9]+:[0-9]+:[0-9a-f]+$/.test(msg.fingerprint))return {ok:false,error:'invalid-retry-identification'};
  const userInitiated=msg.userInitiated===true;
  const owner=await claimConversation(id,msg.conversation);if(!owner.ok)return owner;
  const prior=await tabState(id);
  if(!prior.enabled||prior.paused)return {ok:false,error:'not-enabled'};
  // v2.4.17.3: only a CLAIMED continuation (click may have happened) is an
  // uncertain send. An UNCLAIMED scheduled continuation never clicked anything;
  // it used to deadlock in-place Retry forever after "Error in message stream".
  if(prior.pending?.claimedAt)return {ok:false,error:'pending-send-uncertain'};
  // Inactive (failed OR stopped) HANDOFF records must not prevent Retry of
  // an already failed ChatGPT delivery. NEVER release the HANDOFF fence for a
  // new continuation; require the original physical source tab and fresh
  // page verification before any in-place Retry is authorized.
  const workflow=(await read(HKEY,{}))[msg.conversation];
  const outstanding=!!prior.handoff&&!prior.handoff.completedAt;
  const inactiveTransfer=outstanding&&workflow?.conversation===msg.conversation&&
   workflow.sourceTabId===id&&['failed','stopped'].includes(workflow.phase);
  if(outstanding&&!inactiveTransfer)return {ok:false,error:'handoff-prepared'};
  const previous=prior.deliveryRetry?.conversation===msg.conversation&&prior.deliveryRetry.fingerprint===msg.fingerprint?prior.deliveryRetry:null;
  const security=prior.securityRetry?.conversation===msg.conversation&&prior.securityRetry.fingerprint===msg.fingerprint?prior.securityRetry:null;
  const retryAlreadyMade=!!(previous||security);
  const secondAutoAvailable=!!previous&&!previous.autoSecondAttemptedAt&&!previous.manualAttemptedAt&&!security;
  const thirdAutoAvailable=!!previous&&!!previous.autoSecondAttemptedAt&&!previous.autoThirdAttemptedAt&&!previous.manualAttemptedAt&&!security;
  const nextAutoAvailable=secondAutoAvailable||thirdAutoAvailable;
  if(retryAlreadyMade&&!userInitiated){
   if(!nextAutoAvailable)return {ok:false,error:'already-attempted',attemptedAt:previous?.autoThirdAttemptedAt||previous?.autoSecondAttemptedAt||previous?.manualAttemptedAt||previous?.attemptedAt||security?.attemptedAt};
   const lastAttemptAt=thirdAutoAvailable?previous.autoSecondAttemptedAt:previous.attemptedAt;
   const waitMs=thirdAutoAvailable?45000:DELIVERY_SECOND_RETRY_WAIT_MS;
   const remaining=waitMs-(Date.now()-lastAttemptAt);
   if(remaining>0)return {ok:false,error:'retry-cooldown',attemptedAt:lastAttemptAt,remainingMs:remaining};
  }
  if(userInitiated){
   if(!retryAlreadyMade)return {ok:false,error:'automatic-attempt-not-recorded'};
   if(previous?.manualAttemptedAt)return {ok:false,error:'manual-retry-already-attempted',attemptedAt:previous.manualAttemptedAt};
   if(Date.now()-(previous?.autoThirdAttemptedAt||previous?.autoSecondAttemptedAt||previous?.attemptedAt||security?.attemptedAt||0)<15000)return {ok:false,error:'retry-cooldown'};
  }
  // Always demand live evidence for an AUTOMATIC SECOND retry, as well as
  // FAILED/SUBMITTED HANDOFF and manual attempts. An old claim is never
  // enough: require the exact same visible failure and an idle, empty page.
  if(prior.handoff?.completedAt||inactiveTransfer||userInitiated||nextAutoAvailable){
   let verified;
   try{verified=await cs3SendBoundTabMessage(id,{type:'CS3_DELIVERY_STATUS'})}catch(_e){return {ok:false,error:'retry-page-verification-failed'}}
   if(!verified?.ok||verified.conversation!==msg.conversation||verified.fingerprint!==msg.fingerprint||
      !verified.hasRetry||verified.generating||!verified.composerEmpty||verified.platformLimit||verified.kind==='security-challenge')
    return {ok:false,error:'retry-page-not-safe'};
  }
  // Atomically recheck both the HANDOFF phase and the durable retry record.
  // This prevents races between worker pollers, a new HANDOFF and two clicks.
  const claimId=++deliveryRetryClaimSequence;
  return await serialized(async()=>{
   const all=await read(SKEY,{}),ledgers=await read(CKEY,{}),workflows=await read(HKEY,{});
   initializeLedger(ledgers,all,msg.conversation);
   const local=all[String(id)],ledger=ledgers[msg.conversation];
   if(!local?.enabled||local.paused)return {ok:false,error:'not-enabled'};
   if(local.pending?.claimedAt)return {ok:false,error:'pending-send-uncertain'};
   // The retry re-runs the FAILED response; an unclaimed timer for a send that
   // was never clicked must not also fire a duplicate continuation. Drop it in
   // the same atomic write that records the retry claim.
   const droppedUnclaimedPending=!!local.pending;
   if(droppedUnclaimedPending)all[String(id)]={...local,pending:null};
   if(ledger.handoff&&!ledger.handoff.completedAt){
    const latest=workflows[msg.conversation];
    if(!latest||latest.conversation!==msg.conversation||latest.sourceTabId!==id||
       !['failed','stopped'].includes(latest.phase))
     return {ok:false,error:'handoff-prepared'};
   }
   const old=ledger.deliveryRetry?.conversation===msg.conversation&&ledger.deliveryRetry.fingerprint===msg.fingerprint?ledger.deliveryRetry:null;
   const oldSecurity=ledger.securityRetry?.conversation===msg.conversation&&ledger.securityRetry.fingerprint===msg.fingerprint?ledger.securityRetry:null;
   if(userInitiated){
    if((!old&&!oldSecurity)||old?.manualAttemptedAt)return {ok:false,error:'manual-retry-already-attempted'};
    if(Date.now()-(old?.autoThirdAttemptedAt||old?.autoSecondAttemptedAt||old?.attemptedAt||oldSecurity?.attemptedAt||0)<15000)return {ok:false,error:'retry-cooldown'};
    ledger.deliveryRetry={...(old||{conversation:msg.conversation,fingerprint:msg.fingerprint,attemptedAt:oldSecurity.attemptedAt}),manualAttemptedAt:Date.now(),claimId};
   }else if(old||oldSecurity){
    if(oldSecurity||!old||old.autoThirdAttemptedAt||old.manualAttemptedAt)
     return {ok:false,error:'already-attempted',attemptedAt:old?.autoThirdAttemptedAt||old?.autoSecondAttemptedAt||old?.manualAttemptedAt||old?.attemptedAt||oldSecurity?.attemptedAt};
    const isThird=!!old.autoSecondAttemptedAt;
    const lastAttemptAt=isThird?old.autoSecondAttemptedAt:old.attemptedAt;
    const waitMs=isThird?45000:DELIVERY_SECOND_RETRY_WAIT_MS;
    const remaining=waitMs-(Date.now()-lastAttemptAt);
    if(remaining>0)return {ok:false,error:'retry-cooldown',attemptedAt:lastAttemptAt,remainingMs:remaining};
    ledger.deliveryRetry=isThird?{...old,autoThirdAttemptedAt:Date.now(),claimId}:{...old,autoSecondAttemptedAt:Date.now(),claimId};
   }else{
    ledger.deliveryRetry={conversation:msg.conversation,fingerprint:msg.fingerprint,attemptedAt:Date.now(),claimId};
   }
   if(droppedUnclaimedPending)await chrome.storage.local.set({[CKEY]:ledgers,[SKEY]:all});
   else await write(CKEY,ledgers);
   return {ok:true,attemptedAt:ledger.deliveryRetry.autoThirdAttemptedAt||ledger.deliveryRetry.autoSecondAttemptedAt||ledger.deliveryRetry.manualAttemptedAt||ledger.deliveryRetry.attemptedAt};
  });
 }
 if(msg.type==='CS3_SEND_NOW'){
  if(userPausePendingTabs.has(id))return {ok:false,error:'user-pause-pending'};
  const terminal=await recoverTerminalHandoff(id);if(terminal?.verified||terminal?.existing)return {ok:false,error:'handoff-platform-limit'};
  const s=await tabState(id),p=s.pending;
  if(!s.enabled||s.paused||s.handoff||!p||p.claimedAt||p.phase==='waiting-for-empty-composer'||p.conversation!==msg.conversation||p.signature!==msg.signature||maximumReached(s))return {ok:false,error:'no-matching-unclaimed-continue'};
  // A real user's Continue Now should not queue behind routine passive UI
  // writes. Use the existing bounded priority transaction lane, like one-use
  // Send claims; STOP/PAUSE vetoes and durable revalidation remain in place.
  // The prior success check could accept an unchanged pending entry after a
  // concurrent Pause, Disable, HANDOFF or maximum-limit update. Stamp this
  // exact transaction and acknowledge only the committed matching request.
  const nowToken=Date.now()+'-'+(++exactDraftClaimSequence);
  const next=await change(id,x=>!userPausePendingTabs.has(id)&&!maximumReached(x)&&
   x.enabled&&!x.paused&&!x.handoff&&!x.securityHold&&!x.sendSafetyBlock&&
   x.pending?.signature===msg.signature&&x.pending?.signature===p.signature&&
   !x.pending.claimedAt&&x.pending.phase!=='waiting-for-empty-composer'&&
   x.pending.conversation===msg.conversation?
    {...x,pending:{...x.pending,dueAt:Date.now(),manualNowRequestToken:nowToken}}:x,null,true);
  const accepted=!userPausePendingTabs.has(id)&&next.enabled&&!next.paused&&
   !next.handoff&&!next.securityHold&&!next.sendSafetyBlock&&
   !!next.pending&&!next.pending.claimedAt&&
   next.pending.manualNowRequestToken===nowToken&&
   next.pending.signature===p.signature&&next.pending.conversation===msg.conversation;
  return {ok:accepted,error:accepted?undefined:'continue-now-state-changed',state:next};
 }
 if(msg.type==='CS3_CLAIM_EXACT_DRAFT_NOW'){
  if(userPausePendingTabs.has(id))return {ok:false,error:'user-pause-pending'};
  // Only an explicit user click or (v2.4.60) the automatic exact-phrase path can invoke this. It permits sending the exact
  // configured continuation already in the composer, not an arbitrary draft. The automatic path must also be due.
  const terminal=await recoverTerminalHandoff(id);
  if(terminal?.verified||terminal?.existing)return {ok:false,error:'handoff-platform-limit'};
  const owner=await claimConversation(id,msg.conversation,true);if(!owner.ok)return owner;
  const s=await fastTabState(id),p=s.pending;
  if(!s.enabled||s.paused||s.handoff||!p||p.claimedAt||p.signature!==msg.signature||
    p.conversation!==msg.conversation||maximumReached(s))
    return {ok:false,error:'no-safe-pending-continuation'};
  if(msg.automatic===true&&!(p.dueAt<=Date.now()))return {ok:false,error:'not-due'};
  const claimMarker=Date.now()+'-'+(++exactDraftClaimSequence);
  const next=await change(id,async x=>{
    if(userPausePendingTabs.has(id)||!x.enabled||x.paused||x.handoff||!x.pending||x.pending.claimedAt||
       x.pending.signature!==msg.signature||x.pending.conversation!==msg.conversation||
       maximumReached(x))return x;
    // A Pause all and Resume all can move the deadline after the check above.
    if(msg.automatic===true&&!(x.pending.dueAt<=Date.now()))return x;
    const hold=await scReviewPending(x,msg,false,sender.documentId);if(hold)return hold;
    return {...x,pending:{...x.pending,claimedAt:Date.now(),phase:'pre-click',
      exactDraftClaimMarker:claimMarker,claimToken:claimMarker,claimedPhrase:x.settings.phrase,retryCount:x.pending.retryCount||0}};
  },null,true);
  // Only the call that actually updated storage owns this claim. A competing
  // request must NOT succeed merely because another request left claimedAt set.
  return {ok:!userPausePendingTabs.has(id)&&!!next.pending?.claimedAt&&next.pending.signature===msg.signature&&
    next.pending.exactDraftClaimMarker===claimMarker,state:next};
 }
 if(msg.type==='CS3_CLAIM'){
  // Numeric-only worker timing (ms). A previously established conversation
  // owner may be verified with a read-only snapshot; the final reservation
  // STILL checks owner, foreign claims and STOP in the atomic write lane.
  const t0=Date.now(),timing={recoverMs:null,recoverCached:false,ownerMs:null,stateMs:null,changeMs:null,totalMs:null,
   ownerFastPath:false};
  const done=r=>{timing.totalMs=Date.now()-t0;return {...r,timing}};
  // The page has a bounded 25s response window. A worker request may sit
  // behind another Chrome storage write long after the page timed out. Do not
  // claim a pending send after its caller has abandoned this request. This
  // check must also run *inside* the exclusive serialized change transaction.
  const claimExpired=()=>Number.isSafeInteger(msg.sendFenceDeadlineAt)&&
   msg.sendFenceDeadlineAt>0&&Date.now()>=msg.sendFenceDeadlineAt;
  const expiredClaim=()=>done({ok:false,error:'claim-authorization-deadline-expired'});
  if(claimExpired())return expiredClaim();
  if(userPausePendingTabs.has(id))return done({ok:false,error:'user-pause-pending'});
  if(!msg.conversation||await (typeof cs3BoundedObserveConversation==='function'?cs3BoundedObserveConversation(id):currentConversation(id))!==msg.conversation)
   return done({ok:false,error:'conversation-url-mismatch'});
  const tRecover=Date.now();
  const terminal=await cs3RecoverTerminalForClaim(id,msg.conversation,timing);timing.recoverMs=Date.now()-tRecover;
  if(terminal?.verified||terminal?.existing)return done({ok:false,error:'handoff-platform-limit'});
  if(claimExpired())return expiredClaim();
  const tState=Date.now();
  // Do not enqueue a passive owner heartbeat while preparing to claim: the
  // successful claim will renew ownerSeenAt as part of its durable commit.
  let s=await fastTabState(id,{skipOwnerHeartbeat:true});timing.stateMs=Date.now()-tState;
  const tOwner=Date.now();
  if(claimExpired())return expiredClaim();
  const knownOwner=s.enabled&&!s.paused&&!s.securityHold&&!s.handoff&&!s.sendSafetyBlock&&
   s.ownerTabId===id&&s.conversation===msg.conversation;
  if(!knownOwner){
   // Preserve the original fully serialized takeover checks for first-time
   // ownership, stale owners and uncertain/multi-tab cases. A read-only
   // snapshot never grants ownership to a different tab.
   const owner=await claimConversation(id,msg.conversation,true);
   if(!owner.ok)return done(owner);
   const refreshedAt=Date.now();
   s=await fastTabState(id,{skipOwnerHeartbeat:true});
   timing.stateMs+=Date.now()-refreshedAt;
  }else timing.ownerFastPath=true;
  timing.ownerMs=Date.now()-tOwner;
  if(claimExpired())return expiredClaim();
  const p=s.pending;
  if(!s.enabled||s.paused||s.handoff||s.securityHold||s.sendSafetyBlock||!p||p.claimedAt||
    p.phase==='waiting-for-empty-composer'||p.signature!==msg.signature||p.conversation!==msg.conversation||
    Date.now()<p.dueAt||maximumReached(s))return done({ok:false,error:'not-due'});
  // A second concurrent request must NOT receive ok:true merely because
  // the first request already wrote claimedAt.
  const claimToken=Date.now()+'-'+(++exactDraftClaimSequence);
  const tChange=Date.now();
  const next=await change(id,async function autoContinueClaim(x,context){
   const ledger=context?.ledger,all=context?.all;
   // The read-only fast path may race with a different tab taking ownership.
   // Recheck the exact owner and cross-tab send fences INSIDE this transaction;
   // an observation alone never authorizes Send.
   if(claimExpired()||context?.conversation!==msg.conversation||!ledger||!all||
      ledger.ownerTabId!==id||ledger.uncertainCrossTabSend||
      Object.entries(all).some(([otherId,row])=>Number(otherId)!==id&&
       legacyConversation(row)===msg.conversation&&row?.pending?.conversation===msg.conversation&&!!row.pending.claimedAt)||
      userPausePendingTabs.has(id)||!x.enabled||x.paused||x.handoff||x.securityHold||x.sendSafetyBlock||
      x.pending?.signature!==p.signature||x.pending?.claimedAt||
      x.pending?.conversation!==msg.conversation||x.pending?.phase==='waiting-for-empty-composer'||
      Date.now()<x.pending.dueAt||maximumReached(x))return x;
   const hold=await scReviewPending(x,msg,false,sender.documentId);if(hold)return hold;
   ledger.ownerSeenAt=Date.now();
   return {...x,pending:{...x.pending,claimedAt:Date.now(),phase:'pre-click',
    claimToken,claimedPhrase:x.settings.phrase,retryCount:x.pending.retryCount||0}};
  },null,true);
  timing.changeMs=Date.now()-tChange;
  const emergency=await emergencyStopped(id);
  const conversationStillCurrent=await (typeof cs3BoundedObserveConversation==='function'?cs3BoundedObserveConversation(id):currentConversation(id))===msg.conversation;
  // A chrome.storage.local.set may complete after the response deadline.
  // Preserve any already-persisted pre-click fence for safe recovery, but
  // never return an expired authorization to click Send.
  const stillValid=!claimExpired();
  return done({ok:stillValid&&conversationStillCurrent&&!userPausePendingTabs.has(id)&&!emergency&&!!next.pending?.claimedAt&&
   next.pending.signature===p.signature&&next.pending.claimToken===claimToken,
   error:stillValid?undefined:'claim-authorization-deadline-expired',state:next});
 }
 if(msg.type==='CS3_MARK_CLICKED'){
  const sendTiming={receivedAt:Date.now()};
  // The content script may have already timed out without clicking Send.
  // Reject expired queued requests before (and inside) the durable transition;
  // a late Chrome storage.set itself is still conservatively fenced.
  const expired=()=>Number.isSafeInteger(msg.sendFenceDeadlineAt)&&
   msg.sendFenceDeadlineAt>0&&Date.now()>=msg.sendFenceDeadlineAt;
  if(expired())return {ok:false,error:'click-authorization-deadline-expired'};
  if(userPausePendingTabs.has(id))return {ok:false,error:'user-pause-pending'};
  if(await emergencyStopped(id))return {ok:false,error:'user-stop-safety-hold'};
  if(!msg.conversation||await (typeof cs3BoundedObserveConversation==='function'?cs3BoundedObserveConversation(id):currentConversation(id))!==msg.conversation)
   return {ok:false,error:'conversation-url-mismatch'};
  // The earlier, already durable pre-click claim owns the conversation.
  // Check that ownership INSIDE the same exclusive transaction that changes
  // pre-click -> clicked. Do not enqueue a second claimConversation transaction:
  // under storage pressure it could take minutes before Send is authorized.
  // Fail closed rather than steal another tab's ownership at click time.
  let transitioned=false,denied='authorization-state-changed';
  const s=await change(id,async (x,context)=>{
   const ledger=context?.ledger,all=context?.all;
   if(expired()){denied='click-authorization-deadline-expired';return x;}
   if(context?.conversation!==msg.conversation||!ledger||!all){denied='conversation-url-mismatch';return x;}
   if(ledger.uncertainCrossTabSend){denied='conversation-unconfirmed-send-from-closed-tab';return x;}
   if(ledger.ownerTabId!==id){denied='conversation-owner-not-verified';return x;}
   const foreignClaim=Object.entries(all).some(([otherId,row])=>Number(otherId)!==id&&
    legacyConversation(row)===msg.conversation&&row?.pending?.conversation===msg.conversation&&!!row.pending.claimedAt);
   if(foreignClaim){denied='conversation-send-in-flight-another-tab';return x;}
   if(userPausePendingTabs.has(id)||!x.enabled||x.paused||x.securityHold||maximumReached(x)||x.handoff||
      x.sendSafetyBlock||x.pending?.signature!==msg.signature||x.pending?.conversation!==msg.conversation||
      !x.pending?.claimedAt||x.pending.phase!=='pre-click'||
      (typeof x.pending.claimedPhrase==='string'&&x.pending.claimedPhrase!==x.settings.phrase))return x;
   if(Object.hasOwn(msg,'clickClaimToken')&&msg.clickClaimToken!==x.pending.claimToken)return x;
   const hold=await scReviewPending(x,msg,false,sender.documentId);
   if(hold){denied='continuation-policy-paused';return hold}
   if(expired()||userPausePendingTabs.has(id))return x;
   transitioned=true;
   ledger.ownerSeenAt=Date.now();
   return {...x,pending:{...x.pending,phase:'clicked',clickedAt:Date.now(),timingDocument:sender.documentId||null}};
  },null,true,'auto-continue-click-authorization');
  sendTiming.durableTransitionAt=Date.now();
  const emergency=await emergencyStopped(id);sendTiming.stopCheckAt=Date.now();
  // A tab may have navigated while its request waited for the storage lane.
  // Even after a durable click fence, NEVER return Send authorization for a
  // different live conversation; leave the uncertain fence intact for review.
  const sameLiveConversation=await (typeof cs3BoundedObserveConversation==='function'?cs3BoundedObserveConversation(id):currentConversation(id))===msg.conversation;
  sendTiming.navigationRecheckedAt=Date.now();
  // The original page-side request may already have returned a timeout.
  // Never produce an affirmative authorization after that deadline.
  const validAtAck=!expired();
  return {ok:validAtAck&&sameLiveConversation&&!userPausePendingTabs.has(id)&&!emergency&&transitioned&&s.pending?.phase==='clicked'&&
   s.pending.signature===msg.signature&&s.pending.conversation===msg.conversation,
   error:!validAtAck?'click-authorization-deadline-expired':!sameLiveConversation?'conversation-url-mismatch':transitioned?undefined:denied,state:s,timing:sendTiming};
 }
 if(msg.type==='CS3_RECOVER_PRECLICK'){
  // A page can time out while this recovery is still queued or waiting for
  // an independent page witness. A late response must NEVER release a newer
  // claim or act as permission for another Send.
  const invalidDeadline=msg.recoveryDeadlineAt!==undefined&&
   (!Number.isSafeInteger(msg.recoveryDeadlineAt)||msg.recoveryDeadlineAt<=0);
  const expired=()=>msg.recoveryDeadlineAt!==undefined&&Date.now()>=msg.recoveryDeadlineAt;
  if(invalidDeadline)return {ok:false,error:'invalid-preclick-recovery-deadline'};
  if(expired())return {ok:false,error:'preclick-recovery-deadline-expired'};
  if(userPausePendingTabs.has(id)||await emergencyStopped(id)||
     await (typeof cs3BoundedObserveConversation==='function'?cs3BoundedObserveConversation(id):currentConversation(id))!==msg.conversation)
   return {ok:false,error:'preclick-recovery-source-stopped-or-changed'};
  const previous=await tabState(id),p=previous.pending;
  if(expired())return {ok:false,error:'preclick-recovery-deadline-expired'};
  // Legacy records with no claimToken are eligible only for a tokenless
  // legacy request. Modern claims must match their exact attempt token.
  if(!previous.enabled||previous.paused||previous.handoff||previous.securityHold||
     previous.sendSafetyBlock||!p?.claimedAt||p.phase!=='pre-click'||
     p.signature!==msg.signature||p.conversation!==msg.conversation||
     p.claimToken!==msg.claimToken||Date.now()-p.claimedAt<15000)
   return {ok:false,error:'no-stale-preclick-claim'};
  let proof;
  try{proof=await cs3SendBoundTabMessage(id,{type:'CS3_SAFE_RESUME',signature:p.signature,conversation:p.conversation})}
  catch(e){return {ok:false,error:'content-unavailable'}}
  if(expired())return {ok:false,error:'preclick-recovery-deadline-expired'};
  // v2.4.36: SAFE_RESUME refuses a non-empty composer, but after a pre-click claim the composer legitimately holds the
  // extension's OWN worker-proven draft (DEBUG v2.4.34: stuck in 'pre-click-recovery-wait', composer = the continue phrase).
  // That deadlocked every recovery. When the page proves ONLY that (same answer, idle, no newer user content, composer text
  // equals the configured phrase) and the persisted ownedDraft is ready, un-revoked and bound to this exact claim, hand the
  // claim over to the existing guarded 'waiting-for-empty-composer' owned-draft path (same transition CS3_PRECLICK_FAILED
  // 'composer-not-empty' makes). No send is authorized here; reuse still needs 3 s of stable signature, no trusted user
  // input after the draft, and its single recovery attempt.
  const ownedDraftOnly=proof?.ok===true&&proof.safe!==true&&proof.reason==='composer-not-empty'&&
   proof.composerMatchesPhrase===true&&proof.originMatching===true&&proof.activeGeneration!==true&&
   proof.newerUserContent!==true&&p.ownedDraft?.ready===true&&!p.ownedDraft.revoked&&
   (p.ownedDraft.claimToken===p.claimToken||
    // v2.4.56: repair records already drifted by the old reclaim (marker bound to the pre-reclaim token).
    (/-owned-/.test(String(p.claimToken))&&Math.abs(Number(p.ownedDraft.recoveredAt)-Number(p.claimedAt))<=1000))&&
   cs3OwnedRecoveryAllowed(p)&&!p.manualStalledResume;
  // v2.4.56: a pre-click claim holding EXACTLY the configured phrase with NO marker (ack never recorded). Hand it to the guarded
  // adopt path (CS3_ADOPT_OWNED_DRAFT); nothing is typed or sent here.
  const unmarkedOwnedPhrase=!ownedDraftOnly&&proof?.ok===true&&proof.safe!==true&&proof.reason==='composer-not-empty'&&
   proof.composerMatchesPhrase===true&&proof.originMatching===true&&proof.activeGeneration!==true&&
   proof.newerUserContent!==true&&!p.ownedDraft&&!p.manualStalledResume&&
   String(p.claimedPhrase||'').trim()===((previous.settings?.phrase||'').trim()||'Continue');
  if(!ownedDraftOnly&&!unmarkedOwnedPhrase&&(proof?.ok!==true||proof.safe!==true))
   return {ok:false,error:proof?.reason||'page-not-safe'};
  // An independent page proof can become stale during asynchronous work.
  if(userPausePendingTabs.has(id)||await emergencyStopped(id)||
     await (typeof cs3BoundedObserveConversation==='function'?cs3BoundedObserveConversation(id):currentConversation(id))!==msg.conversation)
   return {ok:false,error:'preclick-recovery-source-stopped-or-changed'};
  if(expired())return {ok:false,error:'preclick-recovery-deadline-expired'};
  let recovered=false;
  const s=await change(id,(x,context)=>{
   // This callback runs in the exclusive storage write lane. Recheck the
   // same attempt, current ledger conversation, STOP/Pause and expiry there.
   if(expired()||userPausePendingTabs.has(id)||context?.conversation!==msg.conversation||
      !x.enabled||x.paused||x.handoff||x.securityHold||x.sendSafetyBlock||
      x.pending?.signature!==p.signature||x.pending?.conversation!==p.conversation||
      x.pending?.claimedAt!==p.claimedAt||x.pending?.claimToken!==msg.claimToken||
      x.pending?.phase!=='pre-click')return x;
   recovered=true;
   if(ownedDraftOnly)return {...x,pending:{...x.pending,claimedAt:null,phase:'waiting-for-empty-composer',
    failureStage:'recovered-owned-draft-preclick',ownedDraft:{...x.pending.ownedDraft,claimToken:x.pending.claimToken}}};
   if(unmarkedOwnedPhrase)return {...x,pending:{...x.pending,claimedAt:null,phase:'waiting-for-empty-composer',
    failureStage:'composer-not-empty'}};
   return {...x,pending:{...x.pending,claimedAt:null,dueAt:Date.now()+1000,
    failureStage:'recovered-verified-preclick'}};
  },null,true,'auto-continue-preclick-recovery');
  // A storage write may finish after the caller's 25s wait elapsed. Such
  // a late result cannot be interpreted by this request as authorization.
  const stillValid=!expired()&&!userPausePendingTabs.has(id)&&
   !await emergencyStopped(id)&&await (typeof cs3BoundedObserveConversation==='function'?cs3BoundedObserveConversation(id):currentConversation(id))===msg.conversation;
  return {ok:stillValid&&recovered&&s.pending?.claimedAt===null&&
   s.pending?.signature===msg.signature&&s.pending?.conversation===msg.conversation,
   error:!stillValid?'preclick-recovery-deadline-or-source-changed':
    recovered?undefined:'preclick-claim-changed',state:s};
 }
 if(msg.type==='CS3_PRECLICK_FAILED'){
  let matchingClaim=false;
  const s=await change(id,x=>{
   const p=x.pending;
   // A report can spend minutes behind another Chrome storage operation.
   // Only the EXACT claim that failed may be released. Never let an old
   // response reset the claim or owned draft of a newer attempt with the
   // same assistant signature. Legacy tokenless records remain compatible.
   if(!x.enabled||x.paused||!p?.claimedAt||p.phase!=='pre-click'||
      p.signature!==msg.signature||p.conversation!==msg.conversation||
      p.claimToken!==msg.claimToken)return x;
   matchingClaim=true;
   // STOP and DISABLE are authoritative even if a delayed page-side failure
   // report arrives later; keep the claim until it can be safely examined.
   // A manually approved unanswered-user send never retries automatically.
   // Before-click failures may be retried only by another explicit user choice.
   if(p.manualStalledResume)return {...x,pending:null};
   // Composer text is a user-owned draft, not a technical retry. It must
   // never be overwritten, nor leave the one-use claim permanently held.
   // v2.4.55: the page reports ownedPhraseExact only when the composer holds EXACTLY the configured phrase and no trusted user input
   // happened since the claim. Without a marker the phrase typed by THIS attempt was treated as user text forever (stall at
   // waiting-for-empty-composer). Record the marker here; the reclaim path still re-verifies the live page (CS3_OWNED_DRAFT_GUARD).
   if(msg.stage==='composer-not-empty'){
    const phraseNow=(x.settings?.phrase||'').trim()||'Continue';
    const inferred=!p.ownedDraft&&msg.ownedPhraseExact===true&&!!p.claimToken&&String(p.claimedPhrase||'').trim()===phraseNow;
    return {...x,pending:{...p,claimedAt:null,phase:'waiting-for-empty-composer',failureStage:msg.stage,
     ...(inferred?{ownedDraft:{claimToken:p.claimToken,ready:true,readyAt:Date.now(),revoked:false,inferred:true}}:{}),
     // v2.4.56: same drift repair as RECOVER_PRECLICK - a marker left bound to the pre-reclaim token is rebound to this reclaim's token.
     ...(p.ownedDraft&&/-owned-/.test(String(p.claimToken))&&Math.abs(Number(p.ownedDraft.recoveredAt)-Number(p.claimedAt))<=1000?{ownedDraft:{...p.ownedDraft,claimToken:p.claimToken}}:{})}};
   }
   const retries=(p.retryCount||0)+1;
   if(retries>2)return {...x,pending:{...p,phase:'pre-click-failed',failureStage:msg.stage}};
   return {...x,pending:{...p,claimedAt:null,dueAt:Date.now()+5000,retryCount:retries,failureStage:msg.stage}};
  });return {ok:matchingClaim,state:s,
   error:matchingClaim?undefined:'preclick-claim-changed-or-no-longer-active'};
 }
 if(msg.type==='CS3_CONFIRM'){
  // Match the exact claimed attempt. An old delayed confirmation must never
  // close a newer claim, and a confirmation may never authorize another Send.
  const allowed=['confirmed-user-turn','confirmed-post-click-generation','ordered-transcript-post-click',
   'delivery-failed-user-turn-visible'];
  if(msg.evidence!==undefined&&!allowed.includes(msg.evidence))
   return {ok:false,error:'invalid-confirmation-evidence',state:await tabState(id)};
  // v2.4.58: the clicked phrase is visible but ChatGPT failed to deliver it. Re-verify the live
  // page independently (same check as the in-place Retry claim) before closing the claim.
  if(msg.evidence==='delivery-failed-user-turn-visible'){
   let v=null;try{v=await cs3SendBoundTabMessage(id,{type:'CS3_DELIVERY_STATUS'})}catch(_e){}
   if(!v?.ok||v.conversation!==msg.conversation||!v.hasRetry||v.generating||!v.composerEmpty||
      v.platformLimit||v.kind==='security-challenge')
    return {ok:false,error:'delivery-failure-not-verified',state:await tabState(id)};
  }
  let committed=false;
  const s=await change(id,x=>{
   const p=x.pending;
   if(p?.signature!==msg.signature||p?.conversation!==msg.conversation||
      !p.claimedAt||p.phase!=='clicked'||
      (msg.claimToken!==undefined&&p.claimToken!==msg.claimToken))return x;
   committed=true;
   return {...x,count:x.count+1,segmentCount:x.segmentCount+1,
    lastDone:msg.signature,pending:null,timingReceipt:scTimingDeliveryReceipt(p,msg,sender)};
  },null,true);
  return {ok:committed,state:s,error:committed?'':'claim-changed-or-already-confirmed'};
 }
 if(msg.type==='CS3_RELEASE_STALE'){
  // A timeout is not proof that Chrome failed to submit a clicked prompt.
  // Never clear a claimed send without positive delivery/non-delivery evidence.
  return {ok:false,error:'clicked-send-outcome-uncertain; claim-preserved',state:await tabState(id)};
 }
 if(msg.type==='CS3_RELEASE'){
  // Legacy release may only clear an unclaimed timer in the CURRENT chat.
  // In-flight sends must remain fenced, even across reload or OFF/ON.
  const state=await tabState(id),p=state.pending;
  if(!p||p.signature!==msg.signature||p.conversation!==msg.conversation||p.claimedAt)
   return {ok:false,error:p?.claimedAt?'send-already-claimed':'not-unclaimed-pending',state};
  const next=await change(id,x=>x.pending?.signature===msg.signature&&
   x.pending?.conversation===msg.conversation&&!x.pending.claimedAt?{...x,pending:null}:x);
  return {ok:!next.pending,state:next};
 }
}
