'use strict';
const HANDOFF_COPY_KEY='cs3:lastHandoffCopy';
const HANDOFF_PARKED_KEY='cs3:parked-prior-handoff-drafts-v1';
const HANDOFF_DISPLACED_KEY='cs3:displaced-target-drafts-v1';
let activeHandoff=null,savedHandoffCache=null,blockedHandoffReview=null,savedHandoffChoices=[];
let savedHandoffCurrentConversation=null;
let displacedDraftCache=null;
// One explicit no-send attestation is valid for ONE displayed historical
// transfer. A new blocker must never inherit a checked confirmation box.
let handoffReviewConfirmationIdentity=null;

// An empty ChatGPT home is not a bound HANDOFF target. Saved backups are
// diagnostic/user-recovery data, never Send authorizations.
function cs3ObservedDeliveredDestination(saved,records){
 const idPattern=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
 if(!saved||!idPattern.test(saved.conversation||'')||!Array.isArray(records))return null;
 const matches=records.filter(row=>row&&
  row.sourceConversation===saved.conversation&&
  row.lastKnownPhase==='submitted'&&
  row.lastSendOutcome==='verified-ui'&&
  row.lastDeliveryStatus==='user-turn-observed'&&
  idPattern.test(row.destinationConversation||'')&&
  row.destinationConversation!==saved.conversation&&
  Number.isFinite(row.destinationObservedAt)&&Number.isFinite(row.recordedAt)&&
  row.destinationObservedAt>=row.recordedAt);
 matches.sort((a,b)=>b.destinationObservedAt-a.destinationObservedAt);
 return matches.length?'https://chatgpt.com/c/'+matches[0].destinationConversation:null;
}
async function renderUnboundHandoffNotice(){
 const node=el('handoffUnboundNotice'),link=el('handoffVerifiedDestination');
 if(!node||!link)return;
 const selected=savedHandoffCache;
 const tab=Number.isInteger(tabId)?await chrome.tabs.get(tabId).catch(()=>null):null;
 let fresh=false;
 try{const url=new URL(tab?.url||'');fresh=url.origin==='https://chatgpt.com'&&
  url.pathname==='/'&&!url.searchParams.has('temporary-chat')}catch(_e){}
 const show=fresh&&!activeHandoff&&!blockedHandoffReview?.blocker&&!!selected?.prompt;
 node.hidden=!show;link.hidden=true;link.removeAttribute('href');
 if(!show)return;
 el('handoffUnboundText').textContent=uiText('This new chat is not bound to an active HANDOFF. The saved copy is a backup, not an automatic Send. Check the prior destination before sending this draft again. To start a new automatic HANDOFF, return to the original conversation.');
 try{
  const rows=(await chrome.storage.local.get('cs3:handoff-source-diagnostics-v1'))['cs3:handoff-source-diagnostics-v1'];
  // Re-check in case the popup became bound while the async read ran.
  if(node.hidden||activeHandoff||savedHandoffCache!==selected)return;
  const url=cs3ObservedDeliveredDestination(selected,rows);
  if(url){link.href=url;link.hidden=false;link.textContent=uiText('Review a previously delivered HANDOFF in another chat (UI-verified)');}
 }catch(_e){}
}

async function renderDisplacedDraft(){
 let row=null;
 try{
  const data=await chrome.storage.local.get(HANDOFF_DISPLACED_KEY);
  const rows=Array.isArray(data[HANDOFF_DISPLACED_KEY])?data[HANDOFF_DISPLACED_KEY]:[];
  row=rows.filter(x=>x?.displacedFromTarget===true&&x.targetTabId===tabId&&
   x.parkedForTransferId===activeHandoff?.transferId).sort((a,b)=>b.savedAt-a.savedAt)[0]||null;
 }catch(_e){}
 displacedDraftCache=row;
 const panel=el('handoffDisplacedPanel');
 if(!panel)return;
 fadePanel(panel,!!row?.prompt);
 if(row?.prompt){
  const title=(/^Prior conversation title:\s*(.+)$/m.exec(row.prompt)||[])[1]?.trim().slice(0,55)||'';
  el('handoffDisplacedHeading').textContent=uiText('Saved displaced draft');
  el('handoffDisplacedInfo').textContent=uiFormat('{count} characters',{count:row.prompt.length})+(title?' · '+title:'')+
   ' · '+new Date(row.savedAt).toLocaleString((I18N?.language||'en').replaceAll('_','-'),{dateStyle:'short',timeStyle:'short',hourCycle:'h23'});
 }
}
// A display refresh is read-only. Keep fetched snapshots local until the
// caller confirms this is still the newest render (rapid locale changes can
// overlap asynchronous storage reads).
async function savedHandoff(){
 try{
  let active=null;
  try{active=(await cs3PopupActiveTabQuery())?.[0]||null}catch(_e){}
  const pageConversation=(/^https:\/\/chatgpt\.com\/c\/([0-9a-f-]{36})(?:[/?#]|$)/i.exec(active?.url||'')||[])[1]?.toLowerCase()||null;
  const currentConversation=pageConversation||
   (activeHandoff?.sourceTabId===tabId&&activeHandoff?.targetTabId===tabId&&
    ['drafting','failed','wait-send','sending','submitted'].includes(activeHandoff.phase)?
    activeHandoff.conversation:null);
  const data=await chrome.storage.local.get([HANDOFF_COPY_KEY,HANDOFF_PARKED_KEY]);
  const saved=data[HANDOFF_COPY_KEY],parked=data[HANDOFF_PARKED_KEY];
  const allSaved=[...(saved?.prompt?[saved]:[]),
   ...(Array.isArray(parked)?parked.filter(row=>typeof row?.prompt==='string'&&row.prompt):[])];
  // A backup from another source conversation is never selected as this
  // conversation's automatic restart payload.
  const choices=currentConversation?
   allSaved.filter(row=>row.conversation===currentConversation):allSaved;
  choices.sort((a,b)=>{
   const aLocal=!!currentConversation&&a.conversation===currentConversation;
   const bLocal=!!currentConversation&&b.conversation===currentConversation;
   return Number(bLocal)-Number(aLocal)||(Number(b.savedAt)||0)-(Number(a.savedAt)||0);
  });
  return {choices,currentConversation};
 }catch(_e){return {choices:[],currentConversation:null}}
}
function showSavedHandoffChoice(row){
 savedHandoffCache=row||null;
 if(row?.prompt){
  const title=(/^Prior conversation title:\s*(.+)$/m.exec(row.prompt)||[])[1]?.trim().slice(0,70)||'';
  const other=!!savedHandoffCurrentConversation&&row.conversation!==savedHandoffCurrentConversation;
  const info=uiFormat('Saved HANDOFF from {time} · {count} characters',{time:new Date(row.savedAt).toLocaleString((I18N?.language||'en').replaceAll('_','-'),{dateStyle:'short',timeStyle:'short',hourCycle:'h23'}),count:row.prompt.length})+(title?' · '+title:' · '+String(row.conversation||'').slice(0,16))+
   (other?' · '+uiText('Different conversation — not used for this Restart'):'');
  el('handoffSavedInfo').textContent=info;el('handoffSavedInfo').title=info;
  el('handoffSavedSelect').title=title||String(row.conversation||'');
  el('handoffSavedHeading').textContent=uiText(other?'Saved HANDOFF backup — other conversation':'Saved HANDOFF backup');
 }
}
let savedHandoffRenderEpoch=0;
async function renderSavedHandoff(){
 const epoch=++savedHandoffRenderEpoch;
 const previousReview=!!lastDisplayedState?.conversation&&savedHandoffCache?.conversation===lastDisplayedState.conversation&&
  savedHandoffCache?.reviewOnly===true&&savedHandoffCache?.origin==='stalled-continuation-review';
 const {choices,currentConversation}=await savedHandoff();
 // A late response from an older language/tab repaint cannot clobber the
 // newest list or a backup explicitly selected by the user.
 if(epoch!==savedHandoffRenderEpoch)return;
 savedHandoffChoices=choices;
 savedHandoffCurrentConversation=currentConversation;
 fadePanel(el('handoffSavedPanel'),!!choices.length);
 const select=el('handoffSavedSelect');select.replaceChildren();
 choices.forEach((row,index)=>{
  const option=document.createElement('option');option.value=String(index);
  const title=(/^Prior conversation title:\s*(.+)$/m.exec(row.prompt)||[])[1]?.trim().slice(0,35)||String(row.conversation||'').slice(0,12);
  const other=!!savedHandoffCurrentConversation&&row.conversation!==savedHandoffCurrentConversation;
  option.textContent=(other?'⚠ ':'')+title+' · '+new Date(row.savedAt).toLocaleString((I18N?.language||'en').replaceAll('_','-'),{dateStyle:'short',timeStyle:'short',hourCycle:'h23'});
  select.append(option);
 });
 select.hidden=choices.length<2;
 // A language repaint must never silently switch the selected backup. If the
 // old choice no longer belongs to the current conversation, fall back only
 // to a backup in the new set (or to no selection).
 const chosen=choices.find(row=>savedHandoffCache&&
  row.conversation===savedHandoffCache.conversation&&
  row.savedAt===savedHandoffCache.savedAt&&row.prompt===savedHandoffCache.prompt)||choices[0]||null;
 showSavedHandoffChoice(chosen);
 if(chosen)select.value=String(choices.indexOf(chosen));
 const currentReview=!!lastDisplayedState?.conversation&&savedHandoffCache?.conversation===lastDisplayedState.conversation&&
  savedHandoffCache?.reviewOnly===true&&savedHandoffCache?.origin==='stalled-continuation-review';
 if(previousReview!==currentReview&&lastDisplayedState)display(lastDisplayedState,false);
 if(Number.isInteger(tabId))void renderUnboundHandoffNotice().catch(()=>{});
}
el('handoffSavedSelect').onchange=()=>{
 const index=Number(el('handoffSavedSelect').value);
 if(Number.isInteger(index)&&savedHandoffChoices[index]){showSavedHandoffChoice(savedHandoffChoices[index]);void renderUnboundHandoffNotice().catch(()=>{});}
};
async function persistHandoff(text,conv){
 await chrome.storage.local.set({[HANDOFF_COPY_KEY]:{prompt:text,conversation:conv||'',savedAt:Date.now()}});
 await renderSavedHandoff();
}

function renderHandoff(){
 const h=activeHandoff;
 // The two-stage workflow is over: leave its record available in DEBUG
 // and saved-context tools, but remove the temporary transfer panel.
 fadePanel(el('handoffPanel'),!!h&&h.phase!=='submitted');
 if(!h||h.phase==='submitted'){if(typeof refreshLiveCount==='function')refreshLiveCount();return}
 if(el('handoffPreview').value!==h.prompt)el('handoffPreview').value=h.prompt||'';
 const sourceTitle=(/^Prior conversation title:\s*(.+)$/m.exec(h.prompt||'')||[])[1]?.trim().slice(0,90)||'';
 el('handoffContextInfo').textContent=sourceTitle?
  uiFormat('HANDOFF source: {title} · Saved context: {count} characters. Visible excerpts may be incomplete; use the backup if needed.',{title:sourceTitle,count:(h.prompt||'').length}):
  uiFormat('Saved context: {count} characters. Visible excerpts may be incomplete; use the backup if needed.',{count:(h.prompt||'').length});
 el('handoffRefresh').hidden=h.source!=='verified-platform-limit-alert'||!['wait-foreground','wait-open','paused'].includes(h.phase);
 const oldUnverifiedSend=h.phase==='sending'&&
  (h.sendAuthorizedAt||h.sendClickAcknowledgedAt)&&
  h.sendOutcome!=='verified-ui'&&
  Date.now()-Number(h.sendClickAcknowledgedAt||h.sendAuthorizedAt)>120000;
 const phase=h.phase||'wait-open';
 const left=phase==='paused'?(h.remainingMs||0):Math.max(0,(h.dueAt||0)-Date.now());
 const seconds=Math.ceil(left/1000);
 const waitingLabel=uiText('HANDOFF · verifying source safety');
 const running=phase==='wait-open'||phase==='wait-send';
 el('handoffCountdown').textContent=phase==='wait-foreground'?
  waitingLabel:phase==='wait-open'&&h.foregroundWaitReason?
  waitingLabel:
  phase==='paused'?uiFormat('PAUSED · {seconds}s',{seconds}):
  running?(I18N?.formatCountdown?.(phase==='wait-open'?'handoff-open':'handoff-send',seconds)??(seconds+uiText(' שנ׳'))):phase==='drafting'||phase==='opening'?uiText('Preparing new chat…'):
  phase==='sending'?(oldUnverifiedSend?uiText('Delivery unverified — review required'):uiText('Sending…')):phase==='submitted'?uiText('HANDOFF sent'):
  phase==='stopped'?uiText('Stopped'):phase==='failed'?uiText('Attention needed'):phase;
 // Translate the final message BEFORE it is displayed, rather than relying on
 // a later MutationObserver update (which can flash English every 250 ms).
 el('handoffReviewText').textContent=phase==='wait-foreground'||
  (phase==='wait-open'&&h.foregroundWaitReason)?
  uiText('HANDOFF is verifying its exact source. When only one Chrome tab contains this conversation, it can continue in the background without opening the extension popup. Duplicate tabs, lost consent, an unsent draft, or failed verification prevent navigation. The elapsed countdown is preserved.'):
  uiText(phase==='wait-open'?'Opening a NEW ChatGPT chat automatically after 30 seconds.':
  phase==='wait-send'?'HANDOFF draft is in the new chat. Sending automatically after 15 seconds.':
  phase==='paused'?'Automatic HANDOFF paused; resume or continue now.':
  phase==='drafting'||phase==='opening'?'Opening a new chat and filling the HANDOFF prompt…':
  phase==='sending'?(oldUnverifiedSend?'Previous HANDOFF Send was attempted, but no delivery was verified. No retry will occur. Review the previous destination; the old transfer remains recorded for duplicate-send protection.':'Sending the HANDOFF only once…'):
  phase==='submitted'?'HANDOFF sent automatically to the new chat.':
  phase==='failed'?'Automatic transfer stopped: ':
  phase==='stopped'?((h.stopReason==='explicit-user-stop'||h.stopReason==='tab-disabled'||h.stopReason==='manual-handoff-explicitly-stopped')?'HANDOFF stopped by the user. Saved backup available; restart only if you choose.':'HANDOFF stopped for safety. Automatic recovery requires foreground and a fresh verification; the saved backup remains available.'):'HANDOFF ready')+
  (phase==='failed'?(h.error||uiText('unknown error')):'');
 el('handoffPause').hidden=!running;
 el('handoffResume').hidden=phase!=='paused';
 el('handoffNow').hidden=!running&&phase!=='paused';
 // This is the popup countdown STOP (not a duplicate of the floating composer STOP).
 // Keep available while running or paused; never offer it after a terminal phase.
 el('handoffDismiss').hidden=!running&&phase!=='paused';
 el('handoffResumeOriginal').hidden=!(oldUnverifiedSend&&['verified-terminal-response-failure','manual-user-request'].includes(h.source)&&
  h.conversation===activeConversation&&h.sourceTabId===tabId&&h.targetTabId===tabId);
 const automaticFocusStop=phase==='stopped'&&h.source==='verified-platform-limit-alert'&&
  ['automatic-handoff-expired-without-foreground','automatic-handoff-source-not-selected','handoff-source-lost-foreground-before-navigation'].includes(h.stopReason)&&
  !h.openedAt&&!h.targetTabId&&!h.draftReadyAt&&!h.sendingAt&&!h.sentAt;
 const manualStoppedBeforeNavigation=phase==='stopped'&&h.source==='manual-user-request'&&
  h.sourceTabId===tabId&&h.conversation===activeConversation&&
  ['explicit-user-stop','manual-source-not-foreground-at-navigation'].includes(h.stopReason)&&
  ['wait-open','paused','opening'].includes(h.stoppedDuringPhase)&&
  !h.openingAt&&!h.openedAt&&!h.targetTabId&&!h.draftReadyAt&&
  !h.sendAuthorizedAt&&!h.sendingAt&&!h.sentAt;
 // Always expose a *review* route for a stopped/failed transfer. The
 // existing preflight and worker still decide if Restart is safe. Hiding the
 // button left users with a dead-end message and no way to inspect eligibility.
 const recoveryReviewable=['failed','stopped'].includes(phase);
 const restartControl=el('handoffRestartFailed');
 restartControl.hidden=!recoveryReviewable||!Number.isInteger(tabId)||h.conversation!==activeConversation; // v2.4.52: no sourceTabId match needed; a restored/re-opened tab gets a new id and must still be able to restart. // Offer explicit recovery from the original conversation; the worker must still prove safety.
 // v2.4.22: the same tab is parked on the fresh target chat after a pre-Send failure, so Review/Restart
 // (which needs the ORIGINAL conversation) was hidden. Offer a way back; nothing is sent by navigating.
 const returnControl=el('handoffReturnToSource');
 if(returnControl)returnControl.hidden=phase!=='failed'||!Number.isInteger(tabId)||
  h.sourceTabId!==tabId||h.targetTabId!==tabId||!h.conversation||h.conversation===activeConversation||
  !!h.draftReadyAt||!!h.sendingAt||!!h.sendAuthorizedAt||!!h.sentAt;
 // v2.4.41: a failed, never-sent same-tab transfer can be discarded explicitly.
 // The worker (CS3_HANDOFF_CLEAR) still refuses if any Send witness exists.
 const discardControl=el('handoffDiscardFailed');
 if(discardControl)discardControl.hidden=phase!=='failed'||!Number.isInteger(tabId)||
  h.sourceTabId!==tabId||h.conversation!==activeConversation||
  !!h.draftReadyAt||!!h.sendingAt||!!h.sendAuthorizedAt||!!h.sentAt||!!h.sendClickAcknowledgedAt;
 restartControl.textContent=uiText('Review / Restart HANDOFF');
 restartControl.title=uiText('Check whether this transfer is safe to restart. No message is sent by opening review.');
 // A target-page draft belongs to a different context: only a *new explicit*
 // popup click may save it and replace it. Never auto-delete unknown text.
 // The same physical tab may be back on the SOURCE conversation after a
 // failed target draft. It is NOT the fresh-chat target anymore: hide the
 // target-only review control, which otherwise misleads users into clicking it.
 el('handoffResolveDraftConflict').hidden= !['drafting','failed'].includes(phase)||
  activeConversation===h.conversation||
  h.targetTabId!==tabId||h.sourceTabId!==tabId||!!h.draftReadyAt||
  !!h.sendingAt||!!h.sendAuthorizedAt||!!h.sentAt||
  !['composer-already-contains-user-text','prior-handoff-draft-not-proven-safe-to-replace',
    'composer-contains-previous-handoff'].includes(h.draftLastError);
 el('handoffCopy').disabled=!h.prompt;
 if(typeof refreshLiveCount==='function')refreshLiveCount();
}
async function showBlockedHandoff(){
 if(!tabId)return;
 const r=await request('CS3_HANDOFF_BLOCKER_GET');
 blockedHandoffReview=r?.ok?r:null;
 const blocker=r?.blocker;
 const panel=el('handoffBlockerPanel');
 const show=!!blocker&&!activeHandoff;
 // The old review checkbox is a user attestation, not a durable preference.
 // Even a saved transfer ID can be reused by a legacy migration; scope it to
 // the source tab, preparation timestamp and recorded transfer phase as well.
 const reviewIdentity=show&&r.reviewToken?
  [r.reviewToken,blocker.sourceTabId,blocker.originalPreparedAt,blocker.phase,
   blocker.stopReason,blocker.stoppedDuringPhase].join('|'):null;
 if(reviewIdentity!==handoffReviewConfirmationIdentity){
  el('handoffReviewConfirm').checked=false;
  handoffReviewConfirmationIdentity=reviewIdentity;
 }
 fadePanel(panel,show);
 if(!show)return;
 const submitted=blocker.phase==='submitted';
 // A closed tab is history, not another currently-open chat. The precise
 // pre-Send failure is reviewable, but only a deliberate worker-verified
 // Restart can replace the historical record. Do not imply a live duplicate.
 el('handoffBlockerTitle').textContent=uiText(
  blocker.sourceStatus==='closed'?'Previous HANDOFF in a closed tab':
  submitted?'HANDOFF already attempted in another tab':'HANDOFF blocked by another tab');
 el('handoffBlockerDetails').textContent=uiFormat('Previous transfer: {phase} · Source tab: {tab} ({status})',{
  phase:blocker.phase,tab:blocker.sourceTabId,status:blocker.sourceStatus});
 el('handoffBlockerWarning').textContent=r.closedStoppedReviewable?
  uiText('The previous source tab is closed and its stopped transfer has no recorded Send or destination. A NEW HANDOFF can be prepared only after you confirm the previous transfer was not sent. This is not automatic delivery proof; keep the saved backup.'):r.restartableFailed?
  uiText('The old Chrome tab is closed. Its HANDOFF failed while preparing the draft, before any recorded Send attempt. You may explicitly restart from THIS verified original conversation; the old record will be archived.'):
  blocker.manualSelectablePreNavigation?
  uiText('An earlier HANDOFF belongs to another tab, but no navigation or Send was started. To use THIS tab instead, click HANDOFF NOW and confirm. The earlier backup will be preserved.'):
  uiText(submitted?
   (blocker.canOpenPreviousTab?
    'A previous HANDOFF attempted Send in another ChatGPT tab. Open that tab to check whether ChatGPT actually received the message. To prevent duplicates, this tab will not send another HANDOFF automatically.':
    'A previous HANDOFF attempted Send. Delivery is not confirmed. To prevent duplicates, this tab will not send another HANDOFF automatically. Review the previous chat before retrying.'):
   (blocker.failedDraftRestartEligibility?.reason&&blocker.sourceStatus==='closed'?
    uiFormat('Restart is unavailable: {reason}. Previous transfer is preserved; use DEBUG for details.',{reason:blocker.failedDraftRestartEligibility.reason}):
    'The previous HANDOFF cannot be restarted from this tab while its owner or delivery status is uncertain.'));
 // Guide users out of an earlier submitted transfer without implying that
 // 'submitted' proves actual delivery. The checkbox/restart is only offered
 // by the existing engine after the old source tab is closed and verified.
 const guide=el('handoffRecoveryGuide');
 if(guide){
  guide.hidden=!(submitted||r.closedStoppedReviewable);
  guide.textContent=r.closedStoppedReviewable?
   uiText('The earlier tab is closed. Check the saved backup and any destination chat. If you cannot confirm the prior transfer was NOT sent, do not restart. Review the checkbox, then choose Restart HANDOFF.'):!submitted?'':blocker.canOpenPreviousTab?
   uiText('What to do: 1. Open the previous HANDOFF tab and inspect whether the message was sent. If it was, continue there. 2. Only if you confirmed it was NOT sent, preserve any valuable drafts and close that previous tab. 3. Return to the original conversation, reopen Conversation Relay, check the review confirmation and use Restart HANDOFF. If uncertain, do not restart.'):
   (r.reviewable?
    uiText('Previous tab is closed. Only if you verified the HANDOFF was not sent, check the confirmation and select Restart HANDOFF.'):
    uiText('Safe restart is not currently available. Download the backup and verify delivery before any further action.'));
 }
 el('handoffOpenPrevious').hidden=!blocker.canOpenPreviousTab;
 el('handoffOpenPrevious').disabled=!blocker.canOpenPreviousTab;
 const allow=!!(r.reviewable||r.closedStoppedReviewable);
 el('handoffReviewLabel').hidden=!allow;
 el('handoffReviewConfirm').disabled=!allow;
 el('handoffResolve').hidden=!r.reviewable;
 el('handoffResolve').disabled=!r.reviewable||!el('handoffReviewConfirm').checked;
 el('handoffBlockedBackup').disabled=!r.backupAvailable;
 // Do not leave an obsolete button label behind when popup state changes
 // from STOPPED review to a FAILED pre-Send recovery (or vice versa).
 el('handoffRecoverStopped').textContent=uiText(
  r.closedStoppedReviewable?'Restart HANDOFF after review':
  r.restartableFailed?'Review / Restart HANDOFF':'Restart safe HANDOFF');
 if(r.closedStoppedReviewable){
  const confirmationLabel=el('handoffReviewLabel').querySelector('span');
  if(confirmationLabel)confirmationLabel.textContent=uiText('I checked the previous transfer and confirm its HANDOFF message was NOT sent.');
 }
 el('handoffRecoverStopped').hidden=!(r.closedStoppedReviewable||r.restartableFailed||r.restartableStopped); // Failed before Send can use verified manual restart.
 // v2.4.16.52: stale failed pre-Send transfer from a closed tab (outside the 48h
 // restart window). Offer an explicit archive so a NEW HANDOFF can be started.
 const archiveStale=el('handoffArchiveStale');
 if(archiveStale){
  archiveStale.hidden=!r.staleFailedArchivable;archiveStale.disabled=!r.staleFailedArchivable;
  if(r.staleFailedArchivable)el('handoffBlockerWarning').textContent=uiText('This old HANDOFF failed before any Send, and its Chrome tab is closed. It is too old to restart, but it blocks a new HANDOFF. Archive it (a backup is kept) to start a fresh one.');
 }
 el('handoffRecoverStopped').disabled=!(r.restartableFailed||r.restartableStopped)&&(!r.closedStoppedReviewable||!el('handoffReviewConfirm').checked);
}
function renderHandoffSourceNotice(response){
 const node=el('handoffSourceNotice');if(!node)return;
 const d=response?.automaticSourceDecision;
 const show=!response?.handoff&&!response?.blocker&&response?.platformLimitVerified===true&&
  d?.ok===false&&d.duplicateCount>1;
 node.hidden=!show;
 if(!show){node.textContent='';return}
 node.textContent=uiText('This conversation is open in multiple tabs. Automatic HANDOFF waits for the active tab in the focused Chrome window, to avoid moving a different tab. Use HANDOFF NOW explicitly in the intended tab.');
}
// Multiple storage listeners and periodic refreshes can request this same
// expensive view simultaneously, including during startup. Coalesce reads
// without mutating transfer state, Send authorization or saved backups.
let handoffViewFetchInFlight=null;
async function showHandoff(){
 if(handoffViewFetchInFlight)return handoffViewFetchInFlight;
 const job=(async()=>{
  const r=await request('CS3_HANDOFF_GET');activeHandoff=r?.handoff||null;
  renderHandoff();
  await renderDisplacedDraft();
  await renderSavedHandoff();
  await showBlockedHandoff();
  renderHandoffSourceNotice({...r,blocker:blockedHandoffReview?.blocker||null});
  await renderUnboundHandoffNotice();
 })();
 handoffViewFetchInFlight=job;
 try{return await job}
 finally{if(handoffViewFetchInFlight===job)handoffViewFetchInFlight=null}
}
async function handoffAction(type){
 try{
  const r=await request('CS3_HANDOFF_'+type);
  if(!r?.ok){feedback(r?.error||'HANDOFF action failed');return}
  activeHandoff=r.handoff;renderHandoff();
 }catch(e){feedback(uiFormat('HANDOFF action: {reason}',{reason:String(e)}))}
}
el('handoffOpenPrevious').onclick=async()=>{
 const button=el('handoffOpenPrevious');button.disabled=true;
 try{
  const r=await request('CS3_HANDOFF_FOCUS_PREVIOUS');
  if(!r?.ok){feedback(uiFormat('Cannot open the earlier HANDOFF tab: {reason}',{reason:uiText(r?.error||'not available')}));await showBlockedHandoff();return}
  feedback(uiText('Opened the prior HANDOFF tab. Check whether ChatGPT received the message before attempting any restart.'));
 }catch(e){feedback(uiFormat('Unable to focus previous tab: {reason}',{reason:String(e)}))}
 finally{button.disabled=false}
};
el('handoffRecoverStopped').onclick=async()=>{
 const review=blockedHandoffReview;
 if(review?.closedStoppedReviewable){
  if(!review.reviewToken||!el('handoffReviewConfirm').checked)return;
  if(!confirm(uiText('I checked for the previous HANDOFF and confirm it was NOT sent. Start a NEW manual HANDOFF from this conversation? If it was sent, a duplicate may result.')))return;
  const button=el('handoffRecoverStopped');button.disabled=true;
  try{
   const r=await request('CS3_HANDOFF_MANUAL_START',{
    userReviewedPreviousHandoff:true,userConfirmedPreviousNotSent:true});
   if(!r?.ok){feedback(uiFormat('HANDOFF restart blocked: {reason}',{reason:r?.error||'unknown'}));await showBlockedHandoff();return;}
   activeHandoff=r.handoff||null;blockedHandoffReview=null;
   renderHandoff();await showBlockedHandoff();
   feedback(uiText('A new HANDOFF is prepared from this tab after explicit review.'));
  }catch(e){feedback(uiFormat('HANDOFF restart failed: {reason}',{reason:String(e)}))}
  finally{button.disabled=false}
  return;
 }
 if(!(review?.restartableStopped||review?.restartableFailed)||!review.reviewToken)return;
  // Clicking Restart safe HANDOFF is the explicit user instruction for a new,
  // one-time transfer. Do not require a second popup confirmation when the
  // worker has already proven the prior transfer stopped before Send.
  // Submitted/uncertain sends still use the separate review/attestation UI.
 const button=el('handoffRecoverStopped');button.disabled=true;
 try{
  const r=review.restartableFailed?
   await request('CS3_HANDOFF_RECOVER_FAILED_CLOSED',{reviewToken:review.reviewToken,userApproved:true}):
   await request('CS3_HANDOFF_RECOVER_STOPPED',{reviewToken:review.reviewToken,userApproved:true});
  if(!r?.ok){feedback(uiFormat('HANDOFF restart blocked: {reason}',{reason:r?.error||'unknown'}));await showBlockedHandoff();return}
  activeHandoff=r.handoff||null;blockedHandoffReview=null;
  renderHandoff();await showBlockedHandoff();
  feedback(uiText('HANDOFF safely restarted from this tab. Previous backup archived.'));
 }catch(e){feedback(uiFormat('HANDOFF restart failed: {reason}',{reason:String(e)}))}
 finally{button.disabled=false}
};
el('handoffReviewConfirm').onchange=()=>{
 el('handoffResolve').disabled=!blockedHandoffReview?.reviewable||!el('handoffReviewConfirm').checked;
 el('handoffRecoverStopped').disabled=!(blockedHandoffReview?.restartableFailed||blockedHandoffReview?.restartableStopped)&&(!blockedHandoffReview?.closedStoppedReviewable||!el('handoffReviewConfirm').checked);
};
el('handoffBlockedBackup').onclick=async()=>{
 if(!blockedHandoffReview?.reviewToken)return feedback(uiText('The old HANDOFF backup is unavailable.'));
 const r=await request('CS3_HANDOFF_BLOCKER_BACKUP',{reviewToken:blockedHandoffReview.reviewToken});
 if(!r?.ok)return feedback(uiFormat('Backup not available: {reason}',{reason:r?.error||''}));
 const blob=new Blob([r.prompt],{type:'text/plain;charset=utf-8'});
 const u=URL.createObjectURL(blob),a=document.createElement('a');a.href=u;
 a.download='Conversation-Relay-previous-HANDOFF-'+String(r.preparedAt||Date.now())+'.txt';
 document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(u),5000);
 feedback(uiText('Previous HANDOFF backup downloaded.'));
};
el('handoffArchiveStale').onclick=async()=>{
 const review=blockedHandoffReview;
 if(!review?.staleFailedArchivable||!review.reviewToken)return;
 if(!confirm(uiText('Archive the old failed HANDOFF? It failed before any Send and its tab is closed. The old record and its backup are kept in the archive, and you can then start a NEW HANDOFF with HANDOFF NOW.')))return;
 const button=el('handoffArchiveStale');button.disabled=true;
 try{
  const r=await request('CS3_HANDOFF_ARCHIVE_STALE_FAILED',{reviewToken:review.reviewToken,
   acknowledgement:'Archive old failed HANDOFF; no HANDOFF was sent'});
  if(!r?.ok){feedback(uiFormat('HANDOFF review blocked: {reason}',{reason:r?.error||'unknown'}));return}
  blockedHandoffReview=null;
  await showBlockedHandoff();await showHandoff();
  feedback(uiText('Old HANDOFF archived. You can now use HANDOFF NOW.'));
 }catch(e){feedback(uiFormat('HANDOFF review failed: {reason}',{reason:String(e)}))}
 finally{button.disabled=false}
};
el('handoffResolve').onclick=async()=>{
 const review=blockedHandoffReview;
 if(!review?.reviewable||!review.reviewToken||!el('handoffReviewConfirm').checked)return;
 if(!confirm(uiText('Confirm: I inspected the previous new chat, the HANDOFF was NOT sent, and I authorize a NEW automatic HANDOFF. The old record will be archived. A 30-second countdown will start, followed by 15 seconds before Send. If I was mistaken, a duplicate message may be sent.')))return;
 const button=el('handoffResolve');button.disabled=true;
 try{
  const r=await request('CS3_HANDOFF_RESOLVE_REVIEWED',{
   reviewToken:review.reviewToken,
   acknowledgement:'I checked the previous chat and confirmed no HANDOFF was sent'
  });
  if(!r?.ok){feedback(uiFormat('HANDOFF review blocked: {reason}',{reason:r?.error||'unknown'}));return}
  el('handoffReviewConfirm').checked=false;
  activeHandoff=r.handoff;
  blockedHandoffReview=null;
  renderHandoff();await showBlockedHandoff();
  feedback(uiText('Old HANDOFF archived. New HANDOFF scheduled: 30 seconds to open, then 15 seconds to Send.'));
 }catch(e){feedback(uiFormat('HANDOFF review failed: {reason}',{reason:String(e)}))}
 finally{button.disabled=false}
};
el('handoffResumeOriginal').onclick=async()=>{
 const h=activeHandoff;
 if(!h||!confirm(uiText('Return to the original conversation? The previous HANDOFF Send was attempted and its delivery is UNKNOWN. This will NOT repeat that Send or authorize a new continuation. Its Send evidence will be archived; the original ChatGPT conversation may still have a delivery error.')))return;
 const button=el('handoffResumeOriginal');button.disabled=true;
 try{
  const token=typeof h.transferId==='string'&&h.transferId?h.transferId:
   'legacy:'+String(h.preparedAt??'')+':'+String(h.sourceTabId??'')+':'+String(h.sentAt??'');
  const r=await request('CS3_HANDOFF_RESUME_ORIGINAL',{reviewToken:token,
   acknowledgement:'Resume original conversation; do not repeat previous HANDOFF'});
  if(!r?.ok){feedback(uiFormat('Cannot return to original chat: {reason}',{reason:r?.error||'unknown'}));return}
  activeHandoff=null;renderHandoff();await showHandoff();
  feedback(uiText('Original chat released from old HANDOFF. Previous Send is archived and was not retried. Normal continuation still requires its own safety checks.'));
 }catch(e){feedback(uiFormat('Original chat recovery: {reason}',{reason:String(e)}))}
 finally{button.disabled=false}
};
el('handoffDiscardFailed').onclick=async()=>{
 const h=activeHandoff;
 if(!h||h.phase!=='failed')return;
 if(!confirm(uiText('Discard this failed HANDOFF? It failed before any Send was recorded. A backup of the HANDOFF text is kept; you can start a new HANDOFF afterwards. Check the new chat first if you are unsure.')))return;
 const button=el('handoffDiscardFailed');button.disabled=true;
 try{
  // Keep a copy before the durable record is removed. Failure here never blocks the discard.
  try{if(h.prompt)await persistHandoff(h.prompt,h.conversation)}catch(_e){}
  const r=await request('CS3_HANDOFF_CLEAR');
  if(!r?.ok)throw new Error(r?.error||'discard refused');
  activeHandoff=null;renderHandoff();await showHandoff();
  feedback(uiText('Failed HANDOFF discarded. Its text backup was kept. You can use HANDOFF NOW again.'));
 }catch(e){feedback(uiFormat('Cannot discard HANDOFF: {reason}',{reason:String(e)}))}
 finally{button.disabled=false}
};
el('handoffReturnToSource').onclick=async()=>{
 const h=activeHandoff;
 if(!h?.conversation||!/^[0-9a-f-]{36}$/i.test(h.conversation))return;
 if(!confirm(uiText('Return this tab to the original conversation? Nothing is sent. Any text in the current new-chat composer stays only if you do not reload it; copy it first if needed.')))return;
 try{await chrome.tabs.update(tabId,{url:'https://chatgpt.com/c/'+h.conversation})}
 catch(e){feedback(uiFormat('Cannot return to original chat: {reason}',{reason:String(e)}))}
};
el('handoffPause').onclick=()=>handoffAction('PAUSE');
el('handoffResume').onclick=()=>handoffAction('RESUME');
el('handoffNow').onclick=()=>handoffAction('NOW');
el('handoffResolveDraftConflict').onclick=async()=>{
 const button=el('handoffResolveDraftConflict');button.disabled=true;
 try{
  const proof=await request('CS3_HANDOFF_CONFLICT_INSPECT');
  if(!proof?.ok){feedback(uiFormat('Cannot inspect the existing draft: {reason}',{reason:proof?.error||'unknown'}));return;}
  const sourceTitle=(/^Prior conversation title:\s*(.+)$/m.exec(activeHandoff?.prompt||'')||[])[1]||uiText('this conversation');
  const prompt='The new ChatGPT composer already contains '+proof.length+' characters from a different draft ('+proof.kind+').\n\n'+
   'Save the EXACT existing text as a recoverable local draft, replace it with the HANDOFF for "'+sourceTitle+'", then resume the 15-second Send countdown?\n\n'+
   'No existing text will be overwritten unless it is still byte-for-byte unchanged. The copy will be available under Saved displaced draft.';
  if(!confirm(uiText(prompt)))return;
  const r=await request('CS3_HANDOFF_CONFLICT_RESOLVE',{userApproved:true,
   transferId:proof.transferId,fingerprint:proof.fingerprint,length:proof.length});
  if(!r?.ok){feedback(r?.backupSaved?uiFormat('Draft recovery blocked: {reason} (original draft backed up)',{reason:r?.error||'unknown'}):uiFormat('Draft recovery blocked: {reason}',{reason:r?.error||'unknown'}));await renderDisplacedDraft();return;}
  activeHandoff=r.handoff;
  renderHandoff();await renderDisplacedDraft();
  feedback(uiText('Existing draft saved. Correct HANDOFF verified; Send countdown resumed.'));
 }catch(e){feedback(uiFormat('Draft recovery failed: {reason}',{reason:String(e)}));}
 finally{button.disabled=false;}
};
el('handoffCopyDisplaced').onclick=async()=>{
 if(!displacedDraftCache?.prompt)return;
 await copyReportToClipboard(displacedDraftCache.prompt);
 feedback(uiText('Saved displaced draft copied.'));
};
el('handoffDownloadDisplaced').onclick=()=>{
 if(!displacedDraftCache?.prompt)return;
 const a=document.createElement('a');
 a.href=URL.createObjectURL(new Blob([displacedDraftCache.prompt],{type:'text/plain;charset=utf-8'}));
 a.download='Conversation-Relay-displaced-draft-'+displacedDraftCache.savedAt+'.txt';
 document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(a.href),1000);
};
el('handoffRestartFailed').onclick=async()=>{
 // v2.4.52: clicking RESTART HANDOFF always restarts. The click is the user's authorization, so the old popup preflight
 // veto and the worker's proof predicates no longer refuse it. The worker rebuilds a NEW
 // manual transfer from the live source tab (force:true). Only physical blockers remain: no conversation open, an unsent
 // draft/attachment in the composer, ChatGPT still generating, or a STOP that is still active. Nothing is sent here.
 if(!activeHandoff||!['failed','stopped'].includes(activeHandoff.phase)){
  feedback(uiText('There is no failed or stopped HANDOFF to restart in this conversation.'));return;
 }
 const reasons={
  'open-original-conversation':'Open the original conversation before restarting.',
  'source-has-unsent-draft':'The composer contains an unsent draft. It will not be overwritten.',
  'source-has-file-attachment':'The composer contains an unsent file attachment.',
  'source-may-have-unsent-attachment':'The composer may contain an unsent attachment.',
  'source-composer-unavailable':'The ChatGPT composer could not be verified.',
  'source-composer-form-unavailable':'The ChatGPT composer could not be verified.',
  'generation-active':'ChatGPT is still generating a response.',
  'enable-source-tab-first':'Enable Conversation Relay on this tab and resume it before restarting.',
  'source-tab-safety-stop-active':'A Stop is still active on this tab. Press Enable / Resume on this tab first, then restart.',
  'popup-page-identity-unavailable':'The ChatGPT page could not be reached. Reload the tab and try again.',
  'restart-live-source-and-saved-context-unavailable':'The conversation text could not be read from this tab yet. Wait a few seconds and try again.',
  'different-handoff-active-in-tab':'Another HANDOFF is already active in this tab.'
 };
 const explain=code=>{const c=String(code||'unknown'),base=c.split(':')[0];return uiText(reasons[c]||reasons[base]||c)};
 // Failures that are timing/storage hiccups, not decisions: retry them instead of making the user click again.
 const transient=new Set(['popup-page-identity-unavailable','popup-tab-unavailable','restart-page-verification-failed',
  'source-composer-unavailable','source-composer-form-unavailable','verified-source-conversation-required',
  'restart-live-source-and-saved-context-unavailable','source-snapshot-stale-before-save','handoff-changed-during-review',
  'conversation-changed-during-review','handoff-storage-write-failed','unable-to-verify-source-DOM']);
 let preflight=null;
 try{preflight=await request('CS3_HANDOFF_SOURCE_PREFLIGHT')}catch(_e){preflight=null}
 if(preflight&&preflight.ok===false&&preflight.error==='open-a-ChatGPT-conversation'){
  feedback(uiFormat('HANDOFF restart blocked: {reason}',{reason:explain('open-original-conversation')}));return;
 }
 if(preflight?.ok&&preflight.draftPresent){
  feedback(uiFormat('HANDOFF restart blocked: {reason}',{reason:explain('source-has-unsent-draft')}));return;
 }
 const proven=preflight?.ok===true&&(preflight.restartableStoppedManualFocus===true||
  preflight.restartableFailedSameTab===true||preflight.restartableStoppedAutomaticSameTab===true);
 if(!confirm(proven?
  uiText('Restart HANDOFF from the original conversation in this tab? The context will be rebuilt from this tab (old backup preserved), then wait 30 seconds before opening a new chat and 15 seconds before sending. Existing drafts are never overwritten.'):
  uiText('Restart HANDOFF from the original conversation in this tab? Conversation Relay cannot prove that the previous transfer was NOT sent; if it was, a second new chat will be created. The context will be rebuilt from this tab (old backup preserved), then wait 30 seconds before opening a new chat and 15 seconds before sending. Existing drafts are never overwritten.')))return;
 const button=el('handoffRestartFailed');button.disabled=true;
 try{
  let r=null;
  for(let attempt=1;attempt<=3;attempt++){
   r=await request('CS3_HANDOFF_RESTART_FAILED',{force:true,userApproved:true});
   if(r?.ok||!transient.has(String(r?.error||'').split(':')[0]))break;
   await new Promise(done=>setTimeout(done,1200*attempt));
  }
  if(!r?.ok){
   feedback(uiFormat('HANDOFF restart blocked: {reason}',{reason:explain(r?.error)}));return
  }
  activeHandoff=r.handoff;renderHandoff();
  feedback(r.handoff?.forcedRestartPastSendWitness?
   uiText('HANDOFF restarted: opening a new chat in 30 seconds. The previous transfer may already have been sent, so check for a duplicate new chat.'):
   uiText('HANDOFF restarted: opening a new chat in 30 seconds.'));
 }catch(e){feedback(uiFormat('HANDOFF restart blocked: {reason}',{reason:String(e)}))}
 finally{button.disabled=false}
};
el('handoffCopy').onclick=async()=>{
 if(!activeHandoff?.prompt)return;
 try{
  const operation=copyReportToClipboard(activeHandoff.prompt);
  await persistHandoff(activeHandoff.prompt,activeHandoff.conversation);
  const result=await operation;
  feedback(result.verified?'HANDOFF backup copied. Automatic transfer continues unless STOP is clicked.':'HANDOFF copy requested. Paste to confirm; the saved backup is also available as TXT.');
 }catch(e){feedback(uiFormat('Backup failed: {reason}',{reason:String(e)}))}
};
el('handoffRefresh').onclick=async()=>{
 if(!activeHandoff||activeHandoff.source!=='verified-platform-limit-alert')return;
 const b=el('handoffRefresh');b.disabled=true;
 try{const r=await request('CS3_HANDOFF_REFRESH_CONTEXT');
  if(!r?.ok)throw new Error(r?.error||'refresh failed');
  activeHandoff=r.handoff;renderHandoff();feedback(uiFormat('Updated context from {count} visible message blocks. Review it: older messages may not be loaded.',{count:r.turns}));
 }catch(e){feedback(uiFormat('Unable to refresh HANDOFF: {reason}',{reason:String(e)}))}
 finally{b.disabled=false}
};
el('handoffCopySaved').onclick=async()=>{
 const saved=savedHandoffCache||await savedHandoff();if(!saved?.prompt)return feedback('No saved HANDOFF available');
 try{const result=await copyReportToClipboard(saved.prompt);feedback(result.verified?'Saved HANDOFF copied again. Paste it into your new chat.':'HANDOFF copy requested. Paste to confirm; you can also download TXT.')}catch(e){feedback(uiFormat('Could not copy saved HANDOFF: {reason}',{reason:String(e)}))}
};
el('handoffDownloadSaved').onclick=async()=>{
 const saved=savedHandoffCache||await savedHandoff();if(!saved?.prompt)return feedback('No saved HANDOFF available');
 try{const blob=new Blob([saved.prompt],{type:'text/plain;charset=utf-8'});
  const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;
  a.download='Conversation-Relay-HANDOFF-'+new Date(saved.savedAt).toISOString().replace(/[:.]/g,'-')+'.txt';
  document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),5000);
  feedback('Saved HANDOFF downloaded as TXT.');
 }catch(e){feedback(uiFormat('HANDOFF download failed: {reason}',{reason:String(e)}))}
};
el('handoffDismiss').onclick=()=>handoffAction('STOP');
const handoffManualBlockReasons={
 'open-a-ChatGPT-conversation':'Open an existing ChatGPT conversation to transfer.',
 'source-has-unsent-draft':'HANDOFF was not started: an unsent message was found without transfer consent. Reopen HANDOFF NOW and approve its transfer.',
 'source-text-draft-too-long':'HANDOFF was not started: the unsent text exceeds the 6,000 character safe transfer limit. Copy and save it before retrying.',
 'source-text-draft-changed':'HANDOFF was not started: the unsent text changed during verification. Retry to confirm the updated draft.',
 'source-has-file-attachment':'HANDOFF was not started: an unsent attachment is present in ChatGPT. Remove or send it first; no content was changed.',
 'source-may-have-unsent-attachment':'HANDOFF was not started: ChatGPT may have an unsent attachment. Check the composer before trying again; no content was changed.',
 'source-composer-unavailable':'HANDOFF was not started: the ChatGPT message box could not be verified. No navigation occurred.',
 'source-composer-form-unavailable':'HANDOFF was not started: the ChatGPT message form could not be verified. No navigation occurred.',
 'source-composer-not-safe':'HANDOFF was not started: the ChatGPT message box is not verified safe. No navigation occurred.',
 'generation-active':'HANDOFF was not started: ChatGPT is still generating a reply. Wait until it finishes.',
 'existing-handoff-needs-review':'The previous HANDOFF is still active or its delivery cannot be proven safe. Review the previous target chat; use HANDOFF NOW again only after the prior attempt is resolved. No new Send was started.',
 'explicit-failed-handoff-review-required':'Confirm the earlier failed HANDOFF was not sent before authorizing a fresh Restart.',
 'handoff-owned-by-another-tab':'Another tab owns the previous HANDOFF. Check the HANDOFF panel before restarting.',
 'another-handoff-active-in-this-tab':'A HANDOFF is already running in this tab.',
 'no-verifiable-visible-conversation-context':'HANDOFF was not started: no verifiable conversation content was found.',
 'source-conversation-changed':'HANDOFF was not started: the ChatGPT conversation changed. Try again from the intended chat.',
 'unable-to-verify-source-DOM':'HANDOFF was not started: ChatGPT could not be inspected safely. No navigation occurred.'
};
function showManualHandoffNotice(message,kind='error'){
 const node=el('handoffManualNotice');
 if(!node)return;
 node.dataset.kind=kind;
 node.textContent=uiText(message);
 node.hidden=false;
}
function clearManualHandoffNotice(){
 const node=el('handoffManualNotice');
 if(!node)return;
 node.hidden=true;
 node.textContent='';
}
function manualHandoffError(code){
 const explanation=handoffManualBlockReasons[code]||('HANDOFF was not started: '+String(code||'unknown error'));
 showManualHandoffNotice(explanation);
 // Keep the existing diagnostic text channel too; the handoff-local alert is visible without scrolling.
 feedback(explanation);
}
el('handoffManual').onclick=async()=>{
 clearManualHandoffNotice();
 if(!tabId){manualHandoffError('open-a-ChatGPT-conversation');return;}
 const button=el('handoffManual');button.disabled=true;
 try{
  // The main HANDOFF NOW button must not dead-end on a previously stopped
  // transfer owned by a CLOSED tab. Refresh the authoritative blocker first.
  // It may only route to the existing reviewed-restart action, never clear a
  // transfer, override uncertain Send or authorize a new Send by itself.
  const oldReview=await request('CS3_HANDOFF_BLOCKER_GET');
  if(oldReview?.ok&&oldReview.blocker&&(oldReview.closedStoppedReviewable||oldReview.restartableFailed||oldReview.restartableStopped)){
   await showBlockedHandoff();
   if(!(blockedHandoffReview?.closedStoppedReviewable||blockedHandoffReview?.restartableFailed||blockedHandoffReview?.restartableStopped)||!blockedHandoffReview.reviewToken){
    manualHandoffError('handoff-owned-by-another-tab');return;
   }
   if(blockedHandoffReview.closedStoppedReviewable&&!el('handoffReviewConfirm').checked){
    showManualHandoffNotice(uiText('The earlier HANDOFF was stopped in a closed tab. Review the previous transfer and its backup, confirm it was NOT sent using the checkbox below, then press HANDOFF NOW again or Restart HANDOFF after review.'),'warning');
    el('handoffReviewConfirm').focus?.();
    return;
   }
   // This is the already-tested, separately confirmed recovery handler. It
   // revalidates live source, old transfer, non-delivery attestation and DOM.
   await el('handoffRecoverStopped').onclick();
   return;
  }
  if(oldReview?.ok&&oldReview.blocker&&!oldReview.blocker.manualSelectablePreNavigation){
   // A prior destination or possible Send must be inspected first. Do not
   // display the generic new-chat confirmation for a blocked transfer.
   await showBlockedHandoff();
   manualHandoffError('handoff-owned-by-another-tab');
   return;
  }
  // Check before asking for confirmation, even when the tab is OFF.
  // The worker performs exactly the same check AGAIN before scheduling/navigation.
  const preflight=await request('CS3_HANDOFF_SOURCE_PREFLIGHT');
  if(!preflight?.ok){manualHandoffError(preflight?.error||'unable-to-verify-source-DOM');return;}
  const status=await request('CS3_STATE');
  const warning=status?.state?.pending?.claimedAt?
   '\n\n'+uiText('A previous Continue was clicked but not confirmed. Check the latest messages first; the old chat remains accessible through its URL.'):'';
  const draftWarning=preflight.draftPresent?
   '\n\n'+uiFormat('UNSENT DRAFT DETECTED ({count} characters). With your approval its plain text will be copied into the saved HANDOFF backup and included in the new chat prompt. It has NOT been sent in the original chat. Attachments are not transferred. If you edit the draft before navigation, the transfer will stop.',{count:preflight.draftLength}):
   '';
  // A failed, proven pre-Send attempt is a REVIEWED RESTART, not a brand-new
  // manual HANDOFF. Distinguish the confirmation to avoid surprising the user.
  const isSafeRestart=preflight.restartableFailedSameTab===true||
   preflight.restartableStoppedManualFocus===true;
  const isStoppedBeforeNavigation=preflight.restartableStoppedManualFocus===true;
  const message=isStoppedBeforeNavigation?
   'The previous HANDOFF stopped before a confirmed new-chat navigation or Send. Start a NEW, separately authorized HANDOFF from this original conversation, with the normal 30-second and 15-second countdowns? The prior backup will be preserved.':
   isSafeRestart?
   'The previous HANDOFF failed during draft preparation, before any recorded Send. Start a fresh HANDOFF from this original conversation? The previous backup will be preserved and the current composer checked. If a verified, previously unsent Conversation Relay HANDOFF draft remains in the new chat, I authorize backing up its exact text and replacing it with this HANDOFF. Unrelated or changed drafts must NOT be replaced. The normal 30-second and 15-second review periods will apply.':
   'HANDOFF NOW starts a 30-second countdown before opening a new ChatGPT chat in THIS tab. The HANDOFF draft then waits another 15 seconds before sending. The original chat remains accessible in History. Continue?';
  const staleDraftConsent='If ChatGPT restores an OLDER unsent Conversation Relay HANDOFF draft in the new composer (even from a DIFFERENT conversation), I explicitly approve saving its COMPLETE text as a recoverable Saved HANDOFF backup and replacing that exact unchanged draft with this new HANDOFF. Ordinary user drafts, existing attachments, missing source proof and unverified Send attempts remain blocked.';
  if(!confirm(uiText(message)+'\n\n'+uiText(staleDraftConsent)+draftWarning+warning))return;
  const r=await request('CS3_HANDOFF_MANUAL_START',{allowTextDraft:preflight.draftPresent===true,
   sourceDraftFingerprint:preflight.draftFingerprint||null,
   userReviewedPreviousHandoff:isSafeRestart,
   userApprovedPriorDraftReplacement:isSafeRestart,
   // Separate, freshly confirmed consent for a legacy/hydrated same-source
   // target draft even when the old source-side HKEY record is no longer usable.
   userAcknowledgedStaleDraftReplacement:true,
   userApprovedPriorDraftReplacementForNewStart:true});
  if(!r?.ok){
   await showHandoff();
   manualHandoffError(r?.error||'unknown error');
   return;
  }
  activeHandoff=r.handoff||null;
  await showHandoff();
  showManualHandoffNotice(uiText('HANDOFF started. New chat opens after 30 seconds; the draft is then reviewed for 15 seconds before Send.'),'success');
  feedback(uiText('HANDOFF started. New chat opens after 30 seconds; the draft is then reviewed for 15 seconds before Send.'));
 }catch(e){manualHandoffError(String(e));}
 finally{button.disabled=false;}
};

// Countdowns display whole seconds; 1 Hz avoids rewriting large HANDOFF UI
// text four times per second and reduces MutationObserver churn.
setInterval(renderHandoff,1000);
setInterval(async()=>{if(!tabId)return;try{if(activeHandoff){const r=await request('CS3_HANDOFF_STATUS');if(r?.ok){activeHandoff=r.handoff;renderHandoff();}}else if(blockedHandoffReview?.blocker){await showBlockedHandoff()}}catch(_e){}},1100);
setInterval(()=>{if(tabId&&!activeHandoff&&!blockedHandoffReview?.blocker)void showHandoff().catch(()=>{})},4000);
