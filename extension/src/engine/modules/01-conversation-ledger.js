'use strict';
const conversationFromUrl=url=>{try{
 const u=new URL(url);if(u.origin!=='https://chatgpt.com')return null;
 return scChatPageIdentity(u.pathname,u.href).conversation;
}catch(_e){return null}};
async function currentConversation(id){try{return conversationFromUrl((await chrome.tabs.get(id)).url)}catch(_e){return null}}
// A conversation-URL probe is read-only. During Auto Continue observations,
// an unresolved chrome.tabs.get must not hold the exclusive canonical storage
// lane indefinitely. Unknown URL, timeout and Chrome errors all FAIL CLOSED:
// never fabricate a valid source conversation or authorize a Send. Do not
// apply this deadline to any Chrome storage get/set or release a write lock.
async function cs3BoundedObserveConversation(id,timeoutMs=2500){
 let timer=null;
 try{
  const result=await Promise.race([
   Promise.resolve().then(()=>chrome.tabs.get(id)).then(
    tab=>({kind:'ok',conversation:conversationFromUrl(tab?.url)}),
    ()=>({kind:'error',conversation:null})
   ),
   new Promise(resolve=>{timer=setTimeout(()=>resolve({kind:'timeout',conversation:null}),timeoutMs)})
  ]);
  // Only numeric diagnostic counters, with no URL, chat identifier or tab ID.
  if(typeof storageQueueDiagnostics!=='undefined'){
   if(result.kind==='timeout')storageQueueDiagnostics.observationSourceLookupTimeouts++;
   else if(result.kind==='error')storageQueueDiagnostics.observationSourceLookupErrors++;
  }
  return result.conversation;
 }finally{if(timer!==null)clearTimeout(timer)}
}
// A canonical change() may be queued behind unrelated work. An unresolved,
// rejected or unreadable Chrome tabs.get is NOT evidence that a tab is on a
// new/temporary chat. Return an explicit result instead of defaulting to null:
// treating uncertainty as a confirmed non-conversation could reset the tab's
// conversation scope, counters or durable Send state. Read-only deadlines only.
async function cs3BoundedChangeConversation(id,timeoutMs=2500){
 let timer=null;const ioStarted=Date.now();
 try{
  const result=await Promise.race([
   Promise.resolve().then(()=>chrome.tabs.get(id)).then(
    tab=>typeof tab?.url==='string'&&tab.url?
     {ok:true,conversation:conversationFromUrl(tab.url)}:
     {ok:false,reason:'unreadable'},
    ()=>({ok:false,reason:'error'})
   ),
   new Promise(resolve=>{timer=setTimeout(()=>resolve({ok:false,reason:'timeout'}),timeoutMs)})
  ]);
  if(!result.ok&&typeof storageQueueDiagnostics!=='undefined'){
   if(result.reason==='timeout')storageQueueDiagnostics.changeSourceTimeouts++;
   else storageQueueDiagnostics.changeSourceErrors++;
  }
  return result;
 }finally{if(timer!==null)clearTimeout(timer);if(typeof cs3NoteIo==='function')cs3NoteIo('tabs.get','live-source',ioStarted)}
}
// HANDOFF selection must never wait indefinitely for a read-only Chrome tab/
// window lookup. A timeout/error is UNKNOWN, not evidence that a window has
// closed or that a background source is safe to navigate. This helper cannot
// cancel a Chrome read, but late responses have no mutation/authorization path.
async function cs3BoundedHandoffSelectionRead(probe,timeoutMs=2500){
 let timer=null;
 const timeoutError=new Error('cs3-handoff-selection-read-timeout');
 try{
  return await Promise.race([
   Promise.resolve().then(probe),
   new Promise((_resolve,reject)=>{timer=setTimeout(()=>reject(timeoutError),timeoutMs)})
  ]);
 }catch(error){
  if(typeof storageQueueDiagnostics!=='undefined'){
   if(error===timeoutError)storageQueueDiagnostics.handoffSelectionLookupTimeouts++;
   else storageQueueDiagnostics.handoffSelectionLookupErrors++;
  }
  throw error;
 }finally{if(timer!==null)clearTimeout(timer)}
}
// Automatic HANDOFF is allowed in a background tab ONLY when there is no
// second physical Chrome tab displaying the same conversation. With duplicates,
// a single active tab in a focused Chrome window is the user's selection.
// Never use the first observer, a stale conversation owner or the previously
// focused Chrome window to silently navigate another copy of the chat.
async function automaticHandoffSourceDecision(id,conv){
 const reject=reason=>({ok:false,reason,sourceTabId:id,conversation:conv});
 try{
  if(!conv||!Number.isInteger(id))return reject('invalid-source-conversation');
  const open=(await cs3BoundedHandoffSelectionRead(()=>chrome.tabs.query({}))).filter(tab=>Number.isInteger(tab.id)&&conversationFromUrl(tab.url)===conv);
  const source=open.find(tab=>tab.id===id);
  if(!source)return {...reject('source-tab-no-longer-on-conversation'),duplicateCount:open.length};
  if(scChatPageIdentity(new URL(source.url).pathname,source.url).project)return reject('project-handoff-unsupported');
  const base={sourceTabId:id,conversation:conv,sourceWindowId:source.windowId,
   duplicateCount:open.length,sourceTabActive:source.active===true};
  if(open.length===1)return {ok:true,reason:'only-copy-of-conversation',...base,
   selectedTabId:id,sourceWindowFocused:null};
  // For multiple copies the source MUST be active in the currently focused
  // Chrome window. An inactive Chrome window is not proof of user selection.
  const windows=await cs3BoundedHandoffSelectionRead(()=>chrome.windows.getAll());
  const focused=windows.filter(win=>win.focused===true);
  const selected=focused.length===1?open.find(tab=>tab.windowId===focused[0].id&&tab.active===true):null;
  if(!selected)return {ok:false,reason:'duplicate-conversation-needs-focused-tab',...base,
   selectedTabId:null,sourceWindowFocused:false};
  return {ok:selected.id===id,
   reason:selected.id===id?'focused-copy-selected':'another-copy-is-focused',...base,
   selectedTabId:selected.id,sourceWindowFocused:source.windowId===focused[0].id};
 }catch(e){return {...reject('cannot-verify-tab-focus'),diagnostic:String(e).slice(0,120)};}
}
// An extension toolbar popup steals focus from the ChatGPT document. A live,
// tab-specific popup heartbeat proves that the user is viewing Conversation Relay
// *for that same active source tab*, rather than an unrelated background tab.
// Proof is ephemeral (2.5s), tied to a live runtime Port and one window.
// A different explicitly focused Chrome window remains an absolute blocker.
const activeHandoffPopups=new Map();
function currentHandoffPopupProof(tabId,windowId){
 const proof=activeHandoffPopups.get(tabId);
 return !!proof&&proof.windowId===windowId&&
  Number.isFinite(proof.seenAt)&&Date.now()-proof.seenAt>=0&&Date.now()-proof.seenAt<2500;
}
// Navigation is a much stronger action than background monitoring. Even a
// unique conversation must not be replaced while the user is looking at a
// different tab/window. Chrome focus cannot be safely inferred from tab IDs.
async function foregroundHandoffSourceDecision(id,conv){
 const reject=reason=>({ok:false,reason,sourceTabId:id,conversation:conv});
 try{
  const source=await cs3BoundedHandoffSelectionRead(()=>chrome.tabs.get(id));
  if(source?.id!==id||conversationFromUrl(source?.url)!==conv)return reject('source-conversation-changed');
  if(source.active!==true)return reject('source-tab-not-active');
  const windows=await cs3BoundedHandoffSelectionRead(()=>chrome.windows.getAll());
  const focused=windows.filter(w=>w.focused===true);
  // An explicitly focused DIFFERENT Chrome window is an absolute blocker.
  if(focused.length>1||(focused.length===1&&focused[0].id!==source.windowId))
   return reject('source-window-not-focused');
  let proof='chrome-window-focus';
  if(focused.length===0){
   // The live toolbar popup itself is legitimate foreground user attention.
   // Its short-lived source-tab/window Port binds it to this EXACT active tab.
   if(currentHandoffPopupProof(id,source.windowId))proof='active-source-popup';
   else{
    // With no popup proof, require the actual visible focused document.
    // This never permits a background or hidden tab to navigate.
    const observed=(await cs3ExecuteBoundPageScript({target:{tabId:id},func:()=>({
     focused:document.hasFocus(),visible:document.visibilityState==='visible',
     pathname:location.pathname,host:location.hostname
    })}))?.[0]?.result;
    if(!observed?.focused||!observed?.visible||observed.host!=='chatgpt.com'||
       !/^\/c\/[0-9a-f-]{36}(?:\/|$)/i.test(observed.pathname)||
       observed.pathname.slice(3,39).toLowerCase()!==conv)
     return reject('source-document-not-focused');
    proof='focused-chat-document';
   }
  }
  // Re-read both source and window focus after any async page proof.
  const again=await cs3BoundedHandoffSelectionRead(()=>chrome.tabs.get(id));
  if(again?.id!==id||again.active!==true||again.windowId!==source.windowId||
     conversationFromUrl(again.url)!==conv)return reject('source-selection-changed');
  if(proof==='focused-chat-document'||proof==='active-source-popup'){
   const nowFocused=(await cs3BoundedHandoffSelectionRead(()=>chrome.windows.getAll())).filter(w=>w.focused===true);
   if(nowFocused.length>1||(nowFocused.length===1&&nowFocused[0].id!==source.windowId))
    return reject('source-window-focus-changed');
   if(proof==='active-source-popup'&&nowFocused.length===0&&
      !currentHandoffPopupProof(id,source.windowId))return reject('source-popup-no-longer-active');
  }
  return {ok:true,reason:'foreground-source-verified',focusProof:proof,sourceTabId:id,
   sourceWindowId:source.windowId,conversation:conv};
 }catch(_e){return reject('foreground-verification-unavailable')}
}
// Source-selection policy for HANDOFF NAVIGATION (not regular Continue).
// An explicitly approved manual transfer may finish its one-shot countdown
// even when the popup closes or Chrome loses focus, ONLY for a unique source
// conversation and the exact live session-bound transfer. Automated transfers
// retain their independently verified platform-limit and duplicate checks.
// Duplicates fail closed for background navigation, even if one copy is selected.
// Page-state, empty composer, STOP, session, elapsed gate and Send guards are
// reverified by advanceHandoff at the actual navigation boundary.
async function handoffNavigationSourceDecision(h){
 const id=h?.sourceTabId,conv=h?.conversation;
 if(!Number.isInteger(id)||!conv)return {ok:false,reason:'invalid-source'};
 const foreground=await foregroundHandoffSourceDecision(id,conv);
 if(h.source==='manual-user-request'){
  // An explicit one-time HANDOFF NOW / reviewed Restart authorizes navigation
  // in the SAME source tab throughout its short consent lease. Closing the
  // popup or switching to another app must not cancel that already approved
  // 30-second HANDOFF. It still never activates or creates a Chrome tab.
  if(!freshManualHandoffConsent(h))
   return {ok:false,reason:'manual-consent-expired',navigationMode:'blocked'};
  if(foreground.ok)return {...foreground,navigationMode:'foreground'};
  // Background manual navigation is allowed only for the ONE physical copy
  // of this conversation, a live tab/session binding and unrevoked consent.
  // Duplicate conversations, changed URL, STOP and upgrades fail closed.
  const choice=await automaticHandoffSourceDecision(id,conv);
  if(!choice.ok||choice.duplicateCount!==1)
   return {ok:false,reason:choice.ok?'manual-background-duplicate-conversation':choice.reason,
    navigationMode:'blocked',sourceTabId:id,conversation:conv,
    duplicateCount:choice.duplicateCount,foregroundBlocker:foreground.reason};
  if(!await handoffHasConsent(h)||!await verifiedTransferSession(h))
   return {ok:false,reason:'manual-background-consent-or-session-unavailable',
    navigationMode:'blocked',sourceTabId:id,conversation:conv,
    foregroundBlocker:foreground.reason};
  const final=await automaticHandoffSourceDecision(id,conv);
  if(!final.ok||final.duplicateCount!==1||!freshManualHandoffConsent(h))
   return {ok:false,reason:'manual-background-source-or-consent-changed',
    navigationMode:'blocked',sourceTabId:id,conversation:conv};
  return {ok:true,reason:'explicit-manual-unique-source-background',
   navigationMode:'background',focusProof:'fresh-manual-consent-and-bound-session',
   sourceTabId:id,conversation:conv,sourceWindowId:final.sourceWindowId,
   duplicateCount:1,foregroundBlocker:foreground.reason};
 }
 if(foreground.ok)return {...foreground,navigationMode:'foreground'};
 if(!cs3IsAutomaticHandoffSource(h.source))
  return {...foreground,navigationMode:'blocked'};
 const choice=await automaticHandoffSourceDecision(id,conv);
 if(!choice.ok||choice.duplicateCount!==1)
  return {ok:false,reason:choice.ok?'background-duplicate-conversation':choice.reason,
   navigationMode:'blocked',sourceTabId:id,conversation:conv,
   duplicateCount:choice.duplicateCount,foregroundBlocker:foreground.reason};
 if(!await handoffHasConsent(h)||!await verifiedTransferSession(h))
  return {ok:false,reason:'background-consent-or-session-unavailable',navigationMode:'blocked',
   sourceTabId:id,conversation:conv,foregroundBlocker:foreground.reason};
 // Re-read live Chrome state after async consent/session checks. No background
 // permission survives a new duplicate tab, changed URL, or closed source.
 const final=await automaticHandoffSourceDecision(id,conv);
 if(!final.ok||final.duplicateCount!==1)
  return {ok:false,reason:'background-source-selection-changed',navigationMode:'blocked',
   sourceTabId:id,conversation:conv};
 return {ok:true,reason:'sole-conversation-tab-verified',navigationMode:'background',
  focusProof:'unique-conversation-background',sourceTabId:id,conversation:conv,
  sourceWindowId:final.sourceWindowId,duplicateCount:1,
  foregroundBlocker:foreground.reason};
}
// v2.4.71: source policy for AUTOMATIC RECOVERY (cs3-watch sweep) of a safe pre-navigation HANDOFF stop.
// Recovery only rebuilds a fresh, fully re-verified transfer; navigation itself is separately fenced by
// handoffNavigationSourceDecision, which already allows the UNIQUE background copy of a conversation.
// So recovery may not demand the foreground either: a foreground source, or the one-and-only copy of the
// conversation (consent, session and live banner/composer are still re-verified by the caller).
// Duplicate copies still require the focused/active one.
async function cs3AutomaticRecoverySourceDecision(id,conv){
 const foreground=await foregroundHandoffSourceDecision(id,conv);
 if(foreground.ok)return {...foreground,navigationMode:'foreground'};
 const choice=await automaticHandoffSourceDecision(id,conv);
 if(choice.ok&&choice.duplicateCount===1)
  return {ok:true,reason:'unique-background-source-recovery',navigationMode:'background',
   sourceTabId:id,conversation:conv,duplicateCount:1,foregroundBlocker:foreground.reason};
 return {ok:false,reason:choice.ok?'background-duplicate-conversation':choice.reason,
  navigationMode:'blocked',sourceTabId:id,conversation:conv,foregroundBlocker:foreground.reason};
}
// No transcript, prompt or tab URL is retained in the diagnostic journal.
// "requested" means the Chrome navigation API resolved, not that a new
// ChatGPT conversation was created or a HANDOFF message was delivered.
async function recordExtensionNavigation(h,phase,reason=''){
 try{await serialized(async()=>{
  const key=NAVIGATION_AUDIT;
  const old=(await chrome.storage.session.get(key))[key]||[];
  await chrome.storage.session.set({[key]:[...old.slice(-29),{
   at:Date.now(),event:phase,tabId:h.sourceTabId,
   conversation:h.conversation,transferId:h.transferId||null,
   source:h.source||'',reason:String(reason).slice(0,96)
  }]});
 })}catch(_e){} // diagnostics must never weaken the navigation fence
}
function safeManualPreNavigationTakeover(h,id,conv){
 return !!h&&h.conversation===conv&&h.sourceTabId!==id&&
  cs3IsAutomaticHandoffSource(h.source)&&
  ['wait-open','paused','stopped'].includes(h.phase)&&
  (h.phase!=='paused'||h.resumePhase==='wait-open')&&
  (!h.openingAt||(h.phase==='stopped'&&
   h.stopReason==='automatic-handoff-source-not-selected'&&
   h.stoppedDuringPhase==='opening'))&&
  !h.openedAt&&!h.targetTabId&&!h.draftReadyAt&&
  !h.sendingAt&&!h.sentAt&&!h.skipOpenDelay&&!h.openNowRequestedAt&&
  !cs3HandoffHasSendWitness(h);
}
const conversationInSignature=signature=>typeof signature==='string'?/^([0-9a-f-]{36})\|/i.exec(signature)?.[1]?.toLowerCase()||null:null;
// Temporary Chats are not durable HANDOFF destinations. They may show the
// same fresh composer as a normal chat, but they do not persist in history.
const isTemporaryChatUrl=url=>{try{
 const u=new URL(url);
 return u.hostname==='chatgpt.com'&&/^(true|1|yes)$/i.test(u.searchParams.get('temporary-chat')||'');
}catch(_e){return false}};
const isFreshChatUrl=url=>{try{const u=new URL(url);
 return u.hostname==='chatgpt.com'&&['/','/new'].includes(u.pathname)&&!isTemporaryChatUrl(url);
}catch(_e){return false}};
const newTransferId=()=>crypto.randomUUID();
const boundSource=(h,id,conv)=>!!h&&h.sourceTabId===id&&h.conversation===conv;
// storage.local survives Chrome restarts; storage.session does not. The
// session binding ensures a newly reused numerical tab ID cannot inherit an
// older tab's transfer or prompt after restoring the browser/extension.
async function bindTransferSession(h){
 if(!h?.transferId||!Number.isInteger(h.sourceTabId)||!chrome.storage.session)return false;
 const rows=(await chrome.storage.session.get(HSESSION))[HSESSION]||{};
 rows[String(h.sourceTabId)]={conversation:h.conversation,transferId:h.transferId};
 await chrome.storage.session.set({[HSESSION]:rows});return true;
}
async function verifiedTransferSession(h){
 if(!h?.transferId||!Number.isInteger(h.sourceTabId)||!chrome.storage.session)return false;
 try{const rows=(await chrome.storage.session.get(HSESSION))[HSESSION]||{};
  const binding=rows[String(h.sourceTabId)];return binding?.conversation===h.conversation&&binding?.transferId===h.transferId;
 }catch(_e){return false}
}
const legacyConversation=s=>s?((typeof s.conversation==='string'&&s.conversation)||s.pending?.conversation||s.deliveryRetry?.conversation||conversationInSignature(s.lastDone)||null):null;
// A confirmed continuation belongs to the tab that actually sent it. Keep
// peer tab displays unchanged even when the same conversation URL is open
// twice. The canonical ledger can still advance for deduplication/safety.
function isolateOtherTabCounts(all,conv,originTabId,delta){
 if(!Number.isInteger(delta)||delta===0)return;
 for(const [key,row] of Object.entries(all)){
  if(key===String(originTabId)||legacyConversation(row)!==conv)continue;
  const oldOffset=row.counterScopeConversation===conv&&Number.isSafeInteger(row.counterOffset)
   ?row.counterOffset:0;
  all[key]={...row,counterScopeConversation:conv,counterOffset:oldOffset+delta};
 }
}

// COUNT is cumulative across an authenticated HANDOFF chain. Maximum now fences
// the SAME cumulative number shown in the popup. A new chat cannot reset it.
// Per-chat segmentCount remains available for diagnostics and migrations only.
const segmentCount=s=>Math.max(0,Number.isInteger(s?.segmentCount)?s.segmentCount:(s?.count||0));
// The conversation ledger is shared for once-only send and HANDOFF deduplication.
// A visible COUNT reset/restore is tab-scoped: its signed offset is applied only
// while that SAME tab displays the conversation where the user changed COUNT.
// Thus a second tab on the same conversation cannot inherit somebody else's reset.
function visibleCount(local,ledger,conv){
 const total=Math.max(0,Number.isInteger(ledger?.count)?ledger.count:0);
 const offset=local?.counterScopeConversation===conv&&Number.isSafeInteger(local.counterOffset)
  ?local.counterOffset:0;
 return Math.max(0,total-offset);
}
const scopedMaximumReached=(local,ledger,conv)=>
 maximumReached({...local,count:visibleCount(local,ledger,conv)});
// A single authoritative guard used by every continuation claim/observation.
// Do not decrement or clamp an existing counter if Maximum is lowered later.
const maximumReached=s=>!!s && !s.settings?.unlimited &&
 Number.isFinite(s.settings?.maxContinues) && Math.max(0,s.count||0)>=s.settings.maxContinues;
// A HANDOFF authorizes only its own transfer message. It does not grant
// unattended Continue permission in the destination chat. Older versions
// could persist a tab as enabled by 'handoff-followup'; revoke that legacy
// implicit permission without touching unconfirmed send claims or COUNT.
function implicitHandoffAutoContinue(state){
 return !!state&&state.enabled===true&&state.activationReason==='handoff-followup';
}
function revokeImplicitHandoffAutoContinue(state){
 if(!implicitHandoffAutoContinue(state))return state;
 return {...state,enabled:false,paused:false,
  pending:state.pending?.claimedAt?state.pending:null,
  activationReason:'handoff-followup-revoked',activationAt:Date.now()};
}
function explicitlyEnabledHandoffDestination(h,state){
 return !!h&&!!state&&state.enabled===true&&
  ['user-enabled','user-resumed'].includes(state.activationReason)&&
  Number.isFinite(state.activationAt)&&Number.isFinite(h.preparedAt)&&
  state.activationAt>=h.preparedAt;
}
// Carry Auto Continue only across a VERIFIED AUTOMATIC handoff from the
// same, explicitly enabled source tab. A manual handoff from an OFF tab
// authorizes one transfer message only. Never authorize unrelated tabs.
function verifiedAutoHandoffRunConsent(h,source){
 if(!h||h.phase!=='submitted'||!cs3IsAutomaticHandoffSource(h.source)||
    !Number.isInteger(h.sourceTabId)||h.sourceTabId!==h.targetTabId||
    !Number.isFinite(h.preparedAt)||!Number.isFinite(h.sentAt)||
    !source||source.paused===true||
    ['user-disabled','user-stopped'].includes(source.activationReason)||
    Number(source.lastExplicitStopAt||0)>=h.preparedAt)return false;
 // The source tab has ALREADY navigated to a blank composer. The per-tab
 // state then resets to OFF/conversation:null; it is not a revocation of
 // the verified source's original automatic HANDOFF consent. The durable
 // transfer-specific proof was captured while the old /c/ URL still existed.
 const proof=h.postNavigationAutoConsent;
 const navigated=proof?.transferId===h.transferId&&
  proof.conversation===h.conversation&&proof.sourceTabId===h.sourceTabId&&
  Number.isFinite(proof.approvedAt)&&proof.approvedAt>=h.preparedAt&&
  proof.approvedAt<=h.sentAt&&h.sentAt-proof.approvedAt<=5*60*1000&&
  (!source.conversation||source.conversation===h.conversation);
 const original=source.conversation===h.conversation&&source.enabled===true&&
  ['user-enabled','user-resumed','verified-handoff-source-carried'].includes(source.activationReason)&&
  Number.isFinite(source.activationAt)&&source.activationAt<=h.sentAt;
 return !!(original||navigated);
}
// A submitted HANDOFF stamps a single target tab. Only its first new
// conversation may consume the carried total, and only after the worker
// verifies the matching submitted transfer in durable storage.
async function applySubmittedCarry(all,ledgers,id,conv){
 const tab=all[String(id)],carry=tab?.handoffCountCarry;
 if(!conv||!carry||!Number.isInteger(carry.count)||carry.count<0||
    typeof carry.sourceConversation!=='string'||carry.sourceConversation===conv)return false;
 if(Date.now()-carry.sentAt>24*60*60*1000){delete tab.handoffCountCarry;return true}
 const records=await read(HKEY,{}),h=records[carry.sourceConversation];
 if(h?.phase!=='submitted'||h?.sentAt!==carry.sentAt||h?.targetTabId!==id||
    h.conversation!==carry.sourceConversation)return false;
 const ledger=ledgers[conv];if(!ledger)return false;
 if(!ledger.carriedFrom?.[carry.sourceConversation]){
  const before=segmentCount(ledger);
  isolateOtherTabCounts(all,conv,id,carry.count);
  ledger.count=Math.max(0,ledger.count||0)+carry.count;
  ledger.segmentCount=before;
  ledger.carriedFrom={...(ledger.carriedFrom||{}),[carry.sourceConversation]:carry.sentAt};
 }
 // Consume the once-only COUNT marker. Never restore Auto Continue
 // permission from HANDOFF; explicit consent belongs to the destination.
 delete tab.handoffCountCarry;
 return true;
}
// Only an explicit user action persists a disabled preference. Reopened tabs may
// recover a previously-enabled conversation without enabling unrelated tabs.
const freshTab=async()=>({enabled:false,paused:false,settings:await settings(),count:0,lastDone:null,pending:null,activationReason:'new-tab-default-off'});
function recordLegacyRunPreference(ledger,all,conv){
 if(!ledger||typeof ledger.desiredEnabled==='boolean')return false;
 if(Object.values(all).some(x=>x?.enabled===true&&legacyConversation(x)===conv)){
  ledger.desiredEnabled=true;ledger.desiredReason='migrated-active-tab';ledger.desiredChangedAt=Date.now();
  return true;
 }
 return false;
}



function legacyProgress(all,conv){
 let best=null;
 for(const candidate of Object.values(all)){
  if(legacyConversation(candidate)!==conv)continue;
  if(!best||(candidate.count||0)>(best.count||0))best=candidate;
 }
 return best;
}
function initializeLedger(ledgers,all,conv){
 if(!conv)return null;
 if(!ledgers[conv]){
  const old=legacyProgress(all,conv);
  ledgers[conv]={count:Math.max(0,old?.count||0),segmentCount:Math.max(0,old?.count||0),lastDone:old?.lastDone||null,
   deliveryRetry:old?.deliveryRetry?.conversation===conv?old.deliveryRetry:null,
   securityRetry:null,
   ownerTabId:null,ownerSeenAt:0,initializedAt:Date.now(),migratedLegacyCount:old?.count||0};
  return true;
 }
 return false;
}
// A PRE-click claim has no authorization to click Send: MARK_CLICKED must
// atomically persist phase='clicked' BEFORE the content page can click. A
// closed tab with only a pre-click record therefore cannot have clicked by
// this code path. No other (including unknown) phase qualifies.
function provablyUnsentClosedTabClaim(record){
 return !!record&&record.phase==='pre-click'&&
  Number.isInteger(record.sourceTabId)&&Number.isFinite(record.claimedAt)&&
  record.claimedAt>0&&Number.isFinite(record.recordedAt)&&record.recordedAt>0;
}
function resolveProvenPreclickFence(ledger){
 const prior=ledger?.uncertainCrossTabSend;
 if(!provablyUnsentClosedTabClaim(prior))return false;
 // This is a non-send, non-crediting recovery. Do not infer a transcript turn.
 ledger.lastClosedTabRecovery={kind:'pre-click-never-authorized',at:Date.now(),
  claimedAt:prior.claimedAt,recordedAt:prior.recordedAt};
 delete ledger.uncertainCrossTabSend;
 return true;
}
function mergedTab(state,ledger,conv){return {...state,
 // A physical tab can navigate to another conversation without a new tab ID.
 // Never treat permission from its previous conversation as an Enable here.
 // Keep the raw stored source state until an in-flight HANDOFF completes,
 // so its one-shot transfer consent is not broken during navigation.
 enabled:state?.enabled===true&&(!state.conversation||state.conversation===conv),
 settings:normalizedSettings(state?.settings),pending:(state.conversation&&state.conversation!==conv)||(state.pending?.conversation&&state.pending.conversation!==conv)?null:state.pending,conversation:conv||null,
 count:ledger?visibleCount(state,ledger,conv):0,segmentCount:ledger?segmentCount(ledger):0,lastDone:ledger?.lastDone??null,
 deliveryRetry:ledger?.deliveryRetry??null,errorContinue:ledger?.errorContinue??null,securityRetry:ledger?.securityRetry??null,handoff:ledger?.handoff??null,
 ownerTabId:ledger?.ownerTabId??null,sendSafetyBlock:ledger?.uncertainCrossTabSend?{reason:'closed-tab-unconfirmed',phase:ledger.uncertainCrossTabSend.phase||'unknown',recordedAt:ledger.uncertainCrossTabSend.recordedAt||null,claimedAt:ledger.uncertainCrossTabSend.claimedAt||null,
 sourceSignature:ledger.uncertainCrossTabSend.sourceSignature||null,
 claimedPhrase:ledger.uncertainCrossTabSend.claimedPhrase??null}:null,
 closedTabRecovery:ledger?.lastClosedTabRecovery?{
  kind:ledger.lastClosedTabRecovery.kind||'unknown',
  at:ledger.lastClosedTabRecovery.at||null}:null,recoveryAppliedAt:state?.countRecoveryAt??ledger?.recovery?.at??null,migratedLegacyCount:ledger?.migratedLegacyCount??0};}
