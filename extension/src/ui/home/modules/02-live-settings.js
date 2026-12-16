'use strict';
// A live refresh synchronizes all status fields, but must not erase unsaved
// values the user is currently entering in the settings form.
async function syncLiveState(){
 if(!tabId)return;
 if(liveSyncRunning){liveSyncAgain=true;return}
 liveSyncRunning=true;
 liveSyncAgain=false;
 const revision=liveRevision,requestedTabId=tabId;
 try{
  try{
   const r=await request('CS3_STATE');
   if(r?.ok&&requestedTabId===tabId&&revision===liveRevision){
    await checkProcessedRecoveryPage(r.state);
    if(requestedTabId===tabId&&revision===liveRevision)display(r.state,false);
   }
   else if(revision!==liveRevision)liveSyncAgain=true;
  }catch(_e){/* Keep last reliable count; do not spin on a failed read. */}
  if(revision!==liveRevision)liveSyncAgain=true;
 }finally{
  liveSyncRunning=false;
  // Never spin in an async do/while on repeated storage revisions. Yield
  // between attempts so Chrome can paint the popup and process user input.
  if(liveSyncAgain&&tabId){liveSyncAgain=false;scheduleLiveSync()}
 }
}
function scheduleLiveSync(){
 if(liveSyncTimer!==null)return;
 liveSyncTimer=setTimeout(()=>{liveSyncTimer=null;void syncLiveState()},60);
}
// The visible COUNT is tab-scoped; never copy a raw shared conversation count
// into the popup. Fetch this tab's merged view after storage changes instead.
function onStorageChanged(changes,area){
 if(area!=='local'||!tabId)return;
 if(changes['cs3:conversations']||changes['cs3:tabs']||changes['cs3:defaults']){
  // Invalidate any response started before this storage event.
  liveRevision++;
  scheduleLiveSync();
 }
 if(changes['cs3:handoff']||changes['cs3:lastHandoffCopy']){
  void showHandoff().catch(()=>{});
 }
}
chrome.storage.onChanged?.addListener(onStorageChanged);
// Fallback for missed MV3 events (e.g. after service-worker wake/suspension).
// Poll only while the popup is open; do not keep a background monitor alive.
setInterval(()=>{void syncLiveState()},1500);
async function refresh(){const r=await request('CS3_STATE');if(r?.ok){await checkProcessedRecoveryPage(r.state);display(r.state);await showHandoff();return r.state}feedback(r?.error||'Connection failed');{const ts=el('tabStatus');if(ts&&ts.classList.contains('checking'))ts.textContent=uiText('Connection failed')}return null}
// Preserve the visible user choice: refresh() must never overwrite edited limits before enabling.
// v2.4.18: a stalled worker storage lane (one hung chrome.storage write holds the
// exclusive lock) made Enable silently do nothing. Reloading the engine is safe:
// all tab/HANDOFF state is persisted in chrome.storage; STOP fences are durable.
function engineStallInfo(r){
 if(r?.timedOut||r?.error==='worker-command-timeout')return 'worker not responding';
 if(r?.error==='storage-queue-stalled')return 'storage write stalled'+(Number.isFinite(r.stalledMs)?' '+Math.round(r.stalledMs/1000)+'s':'')+(r.activeLabel?' ('+r.activeLabel+')':'');
 const q=r?.storageQueueProbe;
 if(r?.ok&&q?.stalled)return 'storage write stalled '+Math.round((q.activeMs||0)/1000)+'s'+(q.activeLabel?' ('+q.activeLabel+')':'');
 return '';
}
function offerEngineReload(reason){
 feedback(uiFormat('Activation failed: {reason}',{reason}));
 let go=false;
 try{go=typeof confirm==='function'&&confirm('Conversation Relay engine is stuck ('+reason+'). Reload it now? Saved state is kept. Then refresh the ChatGPT tab and press Enable again.\n\nמנוע Conversation Relay תקוע. לטעון מחדש? המצב נשמר. אחר כך רענן את לשונית ChatGPT ולחץ Enable.')}catch(_e){}
 if(go)chrome.runtime.reload();
}
// Pending auto-saves are serialized; the final settings write happens BEFORE CS3_ENABLE.
function setToggleBusy(on){
 const b=el('toggleTab');
 toggleBusy=!!on;
 if(toggleBusyTimer){clearInterval(toggleBusyTimer);toggleBusyTimer=null}
 if(on){
  const t0=Date.now(),label=()=>uiText('Working… please wait')+' '+Math.round((Date.now()-t0)/1000)+' '+uiText('sec');
  b.disabled=true;b.style.cursor='progress';b.setAttribute('aria-busy','true');b.textContent=label();
  toggleBusyTimer=setInterval(()=>{b.textContent=label()},1000);
  feedback('Working… the extension storage is busy; this can take up to 20 seconds. Please do not click again.');
 }else{
  b.disabled=false;b.style.cursor='';b.removeAttribute('aria-busy');
  const s=typeof lastDisplayedState!=='undefined'?lastDisplayedState:null;
  if(s)b.textContent=uiText(s.enabled?'Disable on this tab':'Enable on this tab');
 }
}
el('toggleTab').onclick=async()=>{
 if(toggleBusy)return;
 // The click reserves its place among controls at once: a Start is dated
 // and ordered from it, not from the request sent after the checks below
 // (05-monitor-and-message-entry.js).
 const pressed=chrome.runtime.sendMessage({type:'CS3_CONTROL_ORDER',tabId}).then(r=>r?.ok?r:null,()=>null);
 const chosen=settings();
 // What the button offered at the click: Start, or Disable.
 const offeredStart=lastDisplayedState?!lastDisplayedState.enabled:null;
 setToggleBusy(true);
 try{
  // The page the click was made on: what this click changes is for it, not
  // for whatever the tab shows after the checks below.
  const pageBinding=await popupPageBinding();
  if(!pageBinding.ok){feedback(pageBinding.error);return}
  const current=await request('CS3_STATE');
  if(!current?.ok){feedback(current?.error||'Unable to read tab status');return}
  // Changed since the click (another Start or a Stop): do not do the
  // opposite of what was clicked.
  if(offeredStart!==null&&offeredStart===!!current.state.enabled){
   display(current.state,false);feedback(current.state.enabled?'Relay is already on':'Relay is already off');return;
  }
  if(current.state.enabled){
   // OFF is unconditional: do not make stopping depend on a settings write.
   const off=await request('CS3_ENABLE',{enabled:false,pageBinding});
   if(!off?.ok){feedback(off?.error||'Unable to disable tab');return}
   await flushSettingsSave();
   const saved=await request('CS3_SETTINGS',{settings:chosen,pageBinding});
   if(saved?.ok)await refresh();
   else {const state=await request('CS3_STATE');if(state?.ok)display(state.state,false);}
   feedback(saved?.ok?'Disabled; settings saved':uiFormat('Disabled; settings could not be saved: {reason}',{reason:saved?.error||'unknown error'}));
   return;
  }
  const health=await request('CS3_QUEUE_HEALTH');
  const preStall=engineStallInfo(health);
  if(preStall){offerEngineReload(preStall);return}
  await flushSettingsSave();
  const saved=await request('CS3_SETTINGS',{settings:chosen,pageBinding});
  if(!saved?.ok){const st=engineStallInfo(saved);if(st){offerEngineReload(st);return}feedback(saved?.error||'Settings could not be saved; tab status unchanged');return}
  // A click Relay could not record cannot be ordered: never send it as new.
  const press=await pressed;
  if(!press){feedback('Relay could not record the click; please press Start again');return}
  const r=await request('CS3_ENABLE',{enabled:true,pressOrder:press.order,pressToken:press.token,pageBinding});
  if(!r?.ok){const st=engineStallInfo(r);if(st){offerEngineReload(st);return}feedback(r?.error||'Unable to change status');return}
  await refresh();
 }catch(e){feedback(uiFormat('Activation failed: {reason}',{reason:String(e)}))}
 finally{setToggleBusy(false)}
};
for(const [button,command,label] of [['pauseTab','CS3_PAUSE','Paused'],['stopTab','CS3_STOP','Stopped']])el(button).onclick=async()=>{const r=await request(command);if(!r?.ok){feedback(r?.error||'Action failed');return}display(r.state);feedback(label)};
// Resume always refreshes the live content. An unanswered user message is not
// a completed assistant answer; only an explicit confirmation can override it.
el('resumeTab').onclick=async()=>{
 const button=el('resumeTab');button.disabled=true;
 try{
  const r=await request('CS3_RESUME');
  if(!r?.ok){feedback(r?.error||'Resume failed');return}
  display(r.state);
  if(r.stalledResumeAvailable&&r.stalledResumeSignature){
   const phrase=r.state.settings.phrase??'';
   const approved=window.confirm(uiText('ChatGPT has not finished replying for over one minute. Send one continuation anyway? The original answer might still arrive.')+'\n\n'+phrase);
   if(!approved){feedback(uiText('Resumed; no message sent'));return}
   const run=await request('CS3_RESUME_STALLED',{conversation:r.state.conversation,
    signature:r.stalledResumeSignature,userConfirmed:true});
   if(run?.state)display(run.state);
   feedback(run?.ok?uiText('One manual continuation sent'):(uiFormat('Manual continuation blocked: {reason}',{reason:run?.error||'unknown'})));
   return;
  }
  feedback(uiText('Resumed; checking ChatGPT without sending another message'));
 }finally{button.disabled=false}
};
// A stale clicked claim can remain after Chrome remounts old messages.
// Explicitly acknowledge ONLY a continuation the user verified in ChatGPT;
// background verifies an idle live page and settles one token atomically.
el('freshRecoveryButton').onclick=async()=>{
 const button=el('freshRecoveryButton'),conversation=el('freshRecoveryRestart')?.dataset.conversation;
 if(!conversation)return;
 button.disabled=true;
 try{
  const mode=el('freshRecoveryRestart')?.dataset.recoveryMode;
  if(mode==='processed'&&!window.confirm(uiText(
   'Check this chat first. A previous continuation was recorded as sent. If it is still being processed, starting a NEW continuation may duplicate it. Have you confirmed that you want a new continuation from the currently visible answer?'))){return;}
  const r=await request(mode==='processed'?'CS3_START_FRESH_AFTER_PROCESSED':'CS3_START_FRESH_AFTER_QUARANTINE',{
   conversation,userApproved:true});
  if(r?.state)display(r.state);
  if(r?.ok){
   feedback(uiText('Fresh continuation authorized. Countdown will use your saved Delay; the old Send was not replayed.'));
   await refresh();
  }else feedback(r?.error==='ChatGPT-delivery-error-active; use-HANDOFF-NOW-after-review'
   ?uiText('ChatGPT is showing a delivery error. No new continuation was sent. Review the chat, then use HANDOFF NOW to move to a new chat.')
   :uiFormat('Could not start a new continuation: {reason}',{reason:r?.error||'unknown'}));
 }catch(e){feedback(uiFormat('Could not restart: {reason}',{reason:String(e)}))}
 finally{button.disabled=false}
};
el('reviewClosedTabSkip').onclick=async()=>{
 const panel=el('closedTabReview'),button=el('reviewClosedTabSkip');
 const conversation=panel?.dataset.conversation;
 const recordedAt=Number(panel?.dataset.recordedAt),claimedAt=Number(panel?.dataset.claimedAt);
 if(!conversation||!Number.isFinite(recordedAt)||!Number.isFinite(claimedAt))return;
 const he=String(I18N?.language||'en').toLowerCase().startsWith('he');
 const maxed=!!lastDisplayedState&&!lastDisplayedState.settings.unlimited&&lastDisplayedState.count>=lastDisplayedState.settings.maxContinues;
 const approved=window.confirm(uiText('Have you reviewed the messages in THIS chat?\n\nSkip the old attempt without sending a message, changing COUNT, or claiming the original Send succeeded. Auto Continue will wait for a NEW reply.')+
  (maxed?'\n\n'+uiText('Also: Count is above Maximum. Increase Maximum to allow further continuations.'):'')+
  '\n\n'+uiText('Skip the old attempt?'));
 if(!approved)return;
 button.disabled=true;
 try{
  const r=await request('CS3_REVIEW_CLOSED_TAB_SEND',{userReviewed:true,
   action:'skip-without-replay',conversation,recordedAt,claimedAt});
  if(r?.state)display(r.state);
  if(r?.ok){
   const state=r.state||lastDisplayedState;
   const overMax=state&&!state.settings.unlimited&&state.count>=state.settings.maxContinues;
   feedback(overMax?uiFormat('Old attempt skipped without Send or COUNT change. Increase Maximum above {count}; then wait for a NEW reply.',{count:state.count}):
    uiText('Old attempt skipped without Send or COUNT change. Waiting for a NEW ChatGPT reply.'));
  }else{
   const err=r?.error||'unknown';
   const help={
    'chat-not-idle-with-verified-latest-assistant':'This chat is not safely idle yet. Wait for ChatGPT to finish, clear any draft or security challenge, and retry.',
    'conversation-must-have-one-live-tab':'This chat is open in multiple tabs. Keep only one open and retry.',
    'conversation-changed':'This tab changed to another chat. Return to the original chat and retry.',
    'live-chat-verification-unavailable':'ChatGPT could not be checked. Refresh the tab and retry after the reply finishes.',
    'another-send-is-in-flight':'Another Send is already in progress. Wait for it to finish.'
   };
   feedback(help[err]?uiText(help[err]):uiFormat('Cannot skip right now: {reason}',{reason:err}));
  }
 }catch(e){feedback(uiFormat('Review failed: {reason}',{reason:String(e)}))}
 finally{button.disabled=false}
};
async function resolveStaleClicked(acknowledge){
 const panel=el('staleClickedRecovery'),status=el('staleClickedStatus');
 const claimToken=panel?.dataset.claimToken,conversation=panel?.dataset.conversation;
 const claim=lastDisplayedState?.pending;
 if(staleClickedRecoveryBusy||!claimToken||!conversation||
    claim?.claimToken!==claimToken||claim.conversation!==conversation)return;
 const phrase=staleClickedPhrase(claim);
 const review=phrase===null?uiText('Verify that the earlier continuation appears as a message from you in this chat.'):
  uiFormat('Verify that the earlier continuation “{message}” appears as a message from you in this chat.',{message:phrase});
 const ok=window.confirm(acknowledge?
  review+'\n\n'+uiText('Acknowledge this delivery only after ChatGPT finishes. This counts the previous send once and sends nothing.'):
  uiText('Skip this earlier unverified attempt after checking the chat. The count stays the same and Relay will never replay this attempt. If there is a draft, Relay leaves it untouched and pauses.'));
 if(!ok)return;
 staleClickedRecoveryBusy=true;
 renderStaleClickedRecovery(lastDisplayedState);
 status.textContent=uiText('Checking this recovery request…');
 const type=acknowledge?'CS3_ACK_STALE_CLICKED':'CS3_SKIP_STALE_CLICKED';
 const unobserved=uiText('The worker did not confirm the result. Check the current recovery status before trying again.');
 try{
  const result=await request(type,{userConfirmed:true,claimToken,conversation});
  if(result?.state?.conversation===activeConversation)display(result.state,false);
  if(result?.ok){
   feedback(acknowledge?uiText('Earlier delivery acknowledged and counted once.'):
    result.state?.paused?uiText('Earlier attempt skipped. The draft is unchanged and Relay is paused.'):
    uiText('Earlier attempt skipped. The count is unchanged.'));
  }else if(result?.timedOut){status.textContent=unobserved;}
  else{status.textContent=result?.error==='composer-has-unsent-text'?
   uiText('This chat has an unsent draft. Finish or keep the draft, then use Skip to leave the count unchanged.'):
   uiFormat('Recovery blocked: {reason}',{reason:result?.error||'unknown'});}
 }catch(_error){status.textContent=unobserved;}
 finally{
  staleClickedRecoveryBusy=false;
  renderStaleClickedRecovery(lastDisplayedState);
  scheduleLiveSync();
 }
}
el('confirmStaleClicked').onclick=()=>resolveStaleClicked(true);
el('skipStaleClicked').onclick=()=>resolveStaleClicked(false);
// Per-tab settings autosave; the old Save settings button was redundant.
// The phrase is debounced while typing; blur/change and other controls save
// immediately. All changes are serialized so a slow reply cannot overwrite a
// newer choice. Never sync the form from an old autosave response.
let settingsSaveChain=Promise.resolve(),settingsSaveTimer=null,settingsEditRevision=0;
function queueSettingsSave(){
 const snapshot=settings(),revision=++settingsEditRevision;
 clearTimeout(settingsSaveTimer);settingsSaveTimer=null;
 settingsSaveChain=settingsSaveChain.catch(()=>{}).then(async()=>{
  if(revision!==settingsEditRevision)return; // another edit superseded this write
  const r=await request('CS3_SETTINGS',{settings:snapshot});
  if(!r?.ok){if(revision===settingsEditRevision)feedback(r?.error||'Automatic save failed');return}
  if(revision===settingsEditRevision){
   // Update count/status but preserve text the user is still editing.
   const current=await request('CS3_STATE');
   if(current?.ok)display(current.state,false);
   feedback(uiText('Settings saved automatically'));
  }
 });
 return settingsSaveChain;
}
function scheduleSettingsSave(){
 settingsEditRevision++; // Invalidate any in-flight response immediately on typing.
 clearTimeout(settingsSaveTimer);
 settingsSaveTimer=setTimeout(()=>{settingsSaveTimer=null;void queueSettingsSave()},300);
}
async function flushSettingsSave(){
 if(settingsSaveTimer!==null){clearTimeout(settingsSaveTimer);settingsSaveTimer=null;await queueSettingsSave()}
 await settingsSaveChain.catch(()=>{});
}
function maximumFieldValid(){
 const raw=el('maxContinues').value.trim();
 return /^[0-9]+$/.test(raw)&&Number.isSafeInteger(Number(raw))&&
  Number(raw)>=1&&Number(raw)<=10000;
}
for(const field of ['unlimited','delayMs'])
 el(field).addEventListener('change',()=>{persistPhraseDraft();void queueSettingsSave()});
el('maxContinues').addEventListener('input',()=>{
 // Intermediate states while editing a number (e.g. an empty field) are not
 // user-approved new Maximum values. Never replace the last valid saved limit
 // with the generic fallback merely because a popup closed mid-edit.
 if(maximumFieldValid()){persistPhraseDraft();scheduleSettingsSave()}
});
el('maxContinues').addEventListener('change',()=>{
 if(!maximumFieldValid()){
  el('maxContinues').value=lastDisplayedState?.settings?.maxContinues||50;
  feedback(uiText('Maximum must be a whole number from 1 to 10000'));return;
 }
 persistPhraseDraft();void queueSettingsSave();
});
el('phrase').addEventListener('input',()=>{persistPhraseDraft();scheduleSettingsSave()});
el('phrase').addEventListener('change',()=>{persistPhraseDraft();void queueSettingsSave()});
el('saveDefault').onclick=async()=>{
 await flushSettingsSave();
 const r=await request('CS3_SETTINGS',{settings:settings()});
 if(!r?.ok){feedback(r?.error||'Save failed');return}
 const d=await request('CS3_SAVE_DEFAULT');await refresh();feedback(d?.ok?uiText('Defaults saved, including HANDOFF attachment preferences'):uiText('Save failed'));
};
el('reset').onclick=async()=>{const r=await request('CS3_RESET');if(!r?.ok){feedback(r?.error||'Reset failed');return}await refresh();feedback('Count reset on this tab only')};
// Explicit recovery for a deleted pre-migration tab record. Never guess old counts.
el('showRestore').onclick=()=>{fadePanel(el('restorePanel'),true);el('restoreValue').focus()};
el('restoreCancel').onclick=()=>fadePanel(el('restorePanel'),false);
el('restoreApply').onclick=async()=>{
 const value=Number(el('restoreValue').value);
 if(!el('restoreValue').value.trim()||!Number.isInteger(value)||value<1||value>10000){feedback('Enter a whole number between 1 and 10000');return}
 const current=await request('CS3_STATE');
 if(!current?.ok)return feedback('Unable to verify current count');
 if(current.state.recoveryAppliedAt)return feedback('This tab count has already been restored');
 const total=current.state.count+value;
 if(total>10000)return feedback('Combined count exceeds 10000');
 if(!confirm(uiFormat('Add {missing} missing old continuations to the current {current}? New total: {total}. This can only be done once. No messages will be sent.',{missing:value,current:current.state.count,total})))return;
 const r=await request('CS3_RESTORE_COUNT',{missingCount:value});
 if(!r?.ok)return feedback(r?.error||'Restore failed');
 fadePanel(el('restorePanel'),false);await refresh();rememberFormatted(el('feedback'),'Tab count restored: {count}',{count:r.state.count});
};

// Resume at owns its own Pause/Resume controls and is independent of Auto Continue.
// The native time menu uses this machine's local timezone; time already past
// today means the next occurrence tomorrow. This sends only once.
let resumeAtSnapshot=null;
function displayResumeAt(row){
 resumeAtSnapshot=row;
 const panel=el('resumeAtPanel'),status=el('resumeAtStatus'),button=el('resumeAtToggle');
 const ongoing=!!row&&['scheduled','paused','dispatched','claimed','click-authorized'].includes(row.phase);
 // A scheduled job belongs to the button status; it must not force the popover open.
 button.dataset.scheduled=String(ongoing);
 button.title=ongoing?uiText('One-time Resume at scheduled. Open to view or cancel.'):uiText('Schedule one send at a chosen time');
 button.setAttribute('aria-expanded',String(!panel.classList.contains('hidden')));
 el('resumeAtTime').disabled=ongoing;
 el('resumeAtSchedule').disabled=ongoing;
 el('resumeAtCancel').hidden=!row||!['scheduled','paused'].includes(row.phase);
 if(!row){status.textContent=uiText('30s delay · send the current ChatGPT draft or the Text field once.');return;}
 const dateText=new Date(row.scheduledAt).toLocaleString(undefined,{weekday:'short',day:'2-digit',month:'short',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
 const seconds=Math.max(0,Math.ceil((row.sendNotBefore-Date.now())/1000));
 switch(row.phase){
 case 'scheduled':status.textContent=Date.now()>=row.scheduledAt?uiFormat('Resume at · Sending in {seconds}s',{seconds}):uiFormat('Scheduled {date}. 30-second countdown starts at that time.',{date:dateText});break;
 case 'paused':status.textContent=uiFormat('Paused at {seconds}s remaining. Resume with the brown control above the ChatGPT composer.',{seconds:Math.max(1,Math.ceil((row.remainingMs||0)/1000))});break;
 case 'dispatched':case 'claimed':case 'click-authorized':status.textContent=uiText('Attempt in progress. No second send will be started.');break;
 case 'confirmed':status.textContent=uiText('Sent once and confirmed. Auto Continue remains OFF.');break;
 case 'uncertain':status.textContent=uiText('Send attempted but not confirmed. No automatic retry. Check the conversation.');break;
 case 'failed':status.textContent=uiFormat('Not sent: {reason}',{reason:row.error?uiText(row.error):uiText('The tab was not safe or available')});break;
 case 'cancelled':status.textContent=uiText('Scheduled one-time send cancelled');break;
 default:status.textContent=uiFormat('Schedule status: {phase}',{phase:row.phase});
 }
}
async function refreshResumeAt(){
 if(!tabId)return;
 try{const r=await request('CS3_RESUME_AT_STATUS');if(r?.ok)displayResumeAt(r.resumeAt)}catch(_e){}
}
function setResumeAtPanelOpen(open,{focusToggle=false}={}){
 const panel=el('resumeAtPanel'),button=el('resumeAtToggle');
 panel.classList.toggle('hidden',!open);
 button.setAttribute('aria-expanded',String(open));
 if(open){
  if(!el('resumeAtTime').value){
   const next=new Date(Date.now()+60000);
   el('resumeAtTime').value=String(next.getHours()).padStart(2,'0')+':'+String(next.getMinutes()).padStart(2,'0');
  }
  if(!el('resumeAtTime').disabled)el('resumeAtTime').focus();
 }else if(focusToggle){button.focus();}
}
el('resumeAtToggle').onclick=()=>{
 setResumeAtPanelOpen(el('resumeAtPanel').classList.contains('hidden'));
 void refreshResumeAt();
};
el('resumeAtClose').onclick=()=>setResumeAtPanelOpen(false,{focusToggle:true});
document.addEventListener('pointerdown',event=>{
 if(el('resumeAtPanel').classList.contains('hidden'))return;
 if(el('resumeAtPanel').contains(event.target)||el('resumeAtToggle').contains(event.target))return;
 setResumeAtPanelOpen(false);
});
document.addEventListener('keydown',event=>{
 if(event.key==='Escape'&&!el('resumeAtPanel').classList.contains('hidden')){
  event.preventDefault();event.stopPropagation();setResumeAtPanelOpen(false,{focusToggle:true});
 }
});
el('resumeAtSchedule').onclick=async()=>{
 const raw=el('resumeAtTime').value,match=/^(\d{2}):(\d{2})$/.exec(raw);
 if(!match)return feedback(uiText('Choose a valid time first'));
 const hour=Number(match[1]),minute=Number(match[2]);
 if(hour>23||minute>59)return feedback(uiText('Invalid time'));
 const at=new Date();at.setHours(hour,minute,0,0);
 if(at.getTime()<=Date.now())at.setDate(at.getDate()+1);
 const button=el('resumeAtSchedule');button.disabled=true;
 try{
  await flushSettingsSave();
  const r=await request('CS3_RESUME_AT_SET',{scheduledAt:at.getTime()});
  if(!r?.ok){feedback(uiText(r?.error||'Unable to schedule'));return}
  displayResumeAt(r.resumeAt);
  setResumeAtPanelOpen(false);
  feedback(uiText('One-time Resume at scheduled. Auto Continue stays OFF.'));
 }finally{if(!resumeAtSnapshot||!['scheduled','paused'].includes(resumeAtSnapshot.phase))button.disabled=false}
};
el('resumeAtCancel').onclick=async()=>{
 const r=await request('CS3_RESUME_AT_CANCEL');
 if(!r?.ok){feedback(uiText(r?.error||'Cannot cancel an already started attempt'));return}
 displayResumeAt(r.resumeAt);feedback(uiText('Scheduled one-time send cancelled'));
};
window.addEventListener('pagehide',()=>{if(resumeAtUiTicker)clearInterval(resumeAtUiTicker)},{once:true});
const resumeAtUiTicker=setInterval(()=>{
 if(['scheduled','paused'].includes(resumeAtSnapshot?.phase))displayResumeAt(resumeAtSnapshot);
},1000);
setInterval(()=>{void refreshResumeAt()},2500);
