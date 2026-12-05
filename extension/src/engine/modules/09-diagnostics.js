'use strict';
async function cs3HandleDiagnosticMessage(msg,sender,id){
 if(msg.type==='CS3_PASSIVE_DIAG'){
  const current=await tabState(id);
  if(current.enabled)return {ok:false,error:'tab-active-use-live-debug'};
  const tab=await chrome.tabs.get(id);
  if(!tab.url?.startsWith('https://chatgpt.com/'))return {ok:false,error:'not-chatgpt'};
  try{
   const snapshots=await cs3ExecuteBoundPageScript({target:{tabId:id},func:()=>{
    const main=(()=>{const a=Array.from(document.querySelectorAll('main'));return a.find(m=>m.getClientRects().length>0)||a[0]||document.querySelector('[role="main"]')||document.body})();
    const count=selector=>main.querySelectorAll(selector).length;
    const stop=Array.from(document.querySelectorAll('button')).some(b=>
      b.getClientRects().length && ((window.CS3_UI_LABELS?.match?.('stop',b.getAttribute('aria-label')))||/^(stop|stop generating|עצור)$/i.test(b.getAttribute('aria-label')||'')));
    return {urlKind:/^(true|1|yes)$/i.test(new URLSearchParams(location.search).get('temporary-chat')||'')?'temporary-chat':location.pathname.startsWith('/c/')?'conversation':'other',
     readyState:document.readyState,activeGeneration:stop,
     userBubbleCount:count('.whitespace-pre-wrap'),
     dilResponseRoots:count('[class*="DilResponseRoot"]'),
     markdownRoots:count('[class*="MarkdownRoot"]'),
     readAloudControls:count(window.CS3_UI_LABELS?.btn?.('readAloud')||'button[aria-label="Read aloud"]'),
     copyMessageControls:count(window.CS3_UI_LABELS?.btn?.('copyMessage')||'button[aria-label="Copy message"]'),
     // No chat text, title or URL is collected.
    };
   }});
   return {ok:true,monitoring:false,source:'one-shot-passive-dom-snapshot',
    contentVersion:null,dom:snapshots?.[0]?.result||null};
  }catch(e){return {ok:false,monitoring:false,error:'passive-diagnostic-unavailable: '+String(e)}}
 }
 if(msg.type==='CS3_RECONNECT'){
  const repair=await ensureContent(id);
  if(repair.ok){
   try{repair.diagnostic=await cs3SendBoundTabMessage(id,{type:'CS3_DIAG'})}catch(_e){}
  }
  return repair;
 }
 if(msg.type==='CS3_DEBUG'){
  // A DEBUG report is observational. In particular, never run
  // recoverTerminalHandoff() while simply opening the diagnostics popup.
  // Run independent snapshots concurrently: a sluggish focus check must not
  // delay storage, settings, or the rest of the diagnostic evidence.
  const started=Date.now(),timings={};
  const measured=async(label,operation)=>{
   const at=Date.now();try{return await operation()}finally{timings[label]=Date.now()-at}
  };
  const restartAuditTask=measured('restartAuditMs',async()=>{
   const rows=(await chrome.storage.local.get('cs3:handoff-restart-audit-v1'))['cs3:handoff-restart-audit-v1']||[];
   // The exact source tab + conversation must both match; otherwise this
   // is historical evidence, not proof about this tab or a new authorization.
   const current=await currentConversation(id);
   return rows.filter(r=>r.tabId===id&&r.conversation===current).slice(-5);
  });
  // Read-only full-browser-restart diagnosis. Durable HKEY is evidence of a
  // previous verified UI receipt, NOT a replacement for the missing one-use
  // storage.session binding. Never infer a live transfer from a recycled tab ID.
  const postRestartReceiptTask=measured('postRestartReceiptMs',async()=>{
   const tab=await chrome.tabs.get(id).catch(()=>null);
   const destination=conversationFromUrl(tab?.url);
   if(!destination||isTemporaryChatUrl(tab?.url))return null;
   const rows=await read(HKEY,{});
   const candidates=Object.entries(rows).filter(([source,h])=>
    source===h?.conversation&&h.phase==='submitted'&&
    h.sourceTabId===id&&h.targetTabId===id&&
    h.destinationConversation===destination&&
    h.deliveryStatus==='user-turn-observed'&&h.sendOutcome==='verified-ui'&&
    Number.isFinite(h.sentAt)&&Number.isFinite(h.deliveryVerifiedAt)&&
    h.sentAt<=h.deliveryVerifiedAt&&h.deliveryVerifiedAt<=Date.now()&&
    Date.now()-h.deliveryVerifiedAt<=48*60*60*1000&&
    !h.carryFinalizedAt);
   if(candidates.length!==1)return null;
   const h=candidates[0][1];
   // Do not expose prompts, attachments or transfer identifiers in DEBUG.
   const sessionBindingVerified=await verifiedTransferSession(h);
   return {status:sessionBindingVerified?'verified-receipt-awaiting-carry':'verified-receipt-session-binding-lost',
    destinationConversation:destination,sourceConversation:h.conversation,
    deliveryVerifiedAt:h.deliveryVerifiedAt,
    sessionBindingVerified,carryFinalized:false,
    safeAction:sessionBindingVerified?'passive-carry-reconciliation':'manual-review-required',
    // A URL and persisted receipt alone can never authorize Send or Enable.
    automaticRestartRecoveryAuthorized:sessionBindingVerified};
  });
  const hTask=measured('handoffLookupMs',()=>lookupHandoff(id));
  const stateTask=measured('stateReadMs',()=>fastTabState(id));
  const defaultsTask=measured('settingsMs',()=>settings());
  const auditTask=measured('navigationAuditMs',()=>chrome.storage.session.get(NAVIGATION_AUDIT).catch(()=>({})));
  // The old conversation is no longer the URL after same-tab HANDOFF.
  // Preserve only phase timestamps for the latest transfer in this physical
  // tab. Never include its prompt or previous conversation text here.
  const previousSourceTask=measured('previousHandoffSourceMs',()=>cs3HandoffSourceDebugReport(id).catch(()=>null));
  const timingTask=measured('previousHandoffTimingMs',async()=>{
   const items=await read(HKEY,{});
   const rows=Object.entries(items).filter(([key,v])=>key===v?.conversation&&
    v?.sourceTabId===id&&Number.isFinite(v.openedAt));
   const previous=rows.sort((a,b)=>(b[1].openedAt||0)-(a[1].openedAt||0))[0]?.[1];
   if(!previous)return null;
   const {openedAt,draftReadyAt,sendingAt,sendAuthorizedAt,sentAt,phase}=previous;
   const span=(start,end)=>Number.isFinite(start)&&Number.isFinite(end)?Math.max(0,end-start):null;
   return {phase,sendOutcome:previous.sendOutcome||null,deliveryStatus:previous.deliveryStatus||null,
    destinationConversation:previous.destinationConversation||null,
    sendClickAcknowledgedAt:previous.sendClickAcknowledgedAt||null,
    deliveryVerifiedAt:previous.deliveryVerifiedAt||null,
    sendAttemptResult:previous.sendAttemptResult||null,
    openedAt:openedAt||null,draftReadyAt:draftReadyAt||null,
    sendingAt:sendingAt||null,sendAuthorizedAt:sendAuthorizedAt||null,sentAt:sentAt||null,
    navigationToDraftMs:span(openedAt,draftReadyAt),
    draftToSendClaimMs:span(draftReadyAt,sendingAt),
    sendClaimToAuthorizationMs:span(sendingAt,sendAuthorizedAt),
    sendAuthorizationToCommitMs:span(sendAuthorizedAt,sentAt)};
  });
  const [h,state,defaults,audit,previousHandoffTiming,previousHandoffSource,restartAudit,postRestartVerifiedReceipt]=await Promise.all([hTask,stateTask,defaultsTask,auditTask,timingTask,previousSourceTask,restartAuditTask,postRestartReceiptTask]);
  let badgeStatus=null;
  try{badgeStatus=await Promise.race([
   cs3SendBoundTabMessage(id,{type:'CS3_BADGE_PING'}),
   new Promise(resolve=>setTimeout(()=>resolve({ok:false,error:'badge-ping-timeout'}),1200))
  ])}catch(e){badgeStatus={ok:false,error:String(e).slice(0,100)}}
  const resumeAt=resumeAtPublic(await readResumeAt(id));
  const conv=state.conversation;
  const ledgerTask=measured('ledgerReadMs',async()=>(await read(CKEY,{}))[conv||'']);
  const blockerTask=measured('handoffBlockerMs',()=>handoffBlockerSummary(id,conv));
  const sourceTask=measured('sourceDecisionMs',()=>automaticHandoffSourceDecision(id,conv));
  const foregroundTask=measured('foregroundDecisionMs',()=>conv?foregroundHandoffSourceDecision(id,conv):null);
  const navigationSourceTask=measured('handoffNavigationSourceDecisionMs',()=>h?handoffNavigationSourceDecision(h):null);
  const targetTask=measured('targetProbeMs',async()=>{
   // This probe is read-only. Previously it ran only during drafting, so
   // the 15-second wait-send phase (where users report a missing countdown)
   // returned null and offered no evidence of the visibility blocker.
   if(!h||!Number.isInteger(h.targetTabId)||
      !(['drafting','wait-send','sending'].includes(h.phase)||
        (h.phase==='paused'&&h.resumePhase==='wait-send')))return null;
   try{const t=await chrome.tabs.get(h.targetTabId);
    const probe={targetTabId:t.id,urlKind:isTemporaryChatUrl(t.url)?'temporary-chat':t.url?.startsWith('https://chatgpt.com/c/')?'existing-conversation':t.url?.startsWith('https://chatgpt.com/')?'chatgpt-home':'other',tabStatus:t.status||'',windowId:t.windowId};
    try{probe.agent=await cs3SendBoundTabMessage(t.id,{type:'CS3_HANDOFF_AGENT_INSPECT'})}catch(e){probe.agentError=String(e)}
    return probe;
   }catch(e){return {error:'target-tab-unavailable: '+String(e)}}
  });
  const bindingTask=measured('handoffBindingMs',async()=>h?{
   currentTabId:id,sourceTabId:h.sourceTabId,targetTabId:h.targetTabId??null,
   sourceConversation:h.conversation,sourceTabMatches:h.sourceTabId===id,
   currentConversation:await currentConversation(id),sessionBindingVerified:await verifiedTransferSession(h)}:null);
  const [ledger,handoffBlocker,automaticSourceDecision,foreground,navigationDecisionResult,handoffTargetProbe,handoffBindingProbe]=await Promise.all([
   ledgerTask,blockerTask,sourceTask,foregroundTask,navigationSourceTask,targetTask,bindingTask
  ]);
  const diagnosticTab=await chrome.tabs.get(id).catch(()=>null);
  const temporaryChatProbe={isTemporaryChat:isTemporaryChatUrl(diagnosticTab?.url),
   currentTabHasBoundHandoff:!!h&&h.sourceTabId===id,
   currentConversationIdentified:!!conv,
   // Neither this URL nor an older, unrelated source record proves who navigated.
   navigationCause:'not-established-by-current-snapshot'};
  timings.totalWorkerDebugMs=Date.now()-started;
  // DEBUG MUST NOT clone the saved HANDOFF record: it may contain several
  // large base64-encoded attachment archives, original prompts and excerpts.
  // This is read-only diagnostic metadata, never a transfer or recovery record.
  const fileMeta=file=>file&&typeof file==='object'?{
   name:typeof file.name==='string'?file.name.slice(0,160):null,
   size:Number.isFinite(file.size)?file.size:null,
   version:file.version??null,
   encodedChars:typeof file.base64==='string'?file.base64.length:0,
   hasContent:typeof file.base64==='string'||typeof file.text==='string'
  }:null;
  const handoffSummary=h?{
   phase:h.phase||null,resumePhase:h.resumePhase||null,
   conversation:h.conversation||null,
   sourceTabId:h.sourceTabId??null,targetTabId:h.targetTabId??null,
   transferId:h.transferId?'present':null,
   preparedAt:h.preparedAt??null,openedAt:h.openedAt??null,
   draftReadyAt:h.draftReadyAt??null,sendingAt:h.sendingAt??null,
   sentAt:h.sentAt??null,sendAuthorizedAt:h.sendAuthorizedAt??null,
   sendClickAcknowledgedAt:h.sendClickAcknowledgedAt??null,
   deliveryVerifiedAt:h.deliveryVerifiedAt??null,
   dueAt:h.dueAt??null,sendOutcome:h.sendOutcome||null,
   // v2.4.71: why a transfer stopped / is waiting. Content-free codes only (a stop reason used to vanish on restart).
   source:typeof h.source==='string'?h.source.slice(0,60):null,
   stopReason:typeof h.stopReason==='string'?h.stopReason.slice(0,85):null,
   stoppedDuringPhase:typeof h.stoppedDuringPhase==='string'?h.stoppedDuringPhase.slice(0,40):null,
   stoppedAt:h.stoppedAt??null,
   foregroundWaitReason:typeof h.foregroundWaitReason==='string'?h.foregroundWaitReason.slice(0,85):null,
   autoRestartAttempts:Number.isFinite(h.autoRestartAttempts)?h.autoRestartAttempts:0,
   previousStopReason:typeof h.previousStopReason==='string'?h.previousStopReason.slice(0,85):null,
   lastPlatformLimitCheck:h.lastPlatformLimitCheck&&typeof h.lastPlatformLimitCheck==='object'?{
    at:Number.isFinite(h.lastPlatformLimitCheck.at)?h.lastPlatformLimitCheck.at:null,
    verified:h.lastPlatformLimitCheck.verified===true,
    reason:typeof h.lastPlatformLimitCheck.reason==='string'?h.lastPlatformLimitCheck.reason.slice(0,85):null,
    verificationKind:typeof h.lastPlatformLimitCheck.verificationKind==='string'?h.lastPlatformLimitCheck.verificationKind.slice(0,85):null
   }:null,
   deliveryStatus:h.deliveryStatus||null,
   sendAttemptResult:typeof h.sendAttemptResult==='string'?h.sendAttemptResult.slice(0,200):null,
   promptChars:typeof h.prompt==='string'?h.prompt.length:0,
   // Metadata only: counts/booleans describing the saved brief, never its text.
   briefShape:(()=>{try{return typeof h.prompt==='string'&&typeof globalThis.__CS3_BRIEF_SHAPE==='function'?globalThis.__CS3_BRIEF_SHAPE(h.prompt):null}catch(_e){return null}})(),
   editorBasePromptChars:typeof h.editorBasePrompt==='string'?h.editorBasePrompt.length:0,
   attachmentFiles:[h.handoffPromptFile,...(Array.isArray(h.handoffEvidenceFiles)&&h.handoffEvidenceFiles.length?h.handoffEvidenceFiles:[h.handoffEvidenceFile])]
    .filter(Boolean).slice(0,20).map(fileMeta),
   backupPresent:typeof h.previousPromptBackup==='string',
   sourceMode:h.sourceMode||null,
   // Safe diagnostic metadata only: no prompt, file contents, base64 or stale draft text.
   draftAttempts:Number.isFinite(h.draftAttempts)?h.draftAttempts:0,
   draftLastError:typeof h.draftLastError==='string'?h.draftLastError.slice(0,180):null,
   failure:typeof h.error==='string'?h.error.slice(0,240):null,
   draftLastAttemptAt:Number.isFinite(h.draftLastAttemptAt)?h.draftLastAttemptAt:null,
   draftConflictBlocked:h.draftConflictBlocked===true,
   draftCollisionProbe:h.draftCollisionProbe&&typeof h.draftCollisionProbe==='object'?{
    phase:typeof h.draftCollisionProbe.phase==='string'?h.draftCollisionProbe.phase.slice(0,70):null,
    length:Number.isFinite(h.draftCollisionProbe.length)?h.draftCollisionProbe.length:null,
    actualLength:Number.isFinite(h.draftCollisionProbe.actualLength)?h.draftCollisionProbe.actualLength:null,
    expectedLength:Number.isFinite(h.draftCollisionProbe.expectedLength)?h.draftCollisionProbe.expectedLength:null,
    expectedCanonLength:Number.isFinite(h.draftCollisionProbe.expectedCanonLength)?h.draftCollisionProbe.expectedCanonLength:null,
    actualCanonLength:Number.isFinite(h.draftCollisionProbe.actualCanonLength)?h.draftCollisionProbe.actualCanonLength:null,
    firstDiffAt:Number.isFinite(h.draftCollisionProbe.firstDiffAt)?h.draftCollisionProbe.firstDiffAt:null,
    rawDiff:Array.isArray(h.draftCollisionProbe.rawDiff)?h.draftCollisionProbe.rawDiff.slice(0,8).map(x=>String(x).slice(0,24)):null,
    canonExact:h.draftCollisionProbe.canonExact===true,
    hasHandoffHeader:h.draftCollisionProbe.hasHandoffHeader===true,
    hasSourceUrl:h.draftCollisionProbe.hasSourceUrl===true,
    textPresent:h.draftCollisionProbe.textPresent===true,
    lengthMatch:h.draftCollisionProbe.lengthMatch===true,
    validLength:h.draftCollisionProbe.validLength===true,
    canonicalHashMatches:typeof h.draftCollisionProbe.canonicalHashMatches==='boolean'?h.draftCollisionProbe.canonicalHashMatches:null,
    recognizedHeader:h.draftCollisionProbe.recognizedHeader===true,
    headerUrlCount:Number.isFinite(h.draftCollisionProbe.headerUrlCount)?h.draftCollisionProbe.headerUrlCount:null,
    headerSourceMatches:h.draftCollisionProbe.headerSourceMatches===true,
    manualSource:h.draftCollisionProbe.manualSource===true,
    manualConsent:h.draftCollisionProbe.manualConsent===true,
    previousSourceMatches:h.draftCollisionProbe.previousSourceMatches===true,
    previousTransferRecorded:h.draftCollisionProbe.previousTransferRecorded===true,
    previousBackupRecorded:h.draftCollisionProbe.previousBackupRecorded===true,
    reviewTimestampValid:h.draftCollisionProbe.reviewTimestampValid===true,
    sendWitness:h.draftCollisionProbe.sendWitness===true,
    archivedRows:Number.isFinite(h.draftCollisionProbe.archivedRows)?h.draftCollisionProbe.archivedRows:null,
    matchingPreviousRows:Number.isFinite(h.draftCollisionProbe.matchingPreviousRows)?h.draftCollisionProbe.matchingPreviousRows:null,
    strictProvenanceRows:Number.isFinite(h.draftCollisionProbe.strictProvenanceRows)?h.draftCollisionProbe.strictProvenanceRows:null,
    ownClaimPresent:h.draftCollisionProbe.ownClaimPresent===true,
    fileCount:Number.isFinite(h.draftCollisionProbe.fileCount)?h.draftCollisionProbe.fileCount:null,
    regionPresent:h.draftCollisionProbe.regionPresent===true,
    regionChildCount:Number.isFinite(h.draftCollisionProbe.regionChildCount)?h.draftCollisionProbe.regionChildCount:null,
    filenameTileCounts:Array.isArray(h.draftCollisionProbe.filenameTileCounts)?h.draftCollisionProbe.filenameTileCounts.slice(0,9).map(n=>Number.isFinite(n)?n:null):null,
    sharedTile:h.draftCollisionProbe.sharedTile===true,
    busy:h.draftCollisionProbe.busy===true,
    allReady:h.draftCollisionProbe.allReady===true,
    ownedNativeProof:h.draftCollisionProbe.ownedNativeProof===true,
    verificationBasis:['filename-tiles','owned-native-remove-controls'].includes(h.draftCollisionProbe.verificationBasis)?h.draftCollisionProbe.verificationBasis:null,
    // Export already-collected numeric/native metadata; previous versions
    // silently dropped it, masking whether a dispatch had been attempted.
    dispatchCount:Number.isFinite(h.draftCollisionProbe.dispatchCount)?h.draftCollisionProbe.dispatchCount:null,
    // Keep bounded timing/evidence fields collected by the native uploader.
    // These are metadata only; no prompt, file data, or filenames are exported.
    observedNativeUpload:typeof h.draftCollisionProbe.observedNativeUpload==='boolean'?h.draftCollisionProbe.observedNativeUpload:null,
    observedFilenameTile:typeof h.draftCollisionProbe.observedFilenameTile==='boolean'?h.draftCollisionProbe.observedFilenameTile:null,
    initialWaitMs:Number.isFinite(h.draftCollisionProbe.initialWaitMs)?h.draftCollisionProbe.initialWaitMs:null,
    waitedMs:Number.isFinite(h.draftCollisionProbe.waitedMs)?h.draftCollisionProbe.waitedMs:null,
    previousDispatchAgeMs:Number.isFinite(h.draftCollisionProbe.previousDispatchAgeMs)?h.draftCollisionProbe.previousDispatchAgeMs:null,
    uploadWaitExceeded:typeof h.draftCollisionProbe.uploadWaitExceeded==='boolean'?h.draftCollisionProbe.uploadWaitExceeded:null,
    nativeEvidence:h.draftCollisionProbe.nativeEvidence&&typeof h.draftCollisionProbe.nativeEvidence==='object'?{
     root:h.draftCollisionProbe.nativeEvidence.root===true,
     uploading:h.draftCollisionProbe.nativeEvidence.uploading===true,
     files:h.draftCollisionProbe.nativeEvidence.files===true,
     tiles:Number.isFinite(h.draftCollisionProbe.nativeEvidence.tiles)?h.draftCollisionProbe.nativeEvidence.tiles:null,
     removeControls:Number.isFinite(h.draftCollisionProbe.nativeEvidence.removeControls)?h.draftCollisionProbe.nativeEvidence.removeControls:null,
     extensionText:h.draftCollisionProbe.nativeEvidence.extensionText===true,
     uploadMarkers:Number.isFinite(h.draftCollisionProbe.nativeEvidence.uploadMarkers)?h.draftCollisionProbe.nativeEvidence.uploadMarkers:null,
     ignoredEmptyTiles:Number.isFinite(h.draftCollisionProbe.nativeEvidence.ignoredEmptyTiles)?h.draftCollisionProbe.nativeEvidence.ignoredEmptyTiles:null,
     outsideRegionTiles:Number.isFinite(h.draftCollisionProbe.nativeEvidence.outsideRegionTiles)?h.draftCollisionProbe.nativeEvidence.outsideRegionTiles:null,
     outsideRegionRemoveControls:Number.isFinite(h.draftCollisionProbe.nativeEvidence.outsideRegionRemoveControls)?h.draftCollisionProbe.nativeEvidence.outsideRegionRemoveControls:null
    }:null,
    adjacentComposerScope:h.draftCollisionProbe.adjacentComposerScope===true,
    adjacentNativeTileCount:Number.isFinite(h.draftCollisionProbe.adjacentNativeTileCount)?h.draftCollisionProbe.adjacentNativeTileCount:null
   }:null
  }:null;
  return {ok:true,temporaryChatProbe,state,resumeAt,handoffWorkflow:handoffSummary,handoffTargetProbe,defaults,
   handoffBlocker,automaticSourceDecision,
   navigationSafety:{foreground,handoffNavigationSourceDecision:navigationDecisionResult,maximumAutomaticWaitMs:null,waitingForForegroundWithoutExpiry:true,
    policy:'single-conversation-background-with-valid-consent-and-live-dom-no-focus-steal'},
   badgeStatus:{expectedVersion:CONTENT_VERSION,observedVersion:badgeStatus?.version||null,controlsReady:badgeStatus?.noticeControlsReady===true,ok:!!badgeStatus?.ok,error:badgeStatus?.error||null},
   extensionNavigationAudit:(audit?.[NAVIGATION_AUDIT]||[]).slice(-30),handoffBindingProbe,
   activationProbe:{tabId:id,conversation:conv,enabled:state.enabled,
    reason:state.activationReason||'legacy-unspecified',at:state.activationAt||null,
    conversationPreference:ledger?.desiredEnabled??null,
    conversationPreferenceReason:ledger?.desiredReason||'unknown',ownerTabId:state.ownerTabId??null},
   diagnosticTimingsMs:timings,previousHandoffTiming,previousHandoffSource,restartAudit,postRestartVerifiedReceipt,
   storageQueueProbe:storageQueueProbe(),storageHealth:await cs3StorageHealthProbe(),storageBreakdown:await cs3StorageBreakdown().catch(e=>({ok:false,error:String(e).slice(0,100)})),nightTrace:await cs3NightReport(id)};
 }
}
