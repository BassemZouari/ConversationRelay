'use strict';
// SmartContinue-owned module (not vendor code). Timing mode, worker side.
//
// Per-conversation choice: pause instead of continuing when the reply to a
// continuation took less than the chosen threshold. Off by default.
//
// Storage: one owned key, separate from the vendor's tab, ledger, default and
// HANDOFF records, so none of them inherits or migrates the choice. A HANDOFF
// to a new conversation therefore starts with Timing off, and Save DEFAULT
// never includes it.
//
// The same policy runs at observation, rebase, claim and click authorization.
// A mode verdict can only veto an existing transaction.
//
// Loaded by importScripts from engine/index.js. Popup commands CS3_SC_TIMING_GET
// and CS3_SC_TIMING_SET arrive through the vendor router after its popup
// document-binding check (one hook in 05-monitor-and-message-entry.js).
const SC_TIMING_KEY='smartcontinue:timing:v1';
const SC_TIMING_LEGACY_PREFIX='cs3:conversation-settings:';
const SC_TIMING_LEGACY_LEDGER='cs3:conversations';
const SC_TIMING_THRESHOLDS=Object.freeze([3000,5000,10000,15000,20000,30000,60000]);
const SC_TIMING_MAX_CONVERSATIONS=500;
const SC_TIMING_READ_TIMEOUT_MS=5000;
const SC_SMART_REASONS=Object.freeze({
 CONTINUE:['concrete-next-action','continuation-offer','next-milestone-after-progress'],
 COMPLETED:['deliverable-and-reported-verification','reported-completion'],
 HUMAN_REQUIRED:['explicit-user-action','question-to-user'],BLOCKED:['explicit-blocker','stop-requested','repeated-reply'],
 UNCERTAIN:['missing-context','conflicting-evidence','insufficient-evidence','quoted-content','tentative-progress','unseen-request','addresses-user','reported-limit']
});
// Unclear replies that pause even under the continuation-first default: no
// reply could be read, or its end hands the turn to the user or reports a
// limit (smart.js, unclearGate).
// A reply that is only quoted or code text (quoted-content) leaves nothing
// to check, so it pauses too.
const SC_SMART_UNCLEAR_PAUSES=new Set(['missing-context','quoted-content','addresses-user','reported-limit']);

const scTimingValidConversation=c=>typeof c==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(c);

// Pure classification of one measured interval against a threshold.
// null = long enough (schedule normally); otherwise the pause reason.
function scTimingClassify(thresholdMs,evidence){
 if(!SC_TIMING_THRESHOLDS.includes(thresholdMs))return null;
 const lo=evidence?.lowerMs,hi=evidence?.upperMs;
 if(evidence?.qualified!==true||!Number.isFinite(lo)||!Number.isFinite(hi)||lo<0||hi<lo||hi>1800000)return 'unknown';
 if(hi<thresholdMs)return 'short';
 if(lo>=thresholdMs)return null;
 return 'threshold-overlap';
}

function scTimingSanitize(raw){
 const out={};
 const map=raw&&typeof raw==='object'&&!Array.isArray(raw)&&raw.byConversation&&typeof raw.byConversation==='object'?raw.byConversation:{};
 for(const [conversation,row] of Object.entries(map)){
  if(!scTimingValidConversation(conversation)||!row)continue;
  const at=Number.isFinite(row.at)?row.at:0;
  // Rows saved before 0.4.0 carry allowUncertain; continuation-first replaces
  // it, so they read with the new default.
  if(row.mode==='smart')out[conversation]={mode:'smart',pauseUnclear:row.pauseUnclear===true,at};
  else if(SC_TIMING_THRESHOLDS.includes(row.thresholdMs))out[conversation]={thresholdMs:row.thresholdMs,at};
 }
 return out;
}

// In-memory copy, refreshed from storage on first use after a worker start
// and on every change to the key from any extension context.
let scTimingCache=null,scTimingReadInFlight=null;
try{
 chrome.storage.onChanged.addListener((changes,area)=>{
  if(area==='local'&&changes&&Object.hasOwn(changes,SC_TIMING_KEY))scTimingCache=null;
 });
}catch(_e){}
async function scTimingReadChoices(){
 const storage=chrome.storage.local;
 const raw=(await storage.get(SC_TIMING_KEY))?.[SC_TIMING_KEY];
 const choices=scTimingSanitize(raw);
 if(raw?.v===2||typeof storage.getKeys!=='function')return choices;
 // RC3 stored Timing inside ordinary settings. Read only the old scoped
 // records, then mark the import complete so choosing Off cannot revive one.
 const keys=(await storage.getKeys()).filter(key=>key.startsWith(SC_TIMING_LEGACY_PREFIX)&&
  scTimingValidConversation(key.slice(SC_TIMING_LEGACY_PREFIX.length)));
 const legacy=await storage.get([...keys,SC_TIMING_LEGACY_LEDGER]);
 const ledger=legacy[SC_TIMING_LEGACY_LEDGER]||{};
 const conversations=new Set([...Object.keys(ledger),...keys.map(key=>key.slice(SC_TIMING_LEGACY_PREFIX.length))]);
 for(const conversation of conversations){
  if(!scTimingValidConversation(conversation)||Object.hasOwn(choices,conversation))continue;
  const rows=[legacy[SC_TIMING_LEGACY_PREFIX+conversation],ledger[conversation]?.settingsSnapshot];
  const latest=rows.filter(row=>Number.isFinite(row?.at)&&(
   row.settings?.timingMinMs===0&&row.settings?.timingConversation==null||
   row.settings?.timingConversation===conversation&&SC_TIMING_THRESHOLDS.includes(row.settings?.timingMinMs)))
   .sort((a,b)=>b.at-a.at)[0];
  if(latest?.settings.timingMinMs)choices[conversation]={thresholdMs:latest.settings.timingMinMs,at:latest.at};
 }
 await storage.set({[SC_TIMING_KEY]:{v:2,byConversation:choices}});
 return choices;
}
async function scTimingChoices(){
 if(scTimingCache)return scTimingCache;
 // Keep the underlying read/migration single-flight even if a caller stops
 // waiting. A second attempt must not race a late migration write.
 scTimingReadInFlight??=scTimingReadChoices().then(choices=>scTimingCache=choices).finally(()=>{scTimingReadInFlight=null});
 let timer=null;
 try{
  return await Promise.race([scTimingReadInFlight,
   new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error('timing-read-timeout')),SC_TIMING_READ_TIMEOUT_MS)})]);
 }finally{clearTimeout(timer)}
}
async function scContinuationChoice(conversation){
 if(!scTimingValidConversation(conversation))return null;
 return (await scTimingChoices())[conversation]||null;
}
function scSmartSelected(conversation){
 return scTimingCache?.[conversation]?.mode==='smart';
}

// Serialize writes from this worker (two popups, or quick changes).
let scTimingWriteChain=Promise.resolve();
function scContinuationSetChoice(conversation,choice){
 const run=async()=>{
  scTimingCache=null;
  const choices={...await scTimingChoices()};
  if(!choice)delete choices[conversation];
  else{
   if(!Object.hasOwn(choices,conversation)&&Object.keys(choices).length>=SC_TIMING_MAX_CONVERSATIONS)
    throw new Error('Continuation settings limit reached. Switch another conversation to Standard first.');
   choices[conversation]={...choice,at:Date.now()};
  }
  await chrome.storage.local.set({[SC_TIMING_KEY]:{v:2,byConversation:choices}});
  scTimingCache=choices;
  return choice;
 };
 const write=()=>typeof serialized==='function'?serialized(run,'continuation-mode-change'):run();
 const next=scTimingWriteChain.then(write,write);
 scTimingWriteChain=next.catch(()=>{});
 return next;
}

// Smart is continuation-first: a clear next step and an unclear reply both
// continue, unless the reply's end needs the user (SC_SMART_UNCLEAR_PAUSES) or
// the user chose "Pause when the next step is unclear". Missing transport or
// observation evidence is outside that choice.
async function scContinuationDecision(conversation,timingEvidence,smartEvidence,reportThreshold=false){
 let choice;
 try{choice=await scContinuationChoice(conversation)}
 catch(_e){return {timingPause:'unknown',timingThresholdMs:0}}
 if(!choice)return null;
 if(choice.mode==='smart'){
  const valid=typeof smartEvidence?.status==='string'&&Object.hasOwn(SC_SMART_REASONS,smartEvidence.status)&&
   SC_SMART_REASONS[smartEvidence.status].includes(smartEvidence.reason);
  const status=valid?smartEvidence.status:'UNCERTAIN';
  const reason=valid?smartEvidence.reason:'missing-context';
  if(status==='CONTINUE'||status==='UNCERTAIN'&&!choice.pauseUnclear&&!SC_SMART_UNCLEAR_PAUSES.has(reason))
   return {smartDecision:status,smartDecisionReason:reason};
  return {smartPause:status,smartPauseReason:reason};
 }
 const reason=scTimingClassify(choice.thresholdMs,timingEvidence);
 return reason?{timingPause:reason,timingThresholdMs:choice.thresholdMs}:reportThreshold?{timingThresholdMs:choice.thresholdMs}:null;
}
const scTimingFailures=new Set(['no-observed-send','missing-origin-identity','no-exact-user-confirmation',
 'unbound-user','unbound-reply','no-terminal-evidence','origin-identity-lost','generation-not-observed',
 'idle-not-observed','observation-gap','conversation-changed','invalid-sample','manual-input','manual-submit',
 'manual-stop-or-retry','click-threw','observer-error','runtime-stopped','superseded','next-send','send-unverified',
 'user-unobserved-before-virtualization']);
const scTimingUserId=value=>typeof value==='string'&&/^(?:id:[a-z0-9_-]{1,256}|dom:[1-9]\d{0,8})$/i.test(value);

function scTimingDeliveryReceipt(p,msg,sender){
 if(!p.timingDocument||p.timingDocument!==sender.documentId||
    !msg.claimToken||p.claimToken!==msg.claimToken||
    !msg.timingWitness||!['confirmed-user-turn','confirmed-post-click-generation','ordered-transcript-post-click'].includes(msg.evidence))return null;
 const userId=scTimingUserId(msg.timingWitness?.userId)?msg.timingWitness.userId:null;
 return {conversation:p.conversation,originSignature:p.signature,claimToken:p.claimToken,
  documentId:p.timingDocument,userId};
}

function scTimingBoundEvidence(state,evidence,documentId){
 if(evidence?.qualified!==true)return evidence;
 const receipt=state.timingReceipt;
 return receipt?.conversation===state.pending.conversation&&receipt.documentId===documentId&&
  receipt.claimToken===evidence.claimToken&&scTimingUserId(evidence.userId)&&
  (!receipt.userId||receipt.userId===evidence.userId)?evidence:{qualified:false,reason:'send-unverified'};
}

// Explicit Start (CS3_ENABLE from the popup, the chip or a shortcut) is
// recorded as activationReason 'user-enabled' with activationAt. The content
// monitor reports that time on its first observation only when it saw no
// generation since then; the worker accepts it within this window, for the
// first new countdown only. Passive restoration (worker or browser restart,
// tab restore, navigation, HANDOFF carry, a mode change) never qualifies.
const SC_ACTIVATION_WINDOW_MS=60000;
// Temporal eligibility: a Start supplies only the duration Timing could not
// measure for a reply that was finished before Relay watched it. It never
// overrides a Smart verdict, of any kind: in Smart, a Start only turns Relay
// on. Timing "unknown" with no threshold means the mode itself could not be
// read, so it is not overridden either.
const scActivationOverridable=decision=>!decision?.smartPause&&
 decision?.timingPause==='unknown'&&decision.timingThresholdMs>0;
// Lifecycle eligibility: the Start must be this conversation's, seen in this
// Chrome document with nothing generating and this reply last
// (relayStartSnapshot), and the mode must have been chosen before the Start
// arrived: choosing Timing afterwards is not a Start in Timing.
function scActivationGrant(local,msg,conversation,{documentId=null,modeChosenAt=null,now=Date.now()}={}){
 const at=msg?.activationAt;
 return Number.isFinite(at)&&local?.activationReason==='user-enabled'&&local.activationAt===at&&
  local.activationGrantUsed!==at&&!!conversation&&local.activationConversation===conversation&&
  !!documentId&&local.activationDocumentId===documentId&&
  !!local.activationMessageId&&msg.activationTurn===local.activationMessageId&&
  Number.isFinite(local.activationRequestedAt)&&local.activationRequestedAt<=at&&
  Number.isFinite(modeChosenAt)&&modeChosenAt<local.activationRequestedAt&&
  now-at>=0&&now-local.activationRequestedAt<=SC_ACTIVATION_WINDOW_MS;
}

// All normal countdown paths converge on the final durable click fence. A
// decision belongs to this conversation and exact source, including text
// outside the prefix/suffix used by the legacy delivery signature.
async function scReviewPending(x,msg,annotate=false,documentId=null){
 const p=x.pending;
 const evidence=msg.policy?.signature===p.signature&&msg.policy.conversation===p.conversation&&
  /^[0-9a-f]{64}$/.test(msg.policy.digest)?msg.policy:null;
 const timing=scTimingBoundEvidence(x,evidence?.timing,documentId);
 const decision=await scContinuationDecision(p.conversation,timing,evidence?.smart,true);
 if(decision?.timingPause==='unknown')decision.timingEvidenceReason=scTimingFailures.has(timing?.reason)?
  timing.reason:'measurement-unavailable';
 if(!decision?.smartPause&&!decision?.timingPause)
  return annotate?{...x,pending:{...p,...decision}}:null;
 const reason=decision.smartPauseReason||decision.timingPause;
 const stamp=evidence&&decision.timingThresholdMs!==0?
  [evidence.digest,reason,decision.timingThresholdMs||0].join('/'):null;
 // A Start's acknowledgement belongs to the Chrome document it was given in;
 // a reload or replacement document reviews the reply again.
 const startElsewhere=!!p.activationStart&&!!p.activationDocumentId&&p.activationDocumentId!==documentId;
 if(stamp&&p.reviewAcknowledged===stamp&&!startElsewhere)return annotate?x:null;
 // An explicit Start in Timing supplies the duration Timing could not
 // measure for the reply that was already finished when the user started.
 // It acknowledges this exact reviewed reply once, as Resume would. A
 // measured short reply and every Smart verdict still hold.
 if(stamp&&x.activationGrant===true&&annotate&&scActivationOverridable(decision)){
  const acknowledged={...p,reviewStamp:stamp,reviewAcknowledged:stamp,
   activationStart:'timing',activationDocumentId:documentId};
  if(decision.timingThresholdMs)acknowledged.timingThresholdMs=decision.timingThresholdMs;
  return {...x,pending:acknowledged};
 }
 // This runs only before a click can be authorized. A clicked journal entry
 // is never released by policy review, including after a worker restart.
 if(p.phase==='clicked')throw new Error('policy-review-after-click');
 const {activationStart:_start,activationDocumentId:_document,...held}=p;
 return {...x,paused:true,pending:{...held,...decision,reviewStamp:stamp,reviewAcknowledged:null,
  claimedAt:null,phase:'scheduled',pauseRemainingMs:Math.max(0,p.dueAt-Date.now())}};
}

async function scIncoming(msg,sender){
 if(sender?.tab||typeof isPrivacyPopup!=='function'||!isPrivacyPopup(sender))return {ok:false,error:'extension-popup-only'};
 // pageConversation was verified against the live document by the router.
 const conversation=msg.pageConversation;
 if(msg.type==='CS3_SC_TIMING_GET'){
  try{
   const choice=await scContinuationChoice(conversation);
   return {ok:true,conversation:scTimingValidConversation(conversation)?conversation:null,
    mode:choice?.mode==='smart'?'smart':choice?.thresholdMs?'timing':'standard',
    thresholdMs:choice?.thresholdMs||0,pauseUnclear:choice?.pauseUnclear===true,thresholds:SC_TIMING_THRESHOLDS};
  }
  catch(e){return {ok:false,error:'timing-read-failed: '+String(e?.message||e)}}
 }
 if(msg.type==='CS3_SC_TIMING_SET'||msg.type==='CS3_SC_SMART_SET'){
  if(!scTimingValidConversation(conversation))return {ok:false,error:'conversation-required'};
  if(msg.expectedConversation!==conversation)return {ok:false,error:'conversation-changed'};
  const smart=msg.type==='CS3_SC_SMART_SET',t=msg.thresholdMs;
  if(smart?typeof msg.pauseUnclear!=='boolean':t!==0&&!SC_TIMING_THRESHOLDS.includes(t))
   return {ok:false,error:smart?'invalid-smart-policy':'invalid-threshold'};
  const choice=smart?{mode:'smart',pauseUnclear:msg.pauseUnclear}:t?{thresholdMs:t}:null;
  try{
   await scContinuationSetChoice(conversation,choice);
   return {ok:true,conversation,mode:smart?'smart':t?'timing':'standard',thresholdMs:choice?.thresholdMs||0,pauseUnclear:choice?.pauseUnclear===true};
  }catch(e){return {ok:false,error:'mode-write-failed: '+String(e?.message||e)}}
 }
 return {ok:false,error:'unsupported-smartcontinue-command'};
}

// Copy legacy choices before any new popup can replace the vendor snapshot.
void scTimingChoices().catch(()=>{});
