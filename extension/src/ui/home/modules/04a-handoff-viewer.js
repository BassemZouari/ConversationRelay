'use strict';
// Read-only viewer. Never creates a transfer, changes a timer, navigates or sends.
// A prepared workflow has precedence over a fresh preview, but a preview is
// explicitly labelled provisional: it is NOT a pre-approved Send payload.
let handoffViewerText='';
let handoffViewerBusy=false;
let handoffViewerKind='';
let handoffViewerIdentity=null;
let handoffViewerEditorData=null;
const handoffViewerNode=id=>document.getElementById(id);
// Use the popup's active locale; keep raw HANDOFF source text unchanged.
// The fallback is used by isolated Node tests without an i18n runtime.
const viewerText=key=>typeof uiText==='function'?uiText(key):key;
const viewerFormat=(key,vars)=>typeof uiFormat==='function'?uiFormat(key,vars):
 Object.entries(vars||{}).reduce((text,[name,value])=>text.replaceAll('{'+name+'}',String(value)),key);
function handoffViewerClear(message){
 handoffViewerText='';handoffViewerKind='';handoffViewerIdentity=null;handoffViewerEditorData=null;
 handoffViewerNode('handoffViewerContent').textContent=message||'';
 handoffViewerNode('handoffViewerCopy').disabled=true;
 handoffViewerNode('handoffViewerDownload').disabled=true;
 handoffViewerNode('handoffViewerCount').textContent='—';
}
function handoffViewerPrepared(h,identity,id){
 if(!h||typeof h.prompt!=='string'||!h.prompt||!h.transferId||
    !['wait-foreground','wait-open','opening','drafting','wait-send','paused','sending','failed','stopped'].includes(h.phase))return false;
 if(h.sourceTabId!==id&&h.targetTabId!==id)return false;
 // A reused tabId or a later, unrelated SPA conversation must not expose
 // a previous source prompt. A blank target is valid only during this transfer.
 const source=identity.conversation===h.conversation&&h.sourceTabId===id;
 const target=h.targetTabId===id&&(identity.conversation===null||
    (typeof h.destinationConversation==='string'&&identity.conversation===h.destinationConversation));
 return source||target;
}
function handoffViewerSet(text,kind,identity){
 handoffViewerText=text;handoffViewerKind=kind;handoffViewerIdentity=identity;
 handoffViewerNode('handoffViewerContent').textContent=text;
 handoffViewerNode('handoffViewerKind').textContent=kind;
 handoffViewerNode('handoffViewerCount').textContent=viewerFormat('{count} characters',{count:text.length.toLocaleString()});
 handoffViewerNode('handoffViewerCopy').disabled=false;
 handoffViewerNode('handoffViewerDownload').disabled=false;
 handoffViewerNode('handoffViewerStatus').textContent=viewerText('Large Edit HANDOFF panel saves selections; this fallback is read-only. No Send or navigation.');
}
async function refreshHandoffViewer(){
 if(handoffViewerBusy)return false;
 const id=tabId;
 if(!Number.isInteger(id)){
  handoffViewerClear(viewerText('Open a ChatGPT tab to view the HANDOFF.'));return false;
 }
 handoffViewerBusy=true;
 const refresh=handoffViewerNode('handoffViewerRefresh');refresh.disabled=true;
 handoffViewerClear(viewerText('Checking the selected conversation…'));
 handoffViewerNode('handoffViewerKind').textContent=viewerText('Checking HANDOFF identity…');
 handoffViewerNode('handoffViewerStatus').textContent=viewerText('No SEND will occur.');
 try{
  const before=await popupCaptureBoundDocument(id);
  if(!before.conversation)throw Error(viewerText('Open the original ChatGPT conversation to edit its HANDOFF.'));
  let response=await request('CS3_HANDOFF_EDITOR_OPEN');
  if(response?.ok&&response.mode==='prepared'&&['wait-foreground','wait-open'].includes(response.phase)&&response.canSave){
   // Editing a 30-second HANDOFF cannot be practical unless navigation is
   // paused first. The deliberate Edit click authorizes a PAUSE, never a Send.
   const pause=await request('CS3_HANDOFF_PAUSE');
   if(!pause?.ok)throw Error(viewerFormat('Cannot safely pause the pending HANDOFF: {reason}',{reason:pause?.error||'unknown'}));
   const resumed=await request('CS3_HANDOFF_EDITOR_OPEN');
   if(!resumed?.ok||resumed.mode!=='prepared'||resumed.transferId!==response.transferId||
      resumed.phase!=='paused'||!resumed.canSave)
    throw Error(viewerText('HANDOFF state changed while pausing for editing. Open the extension again.'));
   response=resumed;
  }
  if(!response?.ok||typeof response.baseText!=='string'||typeof response.editedText!=='string'||
     !/^AUTOMATIC CHATSEQUEL HANDOFF — CONTEXT ENGINE(?: v2(?: \(BETA\))?)?\n/.test(response.baseText)||
     !/^AUTOMATIC CHATSEQUEL HANDOFF — CONTEXT ENGINE(?: v2(?: \(BETA\))?)?\n/.test(response.editedText))
   throw Error(response?.error||viewerText('The HANDOFF editor could not open.'));
  const after=await popupCaptureBoundDocument(id);
  if(!popupSameDocumentAndRoute(before,after)||id!==tabId||response.conversation!==before.conversation)
   throw Error(viewerText('The ChatGPT document or conversation changed during context collection. Edit cancelled.'));
  handoffViewerEditorData=response;
  handoffViewerSet(response.editedText,response.mode==='prepared'?
   viewerFormat('Prepared HANDOFF · {phase} · {mode}',{phase:response.phase,mode:response.canSave?viewerText('editable before opening'):viewerText('read-only; sending may have started')}):
   viewerText('Live HANDOFF context · edit rules will apply to the next HANDOFF'),after);
  return true;
 }catch(e){
  handoffViewerClear(viewerText('HANDOFF unavailable for this exact document.'));
  handoffViewerNode('handoffViewerKind').textContent=viewerText('Preview unavailable');
  handoffViewerNode('handoffViewerStatus').textContent=String(e?.message||e);
  return false;
 }finally{handoffViewerBusy=false;refresh.disabled=false;}
}
const PAGE_HANDOFF_PANEL='CSQ_SHOW_HANDOFF_REPORT_PANEL';
async function openHandoffViewer(){
 const dialog=handoffViewerNode('handoffViewerDialog');
 // Keep the DEBUG-like dialog as a safe fallback if content reconnect fails.
 openFadingDialog(dialog);
 const populated=await refreshHandoffViewer();
 if(!populated||!handoffViewerText||!handoffViewerIdentity||!handoffViewerEditorData)return;
 const id=handoffViewerIdentity.tabId,expected=handoffViewerIdentity;
 try{
  const ready=await preparePageClipboard(id);
  if(!ready?.ok)throw Error(ready?.error||viewerText('ChatGPT page viewer unavailable'));
  if(!popupSameDocumentAndRoute(expected,ready.identity))
   throw Error(viewerText('ChatGPT document or conversation changed before opening the HANDOFF window'));
  const shown=await boundPopupTabMessage(id,{
   type:PAGE_HANDOFF_PANEL,text:handoffViewerText,tabId:id,
   editor:{conversation:handoffViewerEditorData.conversation,
    baseText:handoffViewerEditorData.baseText,excludedIds:handoffViewerEditorData.excludedIds,
    mode:handoffViewerEditorData.mode,transferId:handoffViewerEditorData.transferId,
    canSave:handoffViewerEditorData.canSave,history:handoffViewerEditorData.history},
   summary:{connection:handoffViewerKind,messages:handoffViewerNode('handoffViewerCount').textContent+' · '+viewerText('No SEND will occur.')}
  },expected);
  if(shown?.ok!==true||shown?.panelShown!==true)
   throw Error(shown?.error||viewerText('The in-page HANDOFF window could not open'));
  // The large HANDOFF window is now visible on the ChatGPT page, like DEBUG.
  // Closing the toolbar popup makes that window usable immediately.
  window.close();
 }catch(e){
  try{
   if(!popupSameDocumentAndRoute(expected,await popupCaptureBoundDocument(id)))
    handoffViewerClear(viewerText('The ChatGPT document changed. Refresh to collect a new HANDOFF.'));
  }catch(_e){handoffViewerClear(viewerText('The selected ChatGPT document is no longer available.'));}
  handoffViewerNode('handoffViewerStatus').textContent=viewerFormat('Large page window unavailable: {reason}. This popup view remains available.',{reason:String(e?.message||e)});
 }
}
handoffViewerNode('handoffViewerOpen').onclick=openHandoffViewer;
handoffViewerNode('handoffViewerRefresh').onclick=()=>{void refreshHandoffViewer()};
handoffViewerNode('handoffViewerClose').onclick=()=>closeFadingDialog(handoffViewerNode('handoffViewerDialog'));
handoffViewerNode('handoffViewerCopy').onclick=async()=>{
 const text=handoffViewerText,kind=handoffViewerKind;
 if(!text)return;
 // User-initiated only; does not pin/overwrite the DEBUG report or a Send record.
 try{
  const copying=copyReportToClipboard(text);
  const result=await copying;
  handoffViewerNode('handoffViewerStatus').textContent=kind+' · '+
   (result?.verified?viewerText('HANDOFF copied. No Send.'):viewerText('Copy requested; paste to verify. No Send.'));
 }catch(e){handoffViewerNode('handoffViewerStatus').textContent=viewerFormat('Copy failed: {reason}',{reason:String(e?.message||e)})}
};
handoffViewerNode('handoffViewerDownload').onclick=()=>{
 if(!handoffViewerText)return;
 const url=URL.createObjectURL(new Blob([handoffViewerText],{type:'text/plain;charset=utf-8'}));
 try{
  const link=document.createElement('a');link.href=url;
  link.download='Conversation-Relay-HANDOFF-'+new Date().toISOString().replace(/[:.]/g,'-')+'.txt';
  document.body.appendChild(link);link.click();link.remove();
  handoffViewerNode('handoffViewerStatus').textContent=viewerText('HANDOFF saved as TXT. No Send.');
 }finally{setTimeout(()=>URL.revokeObjectURL(url),5000)}
};
