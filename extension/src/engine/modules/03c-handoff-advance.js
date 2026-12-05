'use strict';
// HANDOFF navigation must not await a read-only Chrome source-tab probe forever.
// Timeout/Chrome errors are UNKNOWN, never authorization to navigate, retry a
// Send, or assume the source closed. This is intentionally NOT used around
// tabs.update(): a timed-out navigation could still commit later.
async function cs3BoundedAdvanceTabGet(id,timeoutMs=2500){
 let timer=null;
 const timeoutError=new Error('handoff-advance-tab-lookup-timeout');
 try{
  const tab=await Promise.race([
   Promise.resolve().then(()=>chrome.tabs.get(id)),
   new Promise((_resolve,reject)=>{timer=setTimeout(()=>reject(timeoutError),timeoutMs)})
  ]);
  if(!tab||tab.id!==id||typeof tab.url!=='string'||!tab.url){
   throw new Error('handoff-advance-tab-identity-unverified');
  }
  return tab;
 }catch(error){
  if(typeof storageQueueDiagnostics!=='undefined'){
   if(error===timeoutError)storageQueueDiagnostics.handoffAdvanceTabLookupTimeouts++;
   else storageQueueDiagnostics.handoffAdvanceTabLookupErrors++;
  }
  throw error;
 }finally{if(timer!==null)clearTimeout(timer)}
}
async function cs3BoundedAdvanceConversation(id){
 try{return conversationFromUrl((await cs3BoundedAdvanceTabGet(id)).url)}
 catch(_e){return null}
}
// Diagnostics are best effort: never let a stalled telemetry read prevent an
// already-authorized HANDOFF navigation. Late results have no side effect.
async function cs3BoundedAdvanceTelemetryRead(probe,timeoutMs=2500){
 let timer=null;
 const timeoutError=new Error('handoff-advance-telemetry-timeout');
 try{
  return await Promise.race([
   Promise.resolve().then(probe),
   new Promise((_resolve,reject)=>{timer=setTimeout(()=>reject(timeoutError),timeoutMs)})
  ]);
 }catch(error){
  if(typeof storageQueueDiagnostics!=='undefined'){
   if(error===timeoutError)storageQueueDiagnostics.handoffAdvanceTelemetryTimeouts++;
   else storageQueueDiagnostics.handoffAdvanceTelemetryErrors++;
  }
  throw error;
 }finally{if(timer!==null)clearTimeout(timer)}
}
// A 30s/15s NOW click can land while a status/alarm check is already in
// flight. That older check may have read the pre-click deadline and returned
// without transitioning. Coalescing NOW into it would lose the immediate
// action, including when the old worker timer has already fired and cleared.
// Queue ONE fresh check after the old one; keep the existing phase/transfer
// and one-use Send fences inside advanceHandoffOnce.
const handoffAdvanceRechecks=new Set();
async function advanceHandoff(conv,{recheckOnInFlight=false}={}){
 const existing=handoffAdvanceInFlight.get(conv);
 if(existing){
  if(recheckOnInFlight)handoffAdvanceRechecks.add(conv);
  return existing;
 }
 const task=(async()=>{
  do{
   handoffAdvanceRechecks.delete(conv);
   try{await advanceHandoffOnce(conv)}catch(e){
    // A superseding explicit NOW still deserves its fresh verification;
    // never turn an unrelated earlier probe error into a lost click.
    // The new pass rechecks the durable phase and cannot replay Send.
    if(!handoffAdvanceRechecks.has(conv))throw e;
    log('handoff older check failed before NOW recheck',String(e).slice(0,120));
   }
  }while(handoffAdvanceRechecks.delete(conv));
 })();
 handoffAdvanceInFlight.set(conv,task);
 try{return await task}finally{
  if(handoffAdvanceInFlight.get(conv)===task)handoffAdvanceInFlight.delete(conv);
  handoffAdvanceRechecks.delete(conv);
 }
}
async function advanceHandoffOnce(conv){
 let h=(await read(HKEY,{}))[conv];if(!h)return;
 if(await emergencyStopped(h.sourceTabId))return;
 // Applies to restored alarms, stale popup ticks and ongoing old transfers.
 if(await stopInactiveAutomaticHandoff(h))return;
 // A legacy configured-maximum HANDOFF is no longer an automatic action.
 // Also abort any UNSENT automatic transfer if Maximum was reduced mid-wait.
 // Never cancel an uncertain Send (sending/submitted), and preserve the prompt.
 if(['wait-foreground','wait-open','paused','opening','drafting','wait-send'].includes(h.phase) &&
    h.source!=='manual-user-request'){
  const ledger=(await read(CKEY,{}))[conv];
  const tabs=await read(SKEY,{});
  const local=tabs[String(h.sourceTabId)];
  if(h.source==='configured-continuation-limit'||
     (ledger&&local&&scopedMaximumReached(local,ledger,conv))){
   await markHandoff(conv,h.phase,{phase:'stopped',dueAt:null,remainingMs:0,
    stopReason:'configured-maximum-reached',stoppedDuringPhase:h.phase,
    stoppedAt:Date.now()},h.transferId);
   return;
  }
 }
 // The only intentional bypass of the 30-second opening gate is CONTINUE NOW.
 // A missing, stale or malformed deadline must never mean "open immediately".
 if(h.phase==='wait-foreground'){
  // Never re-arm a manually requested navigation merely because the user
  // returned to the window after leaving it. A new click is required.
  if(h.source==='manual-user-request')
   await stopStaleManualHandoff(h,'manual-handoff-left-foreground');
  else await resumeForegroundHandoff(h);
  return;
 }
 if(h.phase==='wait-open')h=await normalizeHandoff(h);
 const openGate=h?.skipOpenDelay?h.dueAt:Math.max(h?.dueAt??Infinity,h?.openNotBefore??Infinity);
 if(h.phase==='wait-open'&&Number.isFinite(h.dueAt)&&Number.isFinite(openGate)&&Date.now()>=openGate){
  // No age-based expiry: it used to turn a harmless background wait into
  // a terminal STOP after two minutes, requiring an unnecessary user click.
  // Every actual navigation still requires the exact source, session binding,
  // fresh platform banner, safe composer and source-selection checks below.
  const selectionProof=await handoffNavigationSourceDecision(h);
  if(!selectionProof.ok){
   // A manual click must not silently navigate after the user has moved to
   // another tab/window. Do not leave an armed timer for their return.
   if(h.source==='manual-user-request')
    await stopStaleManualHandoff(h,'manual-source-not-foreground-at-navigation');
   else await deferPreNavigationForForeground(h,'wait-open',selectionProof.reason);
   return;
  }
  if(h.source!=='manual-user-request'){
   const selection=await automaticHandoffSourceDecision(h.sourceTabId,conv);
   if(!selection.ok){
    await deferPreNavigationForForeground(h,'wait-open',
     'automatic-handoff-source-not-selected',{selectionWaitReason:selection.reason});
    return;
   }
  }
  // Updates may clear storage.session while preserving the old workflow in
  // storage.local. Never enter navigation with that stale transfer ID: put it
  // through live foreground recovery to build a new, independently bound one.
  if(cs3IsAutomaticHandoffSource(h.source)&&!await verifiedTransferSession(h)){
   const waiting=await deferPreNavigationForForeground(h,'wait-open','session-binding-lost-after-reload');
   if(waiting)await resumeForegroundHandoff(waiting);
   return;
  }
  h=await markHandoff(conv,'wait-open',{phase:'opening',dueAt:null,openingAt:Date.now(),
   foregroundWaitReason:null,foregroundWaitingSince:null},h.transferId);
  if(!h)return;
  // The original Chrome tab is the HANDOFF destination. Never create a tab.
  // Claim the transition before navigation, preventing duplicate navigation ticks.
  const sourceId=h.sourceTabId;
  if(!Number.isInteger(sourceId)){
   await markHandoff(conv,'opening',{phase:'failed',error:'Source tab ID unavailable; HANDOFF text preserved'},h.transferId);return;
  }
  let source;
  try{source=await cs3BoundedAdvanceTabGet(sourceId)}catch(e){
   await markHandoff(conv,'opening',{phase:'failed',error:'Source tab unavailable; HANDOFF text preserved: '+String(e)},h.transferId);return;
  }
  if(!h.transferId){await markHandoff(conv,'opening',{phase:'failed',error:'Legacy HANDOFF has no verified transfer identity; restart from source tab'});return;}
  // Saved tab IDs can be reused after Chrome restores sessions. A matching
  // conversation URL alone is not sufficient authorization to navigate it.
  if(!await verifiedTransferSession(h)){
   await markHandoff(conv,'opening',{phase:'failed',
    error:'HANDOFF session binding unavailable; original chat preserved'},h.transferId);
   return;
  }
  // The tab ID may survive while Chrome/ChatGPT navigates to an entirely
  // different conversation during the 30-second countdown. Verify exact
  // source identity and unsent composer data immediately before navigation.
  if(conversationFromUrl(source.url)!==conv){
   await markHandoff(conv,'opening',{phase:'failed',error:'Source tab no longer shows the original conversation; HANDOFF text preserved'},h.transferId);return;
  }
  let sourceProbe;
  try{sourceProbe=(await cs3ExecuteBoundPageScript({target:{tabId:sourceId},func:handoffRestartComposerProbe,
   args:[{allowTextDraft:h.source==='manual-user-request'&&!!h.sourceDraftFingerprint}]}))?.[0]?.result}
  catch(e){await markHandoff(conv,'opening',{phase:'failed',error:'Source composer could not be verified before navigation; text preserved: '+String(e)},h.transferId);return}
  if((await cs3BoundedAdvanceConversation(sourceId))!==conv){await markHandoff(conv,'opening',{phase:'failed',error:'Source conversation changed during verification; saved context preserved'},h.transferId);return;}
  if(!sourceProbe?.ok){
   if(sourceProbe?.reason==='generation-active'){
    // A real in-progress answer is TEMPORARY, not a failed HANDOFF.
    // Retain the original 30-second gate, prompt and transfer binding.
    // The page-agent/status ticks resume this transfer once the answer ends.
    await deferPreNavigationForForeground(h,'opening','generation-active',
     {composerSafetyEvidence:'generation-active'});
    return;
   }
   await markHandoff(conv,'opening',{phase:'failed',error:'Source composer not safe for navigation: '+(sourceProbe?.reason||'unknown')+'; HANDOFF text preserved',composerSafetyEvidence:sourceProbe?.attachmentEvidence||sourceProbe?.reason||'unknown'},h.transferId);return;
  }
  // A manual HANDOFF may carry an unsent TEXT draft only if the same text
  // was explicitly approved. An edit or removal during the 30-second gate
  // blocks navigation instead of discarding or silently updating that draft.
  if(h.source==='manual-user-request'&&h.sourceDraftFingerprint){
   const match=sourceProbe?.draftPresent&&
    (await cs3ManualDraftFingerprint(sourceProbe.draftText))===h.sourceDraftFingerprint;
   if(!match){await markHandoff(conv,'opening',{phase:'failed',
    error:'Source draft changed after HANDOFF confirmation; original page preserved'},h.transferId);return;}
  }
  // Direct source evidence wins. When it is unavailable (e.g. a
  // virtualized first reply), prefer a previously captured source mode;
  // otherwise the user explicitly requires a normal Chat HANDOFF fallback.
  // Never infer Work from the account-wide, last-used mode selector.
  // A confirmed Work task is stronger evidence than the absence of a
  // currently visible Work button. Keep it across DOM virtualization.
  const chosenSourceMode=['chat','work'].includes(sourceProbe.sourceMode)?sourceProbe.sourceMode:
   (['chat','work'].includes(h.sourceMode)?h.sourceMode:'unknown');
  h=await markHandoff(conv,'opening',{sourceMode:chosenSourceMode,
   sourceModeFallback:chosenSourceMode==='unknown'},h.transferId);
  if(!h)return;
  if(await stopInactiveAutomaticHandoff(h))return;
  if(cs3IsAutomaticHandoffSource(h.source)){
   // Recheck the real platform control at the LAST safe point before we
   // navigate away. A stale 30-second timer is not evidence of a live limit.
   let live=null,probeError=null;
   try{live=(await cs3ExecuteBoundPageScript({target:{tabId:sourceId},func:platformLimitSnapshot,args:[h.source]}))?.[0]?.result||null}
   catch(e){probeError='execute-script-failed'}
   let sameUnansweredContinuation=true;
   if(h.source===CS3_TERMINAL_ERROR_HANDOFF_SOURCE){
    // A visible error can outlive a changed transcript. Never navigate if a
    // new assistant reply or another user request appeared during the 30s.
    const currentState=(await read(SKEY,{}))[String(sourceId)];
    const latest=live?.archiveTurns?.at(-1);
    const phrase=String(currentState?.settings?.phrase||'').trim();
    sameUnansweredContinuation=!!phrase&&latest?.role==='User'&&
     latest.text?.trim()===phrase&&currentState?.pending==null&&
     currentState?.sendSafetyBlock==null&&
     typeof currentState?.lastDone==='string'&&currentState.lastDone.startsWith(conv+'||');
   }
   if(!live?.verified||live.source!==h.source||live.conversation!==conv||!sameUnansweredContinuation){
    // Persist only non-content proof metadata for debugging a stopped transfer.
    const verificationDiagnostic={at:Date.now(),verified:live?.verified===true,
     reason:probeError||(!sameUnansweredContinuation?'terminal-unanswered-turn-changed':live?.verified&&live.conversation!==conv?'conversation-mismatch':live?.reason||'no-probe-result'),
     verificationKind:live?.verificationKind||null};
    // v2.4.71: a hidden/background tab can fail this DOM proof only because ChatGPT re-rendered or throttled
    // the page (operator 28/11: banner proof lost after 60 s, STOPPED for 61 min until an icon click).
    // That is transient and pre-navigation: wait in the auto-resuming wait-foreground phase (the 30 s
    // alarm and focus events re-verify a FRESH banner + composer before any navigation) instead of a
    // terminal STOP. A foreground tab, a different conversation and the terminal-error source still STOP.
    if(h.source!==CS3_TERMINAL_ERROR_HANDOFF_SOURCE&&verificationDiagnostic.reason!=='conversation-mismatch'){
     const fgNow=await foregroundHandoffSourceDecision(sourceId,conv);
     if(!fgNow.ok){
      await deferPreNavigationForForeground(h,'opening','platform-limit-unverified-in-background',
       {lastPlatformLimitCheck:verificationDiagnostic,foregroundBlocker:fgNow.reason});
      return;
     }
    }
    await markHandoff(conv,'opening',{phase:'stopped',dueAt:null,stoppedAt:Date.now(),
     stopReason:h.source===CS3_TERMINAL_ERROR_HANDOFF_SOURCE?'terminal-error-no-longer-verified':'platform-limit-no-longer-verified',stoppedDuringPhase:'opening',lastPlatformLimitCheck:verificationDiagnostic},h.transferId);
    return;
   }
  }
  if(await stopInactiveAutomaticHandoff(h))return;
  // Check again at the last safe point: the user may change the active tab
  // during the 30-second countdown or while DOM safety is being inspected.
  let selectionAtNavigation=null;
  if(h.source!=='manual-user-request'){
   selectionAtNavigation=await automaticHandoffSourceDecision(sourceId,conv);
   if(!selectionAtNavigation.ok){
    await deferPreNavigationForForeground(h,'opening',
     'automatic-handoff-source-not-selected',{selectionWaitReason:selectionAtNavigation.reason});
    return;
   }
  }
  // The pre-navigation DOM read and platform check were asynchronous: verify
  // unique-background or focused-source eligibility again before claiming it.
  const finalForeground=await handoffNavigationSourceDecision(h);
  if(!finalForeground.ok){
   if(h.source==='manual-user-request')
    await stopStaleManualHandoff(h,'manual-source-not-foreground-at-navigation');
   else await deferPreNavigationForForeground(h,'opening',finalForeground.reason);
   return;
  }
  // Snapshot verified automatic source consent BEFORE destroying the
  // /c/<source> URL. After navigation the normal per-chat Auto Continue
  // switch resets to OFF; that must not silently revoke this exact HANDOFF.
  // A later explicit STOP/Disable still overrides the snapshot in the
  // canonical consent checker, and a lost session binding never renews it.
  let postNavigationAutoConsent=null;
  const originTabs=await read(SKEY,{});
  const origin=originTabs[String(sourceId)];
  const originLedgers=await read(CKEY,{});
  const sourceLedger=originLedgers[conv];
  // COUNT is a SOURCE-conversation value. Once same-tab navigation starts,
  // the fresh ChatGPT composer has no conversation and shows 0. Capture the
  // verified source number before navigation, and use this durable snapshot
  // only for this exact transfer after its native Send is verified.
  const sourceCount=origin&&sourceLedger?visibleCount(origin,sourceLedger,conv):null;
  const sourceVisibleCount=Number.isSafeInteger(sourceCount)&&sourceCount>=0?sourceCount:null;
  if(cs3IsAutomaticHandoffSource(h.source)){
   if(origin?.enabled!==true||origin.paused===true||origin.conversation!==conv||
      !['user-enabled','user-resumed','verified-handoff-source-carried'].includes(origin.activationReason)||
      Number(origin.lastExplicitStopAt||0)>=h.preparedAt||
      sourceVisibleCount===null||
      !(await verifiedTransferSession(h))){
    await markHandoff(conv,'opening',{phase:'failed',
     error:'Automatic HANDOFF source consent or count changed before navigation'},h.transferId);
    return;
   }
   postNavigationAutoConsent={transferId:h.transferId,conversation:conv,
    sourceTabId:sourceId,approvedAt:Date.now()};
  }
  h=await markHandoff(conv,'opening',{phase:'drafting',targetTabId:sourceId,openedAt:Date.now(),
   selectionAtNavigation,foregroundAtNavigation:finalForeground,
   postNavigationAutoConsent,sourceVisibleCount},h.transferId);
  if(!h)return;
  if(await stopInactiveAutomaticHandoff(h))return;
  // SINGLE-TAB, DIRECT NAVIGATION ONLY: source /c/<id> -> clean chatgpt.com/.
  // Never create a tab, insert a #cs3-handoff-* placeholder, or set active:true.
  // The original conversation remains reachable via the browser Back history.
  const lastUrl=await cs3BoundedAdvanceConversation(sourceId);
  if(lastUrl!==conv){
   await markHandoff(conv,'drafting',{phase:'failed',
    error:'Source changed immediately before navigation; original chat preserved'},h.transferId);
   return;
  }
  await recordExtensionNavigation(h,'attempted','handoff-direct-same-tab-navigation');
  const postAuditSelection=await handoffNavigationSourceDecision(h);
  if(!postAuditSelection.ok){
   await recordExtensionNavigation(h,'blocked',postAuditSelection.reason);
   if(h.source==='manual-user-request')
    await stopStaleManualHandoff(h,'manual-source-not-foreground-at-navigation');
   else await deferPreNavigationForForeground(h,'drafting',postAuditSelection.reason);
   return;
  }
  // A STOP or transfer replacement can be persisted while the awaited
  // navigation journal/source-selection checks run. Re-read the transfer at
  // the LAST safe point, with no further await before issuing navigation.
  // Otherwise a stale tick could navigate the user's tab after STOP succeeded.
  const currentBeforeNavigation=(await read(HKEY,{}))[conv];
  if(!currentBeforeNavigation||currentBeforeNavigation.phase!=='drafting'||
     currentBeforeNavigation.transferId!==h.transferId||
     currentBeforeNavigation.sourceTabId!==sourceId||
     currentBeforeNavigation.targetTabId!==sourceId){
   await recordExtensionNavigation(h,'blocked','transfer-stopped-or-replaced-before-navigation');
   return;
  }
  try{
   if(await emergencyStopped(sourceId))return;
   // Last duplicate/URL check; never activate a background tab. An event-loop
   // gap still exists in Chrome, but this reduces races without focus stealing.
   const navigationSelection=await handoffNavigationSourceDecision(h);
   if(!navigationSelection.ok){
    await recordExtensionNavigation(h,'blocked',navigationSelection.reason);
    if(h.source==='manual-user-request')
     await stopStaleManualHandoff(h,'manual-source-not-foreground-at-navigation');
    else await deferPreNavigationForForeground(h,'drafting',navigationSelection.reason);
    return;
   }
   const finalCurrent=(await read(HKEY,{}))[conv];
   if(finalCurrent?.phase!=='drafting'||finalCurrent.transferId!==h.transferId||
      finalCurrent.sourceTabId!==sourceId||finalCurrent.targetTabId!==sourceId)return;
   if(await emergencyStopped(sourceId))return;
   const safeHomeUrl=await savePreNavigationChatUrl(h);
   if(!safeHomeUrl){
    await markHandoff(conv,'drafting',{phase:'failed',
     error:'Could not save original chat URL; original conversation preserved'},h.transferId);
    return;
   }
   // Take one content-free SOURCE snapshot before the old document is
   // destroyed. This evidence remains available in DEBUG on the new/blank
   // page, including after a browser restart. Failed telemetry is not a Send
   // permission, and cannot bypass any subsequent safety checks.
   try{
    const [debugSource,debugTab,sourceContent]=await cs3BoundedAdvanceTelemetryRead(()=>Promise.all([
     fastTabState(sourceId),cs3BoundedAdvanceTabGet(sourceId),cs3HandoffSourceContentDigest(sourceId)
    ]));
    await cs3HandoffSourceDebugWriteEvent(h,'pre-navigation-snapshot',{
     capturedAt:Date.now(),sourceTabStatus:debugTab.status||null,
     sourceWindowId:Number.isInteger(debugTab.windowId)?debugTab.windowId:null,
     sourceTabActive:debugTab.active===true,sourceTabDiscarded:debugTab.discarded===true,
     sourceTabFrozen:debugTab.frozen===true,
     sourceConversationVerified:conversationFromUrl(debugTab.url)===conv,
     sessionBindingVerified:await verifiedTransferSession(h),
     count:Number.isInteger(debugSource.count)?debugSource.count:null,
     enabled:debugSource.enabled===true,paused:debugSource.paused===true,
     pendingPhase:cs3HandoffSourceDebugSafeReason(debugSource.pending?.phase),
     securityHold:debugSource.securityHold===true,
     handoffPhase:h.phase,sourceContent,sourceComposerSafe:sourceProbe?.ok===true,
     sourceComposerReason:cs3HandoffSourceDebugSafeReason(sourceProbe?.reason),
     automaticSourceSelected:selectionAtNavigation?.ok===true,
     foregroundVerified:navigationSelection?.ok===true,
     platformLimitRequired:h.source==='verified-platform-limit-alert',
     platformLimitRecheckPassed:h.source==='verified-platform-limit-alert'?true:null,
     terminalDeliveryErrorRequired:h.source===CS3_TERMINAL_ERROR_HANDOFF_SOURCE,
     terminalDeliveryErrorRecheckPassed:h.source===CS3_TERMINAL_ERROR_HANDOFF_SOURCE?true:null
    });
   }catch(_e){} // A diagnostic write is not an authorization and cannot gate navigation.
   // Persisting the backup or diagnostics yields to other controls: verify that STOP and a
   // replaced transfer did not arrive before this navigation attempt.
   const lastRecord=(await read(HKEY,{}))[conv];
   const lastTab=await cs3BoundedAdvanceTabGet(sourceId).catch(()=>null);
   if(!lastRecord||lastRecord.phase!=='drafting'||lastRecord.transferId!==h.transferId||
      !lastTab||conversationFromUrl(lastTab.url)!==conv||await emergencyStopped(sourceId))return;
   if(h.source==='manual-user-request'&&h.sourceDraftFingerprint){
    const finalDraft=(await cs3ExecuteBoundPageScript({target:{tabId:sourceId},
     func:handoffRestartComposerProbe,args:[{allowTextDraft:true}]}).catch(()=>null))?.[0]?.result;
    if(!finalDraft?.ok||!finalDraft.draftPresent||
       (await cs3ManualDraftFingerprint(finalDraft.draftText))!==h.sourceDraftFingerprint){
     await markHandoff(conv,'drafting',{phase:'failed',
      error:'Source draft was changed or could not be verified immediately before navigation'},h.transferId);
     return;
    }
   }
   // Work task signals may disappear when virtualized while waiting. An
   // UNKNOWN reread is not authority to change the captured source mode;
   // an explicit, conflicting mode is a hard stop.
   const modeProof=(await cs3ExecuteBoundPageScript({target:{tabId:sourceId},
    func:handoffRestartComposerProbe,args:[{allowTextDraft:h.source==='manual-user-request'&&!!h.sourceDraftFingerprint}]}).catch(()=>null))?.[0]?.result;
   if(!modeProof?.ok || (['chat','work'].includes(modeProof.sourceMode)&&
      ['chat','work'].includes(h.sourceMode)&&modeProof.sourceMode!==h.sourceMode)){
    await markHandoff(conv,'drafting',{phase:'failed',error:'Source chat type changed before HANDOFF navigation; original chat preserved'},h.transferId);
    return;
   }
   // The final draft probe awaits page code. STOP or another transfer could
   // have been committed meanwhile: re-read both fences before navigating.
   if(h.source==='manual-user-request'){
    // Repeat the SAME one-use consent/session/unique-source proof at the last
    // navigation boundary. A toolbar popup is not required to stay open.
    const finalUserSelection=await handoffNavigationSourceDecision(h);
    if(!finalUserSelection.ok){
     await recordExtensionNavigation(h,'blocked',finalUserSelection.reason);
     await stopStaleManualHandoff(h,'manual-source-not-foreground-at-navigation');
     return;
    }
   }
   const finalTransfer=(await read(HKEY,{}))[conv];
   if(!(await cs3VerifyStoredSourceBinding(sourceId,finalTransfer)).ok){
    await recordExtensionNavigation(h,'blocked','source-document-or-snapshot-changed');
    await markHandoff(conv,'drafting',{phase:'failed',error:'Source document or snapshot changed before navigation'},h.transferId);
    return;
   }
   if(!finalTransfer||finalTransfer.phase!=='drafting'||
      finalTransfer.transferId!==h.transferId||
      finalTransfer.sourceTabId!==sourceId||
      await emergencyStopped(sourceId)||(await cs3BoundedAdvanceConversation(sourceId))!==conv)return;
   await chrome.tabs.update(sourceId,{url:safeHomeUrl});
   // Chrome can resolve tabs.update while the old ChatGPT SPA route remains
   // active. A resolved API promise is NOT proof that a new chat was opened.
   // Observe the actual tab URL, then allow only one tightly fenced retry.
   void cs3HandoffSourceDebugWriteEvent(h,'navigation-api-resolved',{reason:'direct-chatgpt-home'});
   await new Promise(resolve=>setTimeout(resolve,1400));
   let observedTab=await cs3BoundedAdvanceTabGet(sourceId).catch(()=>null);
   if(!isFreshChatUrl(observedTab?.url)){
    const retryRecord=(await read(HKEY,{}))[conv];
    const stillOwned=retryRecord?.phase==='drafting'&&retryRecord.transferId===h.transferId&&
      retryRecord.sourceTabId===sourceId&&retryRecord.targetTabId===sourceId&&
      await verifiedTransferSession(retryRecord)&&!await emergencyStopped(sourceId);
    if(stillOwned&&conversationFromUrl(observedTab?.url)===conv){
     await recordExtensionNavigation(h,'retrying','new-chat-url-not-observed-after-first-update');
     await chrome.tabs.update(sourceId,{url:safeHomeUrl});
     await new Promise(resolve=>setTimeout(resolve,1400));
     observedTab=await cs3BoundedAdvanceTabGet(sourceId).catch(()=>null);
    }
   }
   if(!isFreshChatUrl(observedTab?.url)){
    await recordExtensionNavigation(h,'failed','new-chat-navigation-not-observed');
    await markHandoff(conv,'drafting',{phase:'failed',
     draftLastError:'new-chat-navigation-not-observed',
     error:'New chat navigation did not take effect; no draft was inserted or sent; original conversation preserved'},h.transferId);
    return;
   }
   await recordExtensionNavigation(h,'requested','chrome-direct-new-chat-navigation-verified');
  }catch(e){
   void cs3HandoffSourceDebugWriteEvent(h,'navigation-api-rejected',{reason:'chrome-tab-update-rejected'});
   await recordExtensionNavigation(h,'failed','chrome-tab-update-rejected');
   await markHandoff(conv,'drafting',{phase:'failed',error:'Could not navigate original tab: '+String(e)},h.transferId);return;
  }
  await placeHandoffDraft(conv);
 }else if(h.phase==='drafting'){
  await placeHandoffDraft(conv);
 }else if(h.phase==='wait-send'&&Number.isFinite(h.dueAt)&&Date.now()>=h.dueAt){
  // Mark sending BEFORE clicking. On failure, do NOT retry an uncertain Send.
  if(await stopInactiveAutomaticHandoff(h))return;
  h=await markHandoff(conv,'wait-send',{phase:'sending',dueAt:null,sendingAt:Date.now()},h.transferId);
  if(h)await sendHandoffDraft(conv);
 }
}
