(()=>{
 'use strict';
 // Attachment settings are applied when a new HANDOFF is prepared.
 const KEY='cs3:handoff-global-prompt-file-v1';
 const HISTORY_KEY='cs3:handoff-include-history';
 const FILE_ENABLED_KEY='cs3:handoff-include-prompt-file';
 const DEFAULTS_KEY='cs3:handoff-attachment-defaults-v1';
 // Store binary bytes, never append the contents to the next message.
 // A small local cap protects Chrome's storage quota and duplicate transfer snapshots.
 const CS3_ATTACHMENT_MAX_BYTES=1024*1024;
 const CS3_ATTACHMENT_TYPES={txt:'text/plain',prompt:'text/plain',text:'text/plain',md:'text/markdown',markdown:'text/markdown',docx:'application/vnd.openxmlformats-officedocument.wordprocessingml.document',pdf:'application/pdf'};
 function cs3AttachmentAllowed(name){const ext=String(name||'').split('.').pop().toLowerCase();return CS3_ATTACHMENT_TYPES[ext]||null;}
 function cs3AttachmentEncode(bytes){let binary='';for(let i=0;i<bytes.length;i+=8192)binary+=String.fromCharCode(...bytes.subarray(i,i+8192));return btoa(binary);}
 async function cs3AttachmentPack(file){
  const name=String(file?.name||'');const mime=cs3AttachmentAllowed(name);
  if(!mime||name.length>100||/[\x00-\x1f]/.test(name)||file.size<1||file.size>CS3_ATTACHMENT_MAX_BYTES)throw Error('invalid-file');
  const bytes=new Uint8Array(await file.arrayBuffer());if(bytes.byteLength!==file.size)throw Error('invalid-file');
  const hash=new Uint8Array(await crypto.subtle.digest('SHA-256',bytes));
  return {version:2,name,mime,size:bytes.length,base64:cs3AttachmentEncode(bytes),sha256:[...hash].map(n=>n.toString(16).padStart(2,'0')).join(''),savedAt:Date.now()};
 }
 function cs3AttachmentRowValid(v){return !!v&&v.version===2&&typeof v.name==='string'&&
  v.name.length>=1&&v.name.length<=100&&!/[\x00-\x1f]/.test(v.name)&&
  v.mime===cs3AttachmentAllowed(v.name)&&Number.isInteger(v.size)&&v.size>0&&v.size<=CS3_ATTACHMENT_MAX_BYTES&&
  typeof v.base64==='string'&&v.base64.length===4*Math.ceil(v.size/3)&&/^[A-Za-z0-9+/]+={0,2}$/.test(v.base64)&&
  typeof v.sha256==='string'&&/^[a-f0-9]{64}$/.test(v.sha256);}
 function cs3AttachmentLegacyValid(v){return !!v&&v.version===1&&typeof v.name==='string'&&
  v.name.length>=1&&v.name.length<=100&&/^[^\r\n\x00-\x1f]+$/.test(v.name)&&
  typeof v.text==='string'&&v.text.trim().length>=1&&v.text.length<=4000&&!v.text.includes('\x00');}

 const byId=id=>document.getElementById(id);
 const toggle=byId('handoffPromptFileToggle'),panel=byId('handoffPromptFilePanel');
 const status=byId('handoffPromptFileStatus'),error=byId('handoffPromptFileError');
 const choose=byId('handoffPromptFileChoose'),remove=byId('handoffPromptFileRemove');
 const picker=byId('handoffPromptFileInput');
 const historyOption=byId('handoffIncludeHistory'),fileOption=byId('handoffIncludePromptFile');
 const optionsToggle=byId('handoffAttachmentOptionsToggle'),optionsPanel=byId('handoffAttachmentOptionsPanel');
 const optionsError=byId('handoffAttachmentOptionsError');
 if(!toggle||!panel||!status||!error||!choose||!remove||!picker||!historyOption||!fileOption||!optionsToggle||!optionsPanel||!optionsError)return;
 let current=null,ready=false,busy=false,includeHistory=true,includeFile=true;
 const tr=en=>window.CS3_I18N?.t?.(en)||en;
 function paint(){
  toggle.dataset.hasFile=String(!!current&&includeFile);
  historyOption.checked=includeHistory;
  fileOption.checked=includeFile;
  historyOption.disabled=!ready||busy;
  fileOption.disabled=!ready||busy||!current;
  const name=current?.name||'';
  toggle.title=name?(window.CS3_I18N?.format?.('HANDOFF attachment — {name}',{name})||'HANDOFF attachment — '+name):tr('HANDOFF attachment');
  toggle.setAttribute('aria-label',toggle.title);
  status.textContent=name?(window.CS3_I18N?.format?.('Selected: {name}',{name})||'Selected: '+name):tr('No prompt file selected');
  choose.textContent=name?tr('Replace file','החלף קובץ'):tr('Choose file','בחר קובץ');
  remove.textContent=tr('Remove','הסר');
  choose.disabled=!ready||busy;remove.disabled=!ready||busy||!current;
  toggle.disabled=optionsToggle.disabled=!ready||busy;
 }
 function fail(message){error.hidden=!message;error.textContent=message||'';}
 function valid(data){return cs3AttachmentRowValid(data)||cs3AttachmentLegacyValid(data);}
 async function sync(){
  try{const settings=await chrome.storage.local.get([KEY,HISTORY_KEY,FILE_ENABLED_KEY,DEFAULTS_KEY]);
   const value=settings[KEY];
   includeHistory=(settings[HISTORY_KEY]??settings[DEFAULTS_KEY]?.includeHistory)!==false;
   includeFile=(settings[FILE_ENABLED_KEY]??settings[DEFAULTS_KEY]?.includeFile)!==false;
   current=valid(value)?value:null;ready=true;fail(value&&!valid(value)?tr('Stored prompt is invalid. Remove or replace it.','הפרומפט השמור פגום. יש להסיר או להחליף אותו.'):'');
  }catch(_e){ready=false;fail(tr('Unable to read prompt settings','לא ניתן לקרוא את הגדרת הפרומפט'))}
  paint();
 }
 // Animate the actual content height instead of max-height:270px. With
 // max-height the short panel reaches its full size in the first fraction
 // of the animation; when Chrome paints the popup this looks like a jump.
 // An initial paint at height 0 and explicit pixel end height fix first-open.
 let panelOpen=false,closeTimer=null,openFrame=null,settleTimer=null;
 let optionsOpen=false,optionsCloseTimer=null,optionsFrame=null,optionsSettleTimer=null;
 const MOTION_MS=360;
 const motionReduced=()=>!!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
 function cancelMotion(){
  clearTimeout(closeTimer);closeTimer=null;
  clearTimeout(settleTimer);settleTimer=null;
  if(openFrame!==null){cancelAnimationFrame(openFrame);openFrame=null;}
 }
 function cancelOptionsMotion(){
  clearTimeout(optionsCloseTimer);optionsCloseTimer=null;
  clearTimeout(optionsSettleTimer);optionsSettleTimer=null;
  if(optionsFrame!==null){cancelAnimationFrame(optionsFrame);optionsFrame=null;}
 }
 function setPanelOpen(open){
  panelOpen=!!open;
  cancelMotion();
  toggle.setAttribute('aria-expanded',String(panelOpen));
  panel.inert=!panelOpen;
  panel.setAttribute('aria-hidden',String(!panelOpen));
  if(motionReduced()){
   panel.hidden=!panelOpen;
   panel.classList.toggle('cs3-attachment-open',panelOpen);
   panel.style.height=panelOpen?'auto':'0px';
   return;
  }
  if(panelOpen){
   // When reopening during close, start from the partially closed height.
   // For the first open, mount at 0 and let Chrome paint that state.
   const continuing=!panel.hidden;
   const startHeight=continuing?panel.getBoundingClientRect().height:0;
   panel.hidden=false;
   panel.style.height=startHeight+'px';
   // Flush the closed/start state to stop same-frame style coalescing.
   void panel.offsetHeight;
   openFrame=requestAnimationFrame(()=>{
    openFrame=requestAnimationFrame(()=>{
     openFrame=null;
     if(!panelOpen)return;
     panel.classList.add('cs3-attachment-open');
     const fullHeight=panel.scrollHeight;
     panel.style.height=fullHeight+'px';
     // Release the fixed height after the animation so status/error
     // text can grow without clipping or shifting suddenly.
     settleTimer=setTimeout(()=>{
      settleTimer=null;
      if(panelOpen)panel.style.height='auto';
     },MOTION_MS);
    });
   });
  }else{
   // Freeze the actual current height before animating down to zero;
   // do not hide the element until the transition has finished.
   const startHeight=panel.getBoundingClientRect().height;
   panel.style.height=startHeight+'px';
   void panel.offsetHeight;
   panel.classList.remove('cs3-attachment-open');
   panel.style.height='0px';
   closeTimer=setTimeout(()=>{
    closeTimer=null;
    if(!panelOpen)panel.hidden=true;
   },MOTION_MS);
  }
 }
 panel.inert=true;
 panel.setAttribute('aria-hidden','true');
 function setOptionsOpen(open){
  optionsOpen=!!open;
  cancelOptionsMotion();
  optionsToggle.setAttribute('aria-expanded',String(optionsOpen));
  optionsPanel.inert=!optionsOpen;
  optionsPanel.setAttribute('aria-hidden',String(!optionsOpen));
  if(motionReduced()){
   optionsPanel.hidden=!optionsOpen;
   optionsPanel.classList.toggle('cs3-options-open',optionsOpen);
   optionsPanel.style.height=optionsOpen?'auto':'0px';
   return;
  }
  if(optionsOpen){
   const startHeight=optionsPanel.hidden?0:optionsPanel.getBoundingClientRect().height;
   optionsPanel.hidden=false;
   optionsPanel.style.height=startHeight+'px';
   void optionsPanel.offsetHeight;
   optionsFrame=requestAnimationFrame(()=>{
    optionsFrame=requestAnimationFrame(()=>{
     optionsFrame=null;
     if(!optionsOpen)return;
     optionsPanel.classList.add('cs3-options-open');
     optionsPanel.style.height=optionsPanel.scrollHeight+'px';
     optionsSettleTimer=setTimeout(()=>{
      optionsSettleTimer=null;
      if(optionsOpen)optionsPanel.style.height='auto';
     },MOTION_MS);
    });
   });
  }else{
   const startHeight=optionsPanel.getBoundingClientRect().height;
   optionsPanel.style.height=startHeight+'px';
   void optionsPanel.offsetHeight;
   optionsPanel.classList.remove('cs3-options-open');
   optionsPanel.style.height='0px';
   optionsCloseTimer=setTimeout(()=>{
    optionsCloseTimer=null;
    if(!optionsOpen)optionsPanel.hidden=true;
   },MOTION_MS);
  }
 }
 optionsPanel.inert=true;
 optionsPanel.setAttribute('aria-hidden','true');
 toggle.addEventListener('click',()=>{
  setOptionsOpen(false);
  setPanelOpen(!panelOpen);
 });
 optionsToggle.addEventListener('click',()=>{
  if(panelOpen)setPanelOpen(false);
  setOptionsOpen(!optionsOpen);
 });
 window.addEventListener('pagehide',()=>{cancelMotion();cancelOptionsMotion();},{once:true});
 choose.addEventListener('click',()=>{if(!ready||busy)return;picker.value='';picker.click()});
 picker.addEventListener('change',()=>{
  const file=picker.files?.[0];if(!file||busy||!ready)return;
  void(async()=>{
   busy=true;paint();fail('');
   try{
    const row=await cs3AttachmentPack(file);
    await chrome.storage.local.set({[KEY]:row});current=row;
   }catch(e){fail(e?.message==='invalid-file'?tr('TXT, MD, DOCX or PDF, up to 1 MB.','TXT, MD, DOCX או PDF, עד 1MB.'):tr('Unable to save prompt file.','שמירת הקובץ נכשלה.'))}
   finally{busy=false;paint()}
  })();
 });
 remove.addEventListener('click',()=>{
  if(!ready||busy||!current)return;
  void(async()=>{
   busy=true;paint();fail('');
   try{await chrome.storage.local.remove(KEY);current=null}
   catch(_e){fail(tr('Unable to remove prompt file.','לא ניתן להסיר את הקובץ.'))}
   finally{busy=false;paint()}
  })();
 });
 for(const [option,key] of [[historyOption,HISTORY_KEY],[fileOption,FILE_ENABLED_KEY]]){
  option.addEventListener('change',async()=>{
   if(!ready||busy)return;
   const checked=option.checked;
   busy=true;
   paint();
   option.checked=checked;
   optionsError.hidden=true;
   try{
    await chrome.storage.local.set({[key]:checked});
    if(key===HISTORY_KEY)includeHistory=checked;
    else includeFile=checked;
   }catch(_e){
    optionsError.textContent=tr('Unable to save HANDOFF attachment settings.');
    optionsError.hidden=false;
   }
   finally{busy=false;paint();}
  });
 }
 const onStorage=(changes,area)=>{
  if(area!=='local')return;
  if((changes[KEY]||changes[HISTORY_KEY]||changes[FILE_ENABLED_KEY])&&!busy)void sync();
  if(changes['cs3:uiLanguage'])paint();
 };
 chrome.storage.onChanged.addListener(onStorage);
 const onLocale=()=>paint();
 window.addEventListener('cs3:i18n-ready',onLocale);
 window.addEventListener('pagehide',()=>{
  chrome.storage.onChanged.removeListener(onStorage);
  window.removeEventListener('cs3:i18n-ready',onLocale);
 },{once:true});
 void sync();
})();
