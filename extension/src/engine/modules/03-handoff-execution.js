'use strict';
const handoffTimers=new Map();
const handoffAdvanceInFlight=new Map();
const handoffAgentInFlight=new Map();
const foregroundWaitTickAttempts=new Map();
// Same-tab HANDOFF navigates directly to ChatGPT's clean new-chat composer.
// Keep a durable source URL backup, but never append a temporary handoff token
// to the URL. Legacy token handling remains ONLY for tabs stranded by older versions.
const HANDOFF_NAV_BACKUP_KEY='cs3:handoff-navigation-backup-v1';
const HANDOFF_DIRECT_NEW_CHAT_URL='https://chatgpt.com/';
const CS3_PARKED_HANDOFF_DRAFTS_KEY='cs3:parked-prior-handoff-drafts-v1';
const CS3_DISPLACED_TARGET_DRAFTS_KEY='cs3:displaced-target-drafts-v1';
// At most four exact old prompts. Explicitly recoverable from popup; not Send authorization.
const CS3_PARKED_HANDOFF_DRAFTS_LIMIT=4;
const HANDOFF_NAV_MARKER='cs3-handoff-';
const HANDOFF_NAV_BACKUP_LIMIT=50;
const HANDOFF_NAV_BACKUP_TTL_MS=7*24*60*60*1000;
// Passive receipt verification only: never extends one-use Send authorization.
// ChatGPT may create the destination after the MV3 worker's initial observation
// window; a delayed exact rendered user-turn match can safely finalize carry.
const CS3_HANDOFF_PASSIVE_RECEIPT_WINDOW_MS=2*60*60*1000;
// Durable, content-free source-tab diagnostics. A same-tab navigation destroys
// the live source DOM; a normal DEBUG after navigation cannot reconstruct it.
// This journal is NEVER used as permission to navigate, recover or Send.
const CS3_HANDOFF_SOURCE_DEBUG_KEY='cs3:handoff-source-diagnostics-v1';
const CS3_HANDOFF_SOURCE_DEBUG_TTL_MS=48*60*60*1000;
const CS3_HANDOFF_SOURCE_DEBUG_MAX=16;
let cs3HandoffSourceDebugWrite=Promise.resolve();
function cs3HandoffSourceDebugSafeReason(value){
 return typeof value==='string'&&/^[a-z0-9-]{1,85}$/.test(value)?value:null;
}
// Always preserve a CONTENT-FREE reason for a failed target transition. The
// previous report recorded only 'phase-failed', hiding repeated upload and
// stale-draft errors after the source tab navigated to a blank homepage.
function cs3HandoffFailureCode(patch){
 const direct=cs3HandoffSourceDebugSafeReason(patch?.draftLastError)||
  cs3HandoffSourceDebugSafeReason(patch?.stopReason);
 if(direct)return direct;
 const raw=typeof patch?.error==='string'?patch.error:'';
 const matched=/^(?:Draft could not be placed: |Draft not ready after 90s: )([a-z0-9-]{2,85})(?:;|$)/.exec(raw);
 if(matched)return matched[1];
 if(raw.startsWith('Target composer contains another draft'))return 'target-composer-draft-conflict';
 if(raw.startsWith('HANDOFF source/tab binding missing'))return 'handoff-session-or-tab-binding-lost';
 if(raw.startsWith('Target document changed'))return 'target-document-changed';
 if(raw.startsWith('Source changed immediately'))return 'source-changed-before-navigation';
 if(raw.startsWith('Could not navigate original tab'))return 'chrome-navigation-failed';
 return raw?'handoff-failed-other':'handoff-failed-without-reason';
}
// Preserve a tiny observation of the SOURCE content script, not its full
// diagnostic object (which can contain conversation/body information).
async function cs3HandoffSourceContentDigest(id){
 let timeout;
 try{
  const result=await Promise.race([
   cs3SendBoundTabMessage(id,{type:'CS3_DIAG'}).catch(()=>null),
   new Promise(resolve=>{timeout=setTimeout(()=>resolve(null),450)})
  ]);
  if(!result?.ok)return {available:false};
  return {available:true,
   contentVersion:typeof result.contentVersion==='string'&&/^[0-9.]{1,20}$/.test(result.contentVersion)?result.contentVersion:null,
   monitoring:result.lifecycleProbe?.stopped===false,
   activeGeneration:result.activeGeneration===true,
   sendStage:cs3HandoffSourceDebugSafeReason(result.sendStage),
   platformLimitVisible:result.platformLimitBannerProbe?.verified===true,
   handoffDetected:result.handoffProbe?.verified===true,
   composerSelected:result.editorProbe?.selected===true,
   composerHasText:result.editorProbe?.hasText===true,
   lastCheckAgeMs:Number.isFinite(result.performanceProbe?.lastCheckAgeMs)?
    Math.max(0,Math.min(86400000,Math.round(result.performanceProbe.lastCheckAgeMs))):null};
 }catch(_e){return {available:false}}
 finally{if(timeout)clearTimeout(timeout)}
}
function cs3HandoffSourceDebugWriteEvent(h,kind,detail=null){
 if(!h?.transferId||!h?.conversation||!Number.isInteger(h?.sourceTabId))return Promise.resolve(false);
 const run=async()=>{
  const now=Date.now();
  const old=await read(CS3_HANDOFF_SOURCE_DEBUG_KEY,[]);
  const rows=(Array.isArray(old)?old:[]).filter(x=>x&&Number.isFinite(x.recordedAt)&&
   now>=x.recordedAt&&now-x.recordedAt<CS3_HANDOFF_SOURCE_DEBUG_TTL_MS);
  let record=rows.find(x=>x.transferId===h.transferId&&x.sourceConversation===h.conversation&&
   x.sourceTabId===h.sourceTabId);
  if(!record){
   // Do not create a misleading source snapshot from a later phase event.
   if(kind!=='pre-navigation-snapshot')return false;
   record={transferId:h.transferId,sourceConversation:h.conversation,sourceTabId:h.sourceTabId,
    recordedAt:now,sourceKind:h.source||null,navigationMode:'direct-same-tab',
    sourceSnapshot:null,events:[]};
   rows.push(record);
  }
  if(kind==='pre-navigation-snapshot'&&detail)record.sourceSnapshot=detail;
  // This proves only that the same tab reached a durable /c/<id> URL after
  // the exact transfer's Send acknowledgement; it is NOT delivery proof.
  if(kind==='destination-url-observed'&&typeof detail?.destinationConversation==='string'&&
     conversationFromUrl('https://chatgpt.com/c/'+detail.destinationConversation)===detail.destinationConversation&&
     detail.destinationConversation!==h.conversation){
   record.destinationConversation=detail.destinationConversation;
   record.destinationObservedAt=now;
  }
  record.lastSeenAt=now;
  record.lastKnownPhase=cs3HandoffSourceDebugSafeReason(h.phase)||null;
  if(h.phase==='failed'&&cs3HandoffSourceDebugSafeReason(detail?.reason))
   record.lastFailureCode=detail.reason;
  record.lastSendOutcome=cs3HandoffSourceDebugSafeReason(h.sendOutcome)||null;
  record.lastDeliveryStatus=cs3HandoffSourceDebugSafeReason(h.deliveryStatus)||null;
  record.events=[...(Array.isArray(record.events)?record.events:[]),{
   at:now,kind,phase:cs3HandoffSourceDebugSafeReason(h.phase)||null,
   reason:cs3HandoffSourceDebugSafeReason(detail?.reason)||null
  }].slice(-36);
  await chrome.storage.local.set({[CS3_HANDOFF_SOURCE_DEBUG_KEY]:rows.slice(-CS3_HANDOFF_SOURCE_DEBUG_MAX)});
  return true;
 };
 // Diagnostic writes are serialized independently of the Send/HANDOFF queue.
 cs3HandoffSourceDebugWrite=cs3HandoffSourceDebugWrite.catch(()=>false).then(run);
 return cs3HandoffSourceDebugWrite.catch(()=>false);
}
async function cs3HandoffSourceDebugReport(id){
 // Reading DEBUG cannot change any HANDOFF state. It must not fail if optional
 // historical data are missing, including data created before this version.
 await cs3HandoffSourceDebugWrite.catch(()=>false);
 const rows=await read(CS3_HANDOFF_SOURCE_DEBUG_KEY,[]);
 const now=Date.now();
 const recent=(Array.isArray(rows)?rows:[]).filter(x=>x&&now>=x.recordedAt&&
  now-x.recordedAt<CS3_HANDOFF_SOURCE_DEBUG_TTL_MS).sort((a,b)=>b.recordedAt-a.recordedAt);
 const tab=await chrome.tabs.get(id).catch(()=>null);
 if(!tab||!tab.url?.startsWith('https://chatgpt.com/'))return null;
 let matched=recent.find(x=>x.sourceTabId===id);
 // Numeric tab IDs can be recycled. Do not attach an old source report to a
 // different real conversation merely because Chrome reused the number.
 if(matched&&conversationFromUrl(tab.url)&&conversationFromUrl(tab.url)!==matched.sourceConversation)
  matched=null;
 let association='same-numeric-tab-id-not-session-proof';
 if(!matched){
  // After Chrome restores a window, its numeric tab ID may change. Display
  // the last source observation on a blank ChatGPT home only, explicitly
  // labelled UNVERIFIED. Never attach it to a different active conversation.
  if(!tab||!isFreshChatUrl(tab.url)||!recent.length)return null;
  matched=recent[0];
  association='latest-source-unverified-after-tab-restoration';
 }
 return {source:'durable-pre-navigation-worker-snapshot',retentionHours:48,
  association,diagnosticOnly:true,notAnAuthorization:true,
  sourceTabId:matched.sourceTabId,sourceConversation:matched.sourceConversation,
  transferRef:typeof matched.transferId==='string'?matched.transferId.slice(0,12):null,
  recordedAt:new Date(matched.recordedAt).toISOString(),lastSeenAt:new Date(matched.lastSeenAt||matched.recordedAt).toISOString(),
  sourceKind:matched.sourceKind,navigationMode:matched.navigationMode,
  lastKnownPhase:matched.lastKnownPhase,
  lastFailureCode:matched.lastFailureCode||null,
  lastSendOutcome:matched.lastSendOutcome||null,
  lastDeliveryStatus:matched.lastDeliveryStatus||null,
  // Absence of an observed destination is UNKNOWN, never proof that none exists.
  destinationProof:{verified:!!matched.destinationConversation,
   conversation:matched.destinationConversation||null,
   observedAt:matched.destinationObservedAt?new Date(matched.destinationObservedAt).toISOString():null,
   verificationBasis:matched.lastDeliveryStatus==='user-turn-observed'?
    'matching-rendered-user-turn-plus-url':'url-only',
   limitation:matched.lastDeliveryStatus==='user-turn-observed'?
    'observed-UI-only-not-server-receipt':'observed-url-only-not-server-delivery-proof'},
  sourceSnapshot:matched.sourceSnapshot,
  events:matched.events};
}
// One-click delivery evidence: a click/acknowledgement is NOT a completed
// ChatGPT conversation. A matching user turn on a distinct /c/ URL is required.
// The page probe only returns booleans; it never exports the message text.
function cs3HandoffRenderedUserTurnProbe(expected){
 const norm=v=>String(v||'')
  // Visual-only marks and hydrated URL ornaments are not message content.
  // Normalize both expected text and rendered user turns identically.
  .replace(/[\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g,'')
  .replace(/(https:\/\/chatgpt\.com\/c\/[0-9a-f-]{16,})\s*[↗↖↘🔗]/gi,'$1')
  .replace(/\s+/g,' ').trim();
 const target=norm(expected);
 const url=location.href;
 const barrier=!!document.querySelector('iframe[src*="challenges.cloudflare.com"],iframe[src*="turnstile"],[class*="cf-turnstile"],#challenge-form')||
  [...document.querySelectorAll('[role="alert"],[role="dialog"],[role="alertdialog"]')].some(el=>
   /cloudflare_challenge|verify you are human|captcha|security check/i.test((el.textContent||'').slice(0,450)))||
  // ChatGPT sometimes renders `cloudflare_challenge` in a generic error
  // container with a Retry control, not in an aria alert.
  [...document.querySelectorAll('button,[role="button"]')].some(btn=>{
   if(!/^(retry|נסה שוב)$/i.test((btn.innerText||btn.textContent||'').trim()))return false;
   let pane=btn;
   for(let depth=0;depth<6&&pane;depth++,pane=pane.parentElement){
    const text=(pane.innerText||pane.textContent||'').slice(0,550);
    if(/cloudflare_challenge|verify you are human|security check|captcha/i.test(text))return true;
    if(text.length>500)break;
   }
   return false;
  });
 // Newer ChatGPT renders some genuine user turns as `.whitespace-pre-wrap`
 // without role attributes; exclude the composer and assistant Markdown/DIL.
 const matched=target.length>=50&&[...document.querySelectorAll(
  '[data-message-author-role="user"], [data-testid="user-message"], .user-turn, .whitespace-pre-wrap')].some(el=>{
  if(!el.isConnected||el.closest('form,[contenteditable="true"],[role="dialog"],nav,aside,[class*="MarkdownRoot"],[class*="DilResponseRoot"]'))return false;
  const actual=norm(el.innerText||el.textContent);
  // ChatGPT may render the long HANDOFF prompt with collapsed/truncated
  // text after attachment processing. On a distinct new conversation, a
  // sufficiently long exact prefix is a strong user-turn witness; the
  // current tab and transfer are independently authenticated by the caller.
  const prefix=target.slice(0,Math.min(240,target.length));
  // A shared 240-character HANDOFF header is NOT unique to a transfer.
  // A collapsed user turn may only be accepted if the expected source URL
  // is also visible in that same rendered turn. Never credit an old HANDOFF
  // from a different source conversation as delivery of the new one.
  const sourceUrl=target.match(/(?:Prior conversation URL|Previous conversation URL|Source conversation URL):\s*(https:\/\/chatgpt\.com\/c\/[0-9a-f-]{16,})/i)?.[1]||null;
  const preservedPrefix=target.length>=300&&actual.length>=240&&
   actual.startsWith(prefix)&&!!sourceUrl&&actual.includes(sourceUrl);
  return actual===target||(actual.length>=target.length&&actual.includes(target))||preservedPrefix;
 });
 const editor=document.querySelector('form #prompt-textarea,form [data-testid="prompt-textarea"],form [contenteditable="true"][role="textbox"],form textarea');
 return {matched,securityBarrier:barrier,draftStillPresent:!!editor&&norm(editor.innerText||editor.value||editor.textContent)===target,
  isConversation:/^\/c\/[0-9a-f-]{16,}$/i.test(location.pathname)&&
   !/^(true|1|yes)$/i.test(new URLSearchParams(location.search).get('temporary-chat')||'')};
}
async function cs3HandoffSourceVisibleCount(tabId,conv){
 const [tabs,ledgers]=await Promise.all([read(SKEY,{}),read(CKEY,{})]);
 const tab=tabs[String(tabId)],ledger=ledgers[conv];
 return tab&&ledger?visibleCount(tab,ledger,conv):null;
}
async function cs3CompleteVerifiedHandoff(saved,destination){
 // Completion is bound to the exact destination conversation, not merely
 // to the Chrome tab ID, which can be reused for another SPA route.
 if(!destination||saved?.destinationConversation!==destination)return false;
 const targetAtCompletion=await chrome.tabs.get(saved.targetTabId).catch(()=>null);
 if(conversationFromUrl(targetAtCompletion?.url)!==destination||isTemporaryChatUrl(targetAtCompletion?.url))return false;
 // Never enable a destination without the original, pre-click consent proof.
 // A manual HANDOFF from an OFF tab stays OFF. STOP after the click wins.
 const target=saved.targetTabId,conv=saved.conversation;
 // Do not dispose the HANDOFF agent yet. Updating the destination may fail
 // during SPA hydration, so FINISHED must follow verified persisted carry.
 const ids=[...new Set([saved.sourceTabId,saved.targetTabId].filter(Number.isInteger))];
 await serialized(async()=>{
  const tabs=await read(SKEY,{}),ledgers=await read(CKEY,{});
  const origin=ledgers[conv],local=tabs[String(target)];
  if(!origin||!local||saved.sourceTabId!==target)return;
  tabs[String(target)]={...local,handoffCountCarry:{sourceConversation:conv,
   count:Number.isSafeInteger(saved.preSendVisibleCount)&&saved.preSendVisibleCount>=0?
    saved.preSendVisibleCount:visibleCount(local,origin,conv),sentAt:saved.sentAt}};
  await write(SKEY,tabs);
 });
 const inherited=saved.preSendSettings||await settings();
 const applied=await change(target,x=>{
  if(x.conversation!==destination)return x;
  const explicitlyEnabledTarget=explicitlyEnabledHandoffDestination(saved,x);
  const stopAt=Math.max(Number(x.lastExplicitStopAt)||0,
   ['user-disabled','user-stopped'].includes(x.activationReason)?Number(x.activationAt)||0:0);
  const carry=(saved.preSendAutoCarryEligible===true||saved.preSendManualCarryEligible===true)&&
   stopAt<(saved.preSendConsentAt||0)&&
   !['user-disabled','user-stopped'].includes(x.activationReason);
  const keepEnabled=explicitlyEnabledTarget||carry;
  return {...x,enabled:keepEnabled,paused:keepEnabled?x.paused:false,
   pending:x.pending?.claimedAt?x.pending:null,
   settings:{...DEFAULTS,...inherited},
   ...(carry?{activationReason:'verified-handoff-source-carried',activationAt:Date.now()}:
      explicitlyEnabledTarget?{}:
      {activationReason:'handoff-target-default-off',activationAt:Date.now()})};
 });
 // A SPA route may already be /c/<destination> while change() still reads
 // a stale/null binding. Do NOT stamp carryFinalizedAt in that case: a later
 // passive observation must be able to complete this exact transfer.
 if(applied?.conversation!==destination)return false;
 const afterCarryTab=await chrome.tabs.get(target).catch(()=>null);
 if(conversationFromUrl(afterCarryTab?.url)!==destination||isTemporaryChatUrl(afterCarryTab?.url))return false;
 const verifiedState=await tabState(target);
 // A successful change() callback is not proof that its enable/disable state
 // survived a concurrent STOP, worker restart or storage write. Never stamp
 // carryFinalizedAt if a later read disagrees with the applied state.
 if(verifiedState?.conversation!==destination||
    verifiedState.enabled!==applied.enabled||
    verifiedState.paused!==applied.paused||
    verifiedState.activationReason!==applied.activationReason)return false;
 // Only after verifying the destination state may the browser agents
 // dismiss their handoff controls. A failed carry remains recoverable.
 await Promise.all(ids.map(async id=>{
  try{await cs3SendBoundTabMessage(id,{type:'CS3_HANDOFF_FINISHED',conversation:conv})}catch(_e){}
 }));
 if(verifiedState.enabled)await ping(target);
 return true;
}
// Post-Send destination observation only. Never navigate, authorize a Send,
// enable a tab or infer identity across a Chrome session restore.
const cs3DestinationObserveInFlight=new Set();
// Receipt observation is read-only and may be retried by a later alarm.
// NEVER infer a delivered Send or a closed tab from timeout/API uncertainty.
// A late tabs.get result cannot change a previously rejected observation.
async function cs3BoundedSubmittedDestinationTabGet(tabId,timeoutMs=2500){
 let timer=null;
 const timeoutError=new Error('handoff-destination-lookup-timeout');
 try{
  if(!Number.isInteger(tabId))throw new Error('handoff-destination-tab-id-unverified');
  const tab=await Promise.race([
   Promise.resolve().then(()=>chrome.tabs.get(tabId)),
   new Promise((_resolve,reject)=>{timer=setTimeout(()=>reject(timeoutError),timeoutMs)})
  ]);
  if(tab?.id!==tabId||typeof tab.url!=='string'||!tab.url)
   throw new Error('handoff-destination-tab-identity-unverified');
  return tab;
 }catch(error){
  if(typeof storageQueueDiagnostics!=='undefined'){
   if(error===timeoutError)storageQueueDiagnostics.handoffDestinationTabLookupTimeouts++;
   else storageQueueDiagnostics.handoffDestinationTabLookupErrors++;
  }
  throw error;
 }finally{if(timer!==null)clearTimeout(timer)}
}
async function cs3ObserveSubmittedDestination(tabId,url){
 const destination=conversationFromUrl(url);
 if(!Number.isInteger(tabId)||!destination||isTemporaryChatUrl(url)||cs3DestinationObserveInFlight.has(tabId))return false;
 cs3DestinationObserveInFlight.add(tabId);
 // v2.4.52: a stalled storage read must not block every later retry for this tab forever.
 setTimeout(()=>cs3DestinationObserveInFlight.delete(tabId),45000);
 try{
  const now=Date.now(),all=await read(HKEY,{});
  const matches=Object.entries(all).filter(([key,h])=>
   key===h?.conversation&&['sending','submitted'].includes(h?.phase)&&
   h.sourceTabId===tabId&&h.targetTabId===tabId&&
   h.conversation!==destination&&Number.isFinite(h.sendAuthorizedAt||h.sentAt)&&
   (()=>{
    const sentAt=Number(h.sendAuthorizedAt||h.sentAt);
    if(!Number.isFinite(sentAt)||sentAt>now)return false;
    if(now-sentAt<=CS3_HANDOFF_PASSIVE_RECEIPT_WINDOW_MS)return true;
    // This longer window is ONLY for a receipt already verified and
    // persisted before the worker stopped. It cannot authorize a Send or
    // turn a URL-only observation into a delivery receipt.
    return h.phase==='submitted'&&h.deliveryStatus==='user-turn-observed'&&
     h.sendOutcome==='verified-ui'&&h.destinationConversation===destination&&
     Number.isFinite(h.deliveryVerifiedAt)&&h.deliveryVerifiedAt>=sentAt&&
     now-h.deliveryVerifiedAt<=48*60*60*1000;
   })());
  // v2.4.52: a long Auto Continue + HANDOFF chain leaves MANY earlier verified 'submitted' records for the
  // same tab inside the 48 h receipt window, so requiring exactly one match made delivery verification give
  // up forever ('verifying-ui' for the newest transfer). The newest in-flight ('sending') transfer is the
  // only candidate that still needs a receipt; it is still proven by the exact rendered HANDOFF prompt.
  let pool=matches.filter(([,m])=>m.phase==='sending');
  if(!pool.length)pool=matches;
  pool.sort((a,b)=>Number(b[1].sendAuthorizedAt||b[1].sentAt||0)-Number(a[1].sendAuthorizedAt||a[1].sentAt||0));
  if(!pool.length||(pool[0][1].phase!=='sending'&&pool.length!==1))return false;
  const h=pool[0][1],current=await cs3BoundedSubmittedDestinationTabGet(tabId).catch(()=>null);
  if(conversationFromUrl(current?.url)!==destination||isTemporaryChatUrl(current?.url))return false;
  if(h.phase==='sending'){
   // The one-use authorization was persisted BEFORE the Send click. Even if
   // chrome.tabs.sendMessage lost its reply during navigation, do not click
   // again. Only a rendered user turn with this exact HANDOFF prompt qualifies.
   if(!await verifiedTransferSession(h))return false;
   const result=(await cs3ExecuteBoundPageScript({target:{tabId},
    func:cs3HandoffRenderedUserTurnProbe,args:[h.prompt]}).catch(()=>null))?.[0]?.result;
   if(!result?.matched||!result.isConversation||result.securityBarrier){
    if(h.deliveryFirstObservedAt)await markHandoff(h.conversation,'sending',{
     deliveryFirstObservedAt:null,deliveryCandidateConversation:null,
     sendOutcome:'unverified'},h.transferId);
    return false;
   }
   // Require the result to survive a brief settling window. A provisional
   // optimistic message that is immediately rejected must not finish a run.
   const observedAt=Date.now();
   // A previously observed candidate can become obsolete after an SPA route
   // change. Begin a NEW settling window for the new verified destination;
   // do not treat the old timestamp as proof of delivery in this conversation.
   if(!h.deliveryFirstObservedAt||h.deliveryCandidateConversation!==destination){
    await markHandoff(h.conversation,'sending',{deliveryFirstObservedAt:observedAt,
     deliveryCandidateConversation:destination,sendOutcome:'verifying-ui'},h.transferId);
    setTimeout(()=>void cs3ObserveSubmittedDestinationLater(tabId),2800);
    return false;
   }
   if(observedAt-h.deliveryFirstObservedAt<2200)return false;
   const fresh=(await read(HKEY,{}))[h.conversation];
   if(fresh?.phase!=='sending'||fresh.transferId!==h.transferId||
      fresh.deliveryCandidateConversation!==destination)return false;
   const tabNow=await cs3BoundedSubmittedDestinationTabGet(tabId).catch(()=>null);
   if(conversationFromUrl(tabNow?.url)!==destination)return false;
   const saved=await markHandoff(h.conversation,'sending',{
    phase:'submitted',sentAt:Date.now(),deliveryVerifiedAt:Date.now(),
    deliveryStatus:'user-turn-observed',destinationConversation:destination,
    sendOutcome:'verified-ui'},h.transferId);
   if(!saved)return false;
   await cs3HandoffSourceDebugWriteEvent(saved,'destination-url-observed',
    {reason:'user-turn-verified-after-send',destinationConversation:destination});
   if(!await cs3CompleteVerifiedHandoff(saved,destination))return false;
   await cs3InheritV2AfterVerifiedHandoff(saved,destination,tabId);
   if(typeof cs3TitleCarryAfterVerifiedHandoff==='function')cs3TitleCarryAfterVerifiedHandoff(saved,destination,tabId);
   await markHandoff(saved.conversation,'submitted',{carryFinalizedAt:Date.now()},saved.transferId);
   return true;
  }
  // A worker can terminate after verified submission but before COUNT/enable
  // carry finishes. Reconcile only the exact verified transfer in the same
  // still-bound physical tab; never act on a legacy URL-only submission.
  if(h.deliveryStatus==='user-turn-observed'&&h.sendOutcome==='verified-ui'&&
     h.destinationConversation===destination&&await verifiedTransferSession(h)){
   if(!h.carryFinalizedAt){
    if(!await cs3CompleteVerifiedHandoff(h,destination))return false;
    await markHandoff(h.conversation,'submitted',{carryFinalizedAt:Date.now()},h.transferId);
   }
   // Safe idempotent retry even if carryFinalizedAt was persisted before Beta
   // local-context inheritance could finish (MV3 worker may be suspended).
   await cs3InheritV2AfterVerifiedHandoff(h,destination,tabId);
   if(typeof cs3TitleCarryAfterVerifiedHandoff==='function')cs3TitleCarryAfterVerifiedHandoff(h,destination,tabId);
   return true;
  }
  // Legacy submitted transfers: observing only a URL is not a receipt.
  const sources=await read(CS3_HANDOFF_SOURCE_DEBUG_KEY,[]);
  const row=Array.isArray(sources)?sources.find(x=>x.transferId===h.transferId&&
   x.sourceConversation===h.conversation&&x.sourceTabId===tabId):null;
  if(!row||row.destinationConversation)return false;
  return await cs3HandoffSourceDebugWriteEvent(h,'destination-url-observed',
   {reason:'submitted-same-tab-target',destinationConversation:destination});
 }catch(_e){return false}
 finally{cs3DestinationObserveInFlight.delete(tabId)}
}

function cs3ObserveSubmittedDestinationLater(tabId){
 const check=async()=>{
  const tab=await cs3BoundedSubmittedDestinationTabGet(tabId).catch(()=>null);
  if(tab)await cs3ObserveSubmittedDestination(tabId,tab.url);
 };
 void check();
 // The SPA can create /c/<id> after the Send acknowledgement; these
 // best-effort checks supplement onUpdated and the existing 30s alarm.
 for(const ms of [2500,10000,20000,40000,80000])setTimeout(()=>void check(),ms);
}
function handoffNavigationMarker(url){
 try{
  const u=new URL(url);
  if(u.origin!=='https://chatgpt.com'||!['/','/new'].includes(u.pathname))return null;
  const m=new RegExp('^#'+HANDOFF_NAV_MARKER+'([a-zA-Z0-9-]{16,100})$').exec(u.hash);
  return m?.[1]||null;
 }catch(_e){return null}
}
async function savePreNavigationChatUrl(h){
 if(!h?.transferId||!h?.conversation||!Number.isInteger(h.sourceTabId))return false;
 const sourceUrl='https://chatgpt.com/c/'+h.conversation;
 // The URL deliberately carries NO handoff marker. The transfer ID stays
 // in extension storage and the tab-bound session authorization.
 const url=HANDOFF_DIRECT_NEW_CHAT_URL;
 // A durable write is a prerequisite to navigation, not a best-effort log.
 try{
  const previous=await read(HANDOFF_NAV_BACKUP_KEY,{}),now=Date.now();
  const entries=Object.entries(previous).filter(([,x])=>x&&Number.isFinite(x.recordedAt)&&
    now-x.recordedAt>=0&&now-x.recordedAt<HANDOFF_NAV_BACKUP_TTL_MS);
  const current=Object.fromEntries(entries.slice(-HANDOFF_NAV_BACKUP_LIMIT+1));
  current[h.transferId]={conversation:h.conversation,sourceUrl,sourceTabId:h.sourceTabId,
   recordedAt:now,transferId:h.transferId,navigationMode:'direct-same-tab'};
  await chrome.storage.local.set({[HANDOFF_NAV_BACKUP_KEY]:current});
  return url;
 }catch(e){log('handoff navigation backup unavailable',String(e));return false}
}
// LEGACY RECOVERY ONLY: old versions left #cs3-handoff-* in the address bar.
// Recover such tabs only with an exact stored token and safe composer proof.
// New transfers use a clean direct new-chat URL, so a generic homepage is
// NEVER auto-redirected based on a guessed tab ID or a historical conversation.
const handoffRestoreInFlight=new Map();
async function recoverInterruptedHandoffHomepage(tab){
 const id=tab?.id,token=handoffNavigationMarker(tab?.url);
 if(!Number.isInteger(id)||!token)return false;
 if(handoffRestoreInFlight.has(id))return handoffRestoreInFlight.get(id);
 const task=(async()=>{
  const saved=(await read(HANDOFF_NAV_BACKUP_KEY,{}))[token];
  if(!saved||saved.transferId!==token||
     saved.sourceUrl!=='https://chatgpt.com/c/'+saved.conversation||
     !conversationFromUrl(saved.sourceUrl)||
     !Number.isFinite(saved.recordedAt)||
     Date.now()-saved.recordedAt<0||Date.now()-saved.recordedAt>HANDOFF_NAV_BACKUP_TTL_MS)return false;
  const h=(await read(HKEY,{}))[saved.conversation];
  // A restored HANDOFF alarm can turn the orphan into stopped before this
  // restoration check runs. That is safe to restore only when the STOP was
  // automatic, never after an explicit user STOP.
  const stoppedWithoutUserIntent=h?.phase==='stopped'&&(
    (['auto-continue-inactive','unverified-automatic-trigger'].includes(h.stopReason)&&
     ['drafting','wait-send','paused'].includes(h.stoppedDuringPhase))||
    // An automatic platform-limit recheck can stop the transfer during
    // opening AFTER navigation produced our exact marker. This is not a
    // user Stop. Restore only the original URL, never resume or Send.
    (h.stopReason==='platform-limit-no-longer-verified'&&
     h.stoppedDuringPhase==='opening'&&
     cs3IsAutomaticHandoffSource(h.source)));
  if(!h||h.transferId!==token||h.conversation!==saved.conversation||
     h.sourceTabId!==saved.sourceTabId||
     !(['drafting','wait-send','paused','failed'].includes(h.phase)||stoppedWithoutUserIntent)||
     h.sendingAt||h.sentAt)return false;
  // On normal in-progress HANDOFF, keep the draft/15s countdown intact.
  if(await verifiedTransferSession(h))return false;
  let safe;
  try{safe=(await cs3ExecuteBoundPageScript({target:{tabId:id},
    func:handoffRestartComposerProbe}))?.[0]?.result}catch(_e){return false}
  if(!safe?.ok)return false;
  const fresh=await chrome.tabs.get(id).catch(()=>null);
  if(!fresh||handoffNavigationMarker(fresh.url)!==token)return false;
  // Stop the orphan before restoring: no later timer may Send its saved prompt.
  const blocked=await markHandoff(h.conversation,h.phase,{phase:'failed',dueAt:null,
   error:'Interrupted HANDOFF during Chrome restart; original chat recovery pending',
   restoreRequestedAt:Date.now()},h.transferId);
  if(!blocked)return false;
  try{
   const verified=await chrome.tabs.get(id).catch(()=>null);
   if(!verified||handoffNavigationMarker(verified.url)!==token)return false;
   await chrome.tabs.update(id,{url:saved.sourceUrl});
   await markHandoff(h.conversation,'failed',{phase:'stopped',dueAt:null,
    remainingMs:0,stopReason:'original-conversation-restored-after-interrupted-handoff',
    stoppedAt:Date.now(),error:null,restoredAt:Date.now()},h.transferId);
   return true;
  }catch(e){log('handoff original URL restore failed',String(e));return false}
 })().catch(e=>{log('handoff original URL recovery failed',String(e));return false});
 handoffRestoreInFlight.set(id,task);
 try{return await task}finally{if(handoffRestoreInFlight.get(id)===task)handoffRestoreInFlight.delete(id)}
}

