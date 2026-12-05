 'use strict';
// Diagnostics only. Never sends, resumes, navigates, acknowledges or clears a claim.
// Entries intentionally omit conversation ids, URLs, prompt text and message content.
const CS3_NIGHT_KEY='cs3:nightTrace:v1';
const CS3_NIGHT_MAX=2100;
const CS3_NIGHT_AGE_MS=48*60*60*1000;
// v2 stores a small hourly segment instead of rewriting up to 2,100 events
// on every heartbeat. Old v1 records remain readable during their 48h TTL.
const CS3_NIGHT_INDEX_V2='cs3:nightTrace:index:v2';
const CS3_NIGHT_HOUR_MS=60*60*1000;
const CS3_NIGHT_BUCKET_MAX=240;
const cs3NightBucketKey=hour=>'cs3:nightTrace:hour:v2:'+hour;

let cs3NightWrite=Promise.resolve();
// Under a slow Chrome storage backend, never accumulate an unbounded Promise
// chain from optional heartbeats and alarm ticks in MV3 worker memory.
let cs3NightPendingWrites=0;
const CS3_NIGHT_MAX_PENDING_WRITES=8;
let cs3NightDroppedWrites=0;
let cs3NightStorageBackoffUntil=0;
const CS3_NIGHT_STORAGE_BACKOFF_MS=5*60*1000;
function cs3NightSuspendTelemetry(ms){cs3NightStorageBackoffUntil=Math.max(cs3NightStorageBackoffUntil,Date.now()+ms);}
function cs3NightAppend(event){
 const now=Date.now();
 if(now<cs3NightStorageBackoffUntil)return Promise.resolve();
 if(cs3NightPendingWrites>=CS3_NIGHT_MAX_PENDING_WRITES){
  cs3NightDroppedWrites++;return Promise.resolve();
 }
 cs3NightPendingWrites++;
 const clean={at:now,kind:event.kind,tabId:event.tabId};
 for(const k of ['visible','focused','discarded','frozen','active','windowFocused','windowMinimized','enabled','paused','securityHold'])
  if(typeof event[k]==='boolean')clean[k]=event[k];
 for(const k of ['count','monitorAgeMs','gapMs','scheduledDelayMs','contentStageSinceMs','stalledMs'])
  if(Number.isFinite(event[k])&&event[k]>=0)clean[k]=Math.min(86400000,Math.round(event[k]));
 for(const k of ['stage','pendingPhase','handoffPhase','contentStage','contentDetail','stopReason','stoppedDuringPhase','waitReason']){
  const value=event[k];
  if(typeof value==='string'&&/^[a-z0-9-]{1,72}$/.test(value))clean[k]=value;
 }
 cs3NightWrite=cs3NightWrite.catch(()=>{}).then(async()=>{
  if(Date.now()<cs3NightStorageBackoffUntil)return;
  // Do not let optional 48-hour telemetry consume the last storage bytes
  // needed for canonical STOP, Send and HANDOFF state.
  if(typeof chrome.storage.local.getBytesInUse==='function'){
   try{if(await chrome.storage.local.getBytesInUse(null)>=8*1024*1024){
    cs3NightStorageBackoffUntil=Date.now()+CS3_NIGHT_STORAGE_BACKOFF_MS;return;
   }}catch(_e){}
  }
  const hour=Math.floor(now/CS3_NIGHT_HOUR_MS);
  const bucketKey=cs3NightBucketKey(hour);
  const found=await chrome.storage.local.get([CS3_NIGHT_INDEX_V2,bucketKey]);
  const old=Array.isArray(found[bucketKey])?found[bucketKey]:[];
  if(clean.kind==='worker-watch'&&Number.isInteger(clean.tabId)){
   for(let i=old.length-1;i>=0;i--)if(old[i].tabId===clean.tabId&&old[i].kind==='worker-watch'){
    clean.gapMs=Math.max(0,now-old[i].at);break;
   }
  }
  const rows=old.filter(row=>Number.isFinite(row.at)&&now-row.at<CS3_NIGHT_AGE_MS);
  rows.push(clean);
  await chrome.storage.local.set({[bucketKey]:rows.slice(-CS3_NIGHT_BUCKET_MAX)});
  const indexed=Array.isArray(found[CS3_NIGHT_INDEX_V2])?found[CS3_NIGHT_INDEX_V2]:[];
  const retained=[...new Set([...indexed.filter(Number.isInteger),hour])]
   .filter(h=>h>=Math.floor((now-CS3_NIGHT_AGE_MS)/CS3_NIGHT_HOUR_MS)-1).sort((a,b)=>a-b);
  if(retained.length!==indexed.length||!indexed.includes(hour)){
   await chrome.storage.local.set({[CS3_NIGHT_INDEX_V2]:retained});
   const expired=indexed.filter(h=>Number.isInteger(h)&&!retained.includes(h));
   if(expired.length)await chrome.storage.local.remove(expired.map(cs3NightBucketKey));
  }
 }).catch(error=>{
  if(/(?:quota|kQuotaBytes|MAX_BYTES)/i.test(String(error?.message||error||'')))
   cs3NightStorageBackoffUntil=Date.now()+CS3_NIGHT_STORAGE_BACKOFF_MS;
 }).finally(()=>{cs3NightPendingWrites=Math.max(0,cs3NightPendingWrites-1)});
 // A telemetry failure cannot ever affect the automation or its authorizations.
 return cs3NightWrite;
}
async function cs3NightContentTelemetry(msg,sender){
 const id=sender?.tab?.id;
 if(!Number.isInteger(id)||!(sender.url?.startsWith('https://chatgpt.com/')||sender.tab.url?.startsWith('https://chatgpt.com/')))return {ok:false,error:'chatgpt-tab-required'};
 const permitted=new Set(['content-heartbeat','monitor-stage','timer-gap','visibility','focus','blur','freeze','resume','pageshow','pagehide','discarded-at-load']);
 if(!permitted.has(msg.kind))return {ok:false,error:'invalid-night-trace-event'};
 const event={kind:msg.kind,tabId:id,visible:msg.visible,focused:msg.focused,
  discarded:msg.discarded,stage:msg.stage,monitorAgeMs:msg.monitorAgeMs,gapMs:msg.gapMs};
 await cs3NightAppend(event);
 return {ok:true};
}
const cs3NightWatchLast=new Map(),CS3_NIGHT_WATCH_HEARTBEAT_MS=5*60*1000;
const CS3_NIGHT_FP_FIELDS=['active','discarded','frozen','windowFocused','windowMinimized','enabled','paused','securityHold','count','pendingPhase','handoffPhase','contentStage','contentDetail'];
async function cs3NightWatch(alarm){
 if(alarm.name!=='cs3-watch')return;
 const now=Date.now();
 const states=(await chrome.storage.local.get(SKEY))[SKEY]||{};
 const tabs=await chrome.tabs.query({url:'https://chatgpt.com/*'});
 const relevant=tabs.filter(tab=>Number.isInteger(tab.id)&&states[String(tab.id)]?.enabled);
 if(!relevant.length)return;
 let windows=[];
 try{windows=await chrome.windows.getAll()}catch(_e){}
 const windowMap=new Map(windows.map(w=>[w.id,w]));
 for(const tab of relevant){
  const s=states[String(tab.id)]||{};
  const w=windowMap.get(tab.windowId);
  const event={kind:'worker-watch',tabId:tab.id,active:tab.active,
   discarded:tab.discarded,frozen:tab.frozen,windowFocused:w?.focused,
   windowMinimized:w?.state==='minimized',enabled:s.enabled,paused:s.paused,
   securityHold:s.securityHold,count:s.count,
   pendingPhase:s.pending?.phase||'',handoffPhase:s.handoff?.phase||'',
   scheduledDelayMs:Number.isFinite(alarm.scheduledTime)?Math.max(0,now-alarm.scheduledTime):null};
  // v2.4.55: the last content-script stage seen by the wake pump and how long it has been unchanged.
  const contentStage=typeof cs3ContentStageOf==='function'?cs3ContentStageOf(tab.id):null;
  if(contentStage){event.contentStage=contentStage.stage;event.contentStageSinceMs=contentStage.sinceMs;if(contentStage.detail)event.contentDetail=contentStage.detail}
  // v2.4.56: dedupe. One hourly bucket (240 rows) filled in ~17 min with 6 tabs. Write a row only when the fingerprint changed,
  // >=5 min passed since this tab's last row, or the alarm itself ran late (>60 s). gapMs on worker-watch rows is therefore
  // no longer a liveness gap; scheduledDelayMs is.
  const fp=CS3_NIGHT_FP_FIELDS.map(k=>String(event[k])).join('|'),last=cs3NightWatchLast.get(tab.id);
  if(last&&last.fp===fp&&now-last.at<CS3_NIGHT_WATCH_HEARTBEAT_MS&&!(event.scheduledDelayMs>60000))continue;
  cs3NightWatchLast.set(tab.id,{fp,at:now});
  // Serialize without blocking the actual cs3-watch handler. Avoid user content.
  void cs3NightAppend(event);
 }
}
chrome.alarms.onAlarm.addListener(alarm=>{void cs3NightWatch(alarm).catch(()=>{})});
async function cs3NightReport(id){
 await cs3NightWrite.catch(()=>{});
 const now=Date.now();
 const indexRow=await chrome.storage.local.get([CS3_NIGHT_INDEX_V2,CS3_NIGHT_KEY]);
 const hours=Array.isArray(indexRow[CS3_NIGHT_INDEX_V2])?
  indexRow[CS3_NIGHT_INDEX_V2].filter(h=>Number.isInteger(h)&&
   h*CS3_NIGHT_HOUR_MS>now-CS3_NIGHT_AGE_MS-CS3_NIGHT_HOUR_MS):[];
 const blocks=hours.length?await chrome.storage.local.get(hours.map(cs3NightBucketKey)):{};
 const historical=Array.isArray(indexRow[CS3_NIGHT_KEY])?indexRow[CS3_NIGHT_KEY]:[];
 const rows=[...historical,...hours.flatMap(h=>Array.isArray(blocks[cs3NightBucketKey(h)])?
  blocks[cs3NightBucketKey(h)]:[])].filter(x=>x&&Number.isFinite(x.at)&&
  x.at>now-CS3_NIGHT_AGE_MS).sort((a,b)=>a.at-b.at).slice(-CS3_NIGHT_MAX);
 const events=rows.filter(x=>x.tabId===id);
 const worker=events.filter(x=>x.kind==='worker-watch');
 const content=events.filter(x=>x.kind==='content-heartbeat'||x.kind==='monitor-stage');
 const gap=(a,previous)=>previous?Math.max(0,a.at-previous.at):null;
 // v2.4.56: worker-watch rows are deduped (one per 5 min when nothing changed), so only a gap beyond that heartbeat
 // plus one alarm period is a real worker gap; a late alarm is also flagged by scheduledDelayMs.
 const workerGaps=worker.map((x,i)=>({...x,gapMs:gap(x,worker[i-1])}))
  .filter(x=>x.gapMs>CS3_NIGHT_WATCH_HEARTBEAT_MS+60000||x.scheduledDelayMs>60000);
 const contentGaps=content.map((x,i)=>({...x,gapMs:gap(x,content[i-1])})).filter(x=>x.gapMs>120000);
 return {source:'durable-local-night-telemetry',capturedAt:now,retentionHours:48,
  counts:{worker:worker.length,content:content.length,events:events.length},
  writeBackpressure:{pending:cs3NightPendingWrites,dropped:cs3NightDroppedWrites,
   maxPending:CS3_NIGHT_MAX_PENDING_WRITES},
  workerGaps:workerGaps.slice(-30),contentGaps:contentGaps.slice(-30),
  events:events.slice(-120),eventsTruncated:events.length>120};
}
