'use strict';
async function reclaimClosedTabBeforeNavigation(id,conv,{manual=false,reviewToken=null}={}){
 const candidate=(await read(HKEY,{}))[conv];
 const oldBeforeNavigation=orphanBeforeNavigation(candidate,id,conv);
 const stoppedPreSend=stoppedUnsentOrphan(candidate,id,conv,{automatic:!manual});
 if(!oldBeforeNavigation&&!stoppedPreSend)return {ok:false,error:'not-a-safe-unsent-orphan'};
 if(manual&&(!stoppedPreSend||handoffReviewToken(candidate)!==reviewToken))
  return {ok:false,error:'reviewed-unsent-handoff-changed'};
 // A stopped transfer never authorizes unattended navigation. A NEW popup
 // Restart click is sufficient consent for one manual HANDOFF, even when the
 // platform-length banner disappeared and Auto Continue is OFF.
 if(manual){
  const focus=await foregroundHandoffSourceDecision(id,conv);
  const choice=await automaticHandoffSourceDecision(id,conv);
  if(!focus?.ok||!choice?.ok)return {ok:false,error:'manual-source-not-unique-and-foreground'};
 }
 // The old physical tab must really be gone, not just have changed its URL.
 const oldTabProof=await cs3OldSourceTabProof(candidate.sourceTabId);
 if(oldTabProof.status!=='missing')return {ok:false,error:oldTabProof.status==='present'?
  'old-source-tab-still-exists':'old-source-tab-status-unavailable'};
 let snapshot,composerStatus,sourceCapture;
 try{
  sourceCapture=await cs3CaptureSourceSnapshot(id,conv,manual?manualHandoffSnapshot:platformLimitSnapshot,[],!manual);
  if(!sourceCapture.ok)return {ok:false,error:sourceCapture.error};
  snapshot=sourceCapture.snapshot;
  if(manual){
   if(!snapshot?.ok||snapshot.conversation!==conv||!Array.isArray(snapshot.turns)||
      !snapshot.turns.some(t=>t?.role==='Assistant'&&String(t.text||'').trim().length>=30)||
      (await currentConversation(id))!==conv)
    return {ok:false,error:'live-source-assistant-context-required'};
  }else if(!snapshot?.verified||snapshot.conversation!==conv||(await currentConversation(id))!==conv)
   return {ok:false,error:'visible-source-limit-required'};
  composerStatus=(await cs3ExecuteBoundPageScript({target:{tabId:id},func:handoffRestartComposerProbe}))?.[0]?.result;
 }catch(e){return {ok:false,error:'source-dom-verification-unavailable: '+String(e)}}
 if(!composerStatus?.ok)return {ok:false,error:composerStatus?.reason||'source-composer-not-safe'};
 const result=await serialized(async()=>{
  const entries=await read(HKEY,{}),tabs=await read(SKEY,{}),ledgers=await read(CKEY,{}),old=entries[conv];
  if(!old||(oldBeforeNavigation?!orphanBeforeNavigation(old,id,conv):!stoppedUnsentOrphan(old,id,conv,{automatic:!manual}))||
     old.transferId!==candidate.transferId||old.preparedAt!==candidate.preparedAt||
     old.stopReason!==candidate.stopReason||old.stoppedAt!==candidate.stoppedAt||
     old.sendingAt!==candidate.sendingAt||old.sendAuthorizedAt!==candidate.sendAuthorizedAt||
     (manual&&handoffReviewToken(old)!==reviewToken))return {ok:false,error:'orphan-changed'};
  const lockedOldTabProof=await cs3OldSourceTabProof(old.sourceTabId);
  if(lockedOldTabProof.status!=='missing')return {ok:false,error:lockedOldTabProof.status==='present'?
   'old-source-tab-reappeared':'old-source-tab-status-unavailable'};
  if(await currentConversation(id)!==conv)return {ok:false,error:'current-tab-navigated'};
  const local=tabs[String(id)]||{};
  if(local.paused)return {ok:false,error:'source-tab-paused'};
  if(!manual&&local.enabled!==true)return {ok:false,error:'not-enabled'};
  if(await emergencyStopped(id))return {ok:false,error:'source-tab-safety-stop-active'};
  if(manual){
   const focus=await foregroundHandoffSourceDecision(id,conv);
   const choice=await automaticHandoffSourceDecision(id,conv);
   if(!focus?.ok||!choice?.ok)return {ok:false,error:'manual-source-lost-foreground'};
  }
  // Re-read composer after the storage lock: a user may have typed meanwhile.
  const liveComposer=(await cs3ExecuteBoundPageScript({target:{tabId:id},func:handoffRestartComposerProbe}))?.[0]?.result;
  if(!liveComposer?.ok)return {ok:false,error:liveComposer?.reason||'source-composer-changed-during-restart'};
  initializeLedger(ledgers,tabs,conv);
  if(!manual&&ledgers[conv]?.terminalHandoffDismissedAt)return {ok:false,error:'handoff-dismissed-by-user'};
  if(!manual){const choice=await automaticHandoffSourceDecision(id,conv);
   if(!choice.ok)return {ok:false,error:'automatic-source-not-selected',selection:choice};}
  if(!manual&&scopedMaximumReached(local,ledgers[conv],conv))return {ok:false,error:'maximum-reached'};
  const open=await chrome.tabs.query({url:'https://chatgpt.com/c/*'});
  if(open.some(t=>t.id!==id&&conversationFromUrl(t.url)===conv))
   return {ok:false,error:'another-original-conversation-tab-open'};
  const now=Date.now(),generated=manual?
   await cs3V2HandoffBriefWithBase({title:snapshot.title,conversation:conv,turns:snapshot.turns,fullTurns:snapshot.archiveTurns,
    previousReply:typeof ledgers[conv]?.lastDone==='string'?ledgers[conv].lastDone.split('|').slice(3).join('|'):'',
    trigger:'User explicitly restarted a stopped, unsent HANDOFF after prior tab closed'}):
   await recoveredContextPayload(conv,snapshot,ledgers[conv]);
  const prompt=generated.prompt;
  const capacity=await handoffCapacityForNewText(prompt);
  if(!capacity.ok)return capacity;
  const newId=newTransferId();
  const fresh={conversation:conv,prompt,preparedAt:now,sourceTabId:id,
   sourceTitle:String(snapshot?.title||old?.sourceTitle||'').slice(0,220),
   editorBasePrompt:generated.base,handoffPromptFile:generated.handoffPromptFile,
    handoffEvidenceFile:generated.handoffEvidenceFile,handoffEvidenceFiles:generated.handoffEvidenceFiles,integrity:generated.integrity,
   transferId:newId,source:manual?'manual-user-request':'verified-platform-limit-alert',
   sourceSnapshotBinding:cs3SnapshotBinding(sourceCapture,newId),
   ...(manual?{manualConsentVersion:1,manualConfirmedAt:now,explicitRestart:true,
    resumeAutoContinue:local.enabled===true&&local.paused!==true,
    restartSourceVerification:'manual-restart-live-source-no-length-banner',
    contextMethod:snapshot.contextMethod,mayBeIncomplete:true}:{}),
   ...cs3NewHandoffOpenCountdown(now),
   orphanRecoveredAt:now,previousSourceTabId:old.sourceTabId,
   previousPhase:old.phase,previousStopReason:old.stopReason||null,
   previousPromptBackup:old.prompt,
   ...(manual?{previousTransferId:old.transferId,
    manuallyRestartedPreNavigationAt:now}:{} )};
  if(!(await cs3RevalidateSnapshot(id,sourceCapture)).ok)
   return {ok:false,error:'source-snapshot-stale-before-save'};
  let archived;
  try{
   archived=boundedReviewedArchive(await read(HREVIEW_ARCHIVE,{}),conv,
    {record:cs3CompactReviewedHandoffRecord(old),reviewedAt:now,
     reviewedFromTabId:id,decision:manual?'explicit-manual-restart-before-navigation':'verified-stopped-unsent-recovery'});
  }catch(_e){return {ok:false,error:'handoff-reviewed-archive-unavailable'};}
  const binding=await cs3BindHandoffForDurableCommit(fresh,String(id));
  if(!binding.ok)return binding;
  try{
   for(const [key,row] of Object.entries(entries))if(row?.conversation===conv)delete entries[key];
   entries[conv]=fresh;entries[String(id)]=fresh;
   ledgers[conv].handoff={conversation:conv,preparedAt:now,source:fresh.source};
   if(manual)delete ledgers[conv].terminalHandoffDismissedAt;
   tabs[String(id)]={...local,pending:null}; // Never enable Auto Continue from an OFF tab.
   await chrome.storage.local.set({[HREVIEW_ARCHIVE]:archived,[HKEY]:entries,[CKEY]:ledgers,[SKEY]:tabs});
  }catch(_e){
   await cs3RestoreUncommittedHandoffSession(String(id),fresh,binding.previousBinding);
   return {ok:false,error:'handoff-storage-write-failed: no navigation or Send initiated'};
  }
  return {ok:true,prepared:true,handoff:fresh};
 });
 if(result?.prepared){scheduleHandoff(result.handoff);await installHandoffAgent(id)}
 return result;
}
// CS3_CLAIM only: a NEGATIVE platform-limit verdict (alert probed, none verified) is reused for a
// short TTL so every claim does not pay three page-script injections (document verify, snapshot,
// verify again) before the one-use Send claim. Only {ok:true,verified:false,prepared:false} is
// cached: errors, existing/prepared/verified handoffs and every other outcome always re-probe.
// A cache hit is also bypassed when a HANDOFF record for the conversation exists in storage.
// Popup refresh, alarms, CS3_HANDOFF_RECOVER and CS3_SEND_NOW still call recoverTerminalHandoff()
// directly (uncached), and the claim's own durable fences are unchanged.
const CS3_CLAIM_TERMINAL_NEGATIVE_TTL_MS=20000;
const cs3ClaimTerminalNegative=new Map();
async function cs3RecoverTerminalForClaim(id,conversation,timing=null){
 const hit=cs3ClaimTerminalNegative.get(id);
 if(hit&&conversation&&hit.conversation===conversation&&Date.now()-hit.at<CS3_CLAIM_TERMINAL_NEGATIVE_TTL_MS){
  // One cheap storage read (no page injection): a HANDOFF record created since the negative
  // verdict, by any path, must be seen by the claim exactly as the uncached probe would.
  let handoffNow=true;
  try{handoffNow=!!(await read(HKEY,{}))[conversation]}catch(_e){}
  if(!handoffNow){
   if(timing)timing.recoverCached=true;
   return {ok:true,verified:false,prepared:false,cached:true};
  }
 }
 cs3ClaimTerminalNegative.delete(id);
 const result=await recoverTerminalHandoff(id);
 if(conversation&&result?.ok===true&&result.verified===false&&result.prepared===false&&!result.existing)
  cs3ClaimTerminalNegative.set(id,{conversation,at:Date.now()});
 return result;
}
const handoffRecoveryInFlight=new Map();
async function recoverTerminalHandoff(id){
 const existing=handoffRecoveryInFlight.get(id);if(existing)return existing;
 const promise=(async()=>{
  const conv=await currentConversation(id);
  if(!conv)return {ok:false,error:'not-conversation'};
  const localState=(await read(SKEY,{}))[String(id)];
  if(localState?.enabled!==true||localState.paused===true)
   return {ok:true,prepared:false,inactive:true};
  const items=await read(HKEY,{});
  if(items[conv]){
   if(!boundSource(items[conv],id,conv)){
    const selection=await automaticHandoffSourceDecision(id,conv);
    if(!selection.ok)return {ok:true,prepared:false,selection};
    const reclaimed=await reclaimClosedTabBeforeNavigation(id,conv);
    return reclaimed.ok?reclaimed:{ok:false,error:'handoff-belongs-to-different-tab',
     blocker:await handoffBlockerSummary(id,conv)};
   }
   if(safeAutomaticHandoffFailure(items[conv])||safeAutomaticStoppedHandoff(items[conv])||safeAutomaticFocusStoppedHandoff(items[conv])){
    const selection=await automaticHandoffSourceDecision(id,conv);
    if(!selection.ok)return {ok:true,prepared:false,existing:true,selection};
    const local=(await read(SKEY,{}))[String(id)];
    await maybeAutoRestartFailedHandoff(id,{...local,conversation:conv,handoff:items[conv]});
   }
   return {ok:true,prepared:false,existing:true};
  }
  const preLedgers=await read(CKEY,{});
  if(preLedgers[conv]?.terminalHandoffDismissedAt)return {ok:true,prepared:false,dismissed:true};
  // Popup refresh, recovery alarms and claim checks must never turn a
  // configured Maximum into an automatic platform-limit HANDOFF.
  const preTabs=await read(SKEY,{});
  if(scopedMaximumReached(preTabs[String(id)],preLedgers[conv],conv))
   return {ok:true,prepared:false,maximumReached:true};
  // Fast read-only arbitration, repeated atomically after DOM verification.
  // A background tab can still hand off its own unique conversation.
  const preSelection=await automaticHandoffSourceDecision(id,conv);
  if(!preSelection.ok)return {ok:true,prepared:false,selection:preSelection};
  const sourceCapture=await cs3CaptureSourceSnapshot(id,conv,platformLimitSnapshot,[],true);
  if(!sourceCapture.ok)return {ok:false,error:sourceCapture.error};
  const snapshot=sourceCapture.snapshot;
  if(!snapshot?.verified||snapshot.conversation!==conv||(await currentConversation(id))!==conv)return {ok:true,verified:false,prepared:false};
  const result=await serialized(async()=>{
   const entries=await read(HKEY,{}),tabs=await read(SKEY,{}),ledgers=await read(CKEY,{});
   if((await currentConversation(id))!==conv)return {ok:false,error:'source-conversation-changed-during-snapshot'};
   if(entries[conv])return {ok:false,error:'handoff-already-owned-by-a-source-tab'};
   if(tabs[String(id)]?.enabled!==true||tabs[String(id)]?.paused===true)
    return {ok:true,prepared:false,inactive:true};
   const selection=await automaticHandoffSourceDecision(id,conv);
   if(!selection.ok)return {ok:true,prepared:false,verified:true,selection};
   if(ledgers[conv]?.terminalHandoffDismissedAt)return {ok:true,prepared:false,dismissed:true};
   initializeLedger(ledgers,tabs,conv);
   const ledger=ledgers[conv];
   if(scopedMaximumReached(tabs[String(id)],ledgers[conv],conv))
    return {ok:true,prepared:false,maximumReached:true};
   const generated=await recoveredContextPayload(conv,snapshot,ledger);
   const prompt=generated.prompt;
   const preparedAt=Date.now();
   const newId=newTransferId();
   const handoff={conversation:conv,prompt,preparedAt,sourceTabId:id,transferId:newId,source:'verified-platform-limit-alert',
    editorBasePrompt:generated.base,handoffPromptFile:generated.handoffPromptFile,
    handoffEvidenceFile:generated.handoffEvidenceFile,handoffEvidenceFiles:generated.handoffEvidenceFiles,integrity:generated.integrity,
    sourceSnapshotBinding:cs3SnapshotBinding(sourceCapture,newId),
    ...cs3NewHandoffOpenCountdown(preparedAt),
    selectionAtPrepare:selection};
   const capacity=await handoffCapacityForNewText(handoff.prompt);
   if(!capacity.ok)return capacity;
   if(!(await cs3RevalidateSnapshot(id,sourceCapture)).ok)
    return {ok:false,error:'source-snapshot-stale-before-save'};
   const binding=await cs3BindHandoffForDurableCommit(handoff,String(id));
   if(!binding.ok)return binding;
   try{
    entries[conv]=handoff;entries[String(id)]=handoff;
    ledger.handoff={conversation:conv,preparedAt,source:handoff.source};
    const key=String(id);if(tabs[key])tabs[key]={...tabs[key],pending:null};
    await chrome.storage.local.set({[HKEY]:entries,[CKEY]:ledgers,[SKEY]:tabs});
   }catch(_e){
    await cs3RestoreUncommittedHandoffSession(String(id),handoff,binding.previousBinding);
    return {ok:false,error:'handoff-storage-write-failed: no navigation or Send initiated'};
   }
   return {ok:true,verified:true,prepared:true};
  });
  if(result?.prepared){const h=(await read(HKEY,{}))[conv];if(h){scheduleHandoff(h);await installHandoffAgent(id)}}
  return result;
 })();
 handoffRecoveryInFlight.set(id,promise);
 try{return await promise}finally{if(handoffRecoveryInFlight.get(id)===promise)handoffRecoveryInFlight.delete(id)}
}
// A Chrome crash/restart may skip onRemoved. Never keep probing stored tab IDs
// that Chrome confirms no longer exist. Preserve conversation ledgers and
// conversation-keyed HANDOFF records; remove only obsolete tab-local aliases.
const isMissingChromeTab=e=>/\bNo tab with id:\s*\d+\b/i.test(String(e||''));
// Only Chrome's explicit "No tab with id" is evidence that a physical tab
// disappeared. API outages, permission errors and unexpected rejects are
// UNKNOWN, not permission to seize a possibly still-live source.
// Physical tab existence is a read-only proof. An unresolved Chrome API
// request is UNKNOWN, never proof that a tab closed. A late reply is ignored.
// This deadline must NOT be applied to Chrome storage writes or release the
// serialized storage writer while a write is still outstanding.
async function cs3OldSourceTabProof(tabId,timeoutMs=2500){
 if(!Number.isInteger(tabId))return {status:'unknown'};
 let timer=null;
 try{
  const proof=await Promise.race([
   Promise.resolve().then(()=>chrome.tabs.get(tabId)).then(
    tab=>tab?.id===tabId?{status:'present',tab}:{status:'unknown'},
    error=>({status:isMissingChromeTab(error)?'missing':'unknown'})
   ),
   new Promise(resolve=>{timer=setTimeout(()=>resolve({status:'unknown',timeout:true}),timeoutMs)})
  ]);
  if(typeof storageQueueDiagnostics!=='undefined'){
   if(proof.timeout)storageQueueDiagnostics.oldSourceTabLookupTimeouts++;
   else if(proof.status==='unknown')storageQueueDiagnostics.oldSourceTabLookupErrors++;
  }
  return proof;
 }finally{if(timer!==null)clearTimeout(timer)}
}
async function pruneClosedTab(id){
 if(!Number.isInteger(id))return false;
 // Reject uncertain tab presence before waiting for migration or the writer.
 const initialProof=await cs3OldSourceTabProof(id);
 if(initialProof.status!=='missing')return false;
 await legacyMigrationReady; // old per-tab COUNT must reach its ledger first
 return serialized(async()=>{
  // The old tab could have reappeared while the cleanup waited in the queue.
  if((await cs3OldSourceTabProof(id)).status!=='missing')return false;
  const key=String(id),all=await read(SKEY,{}),ledgers=await read(CKEY,{}),hs=await read(HKEY,{});
  const changes={};
  const oldConversation=legacyConversation(all[key]);
  if(oldConversation&&initializeLedger(ledgers,all,oldConversation))changes[CKEY]=ledgers;
  // Preserve a minimal, content-free record of a claimed but unconfirmed
  // Auto Continue before discarding the closed tab's local state. Otherwise
  // a duplicate tab could automatically send the same answer again.
  // Old physical-tab settings must reach the conversation ledger before
  // the stale tab record and its tiny journal are erased. This migrates
  // pre-v1.0.58 installations even when Chrome skips the onRemoved event.
  if(oldConversation&&all[key]?.settings){
   initializeLedger(ledgers,all,oldConversation);
   const journal=await read(phraseDraftKey(id),null);
   const restored=usableSettingsRecord(journal)?journal:savedSettingsRecord(all[key].settings,0);
   const previous=ledgers[oldConversation].settingsSnapshot;
   if(usableSettingsRecord(restored)&&(!usableSettingsRecord(previous)||
      (Number(restored.at)||0)>(Number(previous.at)||0))){
    ledgers[oldConversation].settingsSnapshot=restored;
    changes[CKEY]=ledgers;
   }
  }
  const abandonedPending=all[key]?.pending;
  if(oldConversation&&abandonedPending?.conversation===oldConversation&&abandonedPending.claimedAt){
   const ledger=ledgers[oldConversation];
   const phase=String(abandonedPending.phase||'unknown');
   if(phase==='pre-click'){
    // The tab never reached the one-use MARK_CLICKED authorization. Do not
    // create an irreversible cross-tab fence for an unsent, pre-click claim.
    ledger.lastClosedTabRecovery={kind:'pre-click-never-authorized',at:Date.now(),
     claimedAt:abandonedPending.claimedAt};
   }else if(!ledger.uncertainCrossTabSend)ledger.uncertainCrossTabSend={
    sourceTabId:id,claimedAt:abandonedPending.claimedAt,
    phase,recordedAt:Date.now(),
    // Keep the exact source answer from the original claim. Older records do
    // NOT have this evidence and must never be treated as delivered.
    sourceSignature:typeof abandonedPending.signature==='string'?
     abandonedPending.signature:null,
    claimedPhrase:typeof abandonedPending.claimedPhrase==='string'?
     continuationText(abandonedPending.claimedPhrase):null};
   changes[CKEY]=ledgers;
  }
  if(Object.prototype.hasOwnProperty.call(all,key)){
   delete all[key];changes[SKEY]=all;
  }
  let ownerChanged=false;
  for(const ledger of Object.values(ledgers))if(ledger?.ownerTabId===id){
   ledger.ownerTabId=null;ledger.ownerSeenAt=0;ownerChanged=true;
  }
  if(ownerChanged)changes[CKEY]=ledgers;
  // Keep hs[conversationUUID] untouched, even for submitted/failed HANDOFFs.
  if(Object.prototype.hasOwnProperty.call(hs,key)){
   delete hs[key];changes[HKEY]=hs;
  }
  // Reads above can pause the transaction. Reconfirm physical absence before
  // committing ANY cleanup or dropping the negative claim cache. A recycled
  // tab ID, API failure or timeout vetoes the entire tentative mutation.
  if((await cs3OldSourceTabProof(id)).status!=='missing')return false;
  cs3ClaimTerminalNegative.delete(id);
  if(Object.keys(changes).length)await chrome.storage.local.set(changes);
  // The TEXT draft belongs to the closed physical tab, never to a recycled ID.
  await chrome.storage.local.remove(phraseDraftKey(id));
  handoffAutoRetryProbeAt.delete(id);
  return Object.keys(changes).length>0;
 });
}

// v2.4.28: v2.4.27 DEBUG measured 251 reads of cs3:handoff costing 93.5 s of worker time (avg 373 ms, one record of
// ~11 MB). Each saved HANDOFF record carries its base64 attachment archives (prompt file + evidence parts, duplicated in
// attachmentFiles) and was never slimmed after a verified delivery. A SUBMITTED + server/UI-verified transfer is never
// re-sent, so after CS3_PAYLOAD_RELEASE_AGE_MS its file BODIES are replaced by metadata (name/size/version/sha256), the same
// shape the review archive already uses (attachmentPayloadExcluded). Prompt text, send witnesses, ids and timestamps stay.
// Failed / unsent / unverified records are NEVER touched (restart and review need their files).
// v2.4.45: 48 h was far too long for a long Auto Continue + HANDOFF chain (a new handoff roughly every few minutes
// carries ~150-200 KB of base64 attachments each; DEBUG v2.4.44 showed cs3:handoff at 9.3 MB, reads up to 22 s and a
// Continue claimed ~12 min after it was due). Verified-delivered records are slimmed after 20 minutes instead.
const CS3_PAYLOAD_RELEASE_AGE_MS=20*60000;
function cs3ReleasableHandoffRecord(h,now){
 return !!h&&h.phase==='submitted'&&!h.payloadsReleasedAt&&Number.isFinite(h.sentAt)&&h.sentAt<=now&&
  now-h.sentAt>CS3_PAYLOAD_RELEASE_AGE_MS&&h.sendOutcome==='verified-ui'&&h.deliveryStatus==='user-turn-observed'&&
  Number.isFinite(h.deliveryVerifiedAt);
}
// v2.4.48: cs3:handoff stayed ~4.7 MB after every release pass ("released":0) because stopped / failed / unverified records
// were never slimmed. After 24 h such a record is no longer a realistic restart candidate; only its file BODIES are replaced by
// metadata (same shape as above). Prompt text, ids, phases and timestamps stay. Records younger than 24 h are untouched.
// v2.4.50: 24 h left ~3 MB of unsent/failed attachment bodies in cs3:handoff, so every state write rewrote a multi-MB key
// (reads up to 10 s, writes up to 12 s). 3 h still leaves plenty of time to review/restart a failed transfer.
const CS3_STALE_TERMINAL_RELEASE_AGE_MS=45*60000; // v2.4.52: 45 min (was 3 h) - keeps cs3:handoff small so storage reads stay fast
function cs3StaleTerminalHandoffRecord(h,now){
 if(!h||h.payloadsReleasedAt||!['stopped','failed','submitted'].includes(h.phase))return false;
 const at=Number(h.sentAt||h.stoppedAt||h.failedAt||h.preparedAt||0);
 return Number.isFinite(at)&&at>0&&now-at>CS3_STALE_TERMINAL_RELEASE_AGE_MS;
}
function cs3SlimHandoffFile(file){
 if(!file||typeof file!=='object')return file;
 const hasBody=typeof file.base64==='string'||typeof file.text==='string';
 if(!hasBody)return file;
 return {name:file.name,size:file.size,version:file.version,mime:file.mime,sha256:file.sha256||null,
  hasContent:false,payloadReleased:true};
}
function cs3SlimHandoffRecord(h,now){
 const slimList=list=>Array.isArray(list)?list.map(cs3SlimHandoffFile):list;
 return {...h,
  handoffPromptFile:cs3SlimHandoffFile(h.handoffPromptFile),
  handoffEvidenceFile:cs3SlimHandoffFile(h.handoffEvidenceFile),
  handoffEvidenceFiles:slimList(h.handoffEvidenceFiles),
  attachmentFiles:slimList(h.attachmentFiles),
  payloadsReleasedAt:now};
}
// v2.4.52: after the file bodies are released, a long Auto Continue + HANDOFF chain still left hundreds of
// verified-delivered records, each keeping its full prompt text (prompt + editorBasePrompt + previousPromptBackup,
// ~5-10 KB each) and held cs3:handoff at ~3.9 MB, so every cold read took 4-30 s and Continue stalled at 0.
// A SUBMITTED + UI-verified transfer older than 2 h is never re-sent or restarted, so only those long texts are
// replaced by the same '***' placeholder the code already uses for a missing prompt. Ids, phases, timestamps,
// send witnesses and delivery proof stay.
const CS3_TEXT_RELEASE_AGE_MS=2*60*60000;
function cs3TextReleasableHandoffRecord(h,now){
 return !!h&&h.phase==='submitted'&&!h.textReleasedAt&&Number.isFinite(h.sentAt)&&h.sentAt<=now&&
  now-h.sentAt>CS3_TEXT_RELEASE_AGE_MS&&h.sendOutcome==='verified-ui'&&h.deliveryStatus==='user-turn-observed'&&
  Number.isFinite(h.deliveryVerifiedAt)&&
  ['prompt','editorBasePrompt','previousPromptBackup'].some(k=>typeof h[k]==='string'&&h[k].length>3);
}
function cs3StripHandoffText(h,now){
 const next={...h,textReleasedAt:now};
 for(const k of ['prompt','editorBasePrompt','previousPromptBackup'])
  if(typeof next[k]==='string'&&next[k].length>3)next[k]='***';
 return next;
}
async function cs3ReleaseOldHandoffPayloads(){
 return serialized(async()=>{
  const now=Date.now(),records=await read(HKEY,{});
  const before=JSON.stringify(records).length;
  let released=0;
  for(const [key,h] of Object.entries(records)){
   let next=h;
   if(cs3ReleasableHandoffRecord(h,now)||cs3StaleTerminalHandoffRecord(h,now))next=cs3SlimHandoffRecord(h,now);
   if(cs3TextReleasableHandoffRecord(next,now))next=cs3StripHandoffText(next,now);
   if(next!==h){records[key]=next;released++}
  }
  const info={at:now,released,bytesBefore:before,bytesAfter:before};
  if(released){
   info.bytesAfter=JSON.stringify(records).length;
   // Single-key write of exactly the map just read, inside the exclusive lane (no other writer can interleave).
   await chrome.storage.local.set({[HKEY]:records});
  }
  storageQueueDiagnostics.payloadRelease=info;
  return info;
 },'handoff-payload-release');
}
// Deferred so it never competes with startup reads / a live Continue claim; failures are harmless.
setTimeout(()=>{void cs3ReleaseOldHandoffPayloads().catch(()=>{})},30000);
// v2.4.52: warm the cs3:handoff read cache as soon as the worker starts, so the first Continue claim after a
// worker restart does not pay the cold multi-second read.
setTimeout(()=>{void read(HKEY,{}).catch(()=>{})},0);
// v2.4.45: repeat every 10 min (it used to run once per worker start, and the worker stays alive for days).
// Only runs when no Continue is pending so it never competes with a live claim; failures are harmless.
if(typeof setInterval==='function')setInterval(()=>{void cs3ReleaseOldHandoffPayloads().catch(()=>{})},10*60000);
