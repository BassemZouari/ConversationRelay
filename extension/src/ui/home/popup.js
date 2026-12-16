'use strict';
let tabId=null;const el=id=>document.getElementById(id);
// A standalone update window is itself Chrome's current window. Resolve the
// last focused *normal* browser window instead of treating the extension page
// as the target. Never guess across arbitrary ChatGPT tabs.
async function cs3PopupActiveTabQuery(){
 const local=await chrome.tabs.query({active:true,currentWindow:true});
 if(local?.[0]?.url?.startsWith('https://chatgpt.com/'))return local;
 if(location.protocol!=='chrome-extension:'||!location.search.includes('updateWindow=1'))return local;
 try{
  const normal=await chrome.windows.getLastFocused({windowTypes:['normal']});
  if(!Number.isInteger(normal?.id))return local;
  const selected=await chrome.tabs.query({active:true,windowId:normal.id});
  return selected?.[0]?.url?.startsWith('https://chatgpt.com/')?selected:local;
 }catch(_error){return local;}
}

const I18N=window.CS3_I18N;
I18N?.monitor(document.body);
window.CS3_GRAPHIC_TOOLTIPS?.install({mode:"popup"});
const uiText=value=>I18N?.t(value)??value;
const uiFormat=(key,vars)=>I18N?.format(key,vars)??Object.entries(vars||{}).reduce((s,[k,v])=>s.replaceAll('{'+k+'}',String(v)),key);
const cleanUiText=value=>String(value??'').replace(/\s*[—–]\s*/g,' · ').replace(/\s+/g,' ').trim().replace(/\.\s*\./g,'.');
// Dynamic notices keep their canonical template so language changes can
// re-render them, rather than freezing a sentence in the previous language.
// Keep rarely-needed status explanations available without letting their
// variable-length text push the footer, settings or other controls offscreen.
// These controls are presentation-only; send safety/engine state is untouched.
let statusNoticeOpen=false;
const statusNoticePanels=['sendSafetyWarning','staleClickedRecovery'];
function syncStatusNoticeDetails(s){
 const toggle=el('statusDetailsToggle'),popover=el('statusNoticePopover');
 if(!toggle||!popover)return;
 const available=statusNoticePanels.some(id=>{const n=el(id);return !!n&&!n.hidden});
 if(!available)statusNoticeOpen=false;
 toggle.hidden=!available;
 popover.hidden=!available||!statusNoticeOpen;
 toggle.setAttribute('aria-expanded',String(available&&statusNoticeOpen));
 const he=String(I18N?.language||'en').toLowerCase().startsWith('he');
 const label=el('statusDetailsLabel');
 if(label)label.textContent=uiText('Details');
 toggle.setAttribute('aria-label',uiText('Show details'));
 toggle.title=uiText('Show details');
 el('statusNoticeHeading').textContent=uiText('Status details');
 el('statusDetailsClose').setAttribute('aria-label',uiText('Close details'));
 const actionable=!el('staleClickedRecovery')?.hidden;
 toggle.classList.toggle('requires-action',actionable||!!s?.sendSafetyBlock);
}
function closeStatusNoticeDetails(restoreFocus=false){
 if(!statusNoticeOpen)return;
 statusNoticeOpen=false;
 const pop=el('statusNoticePopover'),button=el('statusDetailsToggle');
 if(pop)pop.hidden=true;
 if(button){button.setAttribute('aria-expanded','false');if(restoreFocus)button.focus()}
}
function toggleStatusNoticeDetails(){
 if(el('statusDetailsToggle')?.hidden)return;
 statusNoticeOpen=!statusNoticeOpen;
 el('statusNoticePopover').hidden=!statusNoticeOpen;
 el('statusDetailsToggle').setAttribute('aria-expanded',String(statusNoticeOpen));
}
const formattedNotices=new Map();
const rememberFormatted=(node,key,vars)=>{formattedNotices.set(node,{key,vars});node.textContent=uiFormat(key,vars)};
const retranslateFormatted=()=>{for(const [node,{key,vars}] of formattedNotices){if(node.isConnected)node.textContent=uiFormat(key,vars);else formattedNotices.delete(node)}};
// Always show the actual installed version, not a stale static footer label.
if(el('footerVersion')){const manifest=chrome.runtime.getManifest();el('footerVersion').textContent='v'+(manifest.version_name||manifest.version)}
if(el('debugVersion'))el('debugVersion').textContent='v'+chrome.runtime.getManifest().version;
// The popup must be reactive while it stays open. Chrome's service worker writes
// shared durable progress into cs3:conversations; its write does not otherwise update
// this popup until it is reopened.
let activeConversation=null,lastDisplayedState=null;
// The processed-reply flag is only a durable send ledger, NOT proof that the
// current ChatGPT page can accept another continuation. Bind the recovery UI
// to the existing read-only page guard. Unknown/expired probes fail closed.
let processedRecoveryPageProof=null;
function processedRecoveryEligibility(s){
 const p=processedRecoveryPageProof;
 return !!p&&p.tabId===tabId&&p.conversation===s?.conversation&&
  p.lastDone===s?.lastDone&&p.count===s?.count&&Date.now()-p.checkedAt<4000&&
  p.guard?.ok===true&&p.guard?.conversation===s.conversation&&
  p.guard?.generating===false&&p.guard?.composerEmpty===true&&
  p.guard?.securityBlocked!==true&&p.guard?.limitBlocked!==true&&
  p.guard?.deliveryBlocked!==true&&p.guard?.lastAssistantRole==='assistant'&&
  p.guard?.lastAssistantSignature===s.lastDone;
}
function processedRecoveryDeliveryError(s){
 const p=processedRecoveryPageProof;
 return !!p&&p.tabId===tabId&&p.conversation===s?.conversation&&
  p.lastDone===s?.lastDone&&p.count===s?.count&&Date.now()-p.checkedAt<4000&&
  p.guard?.ok===true&&p.guard?.conversation===s.conversation&&p.guard?.deliveryBlocked===true;
}
async function checkProcessedRecoveryPage(s){
 // No injection, no Send, and no mutation of the conversation or send ledger.
 const id=tabId;
 processedRecoveryPageProof=null;
 if(!Number.isInteger(id)||!s?.enabled||s.paused||s.pending||s.handoff||
    typeof s.lastDone!=='string'||!s.conversation)return;
 try{
  const guard=await boundPopupTabMessage(id,{type:'CS3_STALE_CLICKED_GUARD'});
  if(tabId===id)processedRecoveryPageProof={tabId:id,conversation:s.conversation,
   lastDone:s.lastDone,count:s.count,checkedAt:Date.now(),guard};
 }catch(_e){/* Unavailable page proof never exposes a recovery action. */}
}

// A toolbar popup is destroyed as soon as it closes. Do not make TEXT depend
// on a delayed autosave timer surviving that destruction. The tiny per-tab
// journal is written on every input; normal settings saves still use the
// existing worker transaction and update Delay/Maximum/Unlimited together.
const PHRASE_DRAFT_PREFIX='cs3:phrase-draft:';
let phraseDraft=null;
const phraseDraftKey=()=>PHRASE_DRAFT_PREFIX+tabId;
async function loadPhraseDraft(){
 if(!Number.isInteger(tabId))return;
 const record=(await chrome.storage.local.get(phraseDraftKey()))[phraseDraftKey()];
 if(record&&typeof record.phrase==='string')phraseDraft=record.phrase;
}
function persistPhraseDraft(){
 if(!Number.isInteger(tabId))return;
 phraseDraft=el('phrase').value;
 // Commit each edit directly to durable local storage. Even if a popup is
 // dismissed before CS3_SETTINGS completes, the worker can recover the four
 // controls from this tiny journal. The existing phrase-draft cleanup handles
 // closed tab IDs; no new storage namespace or permission is required.
 const record={phrase:phraseDraft,settings:settings(),at:Date.now()};
 const changes={[phraseDraftKey()]:record};
 // A restored Chrome session has a NEW tab ID. Mirror only the settings
 // under the known chat ID; do not mirror Enabled, COUNT or send state.
 if(activeConversation&&/^[a-f0-9-]{36}$/i.test(activeConversation))
  changes['cs3:conversation-settings:'+activeConversation]=record;
 void chrome.storage.local.set(changes)
  .catch(e=>feedback(uiFormat('Settings could not be saved: {reason}',{reason:String(e)})));
}

let liveRevision=0,liveSyncRunning=false,liveSyncAgain=false,liveSyncTimer=null;

// Capture the actual Chrome document AND SPA route when a popup command
// is clicked. The popup can outlive a route change in its selected tab.
// Read-only polling is deliberately excluded to avoid repeated injections.
const popupReadOnlyCommands=new Set([
 'CS3_STATE','CS3_PASSIVE_DIAG','CS3_DEBUG','CS3_HANDOFF_STATUS',
 'CS3_HANDOFF_BLOCKER_GET',
 'CS3_HANDOFF_SOURCE_PREFLIGHT',
 'CS3_HANDOFF_STATS','CS3_BETA_STATUS',
 'CS3_RESUME_AT_STATUS','CS3_PRIVACY_STATUS','CS3_PRIVACY_DELETE_SAVED',
 'CS3_NIGHT_TRACE','CS3_QUEUE_HEALTH'
]);
// The page a command is for: its conversation and Chrome document.
const popupPageBinding=async()=>{
 if(!Number.isInteger(tabId))return {ok:false,error:'popup-tab-unavailable'};
 try{
  const [shot]=await chrome.scripting.executeScript({target:{tabId,frameIds:[0]},
   func:scChatPageIdentity});
  if(shot?.frameId!==0||!/^https:\/\/chatgpt\.com(?:\/|$)/.test(shot.result?.href||''))
   return {ok:false,error:'popup-page-identity-unavailable'};
  return {ok:true,pageConversation:shot.result.conversation,popupDocumentId:shot.documentId||null};
 }catch(_e){return {ok:false,error:'popup-page-identity-unavailable'};}
};
// A command bound earlier (pageBinding, from popupPageBinding) is for that
// page; the worker refuses it if the tab shows another one by now.
const request=async(type,{pageBinding=null,...extra}={})=>{
 const payload={type,tabId,...extra};
 if(!popupReadOnlyCommands.has(type)){
  const bound=pageBinding||await popupPageBinding();
  if(!bound.ok)return {ok:false,error:bound.error};
  payload.pageConversation=bound.pageConversation;
  payload.popupDocumentId=bound.popupDocumentId;
 }
 // v2.4.17.1: CS3_STATE is read-only. If the worker's storage lane is backed up it
 // may never answer; without a bound the popup sat on "Checking the current tab…"
 // forever and syncLiveState() (liveSyncRunning) was wedged behind the same hung call.
 if(type==='CS3_STATE'){
  const call=Promise.resolve(chrome.runtime.sendMessage(payload)).catch(e=>({ok:false,error:String(e)}));
  let timer=null;
  const limit=new Promise(resolve=>{timer=setTimeout(()=>resolve({ok:false,error:'worker-state-timeout'}),8000)});
  return Promise.race([call,limit]).finally(()=>clearTimeout(timer));
 }
 // v2.4.18: Enable/Settings used to await the worker forever when its exclusive
 // storage lane was stalled (no feedback, nothing happened). Bound them, and the
 // read-only queue probe, with DISTINCT errors. A timed-out mutating command may
 // still commit late; the caller must re-read state, never assume failure.
 if(['CS3_QUEUE_HEALTH','CS3_ENABLE','CS3_SETTINGS','CS3_ACK_STALE_CLICKED','CS3_SKIP_STALE_CLICKED'].includes(type)){
  const call=Promise.resolve(chrome.runtime.sendMessage(payload)).catch(e=>({ok:false,error:String(e)}));
  let timer=null;
  const limit=new Promise(resolve=>{timer=setTimeout(()=>resolve({ok:false,error:'worker-command-timeout',timedOut:true,command:type}),type==='CS3_QUEUE_HEALTH'?3000:20000)});
  return Promise.race([call,limit]).finally(()=>clearTimeout(timer));
 }
 return chrome.runtime.sendMessage(payload);
};
// Direct popup->content utilities do not pass through the worker. Bind both
// the selected Chrome document and the ChatGPT SPA route *at click time*.
async function popupCaptureBoundDocument(id){
 if(!Number.isInteger(id))throw Error('popup-tab-unavailable');
 const [shot]=await chrome.scripting.executeScript({target:{tabId:id,frameIds:[0]},
  func:scChatPageIdentity});
 const tab=await chrome.tabs.get(id);
 if(shot?.frameId!==0||!/^https:\/\/chatgpt\.com(?:\/|$)/.test(shot.result?.href||'')||
    !/^https:\/\/chatgpt\.com(?:\/|$)/.test(tab?.url||'')||
    new URL(shot.result.href).pathname.replace(/\/$/,'')!==
    new URL(tab.url).pathname.replace(/\/$/,''))
  throw Error('popup-document-route-changed');
 return {tabId:id,conversation:shot.result.conversation,documentId:shot.documentId||null,
  pathname:new URL(shot.result.href).pathname.replace(/\/$/,'')};
}
function popupSameDocumentAndRoute(expected,actual){
 return !!expected&&!!actual&&expected.tabId===actual.tabId&&
  expected.conversation===actual.conversation&&expected.pathname===actual.pathname&&
  (expected.documentId?expected.documentId===actual.documentId:!actual.documentId);
}
async function popupInjectBoundDocument(id,identity,files,world='ISOLATED'){
 if(!popupSameDocumentAndRoute(identity,await popupCaptureBoundDocument(id)))
  throw Error('popup-utility-source-changed-before-injection');
 const target=identity.documentId?{tabId:id,documentIds:[identity.documentId]}:
  {tabId:id,frameIds:[0]};
 await chrome.scripting.executeScript({target,files,world});
 if(!popupSameDocumentAndRoute(identity,await popupCaptureBoundDocument(id)))
  throw Error('popup-utility-source-changed-during-injection');
}
async function boundPopupTabMessage(id,message,identity=null){
 const live=await popupCaptureBoundDocument(id);
 if(identity&&!popupSameDocumentAndRoute(identity,live))
  throw Error('popup-utility-source-changed-before-message');
 const options=live.documentId?{documentId:live.documentId}:{frameId:0};
 // The content handler rechecks the SPA route at receipt time. A document
 // UUID alone cannot distinguish conversation A from B after pushState().
 return chrome.tabs.sendMessage(id,{...message,pageConversation:live.conversation},options);
}
function settings(){return {phrase:el('phrase').value,delayMs:Number(el('delayMs').value)||5000,maxContinues:Math.max(1,Math.min(10000,Number(el('maxContinues').value)||50)),unlimited:el('unlimited').checked}}
function feedback(value){formattedNotices.delete(el('feedback'));el('feedback').textContent=uiText(value)}
// v2.4.24: a HANDOFF target tab is on a fresh chat (no conversation id) until the transfer is SENT, so the
// per-conversation counter reads 0. Display-only: show the source number that was captured before navigation.
// Never used for Maximum / authorization checks (those keep reading s.count).
function refreshLiveCount(s=lastDisplayedState){
 if(!s)return;
 const h=typeof activeHandoff!=='undefined'?activeHandoff:null;
 const carried=!s.conversation&&!s.count&&h&&Number.isInteger(tabId)&&
  h.sourceTabId===tabId&&h.targetTabId===tabId&&['drafting','wait-send','sending'].includes(h.phase)&&
  Number.isSafeInteger(h.sourceVisibleCount)&&h.sourceVisibleCount>0?h.sourceVisibleCount:null;
 el('liveCount').textContent=carried??s.count;
 el('liveCount').title=carried!==null?uiFormat('Total: {total} · In this chat: {chat}',{total:carried,chat:0}):
  uiFormat('Total: {total} · In this chat: {chat}',{total:s.count,chat:s.segmentCount??s.count});
}
// v2.4.30: while Enable/Disable is queued in the worker, polling display() must not re-enable the button.
let toggleBusy=false,toggleBusyTimer=null;
function display(s,syncForm=true){
 el('toggleTab').disabled=toggleBusy;
 lastDisplayedState=s;activeConversation=s.conversation||null;
 void refreshBetaForConversation().catch(()=>{});
 refreshLiveCount(s);
 el('liveMax').textContent=s.settings.unlimited?'∞':s.settings.maxContinues;
 const maxed=!s.settings.unlimited&&s.count>=s.settings.maxContinues;
 const oldSendBlocked=s.sendSafetyBlock?.reason==='closed-tab-unconfirmed';
 const hasSendBlock=!!s.sendSafetyBlock;
 // v1.0.55 quarantine does NOT authorize a new Send from the old reply.
 // Show the necessary next step instead of an apparently active scheduler.
 const awaitingNewReply=!!s.enabled&&!s.paused&&!s.pending&&!maxed&&!hasSendBlock&&
  s.closedTabRecovery?.kind==='automatic-quarantine-no-replay'&&
  Number.isFinite(s.closedTabRecovery.at)&&
  Date.now()-s.closedTabRecovery.at>=0&&Date.now()-s.closedTabRecovery.at<86400000;
 const reviewBackupReady=!!s.conversation&&savedHandoffCache?.conversation===s.conversation&&
  savedHandoffCache?.reviewOnly===true&&savedHandoffCache?.origin==='stalled-continuation-review';
 const processedRecoveryReady=!!s.enabled&&!s.paused&&!s.pending&&!s.handoff&&
  !s.securityHold&&!s.sendSafetyBlock&&!s.deliveryRetry&&!maxed&&
  typeof s.lastDone==='string'&&processedRecoveryEligibility(s);
 const recoveryDeliveryError=processedRecoveryDeliveryError(s);
 const he=String(I18N?.language||'en').toLowerCase().startsWith('he');
 const tabStatus=(maxed&&hasSendBlock)?
  uiText('Two things prevent Auto Continue'):
  hasSendBlock?uiText('Waiting for confirmation — duplicate send prevented'):
  s.handoff?
   (s.handoff.phase==='failed'?uiText('HANDOFF failed — saved context available'):
    s.handoff.phase==='wait-foreground'&&s.handoff.foregroundWaitReason==='generation-active'?uiText('HANDOFF waiting for reply'):s.handoff.phase==='stopped'?
     ((s.handoff.stopReason==='explicit-user-stop'||s.handoff.stopReason==='tab-disabled'||s.handoff.stopReason==='manual-handoff-explicitly-stopped')?uiText('HANDOFF stopped — auto-continue disabled'):uiText('Checking recovery — waiting for a safe state')):
     uiText('HANDOFF ready — auto-continue stopped')):
  s.securityHold?uiText('Cloudflare recovery — checking automatically'):
  maxed?uiFormat('Maximum reached: {count} / {maximum}',{count:s.count,maximum:s.settings.maxContinues}):
  awaitingNewReply?uiText('Waiting for a new chat reply'):
  recoveryDeliveryError?uiText('ChatGPT delivery error · continuation blocked'):
  processedRecoveryReady?uiText('Continuation needs review'):
  reviewBackupReady?uiText('ChatGPT error · HANDOFF review backup ready'):
  (s.enabled?(s.paused?uiText('Connected — paused'):uiText('Connected')):uiText('Connected — disabled'));
 const detailStatus=(maxed&&hasSendBlock)?
  uiText('Two things prevent Auto Continue'):
  hasSendBlock?uiText('An old Send could not be verified. No duplicate will be sent.'):
  s.enabled&&!String(s.settings?.phrase??'').trim()?
   uiText('TEXT is empty — Continue will be used'):
  s.pending?.claimedAt&&s.pending.phase==='clicked'?
   uiText('Waiting for confirmation — duplicate send prevented'):
  s.handoff?
   (s.handoff.phase==='failed'?uiText('Transfer failed · Retry requires review'):s.handoff.source==='stalled-continuation-review'?uiText('Chat stopped responding · HANDOFF review ready'):s.handoff.source==='verified-terminal-response-failure'?uiText('ChatGPT delivery failed · automatic HANDOFF underway'):uiText('Conversation limit reached · HANDOFF ready')):
  s.securityHold?
   (s.securityManualPause?uiText('Manual pause is retained; Resume when ready'):uiText('Automatic retry after 30s if safe; CAPTCHA still requires you')):
  maxed?uiFormat('Set Maximum above {count} to continue',{count:s.count}):
  awaitingNewReply?
   uiText('Old Send will not repeat. Click Start a new continuation below to restart safely.'):
  recoveryDeliveryError?uiText('ChatGPT is showing a delivery error. No new continuation can be authorized until this error is resolved.'):
  processedRecoveryReady?uiText('The last answer has already been processed. A saved HANDOFF backup does not mean the chat is full. Review this chat, then authorize a NEW continuation below; no previous Send will be replayed.'):
  reviewBackupReady?uiText('A review backup is saved. This alone does not authorize or require a HANDOFF.'):
  s.paused?(Number.isFinite(s.pending?.pauseRemainingMs)?
   uiFormat('Paused · {seconds} sec remaining',{seconds:(s.pending.pauseRemainingMs/1000).toFixed(1)}):
   uiText('Paused — waiting for Resume')):(s.pending?uiText('Waiting to continue'):uiText('Auto Continue · Rebuild engine'));
 el('tabStatus').textContent=cleanUiText(tabStatus);
 el('detailStatus').textContent=cleanUiText(detailStatus);
 const blocked=!!s.enabled&&(maxed||hasSendBlock);
 el('status').textContent=blocked?uiText('BLOCKED'):(awaitingNewReply?uiText('WAITING'):(s.paused?uiText('PAUSED'):(s.enabled?uiText('ON'):uiText('OFF'))));
 el('status').className='status '+(blocked?'blocked':(awaitingNewReply?'waiting':(s.enabled?'on':'off')));
 if(!toggleBusy)el('toggleTab').textContent=uiText(s.enabled?'Disable on this tab':'Enable on this tab');
 el('toggleTab').classList.toggle('active',!!s.enabled);
 el('pauseTab').disabled=!s.enabled||(!!s.paused&&!s.securityHold);
 el('pauseTab').textContent=uiText(s.securityHold?'Keep paused':'Pause');
 el('resumeTab').disabled=false;
 el('stopTab').disabled=!s.enabled;
 if(syncForm){el('phrase').value=phraseDraft!==null?phraseDraft:s.settings.phrase;el('delayMs').value=String(s.settings.delayMs);if(el('delayMs').value==='') {const o=document.createElement('option');o.value=s.settings.delayMs;o.textContent=uiFormat('{seconds} sec',{seconds:s.settings.delayMs/1000});el('delayMs').append(o);el('delayMs').value=o.value}el('maxContinues').value=s.settings.maxContinues;el('unlimited').checked=s.settings.unlimited;}
 document.querySelector('.activity-watch')?.classList.toggle('active',!!s.enabled);
 document.querySelector('.activity-wait')?.classList.toggle('active',!!s.pending);
 renderSendSafetyNotice(s);renderClosedTabReview(s);renderStaleClickedRecovery(s);renderFreshRecoveryRestart(s);syncStatusNoticeDetails(s)}
// A legacy uncertain Send cannot be proven delivered after the old tab dies.
// Let the user authorize a NEW continuation in one click, rather than
// asking them to type in ChatGPT or replaying the original clicked claim.
function renderFreshRecoveryRestart(s){
 const panel=el('freshRecoveryRestart'),button=el('freshRecoveryButton');
 if(!panel||!button)return;
 const quarantined=s.closedTabRecovery?.kind==='automatic-quarantine-no-replay';
 const reviewBackupReady=!!s.conversation&&savedHandoffCache?.conversation===s.conversation&&
  savedHandoffCache?.reviewOnly===true&&savedHandoffCache?.origin==='stalled-continuation-review';
 const eligible=!!s.enabled&&!s.paused&&!s.pending&&!s.handoff&&
  !s.securityHold&&!s.sendSafetyBlock&&!s.deliveryRetry&&
  (s.settings.unlimited||s.count<s.settings.maxContinues)&&
  typeof s.lastDone==='string'&&processedRecoveryEligibility(s);
 panel.hidden=!eligible;
 button.disabled=!eligible;
 if(!eligible)return;
 panel.dataset.recoveryMode=quarantined?'quarantine':'processed';
 panel.dataset.conversation=s.conversation||'';
 const he=String(I18N?.language||'en').toLowerCase().startsWith('he');
 el('freshRecoveryHelp').textContent=quarantined?
  uiText('Old attempt was skipped without replay. A NEW continuation can start from the latest reply without resetting COUNT.'):
  reviewBackupReady?
   uiText('A HANDOFF backup is saved, but that does not mean this chat is full. Review the last attempted continuation. If no reply is pending, you can authorize a NEW continuation in this chat. The old Send is never replayed.'):
   uiText('The last answer was already marked processed. If the expected next reply never arrived, review this chat before authorizing a NEW continuation. The old Send is never replayed.');
 button.textContent=uiText('Start a new continuation');
}
// Expose a deliberately explicit way out of pre-upgrade, unrecoverable
// clicked claims. The UI never initiates another Send or guesses from a timer.
function staleClickedPhrase(claim){
 return typeof claim?.claimedPhrase==='string'?(claim.claimedPhrase.trim()?claim.claimedPhrase:'Continue'):null;
}
let staleClickedRecoveryBusy=false;
function renderStaleClickedRecovery(s){
 const panel=el('staleClickedRecovery'),button=el('confirmStaleClicked'),skip=el('skipStaleClicked');
 if(!panel||!button)return;
 const claim=s?.pending;
 const eligible=!!s?.enabled&&claim?.phase==='clicked'&&Number.isFinite(claim.claimedAt)&&claim.claimedAt>0&&
   Date.now()-Math.max(claim.claimedAt,Number.isFinite(claim.clickedAt)?claim.clickedAt:0)>=60000&&!s?.handoff;
 panel.hidden=!eligible;
 button.disabled=!eligible||!!s?.paused||staleClickedRecoveryBusy;
 if(skip)skip.disabled=button.disabled;
 if(panel.dataset.claimToken!==claim?.claimToken||panel.dataset.conversation!==claim?.conversation)
  el('staleClickedStatus').textContent='';
 delete panel.dataset.claimToken;
 delete panel.dataset.conversation;
 if(eligible){
  panel.dataset.claimToken=claim.claimToken||'';
  panel.dataset.conversation=claim.conversation||'';
  const help=el('staleClickedHelp');
  if(help){
   const phrase=staleClickedPhrase(claim);
   const message=phrase===null?uiText('The message for this earlier attempt was not recorded.'):
    uiFormat('Expected continuation message: “{message}”',{message:phrase});
   help.textContent=uiText('An earlier Send could not be verified.')+' '+message+' '+
    uiText('Only acknowledge a continuation you verified in this chat. Acknowledging counts it once. Skipping leaves the count unchanged. Neither action sends a message.');
  }
 }
}
// Only a human who reviewed this exact conversation may discard a truly
// unverified closed-tab Send. This is NON-sending, NON-crediting and protects
// the last visible assistant response from automatic replay.
function renderClosedTabReview(s){
 const panel=el('closedTabReview'),button=el('reviewClosedTabSkip'),help=el('closedTabReviewHelp');
 if(!panel||!button)return;
 const block=s?.sendSafetyBlock;
 const eligible=block?.reason==='closed-tab-unconfirmed'&&
  Number.isFinite(block?.recordedAt)&&Number.isFinite(block?.claimedAt)&&
  block.phase!=='pre-click'&&!!s?.conversation;
 // Automatic reconciliation is the primary workflow. Keep the old review
 // control as a nondefault emergency fallback, not a required user decision.
 panel.hidden=true;
 if(!eligible)return;
 panel.dataset.conversation=s.conversation;
 panel.dataset.recordedAt=String(block.recordedAt);
 panel.dataset.claimedAt=String(block.claimedAt);
 const he=String(I18N?.language||'en').toLowerCase().startsWith('he');
 if(help)help.textContent=uiText('Conversation Relay checks the old attempt automatically. Without delivery proof, it will never replay that Send.');
 button.textContent=uiText('Manual recovery (only if automatic recovery is unavailable)');
}
// Show an uncertain cross-tab Send without guessing whether delivery happened.
function renderSendSafetyNotice(s){
 const banner=el('sendSafetyWarning');if(!banner)return;
 const block=s?.sendSafetyBlock,shown=!!block;
 banner.hidden=!shown;
 if(!shown)return;
 const he=String(I18N?.language||'en').toLowerCase().startsWith('he');
 const closed=block.reason==='closed-tab-unconfirmed';
 const maxed=!s.settings.unlimited&&s.count>=s.settings.maxContinues;
 const title=el('sendSafetyTitle'),maxStep=el('sendSafetyMaxStep');
 if(title)title.textContent=(maxed&&closed)?
  uiText('Two things prevent Auto Continue'):
  uiText('Auto Continue paused to prevent duplicates');
 if(maxStep){
  maxStep.hidden=!(maxed&&closed);
  if(!maxStep.hidden)maxStep.textContent=uiFormat('1. Count {count} exceeds Maximum {maximum}. Set Maximum to at least {next} to continue.',{count:s.count,maximum:s.settings.maxContinues,next:s.count+1});
 }
 el('sendSafetyText').textContent=closed?uiText('An old Send could not be verified. No duplicate will be sent.'):uiText('Waiting for confirmation — duplicate send prevented');
}

// Delegation is intentional: popup.js loads before the other popup modules.
el('statusDetailsToggle')?.addEventListener('click',toggleStatusNoticeDetails);
el('statusDetailsClose')?.addEventListener('click',()=>closeStatusNoticeDetails(true));
document.addEventListener('pointerdown',e=>{
 if(!statusNoticeOpen)return;
 if(el('statusNoticePopover')?.contains(e.target)||el('statusDetailsToggle')?.contains(e.target))return;
 closeStatusNoticeDetails();
});
document.addEventListener('keydown',e=>{
 if(e.key==='Escape'&&statusNoticeOpen){e.preventDefault();closeStatusNoticeDetails(true)}
});
