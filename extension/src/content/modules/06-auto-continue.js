'use strict';
// Stage 3B: injection-local factory, no global mutable monitor state.
(()=>{
 window.__CS3ContentFactories=window.__CS3ContentFactories||Object.create(null);
 window.__CS3ContentFactories.autoContinue=(deps)=>{
 const {foreignContinuationProbe,sendExactDraftCore,B,L,activeGeneration,conversation,editor,editorValue,interactiveSecurityProbe,lifecycle,msg,observeSignatureStability,perfAudit,prepareHandoff,sameAnswer,sendText,signature,state,continuationText,stopInvalidatedContext,syncCountdown,generationProbe,terminalEvidenceProbe,platformLimitBannerProbe,handoffLimitProbe,terminalErrorNewChatProbe,deliveryErrorProbe,deliveryFingerprint,messages,messageRole,messageText,handleFailedDelivery,sendErrorContinueOnce,verifyFreshClickedSend,clearClickedProof,isRendered,terminalRecovered,countdownVisibleDeadline,nativeReplyComplete,toolbarlessTailStableMs,requestContinueNow,manualIntentFresh,completionActionFollows,recognitionStatus,evidenceAfterLastUser}=deps;
 // A recovered terminal turn is normally held for 8 s because ChatGPT may
 // mount its reply body before its final action toolbar. If a *real*, visible
 // assistant completion action follows this exact body, the stronger evidence
 // permits a shorter stability hold. Never infer completion from generic Copy
 // actions, earlier assistant controls, or response text alone.
 // v2.4.70: an explicit Continue Now click on the "waiting for ChatGPT" notice is consumed exactly once, when the
 // normal path has produced an unclaimed pending for this conversation. It then uses the existing NOW route
 // (CS3_SEND_NOW -> CS3_CLAIM -> CS3_MARK_CLICKED); nothing here sends.
 const consumeManualContinueIntent=(snapshot,conv)=>{
  const intent=state.manualContinueIntent,p=snapshot?.pending;
  if(!intent||intent.consumedAt||typeof manualIntentFresh!=='function'||!manualIntentFresh(conv)||
     typeof requestContinueNow!=='function'||!p||p.claimedAt||p.conversation!==conv||!p.signature)return;
  intent.consumedAt=Date.now();
  requestContinueNow(conv,p.signature).catch(error=>console.warn('[chatsequel] continue-now failed: '+(error?.message||error)));
 };
 const terminalCompletionActionFollows=last=>{
  if(!last?.isConnected)return false;
  // SmartContinue: the recognizer knows which native actions close THIS reply
  // (Read aloud / Regenerate / feedback after its body, inside or after the node).
  if(typeof completionActionFollows==='function')return completionActionFollows(last);
  const main=(()=>{const a=Array.from(document.querySelectorAll('main'));return a.find(m=>m.getClientRects().length>0)||a[0]||document.querySelector('[role="main"]')||document.body})();
  const selectors=B('readAloud')+','+B('regenerate');
  return Array.from(main.querySelectorAll(selectors)).some(action=>
   isRendered(action)&&!action.closest('form,nav,aside,[role="dialog"],#relay-countdown,[id^="chatsequel-"],#relay-handoff-automatic')&&
   !last.contains(action)&&!!(last.compareDocumentPosition(action)&Node.DOCUMENT_POSITION_FOLLOWING));
 };
 // A persisted clicked claim can outlive its content-script runtime. Recover
 // only from an ordered, matching transcript sequence, NEVER from a generic
 // Stop-generation button or a current empty composer alone.
 // A click claim may survive a reload while ChatGPT remounts the same
 // assistant turn with different whitespace, buttons, or ephemeral markup.
 // Reconcile only a uniquely anchored assistant -> EXACT continuation user
 // -> subsequent assistant sequence. No timestamp, empty composer, or
 // generic generation indicator alone is accepted as proof.
 const clickedTranscriptReceipt=window.__CS3ContentFactories.autoContinueReceipt({state,messageRole,messageText,signature,editor,editorValue});
 // The unanswered timer used to be held only in content-script memory.
 // Persist the starting point for this exact native user turn in this tab so
 // reinjection / reload cannot silently restart the one-minute safety gate.
 // Never persist prompt text; a native message id and a short fingerprint are
 // required, so repeated identical continuation phrases start new timers.
 const UNANSWERED_CLOCK_KEY='relay-unanswered-native-turn-v1';
 const unansweredClockId=last=>{
  const nativeId=last?.getAttribute?.('data-message-id')||
   last?.closest?.('[data-message-id]')?.getAttribute?.('data-message-id')||'';
  if(!nativeId)return '';
  // Only the bubble's native text belongs to the unanswered-turn identity.
  // Action bars can be rehydrated without the user editing or resending.
  const value=latestUserMessageText(last);
  let a=2166136261,b=0x811c9dc5;
  for(let i=0;i<value.length;i++){
   const n=value.charCodeAt(i);a=Math.imul(a^n,16777619);
   b=Math.imul(b^(n+i),16777619);
  }
  return nativeId+'|'+(a>>>0).toString(16)+'|'+(b>>>0).toString(16);
 };
 const readUnansweredClock=()=>{
  try{return JSON.parse(window.sessionStorage?.getItem(UNANSWERED_CLOCK_KEY)||'null')}
  catch(_){return null}
 };
 const clearUnansweredClock=()=>{
  state.unansweredSince=0;state.unansweredKey='';
  state.unansweredTurnNode=null;state.unansweredBubbleText='';
  state.unansweredConversation='';state.unansweredNativeId='';
  try{window.sessionStorage?.removeItem(UNANSWERED_CLOCK_KEY)}catch(_){}
 };
 const startUnansweredClock=(last,conv)=>{
  const key=signature(last),id=unansweredClockId(last),now=Date.now();
  const bubbleText=latestUserMessageText(last);
  const sameNative=!!id&&state.unansweredNativeId===id;
  const sameLiveNode=state.unansweredTurnNode===last&&
   state.unansweredBubbleText===bubbleText&&state.unansweredConversation===conv;
  if(state.unansweredSince>0&&(sameNative||sameLiveNode)){
   // Keep manual Resume's stricter current-DOM signature comparison updated.
   state.unansweredKey=key;
   return;
  }
  state.unansweredKey=key;
  state.unansweredTurnNode=last;state.unansweredBubbleText=bubbleText;
  state.unansweredNativeId=id;state.unansweredConversation=conv;
  const old=id?readUnansweredClock():null;
  const valid=old&&old.conversation===conv&&old.turnId===id&&
   Number.isSafeInteger(old.since)&&old.since>0&&old.since<=now&&now-old.since<=60*60*1000;
  state.unansweredSince=valid?old.since:now;
  if(id&&!valid){
   try{window.sessionStorage?.setItem(UNANSWERED_CLOCK_KEY,
    JSON.stringify({conversation:conv,turnId:id,since:now}))}catch(_){}
  }
 };
 // A ChatGPT user-turn wrapper may include its toolbar labels in innerText.
 // Compare the *native message bubble*, not the wrapper (e.g. `Continue Copy
 // message`). This does not loosen the exact configured continuation check.
 const latestUserMessageText=last=>{
  if(!last)return '';
  const bubble=last.matches?.('.whitespace-pre-wrap,[data-testid="user-message"]')?last:
   last.querySelector?.('.whitespace-pre-wrap,[data-testid="user-message"]');
  return messageText(bubble||last).trim();
 };
 const TERMINAL_STABLE_WITH_COMPLETION_ACTION_MS=2000;
 const TERMINAL_STABLE_WITHOUT_COMPLETION_ACTION_MS=8000;
 // The two-second general check cadence must not add another 0–2 seconds
 // once the minimum stability window ends. Use exactly one bounded wakeup;
 // this callback cannot authorize Send and still runs all normal safeguards.
 const wakeAfterTerminalStability=remainingMs=>{
  if(state.terminalStabilityTimerId)clearTimeout(state.terminalStabilityTimerId);
  state.terminalStabilityTimerId=setTimeout(()=>{
   state.terminalStabilityTimerId=null;
   if(!lifecycle.stopped)void check().catch(e=>{state.lastError='stability-check: '+String(e)});
  },Math.max(80,Math.min(8000,Math.ceil(remainingMs)+50)));
 };
 // The same holds at the countdown's end: without this the Send waited for
 // the next two-second check, up to 2 s after the countdown showed 0. One
 // bounded wakeup per deadline; it cannot authorize Send by itself.
 let deadlineWake=null;
 const wakeAtDeadline=at=>{
  const wait=at-Date.now();
  if(!(wait>0)||wait>2500||deadlineWake?.at===at)return;
  if(deadlineWake)clearTimeout(deadlineWake.id);
  deadlineWake={at,id:setTimeout(()=>{
   deadlineWake=null;
   if(!lifecycle.stopped)void check().catch(e=>{state.lastError='deadline-check: '+String(e)});
  },Math.ceil(wait)+20)};
 };
 // v2.4.53: mirrors the worker's cs3OwnedRecoveryAllowed(): up to 3 re-uses of the extension's own phrase draft, >= 20 s apart.
 const ownedRecoveryAllowed=pending=>{
  const attempts=Number(pending?.ownedDraftRecoveryAttempts)||0;
  if(attempts<=0)return true;
  // v2.4.55: no hard cap (the phrase still in the composer proves it was not sent): 3 attempts >= 20 s apart, then >= 120 s apart.
  return Date.now()-(Number(pending?.ownedDraft?.recoveredAt)||0)>=(attempts<3?20000:120000);
 };
 async function check(){
  if(lifecycle.stopped)return;
  // v2.4.53: watchdog. check() awaits worker messages; if one never settles (service worker restarted mid-request, storage
  // stall) state.busy stayed true for good, every later tick / CS3_WAKE was skipped, and nothing moved until the page was
  // refreshed or the popup re-injected the monitor. A check that has been running for 3 min is declared wedged and released.
  // Safe: every claim/click/confirm is still fenced by one-use worker tokens, so a second check can never duplicate a Send.
  if(state.busy&&state.checkStartedAt>0&&Date.now()-state.checkStartedAt>=180000){
   state.busyWatchdogReleases=(state.busyWatchdogReleases||0)+1;state.lastBusyWatchdogAt=Date.now();
   state.lastError='check wedged for '+Math.round((Date.now()-state.checkStartedAt)/1000)+'s; released by watchdog';
   state.busy=false;state.checkStartedAt=0;
  }
  if(state.busy){state.checkQueued=true;state.checkBusySkips++;return}
  state.busy=true;state.checkStartedAt=Date.now();state.sendDetail='';const checkStarted=performance.now();try{
  const s=(await msg({type:'CS3_STATE'}))?.state;
  if(lifecycle.stopped)return;
  // A DEBUG-only or obsolete monitor must not keep timers and observers alive
  // in an inactive tab. Never re-enable monitoring without an Enable action.
  if(!s){state.lastError='worker-state-unavailable';return;}
  state.continuePhrase=s.settings?.phrase??'';
  // Revoke a durable attribution if a trusted edit arrived before the latest
  // worker snapshot, including immediately after content reinjection.
  state.persistedOwnedDraftReadyAt=s.pending?.ownedDraft?.ready&&!s.pending?.ownedDraft?.revoked
   ?s.pending.ownedDraft.readyAt:0;
  state.persistedOwnedDraftClaimToken=state.persistedOwnedDraftReadyAt?
   s.pending.ownedDraft.claimToken:undefined;
  if(state.persistedOwnedDraftReadyAt&&state.lastTrustedComposerInputAt>
     state.persistedOwnedDraftReadyAt){
   await msg({type:'CS3_OWNED_DRAFT_REVOKE',conversation:conversation(),
    claimToken:state.persistedOwnedDraftClaimToken});
   state.persistedOwnedDraftReadyAt=0;
   state.persistedOwnedDraftClaimToken=undefined;
   state.sendStage='owned-draft-user-edit-preserved';
   return;
  }

  state.wakeEligible=s.enabled!==false;
  if(s.enabled===false){
   // OFF is authoritative. Never ask the worker to prepare a new HANDOFF,
   // even if a genuine platform-limit banner is visible on this page.
   // The independently scheduled ONE-TIME send may run with Auto Continue OFF.
   // Keep only its existing safe composer machinery alive while the worker
   // confirms a currently consumed schedule; never enable monitoring.
   if((await msg({type:'CS3_RESUME_AT_CONTENT_ALLOW'}))?.ok)return;
   stopInvalidatedContext('tab-inactive');return;
  }
  // First look after an explicit Start. An Off tab has no monitor, so the
  // one Start injects sees the page within five seconds of the Start. Only a reply
  // that was on the page, with nothing generating, at that first look can
  // use the Start (observed below). A monitor that came up later (reload,
  // discard, update) or a first look long after the Start vouches for
  // nothing: this page's memory does not reach back to the Start.
  if(s.activationReason==='user-enabled'&&Number.isFinite(s.activationAt)&&state.activationSeen?.at!==s.activationAt){
   const last=messages().at(-1),now=Date.now();
   // The turn's own container id, named as the worker's Start read names it
   // (relayStartSnapshot), whichever renderer drew it.
   const turn=last?.closest?.('[data-message-author-role],[data-message-role]')||null;
   const anyTurn=!!document.querySelector('[data-message-author-role],[data-message-role]');
   const root=[...document.querySelectorAll('main')].find(m=>m.getClientRects().length>0)||document.querySelector('main');
   let tail='';
   if(root){
    const skip='[id^="relay-"],[id^="chatsequel-"],#cs3-teacher,button,[aria-hidden="true"],[hidden],[contenteditable],form,textarea,script,style';
    const walk=document.createTreeWalker(root,NodeFilter.SHOW_TEXT);
    for(let n=walk.nextNode();n;n=walk.nextNode())if(n.parentElement&&!n.parentElement.closest(skip))tail=(tail+' '+n.nodeValue).replace(/\s+/g,' ').slice(-300);
   }
   state.activationSeen={at:s.activationAt,conversation:conversation(),
    signature:last&&messageRole(last)==='assistant'?signature(last):'',
    turn:!last||messageRole(last)!=='assistant'?'':turn?turn.getAttribute('data-message-id')||turn.id||'':
     anyTurn||!tail.trim()?'':'t:'+tail.trim(),
    clean:Number.isFinite(s.activationRequestedAt)&&lifecycle.startedAt<=s.activationAt+3000&&
     now-s.activationRequestedAt>=0&&now-s.activationRequestedAt<=5000&&!activeGeneration()};
  }
  // Never leak a previous check's progress flag into a later state.
  state.recoveryChecking=false;
  const history=messages(),last=history.at(-1);const conv=conversation();
  // Another continuation extension is enabled on this page. Start nothing new:
  // no countdown, claim, Retry or HANDOFF. A claim that was already clicked
  // still runs its normal confirmation; safeToClick() refuses any new click.
  if(foreignContinuationProbe()&&s.pending?.phase!=='clicked'){
   // The chip explains the hold (00-badge-blocker); the countdown slot stays empty.
   syncCountdown(null,conv);
   state.deliveryNotice='';
   state.sendStage='foreign-continuation-extension';
   return;
  }
  // SmartContinue recognition gate. An uncertain or still-empty latest reply
  // stops ALL automation in this check (sends, recovery, HANDOFF offers).
  // messages() has already truncated the history after the latest user turn,
  // so no older reply can be taken for the latest one anywhere else.
  const recognition=typeof recognitionStatus==='function'?recognitionStatus():{status:'ambiguous',blocking:true,reason:'smartcontinue-recognizer-not-loaded',family:''};
  state.recognition=recognition?{status:recognition.status,reason:recognition.reason,family:recognition.family}:null;
  if(recognition?.blocking){
   state.deliveryConversation=conv;
   if(recognition.status==='pending'){state.sendStage='response-pending';state.deliveryNotice=''}
   else{
    state.sendStage='response-recognition-uncertain';
    state.deliveryNotice='Latest reply not recognized with confidence ('+recognition.reason+') — no automatic continuation';
   }
   if(state.terminalStabilityTimerId){clearTimeout(state.terminalStabilityTimerId);state.terminalStabilityTimerId=null}
   return;
  }
  // Resolve abandoned clicked claims without asking the user to decide whether
  // Chrome delivered an unknown Send. First seek positive ordered transcript
  // proof; otherwise quarantine the old claim without replaying it. With
  // missing historical evidence, the current assistant is marked consumed so
  // only a NEW completed reply can ever authorize another continuation.
  if(s.sendSafetyBlock?.reason==='closed-tab-unconfirmed'&&
     ['clicked','unknown','pre-click-failed'].includes(s.sendSafetyBlock.phase)&&s.enabled&&!s.paused&&!s.handoff&&
     !s.securityHold&&conv&&last&&messageRole(last)==='assistant'&&
     !activeGeneration()&&editor()&&!editorValue(editor()).trim()&&
     !interactiveSecurityProbe()&&!platformLimitBannerProbe().verified&&
     !handoffLimitProbe().verified){
   const latest=signature(last),stable=observeSignatureStability(latest);
   if(stable>=8000){
    const block=s.sendSafetyBlock;
    const evidence=closedTabReceipt(block,history,conv);
    const result=await msg({type:'CS3_AUTO_RESOLVE_CLOSED_TAB',conversation:conv,
     claimedAt:block.claimedAt,recordedAt:block.recordedAt,
     latestAssistantSignature:latest,proofRequested:!!evidence});
    if(result?.ok){
     state.sendStage=result.verified?'closed-tab-verified':'closed-tab-skipped-no-replay';
     state.pendingNotice='';state.deliveryNotice='';state.lastError='';
     syncCountdown(result.state,conv);state.checkQueued=true;return;
    }
    state.lastError='Automatic closed-tab recovery: '+String(result?.error||'not-yet-safe');
   }
   state.recoveryChecking=true;
   // Never schedule a new Send while the old claim remains unresolved.
   return;
  }
  // A real, recent click witness from this very content instance can prove a
  // send even when ChatGPT virtualizes the inserted user turn. Do this BEFORE
  // the `generation.active` early return; otherwise the clicked claim remains
  // stuck for the full reply. Never infer from generation alone after reload.
  // v2.4.28: stale 'pre-click' claim (>10 min) with a newer completed answer on an idle page: reconcile WITHOUT sending
  // (same worker guard as an old 'clicked' claim). Never retries the old send; no count credit.
  if(s.pending?.phase==='pre-click'&&s.pending.conversation===conv&&Number.isFinite(s.pending.claimedAt)&&
     Date.now()-s.pending.claimedAt>=600000){
   const staleAssistant=last&&messageRole(last)==='assistant'?signature(last):'';
   const staleEligible=staleAssistant&&staleAssistant!==s.pending.signature&&
    !sameAnswer(s.pending.signature,staleAssistant)&&history.some(turn=>messageRole(turn)==='user')&&
    !s.paused&&!s.handoff&&!s.securityHold&&!activeGeneration()&&editor()&&!editorValue(editor()).trim()&&
    !interactiveSecurityProbe()&&!platformLimitBannerProbe().verified&&!handoffLimitProbe().verified;
   if(staleEligible&&observeSignatureStability(staleAssistant)>=3000){
    const reconciled=await msg({type:'CS3_AUTO_SKIP_STALE_CLICKED',
     conversation:conv,claimToken:s.pending.claimToken,currentAssistantSignature:staleAssistant});
    if(reconciled?.ok){
     state.sendStage='old-preclick-claim-auto-reconciled';state.pendingNotice='';
     state.deliveryNotice='';state.lastError='';
     syncCountdown(reconciled.state,conv);
     state.checkQueued=true;return;
    }
    state.clickedReconciliationProbe={...(state.clickedReconciliationProbe||{}),
     stalePreClickStatus:reconciled?.error||'worker-unavailable'};
   }
  }
  if(s.pending?.phase==='clicked'&&s.pending.conversation===conv){
   const liveProof=verifyFreshClickedSend(s.pending);
   // This second, independent path survives a Chrome/content-script restart.
   // It is deliberately evaluated BEFORE the generation-active early return.
   const receipt=liveProof?null:clickedTranscriptReceipt(s.pending,history,
    continuationText(s.settings?.phrase).trim(),conv);
   if(liveProof)state.clickedReconciliationProbe={status:'verified-live-click-witness',turns:history.length};
   // Expire a very old clicked attempt as UNKNOWN, never as successful delivery.
   // The original code required the old source assistant to still be in the DOM.
   // ChatGPT virtualizes long threads, so that condition could freeze a tab
   // forever even when a DIFFERENT completed assistant answer is visible.
   // Keep a bounded idle/stable/empty-composer gate, a recognized current user
   // turn, and independent same-tab worker verification; never retry the old send.
   const currentAssistant=last&&messageRole(last)==='assistant'?signature(last):'';
   const hasCurrentUser=history.some(turn=>messageRole(turn)==='user');
   const originVisible=history.slice(0,-1).some(turn=>messageRole(turn)==='assistant'&&
    (signature(turn)===s.pending.signature||sameAnswer(s.pending.signature,signature(turn))));
   const staleClaimEligible=!liveProof&&!receipt&&Date.now()-s.pending.claimedAt>=90000&&
      !s.paused&&!s.handoff&&!s.securityHold&&
      currentAssistant&&currentAssistant!==s.pending.signature&&
      !sameAnswer(s.pending.signature,currentAssistant)&&hasCurrentUser&&
      !activeGeneration()&&editor()&&!editorValue(editor()).trim()&&
      !interactiveSecurityProbe()&&!platformLimitBannerProbe().verified&&
      !handoffLimitProbe().verified;
   const staleClaimStableMs=staleClaimEligible?observeSignatureStability(currentAssistant):0;
   // For the short stabilization window we really ARE collecting evidence.
   // A pending clicked flag by itself does not qualify as progress.
   state.recoveryChecking=!!(staleClaimEligible&&staleClaimStableMs<3000);
   if(staleClaimEligible&&staleClaimStableMs>=3000){
    const recovered=await msg({type:'CS3_AUTO_SKIP_STALE_CLICKED',
     conversation:conv,claimToken:s.pending.claimToken,
     currentAssistantSignature:currentAssistant});
    if(recovered?.ok){
     state.sendStage='old-claim-auto-reconciled';state.pendingNotice='';
     state.deliveryNotice='';state.lastError='';
     state.clickedReconciliationProbe={status:'auto-reconciled-without-send',
      originVisible,historyVirtualized:!originVisible,turns:history.length};
     clearClickedProof();syncCountdown(recovered.state,conv);
     state.checkQueued=true;return;
    }
    state.clickedReconciliationProbe={...(state.clickedReconciliationProbe||{}),
     autoRecoveryStatus:recovered?.error||'worker-unavailable',originVisible};
   }
   // A different failure mode: MARK_CLICKED succeeded, but the exact
   // continuation remains in the real composer. The previous stale recovery
   // required composerEmpty and could never resolve this case. Reuse the
   // EXISTING draft at most once, without inserting a second phrase.
   // The worker independently checks the tab, source answer and page state.
   const draftEditor=editor();
   const exactDraft=!!draftEditor&&editorValue(draftEditor).trim()===
     continuationText(s.settings?.phrase).trim();
   const sameSource=!!currentAssistant&&currentAssistant===s.pending.signature;
   const draftAge=Date.now()-s.pending.claimedAt;
   const draftOwned=window.__CS3_OWNED_CONTINUATION_DRAFT;
   const locallyOwned=!!draftOwned&&draftOwned.editor===draftEditor&&
     draftOwned.conversation===conv&&draftOwned.signature===s.pending.signature&&
     ['prepared','authorized','click-attempted','unverified'].includes(draftOwned.phase);
   const noTrustedEdit=!(state.lastTrustedComposerInputAt>0&&
     state.lastTrustedComposerInputAt>=s.pending.claimedAt);
   const canRecoverDraft=!liveProof&&!receipt&&!s.paused&&!s.handoff&&
     !s.securityHold&&s.pending.draftRecoveryAttempts!==1&&
     draftAge>=(locallyOwned?30000:90000)&&sameSource&&hasCurrentUser&&
     exactDraft&&noTrustedEdit&&!activeGeneration()&&
     !interactiveSecurityProbe()&&!platformLimitBannerProbe().verified&&
     !handoffLimitProbe().verified;
   state.clickedReconciliationProbe={...(state.clickedReconciliationProbe||{}),
    exactDraftRecovery:{sameSource,exactDraft,locallyOwned,
     ageMs:Math.max(0,draftAge),attempts:s.pending.draftRecoveryAttempts||0,
     userEditedSinceClaim:!noTrustedEdit,eligible:!!canRecoverDraft}};
   if(canRecoverDraft&&observeSignatureStability(currentAssistant)>=3000){
    state.recoveryChecking=true;
    const armed=await msg({type:'CS3_ARM_STALE_EXACT_DRAFT',
     conversation:conv,claimToken:s.pending.claimToken,
     currentAssistantSignature:currentAssistant});
    if(armed?.ok){
     state.signature=currentAssistant;
     state.sendStage='exact-draft-recovery';
     state.continueSendTiming={kind:'exact-stale-draft-recovery',
      startedAt:Date.now(),phase:'reusing-original-draft'};
     syncCountdown(armed.state,conv);
     const sent=await sendText(continuationText(s.settings?.phrase),{reuseExactDraft:true,clickClaimToken:armed.state.pending.claimToken});
     if(sent){
      const ack=await msg({type:'CS3_CONFIRM',conversation:conv,
       signature:currentAssistant,claimToken:armed.state?.pending?.claimToken,evidence:state.sendStage});
      if(ack?.ok){state.sendStage='recovered-draft-sent';state.lastError='';
       state.pendingNotice='';state.deliveryNotice='';
       clearClickedProof();syncCountdown(ack.state,conv);}
      else state.lastError='exact-draft-recovery: confirmation unavailable';
     }else{
      // No second automatic recovery. The original phrase is never removed.
      // A pre-click error cannot be interpreted as a successful send.
      state.lastError=state.lastError||'exact-draft-recovery-unconfirmed';
     }
     state.checkQueued=true;return;
    }
    state.clickedReconciliationProbe={...(state.clickedReconciliationProbe||{}),
     exactDraftRecoveryRejected:armed?.error||'worker-unavailable'};
   }
   // v2.4.58: the click DID reach ChatGPT (our exact phrase is the last user turn) but ChatGPT
   // itself failed to deliver it ("Message delivery timed out" + Retry). No reply will ever come,
   // so the ordered-transcript receipt can never match, and handleFailedDelivery refuses Retry
   // while a claimed send is pending -> the tab froze on "Send incomplete - review required"
   // forever (operator 27/11). Commit the claim on this evidence (the worker re-verifies the
   // page); the next check then takes the normal fenced in-place Retry path. Nothing is re-sent here.
   const failedAfterClick=!liveProof&&!receipt?deliveryErrorProbe():null;
   const lastUserIsPhrase=!!last&&messageRole(last)==='user'&&
     latestUserMessageText(last)===continuationText(s.settings?.phrase).trim();
   const deliveryFailedAfterClick=!!failedAfterClick?.retryButton&&
     failedAfterClick.kind!=='security-challenge'&&lastUserIsPhrase&&
     Date.now()-s.pending.claimedAt>=15000&&!s.paused&&!s.handoff&&!s.securityHold&&
     !activeGeneration()&&!!editor()&&!editorValue(editor()).trim()&&
     !interactiveSecurityProbe()&&!platformLimitBannerProbe().verified&&
     !handoffLimitProbe().verified;
   const evidence=liveProof||(receipt?.source||'')||
     (deliveryFailedAfterClick?'delivery-failed-user-turn-visible':'');
   if(evidence){
    const confirmed=await msg({type:'CS3_CONFIRM',signature:s.pending.signature,
     conversation:conv,claimToken:s.pending.claimToken,evidence});
    if(confirmed?.ok){
     state.sendStage=evidence;state.lastError='';state.pendingNotice='';
     state.clickedReconciliationProbe={...(state.clickedReconciliationProbe||{}),status:'worker-committed'};
     if(state.continueSendTiming){state.continueSendTiming.confirmedAt=Date.now();state.continueSendTiming.phase='confirmed';}
     clearClickedProof();syncCountdown(confirmed.state,conv);
    }else{state.lastError='send confirmation not committed: '+(confirmed?.error||'worker-unavailable');
     if(confirmed?.timedOut){state.sendStage='confirmation-storage-timeout';state.pendingNotice='אימות השליחה נשמר באיחור; לא מתבצעת שליחה חוזרת';}
     state.clickedReconciliationProbe={...(state.clickedReconciliationProbe||{}),status:confirmed?.timedOut?'worker-confirmation-timeout':'worker-confirmation-rejected',error:confirmed?.error||'unavailable'};}
    return;
   }
  }
  // A user-authored ChatGPT prompt is a TEMPORARY hold, never a Stop or
  // durable Pause. If the user submits that prompt, retire only an UNCLAIMED
  // pending continuation so that the response to the manual prompt can start
  // its own normal countdown. The background independently checks the DOM.
  if(s.pending?.conversation===conv && !s.pending.claimedAt &&
     ['scheduled','waiting-for-empty-composer'].includes(s.pending.phase||'scheduled') &&
     last && messageRole(last)==='user' &&
     editor() && !editorValue(editor()).trim()){
   const released=await msg({type:'CS3_MANUAL_PROMPT_SUBMITTED',
     conversation:conv,signature:s.pending.signature});
   if(released?.ok){
    state.sendStage='manual-prompt-sent-awaiting-reply';
    state.lastError='';state.pendingNotice='';
    syncCountdown(released.state,conv);
   }else{
    state.sendStage='manual-prompt-submission-verification';
    state.pendingNotice='Waiting for verification of your manually sent message';
    // v2.4.34: this branch used to RETURN here forever. When the last user turn is the one
    // ChatGPT itself failed to deliver ("Message delivery timed out" + Retry), the stale unclaimed
    // pending never verified as a manual prompt (its old assistant is not in the DOM), so the
    // in-place Retry below was never reached. Hand the visible failure to the normal, worker-fenced
    // Retry path (CS3_CLAIM_DELIVERY_RETRY ignores an UNCLAIMED pending). No new message is sent.
    const stuckFailure=!s.paused&&!activeGeneration()?deliveryErrorProbe():null;
    if(stuckFailure?.retryButton&&stuckFailure.kind!=='security-challenge'){
     state.pendingNotice='';
     await handleFailedDelivery(stuckFailure,s,conv);
    }
   }
   return;
  }
  const lastKey=last&&messageRole(last)==='assistant'?signature(last):'';
  const answerStableMs=lastKey?observeSignatureStability(lastKey):0;
  state.pendingNotice='';state.lastPendingSignature=s?.pending?.signature||'';
  syncCountdown(s,conv);
  consumeManualContinueIntent(s,conv);
  // A verified conversation limit must override even an already-scheduled Send.
  // The background also checks the durable HANDOFF fence before granting a claim.
  if(s.handoff?.conversation===conv){
   syncCountdown(null,conv);state.deliveryConversation=conv;
   // A terminal HANDOFF is a fence against NEW continuation prompts, not
   // against a verified in-place Retry of the SAME failed request. Only a
   // SUBMITTED or FAILED transfer may reach Retry. Pending transfers remain
   // protected; a user-stopped transfer is not silently resumed.
   const handoffStatus=s.handoff.completedAt?null:await msg({type:'CS3_HANDOFF_STATUS'});
   const activeWorkflow=handoffStatus?.ok&&handoffStatus.handoff?.conversation===conv
    ?handoffStatus.handoff:null;
   // A legacy manual HANDOFF was NOT consented to in this extension version.
   // After the worker safely stops it, Maximum must be displayed as the reason
   // automation is idle, not a misleading HANDOFF-ready/restart notice.
   if(activeWorkflow?.phase==='stopped'&&
      activeWorkflow.stopReason==='manual-consent-not-confirmed-after-upgrade'&&
      !s.settings.unlimited&&s.count>=s.settings.maxContinues){
    state.sendStage='maximum-reached';state.deliveryConversation=conv;
    state.deliveryNotice=window.CS3_I18N?.t('Maximum reached — automatic continuation stopped')||'Maximum reached — automatic continuation stopped';
    return;
   }
   // A stopped/failed HANDOFF is not a running transfer. Its durable fence
   // still prevents NEW continuation prompts, but an exact, visible ChatGPT
   // delivery failure may be retried in place (no new prompt, no COUNT change).
   // Do not trust the ledger's older phase over the actual workflow phase.
   // A previous transfer may have clicked Send before the user returned to
   // its original conversation. The worker retains its one-use Send fence.
   // This is NOT a running countdown and must not be displayed as 'ready'.
   // Never infer failed delivery from a missing destination URL.
   if(activeWorkflow?.phase==='sending'&&
      (activeWorkflow.sendAuthorizedAt||activeWorkflow.sendClickAcknowledgedAt)&&
      activeWorkflow.sendOutcome!=='verified-ui'){
    state.sendStage='handoff-send-unverified';
    state.deliveryNotice='Previous HANDOFF Send attempted; delivery unverified. No automatic retry. Review the destination before any new action.';
    state.deliveryConversation=conv;
    return;
   }
   const failedTransfer=activeWorkflow?.phase==='failed'||s.handoff.phase==='failed'&&!activeWorkflow;
   const stoppedTransfer=activeWorkflow?.phase==='stopped';
   if(s.handoff.completedAt||failedTransfer||stoppedTransfer){
    state.deliveryNotice='';state.pendingNotice='';
    const currentLimit=platformLimitBannerProbe();
    const failure=(!activeGeneration()&&!currentLimit.verified&&!s.paused)?deliveryErrorProbe():null;
    if(failure && failure.kind!=='security-challenge'){
     // Worker validates the exact source tab, current URL, fingerprint,
     // empty composer, absence of generation and absence of platform limit.
     await handleFailedDelivery(failure,s,conv);
     return;
    }
    state.sendStage=failedTransfer?'handoff-failed':stoppedTransfer?'handoff-stopped':'handoff-transferred';
    if(failedTransfer){
     state.deliveryNotice='העברת השיחה נכשלה — הטקסט שמור בחלונית התוסף';
     state.deliveryConversation=conv;
    }else if(stoppedTransfer){
     // Display the ACTUAL reason why no 5-second continuation timer exists.
     // A stopped HANDOFF fences off new prompts even when Retry succeeds.
     const reason=activeWorkflow?.stopReason;
     const explicit=['explicit-user-stop','tab-disabled','manual-handoff-explicitly-stopped'].includes(reason);
     const focusStop=['automatic-handoff-expired-without-foreground','automatic-handoff-source-not-selected','handoff-source-lost-foreground-before-navigation'].includes(reason);
     state.deliveryNotice=explicit?'HANDOFF stopped by user':focusStop?
      'HANDOFF waiting for tab focus to recover safely':
      'HANDOFF stopped for safety — review in extension';
     state.deliveryConversation=conv;
    }
    // Do not fabricate a countdown for a terminal HANDOFF. Status appears
    // next to the badge; the old transfer still cannot navigate or send.
    return;
   }
   state.deliveryNotice=activeWorkflow?.phase==='wait-foreground'?
    'HANDOFF waiting for this tab — auto-resumes':
    s.handoff.source==='stalled-continuation-review'?'The chat is not progressing — HANDOFF ready for review':'HANDOFF ready in the extension popup';
   state.sendStage='handoff-ready';return;
  }
  // A persisted HANDOFF owns the status surface even when the COUNT has also
  // reached Maximum. The HANDOFF branch above fences new Continue prompts and
  // must not be visually overwritten by the independent Maximum notice.
  // Maximum is the cumulative COUNT visible in the popup, including HANDOFF
  // carry. Stop before platform-limit or assistant-triggered automatic HANDOFF.
  // The user may still choose Prepare HANDOFF now explicitly in the popup.
  if(!s.settings.unlimited && s.count>=s.settings.maxContinues){
   syncCountdown(null,conv);
   state.sendStage='maximum-reached';
   state.deliveryConversation=conv;
   state.pendingNotice='';
   state.deliveryNotice=window.CS3_I18N?.t('Maximum reached — automatic continuation stopped')||'Maximum reached — automatic continuation stopped';
   return;
  }
  // Security recovery is intentionally distinct from ordinary Retry.
  // If the error clears, resume automatically after independent worker verification.
  // If only an app-level error strip remains, one in-place Retry may be claimed
  // after a 30-second cooldown *provided no human-verification UI is present*.
  const security=deliveryErrorProbe();
  const interactiveSecurity=interactiveSecurityProbe();
  if(state.securityRetryNow && (state.securityRetryNow.conversation!==conv ||
     Date.now()-state.securityRetryNow.requestedAt>12000))state.securityRetryNow=null;
  if(security?.kind==='security-challenge' || interactiveSecurity){
   state.deliveryConversation=conv;
   syncCountdown(null,conv);
   if(s.enabled&&(!s.securityHold||!s.securityHoldSince)){
    await msg({type:'CS3_SECURITY_HOLD',conversation:conv});
    state.sendStage='security-cooldown-start';
    state.deliveryNotice='זוהתה בדיקת אבטחה — ממתין לפני ניסיון התאוששות';
    return;
   }
   if(!s.securityHold)return;
   if(interactiveSecurity){
    state.securityRetryNow=null;
    state.deliveryNotice='נדרש אימות אנושי באתר ChatGPT — התוסף ממתין';
    state.sendStage='security-human-verification';
    state.lastError='Cloudflare human verification: no automatic interaction';
    return;
   }
   if(s.securityManualPause){
    state.securityRetryNow=null;
    state.deliveryNotice='ההמשך מושהה ידנית — אחרי תיקון התקלה לחץ Resume';
    state.sendStage='security-manual-pause';return;
   }
   if(!security?.retryButton){
    state.securityRetryNow=null;
    state.deliveryNotice='Cloudflare: ממתין לשחזור האתר או לכפתור Retry';
    state.sendStage='security-no-retry';return;
   }
   const expedite=!!state.securityRetryNow && state.securityRetryNow.conversation===conv &&
    Date.now()-state.securityRetryNow.requestedAt<12000;
   const elapsed=Date.now()-(s.securityHoldSince||Date.now());
   if(elapsed<30000 && !expedite){
    state.deliveryNotice='Cloudflare: ממתין '+Math.ceil((30000-elapsed)/1000)+' שניות — לחץ לניסיון עכשיו';
    state.sendStage='security-retry-cooldown';return;
   }
   const input=editor(),fingerprint=deliveryFingerprint();
   // Check the other extension again right before the one-use claim: a claim
   // cancelled after it is granted still uses up the automatic Retry.
   if(!input||editorValue(input).trim()||activeGeneration()||!fingerprint||s.pending||foreignContinuationProbe()){
    state.securityRetryNow=null;
    state.deliveryNotice='Cloudflare: ממתין למצב בטוח של השיחה';
    state.sendStage='security-retry-blocked';return;
   }
   // Only an actual user click can waive the cooldown. The worker still
   // independently verifies visible Retry, no CAPTCHA, empty draft, idle page.
   state.securityRetryNow=null;
   const claim=await msg({type:'CS3_CLAIM_SECURITY_RETRY',conversation:conv,fingerprint,userInitiated:expedite});
   if(lifecycle.stopped)return;
   if(!claim?.ok){
    const waiting=claim?.error==='already-attempted' &&
     Number.isFinite(claim.attemptedAt) && Date.now()-claim.attemptedAt<15000;
    state.sendStage=waiting?'security-retry-awaiting-response':'security-retry-exhausted';
    state.deliveryNotice=claim?.error==='cooldown'?'Cloudflare: ממתין להתאוששות האתר':
     waiting?'בוצע Retry — ממתין לתשובת ChatGPT':'Cloudflare: ניסיון אוטומטי אחד הסתיים; נדרש טיפול ידני אם השגיאה נשארת';
    state.lastError=waiting?'':'Security retry not executed: '+(claim?.error||'unknown');return;
   }
   // Reconfirm the exact same error strip before the click; never target CAPTCHA.
   const fresh=deliveryErrorProbe();
   if(fresh?.kind!=='security-challenge'||!fresh.retryButton?.isConnected||interactiveSecurityProbe()||foreignContinuationProbe()){
    state.sendStage='security-retry-cancelled';return;
   }
   state.sendStage='security-application-retry';
   state.deliveryNotice=expedite?'מבצע Retry מיידי בעקבות לחיצה':'מבצע Retry יחיד לאחר המתנת Cloudflare';
   try{fresh.retryButton.click()}catch(e){state.lastError='Security Retry click failed: '+String(e)}
   return;
  }
  state.securityRetryNow=null;
  if(s.securityHold){
   state.deliveryConversation=conv;
   state.deliveryNotice='בדיקת האבטחה הסתיימה — בודק חידוש אוטומטי';
   state.sendStage='security-auto-resume-check';syncCountdown(null,conv);
   const resume=await msg({type:'CS3_AUTO_SECURITY_RESUME',conversation:conv});
   if(resume?.ok){state.deliveryNotice=resume.manualPauseKept?'האבטחה הסתיימה — השהיה ידנית נשמרה':'בדיקת האבטחה הסתיימה — ממשיך אוטומטית';state.sendStage=resume.manualPauseKept?'security-user-paused':'security-auto-resumed';state.lastError='';}
   else{state.sendStage='security-resume-verification-failed';state.lastError='Auto security resume blocked: '+(resume?.error||'not verified');}
   return;
  }
  const limit=handoffLimitProbe();
  if(limit.verified){
   state.sendStage='handoff-limit-detected';state.deliveryConversation=conv;
   // Model text is not a platform-length signal. Never launch an automatic
   // transfer solely because the assistant suggested or described HANDOFF.
   const platformSignal=limit.source==='verified-platform-limit-alert';
   state.deliveryNotice=platformSignal?'זוהתה מגבלת השיחה — בודק HANDOFF מאומת':
    'השיחה מציעה מעבר — HANDOFF NOW זמין להפעלה ידנית בלבד';
   syncCountdown(null,conv);
   if(platformSignal&&!activeGeneration())await prepareHandoff(limit);
   // Remain fail-closed for new continuation prompts; a non-platform signal
   // may be ambiguous, so only the user can initiate a manual HANDOFF.
   return;
  }
  // Failed delivery is different from a completed assistant reply: there can
  // be an unmatched final user message and no assistant toolbar yet. Retry
  // that exact failed request; do NOT create an extra "Continue" message.
  const rawFailedDelivery=s?.enabled&&!s.paused&&conv&&!activeGeneration() ? deliveryErrorProbe():null;
  // v2.4.59: after a page reload ChatGPT drops the undelivered user turn but keeps the
  // "Message delivery timed out" banner with NO Retry under the last COMPLETE assistant
  // answer (toolbar present). Nothing failed is left in the transcript, so the banner
  // cannot be retried and must not block the regular, worker-fenced scheduled Continue
  // for that answer (operator 27/11: tab frozen on 'delivery-error-no-retry').
  const lastTurnForBanner=messages().at(-1);
  const orphanTimeoutBanner=!!rawFailedDelivery&&rawFailedDelivery.kind==='delivery-timeout'&&
   !rawFailedDelivery.retryButton&&!rawFailedDelivery.streamError&&
   !(rawFailedDelivery.scan?.retryLabelsVisible>0)&&
   !!lastTurnForBanner&&messageRole(lastTurnForBanner)==='assistant'&&
   terminalEvidenceProbe().assistantActionsAfterLastUser>0&&
   !s.handoff&&!s.securityHold&&!interactiveSecurityProbe();
  if(orphanTimeoutBanner)state.orphanDeliveryBannerAt=Date.now();
  const failedDelivery=orphanTimeoutBanner?null:rawFailedDelivery;
  state.deliveryNotice='';
  if(failedDelivery){
   // Generic errors are review-only. A separately verified native terminal
   // Start new chat + no Retry may recover the exact unanswered *extension*
   // continuation after a full minute, never an arbitrary user prompt.
   const currentUser=!!last&&messageRole(last)==='user';
   const currentPrompt=currentUser?latestUserMessageText(last):'';
   const exactContinuation=currentPrompt===continuationText(s.settings?.phrase).trim();
   // v2.4.37: LADDER after the 3 automatic in-place Retries failed (Retry button still
   // shown): wait 3 min -> Continue, wait 6 min -> Continue, wait 12 min -> Continue,
   // then HANDOFF. Each rung only after the previous Continue was confirmed (worker fence).
   if(failedDelivery.retryButton&&failedDelivery.kind==='response-failure'&&failedDelivery.streamError&&
      currentUser&&exactContinuation&&!s.pending&&!s.handoff&&!s.securityHold&&!s.sendSafetyBlock&&
      !!s.deliveryRetry?.autoThirdAttemptedAt){
    const era=s.errorContinue?.kind==='retry-exhausted'&&s.errorContinue.ladderLastDone===s.lastDone;
    const step=era?(s.errorContinue.ladderStep||0):0;
    if(step>=3){
     if((s.errorContinue?.phase==='confirmed')&&Date.now()-(s.errorContinue.confirmedAt||0)>=60000){
      state.sendStage='retry-ladder-handoff';
      state.deliveryNotice='שלוש ניסיונות המשך נכשלו — מכין HANDOFF';
      syncCountdown(null,conv);
      await prepareHandoff({verified:true,source:'stalled-continuation-review',kind:'retry-ladder-exhausted'});
      return;
     }
    }else{
     const waitMin=[3,6,12][step];
     const base=Math.max(s.deliveryRetry.autoThirdAttemptedAt||0,era?(s.errorContinue.confirmedAt||0):0);
     const left=base+waitMin*60000-Date.now();
     if(left>0){
      const mm=Math.floor(left/60000),ss=String(Math.ceil((left%60000)/1000)).padStart(2,'0');
      state.sendStage='retry-ladder-wait';
      state.deliveryNotice='Retry נכשל — המשך אוטומטי '+(step+1)+'/3 בעוד '+mm+':'+ss;
      syncCountdown(null,conv);
      return;
     }
     const resumedLadder=await sendErrorContinueOnce(s,conv,last,'retry-exhausted');
     if(resumedLadder)return;
    }
   }
   // v2.4.36: native 'Error in message stream' that cut an ASSISTANT reply, no Retry,
   // no toolbar. Wait a stable 30s, then send ONE configured Continue (worker-fenced,
   // max 5 per conversation, each only after the previous one was confirmed).
   if(!failedDelivery.retryButton&&!currentUser&&!!last&&messageRole(last)==='assistant'&&
      failedDelivery.kind==='response-failure'&&failedDelivery.streamError&&
      !s.pending&&!s.handoff&&!s.securityHold&&!s.sendSafetyBlock){
    const partialKey=signature(last)+'|'+deliveryFingerprint();
    if(state.partialErrorKey!==partialKey){state.partialErrorKey=partialKey;state.partialErrorSince=Date.now();}
    const partialLeft=30000-(Date.now()-state.partialErrorSince);
    if(partialLeft>0){
     state.sendStage='stream-error-wait';
     state.deliveryNotice='שגיאת תשובה ללא Retry — שולח המשך אוטומטי בעוד '+Math.ceil(partialLeft/1000)+' שניות';
     syncCountdown(null,conv);
     return;
    }
    const resumedPartial=await sendErrorContinueOnce(s,conv,last,'assistant-partial');
    if(resumedPartial){state.partialErrorKey='';return;}
   }
   if(!failedDelivery.retryButton&&currentUser&&exactContinuation&&!s.pending){
    startUnansweredClock(last,conv)
    const elapsed=Date.now()-(state.unansweredSince||Date.now());
    // A native response-stream failure without Retry is NOT a completed
    // answer. After a stable safety window, try one new configured Continue
    // only if the failed user turn was itself an automatic Continue. The
    // worker makes the once-per-conversation decision independently.
    if(failedDelivery.kind==='response-failure'&&failedDelivery.streamError&&elapsed>=15000&&
       !s.handoff&&!s.securityHold&&!s.sendSafetyBlock){
     const resumed=await sendErrorContinueOnce(s,conv,last);
     if(resumed){clearUnansweredClock();return;}
    }
    // A native, visible terminal ChatGPT error with Start new chat and NO
    // Retry is positive failure evidence, unlike a generic error banner.
    // It needs a bounded 15s confirmation window, not the 60s conservative
    // review-only unanswered-chat window. The worker repeats all checks,
    // followed by the normal 30s pre-navigation gate and fresh DOM proof.
    const terminal=terminalErrorNewChatProbe();
    const recoveryWaitMs=terminal.verified?15000:60000;
    const evidence=terminalEvidenceProbe();
    const input=editor();
    const eligible=elapsed>=recoveryWaitMs&&s.count>0&&!!s.lastDone&&!!input&&
     !editorValue(input).trim()&&evidence.lastUserControlPresent&&
     evidence.visibleAssistantBodiesAfterLastUser===0&&
     evidence.assistantActionsAfterLastUser===0;
    if(eligible){
     state.deliveryConversation=conv;
     syncCountdown(null,conv);
     if(terminal.verified){
      // The worker independently rechecks the native CTA, latest exact user
      // continuation, live composer and one-minute gate before preparing.
      state.sendStage='terminal-error-auto-handoff-check';
      state.deliveryNotice='Terminal ChatGPT delivery error — verifying automatic HANDOFF';
      await prepareHandoff(terminal);
     }else{
      state.sendStage='unanswered-error-handoff-review';
      state.deliveryNotice='ChatGPT returned an error without a reply — HANDOFF prepared for review';
      await prepareHandoff({verified:true,source:'stalled-continuation-review',kind:'unanswered-error-after-continuation'});
     }
     return;
    }
   }else if(!currentUser||!exactContinuation){
    // A temporarily unhydrated transcript must not discard durable evidence.
    if(last)clearUnansweredClock();
   }
   if(failedDelivery.retryButton)clearUnansweredClock();
   await handleFailedDelivery(failedDelivery,s,conv);
   // Display the actual remaining safety window instead of an indefinite
   // 'Retry unavailable' notice. This status cannot authorize a HANDOFF.
   if(!failedDelivery.retryButton&&currentUser&&exactContinuation&&!s.pending&&
      state.unansweredSince>0&&terminalErrorNewChatProbe().verified&&
      !activeGeneration()){
    const remaining=Math.max(0,15000-(Date.now()-state.unansweredSince));
    state.sendStage='terminal-error-handoff-safety-wait';
    state.deliveryNotice='ChatGPT נכשל ללא Retry — מאמת HANDOFF אוטומטי ('+
     Math.ceil(remaining/1000)+' שניות לאימות; לפני מעבר תבוצע בדיקה נוספת)';
   }
   return;
  }
  const lastIsUser=!!last&&messageRole(last)==='user';
  // A virtualized / terminal chat can stop returning assistant turns without
  // showing the usual maximum-length banner. Do not send extra user prompts.
  // After a *verified extension continuation* has remained unanswered, offer a
  // review-only HANDOFF. This is a stalled-chat fallback, NOT proof of a limit.
  const unansweredKey=lastIsUser?signature(last):'';
  const unansweredEligible=!!(s?.enabled&&!s.paused&&conv&&lastIsUser&&!activeGeneration()&&!s.pending);
  if(unansweredEligible){
   // SmartContinue: anything that may be a reply after the latest user turn
   // (assistant evidence, a stabilizing toolbar-less reply, or unrecognized
   // text) means the chat is NOT unanswered. Never start the stalled-chat
   // clock, offer HANDOFF or resume into an unrecognized reply.
   const after=typeof evidenceAfterLastUser==='function'?evidenceAfterLastUser():null;
   if(recognition?.status==='toolbarless-stabilizing'){
    clearUnansweredClock();state.deliveryConversation=conv;
    state.sendStage='toolbarless-reply-stabilizing';state.deliveryNotice='';
    return;
   }
   if(after&&(after.assistantEvidenceAfterLastUser>0||after.tailTextChars>=40)){
    clearUnansweredClock();syncCountdown(null,conv);
    state.deliveryConversation=conv;
    state.deliveryNotice='Reply after your last message not recognized — review manually; no automatic continuation';
    state.sendStage='unrecognized-assistant-response';
    state.lastError='Assistant turn not confidently detected: no automatic send (inspect DOM probe in DEBUG)';
    return;
   }
   startUnansweredClock(last,conv);
   const elapsed=Date.now()-state.unansweredSince;
   if(elapsed>=30000){
    state.deliveryConversation=conv;
    state.deliveryNotice='ממתין לתשובת ChatGPT — עדיין לא זוהתה תשובה שהושלמה';
    state.sendStage='unanswered-user-waiting';
   }
   const lastPrompt=latestUserMessageText(last);
   const evidence=terminalEvidenceProbe();
   const input=editor();
   const hasVisibleRetry=Array.from(document.querySelectorAll('button,[role="button"]')).some(b=>
     isRendered(b)&&[b.innerText,b.textContent,b.getAttribute('aria-label')].some(x=>L('retry',x))&&
     !b.closest('#relay-countdown,[id^="chatsequel-"]'));
   const safeToOffer=elapsed>=60000 && s.count>0 && !!s.lastDone &&
     lastPrompt===continuationText(s.settings?.phrase).trim() && !!input && !editorValue(input).trim() &&
     evidence.lastUserControlPresent && evidence.visibleAssistantBodiesAfterLastUser===0 &&
     evidence.assistantActionsAfterLastUser===0 && !hasVisibleRetry;
   if(safeToOffer){
    state.sendStage='unanswered-continuation-handoff';
    state.deliveryConversation=conv;
    state.deliveryNotice='לא התקבלה תשובה במשך דקה — מכין HANDOFF לבדיקה';
    syncCountdown(null,conv);
    await prepareHandoff({verified:true,source:'stalled-continuation-review',kind:'unanswered-continuation'});
    return;
   }
  }else if(last){clearUnansweredClock()}
  if(s?.enabled && conv && !history.some(x=>messageRole(x)==='assistant'))state.lastError='Assistant turn not confidently detected: no automatic send (inspect DOM probe in DEBUG)';
  else if(state.lastError.startsWith('Assistant turn not confidently detected:'))state.lastError='';
  if(!s?.enabled||s.paused||!conv||!last||messageRole(last)!=='assistant'){
   // v2.4.55: distinct stage for every silent exit so a stalled tab is explainable from DEBUG / the night trace.
   if(s?.enabled&&!s.paused&&!lastIsUser)state.sendStage=!conv?'no-conversation':!last?'no-last-message':'last-message-not-assistant';
   return;
  }
  // Reply-body recognition may now begin during the post-Stop 2.5s grace,
  // but it NEVER authorizes a countdown or Send until the grace fully expires.
  // This allows the 2s verified-toolbar stability hold to overlap the grace,
  // instead of imposing two sequential waits (2.5s + 2s + polling).
  const generation= generationProbe();
  if(generation.active){
   if(generation.stopControls===0 && generation.graceMs>0 &&
      terminalRecovered.has(last) && terminalCompletionActionFollows(last)){
    if(state.graceOverlapKey!==lastKey){
     state.graceOverlapKey=lastKey;state.graceOverlapRecognitions++;
    }
    state.sendStage='terminal-generation-grace';
    state.graceWakeupSchedules++;
    wakeAfterTerminalStability(generation.graceMs);
   }else state.sendStage='generation-active';
   return;
  }
  // For a recovered terminal reply, wait 8 seconds unless an independently
  // visible Read aloud / Regenerate action follows this exact reply body.
  // Generation must already be idle (including its 2.5-second grace above).
  // Retain the full 8-second fail-closed hold if ChatGPT omits the toolbar.
  if(terminalRecovered.has(last)){
   const hasCompletionAction=terminalCompletionActionFollows(last);
   // v2.4.70: an explicit Continue Now click shortens the toolbar-less hold; the worker still gates the send.
   const manualHold=!hasCompletionAction&&typeof manualIntentFresh==='function'&&manualIntentFresh(conv);
   const minimumStableMs=manualHold?3000:hasCompletionAction?
    TERMINAL_STABLE_WITH_COMPLETION_ACTION_MS:TERMINAL_STABLE_WITHOUT_COMPLETION_ACTION_MS;
   // The no-toolbar history path has already proved the ENTIRE unchanged
   // response for 22 seconds. Reuse that clock only if this exact mounted
   // response still matches the proof. Other recovery paths keep the old
   // independent 8-second hold, and the worker still authorizes every Send.
   const fullBodyStableMs=!hasCompletionAction&&typeof toolbarlessTailStableMs==='function'
    ?toolbarlessTailStableMs(last):0;
   const effectiveStableMs=Math.max(answerStableMs,fullBodyStableMs);
   state.terminalStabilityMode=hasCompletionAction?'assistant-action-verified':
    (fullBodyStableMs>=minimumStableMs?'toolbar-missing-proven-overlap':'toolbar-missing');
   if(effectiveStableMs<minimumStableMs){
    state.sendStage='terminal-answer-stabilizing';
    wakeAfterTerminalStability(minimumStableMs-effectiveStableMs);
    return;
   }
  }else state.terminalStabilityMode='normal';
  if(state.terminalStabilityTimerId){clearTimeout(state.terminalStabilityTimerId);state.terminalStabilityTimerId=null}
  // If a user toolbar follows the last recognized assistant, the visible DOM
  // is incomplete: fail closed rather than send into an ambiguous conversation.
  const main=(()=>{const a=Array.from(document.querySelectorAll('main'));return a.find(m=>m.getClientRects().length>0)||a[0]||document.querySelector('[role="main"]')||document.body})();
  const lastAssistant=last;
  if(Array.from(main.querySelectorAll(B('copyMessage')+'')).some(button=>
    !!(lastAssistant.compareDocumentPosition(button)&Node.DOCUMENT_POSITION_FOLLOWING) &&
    !lastAssistant.contains(button))){state.sendStage='user-toolbar-after-assistant';return}
  // Clicked reconciliation runs at the START of check(), even during a
  // streaming assistant reply; never downgrade to a weak "any user bubble"
  // test here, since old visible continuations could incorrectly clear claims.
  const key=signature(last);state.signature=key;
  if(s.lastDone===key){
   // The current assistant reply has already been consumed. Following an
   // unverified closed-tab Send, v1.0.55 deliberately waits for a NEW reply;
   // never replay this one. Clear a stale maximum status if Maximum was raised.
   const quarantined=s.closedTabRecovery?.kind==='automatic-quarantine-no-replay' &&
    Number.isFinite(s.closedTabRecovery.at) &&
    Date.now()-s.closedTabRecovery.at>=0 &&
    Date.now()-s.closedTabRecovery.at<86400000;
   state.sendStage=quarantined?'awaiting-new-reply-after-recovery':'current-reply-already-processed';
   state.pendingNotice='';state.deliveryNotice='';
   return;
  }
  if(!s.pending){ // A conversation may start with user text; only continue after the extension has previously sent, or when enabled explicitly.
   // Do not start a hidden timer while the user is composing a manual prompt.
   // Once the draft is cleared or the submitted prompt receives an answer,
   // the normal assistant-observation path resumes without re-enabling the tab.
   // v2.4.60: a composer holding EXACTLY the configured phrase after an idle assistant reply is not a user draft;
   // fall through so a pending is scheduled (the guarded exact-draft send below then delivers it).
   const exactPhraseIdle=editorValue(editor()).trim()===String(continuationText(s.settings?.phrase)||'').trim()&&
    messageRole(messages().at(-1))==='assistant'&&!activeGeneration()&&
    !(state.lastTrustedComposerInputAt>Date.now()-15000);
   if(editor()&&editorValue(editor()).trim()&&!window.__CS3_OWNED_CONTINUATION_DRAFT&&!exactPhraseIdle){
    state.sendStage='manual-draft-temporary-hold';state.pendingNotice='';
    state.lastError='';syncCountdown(null,conv);return;
   }
   // The composer can clear before ChatGPT mounts the newly submitted user
   // turn. Hold the OLD assistant briefly rather than sending "Continue" into
   // the manual request during that DOM transition.
   if(state.manualSubmissionIntent?.conversation===conv&&
      Date.now()-state.manualSubmissionIntent.at<15000 &&
      state.manualSubmissionIntent.originSignature===key){
    state.sendStage='manual-submit-wait-for-new-turn';return;
   }
    state.sendStage='scheduling-continuation';
    // SmartContinue Timing mode: the measured duration of THIS reply, if any.
    const timingEvidence=state.scTiming?.evidenceFor({key,conversation:conv,last,receipt:s.timingReceipt,
     terminal:nativeReplyComplete(last)||terminalCompletionActionFollows(last)||recognition?.status==='toolbarless-stable'})??null;
    // After an explicit Start, report its time when this is the reply the
    // first look found finished, unchanged since and with no generation seen
    // since. The worker accepts it once, for the first countdown
    // (src/smartcontinue/engine/timing.js, scActivationGrant).
    const seen=state.activationSeen;
    const activationAt=s.activationReason==='user-enabled'&&seen?.at===s.activationAt&&seen.clean&&
     seen.conversation===conv&&seen.signature===key&&Date.now()-s.activationAt<=60000&&
     !(state.lastGenerationSeenAt>=s.activationAt)&&!activeGeneration()?s.activationAt:null;
    const observed=await msg({type:'CS3_OBSERVE',signature:key,conversation:conv,timingEvidence,activationAt,
     activationTurn:activationAt!==null&&seen.turn?seen.turn:null});
    if(observed?.state && conversation()===conv){
     state.scTiming?.decision(observed.state,key,conv,timingEvidence);
     syncCountdown(observed.state,conv);
     const pause=observed.state.paused?observed.state.pending:null;
     state.sendStage=pause?.smartPause?'smart-paused':pause?.timingPause?'timing-paused':'countdown-scheduled';
     consumeManualContinueIntent(observed.state,conv);
     if(observed.state.pending?.signature===key && state.lastGenerationSeenAt){
      // Approximate: last sampled Stop presence to the worker's persisted timer start.
      // This is not a wall-clock measurement of ChatGPT completion.
      state.latestScheduleFromStopMs=Math.max(0,observed.state.pending.dueAt-(s.settings?.delayMs||5000)-state.lastGenerationSeenAt);
     }
    }
    else if(!observed){state.sendStage='observation-waiting-for-worker';state.pendingNotice='ממתין לאישור מנוע הרקע להתחלת הספירה';}
    else{state.sendStage='observation-blocked';state.lastError='Observation blocked: '+(observed.error||'unknown')}
    return;
  }
  if(s.pending.conversation!==conv){state.sendStage='pending-other-conversation';return}
  // Recover ONLY a worker-proven phrase that THIS extension inserted before a
  // failed pre-click attempt. The marker survives content-script reinjection.
  // A normal draft, changed phrase, any previous click, or edited input cannot
  // enter this path. At most ONE retry is permitted and never a new insertion.
  const waiting=s.pending;
  const own=waiting.ownedDraft;
  const composer=editor();
  const configured=continuationText(s.settings?.phrase).trim();
  const sameDraft=!!composer&&!!configured&&editorValue(composer).trim()===configured;
  // v2.4.55: a pre-click failure could leave exactly the extension's phrase in the composer WITHOUT an ownedDraft marker
  // (ack not received); that text was then treated as user text forever. Ask the worker to adopt it (it re-verifies the live
  // page through CS3_OWNED_DRAFT_GUARD). Same idle gates as canResumeOwned; rate-limited; nothing is typed or sent here.
  const adoptableUnmarked=waiting.phase==='waiting-for-empty-composer'&&
   !waiting.claimedAt&&!own&&waiting.failureStage==='composer-not-empty'&&!!waiting.claimToken&&
   !!configured&&String(waiting.claimedPhrase||'').trim()===configured&&sameDraft&&
   !!key&&key===waiting.signature&&!activeGeneration()&&
   !interactiveSecurityProbe()&&!platformLimitBannerProbe().verified&&
   !handoffLimitProbe().verified&&!(state.lastTrustedComposerInputAt>Date.now()-1800000);
  // v2.4.56: name the FIRST failing adopt gate (diagnostic code only) so a parked tab can be explained from the night trace.
  if(!adoptableUnmarked&&waiting.phase==='waiting-for-empty-composer'&&!waiting.claimedAt&&!own&&waiting.failureStage==='composer-not-empty')
   state.sendDetail=!waiting.claimToken?'adopt-no-token':!(configured&&String(waiting.claimedPhrase||'').trim()===configured)?'adopt-phrase-mismatch':
    !sameDraft?'adopt-draft-not-phrase':!(key&&key===waiting.signature)?'adopt-signature-mismatch':activeGeneration()?'adopt-generation-active':
    (interactiveSecurityProbe()||platformLimitBannerProbe().verified||handoffLimitProbe().verified)?'adopt-security-or-limit':'adopt-recent-user-input';
  if(adoptableUnmarked&&observeSignatureStability(key)>=3000&&Date.now()-(state.lastOwnedAdoptAt||0)>=20000){
   state.lastOwnedAdoptAt=Date.now();
   state.sendStage='owned-draft-adopt-verifying';
   const adopted=await msg({type:'CS3_ADOPT_OWNED_DRAFT',conversation:conv,signature:key,claimToken:waiting.claimToken});
   if(adopted?.ok){state.lastError='';state.checkQueued=true;return}
   state.lastError='owned draft adopt denied: '+(adopted?.error||'unavailable');
   return;
  }
  const canResumeOwned=waiting.phase==='waiting-for-empty-composer'&&
   !waiting.claimedAt&&!!own&&own.ready===true&&!own.revoked&&
   own.claimToken===waiting.claimToken&&
   ownedRecoveryAllowed(waiting)&&sameDraft&&
   !!key&&key===waiting.signature&&!activeGeneration()&&
   !interactiveSecurityProbe()&&!platformLimitBannerProbe().verified&&
   !handoffLimitProbe().verified&&
   !(state.lastTrustedComposerInputAt>own.readyAt);
  if(canResumeOwned&&observeSignatureStability(key)>=3000){
   state.sendStage='owned-draft-recovery-verifying';
   const recovery=await msg({type:'CS3_RECLAIM_OWNED_DRAFT',
    conversation:conv,signature:key,claimToken:waiting.claimToken});
   if(recovery?.ok&&recovery.state?.pending?.phase==='pre-click'){
    state.signature=key;
    state.sendStage='owned-draft-recovery-reusing';
    state.continueSendTiming={kind:'durable-owned-draft',startedAt:Date.now(),
     phase:'reusing-original-draft'};
    syncCountdown(recovery.state,conv);
    const recovered=await sendText(configured,{reuseExactDraft:true,clickClaimToken:recovery.state.pending.claimToken});
    if(recovered){
     const confirmation=await msg({type:'CS3_CONFIRM',signature:key,
      conversation:conv,claimToken:recovery.state.pending.claimToken,evidence:state.sendStage});
     if(confirmation?.ok){state.lastError='';state.sendStage='owned-draft-recovered';
      syncCountdown(confirmation.state,conv);}
    }else if(['locate-editor','insert-text','locate-send-button','click-send'].includes(state.sendStage)){
     // Releasing a PRE-click claim never grants another automatic retry.
     await msg({type:'CS3_PRECLICK_FAILED',signature:key,conversation:conv,
      claimToken:recovery.state.pending.claimToken,
      stage:editorValue(editor()).trim()?'composer-not-empty':state.sendStage});
    }
    state.checkQueued=true;return;
   }
   state.sendStage='owned-draft-recovery-denied';
   state.lastError='durable draft recovery denied: '+(recovery?.error||'unavailable');
   return;
  }
  // v2.4.17.3: the SAME answer re-rendered (new signature) while the composer
  // holds exactly the extension's own worker-proven draft. That draft is not
  // user text: adopt the new signature, keep the draft, and let the guarded
  // owned-draft recovery above reuse it on the next pass. Any trusted user input
  // after the draft was proven, a different phrase, or a different answer still
  // takes the normal (blocked) path below.
  const driftedOwnedDraft=waiting.phase==='waiting-for-empty-composer'&&
   !waiting.claimedAt&&!!own&&own.ready===true&&!own.revoked&&
   own.claimToken===waiting.claimToken&&ownedRecoveryAllowed(waiting)&&
   sameDraft&&!!key&&key!==waiting.signature&&sameAnswer(waiting.signature,key)&&
   !activeGeneration()&&!interactiveSecurityProbe()&&
   !platformLimitBannerProbe().verified&&!handoffLimitProbe().verified&&
   !(state.lastTrustedComposerInputAt>own.readyAt);
  if(driftedOwnedDraft&&observeSignatureStability(key)>=3000){
   state.sendStage='owned-draft-rebase-verifying';
   const rebased=await msg({type:'CS3_REBASE_OWNED_DRAFT_PENDING',conversation:conv,
    oldSignature:waiting.signature,newSignature:key,claimToken:waiting.claimToken});
   if(rebased?.ok&&rebased.state?.pending?.signature===key){
    state.signature=key;state.lastError='';state.pendingNotice='';
    syncCountdown(rebased.state,conv);
    state.checkQueued=true;return;
   }
   state.lastError='owned draft rebase denied: '+(rebased?.error||'worker-unavailable');
  }
  // React may change the reply DOM while the user is writing. Mark the
  // UNSENT pending continuation as blocked before any signature rebase.
  // Never alter a claimed send or the extension-owned continuation draft.
  // v2.4.60: exactly the configured phrase in the composer, pending due and stable, no claim: send it through the guarded
  // exact-draft claim (same primitive as the Continue Now button) instead of holding forever as a 'user draft'.
  if(!s.pending.claimedAt&&sameDraft&&key===s.pending.signature&&Date.now()>=s.pending.dueAt&&
     observeSignatureStability(key)>=3000&&!activeGeneration()&&!interactiveSecurityProbe()&&
     !platformLimitBannerProbe().verified&&!handoffLimitProbe().verified&&!s.handoff&&!s.paused&&
     !(state.lastTrustedComposerInputAt>Date.now()-15000)&&Date.now()-(state.lastExactDraftAutoAt||0)>=20000){
   state.lastExactDraftAutoAt=Date.now();state.sendStage='exact-phrase-draft-auto-send';
   await sendExactDraftCore(s,conv,{automatic:true});
   state.checkQueued=true;return;
  }
  // The same deadline wakeup for an exact-phrase draft that is not due yet.
  if(!s.pending.claimedAt&&sameDraft&&key===s.pending.signature&&Date.now()<s.pending.dueAt)wakeAtDeadline(s.pending.dueAt);
  if(!s.pending.claimedAt && editor() && editorValue(editor()).trim() &&
     !window.__CS3_OWNED_CONTINUATION_DRAFT){
   if(s.pending.phase!=='waiting-for-empty-composer'){
    const blocked=await msg({type:'CS3_COMPOSER_BLOCKED',
     signature:s.pending.signature,conversation:conv,composerObservedAt:Date.now()});
    if(blocked?.ok)syncCountdown(blocked.state,conv);
   }
   state.sendStage='manual-draft-temporary-hold';
   state.lastError='';state.pendingNotice='';return;
  }
  if(s.pending.signature!==key){
   // An already-clicked send can never be rekeyed: this could duplicate a request.
   if(s.pending.claimedAt){
    state.sendStage='pending-mismatch-claimed';
    state.lastError='Pending reply changed after send claim; automatic retry blocked to avoid duplicates';
    state.pendingNotice='ההמשך ממתין לאימות — לא נשלחת הודעה כפולה';
    return;
   }
   if(!sameAnswer(s.pending.signature,key)){
    // A very short, initially mounted assistant answer can change its entire
    // prefix as ChatGPT finishes rendering. Old versions froze the unclaimed
    // countdown and required a click forever. Prove the CURRENT answer is
    // terminal and stable; the worker then independently checks the live page
    // before replacing ONLY the still-unclaimed scheduled signature.
    const stableEnough=terminalRecovered.has(last)?
     (terminalCompletionActionFollows(last)?5000:8000):5000;
    const input=editor();
    const canInspect=!s.paused&&!s.handoff&&!s.securityHold&&
     !!input&&!editorValue(input).trim()&&
     !activeGeneration()&&!interactiveSecurityProbe()&&
     !platformLimitBannerProbe().verified&&!handoffLimitProbe().verified;
    if(!canInspect){
     state.sendStage='pending-mismatch-composer-blocked';
     state.pendingNotice='המשך ממתין למצב בטוח';
     state.lastError='Pending changed while page was not safe to rebase';
     return;
    }
    if(answerStableMs<stableEnough){
     state.recoveryChecking=true;
     state.sendStage='pending-mismatch-stabilizing';
     state.pendingNotice='';
     state.lastError='';
     wakeAfterTerminalStability(stableEnough-answerStableMs);
     return;
    }
    state.recoveryChecking=true;
    state.sendStage='pending-mismatch-auto-rebase';
    state.pendingNotice='';
    const rebased=await msg({type:'CS3_AUTO_REBASE_PENDING',
     oldSignature:s.pending.signature,newSignature:key,conversation:conv});
    if(rebased?.ok&&rebased.state?.pending?.signature===key){
     state.sendStage='pending-auto-rebased';state.recoveryChecking=false;
     state.lastError='';state.pendingNotice='';
     syncCountdown(rebased.state,conv);
     state.checkQueued=true;
     return;
    }
    state.sendStage='pending-mismatch-unsafe';
    state.recoveryChecking=false;
    state.lastError='Automatic answer synchronization denied: '+(rebased?.error||'worker-unavailable');
    state.pendingNotice='התשובה השתנתה. לחץ לסנכרון';
    return;
   }
   if(answerStableMs<3000){
    state.sendStage='pending-mismatch-stabilizing';
    state.pendingNotice='התשובה מתעדכנת — מסנכרן את הספירה';
    return;
   }
   const input=editor();
   if(!input||editorValue(input).trim()){
    state.sendStage='pending-mismatch-composer-blocked';
    state.pendingNotice=input?'יש טקסט בשדה — פנה אותו כדי להמשיך':'לא נמצא שדה הקלדה לשליחת ההמשך';
    return;
   }
   const rebased=await msg({type:'CS3_REBASE_PENDING',oldSignature:s.pending.signature,newSignature:key,conversation:conv});
   if(rebased?.ok){
    syncCountdown(rebased.state,conv);
    state.sendStage='pending-rebased';state.lastError='';state.pendingNotice='';
   }else{
    state.sendStage='pending-rebase-rejected';
    state.lastError='Unable to rebase pending assistant reply: '+(rebased?.error||'unknown');
    state.pendingNotice='ההמשך נעצר — דרוש אימות לפני ניסיון נוסף';
   }
   return;
  }
  if(s.pending.claimedAt){
   if(s.pending.phase==='clicked'){
    // After an extension reload, the click may have happened but the acknowledgment
    // may have been lost. Never silently resend; surface the durable uncertainty.
    state.sendStage='pending-clicked-needs-review';
    state.deliveryConversation=conv;
    state.deliveryNotice='ההמשך ממתין לאימות — לא נשלחת הודעה כפולה';
   }
   // Recover only a *persisted* pre-click claim and only when the original assistant
   // is still the last turn and the composer is clean. The worker rechecks this.
   if(s.pending.phase==='pre-click' && Date.now()-s.pending.claimedAt>=15000){
    const restored=await msg({type:'CS3_RECOVER_PRECLICK',signature:key,conversation:conv,
     claimToken:s.pending.claimToken});
    if(restored?.ok){
     state.lastError='';state.pendingNotice='';state.sendStage='pre-click-safely-recovered';syncCountdown(restored.state,conv);
    }else{
     state.sendStage='pre-click-recovery-wait';
     state.pendingNotice='מאמת ניסיון המשך קודם לפני שליחה נוספת';
     state.lastError='Pre-click recovery awaiting proof: '+(restored?.error||'worker-unavailable');
    }
   }
   return;
  }
  const input=editor();
  if(!input){if(Date.now()>=s.pending.dueAt){state.sendStage='locate-editor';state.lastError='send blocked: composer not found (no claim made)'}return}
  if(editorValue(input).trim()){
   // A new user draft invalidates any earlier safe-resume retry diagnosis.
   state.composerReadyRecovery=null;
   // Mark the pending message as waiting instead of showing an expired timer.
   // No claim was acquired, and no existing user text is modified.
   if(s.pending.phase!=='waiting-for-empty-composer'){
    const blocked=await msg({type:'CS3_COMPOSER_BLOCKED',signature:key,conversation:conv,composerObservedAt:Date.now()});
    if(blocked?.ok)syncCountdown(blocked.state,conv);
   }
   state.sendStage='composer-not-empty';
   state.lastError='send blocked: composer has text; your draft is preserved. Clear it to allow continuation';
   return;
  }
  if(s.pending.phase==='waiting-for-empty-composer'){
   // The page is empty, but the worker still owns the unclaimed wait.  Keep
   // retries bounded and report *why* the live page proof was rejected; the
   // old UI showed "Waiting to restart countdown" forever with no reason.
   const token=conv+'\u0000'+key+'\u0000'+s.pending.dueAt;
   const previous=state.composerReadyRecovery;
   if(previous?.token===token&&Date.now()<previous.nextAt){
    state.sendStage='composer-ready-verification-wait';
    state.pendingNotice=previous.caption;
    return;
   }
   const ready=await msg({type:'CS3_COMPOSER_READY',signature:key,conversation:conv,composerObservedAt:Date.now()});
   if(ready?.ok){
    state.composerReadyRecovery=null;
    state.pendingNotice='';
    syncCountdown(ready.state,conv);state.sendStage='countdown-resumed';state.lastError='';
   }else{
    const error=String(ready?.error||'worker-unavailable');
    const reason=error.startsWith('resume-unsafe: ')?error.slice('resume-unsafe: '.length):error;
    const caption=reason==='generation-active'?'Waiting — ChatGPT is still responding':
     reason==='last-assistant-not-matching-claim'?'Blocked — the latest response changed; awaiting verification':
     reason==='newer-user-content-present'?'Blocked — a newer user message is present':
     reason==='composer-not-empty'?'Blocked — clear unsent prompt text':
     reason==='composer-not-found'?'Blocked — ChatGPT prompt is unavailable':
     reason==='not-waiting-for-composer'?'Checking updated countdown state…':
     'Countdown recovery blocked — '+reason;
    const failures=previous?.token===token?(previous.failures||0)+1:1;
    // Do not hammer the background queue when the same proof remains unsafe.
    state.composerReadyRecovery={token,caption,failures,nextAt:Date.now()+Math.min(6000,1000*failures)};
    state.pendingNotice=caption;
    state.sendStage='composer-ready-safety-blocked';
    state.lastError='countdown restart blocked: '+error;
   }
   return;
  }
  state.composerReadyRecovery=null;
  // Blank TEXT is not a hold: send literal Continue after the normal delay.
  // Never claim a worker timer before its locally visible countdown has
  // run for the configured duration. A slow DOM scan/state read can consume
  // most of the worker's delay before the countdown is first shown.
  const visibleFence=countdownVisibleDeadline(s.pending,conv);
  const sendNotBefore=Math.max(s.pending.dueAt,visibleFence);
  if(Date.now()<sendNotBefore){wakeAtDeadline(sendNotBefore);return}
  // These checks precede the durable claim so an existing draft cannot leave a stuck claim.
  // Timestamp only; this is not an independent Send timer or authorization.
  // Keep the most recent attempt readable in DEBUG even after the next reply starts.
  const manualNowActive=state.manualSendNowIntent?.conversation===conv&&
   state.manualSendNowIntent.signature===key&&Date.now()-state.manualSendNowIntent.at<60000;
  const timing={kind:manualNowActive?'manual-now':'auto',startedAt:Date.now(),workerDueAt:s.pending.dueAt,
   visibleDueAt:visibleFence,claimRequestedAt:Date.now(),phase:'claim-requested'};
  state.continueSendTiming=timing;
  const claim=await msg({type:'CS3_CLAIM',signature:key,conversation:conv});
  if(claim?.timedOut){timing.claimTimedOutAt=Date.now();timing.phase='claim-timeout';
   state.sendStage='claim-timeout';
   state.pendingNotice='Auto Continue: ממתין להתאוששות שירות הרקע; לא נשלחה הודעה נוספת';
  }else {timing.claimAckAt=Date.now();timing.phase=claim?.ok?'claimed':'claim-denied';}
  timing.claimWorkerTiming=claim?.timing||null;
  if(lifecycle.stopped||!claim?.ok){timing.failureStage=claim?.error||'claim-unavailable';return;}
  syncCountdown(claim.state,conv);
  state.activeContinueClaimToken=claim.state?.pending?.claimToken||null;
  if(await sendText(continuationText(claim.state?.settings?.phrase))){
   if(state.continueSendTiming){state.continueSendTiming.confirmationRequestedAt=Date.now();state.continueSendTiming.phase='confirmation-persisting';}
   const confirmation=await msg({type:'CS3_CONFIRM',signature:key,conversation:conv,claimToken:claim.state?.pending?.claimToken,evidence:state.sendStage});
   if(confirmation?.ok){state.lastError='';state.pendingNotice='';if(state.continueSendTiming){state.continueSendTiming.confirmationAckAt=Date.now();state.continueSendTiming.confirmedAt=Date.now();state.continueSendTiming.phase='confirmed';}}
   else if(confirmation?.timedOut){
    state.sendStage='confirmation-storage-timeout';
    state.pendingNotice='Auto Continue: ההודעה זוהתה בשיחה; שמירת האישור מתעכבת — לא תישלח הודעה נוספת';
    state.lastError='send: ChatGPT turn verified, but durable confirmation timed out; no repeat Send; await passive reconciliation';
    if(state.continueSendTiming){state.continueSendTiming.confirmationTimedOutAt=Date.now();state.continueSendTiming.phase='confirmation-timeout';state.continueSendTiming.failureStage='confirmation-storage-timeout';}
   }else{
    state.lastError='send: delivery evidence observed but confirmation write was not acknowledged';
    if(state.continueSendTiming)state.continueSendTiming.phase='confirmation-unacknowledged';
   }
  }else{
   if(['locate-editor','insert-text','locate-send-button','click-send'].includes(state.sendStage)){
    const hasText=!!editorValue(editor()).trim();
    // Do not overwrite/remove the user's draft. At pre-click, it is safe to
    // release the claim and wait with the original pending message.
    // v2.4.55: tell the worker when the composer holds EXACTLY the phrase this attempt typed (no trusted user input since the
    // claim) so the owned-draft marker is recorded even if its acknowledgement never arrived.
    const claimPhrase=continuationText(claim.state?.settings?.phrase).trim();
    const ownedPhraseExact=hasText&&!!claimPhrase&&editorValue(editor()).trim()===claimPhrase&&
     !(state.lastTrustedComposerInputAt>0&&state.lastTrustedComposerInputAt>=timing.claimRequestedAt);
    const failure=await msg({type:'CS3_PRECLICK_FAILED',signature:key,conversation:conv,
      claimToken:claim.state?.pending?.claimToken,ownedPhraseExact,
      stage:hasText?'composer-not-empty':state.sendStage});
    if(failure?.state)syncCountdown(failure.state,conv);
   }
   state.lastError=state.lastError||'send unconfirmed; waiting for verified recovery';
  }
 }catch(e){state.lastError=String(e)}finally{
  state.activeContinueClaimToken=null;
  const elapsed=Math.max(0,performance.now()-checkStarted);
  perfAudit.checkRuns++;perfAudit.checkTotalMs+=elapsed;
  perfAudit.checkMaxMs=Math.max(perfAudit.checkMaxMs,elapsed);
  state.busy=false;state.checkStartedAt=0;state.lastCheck=Date.now();
  // Read-only, short-lived blocker signal for the independent badge. Never
  // export content, draft text, lastError or a Send authorization here.
  if(!lifecycle.stopped){
   try{
    const cv=conversation();
    window.__CS3_MONITOR_NOTICE_STATUS={version:chrome.runtime.getManifest().version,
     conversation:cv,at:Date.now(),stage:String(state.sendStage||''),
     humanVerification:state.sendStage==='security-human-verification',
     // Advisory UI signal only. Active generation means the page is doing
     // work now, so an OLD, unresolved clicked claim must not appear as a
     // current failure. This grants no Send permission and clears no claim.
     activeGeneration:activeGeneration(),
     recoveryChecking:state.recoveryChecking===true,
     hasDeliveryNotice:!!state.deliveryNotice&&state.deliveryConversation===cv,
     hasPendingNotice:!!state.pendingNotice};
    window.dispatchEvent(new Event('cs3:monitor-notice'));
   }catch(_e){}
  }
  if(state.checkQueued&&!lifecycle.stopped){
   state.checkQueued=false;state.checkReruns++;
   clearTimeout(state.queuedCheckTimerId);
   state.queuedCheckTimerId=setTimeout(()=>{
    state.queuedCheckTimerId=null;
    if(!lifecycle.stopped)void check().catch(e=>{state.lastError='queued-check: '+String(e)});
   },state.manualSendNowIntent?.conversation===conversation()&&
     Date.now()-state.manualSendNowIntent.at<60000?0:150);
  }
 }}
 function closedTabReceipt(block,history,conv){
  if(block?.reason!=='closed-tab-unconfirmed'||block.phase!=='clicked'||
     typeof block.sourceSignature!=='string'||!block.sourceSignature.startsWith(conv+'|')||
     typeof block.claimedPhrase!=='string'||!block.claimedPhrase.trim())return null;
  const proof=clickedTranscriptReceipt({phase:'clicked',claimedAt:block.claimedAt,
   conversation:conv,signature:block.sourceSignature},history,block.claimedPhrase,conv);
  // Do not use a reply that's not the most recent completed assistant turn.
  if(!proof||proof.replyIndex!==history.length-1||activeGeneration())return null;
  const input=editor();
  if(!input||editorValue(input).trim()||interactiveSecurityProbe()||
     platformLimitBannerProbe().verified||handoffLimitProbe().verified)return null;
  return {assistantSignature:signature(history.at(-1)),sourceSignature:block.sourceSignature};
 }
 // Worker requests independent fresh proof immediately before a durable
 // recovery commit. This function never clicks, types, or sends anything.
 return {check,closedTabReceipt};
 };
})();
