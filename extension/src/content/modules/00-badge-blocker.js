'use strict';
// Badge blocker projection: read-only decision from scoped, current evidence.
// This factory does not authorize Send/Retry/Resume/Stop or persist anything.
(()=>{
 window.__CS3BadgeFactories=window.__CS3BadgeFactories||Object.create(null);
 window.__CS3BadgeFactories.blocker=(deps)=>{
 const {getPauseState,getLastWorkerStateAt,getHandoffInfo,getHandoffRole,
 getActiveComposerEditor,getLastGenerationSeen,getHasDraftInComposer,setHasDraftInComposer,
 currentConversationId,handoffIsForTab,freshMonitorStatus,composerDraftPresent,
 composerAttachmentPresent,isOwnedContinuationDraft}=deps;
 function deriveBlocker(){
  const pauseState=getPauseState(),lastWorkerStateAt=getLastWorkerStateAt(),
   handoffInfo=getHandoffInfo(),handoffRole=getHandoffRole(),
   activeComposerEditor=getActiveComposerEditor();
  let hasDraftInComposer=getHasDraftInComposer();
  const s=pauseState;
  if(!s?.enabled||s.conversation!==currentConversationId()||handoffIsForTab())return null;
  const monitor=freshMonitorStatus();
  const stage=monitor?.stage||'';
  const p=s.pending;
  // A Send may clear the composer without an input event. Never classify
  // yesterday's cached flag as a live unsent user draft.
  const draft=composerDraftPresent();
  if(hasDraftInComposer!==draft){hasDraftInComposer=draft;setHasDraftInComposer(draft);}
  const attachment=composerAttachmentPresent();
  const paused=!!s.paused;
  const blockedBySecurity=!!s.securityHold||!!monitor?.humanVerification;
  const h=handoffInfo?.conversation===s.conversation&&handoffRole!=='other'?handoffInfo:null;
  // A reason is shown only when grounded in a current durable worker state or
  // a fresh DOM monitor reading.  Historical lastError never qualifies.
  if(monitor?.stage==='foreign-continuation-extension'){
   return {reason:'foreign-extension',caption:'Held: another continuation extension is on in this tab',paused,canResume:false};
  }
  if(blockedBySecurity){
   return {reason:'security',caption:monitor?.humanVerification?
    'Blocked — ChatGPT verification required':'Checking security — waiting for a safe state',paused,canResume:false};
  }
  // A paused, unclaimed timer owns the original brown chip. Showing the
  // generic PAUSED blocker as well would duplicate it or cover the clock.
  if(paused&&p&&!p.claimedAt&&Number.isFinite(p.pauseRemainingMs))return null;
  // Once the response is actively generating, do not accuse the user of an
  // unsent draft left behind by an older input event or a racing Send. Draft
  // safety remains enforced separately by the content worker before Send;
  // an actual draft will appear as a blocker after generation has finished.
  if(monitor?.activeGeneration===true&&!paused)return null;
  // v2.4.17.3: "connection unavailable" is only reported after a SUSTAINED loss
  // of the worker (30s without any answer), never from one slow read, never
  // while the page is hidden, and never while ChatGPT is actively generating
  // (handled above). A slow storage queue is not a lost connection.
  if(lastWorkerStateAt&&!document.hidden&&Date.now()-lastWorkerStateAt>30000)
   return {reason:'worker-unavailable',caption:'Blocked — connection unavailable; open DEBUG',paused,canResume:false,canPause:false};
  if(draft){
   if(isOwnedContinuationDraft()){
    // This is the EXACT text we inserted for this claimed reply, not a
    // user-authored draft. The worker remains the only Send authority.
    return {reason:'extension-continuation',caption:paused?
     'PAUSED — Conversation Relay continuation ready; press Resume':
     p.phase==='clicked'?
      (window.__CS3_OWNED_CONTINUATION_DRAFT?.phase==='not-clicked'||window.__CS3_OWNED_CONTINUATION_DRAFT?.phase==='click-threw'?
       'Send not performed — continuation remains in the prompt':
       window.__CS3_OWNED_CONTINUATION_DRAFT?.phase==='unverified'?
       'Send not confirmed — continuation is still in the prompt':
       window.__CS3_OWNED_CONTINUATION_DRAFT?.phase==='click-attempted'?
       'Send click attempted — waiting for ChatGPT confirmation':
       'Send authorized — delivery not confirmed'):
     p.claimedAt?'Preparing continuation — not yet submitted':
     'Conversation Relay prepared the continuation — send not confirmed',paused,canResume:paused,canPause:!paused};
   }
   // After browser/extension reload, an insertion marker from an older
   // isolated world cannot be trusted or recovered. If the worker still
   // records a claimed reply and the text equals the configured phrase,
   // describe the uncertainty neutrally instead of accusing the user.
   // This grants NO ownership and NO permission to send or erase the text.
   const composer=activeComposerEditor;
   const currentText=String(composer?.matches('textarea,input')?composer.value:(composer?.innerText||composer?.textContent)||'').replace(/[\u00AD\u180E\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF]/g,'').trim();
   const configuredPhrase=String(s.settings?.phrase||'').trim();
   if(p?.claimedAt&&p.conversation===s.conversation&&
      (p.phase==='pre-click'||p.phase==='clicked')&&configuredPhrase&&currentText===configuredPhrase){
    return {reason:'continuation-origin-uncertain',
     caption:'Send not confirmed — continuation still in the prompt; review before retry',paused,canResume:paused,canPause:!paused};
   }
   return {reason:'draft',caption:paused?'PAUSED — clear the prompt before Resume':
    'Waiting for your draft — Auto Continue stays ON',paused,canResume:paused};
  }
  if(attachment){
   return {reason:'attachment',caption:paused?'PAUSED — remove unsent attachment before Resume':
    'Blocked — remove or send the unsent attachment',paused,canResume:true};
  }
  if(h?.phase==='failed'||h?.phase==='stopped'){
   return {reason:'handoff-terminal',caption:h.phase==='failed'?
    'HANDOFF failed':'HANDOFF stopped',paused,canResume:paused};
  }
  if(paused)return {reason:'paused',caption:'PAUSED — press Resume to continue',paused:true,canResume:true};
  if(s.enabled&&!String(s.settings?.phrase??'').trim())return {reason:'empty-text',
   caption:'TEXT is empty — enter a phrase to continue',paused:false,canPause:true};
  if(!s.settings?.unlimited&&Number.isFinite(s.settings?.maxContinues)&&
      s.count>=s.settings.maxContinues&&!s.handoff){
   return {reason:'maximum',caption:'Maximum reached — automatic continuation stopped',paused:false,canResume:false,canPause:false};
  }
  // An old clicked claim is background accounting, not an ongoing user
  // blocker while ChatGPT is visibly composing an answer. Suppress the
  // obsolete warning only while the SAME conversation has a fresh, verified
  // generation signal. Do not mutate pending or grant Continue Now.
  // More important current blockers (draft, PAUSE, security, etc.) above
  // remain visible. If generation really finishes and the claim is still
  // unresolved, the warning can return until worker recovery settles it.
  if(monitor?.activeGeneration===true)return null;
  if(p?.phase==='clicked'){
   // The content monitor has an active, short-lived stabilization check for
   // automatic stale-claim recovery. This is progress, NOT a failed delivery.
   // Display an informational blue pill, but only while the fresh, scoped
   // monitor positively reports that work is in progress. A genuinely
   // unresolved claim continues to show the actual warning instead.
   // The worker has already retired the claim, but the next badge poll may
   // still hold the older state for one frame. Do not flash a false error.
   if(monitor?.stage==='old-claim-auto-reconciled')return null;
   const justFinishedGeneration=monitor?.activeGeneration===false&&
     getLastGenerationSeen().conversation===s.conversation&&
     Date.now()-getLastGenerationSeen().at<15000;
   if(monitor?.recoveryChecking===true||monitor?.stage==='pending-mismatch-stabilizing'||justFinishedGeneration){
    return {reason:'collecting-recovery-data',tone:'information',
     caption:'Collecting data…',paused:false,canPause:false};
   }
   return {reason:'delivery-uncertain',caption:'Send not confirmed — waiting for ChatGPT user-turn evidence; duplicate send prevented',paused:false,canPause:true};
  }
  if(monitor?.hasDeliveryNotice&&stage.startsWith('security-')){
   if(['security-auto-resumed','security-retry-cancelled'].includes(stage))return null;
   return {reason:'security-wait',caption:'Blocked — waiting for safe ChatGPT recovery',paused:false,canResume:false};
  }
  if(monitor?.hasDeliveryNotice&&['delivery-retry-exhausted','security-retry-exhausted','delivery-retry-manual-ready'].includes(stage)){
   return {reason:'retry-exhausted',caption:'Retry stopped — review required',paused:false};
  }
  if(monitor?.hasDeliveryNotice&&(stage==='delivery-retry-auto-cooldown'||stage==='security-retry-cooldown'||
     stage==='security-retry-awaiting-response')){
   return {reason:'retry-wait',caption:'Waiting to retry — temporary error',paused:false};
  }
  if(!!p&&monitor?.hasPendingNotice&&['clicked-send-unverified','pending-clicked-needs-review','pending-mismatch-claimed',
      'pending-mismatch-unsafe','pending-rebase-rejected','pending-mismatch-stabilizing'].includes(stage)){
   const changed=stage==='pending-mismatch-unsafe'||stage==='pending-mismatch-stabilizing';
   return {reason:changed?'response-changed':'delivery-uncertain',caption:changed?
    'Response changed — resync required':'Waiting for confirmation — duplicate send prevented',paused:false};
  }
  if(stage==='locate-editor'&&p?.dueAt&&Date.now()>=p.dueAt){
   return {reason:'composer-unavailable',caption:'Blocked — ChatGPT composer not available',paused:false};
  }
  if(!!p&&(monitor?.recoveryChecking||monitor?.stage==='pending-mismatch-auto-rebase')){
   return {reason:'collecting-recovery-data',tone:'information',caption:'Collecting data…',paused:false,canPause:false};
  }
  if(!!p&&monitor?.hasPendingNotice&&['pre-click-recovery-wait','observation-blocked','observation-waiting-for-worker'].includes(stage)){
   return {reason:'collecting-recovery-data',tone:'information',caption:'Collecting data…',paused:false,canPause:false};
  }
  if(!!p&&monitor?.hasPendingNotice&&stage==='security-resume-verification-failed'){
   return {reason:'recovery-wait',caption:'Checking recovery — waiting for a safe state',paused:false};
  }
  if(!!p&&monitor?.hasPendingNotice&&(stage==='composer-not-empty'||stage==='pending-mismatch-composer-blocked')){
   return {reason:'composer-blocked',caption:'Blocked — check unsent composer content',paused:false};
  }
  return null;
 }
 return deriveBlocker;
 };
})();
