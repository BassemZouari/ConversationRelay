'use strict';
async function handoffBlockerSummary(id,conv){
 if(!conv)return null;
 const h=(await read(HKEY,{}))[conv];
 if(!h||boundSource(h,id,conv))return null;
 let oldTab=null;
 try{oldTab=await chrome.tabs.get(h.sourceTabId)}catch(_e){}
 const sourceStatus=!oldTab?'closed':conversationFromUrl(oldTab.url)===conv?'still-on-source':
  isFreshChatUrl(oldTab.url)?'fresh-chat-target':'different-page';
 // The prior tab can be inspected, but an attempted Send is NOT evidence that
 // ChatGPT accepted the message. Never allow this to become an auto-retry.
 const priorUrlIsChatGPT=(()=>{try{return new URL(oldTab?.url).origin==='https://chatgpt.com'}catch(_e){return false}})();
 const canOpenPreviousTab=h.phase==='submitted'&&h.sourceTabId===h.targetTabId&&
  priorUrlIsChatGPT&&sourceStatus!=='still-on-source';
 return {reason:'handoff-owned-by-another-tab',phase:h.phase||'unknown',
  canOpenPreviousTab,
  sourceTabId:h.sourceTabId,sourceStatus,originalPreparedAt:h.preparedAt||null,
  navigationStarted:!!(h.openingAt||h.openedAt||h.targetTabId),
  sendMayHaveStarted:!!(h.sendingAt||h.sentAt||h.draftReadyAt),
  stoppedExplicitly:h.stopReason==='explicit-user-stop',
  manualSelectablePreNavigation:safeManualPreNavigationTakeover(h,id,conv),
  closedStoppedReviewable:sourceStatus==='closed'&&cs3ClosedStoppedBeforeSendReview(h,id,conv),
  stopReason:h.stopReason||null,stoppedDuringPhase:h.stoppedDuringPhase||null,
  automaticallyRecoverable:sourceStatus==='closed'&&(orphanBeforeNavigation(h,id,conv)||stoppedUnsentOrphan(h,id,conv,{automatic:true})),
  manualRestartMayBeAvailable:(sourceStatus==='closed'&&cs3ReviewableClosedDraftFailure(h,id,conv))||
   (sourceStatus==='closed'&&stoppedUnsentOrphan(h,id,conv))||canManuallyReviewSubmitted(h,sourceStatus),
  // Read-only reason helps diagnose a hidden Restart button without guessing.
  failedDraftRestartEligibility:h.phase==='failed'?{
   eligible:sourceStatus==='closed'&&cs3ReviewableClosedDraftFailure(h,id,conv),
   reason:sourceStatus!=='closed'?'prior-tab-not-closed':
    (cs3ClosedDraftFailureReason(h,id,conv)||'eligible'),
   draftConflictBlocked:h.draftConflictBlocked===true,
   source:String(h.source||''),
   zeroAttemptAttachmentCandidate:cs3ZeroPreDraftAttachmentAttempts(h)&&
    h.draftLastError==='target-has-different-or-partial-attachments'&&
    h.error==='Draft could not be placed: target-has-different-or-partial-attachments',
   // Read-only gate evidence. Never copy prompt, attached-file contents, or
   // override the original eligibility/Send decision based on this report.
   recoveryGateEvidence:{
    sourceSupported:h.source==='manual-user-request'||cs3IsAutomaticHandoffSource(h.source),
    sourceTabClosed:sourceStatus==='closed',
    currentTabDiffersFromSource:h.sourceTabId!==id,
    targetMatchesSource:h.targetTabId===h.sourceTabId,
    sourceTabIdPresent:Number.isInteger(h.sourceTabId),
    targetTabIdPresent:Number.isInteger(h.targetTabId),
    openedAtPresent:Number.isFinite(h.openedAt),
    preparedAtPresent:Number.isFinite(h.preparedAt),
    attemptAtPresent:Number.isFinite(h.draftLastAttemptAt),
    timestampOrderValid:Number.isFinite(h.preparedAt)&&Number.isFinite(h.openedAt)&&
     Number.isFinite(h.draftLastAttemptAt)&&h.openedAt>=h.preparedAt&&
     h.draftLastAttemptAt>=h.openedAt&&h.draftLastAttemptAt<=Date.now(),
    within48Hours:Number.isFinite(h.preparedAt)&&Date.now()>=h.preparedAt&&
     Date.now()-h.preparedAt<=48*60*60*1000,
    promptBound:cs3BoundHandoffPrompt(h,conv),
    sendOrStopWitness:cs3UnsafeHandoffDeliveryWitness(h),
    countIsPreDraftZeroOrAbsent:cs3ZeroPreDraftAttachmentAttempts(h),
    exactLastErrorMatch:h.draftLastError==='target-has-different-or-partial-attachments',
    exactFailureMatch:h.error==='Draft could not be placed: target-has-different-or-partial-attachments',
    exactZeroAttemptError:cs3ZeroPreDraftAttachmentAttempts(h)&&h.draftConflictBlocked!==true&&
     h.draftLastError==='target-has-different-or-partial-attachments'&&
     h.error==='Draft could not be placed: target-has-different-or-partial-attachments'
   },
   draftAttempts:Number(h.draftAttempts)||0,
   draftAttemptsFieldPresent:Object.prototype.hasOwnProperty.call(h,'draftAttempts'),
   lastDraftAttemptAt:Number.isFinite(h.draftLastAttemptAt)?h.draftLastAttemptAt:null,
   lastDraftError:String(h.draftLastError||'').slice(0,120),
   failure:String(h.error||'').slice(0,200),
   sendAuthorizationSeen:!!(h.sendAuthorizedAt||h.sendingAt||h.sendClickAcknowledgedAt||h.sentAt)
  }:null,
  manualReviewRequired:canManuallyReviewSubmitted(h,sourceStatus)};
}
// Submitted means a Send was attempted, NOT proof that ChatGPT accepted it.
// NEVER recover this state automatically. A user must inspect the previous
// conversation and explicitly attest that no HANDOFF message was sent.
// Legacy submitted records may predate transferId. The review identity is
// bound to immutable source, preparation and submission fields instead.
function handoffReviewToken(h){
 return typeof h?.transferId==='string'&&h.transferId?h.transferId:
  'legacy:'+String(h?.preparedAt??'')+':'+String(h?.sourceTabId??'')+':'+String(h?.sentAt??'');
}
// Read-only eligibility is exposed in DEBUG and in the popup. It does not
// bind a session, replace the old record or authorize any navigation.

async function cs3RestartClosedDraftFailure(id,msg){
 // A single explicit action from the extension popup is required. Both the
 // saved transfer and current conversation are re-verified before mutation.
 const conv=await currentConversation(id);
 if(!conv)return {ok:false,error:'open-original-conversation'};
 const candidate=(await read(HKEY,{}))[conv];
 if(!cs3ReviewableClosedDraftFailure(candidate,id,conv)||
    handoffReviewToken(candidate)!==msg.reviewToken)
  return {ok:false,error:'failed-draft-transfer-ineligible-or-changed'};
 try{await chrome.tabs.get(candidate.sourceTabId);return {ok:false,error:'old-source-tab-still-open'}}catch(_e){}
 const foreground=await foregroundHandoffSourceDecision(id,conv);
 const selected=await automaticHandoffSourceDecision(id,conv);
 if(!foreground?.ok||!selected?.ok)return {ok:false,error:'current-source-not-unique-and-foreground'};
 let snapshot,composer,sourceCapture;
 try{
  sourceCapture=await cs3CaptureSourceSnapshot(id,conv,manualHandoffSnapshot);
  if(!sourceCapture.ok)return {ok:false,error:sourceCapture.error};
  snapshot=sourceCapture.snapshot;
  composer=(await cs3ExecuteBoundPageScript({target:{tabId:id},func:handoffRestartComposerProbe}))?.[0]?.result;
 }catch(e){return {ok:false,error:'current-source-verification-unavailable: '+String(e)}}
 if(!snapshot?.ok||snapshot.conversation!==conv||(await currentConversation(id))!==conv||
    !Array.isArray(snapshot.turns)||!snapshot.turns.some(t=>t?.role==='Assistant'&&String(t.text||'').trim().length>=30))
  return {ok:false,error:'fresh-assistant-context-required'};
 if(!composer?.ok)return {ok:false,error:composer?.reason||'source-composer-not-safe'};
 const result=await serialized(async()=>{
  const records=await read(HKEY,{}),tabs=await read(SKEY,{}),ledgers=await read(CKEY,{});
  const old=records[conv],local=tabs[String(id)];
  if(!cs3ReviewableClosedDraftFailure(old,id,conv)||
     handoffReviewToken(old)!==msg.reviewToken||old.transferId!==candidate.transferId||
     old.preparedAt!==candidate.preparedAt||old.error!==candidate.error||
     old.sourceTabId!==candidate.sourceTabId||old.targetTabId!==candidate.targetTabId||
     old.openedAt!==candidate.openedAt||old.prompt!==candidate.prompt)
   return {ok:false,error:'prior-failed-transfer-changed'};
  try{await chrome.tabs.get(old.sourceTabId);return {ok:false,error:'old-source-tab-reappeared'}}catch(_e){}
  if(await currentConversation(id)!==conv||!(await foregroundHandoffSourceDecision(id,conv)).ok||
     !(await automaticHandoffSourceDecision(id,conv)).ok)
   return {ok:false,error:'source-conversation-or-focus-changed'};
  // Explicit popup Restart is independent of the Auto Continue ON/OFF setting.
  // Keep the emergency STOP fence and all existing source/Send validations.
  if(await emergencyStopped(id))return {ok:false,error:'source-tab-safety-stop-active'};
  // The user may type while the storage queue is busy. Never navigate away
  // after an unsent source draft appears between preflight and commit.
  const liveComposer=(await cs3ExecuteBoundPageScript({target:{tabId:id},func:handoffRestartComposerProbe}))?.[0]?.result;
  if(!liveComposer?.ok)return {ok:false,error:liveComposer?.reason||'source-composer-changed-during-review'};
  const open=await chrome.tabs.query({url:'https://chatgpt.com/c/*'});
  if(open.some(t=>t.id!==id&&conversationFromUrl(t.url)===conv))
   return {ok:false,error:'duplicate-source-conversation'};
  const other=records[String(id)];
  if(other&&other.conversation!==conv&&!['failed','stopped','submitted'].includes(other.phase))
   return {ok:false,error:'different-transfer-active-in-current-tab'};
  initializeLedger(ledgers,tabs,conv);
  const ledger=ledgers[conv];
  // A new manual Restart is permitted regardless of the OLD count setting.
  const previousReply=typeof ledger?.lastDone==='string'?ledger.lastDone.split('|').slice(3).join('|'):'';
  const generated=await cs3V2HandoffBriefWithBase({title:snapshot.title,conversation:conv,turns:snapshot.turns,fullTurns:snapshot.archiveTurns,
   previousReply,trigger:'User explicitly restarted a failed, unsent HANDOFF after the prior Chrome tab closed'});
  const prompt=generated.prompt;
  if(prompt.length<100||prompt.length>18000)return {ok:false,error:'fresh-context-invalid'};
  const capacity=await handoffCapacityForNewText(prompt);
  if(!capacity.ok)return capacity;
  const now=Date.now();
  const newId=newTransferId();
  const h={conversation:conv,prompt,transferId:newId,source:'manual-user-request',
   sourceTitle:String(snapshot?.title||old?.sourceTitle||'').slice(0,220),
   editorBasePrompt:generated.base,handoffPromptFile:generated.handoffPromptFile,
    handoffEvidenceFile:generated.handoffEvidenceFile,handoffEvidenceFiles:generated.handoffEvidenceFiles,integrity:generated.integrity,
   sourceSnapshotBinding:cs3SnapshotBinding(sourceCapture,newId),
   manualConsentVersion:1,manualConfirmedAt:now,sourceTabId:id,
   preparedAt:now,...cs3NewHandoffOpenCountdown(now),
   resumeAutoContinue:local?.enabled===true&&local.paused!==true,
   explicitRestart:true,closedFailedSourceRecoveredAt:now,
   previousSourceTabId:old.sourceTabId,previousPhase:old.phase,
   previousPromptBackup:old.prompt,contextMethod:snapshot.contextMethod,
   visibleTurnCount:snapshot.extractedCount,mayBeIncomplete:true};
  if(!await bindTransferSession(h))return {ok:false,error:'new-transfer-binding-failed'};
  if(!(await cs3RevalidateSnapshot(id,sourceCapture)).ok)
   return {ok:false,error:'source-snapshot-stale-before-save'};
  const archive=boundedReviewedArchive(await read(HREVIEW_ARCHIVE,{}),conv,
   {record:{...old},reviewedAt:now,reviewedFromTabId:id,decision:'explicit-closed-draft-failure-restart'});
  for(const [key,row] of Object.entries(records))if(row?.conversation===conv)delete records[key];
  records[conv]=h;records[String(id)]=h;
  ledger.handoff={conversation:conv,preparedAt:now,source:h.source};
  tabs[String(id)]={...local,pending:null};
  await chrome.storage.local.set({[HREVIEW_ARCHIVE]:archive,[HKEY]:records,[CKEY]:ledgers,[SKEY]:tabs});
  return {ok:true,prepared:true,handoff:h};
 });
 if(result?.prepared){scheduleHandoff(result.handoff);await installHandoffAgent(id)}
 return result;
}
async function blockedHandoffReview(id){
 const conv=await currentConversation(id);
 if(!conv)return {ok:false,error:'open-original-conversation'};
 const h=(await read(HKEY,{}))[conv];
 const blocker=await handoffBlockerSummary(id,conv);
 return {ok:true,blocker,reviewable:!!blocker&&canManuallyReviewSubmitted(h,blocker.sourceStatus),
  // The backup belongs to the blocked workflow even when it never reached Send.
  reviewToken:blocker&&typeof h?.prompt==='string'?handoffReviewToken(h):null,
  closedStoppedReviewable:!!blocker&&blocker.sourceStatus==='closed'&&cs3ClosedStoppedBeforeSendReview(h,id,conv),
  restartableStopped:!!blocker&&blocker.sourceStatus==='closed'&&stoppedUnsentOrphan(h,id,conv),
  restartableFailed:!!blocker&&blocker.sourceStatus==='closed'&&cs3ReviewableClosedDraftFailure(h,id,conv),
  staleFailedArchivable:!!blocker&&blocker.sourceStatus==='closed'&&cs3StaleFailedPreSendArchivable(h,id,conv),
  backupAvailable:!!blocker&&typeof h?.prompt==='string'&&h.prompt.length>0};
}
// Explicit, popup-only archive of a stale FAILED pre-Send transfer from a closed tab.
// It never sends, navigates or restarts; afterwards HANDOFF NOW works normally.
async function archiveStaleFailedHandoff(id,msg){
 if(!isPrivacyPopup(msg.sender))return {ok:false,error:'popup-required'};
 if(msg.acknowledgement!=='Archive old failed HANDOFF; no HANDOFF was sent')
  return {ok:false,error:'explicit-archive-acknowledgement-required'};
 const conv=await currentConversation(id);
 if(!conv)return {ok:false,error:'open-original-conversation'};
 const before=(await read(HKEY,{}))[conv];
 if(!before||handoffReviewToken(before)!==msg.reviewToken||!cs3StaleFailedPreSendArchivable(before,id,conv))
  return {ok:false,error:'stale-failed-handoff-not-eligible-or-changed'};
 if(await chrome.tabs.get(before.sourceTabId).catch(()=>null))return {ok:false,error:'old-source-tab-still-open'};
 return serialized(async()=>{
  const records=await read(HKEY,{}),ledgers=await read(CKEY,{});
  const old=records[conv];
  if(!old||handoffReviewToken(old)!==msg.reviewToken||old.preparedAt!==before.preparedAt||
     old.sourceTabId!==before.sourceTabId||!cs3StaleFailedPreSendArchivable(old,id,conv))
   return {ok:false,error:'stale-failed-handoff-changed'};
  if((await currentConversation(id))!==conv)return {ok:false,error:'source-conversation-changed'};
  const archive=boundedReviewedArchive(await read(HREVIEW_ARCHIVE,{}),conv,
   {record:{...old},reviewedAt:Date.now(),reviewedFromTabId:id,decision:'explicit-stale-failed-presend-archive'});
  for(const [key,row] of Object.entries(records))if(row?.conversation===conv)delete records[key];
  if(ledgers[conv]&&ledgers[conv].handoff)ledgers[conv].handoff=null;
  await chrome.storage.local.set({[HREVIEW_ARCHIVE]:archive,[HKEY]:records,[CKEY]:ledgers});
  return {ok:true,archived:true};
 });
}
// Explicitly return to the ORIGINAL conversation after an earlier transfer
// reached Send without delivery proof. This does not retry, navigate, or Send.
// The old transfer is archived with its immutable Send evidence; large file
// payloads remain in the existing saved HANDOFF backup rather than duplicated.
async function resumeOriginalAfterUnverifiedHandoff(id,msg){
 const conv=await currentConversation(id);
 if(!conv||!isPrivacyPopup(msg.sender))return {ok:false,error:'original-conversation-and-popup-required'};
 if(msg.acknowledgement!=='Resume original conversation; do not repeat previous HANDOFF')
  return {ok:false,error:'explicit-original-chat-review-required'};
 const prior=(await read(HKEY,{}))[conv];
 if(!prior||!boundSource(prior,id,conv)||![CS3_TERMINAL_ERROR_HANDOFF_SOURCE,'manual-user-request'].includes(prior.source)||
    prior.phase!=='sending'||!cs3HandoffHasSendAttemptWitness(prior)||
    !(prior.sendAuthorizedAt||prior.sendClickAcknowledgedAt)||
    prior.deliveryVerifiedAt||prior.sentAt||prior.sendOutcome==='verified-ui'||
    handoffReviewToken(prior)!==msg.reviewToken)
  return {ok:false,error:'unverified-old-handoff-not-eligible'};
 // Applies to both automatic error recovery and explicitly started manual transfers.
 // The browser must visibly be back at the SAME original conversation, with
 // an idle and empty composer. Reuse the existing composer inspection.
 let composer;
 try{composer=(await cs3ExecuteBoundPageScript({target:{tabId:id},func:handoffRestartComposerProbe}))?.[0]?.result}
 catch(_e){return {ok:false,error:'original-composer-verification-unavailable'}}
 if(!composer?.ok)return {ok:false,error:composer?.reason||'original-composer-not-safe'};
 return serialized(async()=>{
  const records=await read(HKEY,{}),tabs=await read(SKEY,{}),ledgers=await read(CKEY,{});
  const old=records[conv];
  if(!old||!boundSource(old,id,conv)||old.transferId!==prior.transferId||
     old.phase!=='sending'||![CS3_TERMINAL_ERROR_HANDOFF_SOURCE,'manual-user-request'].includes(old.source)||
     old.sendClickAcknowledgedAt!==prior.sendClickAcknowledgedAt||
     old.sendAuthorizedAt!==prior.sendAuthorizedAt||
     old.deliveryVerifiedAt||old.sentAt||old.sendOutcome==='verified-ui'||
     handoffReviewToken(old)!==msg.reviewToken||
     (await currentConversation(id))!==conv||!tabs[String(id)]?.enabled||
     tabs[String(id)]?.pending)
   return {ok:false,error:'source-or-old-transfer-changed'};
  const live=(await cs3ExecuteBoundPageScript({target:{tabId:id},func:handoffRestartComposerProbe}))?.[0]?.result;
  if(!live?.ok)return {ok:false,error:live?.reason||'original-composer-changed'};
  initializeLedger(ledgers,tabs,conv);
  const ledger=ledgers[conv];
  if(ledger.handoff?.conversation!==conv||ledger.handoff.preparedAt!==old.preparedAt)
   return {ok:false,error:'conversation-handoff-fence-changed'};
  // Preserve the old Send witness and source prompt, but avoid duplicating
  // hundreds of KB of attachment base64 in the already bounded review archive.
  const evidence=(old.attachmentFiles||[]).map(file=>({name:file.name,size:file.size,version:file.version,
   sha256:file.sha256||null,hasContent:!!file.hasContent}));
  const {attachmentFiles,handoffEvidenceFiles,handoffEvidenceFile,handoffPromptFile,...metadata}=old;
  const archived=boundedReviewedArchive(await read(HREVIEW_ARCHIVE,{}),conv,{
   reviewedAt:Date.now(),decision:'resume-original-chat-no-handoff-retry',
   record:{...metadata,attachmentFiles:evidence,attachmentPayloadExcluded:true}});
  if(!archived[conv]?.some(row=>row.record?.transferId===old.transferId&&
      row.decision==='resume-original-chat-no-handoff-retry'))
   return {ok:false,error:'cannot-preserve-old-send-witness'};
  for(const key of Object.keys(records))if(records[key]?.conversation===conv&&
    records[key].transferId===old.transferId)delete records[key];
  // No new Send permission is created. Existing lastDone/count/retry fences
  // remain intact, so the normal continuation engine decides what is safe.
  ledger.handoff=null;
  // Do not set terminalHandoffDismissedAt: a later, genuinely verified
  // conversation-length limit must still be eligible for normal HANDOFF.
  await chrome.storage.local.set({[HREVIEW_ARCHIVE]:archived,[HKEY]:records,[CKEY]:ledgers});
  scheduleHandoff({...old,phase:'reviewed-original',dueAt:null});
  return {ok:true,resumedOriginal:true,sendRetried:false,count:ledger.count??null};
 });
}
async function resolveReviewedSubmittedHandoff(id,msg){
 const conv=await currentConversation(id);
 if(!conv)return {ok:false,error:'open-original-conversation'};
 // The pop-up asks the user to explicitly verify the old destination did NOT
 // receive a HANDOFF. There is no reliable technical proof of non-delivery.
 if(msg.acknowledgement!=='I checked the previous chat and confirmed no HANDOFF was sent')
  return {ok:false,error:'explicit-no-send-attestation-required'};
 const before=(await read(HKEY,{}))[conv];
 const blocker=await handoffBlockerSummary(id,conv);
 if(!blocker||!canManuallyReviewSubmitted(before,blocker.sourceStatus)||
    handoffReviewToken(before)!==msg.reviewToken)return {ok:false,error:'reviewed-handoff-not-eligible-or-changed'};
 // Read-only verification occurs outside the storage transaction. Re-check
 // identity and liveness again atomically before any state modification.
 let snapshot,composer;
 try{
  snapshot=(await cs3ExecuteBoundPageScript({target:{tabId:id},func:platformLimitSnapshot}))?.[0]?.result;
  if(!snapshot?.verified||snapshot.conversation!==conv||(await currentConversation(id))!==conv)
   return {ok:false,error:'verified-source-conversation-required'};
  composer=(await cs3ExecuteBoundPageScript({target:{tabId:id},func:handoffRestartComposerProbe}))?.[0]?.result;
 }catch(e){return {ok:false,error:'source-dom-verification-unavailable: '+String(e)}}
 if(!composer?.ok)return {ok:false,error:composer?.reason||'source-composer-unavailable'};
 const result=await serialized(async()=>{
  const entries=await read(HKEY,{}),tabs=await read(SKEY,{}),ledgers=await read(CKEY,{});
  const old=entries[conv],local=tabs[String(id)];
  if(!old||handoffReviewToken(old)!==msg.reviewToken||old.phase!=='submitted'||
     old.preparedAt!==before.preparedAt||old.sourceTabId!==before.sourceTabId||
     old.sentAt!==before.sentAt||old.source!=='verified-platform-limit-alert')
   return {ok:false,error:'reviewed-handoff-changed'};
  if((await currentConversation(id))!==conv)return {ok:false,error:'source-conversation-changed'};
  if(!local?.enabled||local.paused)return {ok:false,error:'enable-source-tab-first'};
  // A stale tab ID is not enough: the original tab must truly be gone.
  try{await chrome.tabs.get(old.sourceTabId);return {ok:false,error:'old-source-tab-still-open'}}catch(_e){}
  // Another active view of the ORIGINAL chat could be operating concurrently.
  const open=await chrome.tabs.query({url:'https://chatgpt.com/c/*'});
  if(open.some(t=>t.id!==id&&conversationFromUrl(t.url)===conv))
   return {ok:false,error:'another-source-conversation-tab-open'};
  if(entries[String(id)]&&entries[String(id)].conversation!==conv&&
     !['failed','submitted','stopped'].includes(entries[String(id)].phase))
   return {ok:false,error:'another-transfer-active-in-this-tab'};
  initializeLedger(ledgers,tabs,conv);
  const ledger=ledgers[conv];
  // Preserve the complete old record (including its prompt) before replacing
  // ANY alias. A separate Download backup action is available beforehand.
  const generated=await recoveredContextPayload(conv,snapshot,ledger);
  const capacity=await handoffCapacityForNewText(generated.prompt);
  if(!capacity.ok)return capacity;
  const archived=boundedReviewedArchive(await read(HREVIEW_ARCHIVE,{}),conv,
   {record:{...old},reviewedAt:Date.now(),
    reviewedFromTabId:id,decision:'user-confirmed-not-sent'});
  const now=Date.now();
  const fresh={conversation:conv,prompt:generated.prompt,
   editorBasePrompt:generated.base,handoffPromptFile:generated.handoffPromptFile,
    handoffEvidenceFile:generated.handoffEvidenceFile,handoffEvidenceFiles:generated.handoffEvidenceFiles,integrity:generated.integrity,
   transferId:newTransferId(),source:'verified-platform-limit-alert',sourceTabId:id,
   sourceTitle:String(snapshot?.title||old?.sourceTitle||'').slice(0,220),
   preparedAt:now,...cs3NewHandoffOpenCountdown(now),
   reviewRestartedAt:now,reviewedPriorTransferId:old.transferId,
   reviewedPriorPhase:old.phase,reviewedPriorSentAt:old.sentAt||null,
   previousPromptBackup:old.prompt};
  if(!await bindTransferSession(fresh))return {ok:false,error:'handoff-session-binding-unavailable'};
  for(const [key,row] of Object.entries(entries))if(row?.conversation===conv)delete entries[key];
  entries[conv]=fresh;entries[String(id)]=fresh;
  ledger.handoff={conversation:conv,preparedAt:now,source:fresh.source};
  delete ledger.terminalHandoffDismissedAt;
  tabs[String(id)]={...local,pending:null};
  await chrome.storage.local.set({[HREVIEW_ARCHIVE]:archived,[HKEY]:entries,[CKEY]:ledgers,[SKEY]:tabs});
  return {ok:true,prepared:true,handoff:fresh};
 });
 if(result?.ok){scheduleHandoff(result.handoff);await installHandoffAgent(id)}
 return result;
}
