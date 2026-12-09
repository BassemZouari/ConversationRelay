'use strict';
// Privacy controls deliberately preserve transfer safety fences. A failed or
// uncertain HANDOFF must not be silently reset to a sendable state by cleanup.
const PRIVACY_SAVED_HANDOFF='cs3:lastHandoffCopy';
const PRIVACY_PARKED_HANDOFF='cs3:parked-prior-handoff-drafts-v1';
const PRIVACY_DISPLACED_DRAFTS='cs3:displaced-target-drafts-v1';
const PRIVACY_SAVED_DEBUG='cs3:debugSavedCopy';
const PRIVACY_PINNED_DEBUG='cs3:debugPinnedCopy';
const PRIVACY_CONTENT_FIELDS=['prompt','editorBasePrompt','previousPromptBackup'];
const PRIVACY_FILE_FIELDS=['handoffPromptFile','handoffEvidenceFile','handoffEvidenceFiles','attachmentFiles'];
// An attachment whose text is still stored (cs3SlimHandoffFile keeps only its name, size and hash).
function privacyHasFileBody(h){
 return PRIVACY_FILE_FIELDS.some(k=>(Array.isArray(h[k])?h[k]:[h[k]]).some(f=>
  !!f&&typeof f==='object'&&(typeof f.base64==='string'||typeof f.text==='string')));
}
// The integrity report quotes the start of each observed user message.
function privacyHasIntegrityExcerpts(h){
 return Array.isArray(h?.integrity?.items)&&h.integrity.items.some(x=>typeof x?.excerpt==='string'&&x.excerpt.length);
}
function privacyHasContent(h){
 return PRIVACY_CONTENT_FIELDS.some(k=>typeof h[k]==='string'&&h[k].length)||privacyHasFileBody(h)||privacyHasIntegrityExcerpts(h);
}
function isPrivacyPopup(sender){
 return !sender?.tab && sender?.url===chrome.runtime.getURL('pages/home.html');
}
async function privacyDataSummary(){
 const data=await chrome.storage.local.get([PRIVACY_SAVED_HANDOFF,PRIVACY_PARKED_HANDOFF,PRIVACY_DISPLACED_DRAFTS,PRIVACY_SAVED_DEBUG,PRIVACY_PINNED_DEBUG,HREVIEW_ARCHIVE,HKEY,CS3_HANDOFF_SOURCE_DEBUG_KEY]);
 const workflows=data[HKEY]||{},archives=data[HREVIEW_ARCHIVE]||{};
 const unique=new Map();
 for(const value of Object.values(workflows))if(value?.conversation){
  const key=value.conversation+'|'+String(value.transferId||value.preparedAt||'');
  unique.set(key,value);
 }
 let completed=0,protectedRecords=0;
 for(const h of unique.values()){
  if(!privacyHasContent(h))continue;
  if(h.phase==='submitted'&&!!h.sentAt)completed++;
  else protectedRecords++;
 }
 return {
  savedCopy:!!data[PRIVACY_SAVED_HANDOFF]?.prompt||Array.isArray(data[PRIVACY_PARKED_HANDOFF])&&data[PRIVACY_PARKED_HANDOFF].some(x=>x?.prompt)||
   Array.isArray(data[PRIVACY_DISPLACED_DRAFTS])&&data[PRIVACY_DISPLACED_DRAFTS].some(x=>x?.prompt),
  debugCopy:!!data[PRIVACY_SAVED_DEBUG]||!!data[PRIVACY_PINNED_DEBUG],
  archivedTransfers:Object.values(archives).reduce((n,v)=>n+(Array.isArray(v)?v.length:0),0),
  savedHandoffSourceDiagnostics:Array.isArray(data[CS3_HANDOFF_SOURCE_DEBUG_KEY])?data[CS3_HANDOFF_SOURCE_DEBUG_KEY].length:0,
  completedTransferCopies:completed,
  protectedTransferCopies:protectedRecords,
  betaContextRecords:Object.keys(await chrome.storage.local.get(null)).filter(k=>k.startsWith(CS3_BETA_RECORD_PREFIX)).length,
  chainArchiveConversations:typeof cs3ChainConversationCount==='function'?await cs3ChainConversationCount().catch(()=>null):0,
  storageBytes:typeof chrome.storage.local.getBytesInUse==='function'
   ?await chrome.storage.local.getBytesInUse(null).catch(()=>null):null,
  storageWarningBytes:9*1024*1024
 };
}
async function deleteSavedPrivacyCopies(){
 // Refuse archive writes and new context captures, and let running captures
 // finish, so that nothing writes saved text back after the deletion.
 cs3ChainClearAllDepth++;
 try{
  await Promise.all([...cs3ContextCaptureInFlight.values()].map(p=>Promise.resolve(p).catch(()=>{})));
  return await deleteSavedPrivacyCopiesNow();
 }finally{cs3ChainClearAllDepth--;}
}
async function deleteSavedPrivacyCopiesNow(){return serialized(async()=>{
 const before=await privacyDataSummary();
 const data=await chrome.storage.local.get(HKEY),items=data[HKEY]||{};
 // Only verified submitted transfers are eligible for redaction. Keep every
 // status, transfer ID, source binding and sentAt: these prevent duplicates.
 // Never touch sending, failed, stopped, paused, queued or uncertain transfers.
 let redacted=0;
 for(const h of Object.values(items)){
  if(h?.phase!=='submitted'||!h.sentAt)continue;
  let removed=false;
  for(const field of PRIVACY_CONTENT_FIELDS){
   if(typeof h[field]==='string'&&h[field].length){delete h[field];removed=true;}
  }
  if(privacyHasFileBody(h)){Object.assign(h,cs3SlimHandoffRecord(h,Date.now()));removed=true;}
  if(privacyHasIntegrityExcerpts(h)){
   h.integrity={...h.integrity,items:h.integrity.items.map(({excerpt,...item})=>item)};removed=true;
  }
  if(removed)redacted++;
 }
 // In-memory aliases can reference the same transfer; only serialize once.
 await chrome.storage.local.set({[HKEY]:items});
 const betaSavedKeys=Object.keys(await chrome.storage.local.get(null)).filter(k=>
  k.startsWith(CS3_BETA_RECORD_PREFIX)||k.startsWith(CS3_BETA_PREF_PREFIX)||
  k.startsWith(CS3_BETA_CARRY_PREFIX)||k.startsWith(CS3_BETA_LINEAGE_PREFIX));
 await chrome.storage.local.remove([...betaSavedKeys,PRIVACY_SAVED_HANDOFF,PRIVACY_PARKED_HANDOFF,PRIVACY_DISPLACED_DRAFTS,PRIVACY_SAVED_DEBUG,PRIVACY_PINNED_DEBUG,HREVIEW_ARCHIVE,CS3_NIGHT_KEY,CS3_HANDOFF_SOURCE_DEBUG_KEY]);
 // Full observed messages of every monitored conversation (IndexedDB).
 if(typeof cs3ChainClearAll==='function')await cs3ChainClearAll();
 return {ok:true,before,after:await privacyDataSummary(),
  explanation:'Saved HANDOFF context evidence, saved manual copy, saved DEBUG copy, previous HANDOFF source diagnostics, archived transfers and completed HANDOFF prompt bodies erased. Active, stopped, failed or uncertain transfers retain their context for safe recovery and duplicate-send protection. Workflow status and counters were not reset.'};
});}

runtime.onMessage.addListener((msg,sender,sendResponse)=>{if(!msg?.type?.startsWith('CS3_'))return;incoming(msg,sender).then(sendResponse,e=>sendResponse({ok:false,error:String(e)}));return true});
// Conversation Relay does not observe ChatGPT usage. Remove the inherited
// usage history once on install/update (data minimization). Never touches
// automation, COUNT, scheduled sends or HANDOFF records.
chrome.runtime.onInstalled.addListener(details=>{
 if(!['install','update'].includes(details.reason))return;
 void chrome.storage.local.remove('cs3_usage_pulse_v1').catch(e=>log('usage data cleanup failed',String(e)));
});
// Reconcile restored Chrome tabs even when the popup is never opened.
// New tabs remain OFF until the user explicitly enables them.
async function reconcileRestoredTabs(onlyMissing=false){
 await legacyMigrationReady;
 let open=[];
 try{open=await chrome.tabs.query({url:'https://chatgpt.com/*'})}catch(e){log('tab scan unavailable',String(e));return}
 const oldStates=await read(SKEY,{});
 for(const tab of open){
  if(!Number.isInteger(tab.id))continue;
  try{await ensureBadge(tab.id);
   // A prior Send can finish creating its conversation before the worker wakes.
   // Observational only; never restores a generic home tab automatically.
   if(conversationFromUrl(tab.url))void cs3ObserveSubmittedDestination(tab.id,tab.url).catch(e=>log('restored destination observation failed',tab.id,String(e)));
   if(isFreshChatUrl(tab.url)){
    if(await recoverInterruptedHandoffHomepage(tab))continue;
    await recoverNavigationRaceDraft(tab.id);continue;
   }
   if(!conversationFromUrl(tab.url))continue;
   const s=await cs3LightTabEnabled(tab.id);if(!s)continue;
   if(s.enabled&&!s.handoff&&(!onlyMissing||!oldStates[String(tab.id)]?.enabled))await ping(tab.id);
  }catch(e){log('tab restore failed',tab.id,String(e))}
 }
}
// Housekeeping only removes old reviewed-transfer archive entries. It never
// clears the canonical Handoff/send ledger or activates a tab.
void serialized(trimReviewedArchive).catch(e=>log('archive size maintenance failed',String(e)));
void reconcileRestoredTabs().catch(e=>log('initial tab reconciliation failed',String(e)));
void chrome.alarms.create('cs3-watch',{periodInMinutes:0.5}).catch(e=>log('watch alarm registration failed',String(e)));
void chrome.alarms.create('cs3-handoff-watch',{periodInMinutes:0.5}).catch(e=>log('handoff alarm registration failed',String(e)));
(async()=>{const entries=await read(HKEY,{});for(const [conv,h] of Object.entries(entries))if(conv===h?.conversation){if(await stopInactiveAutomaticHandoff(h))continue;const ready=await normalizeHandoff(h);if(ready)scheduleHandoff(ready)}})().catch(e=>log('handoff startup',String(e)));
// Chrome MV3 may suspend/restart its service worker while Chrome APIs are
// pending. An async event listener that rejects reports an unhandled promise
// (often as "No SW") and skips all remaining tabs in the sweep. Run the alarm
// from a synchronous listener, isolate each tab/transfer, and let the NEXT
// periodic alarm retry observation. Never replay Send or bypass durable fences.
async function cs3RunLifecycleAlarm(alarm){
 if(alarm.name==='cs3-handoff-watch'){
  const items=await read(HKEY,{});
  for(const [conv,h] of Object.entries(items)){
   if(conv!==h?.conversation)continue;
   try{
    if(['wait-foreground','wait-open','wait-send','drafting'].includes(h.phase))
     await advanceHandoff(conv);
   }catch(e){
    // Only report. Keep the transfer and its one-use Send authorization intact.
    log('handoff alarm advance failed',conv,String(e));
   }
   try{
    const latest=(await read(HKEY,{}))[conv]||h;
    scheduleHandoff(latest);
   }catch(e){log('handoff alarm scheduling failed',conv,String(e));}
   try{
    if(['submitted','sending'].includes(h.phase)&&Number.isInteger(h.targetTabId)&&
       Number.isFinite(h.sendAuthorizedAt||h.sentAt)&&
       Date.now()-Number(h.sendAuthorizedAt||h.sentAt)<CS3_HANDOFF_PASSIVE_RECEIPT_WINDOW_MS&&
       Date.now()>=Number(h.sendAuthorizedAt||h.sentAt))
     void cs3BoundedSubmittedDestinationTabGet(h.targetTabId)
      .then(t=>cs3ObserveSubmittedDestination(h.targetTabId,t.url))
      .catch(e=>log('handoff alarm destination observation failed',conv,String(e)));
   }catch(e){log('handoff alarm destination setup failed',conv,String(e));}
  }
  return;
 }
 if(alarm.name!=='cs3-watch')return;
 // v2.4.46: wake the content check BEFORE any storage work. The sweep below
 // awaits the serialized storage lane (up to minutes when it is congested), so
 // a hidden/throttled tab could wait that long for its next check. CS3_CHECK
 // only re-runs the content check(); the worker still owns every claim, fence
 // and Send authorization, so this cannot send or bypass anything.
 try{
  const wakeTabs=await chrome.tabs.query({url:'https://chatgpt.com/*'});
  for(const t of wakeTabs){
   if(!Number.isInteger(t.id))continue;
   void chrome.tabs.sendMessage(t.id,{type:'CS3_WAKE'},{frameId:0}).catch(()=>{});
  }
 }catch(e){log('alarm content wake failed',String(e));}
 await reconcileRestoredTabs(true).catch(e=>log('periodic tab reconciliation failed',String(e)));
 const all=await read(SKEY,{});
 // A failed tab lookup must not discard any saved state or authorize a Send.
 let liveIds=null;
 try{liveIds=new Set((await chrome.tabs.query({}))
  .filter(t=>Number.isInteger(t.id)).map(t=>t.id));}
 catch(e){log('live tab scan unavailable',String(e));}
 if(liveIds){
  await Promise.all(Object.keys(all).map(async key=>{
   const id=Number(key);
   if(!Number.isInteger(id)||liveIds.has(id))return;
   try{await pruneClosedTab(id)}catch(e){log('closed tab cleanup failed',id,String(e));}
  }));
 }
 await Promise.all(Object.entries(all).map(async([key,tab])=>{
  const id=Number(key);if(!Number.isInteger(id))return;
  if(liveIds&&!liveIds.has(id))return;
  if(!tab?.enabled)return; // OFF is never an automatic recovery candidate.
  try{
   await recoverTerminalHandoff(id);
   await ping(id);
  }catch(e){
   // Isolate a transient worker/content error to this tab; continue others.
   // No state mutation or retry of an uncertain Send is authorized here.
   log('periodic enabled tab check failed',id,String(e));
  }
 }));
}
chrome.alarms.onAlarm.addListener(alarm=>{
 if(alarm.name!=='cs3-handoff-watch'&&alarm.name!=='cs3-watch')return;
 if(alarm.name==='cs3-watch')cs3StartBackgroundWake();
 void cs3RunLifecycleAlarm(alarm).catch(e=>log('lifecycle alarm failed',alarm.name,String(e)));
});
// v2.4.47: a tab that is hidden or not focused (another tab, another window, another app) used to depend on its OWN
// page timers, which Chrome clamps to 1/s and, after ~5 min hidden, to about 1/min. The worker is not throttled, and a
// message delivery to the content script does not use a page timer, so the worker now nudges every such tab every 2 s.
// CS3_WAKE only re-runs the content check(): claim, fences, STOP and Send authorization stay in the worker exactly as
// before. The foreground tab of the focused window is skipped (its own timers are not throttled), tabs that never
// reported ENABLED are ignored by the content, and the pump stops itself after ~30 s with no enabled tab (the 30 s
// cs3-watch alarm restarts it). Extension API calls reset the worker idle timer, so the worker stays alive while it runs.
const CS3_BG_WAKE_MS=2000,CS3_BG_WAKE_IDLE_STOP=15,CS3_BG_WAKE_REPAIR_MS=15000;
let cs3BgWakeTimer=null,cs3BgWakeBusy=false,cs3BgWakeIdleRounds=0;
// v2.4.48: a tab whose page-side monitor is GONE (extension reload, worker restart, 'tab-inactive' shutdown, SPA
// navigation) answers CS3_WAKE with "Receiving end does not exist". Before, that only counted as "idle" and the monitor
// was re-injected by the 30 s alarm (behind a congested storage lane) or when the user opened the popup. Now the pump
// asks the existing, serialized ensureContent() path (via ping) to repair it, at most once per 15 s per tab. ping() only
// injects for tabs that are ENABLED, so OFF tabs are untouched and nothing here can claim, click or send.
const cs3BgWakeRepairAt=new Map();
// v2.4.55: last content stage per tab (what the page-side check() reported through CS3_WAKE) with the time it last CHANGED.
// Feeds the night trace (contentStage / contentStageSinceMs) and the stall self-heal below.
const cs3ContentStageByTab=new Map(),cs3StallReinjectAt=new Map();
const CS3_STALL_FP_MS=2*60*1000,CS3_STALL_REINJECT_MS=4*60*1000,CS3_STALL_REINJECT_COOLDOWN_MS=5*60*1000;
// Stages that are a legitimate idle wait (or a user-owned state): never treated as a stall.
const CS3_STALL_IDLE_STAGES=new Set(['current-reply-already-processed','awaiting-new-reply-after-recovery',
 'generation-active','terminal-generation-grace','terminal-answer-stabilizing','manual-draft-temporary-hold','composer-not-empty',
 'manual-submit-wait-for-new-turn','unanswered-user-waiting','no-conversation','no-last-message','last-message-not-assistant']);
function cs3ContentStageOf(tabId){
 const row=cs3ContentStageByTab.get(tabId);
 return row?{stage:row.stage,sinceMs:Math.max(0,Date.now()-row.since),detail:row.detail||''}:null;
}
// Pure decision: may a stalled tab be re-injected? Never for a claimed pending (those keep their own fences).
function cs3StallReinjectEligible(s,stage,now){
 if(!s||!s.enabled||s.paused||s.handoff||s.securityHold||s.sendSafetyBlock)return false;
 const p=s.pending;
 if(p&&(p.claimedAt||p.phase==='clicked'))return false;
 if(/^(?:security-|handoff-|terminal-error|unanswered-)/.test(stage))return false;
 if(stage==='countdown-scheduled')return !(p&&Number(p.dueAt)>now);
 return !CS3_STALL_IDLE_STAGES.has(stage);
}
async function cs3StallSelfHeal(id,row,now){
 const stalledMs=now-row.since;
 if(stalledMs<CS3_STALL_FP_MS)return;
 const s=await tabState(id);
 const fp=[s?.count,s?.pending?.phase||'',s?.pending?.claimToken||'',s?.pending?.signature||'',s?.lastDone||''].join('|');
 if(row.fp===undefined||row.fp===null){row.fp=fp;return}
 if(row.fp!==fp){row.fp=fp;row.since=now;return}
 if(stalledMs<CS3_STALL_REINJECT_MS||now-(cs3StallReinjectAt.get(id)||0)<CS3_STALL_REINJECT_COOLDOWN_MS)return;
 if(!cs3StallReinjectEligible(s,row.stage,now))return;
 cs3StallReinjectAt.set(id,now);
 void cs3NightAppend({kind:'stall-reinject',tabId:id,stage:row.stage,stalledMs});
 row.since=now;row.fp=null;
 void ensureContent(id,{force:true}).catch(e=>log('stall re-injection failed',id,String(e)));
}
async function cs3BackgroundWakePump(){
 if(cs3BgWakeBusy)return;cs3BgWakeBusy=true;
 try{
  const [tabs,wins]=await Promise.all([chrome.tabs.query({url:'https://chatgpt.com/*'}),
   chrome.windows.getAll().catch(()=>[])]);
  const focusedWindows=new Set(wins.filter(w=>w.focused===true).map(w=>w.id));
  const sends=[];
  for(const t of tabs){
   if(!Number.isInteger(t.id)||t.discarded===true)continue;
   // The foreground tab of the focused window is not throttled, so it is only PROBED (no extra check()); the probe
   // still detects a missing monitor and counts an enabled foreground tab as activity (keeps the pump running).
   const foreground=t.active===true&&focusedWindows.has(t.windowId);
   sends.push(chrome.tabs.sendMessage(t.id,{type:'CS3_WAKE',probe:foreground},{frameId:0})
    .then(r=>({eligible:r?.wake===true,id:t.id,stage:typeof r?.stage==='string'?r.stage:null,detail:typeof r?.detail==='string'?r.detail:''}),
     ()=>({eligible:false,missing:true,id:t.id,url:t.url,discarded:t.status==='unloaded'})));
  }
  const results=await Promise.all(sends);
  const now=Date.now();
  for(const r of results){
   if(r.eligible&&r.stage!==null){
    const prev=cs3ContentStageByTab.get(r.id);
    if(!prev||prev.stage!==r.stage){cs3ContentStageByTab.set(r.id,{stage:r.stage,since:now,detail:r.detail})}
    else{prev.detail=r.detail;await cs3StallSelfHeal(r.id,prev,now).catch(e=>log('stall self-heal failed',r.id,String(e)))}
   }else if(r.missing)cs3ContentStageByTab.delete(r.id);
   if(!r.missing||r.discarded||!conversationFromUrl(r.url))continue;
   if(now-(cs3BgWakeRepairAt.get(r.id)||0)<CS3_BG_WAKE_REPAIR_MS)continue;
   cs3BgWakeRepairAt.set(r.id,now);
   void ping(r.id).catch(e=>log('background wake repair failed',r.id,String(e)));
  }
  for(const id of Array.from(cs3BgWakeRepairAt.keys()))
   if(now-cs3BgWakeRepairAt.get(id)>10*60*1000)cs3BgWakeRepairAt.delete(id);
  // Count rounds in which NO tab is enabled. Foreground enabled tabs now count too.
  cs3BgWakeIdleRounds=results.some(r=>r.eligible)?0:cs3BgWakeIdleRounds+1;
  if(cs3BgWakeIdleRounds>=CS3_BG_WAKE_IDLE_STOP&&cs3BgWakeTimer){clearInterval(cs3BgWakeTimer);cs3BgWakeTimer=null}
 }catch(e){log('background wake pump failed',String(e))}
 finally{cs3BgWakeBusy=false}
}
function cs3StartBackgroundWake(){
 cs3BgWakeIdleRounds=0;
 if(cs3BgWakeTimer)return;
 // v2.4.56: vm test harnesses that load the worker without timers must not crash at module load.
 if(typeof setInterval!=='function')return;
 cs3BgWakeTimer=setInterval(()=>{void cs3BackgroundWakePump()},CS3_BG_WAKE_MS);
}
cs3StartBackgroundWake();
// Foreground changes and handoff creation are wakeups, not prerequisites:
// the 30s worker timer and 30s alarm also resume a uniquely bound background
// source. Calls are coalesced by advanceHandoff() per conversation.
async function resumeForegroundTransfers(){
 const entries=await read(HKEY,{});
 for(const [conv,h] of Object.entries(entries)){
  if(conv!==h?.conversation||h.phase!=='wait-foreground')continue;
  await advanceHandoff(conv);
 }
 // Old stopped-before-navigation records can be recovered with a fresh
 // verified platform snapshot instead of requiring Restart in the popup.
 const focused=(await chrome.windows.getAll().catch(()=>[])).filter(w=>w.focused);
 if(focused.length!==1)return;
 const tabs=await chrome.tabs.query({active:true,windowId:focused[0].id}).catch(()=>[]);
 for(const tab of tabs){
  if(!Number.isInteger(tab.id)||!conversationFromUrl(tab.url))continue;
  await recoverTerminalHandoff(tab.id);
 }
}
// Live popup attention can become valid *after* Chrome entered wait-foreground.
// An onActivated event may not fire when the extension popup steals focus.
// Resume only the exact saved source transfer, throttled and coalesced.
const popupForegroundRetryAt=new Map();
const popupForegroundRetryInFlight=new Map();
function tryResumePopupForegroundHandoff(tabId){
 if(popupForegroundRetryInFlight.has(tabId))return;
 const now=Date.now();
 if(now-(popupForegroundRetryAt.get(tabId)||0)<4000)return;
 popupForegroundRetryAt.set(tabId,now);
 const run=(async()=>{
  const tab=await chrome.tabs.get(tabId).catch(()=>null);
  if(!tab?.active||!conversationFromUrl(tab.url)||!currentHandoffPopupProof(tabId,tab.windowId))return;
  const conv=conversationFromUrl(tab.url);
  const h=(await read(HKEY,{}))[conv];
  if(h?.sourceTabId!==tabId||h.phase!=='wait-foreground')return;
  // The existing foreground checker, session binding, consent, fresh platform
  // banner and composer checks are all still required before navigation.
  await maybeResumeWaitingHandoffOnTick(h);
 })().catch(e=>log('popup foreground resume',String(e))).finally(()=>{
  if(popupForegroundRetryInFlight.get(tabId)===run)popupForegroundRetryInFlight.delete(tabId);
 });
 popupForegroundRetryInFlight.set(tabId,run);
}
// A popup opened on the source tab can legitimately own foreground attention.
// The session proof vanishes on popup close, expires within 2.5 seconds, and
// never overrides an explicitly focused different Chrome window.
chrome.runtime.onConnect.addListener(port=>{
 if(port.name!=='cs3-handoff-popup-presence'||port.sender?.id!==chrome.runtime.id||
    !String(port.sender?.url||'').endsWith('/pages/home.html'))return;
 const token={};let boundTabId=null;
 port.onMessage.addListener(message=>{
  if(!message||!Number.isInteger(message.tabId)||!Number.isInteger(message.windowId))return;
  if(boundTabId!==null&&boundTabId!==message.tabId)return;
  boundTabId=message.tabId;
  activeHandoffPopups.set(boundTabId,{token,windowId:message.windowId,seenAt:Date.now()});
  void tryResumePopupForegroundHandoff(boundTabId);
 });
 port.onDisconnect.addListener(()=>{
  if(boundTabId!==null&&activeHandoffPopups.get(boundTabId)?.token===token)
   activeHandoffPopups.delete(boundTabId);
 });
});
chrome.tabs.onActivated.addListener(()=>{void resumeForegroundTransfers().catch(e=>log('handoff tab activation',String(e)))});
chrome.windows.onFocusChanged.addListener(()=>{void resumeForegroundTransfers().catch(e=>log('handoff window focus',String(e)))});
chrome.tabs.onRemoved.addListener(id=>{
 // Idempotent with the periodic sweep. Lost onRemoved events are reconciled
 // without touching COUNT, user preferences, or durable HANDOFF outcomes.
 pruneClosedTab(id).catch(e=>log('tab cleanup failed',String(e)));
});

chrome.tabs.onUpdated.addListener((id,info,tab)=>{
 // A normal ChatGPT SPA navigation may update only the URL, not load status.
 // Capture a post-HANDOFF /c/<id> URL only while a recent submitted transfer
 // from this exact physical tab exists; no navigation or authorization.
 if(info.url&&conversationFromUrl(info.url))void cs3ObserveSubmittedDestination(id,info.url).catch(e=>log('updated destination observation failed',id,String(e)));
 // Observe Temporary Chat navigation without recording its URL or claiming
 // whether Chrome, ChatGPT, the user or this extension initiated it.
 if(info.url&&isTemporaryChatUrl(info.url))
  void cs3NightAppend({kind:'temporary-chat-navigation',tabId:id,stage:'temporary-chat-observed'});
 if(info.status!=='complete'||!tab.url?.startsWith('https://chatgpt.com/'))return;
 ensureBadge(id).catch(e=>log('badge reconnect failed',id,String(e)));
 cs3LightTabEnabled(id).then(s=>{if(s?.enabled)return ping(id)}).catch(()=>{});
 (async()=>{
  if(isFreshChatUrl(tab.url)){
   if(await recoverInterruptedHandoffHomepage(tab))return;
   await recoverNavigationRaceDraft(id);
  }
  const h=await lookupHandoff(id);if(!h)return;
  if(await stopInactiveAutomaticHandoff(h))return;
  if(!['stopped','failed','submitted'].includes(h.phase))await installHandoffAgent(id);
  if(h.targetTabId===id&&h.phase==='drafting')await placeHandoffDraft(h.conversation);
 })().catch(e=>log('handoff tab loaded',String(e)));
});
