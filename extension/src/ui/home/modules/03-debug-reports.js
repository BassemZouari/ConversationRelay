'use strict';
// Keep the most recently collected DEBUG report in extension storage.
// The OS clipboard may be replaced by another application; this saved copy survives.
const DEBUG_SAVE_KEY='cs3:debugSavedCopy';
// This is the user-selected DEBUG, separate from the automatically refreshed snapshot.
const DEBUG_PIN_KEY='cs3:debugPinnedCopy';
// Every fresh diagnostic is saved *at collection*, not only after the popup's
// Copy button is clicked. Chrome discards popup JS state when it closes.
async function retainFreshDebug(text,sourceTabId){
 const saved={text,savedAt:new Date().toISOString(),tabId:sourceTabId};
 await chrome.storage.local.set({[DEBUG_SAVE_KEY]:saved});
 lastSavedDebug=saved;
 if(typeof setSavedDebugCopyReady==='function'){savedDebugReady=true;setSavedDebugCopyReady();}
 return saved;
}
// Viewing or refreshing DEBUG must NEVER overwrite other copied clipboard content.

let debugReport='';
let debugCollectionBusy=false;
const DEBUG_DEADLINE_MS=25000; // An expensive DOM check must not leave an apparently current report forever.
// Diagnostic serialization is metadata-only. Never render, persist or forward
// attachment bytes, saved HANDOFF prompts or long text from nested probes.
const DEBUG_MAX_CHARS=120000;
function cs3CompactDebug(value){
 const seen=new WeakSet();
 const secret=/^(?:base64|dataurl|datauri|bytes|binary|blob|filecontent|rawcontent|rawtext|prompt|editorbaseprompt|previouspromptbackup|drafttext|staledrafttext|attachmentdata|fulltext|sourcetext|messagetext|contenttext|handoffpromptfile|handoffevidencefile|handoffevidencefiles)$/i;
 // v2.4.16 hardening: the exact-name list above is not enough on its own. Free-text
 // keys are blanked ONLY when their value is a string (or an array of strings), so
 // booleans/counters/objects under the same names still serialize normally.
 const freeText=/^(?:text|texts|excerpt|excerpts|snippet|snippets|quote|quotes|reply|lastreply|assistanttext|usertext|replytext|body|title|conversationtitle|transcript)$/i;
 const redaction={omittedFields:0,omittedFreeTextFields:0,truncatedStrings:0};
 let nodes=0;
 const walk=(item,key='',depth=0)=>{
  if(typeof item==='string'&&freeText.test(key)){redaction.omittedFreeTextFields++;return {omitted:'diagnostic-free-text',characters:item.length};}
  if(Array.isArray(item)&&freeText.test(key)&&item.some(x=>typeof x==='string'))return item.slice(0,100).map(x=>{
   if(typeof x!=='string')return walk(x,'',depth+1);
   redaction.omittedFreeTextFields++;return {omitted:'diagnostic-free-text',characters:x.length};});
  if(secret.test(key)){
   redaction.omittedFields++;
   if(typeof item==='string')return {omitted:'diagnostic-content',characters:item.length};
   if(Array.isArray(item))return {omitted:'diagnostic-attachments',count:item.length};
   return {omitted:'diagnostic-content'};
  }
  if(typeof item==='string'){if(item.length>600)redaction.truncatedStrings++;return item.length>600?item.slice(0,600)+'… [truncated; original '+item.length+' chars]':item;}
  if(item===null||typeof item!=='object')return item;
  if(depth>12||++nodes>4500)return '[diagnostic depth/item cap]';
  if(seen.has(item))return '[shared diagnostic reference]';
  seen.add(item);
  if(Array.isArray(item))return item.slice(0,100).map(x=>walk(x,'',depth+1)).concat(item.length>100?[`[${item.length-100} additional diagnostic entries omitted]`]:[]);
  const out={};
  for(const [k,v] of Object.entries(item).slice(0,100))out[k]=walk(v,k,depth+1);
  return out;
 };
 const compact=walk(value);
 if(compact&&typeof compact==='object'&&!Array.isArray(compact))compact.diagnosticRedaction={...redaction,policy:'metadata-only; exact-name and free-text key filters; strings capped at 600 chars'};
 let serialized=JSON.stringify(compact,null,2);
 if(serialized.length<=DEBUG_MAX_CHARS)return serialized;
 // v2.4.55: prune progressively instead of dropping everything. High-priority fields (version, tabId, worker state incl. pending,
 // and the content monitor's stage/error/notice/probe fields) are never pruned; the largest remaining sections are replaced by
 // {omitted:'size-cap',characters:n} until the report fits. prunedSections lists what was cut. Output stays valid JSON.
 if(compact&&typeof compact==='object'&&!Array.isArray(compact)){
  const keepWorker=new Set(['ok','error','state','handoffWorkflow','handoffBlocker']);
  const keepContent=new Set(['ok','error','version','contentVersion','conversation','sendStage','lastError','pendingNotice','editorProbe',
   'busyWatchdog','clickedReconciliationProbe','countdown']);
  const candidates=[];
  for(const [section,keep] of [['worker',keepWorker],['content',keepContent]]){
   const holder=compact[section];
   if(!holder||typeof holder!=='object'||Array.isArray(holder))continue;
   for(const key of Object.keys(holder)){
    if(keep.has(key))continue;
    candidates.push({holder,key,path:section+'.'+key,size:JSON.stringify(holder[key]??null).length});
   }
  }
  candidates.sort((a,b)=>b.size-a.size);
  const pruned=[];compact.prunedSections=pruned;
  for(const c of candidates){
   if(c.size<200)break;
   c.holder[c.key]={omitted:'size-cap',characters:c.size};
   pruned.push(c.path);
   serialized=JSON.stringify(compact,null,2);
   if(serialized.length<=DEBUG_MAX_CHARS)return serialized;
  }
  delete compact.prunedSections;
  serialized=JSON.stringify({...compact,prunedSections:pruned},null,2);
  if(serialized.length<=DEBUG_MAX_CHARS)return serialized;
 }
 // Keep valid JSON and an unambiguous warning instead of a partial JSON string.
 return JSON.stringify({version:compact?.version||null,partial:true,
  warning:'DEBUG metadata exceeded 120000 characters; full detail deliberately omitted to protect memory',
  captureDurationMs:compact?.captureDurationMs??null,
  tabId:compact?.tabId??null,
  worker:{ok:compact?.worker?.ok??false,handoffWorkflow:compact?.worker?.handoffWorkflow||null,
   handoffBlocker:compact?.worker?.handoffBlocker||null},
  snapshotValidation:compact?.snapshotValidation||null,
  diagnosticCharacters:serialized.length},null,2);
}

const debugConversationId=url=>{
 try{return /^\/c\/([^/?#]+)/.exec(new URL(url).pathname)?.[1]||null}catch(_e){return null}
};
function debugSnapshotIdentity(tab){
 return {tabId:tab?.id??null,windowId:tab?.windowId??null,
  conversation:debugConversationId(tab?.url||''),
  onChatGPT:typeof tab?.url==='string'&&tab.url.startsWith('https://chatgpt.com/')};
}
function debugStateFingerprint(state){
 if(!state)return null;
 return JSON.stringify({conversation:state.conversation||null,count:state.count??null,
  enabled:state.enabled,paused:state.paused,
  pendingPhase:state.pending?.phase||null,pendingClaimedAt:state.pending?.claimedAt||null,
  handoffPhase:state.handoff?.phase||null,handoffPreparedAt:state.handoff?.preparedAt||null});
}
function debugWithDeadline(promise,label){
 let timer;
 return Promise.race([
  Promise.resolve(promise),
  new Promise((_resolve,reject)=>{timer=setTimeout(()=>reject(new Error(label+' timed out after '+DEBUG_DEADLINE_MS+'ms')),DEBUG_DEADLINE_MS)})
 ]).finally(()=>clearTimeout(timer));
}
// Queue-health bypass uses no Chrome storage and completes even while a
// canonical SET is awaiting an acknowledgement. Read-only, popup-only.
async function debugQueueHealth(id){
 let timer;
 return Promise.race([
  chrome.runtime.sendMessage({type:'CS3_QUEUE_HEALTH',tabId:id}).catch(()=>null),
  new Promise(resolve=>{timer=setTimeout(()=>resolve(null),1500)})
 ]).finally(()=>clearTimeout(timer));
}
async function debugReadTarget(id){
 const [tab,active]=await Promise.all([
  chrome.tabs.get(id),cs3PopupActiveTabQuery()
 ]);
 return {identity:debugSnapshotIdentity(tab),selectedTabId:active?.[0]?.id??null};
}
async function debugCollectOnce(id){
 const startedAt=new Date().toISOString(),startedMs=Date.now();
 const collectionTimingsMs={};
 const timed=async(label,run)=>{const at=performance.now();try{return await run()}finally{
  collectionTimingsMs[label]=Math.round((performance.now()-at)*10)/10;
 }};
 const start=await timed('initialTabIdentityMs',()=>debugReadTarget(id));
 const reasons=[];
 if(start.selectedTabId!==id)throw new Error('The selected Chrome tab changed. Reopen Conversation Relay on the intended tab and collect again.');
 if(!start.identity.onChatGPT)throw new Error('The selected tab is no longer a ChatGPT page.');
 // Request an inexpensive current state to choose the correct active/passive
 // diagnostic path. Run the slower worker and DOM snapshots in parallel.
 const requestFor=(type)=>chrome.runtime.sendMessage({type,tabId:id});
 const initial=await timed('initialStateMs',()=>debugWithDeadline(requestFor('CS3_STATE'),'initial-state'));
 if(!initial?.ok)throw new Error('Cannot read current state: '+(initial?.error||'unknown'));
 const workerPromise=timed('workerDebugMs',()=>debugWithDeadline(requestFor('CS3_DEBUG'),'worker-debug'));
 const contentPromise=timed('contentDebugMs',async()=>{
  if(!initial.state.enabled)return {content:await debugWithDeadline(requestFor('CS3_PASSIVE_DIAG'),'passive-dom'),repair:null};
  let content;
  try{content=await debugWithDeadline(boundPopupTabMessage(id,{type:'CS3_DIAG'}),'content-debug')}
  catch(e){
   content={ok:false,error:String(e)};
   // A timed-out content monitor may be busy on a huge conversation. Do not
   // start another expensive reinjection as a side effect of DEBUG.
   if(/timed out after/i.test(String(e)))return {content,repair:null};
  }
  if(content?.ok&&content.contentVersion===chrome.runtime.getManifest().version)
   return {content,repair:null};
  let repair=null;
  try{
   repair=await debugWithDeadline(requestFor('CS3_RECONNECT'),'content-reconnect');
   content=repair?.ok?repair.diagnostic||{ok:true,contentVersion:chrome.runtime.getManifest().version}:
    {ok:false,error:repair?.error||'Reconnect failed',previousContentVersion:content?.contentVersion||null,repairAttempted:true};
  }catch(e){content={ok:false,error:String(e),repairAttempted:true}}
  return {content,repair};
 });
 // Both requests started above. Always wait for their settlement so an
 // unhandled rejection cannot arrive after the popup has rendered an error.
 const outcomes=await Promise.allSettled([workerPromise,contentPromise]);
 const worker=outcomes[0].status==='fulfilled'?outcomes[0].value:{ok:false,error:String(outcomes[0].reason)};
 const result=outcomes[1].status==='fulfilled'?outcomes[1].value:{content:{ok:false,error:String(outcomes[1].reason)},repair:null};
 const {content,repair}=result;
 const [finalState,end]=await Promise.all([
  timed('finalStateMs',()=>debugWithDeadline(requestFor('CS3_STATE'),'final-state')),
  timed('finalTabIdentityMs',()=>debugReadTarget(id))
 ]);
 if(!worker?.ok)reasons.push('worker-debug-unavailable');
 if(!content?.ok)reasons.push('content-debug-unavailable');
 if(!finalState?.ok)reasons.push('final-state-unavailable');
 if(start.identity.tabId!==end.identity.tabId || end.selectedTabId!==id ||
    start.identity.windowId!==end.identity.windowId)
  reasons.push('selected-tab-changed-during-collection');
 if(start.identity.conversation!==end.identity.conversation)
  reasons.push('conversation-navigated-during-collection');
 if(initial.state?.conversation!==finalState?.state?.conversation)
  reasons.push('state-conversation-changed-during-collection');
 if(debugStateFingerprint(worker?.state)!==debugStateFingerprint(finalState?.state))
  reasons.push('worker-state-changed-during-collection');
 if(debugStateFingerprint(initial?.state)!==debugStateFingerprint(finalState?.state))
  reasons.push('state-changed-during-collection');
 const pageConversation=end.identity.conversation;
 if(pageConversation&&worker?.state?.conversation&&worker.state.conversation!==pageConversation)
  reasons.push('worker-conversation-does-not-match-page');
 if(content?.conversation && pageConversation && content.conversation!==pageConversation)
  reasons.push('content-conversation-does-not-match-page');
 if(content?.conversation&&worker?.state?.conversation&&content.conversation!==worker.state.conversation)
  reasons.push('content-conversation-does-not-match-worker');
 const uniqueReasons=[...new Set(reasons)];
 return {version:chrome.runtime.getManifest().version,startedAt,capturedAt:new Date().toISOString(),
  captureDurationMs:Date.now()-startedMs,collectionTimingsMs,tabId:id,worker,content,
  snapshotValidation:{consistent:uniqueReasons.length===0,reasons:uniqueReasons,
   start,end,initialState:{conversation:initial.state?.conversation||null,count:initial.state?.count??null,
    enabled:initial.state?.enabled??null},finalState:{conversation:finalState?.state?.conversation||null,
    count:finalState?.state?.count??null,enabled:finalState?.state?.enabled??null}},
  reconnectProbe:{expectedVersion:chrome.runtime.getManifest().version,
   repairAttempted:repair!==null,repairSucceeded:repair?.ok===true,
   previousVersion:repair?.previousVersion??content?.previousContentVersion??null}};
}
async function updateDebug(){
 if(debugCollectionBusy)return;
 if(!Number.isInteger(tabId))return debugCopyStatus(uiText('No ChatGPT tab selected.'),false);
 debugCollectionBusy=true;
 const id=tabId,started=Date.now();
 // A Chrome session restore may have left the tab without this isolated
 // listener. Start reconnecting before the slower DEBUG collection.
 // Never leave the previous report in the normal Copy/Download path while a
 // newer snapshot is still being collected.
 debugReport='';
 el('debugOutput').textContent=uiText('Collecting a fresh DEBUG report…');
 el('debugConnection').textContent=uiText('Checking the current conversation…');
 el('debugMessages').textContent=uiText('Live snapshot pending');
 el('debugRefresh').disabled=true;el('debugCopy').disabled=true;el('debugDownload').disabled=true;
 el('debugCopy').textContent=uiText('Copy report');
 debugCopyStatus(uiText('Collecting — older reports cannot be copied as current. Copy saved is separate.'),null);
 const progress=setInterval(()=>{
  if(!debugReport)el('debugConnection').textContent=uiFormat('Collecting DEBUG · {seconds}s',{seconds:Math.floor((Date.now()-started)/1000)});
 },500);
 try{
  const queueHealth=await debugQueueHealth(id);
  if(queueHealth?.ok&&queueHealth.storageQueueProbe?.stalled){
   // When the canonical queue is stalled, a full DEBUG could also block.
   // Capture direct numeric queue evidence without creating ANY new write,
   // retry, clipboard modification, ownership claim, or HANDOFF transition.
   debugReport=cs3CompactDebug({version:chrome.runtime.getManifest().version,
    capturedAt:new Date().toISOString(),tabId:id,partial:true,
    warning:'STORAGE QUEUE STALLED: independent read-only queue probe. A pending write may still commit later. STOP is fail-closed; no Send, restart, HANDOFF or debug-backup write was attempted.',
    worker:{ok:false,error:'storage-queue-stalled',storageQueueProbe:queueHealth.storageQueueProbe},
    snapshotValidation:{consistent:false,reasons:['storage-queue-stalled'],verifiedSend:false}});
   el('debugOutput').textContent=debugReport;
   el('debugConnection').textContent=uiText('Storage queue stalled — partial DEBUG');
   el('debugMessages').textContent=uiText('Live ChatGPT snapshot intentionally skipped');
   debugCopyStatus(uiText('Partial report ready. Use Copy report or Download JSON; no storage backup was attempted.'),null);
   return;
  }
  // An old in-page button must never copy a stale snapshot during Refresh.
  try{await debugWithDeadline(boundPopupTabMessage(id,{type:PAGE_CLIPBOARD_CLEAR}),'debug-clipboard-reset')}catch(_e){}
  // Bound the *whole* diagnostic collection including its possible second
  // consistency pass. Individual 25s request deadlines do not bound the full
  // workflow; a changing conversation could otherwise look stuck forever.
  let report=await debugWithDeadline(debugCollectOnce(id),'complete-debug-collection');
  // Navigation and worker updates during collection may yield a mixed report.
  // Retry just once, using the same tab identity, rather than silently claiming
  // a mixed snapshot is current.
  if(!report.snapshotValidation.consistent &&
     report.snapshotValidation.reasons.some(x=>/changed|differs|match-page|match-worker/.test(x))){
   el('debugOutput').textContent=uiText('Conversation or tab state changed during collection. Checking once more…');
   report=await debugWithDeadline(debugCollectOnce(id),'debug-consistency-retry');
   report.snapshotValidation.retried=true;
  }
  debugReport=cs3CompactDebug(report);
  el('debugOutput').textContent=debugReport;
  // Persist first, while the popup still exists. Attempt clipboard copy only
  // once, and never let clipboard policy failures erase the saved report.
  let stored=false;
  try{await retainFreshDebug(debugReport,id);stored=true}catch(_e){}
  // A diagnostic refresh does not copy to the OS clipboard or overwrite the pinned DEBUG.
  const consistent=report.snapshotValidation.consistent;
  el('debugConnection').textContent=consistent?uiFormat('Fresh snapshot · {seconds}s',{seconds:(report.captureDurationMs/1000).toFixed(1)}):
   uiText('WARNING — snapshot not consistent');
  el('debugMessages').textContent=report.content?.monitoring===false?
   uiFormat('Passive · User bubbles: {count}',{count:report.content.dom?.userBubbleCount??'—'}):
   uiFormat('Messages: {count}',{count:report.content?.messages??'—'});
  // One primary Copy report button stays INSIDE the DEBUG dialog. Merely
  // opening or refreshing DEBUG must not write anything to the OS clipboard.
  debugCopyStatus(stored?'':uiText('DEBUG backup failed. Download JSON instead.'),stored?null:false);
 }catch(e){
  // The full DOM/worker diagnostic can time out on long conversations. Rather
  // than strand the user at Collecting, offer a clearly marked PARTIAL snapshot
  // from read-only worker state. Never relabel it as a complete verified DEBUG.
  const failure=String(e);
  let state=null,blocker=null;
  try{state=await debugWithDeadline(chrome.runtime.sendMessage({type:'CS3_STATE',tabId:id}),'partial-state')}catch(_e){}
  try{blocker=await debugWithDeadline(chrome.runtime.sendMessage({type:'CS3_HANDOFF_BLOCKER_GET',tabId:id}),'partial-handoff-review')}catch(_e){}
  let qh=null;try{qh=await debugQueueHealth(id)}catch(_e){}
  if(state?.ok||blocker?.ok){
   debugReport=cs3CompactDebug({version:chrome.runtime.getManifest().version,
    capturedAt:new Date().toISOString(),tabId:id,partial:true,fullDiagnosticError:failure,
    warning:'UNVERIFIED PARTIAL DEBUG — full DOM snapshot was not completed; no Send/restart was requested',
    workerState:state?.ok?state.state:null,
    storageQueueProbe:qh?.ok?qh.storageQueueProbe:null,
    handoffReview:blocker?.ok?blocker:null});
   el('debugOutput').textContent=debugReport;
   el('debugConnection').textContent=uiText('Partial DEBUG — full collection timed out');
   el('debugMessages').textContent=uiText('Full DOM snapshot unavailable');
   try{await debugWithDeadline(retainFreshDebug(debugReport,id),'partial-debug-save')}catch(_e){}
   debugCopyStatus(uiText('Partial report ready. Delivery status is not verified. No HANDOFF state was changed.'),null);
  }else{
   debugReport='';
   el('debugOutput').textContent=uiText('DEBUG collection failed. No previous report was substituted.')+'\n'+failure+
    '\n'+uiText('The previous saved DEBUG remains available through Copy saved. No HANDOFF state was changed.');
   el('debugConnection').textContent=uiText('DEBUG unavailable');
   el('debugMessages').textContent=uiText('No verified snapshot');
   debugCopyStatus(uiText('Refresh again to collect a new report. Copy saved is an explicitly older copy.'),false);
  }
 }finally{
  clearInterval(progress);debugCollectionBusy=false;
  el('debugRefresh').disabled=false;
  el('debugCopy').disabled=!debugReport;el('debugDownload').disabled=!debugReport;
 }
}
// DEBUG opens as a real, self-contained window in the ChatGPT TAB.
// The trusted Copy click must occur on that page; an extension popup write
// previously failed to reach Windows clipboard history on this machine.
// If injection cannot be confirmed, keep the ordinary popup DEBUG available
// with its Refresh, Copy, Saved and Download functionality intact.
const PAGE_DEBUG_PANEL='CSQ_SHOW_DEBUG_REPORT_PANEL';
el('footerDebug').onclick=async()=>{
 openFadingDialog(el('debugDialog'));
 await updateDebug();
 if(!debugReport||!Number.isInteger(tabId))return;
 try{
  const ready=await preparePageClipboard(tabId);
  if(!ready.ok)throw new Error(ready.error||'Cannot open the in-page DEBUG window');
  const shown=await boundPopupTabMessage(tabId,{
   type:PAGE_DEBUG_PANEL,text:debugReport,tabId,
   summary:{connection:el('debugConnection').textContent,messages:el('debugMessages').textContent}
  },ready.identity);
  if(shown?.ok!==true||shown?.panelShown!==true)throw new Error(shown?.error||'In-page DEBUG did not open');
  // The single report-copy control is now INSIDE the DEBUG window in ChatGPT.
  // Closing the popup makes the already-visible page window usable.
  window.close();
 }catch(e){
  debugCopyStatus(uiFormat('DEBUG is available here; page window unavailable: {reason}',{reason:String(e?.message||e)}),false);
 }
};
el('debugRefresh').onclick=()=>{void updateDebug()};
// Copy must work even if Clipboard API is unavailable inside a Chrome extension popup.
function debugCopyStatus(message,success){
 const node=el('debugCopyStatus');
 formattedNotices.delete(node);
 node.textContent=uiText(message);
 node.setAttribute('role','status');
 node.style.color=success===true?'#98dfb4':success===false?'#ffb8b8':'#ffc887';
}
// Clipboard copying is initiated *synchronously* inside the user's click.
// A clipboard API promise may settle after the popup loses focus. Therefore
// the first attempt uses a real selected text node, and the offscreen Chrome
// clipboard route is an independent fallback rather than another popup write.
const WINDOWS_HISTORY_ITEM_LIMIT=4*1024*1024;
function debugClipboardHistoryInfo(value){
 const estimatedWindowsBytes=(value.length+1)*2;
 return {estimatedWindowsBytes,historySizeEligible:estimatedWindowsBytes<WINDOWS_HISTORY_ITEM_LIMIT};
}
function copyBySelectionNow(value){
 const openDialogs=Array.from(document.querySelectorAll('dialog[open]'));
 const parent=openDialogs.at(-1)||document.body;
 const previous=document.activeElement;
 const field=document.createElement('textarea');
 field.value=value;
 field.readOnly=true;
 field.setAttribute('aria-hidden','true');
 field.setAttribute('tabindex','-1');
 field.style.cssText='position:fixed;left:6px;top:6px;width:2px;height:2px;opacity:0;pointer-events:none;z-index:0';
 parent.appendChild(field);
 let sawCopyEvent=false;
 const onCopy=event=>{
  if(!event.clipboardData)return;
  event.clipboardData.setData('text/plain',value);
  event.preventDefault();
  sawCopyEvent=true;
 };
 field.addEventListener('copy',onCopy);
 let accepted=false;
 try{
  field.focus({preventScroll:true});
  field.select();
  field.setSelectionRange(0,field.value.length);
  if(document.activeElement===field && field.selectionStart===0 && field.selectionEnd===field.value.length){
   accepted=!!document.execCommand('copy') && sawCopyEvent;
  }
 }catch(_e){accepted=false;}
 finally{
  field.removeEventListener('copy',onCopy);
  field.remove();
  try{if(previous?.isConnected)previous.focus({preventScroll:true})}catch(_e){}
 }
 return accepted;
}
// A restored Chrome session can have a ChatGPT document that missed content
// script registration. Check this when opening DEBUG (before Copy is clicked),
// then inject the isolated clipboard-only handler exactly once if missing.
const PAGE_CLIPBOARD_READY='CSQ_DEBUG_CLIPBOARD_READY';
const PAGE_CLIPBOARD_COPY='CSQ_COPY_DEBUG_VIA_CHATGPT_TAB';
const PAGE_CLIPBOARD_MANUAL='CSQ_SHOW_DEBUG_COPY_CONTROL';
const PAGE_CLIPBOARD_CLEAR='CSQ_CLEAR_DEBUG_COPY_CONTROL';
const pageClipboardPrepared=new Map();
const readyPageClipboardTabs=new Set();
async function preparePageClipboard(tab){
 if(!Number.isInteger(tab))return {ok:false,error:'No target tab'};
 let identity;
 try{identity=await popupCaptureBoundDocument(tab)}
 catch(e){return {ok:false,error:String(e?.message||e)}}
 // A task waiting on a previous document/route may not prepare the new one.
 const key=tab+'|'+(identity.documentId||'legacy')+'|'+identity.pathname;
 if(pageClipboardPrepared.has(key))return pageClipboardPrepared.get(key);
 const preparation=(async()=>{
  const selected=await cs3PopupActiveTabQuery();
  if(selected?.[0]?.id!==tab){
   readyPageClipboardTabs.delete(tab);
   return {ok:false,error:'Target ChatGPT tab is no longer selected'};
  }
  try{
   const status=await boundPopupTabMessage(tab,{type:PAGE_CLIPBOARD_READY},identity);
   if(status?.ok===true && status.handler==='chatsequel-page-copy' &&
      status.version===chrome.runtime.getManifest().version &&
      status.capabilities==='handoff-sections-editor-v1'){
    readyPageClipboardTabs.add(tab);return {ok:true,alreadyPresent:true,identity};
   }
  }catch(_e){}
  // Repair only the originally selected Chrome document. A navigation during
  // injection fails closed; it must not install an old utility in a new page.
  await popupInjectBoundDocument(tab,identity,['src/shared/handoff/handoff-editor-sections.js','src/content/handoff-archive-ui.js','src/content/handoff-shadow-i18n.js','src/content/debug-page-copy.js']);
  const checked=await boundPopupTabMessage(tab,{type:PAGE_CLIPBOARD_READY},identity);
  if(checked?.ok===true){readyPageClipboardTabs.add(tab);return {ok:true,restored:true,identity};}
  readyPageClipboardTabs.delete(tab);
  return {ok:false,error:'Clipboard handler could not reconnect'};
 })().catch(e=>({ok:false,error:String(e?.message||e)}));
 pageClipboardPrepared.set(key,preparation);
 try{return await preparation}finally{pageClipboardPrepared.delete(key)}
}
// Experimental no-installer path: Chrome copies *from the ChatGPT tab*, not
// from the extension popup. Only the explicit Copy report click sends DEBUG
// to an isolated content script; page JS never receives a runtime message.
// The Windows Win+V HISTORY itself is inaccessible to web extensions.
async function copyReportToClipboard(value){
 if(!value)throw new Error('Report is empty. Click Refresh first.');
 const info=debugClipboardHistoryInfo(value);
 let pageError='';
 if(Number.isInteger(tabId)){
  try{
   // Never copy from the popup first. It is the route that Windows failed to
   // retain in Win+V on the user's machine. The page route must be primary.
   const prepared=await preparePageClipboard(tabId);
   if(!prepared.ok)throw new Error(prepared.error||'ChatGPT clipboard handler unavailable');
   const response=await boundPopupTabMessage(tabId,{type:PAGE_CLIPBOARD_COPY,text:value},prepared.identity);
   if(response?.ok===true && response.length===value.length){
    return {method:response.method,attemptedFromPage:true,historyVerified:false,...info};
   }
   pageError=String(response?.error||'ChatGPT-tab clipboard copy refused');
  }catch(e){
   readyPageClipboardTabs.delete(tabId);
   pageError=String(e?.message||e);
  }
  // A background message may be refused because the popup has keyboard
  // focus. Prepare a one-time button IN the ChatGPT tab. Clicking it gives a
  // real user gesture in the page, without installing a Windows helper.
  try{
   const ready=await preparePageClipboard(tabId);
   if(ready.ok){
    const manual=await boundPopupTabMessage(tabId,{type:PAGE_CLIPBOARD_MANUAL,text:value},ready.identity);
    if(manual?.ok===true){
     return {method:'chatgpt-tab-user-click',manualPageClick:true,
      attemptedFromPage:false,historyVerified:false,pageError,...info};
    }
    pageError+='; in-page button: '+String(manual?.error||'not available');
   }else pageError+='; in-page button: '+String(ready.error||'not available');
  }catch(e){pageError+='; in-page button: '+String(e?.message||e)}
 }
 // Last-resort Ctrl+V copy only. Never report this as Win+V success.
 if(copyBySelectionNow(value))return {method:'extension-popup-selection',
  attemptedFromPage:false,historyVerified:false,pageError,...info};
 try{
  const reply=await chrome.runtime.sendMessage({type:'CSQ_CLIPBOARD_WRITE',text:value});
  if(reply?.ok===true)return {method:'chrome-offscreen',
   attemptedFromPage:false,historyVerified:false,pageError,...info};
 }catch(_e){}
 throw new Error('Copy refused. Page: '+pageError);
}
// This DEBUG-specific route starts clipboard work during the actual click in
// the extension popup. Unlike the old v1.0.72 path, it never creates a second
// Copy report control on the ChatGPT page. HANDOFF copying remains unchanged.
function copyDebugFromPopup(value){
 if(typeof value!=='string'||!value)throw new Error('Report is empty. Click Refresh first.');
 const info=debugClipboardHistoryInfo(value);
 // Try the same native, selected-text copy that an ordinary Copy DEBUG click
 // can perform. No await or extension messaging may run before this attempt.
 if(copyBySelectionNow(value))return Promise.resolve({method:'extension-popup-selection',historyVerified:false,...info});
 // If Chrome declines the selection-copy, begin its Clipboard API while the
 // original click still has transient user activation.
 let api=null;
 try{if(typeof navigator.clipboard?.writeText==='function')api=navigator.clipboard.writeText(value)}catch(_e){}
 const offscreenFallback=async()=>{
  const result=await chrome.runtime.sendMessage({type:'CSQ_CLIPBOARD_WRITE',text:value});
  if(result?.ok!==true)throw new Error(result?.error||'Clipboard write refused');
  return {method:'chrome-offscreen',historyVerified:false,...info};
 };
 if(api)return Promise.resolve(api).then(()=>({method:'extension-popup-clipboard-api',historyVerified:false,...info}),offscreenFallback);
 return offscreenFallback();
}
// Copy report is only shown within DEBUG. Its label remains unchanged after
// success, so the control can immediately be used again if needed.
el('debugCopy').onclick=async()=>{
 const button=el('debugCopy');
 if(button.disabled)return;
 const report=debugReport;
 if(!report)return debugCopyStatus(uiText('Report is empty. Click Refresh first.'),false);
 button.disabled=true;
 // Crucial: initiate the clipboard operation BEFORE the first await.
 const copying=copyDebugFromPopup(report);
 debugCopyStatus(uiText('Copying report…'),null);
 try{
  const outcome=await copying;
  const saved={text:report,savedAt:new Date().toISOString(),tabId,kind:'user-pinned'};
  let backupError=null;
  try{
   await chrome.storage.local.set({[DEBUG_PIN_KEY]:saved});
   pinnedSavedDebug=saved;savedDebugReady=true;setSavedDebugCopyReady();
  }catch(e){backupError=String(e)}
  if(backupError)debugCopyStatus(uiText('DEBUG backup failed. Download JSON instead.'),false);
  else if(!outcome.historySizeEligible)debugCopyStatus(uiText('Copy accepted but saved DEBUG exceeds the 4 MB Win+V item limit.'),false);
  else debugCopyStatus(uiFormat('Copied and saved inside Conversation Relay ({method}). You can copy it again or download JSON.',{method:outcome.method}),true);
 }catch(e){debugCopyStatus(uiFormat('Copy failed: {reason}',{reason:String(e?.message||e)}),false)}
 finally{button.disabled=!debugReport;button.textContent=uiText('Copy report')}
};
let lastSavedDebug=null;
let pinnedSavedDebug=null;
let savedDebugReady=false;
function selectedSavedDebug(){return pinnedSavedDebug?.text?pinnedSavedDebug:lastSavedDebug;}
function setSavedDebugCopyReady(){
 const button=el('debugCopySaved');
 if(button){
  button.disabled=!savedDebugReady||!selectedSavedDebug()?.text;
  button.textContent=uiText(pinnedSavedDebug?.text?'Restore copied DEBUG':'Copy last snapshot');
  button.title=pinnedSavedDebug?.text?uiText('Copy the explicitly pinned DEBUG again, even after other clipboard copies and Refresh'):uiText('Copy the latest automatic snapshot');
 }
 const download=el('debugDownloadSaved');
 if(download)download.disabled=!savedDebugReady||!selectedSavedDebug()?.text;
}
// Copy saved must be an entirely synchronous clipboard initiation from the
// trusted click. An awaited storage read here loses Chrome user activation.
void chrome.storage.local.get([DEBUG_SAVE_KEY,DEBUG_PIN_KEY]).then(data=>{
 if(!lastSavedDebug)lastSavedDebug=data[DEBUG_SAVE_KEY]||null;
 if(!pinnedSavedDebug)pinnedSavedDebug=data[DEBUG_PIN_KEY]||null;
 savedDebugReady=true;setSavedDebugCopyReady();
}).catch(()=>{savedDebugReady=true;setSavedDebugCopyReady();});
chrome.storage.onChanged.addListener((changes,area)=>{
 if(area!=='local'||(!changes[DEBUG_SAVE_KEY]&&!changes[DEBUG_PIN_KEY]))return;
 if(changes[DEBUG_SAVE_KEY])lastSavedDebug=changes[DEBUG_SAVE_KEY].newValue||null;
 if(changes[DEBUG_PIN_KEY])pinnedSavedDebug=changes[DEBUG_PIN_KEY].newValue||null;
 savedDebugReady=true;setSavedDebugCopyReady();
});

el('debugCopySaved').onclick=async()=>{
 // Clipboard initiation must happen before awaiting extension storage.
 const saved=selectedSavedDebug();
 if(!saved?.text)return debugCopyStatus(uiText('No saved DEBUG yet. Use Copy report to pin it.'),false);
 const copying=copyDebugFromPopup(saved.text);
 // Legacy v0.3.203 saved snapshots must also become pinned if the user
 // explicitly copies them, or the next Refresh would overwrite their only copy.
 const needsPin=!pinnedSavedDebug?.text;
 const pin={...saved,savedAt:new Date().toISOString(),kind:'user-pinned'};
 const storage=needsPin?chrome.storage.local.set({[DEBUG_PIN_KEY]:pin}):Promise.resolve();
 const [copyResult,storeResult]=await Promise.allSettled([copying,storage]);
 if(needsPin&&storeResult.status==='fulfilled')pinnedSavedDebug=pin;
 savedDebugReady=true;setSavedDebugCopyReady();
 const storageError=storeResult.status==='rejected'?storeResult.reason:null;
 if(copyResult.status==='fulfilled'){
  debugCopyStatus(uiFormat('Copied and saved inside Conversation Relay ({method}). You can copy it again or download JSON.',{method:copyResult.value.method}),true);
  if(storageError)debugCopyStatus(uiFormat('Copy accepted but saving the pinned report failed: {reason}',{reason:String(storageError)}),false);
  else if(!copyResult.value.historySizeEligible)debugCopyStatus(uiText('Copy accepted but saved DEBUG exceeds the 4 MB Win+V item limit.'),false);
 }else{
  debugCopyStatus(storageError?
   uiFormat('Clipboard and pinned storage failed: {clipboard} / {storage}',{clipboard:String(copyResult.reason),storage:String(storageError)}):
   uiFormat('Copy failed. Saved DEBUG is still available. {reason}',{reason:String(copyResult.reason)}),false);
 }
};
// A durable escape hatch when Chrome or another application overrides the
// OS clipboard: show the exact locally stored JSON as selectable text.
el('debugViewSaved').onclick=async()=>{
 try{
  const saved=selectedSavedDebug();
  if(!saved?.text)return debugCopyStatus(uiText('No saved report yet. Generate DEBUG first.'),false);
  savedDebugReady=true;setSavedDebugCopyReady();
  el('debugOutput').textContent=saved.text;
  el('debugConnection').textContent=uiFormat('Saved DEBUG (not live) · {date}',{date:saved.savedAt||''});
  el('debugMessages').textContent=uiText('Use Restore copied DEBUG or Download saved');
  // Current-report actions must never silently operate on a different report
  // than the one visible in the viewer. Refresh to return to a live snapshot.
  debugReport='';el('debugCopy').disabled=true;el('debugDownload').disabled=true;
  el('debugOutput').focus({preventScroll:true});
  debugCopyStatus(uiFormat('Showing {kind} DEBUG. It survives clipboard replacement, refresh and popup closure.',{kind:uiText(pinnedSavedDebug?.text?'the copied/pinned':'the most recent automatically saved')}),true);
 }catch(e){debugCopyStatus(uiFormat('Unable to load saved DEBUG: {reason}',{reason:String(e)}),false)}
};
function downloadDebugText(text,kind){
 if(!text)throw new Error(uiText('No saved report to download'));
 const name='Conversation-Relay-DEBUG-'+kind+'-'+new Date().toISOString().replace(/[:.]/g,'-')+'.json';
 const url=URL.createObjectURL(new Blob([text],{type:'application/json;charset=utf-8'}));
 const anchor=document.createElement('a');anchor.href=url;anchor.download=name;
 document.body.appendChild(anchor);anchor.click();anchor.remove();
 setTimeout(()=>URL.revokeObjectURL(url),5000);
 return name;
}
el('debugDownloadSaved').onclick=()=>{
 try{
  const saved=selectedSavedDebug();
  const name=downloadDebugText(saved?.text,'SAVED');
  debugCopyStatus(uiFormat('Saved DEBUG downloaded as {name}. This file is independent of Windows clipboard.',{name}),true);
 }catch(e){debugCopyStatus(uiFormat('Saved DEBUG download failed: {reason}',{reason:String(e)}),false)}
};
el('debugDownload').onclick=async()=>{
 try{
  const report=debugReport;
  if(!report)return debugCopyStatus(uiText('No current report to download. Use Refresh first; Copy saved is a separate older copy.'),false);
  const name=downloadDebugText(report,'CURRENT');
  debugCopyStatus(uiFormat('DEBUG saved as {filename}. This does not depend on the Windows clipboard.',{filename:name}),true);formattedNotices.set(el('debugCopyStatus'),{key:'DEBUG saved as {filename}. This does not depend on the Windows clipboard.',vars:{filename:name}});
 }catch(e){debugCopyStatus(uiFormat('DEBUG download failed: {reason}',{reason:String(e)}),false)}
};
el('debugClose').onclick=()=>closeFadingDialog(el('debugDialog'));

// Keep the advanced menu collapsed after choosing a utility, without resetting any saved report.
el('debugMore')?.querySelector('.debugMoreMenu')?.addEventListener('click',event=>{
 if(event.target.closest('button'))el('debugMore').open=false;
});
