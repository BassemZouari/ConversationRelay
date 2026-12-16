'use strict';
const DEFAULTS = Object.freeze({phrase:'Continue',delayMs:5000,maxContinues:50,unlimited:false});
// Resolve a blank TEXT only at SEND time; preserve the user's blank setting
// and every explicitly configured nonblank phrase verbatim in persistent state.
const continuationText=phrase=>typeof phrase==='string'&&phrase.trim()?phrase:'Continue';
const PHRASE_DRAFT_PREFIX='cs3:phrase-draft:';
const phraseDraftKey=id=>PHRASE_DRAFT_PREFIX+id;
// Settings are per tab while tabs are alive, but the most recently edited
// settings for a conversation survive a Chrome restart which changes tab IDs.
// Only settings cross this boundary: NEVER Enable/Pause, pending claims or Send.
const CONVERSATION_SETTINGS_PREFIX='cs3:conversation-settings:';
const conversationSettingsKey=conv=>CONVERSATION_SETTINGS_PREFIX+conv;
function usableSettingsRecord(record){
 if(!record||typeof record!=='object'||!record.settings||typeof record.settings!=='object')return false;
 const s=record.settings;
 return typeof (record.phrase??s.phrase)==='string'&&
  Number.isInteger(s.maxContinues)&&s.maxContinues>=1&&s.maxContinues<=10000&&
  Number.isSafeInteger(s.delayMs)&&s.delayMs>=1000&&s.delayMs<=86400000&&
  typeof s.unlimited==='boolean';
}
function savedSettingsRecord(settings,at=Date.now()){
 const s=normalizedSettings(settings);
 return {settings:{phrase:s.phrase,delayMs:s.delayMs,maxContinues:s.maxContinues,unlimited:s.unlimited},
  phrase:s.phrase,at:Number.isFinite(at)&&at>=0?at:Date.now()};
}
// Never restore from a live second tab: those tabs deliberately have independent
// settings. A closed historical tab is a one-time migration fallback for v1.0.57.
// A historical tab is safe to import settings from ONLY after Chrome proves
// that it has closed. Old code treated *any* tabs.get error as "closed", and
// an unresolved read could hold the canonical storage lane indefinitely.
// This is READ-ONLY: never expire a canonical write or release a Send fence.
async function cs3HistoricalTabDefinitelyClosed(id,timeoutMs=2500){
 let timer=null;
 try{
  return await Promise.race([
   Promise.resolve().then(()=>chrome.tabs.get(id)).then(
    ()=>false,
    error=>/no tab with id|tab not found|no such tab/i.test(String(error?.message||error))
   ),
   new Promise(resolve=>{timer=setTimeout(()=>resolve(false),timeoutMs)})
  ]);
 }finally{if(timer!==null)clearTimeout(timer)}
}
async function conversationSettingsRecord(id,conv,all,ledger){
 if(!conv)return null;
 const persistent=await read(conversationSettingsKey(conv),null);
 const ledgerSaved=ledger?.settingsSnapshot;
 const candidates=[persistent,ledgerSaved].filter(usableSettingsRecord);
 if(candidates.length){
  candidates.sort((a,b)=>(Number(b.at)||0)-(Number(a.at)||0));
  return candidates[0];
 }
 const historical=Object.entries(all||{}).filter(([tabKey,row])=>{
  if(tabKey===String(id)||legacyConversation(row)!==conv||!row?.settings)return false;
  return Number.isInteger(Number(tabKey));
 });
 // The historical rows are independent. Check tab existence in parallel, not
 // one unbounded Chrome tabs.get after another inside the exclusive write lane.
 // A timeout, permission error, or unreadable result is NOT proof of closure.
 const checked=await Promise.all(historical.map(async([tabKey,row])=>{
  const priorId=Number(tabKey);
  if(!await cs3HistoricalTabDefinitelyClosed(priorId))return null;
  const oldDraft=await read(phraseDraftKey(priorId),null);
  const rec=usableSettingsRecord(oldDraft)?oldDraft:savedSettingsRecord(row.settings,0);
  return usableSettingsRecord(rec)?rec:null;
 }));
 const closed=checked.filter(Boolean);
 // Prefer a uniquely newest user-input journal when several historical
 // versions of the same tab/chat survived a crash. No invented recency.
 const newest=Math.max(0,...closed.map(row=>Number(row.at)||0));
 const latest=closed.filter(row=>(Number(row.at)||0)===newest);
 if(latest.length&&latest.every(row=>JSON.stringify(row.settings)===JSON.stringify(latest[0].settings)))
  return latest[0];
 return null;
}

// One small, per-physical-tab durable journal covers *all* editable automation
// controls. The field journal is intentionally distinct from the canonical
// ledger (COUNT/HANDOFF/Send fences). An old popup/worker full-form response
// may not roll back a control that the user changed more recently.
function applyPhraseDraft(state,record){
 if(!record||typeof record!=='object')return state;
 const candidate=record.settings;
 const safe={};
 if(candidate&&typeof candidate==='object'){
  if(Number.isSafeInteger(candidate.delayMs)&&candidate.delayMs>=1000&&candidate.delayMs<=86400000)
   safe.delayMs=candidate.delayMs;
  if(Number.isInteger(candidate.maxContinues)&&candidate.maxContinues>=1&&candidate.maxContinues<=10000)
   safe.maxContinues=candidate.maxContinues;
  if(typeof candidate.unlimited==='boolean')safe.unlimited=candidate.unlimited;
 }
 if(typeof record.phrase==='string')safe.phrase=record.phrase; // Keep blank in storage; resolve to Continue only when sending.
 state.settings=normalizedSettings({...state.settings,...safe});
 return state;
}
const SKEY='cs3:tabs', DKEY='cs3:defaults', HKEY='cs3:handoff', CKEY='cs3:conversations', HSESSION='cs3:handoff-session-bindings';
const HREVIEW_ARCHIVE='cs3:handoff-reviewed-history';
// Reviewed-transfer history is diagnostic only; never consult it to authorize Send.
// Keep it bounded without ever pruning canonical Handoff or conversation ledgers.
const HREVIEW_ARCHIVE_MAX_BYTES=768*1024;
// Conservative headroom: Chrome's default storage.local quota is 10 MiB.
// Fail closed before preparing NEW context if local storage cannot safely grow.
const HANDOFF_NEW_CONTEXT_LIMIT_BYTES=9*1024*1024;
// The opt-in unlimitedStorage manifest permission lifts Chrome's default
// 10 MiB local-storage quota. Keep a separate bounded application safety
// budget: this is NOT Chrome's limit and cannot authorize a failed write.
const HANDOFF_UNLIMITED_STORAGE_SAFETY_BUDGET_BYTES=64*1024*1024;
function cs3HasUnlimitedStorage(){
 try{return chrome.runtime?.getManifest?.()?.permissions?.includes('unlimitedStorage')===true}
 catch(_e){return false}
}
const NAVIGATION_AUDIT='cs3:extension-navigation-audit';
const runtime = chrome.runtime;
const HANDOFF_OPEN_MS=30000;
const HANDOFF_SEND_MS=15000;
// Manual HANDOFF is a one-shot foreground action, not unattended permission.
const MANUAL_HANDOFF_NAV_CONSENT_MS=90000;
const MANUAL_HANDOFF_SEND_CONSENT_MS=300000;
const HANDOFF_AGENT='src/content/generated/handoff-agent.js';
const BADGE_SCRIPT='src/content/status-badge.js';
const BADGE_BLOCKER_SCRIPT='src/content/modules/00-badge-blocker.js';
const BADGE_COMPOSER_SCRIPT='src/content/modules/00a-badge-composer.js';
// Every programmatic re-injection must load the shared notice renderer BEFORE its consumers.
// The manifest does this for fresh page loads; restored/existing tabs need the same order.
const NOTICE_CONTROLS_SCRIPT='src/content/notice-controls.js';
const NOTICE_CONTROLS_CSS='src/content/notice-controls.css';
const GRAPHIC_TOOLTIP_SCRIPT='src/shared/graphic-tooltips.js';
// Language-neutral bootstrap; the selected locale is injected on demand.
// One canonical file per language, no preloaded English or Hebrew dictionary.
const LOCALE_SCRIPTS=['src/shared/i18n/runtime.js'];
const LAZY_LOCALE_FILES=Object.freeze({"en":"src/shared/i18n/en.js","he":"src/shared/i18n/he.js","de":"src/shared/i18n/de.js","ru":"src/shared/i18n/ru.js","es":"src/shared/i18n/es.js","fr":"src/shared/i18n/fr.js","it":"src/shared/i18n/it.js","pl":"src/shared/i18n/pl.js","th":"src/shared/i18n/th.js","pt_BR":"src/shared/i18n/pt_BR.js","id":"src/shared/i18n/id.js","tr":"src/shared/i18n/tr.js","vi":"src/shared/i18n/vi.js","zh_CN":"src/shared/i18n/zh_CN.js","zh_TW":"src/shared/i18n/zh_TW.js","hi":"src/shared/i18n/hi.js","ja":"src/shared/i18n/ja.js","ko":"src/shared/i18n/ko.js","ar":"src/shared/i18n/ar.js","fa":"src/shared/i18n/fa.js"});
const UI_LABELS_SCRIPT='src/shared/chatgpt-ui/labels.js';
const TEACH_SCRIPT='src/content/label-teacher.js';
// Fail-closed STOP/Disable intent is visible synchronously to this worker,
// before the durable storage write begins. Session storage carries the intent
// across an MV3 service-worker restart when storage.local is unavailable.
// A full browser restart clears storage.session; STOP cannot be acknowledged
// as successful unless the canonical local OFF/Handoff state was persisted.
const EMERGENCY_STOP_PREFIX='cs3:emergency-stop:';
const emergencyStopTabs=new Set();
// User control requests are ordered per physical tab. STOP/Disable places a
// synchronous veto before entering the queue; stale Enable/Resume requests
// must never lift that veto after a more recent STOP.
const tabStopInFlight=new Map();
const tabControlIntentNumbers=new Map();
// In-memory, immediate veto on new Send authorizations while an explicit Pause
// is waiting for its durable commit. Only an acknowledged Resume/Enable lifts it.
const userPausePendingTabs=new Set();
// Controls are numbered from one counter, in the order they are made: a
// shortcut at its keypress (13-shortcuts.js), anything else when it reaches
// the worker (controlOrder in 05-monitor-and-message-entry.js). A Start's or
// Resume's intent keeps its number, so one made earlier never becomes the
// latest, whichever passes its page check first. A Stop takes the next
// number when it applies (no order): it always wins over a Start or Resume
// still in progress, as in 0.3.0. No clock is involved.
let tabControlOrder=0;
function nextControlOrder(){return ++tabControlOrder}
function nextTabControlIntent(id,order=nextControlOrder()){
 if(order>(tabControlIntentNumbers.get(id)||0))tabControlIntentNumbers.set(id,order);
 return order;
}
// A keypress or popup click reserves its number when it is made, noting when
// (wall clock, and monotonic for a Start's page-read bound) and, for a popup
// click, the tab's pause epoch then. The control sent afterwards names that
// number (pressOrder); the popup also returns the reservation's random token,
// since numbers restart with the worker. The worker refuses a number it did
// not reserve: one reserved before a worker restart cannot be ordered against
// what came since.
const controlReservations=new Map();
function reserveControl(tabId){
 const mono=performance.now();
 for(const [k,r] of controlReservations)if(mono-r.mono>300000)controlReservations.delete(k);
 const order=nextControlOrder();
 controlReservations.set(order,{at:Date.now(),mono,token:crypto.randomUUID(),
  ...(Number.isInteger(tabId)?{tabId,epoch:typeof tabPauseEpoch!=='undefined'?tabPauseEpoch.get(tabId)||0:0}:{})});
 return order;
}
function isLatestTabControlIntent(id,token){return tabControlIntentNumbers.get(id)===token}
function supersededControl(){return {ok:false,error:'superseded-by-newer-user-control'}}
// STOP/Disable must never queue behind a delayed badge repair or page probe.
// Later Enable/Resume waits for STOP persistence before it can lift the veto.
// The control number of each tab's latest Stop or Disable
// (06-user-controls-and-settings.js), and of the latest Pause all press: a
// Start made before it does not use its Start grant
// (07-continuation-claims.js).
// Numbers belong to one worker run, so a Start grant is used only in the
// run that granted it (RELAY_WORKER_RUN).
const tabStopOrders=new Map(),RELAY_WORKER_RUN=crypto.randomUUID();
let relayPauseAllOrder=0;
function urgentTabStop(id,reason){
 tabStopOrders.set(id,tabControlIntentNumbers.get(id)||0);
 requestEmergencyStop(id);
 const previous=tabStopInFlight.get(id);
 const work=(async()=>{
  if(previous)await previous.catch(()=>{});
  return stopDurablyOrHold(id,reason);
 })();
 tabStopInFlight.set(id,work);
 void work.then(()=>{if(tabStopInFlight.get(id)===work)tabStopInFlight.delete(id)},
  ()=>{if(tabStopInFlight.get(id)===work)tabStopInFlight.delete(id)});
 return work;
}
async function awaitEarlierStop(id){
 const pending=tabStopInFlight.get(id);
 if(pending)await pending.catch(()=>{});
}
function requestEmergencyStop(id){emergencyStopTabs.add(id);}
async function persistEmergencyStop(id){
 try{await chrome.storage.session.set({[EMERGENCY_STOP_PREFIX+id]:true});return true}
 catch(e){log('emergency stop session backup unavailable',String(e));return false}
}
async function emergencyStopped(id){
 if(!Number.isInteger(id))return false;
 if(emergencyStopTabs.has(id))return true;
 try{return (await chrome.storage.session.get(EMERGENCY_STOP_PREFIX+id))[EMERGENCY_STOP_PREFIX+id]===true}
 catch(e){log('emergency stop status unavailable; block send',String(e));return true}
}
async function releaseEmergencyStop(id,expectedControlIntent=null){
 // A newer STOP may arrive while a prior Enable/Resume is awaiting storage.
 // In that case the older command must never clear the newer STOP's in-memory veto.
 if(expectedControlIntent!==null&&!isLatestTabControlIntent(id,expectedControlIntent))return false;
 const key=EMERGENCY_STOP_PREFIX+id;
 if(typeof chrome.storage.session.remove==='function')await chrome.storage.session.remove(key);
 else await chrome.storage.session.set({[key]:false});
 if(expectedControlIntent!==null&&!isLatestTabControlIntent(id,expectedControlIntent))return false;
 emergencyStopTabs.delete(id);
 return true;
}
async function stopDurablyOrHold(id,reason){
 requestEmergencyStop(id);
 await cancelScheduledResumeAt(id,'Stopped or disabled by user').catch(e=>log('resume-at cancellation',String(e))); 
 const sessionBacked=await persistEmergencyStop(id);
 try{
  const s=await change(id,x=>({...x,enabled:false,paused:false,securityHold:false,
   securityManualPause:false,securityHoldSince:0,
   // Record durable explicit STOP independently of the latest Enable/Resume.
   // A manual HANDOFF begun before this STOP must never regain consent
   // merely because the user later enabled Auto Continue again.
   lastExplicitStopAt:Date.now(),
   pending:x.pending?.claimedAt?x.pending:null}),reason);
  const h=await lookupHandoff(id);
  if(h?.sourceTabId===id&&!['submitted','sending','stopped'].includes(h.phase))
   await controlHandoff(h.conversation,'STOP',{stopReason:reason==='user-stopped'?'explicit-user-stop':'tab-disabled'});
  await releaseConversationOwner(id);
  try{await cs3SendBoundTabMessage(id,{type:'CS3_SHUTDOWN'})}catch(_e){}
  // Canonical persistent state is safe even if a session-store cleanup fails:
  // leave the more restrictive emergency latch active in that case.
  try{await releaseEmergencyStop(id)}catch(e){
   return {ok:false,error:'Stop stored, but emergency safety hold could not be cleared; restart or explicitly enable later',state:{...s,enabled:false}};
  }
  void ensureBadge(id).catch(e=>log('badge repair after stop',String(e)));
  // Return the post-stop Handoff status, not the stale pre-Handoff snapshot.
  let effective=s;
  try{effective=await tabState(id)}catch(e){log('stop state refresh failed',String(e))}
  return {ok:true,state:{...effective,enabled:false}};
 }catch(e){
  // Attempt page-side shutdown even if the storage commit or Handoff stop failed.
  try{await cs3SendBoundTabMessage(id,{type:'CS3_SHUTDOWN'})}catch(_e){}
  return {ok:false,error:'STOP not durably confirmed; automatic activity blocked in this worker'+
   (sessionBacked?' and for this browser session':' (session backup unavailable)')+
   '. Do not assume STOP survives a browser restart. '+String(e).slice(0,180),
   stopSafetyHold:true};
 }
}
const badgeReconnectInFlight=new Map();
const HANDOFF_DRAFT_MAX_WAIT_MS=90000;
const handoffDraftInFlight=new Map();
// Prevent overlapping delivery paths in a single MV3 worker lifetime.
// A separate persistent authorization fence below survives worker restarts.
const handoffSendInFlight=new Map();
const SECURITY_RETRY_WAIT_MS=30000; // one ordinary in-place Retry, not CAPTCHA solving
const DELIVERY_SECOND_RETRY_WAIT_MS=30000; // allow a verified second ordinary Retry only after this delay
// Read the installed manifest, never compare against a version left in source code.
const CONTENT_VERSION=chrome.runtime.getManifest().version;
const reconnectInFlight=new Map();
let exactDraftClaimSequence=0;
let deliveryRetryClaimSequence=0;
const log=(...a)=>console.info('[Conversation Relay v3]',...a);
// v2.4.27: DEBUG-only per-key I/O timing (storageQueueProbe.ioStats). The v2.4.26 DEBUG showed 'tab-state-repair'
// jobs of ~2.8 s each but not WHICH step is slow (11 MB cs3:handoff read? 221 KB cs3:conversations write? tab lookup?).
// Pure measurement: no behaviour change, bounded to 24 keys, metadata only.
function cs3NoteIo(kind,key,started,extra){
 try{
  const ms=Math.max(0,Date.now()-started),map=(storageQueueDiagnostics.ioStats=storageQueueDiagnostics.ioStats||{});
  const name=kind+':'+(typeof cs3RedactStorageKey==='function'?cs3RedactStorageKey(key):String(key).slice(0,60));
  if(!map[name]&&Object.keys(map).length>=24)return;
  const row=map[name]=map[name]||{n:0,totalMs:0,maxMs:0,over1s:0,last:0};
  row.n++;row.totalMs+=ms;row.last=ms;if(ms>row.maxMs)row.maxMs=ms;if(ms>=1000)row.over1s++;
  if(extra)Object.assign(row,extra);
 }catch(_e){}
}
// v2.4.41: DEBUG from v2.4.41 showed read:cs3:handoff n=324,941 (129,630 s of worker time, 23,051 reads over 1 s) and a
// 165 s storage-queue wait: the ~6.4 MB cs3:handoff record is re-read from chrome.storage on every tab-state-repair,
// heartbeat and Auto Continue step, which also slows every small key behind it (cs3:resume-at ~800 ms per read) and
// makes the popup hang on "Checking the current tab". cs3:handoff is written only ~40 times in the same period.
// This is a READ-THROUGH cache for exactly that key with fail-closed invalidation:
//  - every chrome.storage.local.set/remove/clear that is issued from this worker invalidates it synchronously at the
//    call AND again when the write settles (so a read-modify-write lane never sees its own stale data);
//  - chrome.storage.onChanged invalidates it for writes made by any other extension context;
//  - a generation counter prevents a read that overlapped a write from being cached;
//  - hard TTL of 30 s; every hit returns a structuredClone, so callers may mutate their copy freely;
//  - if the write hooks cannot be installed the cache stays OFF and behaviour is exactly as in v2.4.40.
let cs3HkeyReadCache=null,cs3HkeyReadGeneration=0,cs3HkeyCacheEnabled=false;
function cs3InvalidateHkeyCache(){cs3HkeyReadCache=null;cs3HkeyReadGeneration++}
(function cs3InstallHkeyCacheHooks(){
 try{
  const area=chrome.storage.local;
  const touchesHkey=(arg)=>{
   if(arg==null)return true;
   if(typeof arg==='string')return arg===HKEY;
   if(Array.isArray(arg))return arg.includes(HKEY);
   return typeof arg==='object'&&Object.prototype.hasOwnProperty.call(arg,HKEY);
  };
  const wrap=(name,always)=>{
   const original=area[name];
   if(typeof original!=='function')throw new Error('missing storage method '+name);
   const bound=original.bind(area);
   area[name]=function(...args){
    const hit=always||touchesHkey(args[0]);
    if(hit)cs3InvalidateHkeyCache();
    let result;
    try{result=bound(...args)}catch(e){if(hit)cs3InvalidateHkeyCache();throw e}
    if(hit&&result&&typeof result.then==='function')
     return result.then(v=>{cs3InvalidateHkeyCache();return v},e=>{cs3InvalidateHkeyCache();throw e});
    return result;
   };
   if(area[name]===original)throw new Error('storage method not writable '+name);
  };
  wrap('set',false);wrap('remove',false);wrap('clear',true);
  chrome.storage.onChanged.addListener((changes,areaName)=>{
   if(areaName==='local'&&changes&&Object.prototype.hasOwnProperty.call(changes,HKEY))cs3InvalidateHkeyCache();
  });
  cs3HkeyCacheEnabled=true;
 }catch(_e){cs3HkeyCacheEnabled=false;cs3InvalidateHkeyCache()}
})();
async function read(key,fallback){const t0=Date.now();let cacheHit=false;try{
 if(key===HKEY&&cs3HkeyCacheEnabled){
  const cached=cs3HkeyReadCache;
  // v2.4.52: 30 s made EVERY Continue claim after a short idle pay a cold 4-30 s read of the multi-MB cs3:handoff key
  // (DEBUG: claim round trip 18 s, 'recover' alone 11.5 s). The cache is invalidated on every local write to HKEY
  // (set/remove/clear wrappers + storage.onChanged), so a longer lifetime cannot serve stale data.
  if(cached&&t0-cached.at<10*60000){
   cacheHit=true;cs3NoteIo('cache','handoff-read-hit',t0);
   return cached.value===undefined?fallback:(structuredClone(cached.value)??fallback);
  }
  const generation=cs3HkeyReadGeneration;
  const v=await (typeof cs3BoundedStorageGet==='function'?cs3BoundedStorageGet(key,'canonical-read'):chrome.storage.local.get(key));
  // The cache keeps its own pristine object; the caller gets an independent copy (it may mutate it).
  if(generation===cs3HkeyReadGeneration)cs3HkeyReadCache={at:Date.now(),value:v[key]};
  return v[key]===undefined?fallback:(structuredClone(v[key])??fallback);
 }
 const v=await (typeof cs3BoundedStorageGet==='function'?cs3BoundedStorageGet(key,'canonical-read'):chrome.storage.local.get(key));return v[key]??fallback}finally{if(!cacheHit)cs3NoteIo('read',key,t0)}}
async function write(key,value){const t0=Date.now();try{await chrome.storage.local.set({[key]:value})}finally{cs3NoteIo('write',key,t0)}}
// Upgrade only the old built-in phrase; preserve every user-customized phrase.
function normalizedSettings(candidate){
 const saved=candidate&&typeof candidate==='object'?candidate:{};
 const merged={...DEFAULTS,...saved};
 // Never migrate a text value based on its spelling: 'המשך..' is valid user text.
 return merged;
}
async function settings(){return normalizedSettings(await read(DKEY,{}))}
// The tab owns UI controls and a pending *local* send; the conversation owns
// durable progress. A Chrome restart changes tab IDs even when the URL survives.
// Serialize read/modify/write transactions in the single MV3 worker: racing
// observations from two tabs must never claim the same conversation at once.
// All canonical ledger changes still share ONE sequential write lane.
// Countdown observations are not Send authorizations. Under multi-tab load,
// allow up to two observations ahead of queued general transactions, without
// interrupting an active transaction or changing FIFO order in either lane.
// This improves scheduling latency while preserving the original atomic
// STOP / clicked-Send / HANDOFF storage fences and preventing starvation.
const storageNormalJobs=[],storageObservationJobs=[];
const storageQueueDiagnostics={normalQueued:0,observationQueued:0,active:false,
 activeKind:null,activeMs:0,normalCompleted:0,observationCompleted:0,
 maxNormalWaitMs:0,maxObservationWaitMs:0,maxTransactionMs:0,
 lastObservationWaitMs:0,lastObservationTransactionMs:0,
 maxNormalQueued:0,queueSourceSamples:[],activeLabel:null,lastTransactionMs:0,slowTransactions:[],
 observationNoopWritesAvoided:0,observationTabsOnlyWrites:0,observationLedgersOnlyWrites:0,observationDualKeyWrites:0,observationUnchangedWritesAvoided:0,changeNoopWritesAvoided:0,
 canonicalTabsOnlyWrites:0,canonicalLedgersOnlyWrites:0,canonicalDualKeyWrites:0,
 tabStateTabsOnlyWrites:0,tabStateLedgersOnlyWrites:0,tabStateDualKeyWrites:0,tabStateNoopWritesAvoided:0,
 ownerLookupTimeouts:0,ownerLookupErrors:0,ownerClaimRecentNoopWritesAvoided:0,
 oldSourceTabLookupTimeouts:0,oldSourceTabLookupErrors:0,
 handoffSelectionLookupTimeouts:0,handoffSelectionLookupErrors:0,
 handoffAdvanceTabLookupTimeouts:0,handoffAdvanceTabLookupErrors:0,
 handoffAdvanceTelemetryTimeouts:0,handoffAdvanceTelemetryErrors:0,
 handoffDraftTargetTabLookupTimeouts:0,handoffDraftTargetTabLookupErrors:0,
 handoffDestinationTabLookupTimeouts:0,handoffDestinationTabLookupErrors:0,
 observationSourceLookupTimeouts:0,observationSourceLookupErrors:0,
 changeSourceTimeouts:0,changeSourceErrors:0,changeSourceCommitRejections:0,
 fastStateSourceRejections:0,tabStateSourceRejections:0,
 storageReadTimeouts:0,storageReadErrors:0,storageReadMaxMs:0,
 lastStorageReadTimeoutLabel:null,lastStorageReadTimeoutAt:0,
 automaticRequestsDeniedDuringStall:0,
 errorContinueLedgerOnlyWrites:0,errorContinueDualKeyWrites:0,
 settingsTabsOnlyWrites:0,settingsLedgerOnlyWrites:0,settingsDualKeyWrites:0,
 settingsNoopWritesAvoided:0,settingsHandoffRevivalWrites:0,
 quarantineLedgerOnlyWrites:0,closedTabRecoveryLedgerOnlyWrites:0,
 closedTabRecoveryDualKeyWrites:0};
let storageDrainStarted=false,storagePriorityStreak=0,storageActiveSince=0;
// A pending Chrome local-storage WRITE has no safe cancellation/timeout:
// its late commit could invalidate STOP, click authorization, or HANDOFF state.
// Detect a suspected stalled transaction without releasing the exclusive lock.
const CS3_STORAGE_QUEUE_STALL_SUSPECT_MS=12000;
function scheduleSerialized(fn,observation=false,label='unlabeled'){
 const safeLabel=typeof label==='string'?label.replace(/[^a-z0-9-]/gi,'').slice(0,48):'unlabeled';
 // Automatic continuation attempts must fail CLOSED once a prior transaction
 // has stalled: do not build an unbounded backlog of stale Send requests.
 // Ordinary controls (especially STOP and Pause) are NEVER rejected here.
 if(observation&&safeLabel.startsWith('auto-continue-')&&storageActiveSince&&
    Date.now()-storageActiveSince>=CS3_STORAGE_QUEUE_STALL_SUSPECT_MS){
  storageQueueDiagnostics.automaticRequestsDeniedDuringStall++;
  const error=new Error('CS3_STORAGE_QUEUE_STALLED');
  error.code='CS3_STORAGE_QUEUE_STALLED';
  return Promise.reject(error);
 }
 // v2.4.18: do not pile an optional ownership heartbeat onto a stalled lane (its only
 // caller already catches and retries in 25s). STOP/Pause/claims are never shed.
 if(!observation&&safeLabel==='owner-heartbeat'&&storageActiveSince&&
    Date.now()-storageActiveSince>=CS3_STORAGE_QUEUE_STALL_SUSPECT_MS){
  storageQueueDiagnostics.heartbeatsShedDuringStall=(storageQueueDiagnostics.heartbeatsShedDuringStall||0)+1;
  const error=new Error('CS3_STORAGE_QUEUE_STALLED');error.code='CS3_STORAGE_QUEUE_STALLED';
  return Promise.reject(error);
 }
 return new Promise((resolve,reject)=>{
  (observation?storageObservationJobs:storageNormalJobs).push({fn,resolve,reject,enqueuedAt:Date.now(),label:safeLabel});
  storageQueueDiagnostics.normalQueued=storageNormalJobs.length;
  storageQueueDiagnostics.observationQueued=storageObservationJobs.length;
  if(!observation){
   const depth=storageNormalJobs.length;
   storageQueueDiagnostics.maxNormalQueued=Math.max(storageQueueDiagnostics.maxNormalQueued,depth);
   // Sample only at powers of two, never for each message. Store no prompts.
   if(depth>=16&&(depth&(depth-1))===0){
    const origin=(new Error().stack||'').split('\n').slice(3,6)
     .map(x=>x.trim().replace(/^at /,'').split('(').at(-1).replace(/\)?$/,'')).join(' | ').slice(0,320);
    storageQueueDiagnostics.queueSourceSamples.push({depth,at:Date.now(),origin});
    storageQueueDiagnostics.queueSourceSamples=storageQueueDiagnostics.queueSourceSamples.slice(-8);
   }
  }
  if(!storageDrainStarted){storageDrainStarted=true;void Promise.resolve().then(drainSerialized);}
 });
}
// v2.4.16.53 — HANDOFF send quiet window. A transaction already running on the
// exclusive lane cannot be pre-empted, and the optional 'tab-state-repair' /
// 'owner-heartbeat' jobs were measured at 2.7-5.3s. When one of them started just
// before the 15s countdown ended it held the wait-send -> sending write (and the
// click arming writes) so the badge sat on "0 sec" for seconds. Only those two
// background labels are held back, only inside a bounded window around the
// countdown end, and only their START is delayed: nothing is dropped or reordered
// relative to other jobs, and STOP / Pause / Send fences are never deferred.
const CS3_QUIET_DEFERRABLE_LABELS=new Set(['tab-state-repair','owner-heartbeat']);
const CS3_QUIET_LEAD_MS=6000,CS3_QUIET_TAIL_MS=12000;
let cs3HandoffQuietWindow=null,storageDeferWakeTimer=null;
function cs3SetHandoffQuietWindow(dueAt,transferId){
 if(!Number.isFinite(dueAt))return;
 cs3HandoffQuietWindow={from:dueAt-CS3_QUIET_LEAD_MS,until:dueAt+CS3_QUIET_TAIL_MS,transferId:transferId||null};
}
function cs3ClearHandoffQuietWindow(transferId){
 if(!cs3HandoffQuietWindow)return;
 if(transferId&&cs3HandoffQuietWindow.transferId&&cs3HandoffQuietWindow.transferId!==transferId)return;
 cs3HandoffQuietWindow=null;
 if(storageDeferWakeTimer){clearTimeout(storageDeferWakeTimer);storageDeferWakeTimer=null;}
 cs3KickStorageDrain();
}
function cs3StorageJobDeferred(job,now){
 const w=cs3HandoffQuietWindow;
 return !!w&&now>=w.from&&now<w.until&&CS3_QUIET_DEFERRABLE_LABELS.has(job.label);
}
function cs3StorageHasRunnable(){
 if(storageObservationJobs.length)return true;
 const now=Date.now();
 return storageNormalJobs.some(j=>!cs3StorageJobDeferred(j,now));
}
function cs3KickStorageDrain(){
 if(storageDrainStarted||!cs3StorageHasRunnable())return;
 storageDrainStarted=true;void Promise.resolve().then(drainSerialized);
}
function cs3ArmStorageDeferWake(){
 const w=cs3HandoffQuietWindow;
 // Always re-arm from the CURRENT window: a timer left over from an earlier
 // transfer must never decide when a newly deferred job is released.
 if(storageDeferWakeTimer){clearTimeout(storageDeferWakeTimer);storageDeferWakeTimer=null;}
 if(!w||!storageNormalJobs.length)return;
 const wait=Math.max(50,Math.min(CS3_QUIET_LEAD_MS+CS3_QUIET_TAIL_MS,w.until-Date.now()));
 storageDeferWakeTimer=setTimeout(()=>{
  storageDeferWakeTimer=null;
  if(cs3HandoffQuietWindow&&Date.now()>=cs3HandoffQuietWindow.until)cs3HandoffQuietWindow=null;
  if(storageNormalJobs.length||storageObservationJobs.length)cs3KickStorageDrain();
  if(!storageDrainStarted&&storageNormalJobs.length&&!cs3StorageHasRunnable())cs3ArmStorageDeferWake();
 },wait);
}
async function drainSerialized(){
 try{
  while(cs3StorageHasRunnable()){
   const urgent=storageObservationJobs.length>0 &&
    (storagePriorityStreak<2||!storageNormalJobs.some(j=>!cs3StorageJobDeferred(j,Date.now())));
   let job;
   if(urgent)job=storageObservationJobs.shift();
   else{
    const nowPick=Date.now();
    // v2.4.17.3: with a backlog, optional background jobs (tab-state-repair,
    // owner-heartbeat) must not sit in front of Continue claims, send fences,
    // STOP/Pause or pre-click recovery. Only when the lane is backed up, and a
    // background job that has waited >20s is served in its normal turn so it
    // can never starve. Order among all other jobs is unchanged (FIFO).
    let pickIndex=-1;
    if(storageNormalJobs.length>=6){
     pickIndex=storageNormalJobs.findIndex(j=>!cs3StorageJobDeferred(j,nowPick)&&
      (!CS3_QUIET_DEFERRABLE_LABELS.has(j.label)||nowPick-j.enqueuedAt>20000));
     if(pickIndex>=0&&CS3_QUIET_DEFERRABLE_LABELS.has(storageNormalJobs[pickIndex].label)===false)storageQueueDiagnostics.criticalJobsPrioritized=(storageQueueDiagnostics.criticalJobsPrioritized||0)+1;
    }
    if(pickIndex<0)pickIndex=storageNormalJobs.findIndex(j=>!cs3StorageJobDeferred(j,nowPick));
    // The quiet window may open between the runnable check and this pick.
    if(pickIndex<0)continue;
    job=storageNormalJobs.splice(pickIndex,1)[0];
   }
   if(urgent)storagePriorityStreak++;else storagePriorityStreak=0;
   storageQueueDiagnostics.normalQueued=storageNormalJobs.length;
   storageQueueDiagnostics.observationQueued=storageObservationJobs.length;
   const waited=Math.max(0,Date.now()-job.enqueuedAt);
   if(urgent){
    storageQueueDiagnostics.lastObservationWaitMs=waited;
    storageQueueDiagnostics.maxObservationWaitMs=Math.max(storageQueueDiagnostics.maxObservationWaitMs,waited);
   }else storageQueueDiagnostics.maxNormalWaitMs=Math.max(storageQueueDiagnostics.maxNormalWaitMs,waited);
   storageQueueDiagnostics.active=true;
   storageQueueDiagnostics.activeKind=urgent?'observation':'normal';
   storageQueueDiagnostics.activeLabel=job.label;
   storageActiveSince=Date.now();
   try{job.resolve(await job.fn())}catch(e){job.reject(e)}finally{
    const duration=Math.max(0,Date.now()-storageActiveSince);
    storageQueueDiagnostics.maxTransactionMs=Math.max(storageQueueDiagnostics.maxTransactionMs,duration);
    storageQueueDiagnostics.lastTransactionMs=duration;
    if(duration>=2500){
     storageQueueDiagnostics.slowTransactions.push({label:job.label,kind:urgent?'observation':'normal',durationMs:duration,waitMs:waited,at:Date.now()});
     storageQueueDiagnostics.slowTransactions=storageQueueDiagnostics.slowTransactions.slice(-12);
    }
    // v2.4.18: per-label timing so DEBUG shows WHICH job type owns the lane.
    {const js=storageQueueDiagnostics.jobStats||(storageQueueDiagnostics.jobStats={});
     const k=js[job.label]||(Object.keys(js).length<40?(js[job.label]={n:0,totalMs:0,maxMs:0,totalWaitMs:0,maxWaitMs:0}):null);
     if(k){k.n++;k.totalMs+=duration;k.maxMs=Math.max(k.maxMs,duration);k.totalWaitMs+=waited;k.maxWaitMs=Math.max(k.maxWaitMs,waited);}}
    if(urgent){storageQueueDiagnostics.observationCompleted++;
     storageQueueDiagnostics.lastObservationTransactionMs=duration;
    }else storageQueueDiagnostics.normalCompleted++;
    storageQueueDiagnostics.active=false;storageQueueDiagnostics.activeKind=null;storageQueueDiagnostics.activeLabel=null;
    storageActiveSince=0;
   }
  }
 }finally{
  storageDrainStarted=false;
  // Future enqueues cannot be lost between the last loop check and cleanup.
  if(cs3StorageHasRunnable()){
   storageDrainStarted=true;void Promise.resolve().then(drainSerialized);
  }else if(storageNormalJobs.length)cs3ArmStorageDeferWake();
 }
}
function serialized(fn,label){return scheduleSerialized(fn,false,label)}
function serializedObservation(fn,label){return scheduleSerialized(fn,true,label)}
function storageQueueProbe(){
 const activeMs=storageActiveSince?Math.max(0,Date.now()-storageActiveSince):0;
 return {...storageQueueDiagnostics,activeMs,
  stalled:!!storageActiveSince&&activeMs>=CS3_STORAGE_QUEUE_STALL_SUSPECT_MS,
  stallSuspectAfterMs:CS3_STORAGE_QUEUE_STALL_SUSPECT_MS,
  // No conclusion about Chrome's eventual durable commit is possible here.
  writeCommitOutcome:'not-determined-by-queue-probe',
  normalQueued:storageNormalJobs.length,observationQueued:storageObservationJobs.length,
  breakdown:cs3LastStorageBreakdown,breakdownAgeMs:cs3LastStorageBreakdown?Date.now()-cs3LastStorageBreakdown.at:null};
}
// v2.4.18: READ-ONLY storage breakdown for DEBUG (never takes the lane, never writes).
// Keys are redacted (uuid / numeric ids) to keep the report metadata-only.
let cs3LastStorageBreakdown=null,cs3StorageBreakdownInFlight=null;
function cs3RedactStorageKey(key){
 return String(key).replace(/[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}/gi,'<uuid>').replace(/\d{3,}/g,'<n>').slice(0,80);
}
async function cs3StorageBreakdown(deadlineMs=5000){
 if(cs3StorageBreakdownInFlight)return cs3StorageBreakdownInFlight;
 const run=(async()=>{
  const started=Date.now(),out={at:started,ok:false};
  const left=()=>deadlineMs-(Date.now()-started);
  try{
   const t0=Date.now();
   const keys=typeof chrome.storage.local.getKeys==='function'?await chrome.storage.local.getKeys():null;
   out.getKeysMs=Date.now()-t0;
   if(!keys){out.error='getKeys-unavailable';return out}
   out.keyCount=keys.length;
   const rows=[];let truncated=false;
   for(let i=0;i<keys.length;i+=40){
    if(left()<=0){truncated=true;break}
    const chunk=keys.slice(i,i+40);
    const sizes=await Promise.race([
     Promise.all(chunk.map(k=>chrome.storage.local.getBytesInUse(k).catch(()=>-1))),
     new Promise(r=>setTimeout(()=>r(null),Math.max(50,left())))]);
    if(!sizes){truncated=true;break}
    chunk.forEach((k,j)=>rows.push([k,sizes[j]]));
   }
   const groups={};
   for(const [k,b] of rows){
    const g=cs3RedactStorageKey(k).replace(/(<uuid>|<n>).*$/,'$1');
    const e=groups[g]||(groups[g]={keys:0,sizeBytes:0});e.keys++;e.sizeBytes+=Math.max(0,b);
   }
   rows.sort((a,b)=>b[1]-a[1]);
   out.measuredKeys=rows.length;out.truncated=truncated;
   out.totalBytesMeasured=rows.reduce((n,[,b])=>n+Math.max(0,b),0);
   out.top=rows.slice(0,15).map(([k,b])=>({key:cs3RedactStorageKey(k),sizeBytes:b}));
   out.groups=Object.entries(groups).sort((a,b)=>b[1].sizeBytes-a[1].sizeBytes).slice(0,20).map(([g,v])=>({group:g,...v}));
   // Latency of a plain read (no lane, no write) shows whether Chrome storage itself is slow.
   const t1=Date.now();await chrome.storage.local.get('cs3:__latency-probe__');out.smallReadMs=Date.now()-t1;
   try{const t2=Date.now();out.sessionBytes=await chrome.storage.session.getBytesInUse(null);out.sessionReadMs=Date.now()-t2}catch(_e){}
   out.ok=true;out.elapsedMs=Date.now()-started;
  }catch(e){out.error=String(e).slice(0,150);}
  cs3LastStorageBreakdown=out;return out;
 })();
 cs3StorageBreakdownInFlight=run;
 void run.finally(()=>{if(cs3StorageBreakdownInFlight===run)cs3StorageBreakdownInFlight=null});
 return run;
}

// The status query stays zero-storage-work; the breakdown is refreshed independently
// (read-only, outside the lane) shortly after worker start and every 10 minutes, so a
// PARTIAL DEBUG taken during a stall still carries storage-size evidence.
try{
 if(typeof setTimeout==='function'&&typeof chrome!=='undefined'&&chrome.storage?.local){
  const refresh=()=>{void cs3StorageBreakdown().catch(()=>{})};
  setTimeout(refresh,15000);
  if(typeof setInterval==='function')setInterval(refresh,600000);
 }
}catch(_e){}
// A storage GET is read-only: unlike a pending SET, it cannot commit a late
// durable mutation. Bound canonical reads so one missing Chrome response cannot
// monopolize the shared queue indefinitely. On timeout REJECT (never return an
// empty/default snapshot): no ownership, countdown or Send is authorized.
// IMPORTANT: NEVER race storage.local.set/remove/clear with this deadline.
const CS3_STORAGE_READ_DEADLINE_MS=8000;
async function cs3BoundedStorageGet(keys,label='canonical-read',timeoutMs=CS3_STORAGE_READ_DEADLINE_MS){
 const started=Date.now(),safeLabel=typeof label==='string'?
  label.replace(/[^a-z0-9-]/gi,'').slice(0,48):'canonical-read';
 let timer=null;
 try{
  const result=await Promise.race([
   Promise.resolve().then(()=>chrome.storage.local.get(keys)).then(
    value=>({kind:'ok',value}),error=>({kind:'error',error})),
   new Promise(resolve=>{timer=setTimeout(()=>resolve({kind:'timeout'}),timeoutMs)})
  ]);
  storageQueueDiagnostics.storageReadMaxMs=Math.max(
   storageQueueDiagnostics.storageReadMaxMs,Math.max(0,Date.now()-started));
  if(result.kind==='ok')return result.value;
  if(result.kind==='timeout'){
   storageQueueDiagnostics.storageReadTimeouts++;
   storageQueueDiagnostics.lastStorageReadTimeoutLabel=safeLabel;
   storageQueueDiagnostics.lastStorageReadTimeoutAt=Date.now();
   const error=new Error('CS3_STORAGE_READ_TIMEOUT');
   error.code='CS3_STORAGE_READ_TIMEOUT';
   throw error;
  }
  storageQueueDiagnostics.storageReadErrors++;
  throw result.error;
 }finally{if(timer!==null)clearTimeout(timer)}
}
function cs3IsStorageQuotaError(error){
 return /(?:quota|kQuotaBytes|MAX_BYTES)/i.test(String(error?.message||error||''));
}
// On-demand, numeric-only quota report. No user content or stored keys returned.
async function cs3StorageHealthProbe(){
 const unlimited=cs3HasUnlimitedStorage();
 const defaultQuotaBytes=Number(chrome.storage.local.QUOTA_BYTES)||10*1024*1024;
 try{
  const usedBytes=await chrome.storage.local.getBytesInUse(null);
  if(unlimited)return {available:true,usedBytes,quotaBytes:null,
   usedPercent:null,storageMode:'unlimitedStorage',
   safetyBudgetBytes:HANDOFF_UNLIMITED_STORAGE_SAFETY_BUDGET_BYTES,
   safetyUsedPercent:Math.round(1000*usedBytes/HANDOFF_UNLIMITED_STORAGE_SAFETY_BUDGET_BYTES)/10,
   pressure:usedBytes>=HANDOFF_UNLIMITED_STORAGE_SAFETY_BUDGET_BYTES?'safety-budget-high':'normal'};
  return {available:true,usedBytes,quotaBytes:defaultQuotaBytes,
   usedPercent:Math.round(1000*usedBytes/defaultQuotaBytes)/10,
   storageMode:'defaultQuota',pressure:usedBytes>=8*1024*1024?'high':'normal'};
 }catch(e){return {available:false,quotaBytes:unlimited?null:defaultQuotaBytes,
   storageMode:unlimited?'unlimitedStorage':'defaultQuota',error:String(e).slice(0,150)};}
}
// Emergency recovery is deliberately restricted to disposable 48-hour
// diagnostic telemetry. Never delete context, attachments, claims, settings,
// conversation ledgers, user-saved DEBUG copies or HANDOFF backups.
async function cs3EmergencyFreeDiagnosticSpace(){
 const keys=typeof chrome.storage.local.getKeys==='function'?
  await chrome.storage.local.getKeys():Object.keys(await chrome.storage.local.get(null));
 const optional=keys.filter(key=>key==='cs3:nightTrace:v1'||
  key==='cs3:nightTrace:index:v2'||key.startsWith('cs3:nightTrace:hour:v2:'));
 if(!optional.length)return {discardedKeys:0};
 // New passive telemetry must not immediately re-fill the reclaimed space.
 if(typeof cs3NightSuspendTelemetry==='function')cs3NightSuspendTelemetry(30*60*1000);
 await chrome.storage.local.remove(optional);
 return {discardedKeys:optional.length};
}
// Retain ONLY the evidence needed to prove a reviewed pre-Send retry.
// Full transfer rows contain base64 files; copying them into the bounded
// review archive can silently drop the entire proof for exceeding 768 KiB.
// The authoritative HKEY record and attachment backups are not modified.
function cs3CompactReviewedHandoffRecord(old){
 if(!old||typeof old!=='object')return null;
 const keys=['conversation','transferId','sourceTabId','targetTabId','source',
  'phase','prompt','preparedAt','openedAt','draftReadyAt','sendingAt','sentAt',
  'sendAuthorizedAt','sendClickAcknowledgedAt','deliveryVerifiedAt',
  'requestKey','sendAttemptResult','sendOutcome','deliveryStatus',
  'stoppedAt','stopReason','error'];
 const proof={};
 for(const key of keys)if(Object.prototype.hasOwnProperty.call(old,key))proof[key]=old[key];
 return proof;
}
// Only archived *review* records may be pruned. The canonical Handoff record,
// any send authorization, status or recovery prompt are NEVER modified here.
function boundedReviewedArchive(previous={},conversation=null,newEntry=null){
 const source=previous&&typeof previous==='object'?previous:{};
 const entries=[];
 for(const [conv,rows] of Object.entries(source)){
  if(!Array.isArray(rows))continue;
  for(const row of rows.slice(-5))if(row&&typeof row==='object')entries.push({conv,row});
 }
 if(conversation!==null&&newEntry){
  // Cap the newest five for this conversation even before global selection.
  const kept=entries.filter(e=>e.conv===conversation);
  if(kept.length>=5){
   const index=entries.findIndex(e=>e===kept[0]);if(index>=0)entries.splice(index,1);
  }
  entries.push({conv:conversation,row:newEntry});
 }
 entries.sort((a,b)=>(Number(b.row.reviewedAt)||0)-(Number(a.row.reviewedAt)||0));
 const out={};let occupied=2;const counts=new Map();
 for(const e of entries){
  const count=counts.get(e.conv)||0;if(count>=5)continue;
  // Account for UTF-8 bytes of contents plus JSON key and structural overhead.
  const first=!Object.hasOwn(out,e.conv);
  const cost=new TextEncoder().encode(JSON.stringify(e.row)).length+
   (first?new TextEncoder().encode(JSON.stringify(e.conv)).length+8:2);
  if(occupied+cost>HREVIEW_ARCHIVE_MAX_BYTES)continue;
  if(first)out[e.conv]=[];
  out[e.conv].push(e.row);counts.set(e.conv,count+1);occupied+=cost;
 }
 for(const rows of Object.values(out))rows.reverse();
 return out;
}
async function trimReviewedArchive(){
 const history=await read(HREVIEW_ARCHIVE,{});
 const trimmed=boundedReviewedArchive(history);
 if(JSON.stringify(history)!==JSON.stringify(trimmed))await write(HREVIEW_ARCHIVE,trimmed);
 return trimmed;
}
async function handoffCapacityForNewText(text){
 // Some test mocks lack this API; actual Chrome exposes getBytesInUse.
 if(typeof chrome.storage.local.getBytesInUse!=='function')return {ok:true,unmeasured:true};
 try{
  // Run within serialized storage transaction, so a concurrent preparation
  // cannot slip between measuring and committing the new Handoff.
  await trimReviewedArchive();
  const bytes=await chrome.storage.local.getBytesInUse(null);
  if(!Number.isFinite(bytes)||bytes<0)throw Error('invalid-storage-measurement');
  const newBytes=new TextEncoder().encode(String(text||'')).length;
  // Two Handoff aliases, ledger metadata, and sufficient reserve for statuses.
  const expected=bytes+newBytes*4+256*1024;
  const unlimited=cs3HasUnlimitedStorage();
  const safetyLimit=unlimited?HANDOFF_UNLIMITED_STORAGE_SAFETY_BUDGET_BYTES:HANDOFF_NEW_CONTEXT_LIMIT_BYTES;
  if(expected>safetyLimit)
   return {ok:false,error:unlimited?
    'handoff-storage-safety-budget: local archive budget reached; export saved copies before explicit cleanup; no navigation or Send initiated':
    'handoff-storage-near-limit: export any important unfinished handoffs and use About > Delete saved copies before retrying; no navigation or Send initiated',
    bytes,expected,safetyLimit,storageMode:unlimited?'unlimitedStorage':'defaultQuota'};
  // A later Chrome quota/disk/write failure must still prevent navigation.
  return {ok:true,bytes,expected,safetyLimit,storageMode:unlimited?'unlimitedStorage':'defaultQuota'};
 }catch(_e){return {ok:false,error:'handoff-storage-check-unavailable: no navigation or Send initiated'};}
}

