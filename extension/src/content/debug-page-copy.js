(() => {
 'use strict';
 const TYPE = 'CSQ_COPY_DEBUG_VIA_CHATGPT_TAB';
 const READY = 'CSQ_DEBUG_CLIPBOARD_READY';
 const MANUAL = 'CSQ_SHOW_DEBUG_COPY_CONTROL';
 const CLEAR = 'CSQ_CLEAR_DEBUG_COPY_CONTROL';
 const SHOW_DEBUG_PANEL = 'CSQ_SHOW_DEBUG_REPORT_PANEL';
 const SHOW_HANDOFF_PANEL = 'CSQ_SHOW_HANDOFF_REPORT_PANEL';
 const DEBUG_PIN_KEY = 'cs3:debugPinnedCopy';
 const handlerVersion=chrome.runtime.getManifest().version;
 if(globalThis.__csqDebugClipboardHandlerInstalledVersion===handlerVersion)return;
 try{globalThis.__csqDebugClipboardDispose?.()}catch(_e){}
 globalThis.__csqDebugClipboardHandlerInstalledVersion=handlerVersion;
 globalThis.__csqDebugClipboardHandlerInstalled=true;
 const MAX = 2_000_000;
 let active = false;
 let pendingText = null;
 let pendingTabId = null;
 let pendingHost = null;
 let expiration = null;
 let debugPanelHost = null;
 let debugPanelDispose = null;
 function clearPending(){
  if(expiration){clearTimeout(expiration);expiration=null;}
  if(pendingHost){pendingHost.remove();pendingHost=null;}
  pendingText=null;
  pendingTabId=null;
 }
 function offerManualButton(value,sourceTabId){
  clearPending();
  const host=document.createElement('div');
  host.dataset.chatsequelClipboardOffer='';
  host.style.cssText='position:fixed;right:20px;bottom:105px;z-index:2147483646;pointer-events:auto';
  const root=host.attachShadow({mode:'closed'});
  const wrap=document.createElement('div');
  wrap.style.cssText='display:flex;align-items:center;gap:6px;padding:6px;border:1px solid #47776a;border-radius:12px;background:#142521;color:#f0faf5;box-shadow:0 4px 24px #0008;font:600 13px system-ui,sans-serif;direction:ltr';
  const copyButton=document.createElement('button');
  copyButton.type='button';
  copyButton.textContent='📋 '+(window.CS3_I18N?.t('Copy report')||'Copy report');
  copyButton.setAttribute('aria-label',window.CS3_I18N?.t('Copy report')||'Copy report');
  copyButton.style.cssText='background:#166e59;color:white;border:0;border-radius:8px;padding:9px 12px;font:inherit;cursor:pointer';
  const close=document.createElement('button');
  close.type='button';close.textContent='×';close.setAttribute('aria-label',window.CS3_I18N?.t('Close')||'Close');
  close.style.cssText='background:transparent;color:#f4f4f4;border:0;font:700 18px system-ui;cursor:pointer';
  copyButton.addEventListener('click',async event=>{
   if(!event.isTrusted)return;
   event.stopPropagation();
   if(!pendingText||copyButton.disabled)return;
   const selected=pendingText, selectedTabId=pendingTabId;
   let copied=selectionCopy(selected);
   if(!copied){
    try{
     if(typeof navigator.clipboard?.writeText!=='function')throw Error('Clipboard unavailable');
     await navigator.clipboard.writeText(selected);
     copied=true;
    }catch(_e){}
   }
   if(!copied){
    copyButton.textContent=window.CS3_I18N?.t('Copy failed')||'Copy failed';
    return;
   }
   pendingText=null;
   copyButton.disabled=true;
   copyButton.textContent=window.CS3_I18N?.t('Copied ✓')||'Copied ✓';
   try{
    await chrome.storage.local.set({[DEBUG_PIN_KEY]:{
     text:selected,savedAt:new Date().toISOString(),tabId:selectedTabId,kind:'user-pinned'
    }});
   }catch(_e){copyButton.textContent=window.CS3_I18N?.t('Copied · backup unavailable')||'Copied · backup unavailable';}
   if(expiration)clearTimeout(expiration);
   expiration=setTimeout(clearPending,2500);
  });
  close.addEventListener('click',clearPending);
  wrap.append(copyButton,close);root.append(wrap);
  (document.body||document.documentElement).appendChild(host);
  pendingHost=host;pendingText=value;pendingTabId=sourceTabId;
  expiration=setTimeout(clearPending,180000);
  return {ok:true,controlShown:true};
 }
 const onPageHide=()=>{clearPending();debugPanelDispose?.(true)};
 window.addEventListener('pagehide',onPageHide);
 function eligible() {
  return location.origin === 'https://chatgpt.com' && document.visibilityState === 'visible';
 }
 function selectionCopy(value) {
  const original = document.activeElement;
  const host = document.createElement('div');
  host.dataset.chatsequelCopyTransient = '';
  host.style.cssText = 'position:fixed;top:0;left:0;width:1px;height:1px;overflow:hidden;opacity:0;pointer-events:none;z-index:-1';
  const root = host.attachShadow({mode:'closed'});
  const text = document.createElement('textarea');
  text.value = value;
  text.readOnly = true;
  text.setAttribute('aria-label',window.CS3_I18N?.t('Conversation Relay ephemeral clipboard copy')||'Conversation Relay ephemeral clipboard copy');
  root.appendChild(text);
  let copyEvent = false;
  function onCopy(event) {
   copyEvent = true;
   event.stopPropagation();
   event.stopImmediatePropagation();
  }
  text.addEventListener('copy', onCopy);
  (document.body||document.documentElement).appendChild(host);
  let accepted = false;
  try {
   text.focus({preventScroll:true});
   text.select();
   text.setSelectionRange(0,text.value.length);
   accepted = !!document.execCommand('copy') && copyEvent;
  } catch (_) {accepted = false;}
  finally {
   text.removeEventListener('copy',onCopy);
   host.remove();
   if(original?.isConnected)try{original.focus({preventScroll:true})}catch(_){}
  }
  return accepted;
 }
 async function copy(value) {
  if(selectionCopy(value))return {ok:true,method:'chatgpt-tab-native-selection',length:value.length,historyVerified:false};
  let apiError=null;
  if(typeof navigator.clipboard?.writeText==='function'){
   try{
    await navigator.clipboard.writeText(value);
    return {ok:true,method:'chatgpt-tab-clipboard-api',length:value.length,historyVerified:false};
   }catch(e){apiError=String(e?.message||e)}
  }
  return {ok:false,error:'ChatGPT tab clipboard copy refused'+(apiError?': '+apiError:'')};
 }
 function showPageDebugPanel(value,sourceTabId,summary,mode='debug',editor=null){
  const isHandoff=mode==='handoff';
  let workingValue=value;
  debugPanelDispose?.(true);
  clearPending();
  const host=document.createElement('div');
  if(isHandoff)host.dataset.chatsequelHandoffPanel='';
  else host.dataset.chatsequelDebugPanel='';
  host.style.cssText='position:fixed;inset:0;z-index:2147483647;pointer-events:auto';
  const root=host.attachShadow({mode:'closed'});
  const style=document.createElement('style');
  style.textContent=`
   *{box-sizing:border-box}
   :host{color-scheme:dark}
   .backdrop{position:fixed;inset:0;display:flex;justify-content:center;align-items:center;background:rgba(0,0,0,.67);padding:12px;font:13px/1.45 system-ui,Arial,sans-serif;color:#e5ebf0;direction:ltr;opacity:1;transition:opacity 280ms cubic-bezier(.22,1,.36,1)}
   .backdrop.cs3-entering{opacity:0}
   .backdrop.cs3-entering .panel{opacity:0;transform:translate3d(0,15px,0) scale(.985)}
   .backdrop.cs3-closing{opacity:0;pointer-events:none}
   .panel{width:min(650px,100%);max-height:min(790px,calc(100dvh - 24px));display:flex;flex-direction:column;overflow:hidden;background:#14191f;border:1px solid #4a6069;border-radius:14px;box-shadow:0 24px 80px #000b;opacity:1;transform:none;transition:opacity 300ms cubic-bezier(.22,1,.36,1),transform 330ms cubic-bezier(.22,1,.36,1);backface-visibility:hidden}
   .backdrop.cs3-closing .panel{opacity:0;transform:translate3d(0,10px,0) scale(.99)}
   @media(prefers-reduced-motion:reduce){.backdrop,.panel{transition:none!important;animation:none!important}}
   header{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:14px 16px;border-bottom:1px solid #303942}
   header strong{font-size:16px;color:#fff}header small{display:block;color:#98adbc;font-size:11px}
   .close{border:0;background:transparent;color:#e1eaf0;font-size:25px;cursor:pointer;padding:0 7px}
   .summary{display:flex;justify-content:space-between;flex-wrap:wrap;gap:8px;padding:9px 16px;color:#69d1b5;font-size:12px}
   .handoffSizeNote{margin:-4px 16px 9px;padding:7px 10px;border:1px solid #334854;border-radius:7px;background:#14222a;color:#c2d2d9;font:11px/1.5 system-ui,Arial,sans-serif;overflow-wrap:anywhere}
   pre{margin:0 14px;flex:1 1 auto;min-height:120px;overflow:auto;white-space:pre-wrap;overflow-wrap:anywhere;background:#0a1015;border:1px solid #293640;border-radius:9px;padding:12px;font:11px/1.5 Consolas,monospace;color:#d0dae2;direction:ltr;text-align:left}
   .status{min-height:17px;margin:8px 15px 3px;color:#f4c892;font-size:11px;overflow-wrap:anywhere}
   footer{display:flex;flex-wrap:wrap;justify-content:flex-end;gap:8px;padding:11px 14px 13px;border-top:1px solid #303942}
   footer button{border-radius:7px;border:1px solid #43515e;background:#252e37;color:#e2ebef;min-height:36px;padding:7px 12px;cursor:pointer;font:600 12px system-ui,sans-serif}
   footer .copy{background:#0e826d;border-color:#159b83;color:white}
   footer button:disabled{opacity:.55;cursor:default}
   .panel.handoff{width:min(1100px,100%);height:min(860px,calc(100dvh - 24px));max-height:calc(100dvh - 24px)}
   .panel.handoff pre{font-size:12.5px;line-height:1.6;unicode-bidi:plaintext;margin:0;min-height:180px}
   .editGrid{display:grid;grid-template-columns:minmax(260px,42%) minmax(250px,1fr);min-height:0;flex:1;gap:10px;padding:0 14px}
   .editList{min-height:0;overflow:auto;overflow-anchor:none;border:1px solid #41505d;background:#101923;border-radius:9px;padding:10px}
   .editPreview{display:flex;flex-direction:column;min-height:0;gap:5px}
   .editList h3{font-size:13px;margin:0 0 5px}.editList p{font-size:11px;color:#b8c7d4;line-height:1.5;margin:4px 0 12px}
   .editSection{padding:10px 6px;border-top:1px solid #34434f}.editSection label{display:flex;align-items:flex-start;gap:8px;cursor:pointer;font:600 12px/1.5 system-ui}
   .editSection input{accent-color:#19b093;margin-top:3px;flex:none}.editSection small{font-size:10px;color:#a2b1bf;display:block;margin:5px 0 0 25px}
   .editSection details{margin-left:16px;margin-top:8px;padding:6px;border-left:1px solid #526474}
   .editSection summary{cursor:pointer;color:#86caba;font-size:11px}.editSection .excerpt{padding:6px 0;line-height:1.45;font-weight:400}
   .editHint{font-size:11px;color:#83b8ae;margin:0 0 6px}.keepAll{border:1px solid #446376;border-radius:6px;background:#263643;color:white;padding:6px;cursor:pointer;margin-bottom:5px}
   .editPreview{overflow:hidden}.rawExport{flex:none;border:1px solid #364853;border-radius:7px;background:#0e171f}
   .rawExport summary{padding:7px 10px;cursor:pointer;color:#95cbbe;font-size:11px;font-weight:600}
   .panel.handoff .rawExport pre{max-height:220px;min-height:80px;flex:none;margin:0 7px 7px;border-color:#364853}
   .segmentedPreview{overflow:auto;overflow-anchor:none;flex:1 1 auto;min-height:130px;border:1px solid #3e5360;border-radius:9px;background:#0b131a;padding:9px}
   .previewFixed{padding:8px 9px 12px;margin:0 0 10px;border-bottom:2px solid #4b6c77}
   .previewFixed strong{display:block;color:#a6c2d1;font-size:11px;margin-bottom:4px}
   .panel.handoff .previewFixed pre,.panel.handoff .segmentText{display:block;flex:none;margin:0;padding:0;border:none;border-radius:0;background:transparent;min-height:0;max-height:none;overflow:visible;white-space:pre-wrap;overflow-wrap:anywhere;font:12px/1.55 Consolas,monospace;color:#d5e4e9;unicode-bidi:plaintext;direction:ltr;text-align:left}
   .previewCard{border:1px solid #36505e;border-left:3px solid #1ab093;border-radius:8px;margin-bottom:10px;background:#101d27;overflow:hidden}
   .previewCard.omitted{border-left-color:#82909b;background:#171e25;opacity:.88}
   .previewCardHead{display:flex;gap:9px;align-items:flex-start;padding:10px 11px;border-bottom:2px solid #345162;cursor:pointer;font:600 12px/1.45 system-ui,sans-serif;color:#e3f3f1}
   .previewCardHead input,.previewExcerptHead input{flex:none;accent-color:#14b99c;width:15px;height:15px;margin:1px 0 0}
   .previewCardHead span{min-width:0;overflow-wrap:anywhere;flex:1}
   .previewBadge{font:600 10px system-ui;color:#8de0c6;flex:none}
   .previewCard.omitted .previewBadge{color:#bcc8ce}
   .previewCardBody{padding:11px 12px}.previewOmitted{color:#aabac5;font-size:11px;padding:9px 12px}
   /* The exiting body keeps its pixels for a short fade/slide while the true
      outgoing HANDOFF changes synchronously. Neither shell can accept input. */
   .cs3-body-motion,.cs3-excerpt-motion{display:block;overflow:hidden;min-height:0}
   .cs3-body-motion[aria-hidden="true"],.cs3-excerpt-motion[aria-hidden="true"]{pointer-events:none}

   .previewExcerpt{border-top:1px dashed #4c6776;margin:9px 0;padding:8px 0 0}
   .previewExcerptHead{display:flex;gap:8px;align-items:start;cursor:pointer;font:500 11px/1.4 system-ui;color:#8acdbc;margin-bottom:6px}
   .previewExcerptHead span{overflow-wrap:anywhere}.previewExcerpt.omitted .previewExcerptHead{color:#aabac5}
   .previewExcerpt .segmentText{padding-left:21px}.previewCounts{font-size:11px;color:#88c6b7;margin-bottom:7px}
   footer .saveEdit{background:#126e5b;border-color:#20a88a;color:white}
   /* Motion is visual only: editor data, clipboard, and worker Save stay synchronous. */
   .panel.handoff button,.panel.handoff summary,.panel.handoff .previewCardHead,.panel.handoff .previewExcerptHead,.panel.handoff .editSection label{transition:background-color 190ms ease,border-color 190ms ease,color 190ms ease,box-shadow 190ms ease,transform 190ms cubic-bezier(.2,.7,.2,1)}
   .panel.handoff button:not(:disabled):hover{border-color:#66baa8;transform:translate3d(0,-1px,0)}
   .panel.handoff button:not(:disabled):active{transform:translate3d(0,1px,0) scale(.99)}
   .panel.handoff .previewCardHead:hover,.panel.handoff .editSection>label:hover{background:rgba(35,153,134,.09)}
   .panel.handoff .previewExcerptHead:hover,.panel.handoff summary:hover{color:#b1f4e0}
   .panel.handoff input[type=checkbox]{cursor:pointer;transition:transform 180ms cubic-bezier(.18,.85,.2,1),filter 180ms ease}
   .panel.handoff input[type=checkbox]:checked:not(:disabled){transform:scale(1.035)}
   .panel.handoff input[type=checkbox]:active:not(:disabled){transform:scale(.95)}
   .panel.handoff :is(button,summary,input[type=checkbox]):focus-visible{outline:2px solid #7ae7ca;outline-offset:3px}
   .panel.handoff details{interpolate-size:allow-keywords}
   .panel.handoff details::details-content{block-size:0;opacity:0;overflow:hidden;transition:block-size 320ms cubic-bezier(.22,1,.36,1),opacity 250ms ease}
   .panel.handoff details[open]::details-content{block-size:auto;opacity:1}
   .panel.handoff details.cs3-collapsing[open]::details-content{block-size:0;opacity:0}
   @media(prefers-reduced-motion:reduce){
    .panel.handoff button,.panel.handoff summary,.panel.handoff input[type=checkbox],.panel.handoff .previewCardHead,.panel.handoff .previewExcerptHead,.panel.handoff .editSection label,.panel.handoff details::details-content{transition:none!important;animation:none!important}
    .panel.handoff button:not(:disabled):hover,.panel.handoff button:not(:disabled):active{transform:none}
   }
   @media(max-width:720px){.editGrid{grid-template-columns:1fr;grid-template-rows:minmax(170px,1fr) minmax(150px,1fr)}}
   @media(max-width:400px){footer button{flex:1 1 auto;padding-inline:6px;font-size:11px}}
  `;
  const backdrop=document.createElement('div');backdrop.className='backdrop';backdrop.classList?.add?.('cs3-entering');
  const panel=document.createElement('section');panel.className=isHandoff?'panel handoff':'panel';panel.setAttribute('role','dialog');
  panel.setAttribute('aria-modal','true');panel.setAttribute('aria-label',isHandoff?'Conversation Relay HANDOFF':'Conversation Relay DEBUG');panel.dir=['he','ar','fa'].includes(window.CS3_I18N?.language)?'rtl':'ltr';
  const header=document.createElement('header');
  const heading=document.createElement('div');
  const name=document.createElement('strong');name.textContent=isHandoff?'Conversation Relay · Edit HANDOFF':'Conversation Relay · DEBUG';
  const version=document.createElement('small');version.textContent='v'+chrome.runtime.getManifest().version;
  heading.append(name,version);
  const close=document.createElement('button');close.type='button';close.className='close';
  close.textContent='×';close.setAttribute('aria-label',window.CS3_I18N?.t('Close')||'Close');
  header.append(heading,close);
  const summaryRow=document.createElement('div');summaryRow.className='summary';
  const left=document.createElement('span');left.textContent=summary?.connection||(isHandoff?'Read-only HANDOFF':'DEBUG snapshot');
  const right=document.createElement('span');right.textContent=summary?.messages||'';
  summaryRow.append(left,right);
  const handoffSizeNote=isHandoff?document.createElement('div'):null;
  if(handoffSizeNote){handoffSizeNote.className='handoffSizeNote';handoffSizeNote.setAttribute('role','note');}
  const translate=key=>window.CS3_I18N?.t?.(key)||key;
  const formatText=(key,vars)=>window.CS3_I18N?.format?.(key,vars)||Object.entries(vars||{}).reduce((s,[k,v])=>s.replaceAll('{'+k+'}',String(v)),key);
  const renderHandoffSize=()=>{
   if(!handoffSizeNote)return;
   const used=workingValue.length,limit=18000,remaining=Math.max(0,limit-used);
   right.textContent=formatText('HANDOFF size: {used} / {limit} characters',{used:used.toLocaleString(),limit:limit.toLocaleString()});
   handoffSizeNote.textContent=formatText('{used} characters are included in the current HANDOFF preview. {remaining} characters remain before Conversation Relay’s {limit}-character limit for the SHORT BRIEF (not a ChatGPT limit). The observed-context archive, if available, is attached separately. Neither number proves the full chat history was captured.',{used:used.toLocaleString(),remaining:remaining.toLocaleString(),limit:limit.toLocaleString()});
  };
  renderHandoffSize();
  const report=document.createElement('pre');report.tabIndex=0;report.textContent=workingValue;
  const status=document.createElement('p');status.className='status';status.setAttribute('role','status');status.setAttribute('aria-live','polite');
  // extension-owned DEBUG labels and status in sync with selected language.
  let statusParts=[];
  const drawStatus=()=>{status.textContent=statusParts.map(([part,isKey])=>isKey?translate(part):part).join('');};
  const prefersReducedMotion=()=>window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches===true;
  const nodeMotions=new WeakMap();
  const motion=(node,frames,duration=300)=>{
   if(prefersReducedMotion()||typeof node?.animate!=='function')return;
   try{
    const previous=nodeMotions.get(node);
    if(previous)previous.cancel();
    const animation=node.animate(frames,{duration,easing:'cubic-bezier(.22,1,.36,1)',fill:'none'});
    nodeMotions.set(node,animation);
    animation.addEventListener?.('finish',()=>{if(nodeMotions.get(node)===animation)nodeMotions.delete(node)},{once:true});
   }catch(_e){}
  };
  // Native <details> immediately hides content when closing. Intercept only
  // its summary action, finish CSS height/opacity transition, then close it.
  // Opening is native; reduced-motion and unsupported engines stay native.
  const animateDisclosure=(details,onClose)=>{
   const summary=typeof details.querySelector==='function'?details.querySelector('summary'):
    [...(details.children||[])].find(child=>child.tagName?.toLowerCase()==='summary');
   let pending=null;
   details.addEventListener('click',event=>{
    if(event.target!==summary&&!summary?.contains(event.target))return;
    if(details.classList.contains('cs3-collapsing')){
     event.preventDefault();
     if(pending!==null)clearTimeout(pending);
     pending=null;details.classList.remove('cs3-collapsing');onClose?.(true);return;
    }
    if(!details.open||prefersReducedMotion()||!globalThis.CSS?.supports?.('interpolate-size: allow-keywords'))return;
    event.preventDefault();
    onClose?.();
    details.classList.add('cs3-collapsing');
    pending=setTimeout(()=>{
     pending=null;details.open=false;details.classList.remove('cs3-collapsing');
    },330);
   });
  };
  const setStatus=(parts,color)=>{
   const next=parts.map(([part,isKey])=>isKey?translate(part):part).join('');
   const changed=status.textContent!==next;
   statusParts=parts;drawStatus();status.style.color=color;
   if(changed)motion(status,[{opacity:.55,transform:'translateY(4px)'},{opacity:1,transform:'translateY(0)'}],190);
  };
  const footer=document.createElement('footer');
  const copyButton=document.createElement('button');copyButton.type='button';copyButton.className='copy';copyButton.textContent=isHandoff?'Copy HANDOFF':(window.CS3_I18N?.t('Copy report')||'Copy report');
  const download=document.createElement('button');download.type='button';download.textContent=isHandoff?'Download TXT':(window.CS3_I18N?.t('Download JSON')||'Download JSON');
  footer.append(copyButton,download);
  let editGrid=null,saveEdit=null,editorDirty=false,editorExcluded=new Set();
  let reducedMotionQuery=null,onReduceVisualMotion=null;
  if(isHandoff&&editor&&typeof editor.baseText==='string'&&
     globalThis.__CS3_HANDOFF_EDITOR?.valid(editor.baseText)){
   const model=globalThis.__CS3_HANDOFF_EDITOR;
   const base=editor.baseText;
   const parsed=model.parse(base);
   const allowed=model.keys(base);
   for(const id of Array.isArray(editor.excludedIds)?editor.excludedIds:[])
    if(allowed.has(id))editorExcluded.add(id);
   // Fail closed if the popup mixed two distinct versions of the prompt.
   if(model.apply(base,[...editorExcluded])!==value)throw Error('HANDOFF editor text mismatch');
   editGrid=document.createElement('div');editGrid.className='editGrid';
   const list=document.createElement('div');list.className='editList';
   const head=document.createElement('h3');head.textContent='HANDOFF sections · uncheck to remove';
   const intro=document.createElement('p');
   const history=editor.history||{};
   intro.textContent=formatText('Local excerpts available: {local} · inherited from earlier verified chats: {inherited} · earlier source conversations: {conversations}. Only captured evidence can be included, up to 18,000 characters. Missing older messages cannot be recovered automatically. If HANDOFF was counting down, Edit paused it: use Resume in Conversation Relay after saving.',{local:history.archivedExcerpts||0,inherited:history.inheritedExcerpts||0,conversations:Math.max(0,(history.distinctSourceConversations||[]).filter(x=>x!==editor.conversation).length)});
   let clearedAllPolicies=false;
   const reset=document.createElement('button');reset.type='button';reset.className='keepAll';reset.textContent='Restore all sections (clear saved exclusions)';
   list.append(head,intro);
   if(history.integrity?.counts){
    const c=history.integrity.counts;
    const audit=document.createElement('p');
    audit.textContent=formatText('INTEGRITY · observed user messages: {user} · observed assistant messages: {assistant} · not in brief: {missing} · shortened/uncertain: {uncertain} · cumulative observed entries: {entries} (User {chainuser}, Assistant {chainassistant}) · linked source chats: {chats} · archive parts: {parts} · source archive: {source}. This does NOT verify the full conversation or delivery.',{user:c.observedUserMessages,assistant:c.observedAssistantMessages,missing:c.missingFromBrief,uncertain:c.partialQuotes+c.sourceMayBeTruncated,entries:history.integrity.chainArchive?.observedRecords??translate('not available'),chainuser:history.integrity.chainArchive?.observedUserMessages??'?',chainassistant:history.integrity.chainArchive?.observedAssistantMessages??'?',chats:history.integrity.chainArchive?.sourceConversations??translate('unknown'),parts:history.integrity.chainArchive?.parts??translate('unknown'),source:history.archiveName?formatText('prepared locally ({bytes} bytes)',{bytes:history.archiveBytes}):translate('unavailable')});
    const dl=document.createElement('button');dl.type='button';dl.className='keepAll';dl.textContent='Download integrity report (JSON)';
    dl.onclick=()=>{const url=URL.createObjectURL(new Blob([JSON.stringify(history.integrity,null,2)],{type:'application/json'}));
     const a=document.createElement('a');a.href=url;a.download='Conversation-Relay-integrity.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),5000)};
    list.append(audit,dl);
   }
   if(typeof globalThis.__CS3_RENDER_ARCHIVE_VIEW==='function')
    globalThis.__CS3_RENDER_ARCHIVE_VIEW(list,history,editor,setStatus);
   list.append(reset);
   const detail=document.createElement('div');list.append(detail);
   const preview=document.createElement('div');preview.className='editPreview';
   const hint=document.createElement('div');hint.className='editHint';
   hint.textContent='Live selection preview · only checked text is included · no Send';
   const rawDetails=document.createElement('details');rawDetails.className='rawExport';
   const rawSummary=document.createElement('summary');rawSummary.textContent='View exact outgoing TXT (raw text)';
   rawDetails.append(rawSummary,report);animateDisclosure(rawDetails);
   const previewSegments=document.createElement('div');previewSegments.className='segmentedPreview';
   previewSegments.setAttribute('aria-label','Live HANDOFF sections with individual inclusion controls');
   preview.append(hint,rawDetails,previewSegments);editGrid.append(list,preview);
   const expandedLeft=new Set();
   // Keep the original DOM nodes/checkboxes: a full redraw destroyed focus,
   // reset animations and forced unnecessary text layout on every single click.
   const leftRows=new Map();
   const rightCards=new Map();
   let rightCounts=null;
   const capturePositions=()=>{
    const before=new Map();
    if(prefersReducedMotion()){
     for(const nodes of [leftRows,rightCards])for(const node of nodes.values()){
      const element=node.node||node;
      nodeMotions.get(element)?.cancel();nodeMotions.delete(element);
     }
     return before;
    }
    for(const [area,nodes] of [['left',leftRows],['right',rightCards]]){
     for(const [id,node] of nodes){
      const element=node.node||node;
      if(typeof element.getBoundingClientRect!=='function')continue;
      const rect=element.getBoundingClientRect();
      before.set(area+':'+id,{x:rect.x,y:rect.y});
      nodeMotions.get(element)?.cancel();
     }
    }
    return before;
   };
   const animateSelection=(before,touched)=>{
    if(prefersReducedMotion()||!before.size)return;
    for(const [area,nodes] of [['left',leftRows],['right',rightCards]]){
     for(const [id,node] of nodes){
      const old=before.get(area+':'+id);
      const element=node.node||node;
      if(!old||typeof element.getBoundingClientRect!=='function')continue;
      if(area==='right'&&rightCards.get(touched)?.__csqActiveBody)continue;
      const next=element.getBoundingClientRect();
      const dx=old.x-next.x,dy=old.y-next.y;
      if(touched==='*'||id===touched){
       motion(element,[{opacity:.88,transform:'translate3d(0,3px,0)'},{opacity:1,transform:'translate3d(0,0,0)'}],300);
      }else if(Math.abs(dy)>0.7||Math.abs(dx)>0.7){
       motion(element,[{transform:`translate3d(${dx}px,${dy}px,0)`},{transform:'translate3d(0,0,0)'}],340);
      }
     }
    }
   };
   const contentSwaps=new WeakMap();
   const activeSwapHolders=new Set();
   reducedMotionQuery=window.matchMedia?.('(prefers-reduced-motion: reduce)')||null;
   const settleContent=(holder)=>{
    const current=contentSwaps.get(holder);
    if(!current)return;
    contentSwaps.delete(holder);activeSwapHolders.delete(holder);
    for(const animation of current.animations){try{animation.cancel();}catch(_e){}}
    for(const leaving of current.leaving)leaving.remove();
    if(current.entering){
     for(const property of ['height','opacity','transform','overflow'])
      current.entering.style.removeProperty(property);
    }
   };
   onReduceVisualMotion=()=>{
    if(reducedMotionQuery?.matches)for(const holder of [...activeSwapHolders])settleContent(holder);
   };
   reducedMotionQuery?.addEventListener?.('change',onReduceVisualMotion);
   const swapContent=(holder,leaving,entering,duration=360)=>{
    const running=contentSwaps.get(holder);
    if(!leaving&&!entering&&!running)return;
    if(prefersReducedMotion()||typeof holder.animate!=='function'){
     settleContent(holder);leaving?.remove();return;
    }
    const shells=[...new Set([
     ...(running?.leaving||[]),...(running?.entering?[running.entering]:[]),
     ...(leaving?[leaving]:[])
    ])].filter(node=>node!==entering&&node?.isConnected);
    const frozen=shells.map(node=>{
     const rect=node.getBoundingClientRect();
     const css=window.getComputedStyle(node);
     return {node,height:Math.max(0,rect.height),opacity:Math.max(0,Math.min(1,Number(css.opacity)||0)),
      transform:css.transform==='none'?'translate3d(0,0,0)':css.transform};
    });
    if(running){
     contentSwaps.delete(holder);activeSwapHolders.delete(holder);
     for(const animation of running.animations){try{animation.cancel();}catch(_e){}}
    }
    const outgoing=[];
    for(const state of frozen){
     const {node,height,opacity,transform}=state;
     if(height<.75||opacity<.015){node.remove();continue;}
     node.style.height=height+'px';node.style.opacity=String(opacity);
     node.style.transform=transform;node.style.overflow='hidden';
     node.inert=true;node.setAttribute('aria-hidden','true');
     node.style.pointerEvents='none';
     outgoing.push(state);
    }
    const nextHeight=entering?Math.max(0,entering.getBoundingClientRect().height):0;
    if(entering)entering.style.overflow='hidden';
    try{
     const opts={duration,easing:'cubic-bezier(.22,1,.36,1)',fill:'forwards'};
     const animations=[];
     for(const {node,height,opacity,transform} of outgoing)
      animations.push(node.animate([
       {height:height+'px',opacity,transform},
       {height:'0px',opacity:0,transform:'translate3d(0,-10px,0)'}
      ],opts));
     if(entering)animations.push(entering.animate([
      {height:'0px',opacity:0,transform:'translate3d(0,8px,0)'},
      {height:nextHeight+'px',opacity:1,transform:'translate3d(0,0,0)'}
     ],opts));
     if(!animations.length)return;
     const state={animations,leaving:outgoing.map(item=>item.node),entering};
     contentSwaps.set(holder,state);activeSwapHolders.add(holder);
     const done=()=>{if(contentSwaps.get(holder)===state)settleContent(holder);};
     animations[animations.length-1].addEventListener('finish',done,{once:true});
    }catch(_e){
     for(const state of outgoing)state.node.remove();
     if(entering)for(const property of ['height','opacity','transform','overflow'])
      entering.style.removeProperty(property);
    }
   };
   const setChoice=(id,included)=>{
    const before=capturePositions();
    if(included)editorExcluded.delete(id);else editorExcluded.add(id);
    syncLeft();
    recalc(id);
    const touched=id.startsWith('section:')?id:
     parsed.blocks.find(block=>block.items.some(item=>item.id===id))?.id;
    animateSelection(before,touched);
   };
   const rawPiece=(text,className='segmentText')=>{
    const el=document.createElement('pre');el.className=className;el.textContent=text;return el;
   };
   const fixedPiece=(name,text)=>{
    if(!text)return;
    const el=document.createElement('div');el.className='previewFixed';
    const title=document.createElement('strong');title.textContent=name;
    el.append(title,rawPiece(text));previewSegments.append(el);
   };
   const appendBody=(card,block,kept)=>{
    const previous=card.__csqActiveBody||null;
    card.__csqExcerpts=new Map();
    const shell=document.createElement('div');shell.className='cs3-body-motion';
    if(!kept){
     const omitted=document.createElement('div');omitted.className='previewOmitted';
     omitted.textContent='Excluded from outgoing HANDOFF · check here or on the left to restore';
     shell.append(omitted);
    }else{
     const body=document.createElement('div');body.className='previewCardBody';
     if(!block.items.length){body.append(rawPiece(block.text));}
     else{
      let previousOffset=0;
      for(const item of block.items){
       const between=block.text.slice(previousOffset,item.start);
       if(between)body.append(rawPiece(between));
       const itemKept=!editorExcluded.has(item.id);
       const excerpt=document.createElement('div');excerpt.className='previewExcerpt'+(itemKept?'':' omitted');
       excerpt.dataset.excerptId=item.id;
       const itemLabel=document.createElement('label');itemLabel.className='previewExcerptHead';
       const tick=document.createElement('input');tick.type='checkbox';tick.checked=itemKept;
       tick.disabled=!editor.canSave;
       tick.setAttribute('aria-label',formatText('Include excerpt {title}',{title:item.title}));
       const desc=document.createElement('span');
       desc.textContent=itemKept?formatText('Included excerpt · {count} characters',{count:item.length.toLocaleString()}):translate('Excluded excerpt · check to restore');
       itemLabel.append(tick,desc);excerpt.append(itemLabel);
       tick.addEventListener('change',()=>setChoice(item.id,tick.checked));
       let piece=null,pieceShell=null;
       if(itemKept){
        piece=rawPiece(block.text.slice(item.start,item.end));
        pieceShell=document.createElement('div');pieceShell.className='cs3-excerpt-motion';
        pieceShell.append(piece);excerpt.append(pieceShell);
       }
       card.__csqExcerpts.set(item.id,{excerpt,tick,desc,piece,pieceShell,item});
       body.append(excerpt);previousOffset=item.end;
      }
      if(previousOffset<block.text.length)body.append(rawPiece(block.text.slice(previousOffset)));
     }
     shell.append(body);
    }
    card.append(shell);
    card.__csqActiveBody=shell;
    card.__csqBodyNodes=[shell];
    if(previous)swapContent(card,previous,shell,360);
   };
   const drawPreview=(changed='*')=>{
    if(!rightCounts){
     rightCounts=document.createElement('div');rightCounts.className='previewCounts';
     previewSegments.append(rightCounts);
     fixedPiece('HANDOFF HEADER / PROVENANCE · required',parsed.preamble);
     for(const block of parsed.blocks){
      const kept=block.required||!editorExcluded.has(block.id);
      const card=document.createElement('section');card.className='previewCard'+(kept?'':' omitted');
      card.dataset.sectionId=block.id;
      const label=document.createElement('label');label.className='previewCardHead';
      const check=document.createElement('input');check.type='checkbox';
      check.checked=kept;check.disabled=block.required||!editor.canSave;
      check.setAttribute('aria-label',formatText('Include {title}',{title:block.title}));
      const title=document.createElement('span');title.textContent=block.title.replace(/:$/,'');
      const badge=document.createElement('span');badge.className='previewBadge';
      label.append(check,title,badge);card.append(label);
      card.__csqHeaderCheck=check;card.__csqBadge=badge;
      card.__csqBodyNodes=[];card.__csqExcerpts=new Map();
      check.addEventListener('change',()=>setChoice(block.id,check.checked));
      previewSegments.append(card);rightCards.set(block.id,card);
     }
     fixedPiece('NEXT ACTION / FOOTER · required',parsed.footer);
    }
    const included=parsed.blocks.filter(b=>b.required||!editorExcluded.has(b.id)).length;
    rightCounts.textContent=formatText('{included} / {total} sections included · live, not sent',{included,total:parsed.blocks.length});
    for(const block of parsed.blocks){
     const card=rightCards.get(block.id),kept=block.required||!editorExcluded.has(block.id);
     const prevKept=card.__csqKept;
     card.className='previewCard'+(kept?'':' omitted');
     card.__csqHeaderCheck.checked=kept;
     card.__csqBadge.textContent=block.required?'REQUIRED':kept?'INCLUDED':'EXCLUDED';
     if(prevKept===undefined||changed==='*'||changed===block.id||prevKept!==kept){
      appendBody(card,block,kept);
     }else if(kept&&card.__csqExcerpts.has(changed)){
      const row=card.__csqExcerpts.get(changed),itemKept=!editorExcluded.has(changed);
      row.tick.checked=itemKept;
      row.excerpt.className='previewExcerpt'+(itemKept?'':' omitted');
      row.desc.textContent=itemKept?formatText('Included excerpt · {count} characters',{count:row.item.length.toLocaleString()}):translate('Excluded excerpt · check to restore');
      const previous=row.pieceShell;
      row.piece=null;row.pieceShell=null;
      if(itemKept){
       row.piece=rawPiece(block.text.slice(row.item.start,row.item.end));
       row.pieceShell=document.createElement('div');row.pieceShell.className='cs3-excerpt-motion';
       row.pieceShell.append(row.piece);row.excerpt.append(row.pieceShell);
      }
      swapContent(row.excerpt,previous,row.pieceShell,320);
     }
     card.__csqKept=kept;
    }
   };
   const recalc=(changed='*')=>{
    try{
     workingValue=model.apply(base,[...editorExcluded]);report.textContent=workingValue;
     renderHandoffSize();
     editorDirty=workingValue!==value;
     if(saveEdit)saveEdit.disabled=!editor.canSave||(!editorDirty&&!clearedAllPolicies);
     drawPreview(changed);
     if(editorDirty||clearedAllPolicies)
      setStatus([['Unsaved edits · live preview updated. Click Save changes to apply to HANDOFF.',false]],'#f4c892');
     else if(!editor.canSave)setStatus([['Read-only: this HANDOFF can no longer be edited safely.',false]],'#bccbd3');
     else setStatus([['Saved outgoing HANDOFF matches the current selection.',false]],'#a2eac3');
    }catch(e){setStatus([['Invalid section selection: '+String(e?.message||e),false]],'#ffaaaa');if(saveEdit)saveEdit.disabled=true;}
   };
   const draw=()=>{
    const scroll=detail.scrollTop;
    detail.textContent='';
    for(const block of parsed.blocks){
     const row=document.createElement('div');row.className='editSection';row.dataset.sectionId=block.id;
     row.__csqExcerptChecks=new Map();
     const label=document.createElement('label'),check=document.createElement('input');check.type='checkbox';
     check.checked=block.required||!editorExcluded.has(block.id);check.disabled=block.required||!editor.canSave;
     const title=document.createElement('span');title.textContent=block.title.replace(/:$/,'');
     label.append(check,title);row.append(label);
     const note=document.createElement('small');note.textContent=block.required?translate('Required for correct HANDOFF routing'):formatText('{count} excerpts · {chars} characters',{count:block.items.length,chars:block.length.toLocaleString()});
     row.append(note);
     check.addEventListener('change',()=>setChoice(block.id,check.checked));
     if(block.items.length&&!block.required){
      const open=document.createElement('details'),summ=document.createElement('summary');
      if(expandedLeft.has(block.id))open.open=true;
      open.addEventListener('toggle',()=>{if(open.open)expandedLeft.add(block.id);else expandedLeft.delete(block.id)});
      summ.textContent=formatText('Select individual excerpts ({count})',{count:block.items.length});open.append(summ);
      animateDisclosure(open,reopened=>reopened?expandedLeft.add(block.id):expandedLeft.delete(block.id));
      for(const item of block.items){
       const rowItem=document.createElement('label');rowItem.className='excerpt';
       const tick=document.createElement('input');tick.type='checkbox';
       tick.checked=!editorExcluded.has(item.id);tick.disabled=!editor.canSave||!check.checked;
       tick.addEventListener('change',()=>setChoice(item.id,tick.checked));
       row.__csqExcerptChecks.set(item.id,tick);
       const desc=document.createElement('span');desc.textContent=item.title;
       rowItem.append(tick,desc);open.append(rowItem);
      }
      row.append(open);
     }
     detail.append(row);
     leftRows.set(block.id,{node:row,check,excerpts:row.__csqExcerptChecks||new Map()});
    }
    detail.scrollTop=scroll;
   };
   const syncLeft=()=>{
    for(const block of parsed.blocks){
     const row=leftRows.get(block.id);if(!row)continue;
     const kept=block.required||!editorExcluded.has(block.id);
     row.check.checked=kept;
     for(const [id,tick] of row.excerpts){tick.checked=!editorExcluded.has(id);tick.disabled=!editor.canSave||!kept;}
    }
   };
   reset.addEventListener('click',()=>{
    if(!editor.canSave)return;
    const before=capturePositions();
    editorExcluded.clear();clearedAllPolicies=true;syncLeft();recalc('*');animateSelection(before,'*');
    if(saveEdit)saveEdit.disabled=false;editorDirty=true;
   });
   draw();recalc();
   saveEdit=document.createElement('button');saveEdit.type='button';saveEdit.className='saveEdit';
   saveEdit.textContent='Save changes';saveEdit.disabled=!editor.canSave||!editorDirty;
   saveEdit.addEventListener('click',async event=>{
    if(!event.isTrusted||saveEdit.disabled||!editor.canSave)return;
    if(location.pathname!==openedPath){setStatus([['Source conversation changed; edits discarded.',false]],'#ffaaaa');dismiss(true);return}
    saveEdit.disabled=true;
    setStatus([['Saving to verified source HANDOFF…',false]],'#f4c892');
    try{
     const response=await chrome.runtime.sendMessage({type:'CS3_HANDOFF_EDITOR_SAVE',
      pageConversation:editor.conversation,conversation:editor.conversation,
      transferId:editor.transferId,expectedBaseText:base,
      excludedIds:[...editorExcluded],resetAll:clearedAllPolicies,userApproved:true});
     if(!response?.ok||response.editedText!==workingValue)throw Error(response?.error||'Worker rejected editor update');
     editorDirty=false;clearedAllPolicies=false;value=workingValue;saveEdit.disabled=true;
     recalc('none');
     setStatus([[response.info||'Saved. This does not send a message.',false]],'#a2eac3');
    }catch(e){saveEdit.disabled=false;setStatus([['Save rejected: '+String(e?.message||e)+'. Refresh HANDOFF before trying again.',false]],'#ffaaaa')}
   });
   footer.prepend(saveEdit);
  }
  panel.append(header,summaryRow);
  if(handoffSizeNote)panel.append(handoffSizeNote);
  if(editGrid)panel.append(editGrid);else panel.append(report);
  panel.append(status,footer);backdrop.append(panel);root.append(style,backdrop);
  // Translate extension-owned UI inside the CLOSED shadow root.
  const ownedLocale=globalThis.__CS3_LOCALIZE_HANDOFF_SHADOW?.(backdrop);
  const translatePanel=()=>ownedLocale?.sync();
  const refreshLocale=()=>{
   panel.dir=['he','ar','fa'].includes(window.CS3_I18N?.language)?'rtl':'ltr';
   close.setAttribute('aria-label',translate('Close'));
   copyButton.textContent=isHandoff?'Copy HANDOFF':translate('Copy report');
   download.textContent=isHandoff?'Download TXT':translate('Download JSON');
   drawStatus();
  };
  const onLanguageChange=(changes,area)=>{
   if(area!=='local'||!changes['cs3:uiLanguage'])return;
   void window.CS3_I18N?.setLanguage(changes['cs3:uiLanguage'].newValue||'en')?.then(translatePanel);
   refreshLocale();
   translatePanel();
  };
  chrome.storage.onChanged?.addListener(onLanguageChange);
  // this document. Never continue offering a stale HANDOFF after that change.
  const openedPath=location.pathname;
  // sensitive content immediately. No invisible overlay may intercept clicks.
  let closing=false,closed=false,fadeTimer=null;
  const routeWatch=isHandoff?setInterval(()=>{if(location.pathname!==openedPath)dismiss(true)},650):null;
  const finishClose=()=>{
   if(closed)return;
   closed=true;
   if(fadeTimer!==null){clearTimeout(fadeTimer);fadeTimer=null;}
   host.remove();
   if(debugPanelHost===host){debugPanelHost=null;debugPanelDispose=null;}
  };
  const dismiss=(immediate=false)=>{
   if(closed)return;
   if(closing){if(immediate===true)finishClose();return;}
   closing=true;
   if(routeWatch!==null)clearInterval(routeWatch);
   chrome.storage.onChanged?.removeListener(onLanguageChange);
   ownedLocale?.dispose();
   reducedMotionQuery?.removeEventListener?.('change',onReduceVisualMotion);
   document.removeEventListener('keydown',onKey,true);
   if(immediate===true || window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches){finishClose();return;}
   host.style.pointerEvents='none';
   backdrop.classList.add('cs3-closing');
   fadeTimer=setTimeout(finishClose,355);
  };
  const onKey=e=>{if(e.key==='Escape'){e.stopPropagation();dismiss();}};
  document.addEventListener('keydown',onKey,true);
  close.addEventListener('click',()=>dismiss());
  backdrop.addEventListener('click',e=>{if(e.target===backdrop)dismiss();});
  debugPanelDispose=dismiss;
  copyButton.addEventListener('click',async event=>{
   if(!event.isTrusted||copyButton.disabled)return;
   const localText=workingValue;
   const copyPromise=copy(localText);
   copyButton.disabled=true;
   setStatus([['Copying…',true]],'#f4c892');
   try{
    const result=await copyPromise;
    if(!result?.ok)throw Error(result?.error||'Clipboard rejected the copy');
    setStatus([['Copied to clipboard. Verify with Win+V (Windows history cannot be read by extensions).',true]],'#a2eac3');
    // HANDOFF Copy must never replace a pinned DEBUG report.
    if(isHandoff){setStatus([['HANDOFF copied. This does not send a message.',false]],'#a2eac3');}
    else try{
     await chrome.storage.local.set({[DEBUG_PIN_KEY]:{
      text:localText,savedAt:new Date().toISOString(),tabId:sourceTabId,kind:'user-pinned'
     }});
    }catch(e){setStatus([['Copied to clipboard. Verify with Win+V (Windows history cannot be read by extensions).',true],[' ',false],['Local backup failed: ',true],[String(e),false]],'#ffd0ae');}
   }catch(e){setStatus([['Copy failed: ',true],[String(e?.message||e),false]],'#ffaaaa');}
   finally{copyButton.disabled=false;}
  });
  download.addEventListener('click',()=>{
   const suffix=new Date().toISOString().replace(/[:.]/g,'-');
   const file=isHandoff?'Conversation-Relay-HANDOFF-'+suffix+'.txt':'Conversation-Relay-DEBUG-'+suffix+'.json';
   const url=URL.createObjectURL(new Blob([workingValue],{type:isHandoff?'text/plain;charset=utf-8':'application/json;charset=utf-8'}));
   const a=document.createElement('a');a.href=url;a.download=file;root.append(a);a.click();a.remove();
   setTimeout(()=>URL.revokeObjectURL(url),8000);
  });
  (document.body||document.documentElement).append(host);
  // Two animation frames guarantee the entering style was painted before
  // transitioning to full opacity. Closing/navigation cancel this visually.
  if(typeof window.requestAnimationFrame==='function')
   window.requestAnimationFrame(()=>window.requestAnimationFrame(()=>{
    if(!closed&&!closing)backdrop.classList?.remove?.('cs3-entering');
   }));
  else backdrop.classList?.remove?.('cs3-entering');
  refreshLocale();
  debugPanelHost=host;
  close.focus({preventScroll:true});
  return {ok:true,panelShown:true};
 }
 const onDebugMessage=(message,sender,sendResponse)=>{
  if(![TYPE,READY,MANUAL,CLEAR,SHOW_DEBUG_PANEL,SHOW_HANDOFF_PANEL].includes(message?.type))return false;
  if(Object.hasOwn(message,'pageConversation')){
   const active=(/^\/c\/([0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})(?:\/|$)/i.exec(location.pathname)||[])[1]?.toLowerCase()||null;
   if(message.pageConversation!==active){sendResponse({ok:false,error:'stale-popup-conversation'});return false;}
  }
  if(message?.type===CLEAR){
   if(sender?.id!==chrome.runtime.id){sendResponse({ok:false});return false;}
   clearPending();sendResponse({ok:true});return false;
  }
  if(message?.type===READY){
   sendResponse({ok:sender?.id===chrome.runtime.id,handler:'chatsequel-page-copy',version:handlerVersion,capabilities:'handoff-sections-editor-v1'});
   return false;
  }
  if(message?.type!==TYPE && message?.type!==MANUAL && message?.type!==SHOW_DEBUG_PANEL && message?.type!==SHOW_HANDOFF_PANEL)return false;
  if(sender?.id!==chrome.runtime.id || !eligible() || active ||
     typeof message.text !== 'string' || !message.text || message.text.length>MAX){
   sendResponse({ok:false,error:'Copy request rejected or page not visible'});return false;
  }
  if(message.type===SHOW_DEBUG_PANEL){
   sendResponse(showPageDebugPanel(message.text,message.tabId??null,message.summary));return false;
  }
  if(message.type===SHOW_HANDOFF_PANEL){
   // Never display arbitrary text as an official HANDOFF or a send-authorized
   // payload. Accept current output and legacy v2 drafts only for safe recovery.
   if(!message.text.startsWith('AUTOMATIC CHATSEQUEL HANDOFF — CONTEXT ENGINE\n')&&
      !message.text.startsWith('AUTOMATIC CHATSEQUEL HANDOFF — CONTEXT ENGINE v2\n')&&
      !message.text.startsWith('AUTOMATIC CHATSEQUEL HANDOFF — CONTEXT ENGINE v2 (BETA)\n')){
    sendResponse({ok:false,error:'invalid-v2-handoff-body'});return false;
   }
   sendResponse(showPageDebugPanel(message.text,message.tabId??null,message.summary,'handoff',
    {...message.editor,conversation:message.pageConversation}));return false;
  }
  if(message.type===MANUAL){
   sendResponse(offerManualButton(message.text,message.tabId??null));return false;
  }
  active=true;
  copy(message.text).then(sendResponse,e=>sendResponse({ok:false,error:String(e)})).finally(()=>{active=false});
  return true;
 };
 chrome.runtime.onMessage.addListener(onDebugMessage);
 globalThis.__csqDebugClipboardDispose=()=>{
  clearPending();debugPanelDispose?.(true);
  window.removeEventListener('pagehide',onPageHide);
  try{chrome.runtime.onMessage.removeListener(onDebugMessage)}catch(_e){}
  globalThis.__csqDebugClipboardHandlerInstalled=false;
  globalThis.__csqDebugClipboardHandlerInstalledVersion=null;
 };
})();
