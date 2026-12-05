'use strict';
// Transitions, eligibility and no-Send recovery evidence are in 02c.
const handoffAutoRetryProbeAt=new Map();
const AUTO_FAILED_HANDOFF_PROBE_MS=7500;

async function restartFailedHandoff(id,{automatic=false,allowStopped=false,allowWaiting=false,allowVerifiedManualWaiting=false,force=false}={}){
 // v2.4.52: `force` is ONLY passed for a real popup click on RESTART HANDOFF (worker verifies the sender). That click is the
 // user's authorization: the proof predicates below no longer veto it. It rebuilds a NEW manual transfer from the live
 // source tab and only stops for physical blockers (no conversation, unsent draft/attachment, generation, active STOP).
 const forced=force===true&&!automatic;
 // Caller may be a periodic watcher in another tab of the same conversation.
 // Never let automatic retry steal source selection from a focused duplicate.
 if(automatic){const conv=await currentConversation(id);const choice=await automaticHandoffSourceDecision(id,conv);
  if(!choice.ok)return {ok:false,error:'automatic-source-not-selected',selection:choice};}
 const conv=await currentConversation(id);
 if(!conv)return {ok:false,error:'open-original-conversation'};
 if(automatic){
  const tabs=await read(SKEY,{}),ledgers=await read(CKEY,{});
  if(scopedMaximumReached(tabs[String(id)],ledgers[conv],conv))
   return {ok:false,error:'maximum-reached'};
 }
 const prior=(await read(HKEY,{}))[conv];
 const stopped=prior?.phase==='stopped',waiting=prior?.phase==='wait-foreground';
 const reviewedStoppedManualDraft=!automatic&&cs3SameTabStoppedManualDraftRecoveryProof(prior,id,conv);
 const reviewedFailedManualDraft=!automatic&&(cs3SameTabFailedManualDraftRecoveryProof(prior,id,conv)||
  cs3SameTabFailedManualAttachmentRecoveryProof(prior,id,conv)||
  cs3SameTabPreAuthorizationRejectionRecoveryProof(prior,id,conv)||
  (prior?.source==='manual-user-request'&&cs3SameTabFailedSendButtonRestartProof(prior,id,conv)));
 // A lost manual session is NOT new consent; this recovery path is only
 // reachable through an explicitly authorized caller, never on a focus tick.
 const renewManual=allowVerifiedManualWaiting&&allowWaiting&&
  freshManualHandoffConsent(prior)&&safeUnboundManualPlatformWait(prior,id)&&
  !await verifiedTransferSession(prior);
 if(!prior||!(prior.phase==='failed'||(allowStopped&&stopped)||(allowWaiting&&waiting))||
    !(forced||prior.source==='verified-platform-limit-alert'||renewManual||reviewedStoppedManualDraft||reviewedFailedManualDraft))
  return {ok:false,error:'no-restartable-platform-handoff'};
 if(renewManual){
  if(await manualHandoffWasStopped(prior))return {ok:false,error:'manual-handoff-explicitly-stopped'};
  const focus=await foregroundHandoffSourceDecision(id,conv);
  if(!focus.ok)return {ok:false,error:'manual-source-not-foreground',focus};
  const choice=await automaticHandoffSourceDecision(id,conv);
  if(!choice.ok)return {ok:false,error:'duplicate-conversation-source-not-selected'};
 }
 // A stopped workflow that ALREADY navigated can only be reconstructed
 // after a verified PRE-SEND draft failure, never by replaying the old draft.
 // Explicit Stop and any uncertain send remain blocked.
 const forcedPastSendWitness=forced&&cs3HandoffHasSendWitness(prior);
 if(!forced&&cs3HandoffHasSendWitness(prior))
  return {ok:false,error:'handoff-may-have-been-sent'};
 const safeStoppedPreSendFailure=safeAutomaticStoppedHandoff(prior);
 const safeFocusStop=safeAutomaticFocusStoppedHandoff(prior);
 const safeWaiting=safeAutomaticWaitingHandoff(prior);
 const manualMaxRecovery=!automatic&&reviewableStoppedMaximumAfterManualRecovery(prior,id,conv);
 const sameTabAutoStop=!automatic&&cs3SameTabAutomaticStoppedNoNavigationProof(prior,id,conv);
 const manualReviewableStoppedFailure=!automatic&&prior.sourceTabId===id&&
  (reviewableStoppedPreSendFailure(prior)||manualMaxRecovery||sameTabAutoStop);
 const manualSameTabDraftRecovery=!automatic&&(reviewedStoppedManualDraft||reviewedFailedManualDraft||cs3SameTabFailedDraftRestartProof(prior,id,conv)||
  cs3SameTabFailedSendButtonRestartProof(prior,id,conv)||
  cs3SameTabUnconfirmedAttachmentRestartProof(prior,id,conv)||
  cs3SameTabFailedPreDraftAttachmentRecoveryProof(prior,id,conv));
 if(!forced&&stopped&&!safeStoppedPreSendFailure&&!safeFocusStop&&!manualReviewableStoppedFailure&&!reviewedStoppedManualDraft&&
    (prior.openedAt||prior.targetTabId||prior.sendingAt||prior.sentAt||
     (prior.stoppedDuringPhase&&!['wait-open','paused'].includes(prior.stoppedDuringPhase))))
  return {ok:false,error:'stopped-handoff-past-navigation-review-required'};
 if(!forced&&(typeof prior.prompt!=='string'||prior.prompt.length<50||prior.prompt.length>18000))
  return {ok:false,error:'saved-handoff-prompt-invalid'};
 if(automatic&&!(safeAutomaticHandoffFailure(prior)||safeAutomaticStoppedHandoff(prior)||safeFocusStop||safeWaiting))
  return {ok:false,error:'automatic-restart-not-safe'};
 if(automatic&&(safeFocusStop||safeWaiting)){
  // The former session binding may have disappeared when Chrome reloaded the
  // extension; never reuse its old transfer ID or old prompt. Require the
  // original conversation in THIS physical tab and live foreground proof.
  if(prior.sourceTabId!==id)return {ok:false,error:'source-tab-mismatch'};
  const foreground=await cs3AutomaticRecoverySourceDecision(id,conv);
  if(!foreground.ok)return {ok:false,error:'waiting-for-source-foreground'};
 }
 // Verification is performed on the ACTUAL tab about to be navigated.
 // A manually approved Restart of an exact, already-verified platform-limit
 // transfer can survive a Chrome crash or DOM virtualization that hides the
 // red limit banner. This is never an automatic fallback. It also requires
 // the same original physical tab, proof of a pre-Send failure, fresh visible
 // assistant context, foreground consent and a safe empty composer.
 let snapshot,composerStatus,manualSourceRecovery=false,sourceCapture;
 try{
  sourceCapture=await cs3CaptureSourceSnapshot(id,conv,platformLimitSnapshot,[],true);
  if(!sourceCapture?.ok&&!forced)return {ok:false,error:sourceCapture?.error};
  snapshot=sourceCapture?.snapshot;
  if((!snapshot?.verified||snapshot.conversation!==conv)&&
     (forced||(!automatic&&(manualReviewableStoppedFailure||manualSameTabDraftRecovery)&&prior.sourceTabId===id&&
     (prior.stopReason==='explicit-user-stop'||manualMaxRecovery||manualSameTabDraftRecovery||sameTabAutoStop)&&
     Number.isFinite(prior.preparedAt)&&Date.now()-prior.preparedAt>=0&&
     Date.now()-prior.preparedAt<=48*60*60*1000&&
     !prior.draftReadyAt&&!prior.sendingAt&&!prior.sentAt))){
   if(!forced){
    const foreground=await foregroundHandoffSourceDecision(id,conv);
    const selected=await automaticHandoffSourceDecision(id,conv);
    if(!foreground?.ok||!selected?.ok)
     return {ok:false,error:'restart-source-not-foreground-or-unique'};
   }
   sourceCapture=await cs3CaptureSourceSnapshot(id,conv,manualHandoffSnapshot);
   if(!sourceCapture.ok)return {ok:false,error:sourceCapture.error};
   const live=sourceCapture.snapshot;
   const turns=Array.isArray(live?.turns)?live.turns:[];
   const hasAssistant=turns.some(t=>t?.role==='Assistant'&&String(t.text||'').trim().length>=30);
   const savedContextFallback=!hasAssistant&&typeof prior.prompt==='string'&&prior.prompt.length>=50&&savedSourceContextMatches(prior,conv);
   if(!live?.ok||live.conversation!==conv||(!hasAssistant&&!savedContextFallback))
    return {ok:false,error:'restart-live-source-and-saved-context-unavailable'};
   snapshot={...live,verified:true,
    verificationKind:savedContextFallback?'manual-restart-exact-saved-source-context':'manual-restart-prior-limit-and-live-source',
    savedContextOnly:savedContextFallback};
   manualSourceRecovery=true;
  }
  if(!snapshot?.verified||snapshot.conversation!==conv||(await currentConversation(id))!==conv)
   return {ok:false,error:'verified-source-conversation-required'};
  composerStatus=(await cs3ExecuteBoundPageScript({target:{tabId:id},func:handoffRestartComposerProbe}))?.[0]?.result;
 }catch(e){return {ok:false,error:'restart-page-verification-failed: '+String(e)}}
 if(!composerStatus?.ok)return {ok:false,error:composerStatus?.reason||'source-composer-unavailable'};
 const result=await serialized(async()=>{
  const entries=await read(HKEY,{}),tabs=await read(SKEY,{}),ledgers=await read(CKEY,{});
  const old=entries[conv],local=tabs[String(id)];
  if(!old||old.phase!==prior.phase||
     old.source!==(forced?prior.source:((renewManual||reviewedStoppedManualDraft||reviewedFailedManualDraft)?'manual-user-request':'verified-platform-limit-alert'))||
     old.transferId!==prior.transferId||old.preparedAt!==prior.preparedAt||
     old.stoppedAt!==prior.stoppedAt||old.error!==prior.error)
   return {ok:false,error:'handoff-changed-during-review'};
  if(automatic&&!(safeAutomaticHandoffFailure(old)||safeAutomaticStoppedHandoff(old)||safeAutomaticFocusStoppedHandoff(old)||safeAutomaticWaitingHandoff(old)))
   return {ok:false,error:'automatic-restart-already-used'};
  // Manual recovery after navigation is permitted ONLY for an exact proven
  // pre-Send failure from this physical tab, never for uncertain delivery.
  if(!forced&&old.phase==='stopped'&&(old.openedAt||old.targetTabId||old.stoppedDuringPhase==='failed')&&
     !safeAutomaticStoppedHandoff(old)&&!safeAutomaticFocusStoppedHandoff(old)&&
     !cs3SameTabStoppedManualDraftRecoveryProof(old,id,conv)&&!cs3SameTabAutomaticStoppedNoNavigationProof(old,id,conv)&&
     !((reviewableStoppedPreSendFailure(old)||reviewableStoppedMaximumAfterManualRecovery(old,id,conv))&&old.sourceTabId===id))
   return {ok:false,error:'stopped-handoff-past-navigation-review-required'};
  if(!forced&&cs3HandoffHasSendWitness(old))
   return {ok:false,error:'handoff-may-have-been-sent'};
  // Guard against a concurrent old navigation / changed source. OpeningAt
  // alone is NOT proof of navigation; openedAt / targetTabId are decisive.
  if(automatic&&safeVerifiedPreNavigationFailure(prior)&&
     (!safeVerifiedPreNavigationFailure(old)||old.sourceTabId!==id||
      old.openedAt||old.targetTabId))
   return {ok:false,error:'legacy-handoff-navigated-or-source-changed'};
  if(await emergencyStopped(id))return {ok:false,error:'source-tab-safety-stop-active'};
  if(automatic&&(!local?.enabled||local.paused))return {ok:false,error:'enable-source-tab-first'};
  if(manualSourceRecovery&&!forced){
   // The initial user click is not enough if a competing tab/navigation has
   // changed while waiting for the storage lock.
   if(old.sourceTabId!==id||
      !((old.stopReason==='explicit-user-stop'&&reviewableStoppedPreSendFailure(old))||
        reviewableStoppedMaximumAfterManualRecovery(old,id,conv)||
        cs3SameTabAutomaticStoppedNoNavigationProof(old,id,conv)||
        (manualSameTabDraftRecovery&&(cs3SameTabStoppedManualDraftRecoveryProof(old,id,conv)||
         cs3SameTabFailedManualDraftRecoveryProof(old,id,conv)||
         cs3SameTabFailedManualAttachmentRecoveryProof(old,id,conv)||
         cs3SameTabFailedDraftRestartProof(old,id,conv)||
         cs3SameTabFailedSendButtonRestartProof(old,id,conv)||
         cs3SameTabUnconfirmedAttachmentRestartProof(old,id,conv)||
         cs3SameTabFailedPreDraftAttachmentRecoveryProof(old,id,conv))))||
      !(await foregroundHandoffSourceDecision(id,conv)).ok||
      !(await automaticHandoffSourceDecision(id,conv)).ok)
    return {ok:false,error:'manual-restart-source-changed'};
  }
  if(renewManual){
   if(!safeUnboundManualPlatformWait(old,id)||await manualHandoffWasStopped(old))
    return {ok:false,error:'manual-consent-revoked-or-changed'};
   if(!(await foregroundHandoffSourceDecision(id,conv)).ok||
      !(await automaticHandoffSourceDecision(id,conv)).ok)
    return {ok:false,error:'manual-source-lost-foreground-during-renewal'};
  }
  // A newer user STOP/Disable revokes old automatic recovery consent even if
  // the user has subsequently switched Auto Continue back ON.
  if(automatic&&Number(local.lastExplicitStopAt||0)>=Number(old.preparedAt||0))
   return {ok:false,error:'explicit-stop-after-handoff-preparation'};
  if(automatic){const choice=await automaticHandoffSourceDecision(id,conv);
   if(!choice.ok)return {ok:false,error:'automatic-source-not-selected',selection:choice};
   if((safeFocusStop||safeWaiting)&&!(await cs3AutomaticRecoverySourceDecision(id,conv)).ok)
    return {ok:false,error:'source-lost-foreground-during-recovery'};}
  // Recheck the actual route after the asynchronous DOM verification.
  if(await currentConversation(id)!==conv)return {ok:false,error:'conversation-changed-during-review'};
  initializeLedger(ledgers,tabs,conv);
  if(ledgers[conv]?.terminalHandoffDismissedAt){
   if(!forced)return {ok:false,error:'handoff-dismissed-by-user'};
   ledgers[conv].terminalHandoffDismissedAt=null; // a NEW explicit Restart click supersedes an older dismissal
  }
  if(old.sourceTabId!==id&&!forced){
   // Do not steal a workflow while its original source is still present.
   const previousProof=await cs3OldSourceTabProof(old.sourceTabId);
   if(previousProof.status==='unknown')return {ok:false,error:'original-source-tab-status-unavailable'};
   if(previousProof.status==='present'&&conversationFromUrl(previousProof.tab?.url)===conv)
    return {ok:false,error:'original-source-tab-still-open'};
   if(automatic)return {ok:false,error:'automatic-cross-tab-rebind-forbidden'};
  }
  const other=entries[String(id)];
  if(other&&other.conversation!==conv&&!['failed','submitted','stopped'].includes(other.phase))
   return {ok:false,error:'different-handoff-active-in-tab'};
  const now=Date.now();
  // Refresh the prompt from THIS tab even when a verified closed-tab recovery
  // is allowed; never paste text originally collected from a different tab.
  const recovered=snapshot.savedContextOnly?null:await recoveredContextPayload(conv,snapshot,ledgers[conv]);
  const fallbackBase=snapshot.savedContextOnly?cs3HandoffRemoveFileSuffix(old.prompt,old.handoffPromptFile):null;
  const refreshedPrompt=snapshot.savedContextOnly?
   cs3HandoffAttachFile(fallbackBase+'\n\nRESTART CONTEXT PROVENANCE: This saved context was originally collected from this exact conversation. ChatGPT did not expose enough live Assistant turns during Restart. It may be incomplete or older than the current visible page. Do not invent missing updates.',old.handoffPromptFile):
   recovered.prompt;
  const capacity=await handoffCapacityForNewText(refreshedPrompt);
  if(!capacity.ok)return capacity;
  // An explicit Restart is a NEW MANUAL consent, not a renewed automatic
  // platform-limit trigger. The old verified limit is historical proof only.
  // This avoids both the disappearing-banner gate and Maximum=50/Count=675
  // stopping the transfer again at the 30-second navigation boundary.
  // The existing manual-consent fence additionally requires the original
  // source conversation to STAY in the foreground until navigation.
  const explicitRestart=!automatic;
  const freshId=newTransferId();
  const fresh={conversation:conv,prompt:refreshedPrompt,transferId:freshId,
   sourceTitle:String(snapshot?.title||old?.sourceTitle||'').slice(0,220),
   editorBasePrompt:recovered?.base||fallbackBase,
   handoffPromptFile:recovered?.handoffPromptFile||old.handoffPromptFile||null,
   handoffEvidenceFile:recovered?.handoffEvidenceFile||old.handoffEvidenceFile||null,
   handoffEvidenceFiles:recovered?.handoffEvidenceFiles||old.handoffEvidenceFiles||null,
   integrity:recovered?.integrity||old.integrity||null,
   sourceSnapshotBinding:cs3SnapshotBinding(sourceCapture,freshId),
   source:explicitRestart?'manual-user-request':'verified-platform-limit-alert',
   ...(explicitRestart?{manualConsentVersion:1,manualConfirmedAt:now,
    resumeAutoContinue:local?.enabled===true&&local.paused!==true}:{}),
   sourceTabId:id,preparedAt:now,...cs3NewHandoffOpenCountdown(now),restartCount:(old.restartCount||0)+1,
   manualSessionRenewals:(old.manualSessionRenewals||0)+(renewManual?1:0),
   // New, fully reviewed manual transfer: old NOW shortcut cannot be replayed.
   skipOpenDelay:false,openNowRequestedAt:null,
   autoRestartAttempts:(old.autoRestartAttempts||0)+(automatic?1:0),
   autoRestartedAt:automatic?now:(old.autoRestartedAt||null),
   restartedFromFailedAt:old.phase==='failed'?(old.preparedAt||null):null,
   restartedFromFailedError:old.phase==='failed'?(old.error||''):'',
   restartedFromStoppedAt:old.phase==='stopped'?(old.stoppedAt||null):null,
   previousStopReason:old.phase==='stopped'?(old.stopReason||'legacy-unclassified'):null,
   // Audit-only fallback: do not send this old prompt. Preserve the previous
   // failed context text even as the new prompt is rebuilt from this tab.
   previousPromptBackup:old.prompt,
   // The explicit Restart path must retain the same pre-send ownership
   // evidence as HANDOFF NOW. Without these fields the target-side proof
   // fails even when the old draft is correctly recognized by SHA-256.
   ...(explicitRestart?{
    previousSourceTabId:old.sourceTabId,
    previousTransferId:old.transferId,
    manuallyRestartedPreNavigationAt:now
   }:{}),
   restartSourceVerification:snapshot.verificationKind||'visible-platform-limit',
   manualSourceRecovery:manualSourceRecovery||false,
   restartContextSource:snapshot.savedContextOnly?'exact-prior-saved-context':'live-source-dom',
   sameTabDraftRecovery:manualSameTabDraftRecovery,
   explicitRestart:explicitRestart,previousSourceKind:old.source,
   ...(forced?{forcedRestart:true,forcedRestartPastSendWitness:forcedPastSendWitness,forcedRestartPriorPhase:old.phase}:{})};
  // Revalidate the exact live source before changing the ephemeral session.
  // A failed old transfer must keep its durable and session identity intact.
  if(!(await cs3RevalidateSnapshot(id,sourceCapture)).ok)
   return {ok:false,error:'source-snapshot-stale-before-save'};
  // Prepare any reviewed backup before changing the session binding.
  let priorArchive=null;
  try{
   if(explicitRestart)priorArchive=boundedReviewedArchive(
    await read(HREVIEW_ARCHIVE,{}),conv,
    {record:cs3CompactReviewedHandoffRecord(old),reviewedAt:now,
     reviewedFromTabId:id,decision:'explicit-manual-restart-before-navigation'});
  }catch(_e){return {ok:false,error:'handoff-reviewed-archive-unavailable'};}
  const binding=await cs3BindHandoffForDurableCommit(fresh,String(id));
  if(!binding.ok)return binding;
  try{
   // Old target and tab aliases must not resume a replaced Send.
   for(const [key,row] of Object.entries(entries))if(row?.conversation===conv)delete entries[key];
   entries[conv]=fresh;entries[String(id)]=fresh;
   ledgers[conv].handoff={conversation:conv,preparedAt:now,source:fresh.source};
   tabs[String(id)]={...local,pending:null};
   await chrome.storage.local.set({
    ...(explicitRestart?{[HREVIEW_ARCHIVE]:priorArchive}:{}),
    [HKEY]:entries,[CKEY]:ledgers,[SKEY]:tabs
   });
  }catch(_e){
   await cs3RestoreUncommittedHandoffSession(String(id),fresh,binding.previousBinding);
   return {ok:false,error:'handoff-storage-write-failed: no navigation or Send initiated'};
  }
  return {ok:true,handoff:fresh};
 });
 if(result?.ok){scheduleHandoff(result.handoff);await installHandoffAgent(id)}
 return result;
}
async function maybeAutoRestartFailedHandoff(id,s){
 if(!s?.enabled||s.paused||maximumReached(s)||!s.conversation)return false;
 // The conversation ledger is intentionally only a summary. Its phase may
 // still say 'prepared' after a safety STOP; use the authoritative HKEY row,
 // but only for the SAME physical source tab and exact conversation.
 const record=(await read(HKEY,{}))[s.conversation];
 if(!['failed','stopped'].includes(record?.phase)||
    record.conversation!==s.conversation||record.sourceTabId!==id)return false;
 const retryableFailed=safeAutomaticHandoffFailure(record);
 const retryableStopped=safeAutomaticStoppedHandoff(record);
 const retryableFocusStop=safeAutomaticFocusStoppedHandoff(record);
 if(!retryableFailed&&!retryableStopped&&!retryableFocusStop)return false;
 const now=Date.now();
 // Repeat failures get an increasing cool-off instead of an immediate loop.
 // This never shortens the standard 30s + 15s HANDOFF countdowns.
 const failedAge=now-Number(record.preparedAt||now);
 const attemptCount=Math.max(0,Number(record.autoRestartAttempts||0));
 const minimumWaitMs=attemptCount===0?7500:15000*attemptCount;
 if(failedAge<minimumWaitMs)return false;
 if(now-(handoffAutoRetryProbeAt.get(id)||0)<AUTO_FAILED_HANDOFF_PROBE_MS)return false;
 handoffAutoRetryProbeAt.set(id,now);
 const result=await restartFailedHandoff(id,{automatic:true,allowStopped:retryableStopped||retryableFocusStop});
 if(!result?.ok)log('automatic HANDOFF recovery deferred',id,result?.error||'not-ready');
 return !!result?.ok;
}
