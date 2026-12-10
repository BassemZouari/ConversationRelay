'use strict';
(()=>{
 // A separate per-page coordinator so automatic HANDOFF continues even with
 // the extension popup closed and after the old tab's auto-continue is stopped.
 try{window.__chatSequelHandoffAgentDispose?.()}catch(_e){}
 const AGENT_VERSION=chrome.runtime.getManifest().version;
 // Label selectors come from the shared dictionary; English fallbacks equal the previous literals.
 const __UI_FB={stop:'button[aria-label="Stop"]',copyMessage:'button[aria-label="Copy message"]',editMessage:'button[aria-label="Edit message"]',readAloud:'button[aria-label="Read aloud"]'};
 const UI=k=>window.CS3_UI_LABELS?.btn?.(k)||__UI_FB[k];
 const UI_ALT=keys=>window.CS3_UI_LABELS?.alt?.(keys)||'';
 const L=(k,text)=>window.CS3_UI_LABELS?.match?.(k,text)===true;
 let stopped=false,polling=false,controlling=false,root=null,interval=null,intervalRate=0,sentOnce=false,sendPending=false,domObserver=null;
 let lastAgentPhase=null,lastStatusResponse=null,nextAgentPollAt=0,lastDisplayReason='not-started';
 // Display-only continuity across a same-document /new -> /c route transition.
 // It never becomes an authorization or permits a second Send.
 let lastFreshTargetCountdownProof=null;
 // Paint the visible timer from the worker-owned absolute dueAt, without
 // asking the MV3 worker to reconstruct/recover state on every 650ms paint.
 // Worker timers and the Chrome handoff alarm remain authoritative for Send.
 function nextAgentPollDelay(h){
  const phase=h?.phase;
  if(phase==='wait-foreground')return 15000;
  if(phase==='paused'||phase==='failed')return 6000;
  if(phase==='opening'||phase==='drafting'||phase==='sending')return 1100;
  if(phase==='wait-open'||phase==='wait-send'){
   const due=Number(h?.dueAt);
   if(Number.isFinite(due)&&due>0){
    // A fallback status probe shortly after the deadline is useful if Chrome
    // throttles the worker timer. No local countdown may itself authorize Send.
    const remaining=due-Date.now();
    if(remaining<=0)return remaining>=-3000?1100:2800;
    return Math.min(2800,Math.max(650,remaining+250));
   }
   return 2800;
  }
  return 2800;
 }
 const bubbleId='relay-handoff-automatic';
 let conflictConfirmLayer=null,conflictRecoveryBusy=false,conflictConfirmCleanup=null;
 function closeConflictConfirm(){
  if(conflictConfirmCleanup){const c=conflictConfirmCleanup;conflictConfirmCleanup=null;try{c()}catch(_e){}}
  if(conflictConfirmLayer){conflictConfirmLayer.remove();conflictConfirmLayer=null;}
 }
 // The error pill offers a local, opt-in recovery instead of leaving users
 // hunting in the popup. No automatic replacement and no auto-retry of Send.
 function reviewTargetDraftConflict(){
  if(conflictRecoveryBusy||stopped)return;
  if(!isFreshChat()){
   // Previously a silent no-op. The old draft conflict only exists in the
   // fresh new-chat composer; this page is an existing conversation.
   const caption=root?.querySelector('#cs-handoff-caption');
   if(caption)caption.textContent=window.CS3_I18N?.language==='he'
    ?'הדף הזה הוא שיחה קיימת, לא צ\'אט חדש. הפעל HANDOFF NOW מחדש מהחלונית'
    :'This is an existing chat, not the new-chat target. Restart HANDOFF from the popup.';
   return;
  }
  conflictRecoveryBusy=true;
  void (async()=>{
   try{
    const proof=await request('CS3_HANDOFF_CONFLICT_INSPECT');
    if(!proof?.ok){
     const caption=root?.querySelector('#cs-handoff-caption');
     if(caption)caption.textContent=String(proof?.error||'Cannot inspect the existing draft').slice(0,160);
     return;
    }
    const h=lastStatusResponse?.handoff;
    if(h?.transferId!==proof.transferId||lastStatusResponse?.tabRole!=='target')return;
    closeConflictConfirm();
    const layer=document.createElement('div');
    conflictConfirmLayer=layer;
    layer.id='relay-handoff-conflict-confirm';
    layer.setAttribute('role','alertdialog');layer.setAttribute('aria-modal','true');
    layer.setAttribute('aria-labelledby','relay-conflict-title');
    layer.setAttribute('aria-describedby','relay-conflict-desc');
    layer.style.cssText='position:fixed;inset:0;z-index:2147483647;background:rgba(0,0,0,.68);display:grid;place-items:center;padding:16px;box-sizing:border-box;font:14px/1.55 system-ui,-apple-system,Segoe UI,sans-serif';
    const panel=document.createElement('div');panel.tabIndex=-1;
    panel.style.cssText='width:min(440px,100%);box-sizing:border-box;max-height:80vh;overflow:auto;border-radius:16px;padding:20px;background:#20242c;color:#fff;box-shadow:0 18px 60px rgba(0,0,0,.55);text-align:start;outline:none';
    const heading=document.createElement('strong');heading.id='relay-conflict-title';
    heading.style.cssText='font-size:16px;display:block;margin-bottom:9px';
    heading.textContent=window.CS3_I18N?.t('Save existing draft & continue')||'Save existing draft & continue';
    const expl=document.createElement('p');expl.id='relay-conflict-desc';expl.style.cssText='margin:0 0 16px;white-space:normal';
    // Describe the pending action, not a HANDOFF draft that has not yet been written.
    // The existing draft is not discarded: it is saved locally BEFORE replacement.
    expl.textContent=window.CS3_I18N?.language==='he'
     ?'נמצאה טיוטה שלא נשלחה ('+proof.length+' תווים). אישור ישמור אותה מקומית לפני החלפת הטקסט בהודעת HANDOFF. לאחר מכן תתחיל ספירה חדשה של 15 שניות לקראת השליחה.'
     :'An unsent draft ('+proof.length+' characters) was found. Confirm to save it locally before replacing the composer with the HANDOFF draft. A new 15-second countdown will then begin before Send.';
    const controls=document.createElement('div');controls.style.cssText='display:flex;justify-content:flex-end;gap:9px;flex-wrap:wrap';
    const cancel=document.createElement('button');cancel.type='button';cancel.textContent=window.CS3_I18N?.t('Cancel')||'Cancel';
    const confirm=document.createElement('button');confirm.type='button';
    confirm.textContent=window.CS3_I18N?.t('Save existing draft & continue')||'Save existing draft & continue';
    for(const b of [cancel,confirm])b.style.cssText='font:600 13px system-ui,sans-serif;border-radius:9px;padding:10px 13px;cursor:pointer;color:#fff;background:#3b4350;border:1px solid #647081';
    confirm.style.background='#286850';confirm.style.borderColor='#49947b';
    // True from the moment Confirm is pressed until the worker answers. While the
    // request is in flight the dialog cannot be dismissed: closing it would
    // release the lock and let a second request start.
    let inFlight=false;
    const previouslyFocused=document.activeElement;
    const close=()=>{
     if(inFlight)return;
     closeConflictConfirm();conflictRecoveryBusy=false;
     // Dismissal only (Cancel / Escape / backdrop): hand focus back to the page.
     try{if(previouslyFocused&&previouslyFocused.isConnected)previouslyFocused.focus({preventScroll:true})}catch(_e){}
    };
    cancel.addEventListener('click',e=>{if(e.isTrusted)close()});
    // Click on the dimmed backdrop (not the panel) dismisses.
    layer.addEventListener('click',e=>{if(e.isTrusted&&e.target===layer)close()});
    // aria-modal is advisory only: keep keyboard focus inside the dialog and
    // handle Escape wherever the focus currently is, not just inside the layer.
    const onKey=e=>{
     if(!e.isTrusted||conflictConfirmLayer!==layer)return;
     if(e.key==='Escape'){
      e.preventDefault();e.stopPropagation();
      close();
      return;
     }
     if(e.key!=='Tab')return;
     const ring=[cancel,confirm].filter(b=>!b.disabled);
     e.preventDefault();
     if(!ring.length){panel.focus();return}
     const at=ring.indexOf(document.activeElement);
     ring[e.shiftKey?(at<=0?ring.length-1:at-1):(at<0||at===ring.length-1?0:at+1)].focus();
    };
    document.addEventListener('keydown',onKey,true);
    conflictConfirmCleanup=()=>document.removeEventListener('keydown',onKey,true);
    confirm.addEventListener('click',async e=>{
     if(!e.isTrusted||!conflictConfirmLayer||confirm.disabled)return;
     confirm.disabled=true;cancel.disabled=true;inFlight=true;panel.focus();
     try{
      const result=await request('CS3_HANDOFF_CONFLICT_RESOLVE',{
       userApproved:true,transferId:proof.transferId,
       fingerprint:proof.fingerprint,length:proof.length});
      closeConflictConfirm();
      const caption=root?.querySelector('#cs-handoff-caption');
      if(!result?.ok){
       if(caption)caption.textContent='HANDOFF: '+String(result?.error||'Draft recovery blocked').slice(0,150);
      }else{
       // v2.4.17.3: the worker already returned the renewed wait-send record.
       // Render the 15s countdown from it NOW. Before, the static "draft saved"
       // text stayed in the strip because lastStatusResponse still held the old
       // FAILED phase (the clock painter ignores it) and tick(true) silently
       // returned while another poll was in flight.
       const renewed=result.handoff;
       if(renewed&&renewed.phase==='wait-send'&&Number.isFinite(Number(renewed.dueAt))){
        const {prompt:_prompt,handoffPromptFile:_file,handoffEvidenceFile:_evidence,handoffEvidenceFiles:_files,...visible}=renewed;
        lastStatusResponse={ok:true,handoff:visible,tabRole:'target'};
        lastAgentPhase='wait-send';
        nextAgentPollAt=Date.now()+nextAgentPollDelay(visible);
        render(visible,'target');syncAgentTimer();
       }else if(caption)caption.textContent=window.CS3_I18N?.t('Existing draft saved. Correct HANDOFF verified; Send countdown resumed.')||'Existing draft saved. Correct HANDOFF verified; Send countdown resumed.';
      }
      for(let i=0;i<40&&polling;i++)await new Promise(r=>setTimeout(r,50));
      nextAgentPollAt=0;await tick(true);
     }catch(_e){const caption=root?.querySelector('#cs-handoff-caption');if(caption)caption.textContent='HANDOFF recovery unavailable';}
     finally{inFlight=false;conflictRecoveryBusy=false}
    });
    controls.append(cancel,confirm);panel.append(heading,expl,controls);layer.append(panel);
    document.documentElement.append(layer);cancel.focus();
   }catch(_e){closeConflictConfirm();conflictRecoveryBusy=false}
   finally{if(!conflictConfirmLayer)conflictRecoveryBusy=false}
   // Keep this lock while the user is considering the graphical confirmation.
  })();
 }
 const COMPOSER_GAP_PX=3; // Match the main badge gap above the prompt composer.
 // v0.3.78 referenced showRoot without defining it, which could break the
 // HANDOFF overlay on its first render. Keep the fade helper local.
 // The main badge can fail its own strict composer proof on ChatGPT's new
 // chat / handoff draft page. That page sets a global overlay-hiding flag.
 // The independent HANDOFF agent may still show its fallback, but ONLY after
 // positively hit-testing the real composer (never through a modal/lightbox).
 const FALLBACK_VERIFIED_ATTR='data-relay-handoff-fallback-verified';
 const fallbackVisibilityCSS=document.createElement('style');
 fallbackVisibilityCSS.textContent=`html[data-relay-composer-covered="true"][${FALLBACK_VERIFIED_ATTR}="true"] #relay-handoff-automatic{
   visibility:visible!important;opacity:1!important;pointer-events:auto!important;
 }`;
 (document.head||document.documentElement).appendChild(fallbackVisibilityCSS);
 function nativeComposerMenuOpen(form){
  if(!form?.isConnected)return false;
  for(const trigger of form.querySelectorAll('button[aria-expanded="true"],button[data-state="open"][aria-haspopup]')){
   if(!trigger.closest('[id^="chatsequel-"],[id^="relay-"]')&&visible(trigger))return true;
  }
  const r=form.getBoundingClientRect();
  for(const menu of document.querySelectorAll('[role="menu"],[role="listbox"],[data-radix-popper-content-wrapper],[data-slot="dropdown-menu-content"],[data-testid*="attachment-menu"]')){
   if(menu.closest('[id^="chatsequel-"],[id^="relay-"]')||!visible(menu))continue;
   const m=menu.getBoundingClientRect();
   if(m.width>80&&m.height>40&&m.bottom>=r.top-28&&m.top<=r.bottom+24&&m.right>=r.left-20&&m.left<=r.right+20)return true;
  }
  return false;
 }
 // The new-chat HANDOFF draft can grow tall and have its editor covered in
 // part by browser UI. Prove the real form and a live native Send button, not
 // only a hit on the middle of the editable text (which is often occluded).
 // This is display-only recovery while React temporarily unmounts the
 // native composer after a verified attachment-bearing HANDOFF draft. It
 // cannot authorize a Send; only the live composer/send-control proof can.
 function verifiedTargetComposerRemount(){
  const h=lastStatusResponse?.handoff;
  const conversation=(/^\/c\/([0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})(?:\/|$)/i.exec(location.pathname)||[])[1]?.toLowerCase();
  // The 15s countdown normally runs on the new unsent composer (/ or /new).
  // ChatGPT commonly assigns /c/<id> only AFTER Send; requiring that URL
  // prevented the remount fallback from displaying at the exact time needed.
  // The worker's target role is tab/session-bound. This branch only paints UI.
  const now=Date.now();
  const left=Number(h?.dueAt)-now;
  const verifiedTransfer=lastStatusResponse?.tabRole==='target'&&h?.phase==='wait-send'&&
   !!h.transferId&&typeof h.prompt==='string'&&h.prompt.length>0&&
   Number(h.draftReadyAt)>0&&Number.isFinite(left)&&left>0&&left<=16000&&
   location.hostname==='chatgpt.com'&&!securityBarrier()&&!nativeGenerationActive();
  if(!verifiedTransfer){lastFreshTargetCountdownProof=null;return false;}
  const freshPage=!conversation&&isFreshChat()&&!h.destinationConversation;
  if(freshPage){
   lastFreshTargetCountdownProof={transferId:String(h.transferId),dueAt:Number(h.dueAt),seenAt:now};
   return true;
  }
  if(!conversation)return false;
  if(conversation===String(h.destinationConversation||'').toLowerCase())return true;
  // ChatGPT can assign /c/<id> during the *same document* before the worker
  // has received destinationConversation. Require a recent verified /new
  // observation for this exact transfer/deadline, and never accept a mismatched
  // destination already recorded by the worker.
  const proof=lastFreshTargetCountdownProof;
  return !h.destinationConversation&&!!proof&&
   proof.transferId===String(h.transferId)&&proof.dueAt===Number(h.dueAt)&&
   now>=proof.seenAt&&now-proof.seenAt<=2000;
 }
 function fallbackComposerIsForeground(){
  const editor=composer(),form=editor?.closest('form');
  if(!editor||!form){
   if(verifiedTargetComposerRemount()){
    for(const modal of document.querySelectorAll('dialog:modal,[role="dialog"][aria-modal="true"],[role="alertdialog"][aria-modal="true"]')){
     const r=modal.getBoundingClientRect(),css=getComputedStyle(modal);
     if(r.width>0&&r.height>0&&css.display!=='none'&&css.visibility!=='hidden'){
      lastDisplayReason='modal-open';return false;
     }
    }
    lastDisplayReason='verified-target-composer-remount';return true;
   }
   lastDisplayReason='composer-not-found';return false;
  }
  for(const modal of document.querySelectorAll('dialog:modal,[role="dialog"][aria-modal="true"],[role="alertdialog"][aria-modal="true"]')){
   if(form.contains(modal))continue;
   const r=modal.getBoundingClientRect(),css=getComputedStyle(modal);
   if(r.width>0&&r.height>0&&css.display!=='none'&&css.visibility!=='hidden'){
    lastDisplayReason='modal-open';return false;
   }
  }
  if(nativeComposerMenuOpen(form)){lastDisplayReason='composer-menu-open';return false;}
  // Presentation-only proof: a long attachment-bearing HANDOFF draft can
  // extend beyond the viewport, making elementFromPoint reject its composer.
  // The worker has already assigned this exact transfer to this target tab.
  // This proof NEVER authorizes or advances Send; it only displays the clock.
  const h=lastStatusResponse?.handoff;
  const verifiedTargetDraft=lastStatusResponse?.tabRole==='target'&&
   h?.phase==='wait-send'&&Number(h.dueAt)>Date.now()&&
   Number.isFinite(Number(h.draftReadyAt))&&Number(h.draftReadyAt)>0&&
   typeof h.prompt==='string'&&h.prompt.length>0&&
   location.hostname==='chatgpt.com'&&
   cmpCanon(value(editor))===cmpCanon(h.prompt)&&nativeSendControlPresent(editor);
  if(verifiedTargetDraft){lastDisplayReason='verified-target-countdown';return true;}
  const r=editor.getBoundingClientRect(),f=form.getBoundingClientRect();
  if(r.width<40||r.height<10||f.width<180||f.height<30||f.bottom<=0||f.top>=innerHeight){
   lastDisplayReason='composer-offscreen';return false;
  }
  const candidates=[editor,...form.querySelectorAll('button[data-testid="send-button"],button[type="submit"]')];
  for(const candidate of candidates){
   const c=candidate.getBoundingClientRect();
   if(c.width<4||c.height<4)continue;
   for(const fraction of [.2,.5,.8]){
    const x=Math.min(innerWidth-1,Math.max(0,c.left+c.width*fraction));
    const y=Math.min(innerHeight-1,Math.max(0,c.top+c.height*.5));
    if(x<c.left||x>=c.right||y<c.top||y>=c.bottom)continue;
    const hit=document.elementFromPoint(x,y);
    if(hit&&(hit===candidate||candidate.contains(hit)||form.contains(hit))){lastDisplayReason='composer-hit-verified';return true;}
   }
  }
  lastDisplayReason='foreground-not-verified';return false;
 }
 function showRoot(visible){
  if(!root)return;
  const allow=!!visible&&fallbackComposerIsForeground();
  if(!visible)lastDisplayReason='phase-not-visible';
  if(allow)document.documentElement.setAttribute(FALLBACK_VERIFIED_ATTR,'true');
  else document.documentElement.removeAttribute(FALLBACK_VERIFIED_ATTR);
  root.style.display='flex';
  root.style.visibility=allow?'visible':'hidden';
  root.style.opacity=allow?'1':'0';
  root.style.transform=allow?'translateY(0)':'translateY(6px)';
  root.style.pointerEvents=allow?'auto':'none';
  window.CS3_UNIFIED_NOTICE?.requestReconcile?.();
 }

 const actionable=['wait-open','wait-send','paused'];
 // Chrome can retain an orphaned page-side overlay after an extension reload.
 // Keep at most ONE HANDOFF card in this document, including legacy copies.
 function removeDuplicateBubbles(){
  for(const node of document.querySelectorAll('[id="'+bubbleId+'"]')){
   if(node!==root)node.remove();
  }
 }
 function shouldShowHere(h,role){
  const phase=h.phase==='paused'?(h.resumePhase||'wait-open'):h.phase;
  if(['wait-foreground','wait-open','opening'].includes(phase))return role==='source';
  if(['drafting','wait-send','sending'].includes(phase))return role==='target';
  if(phase==='failed')return role===(Number.isInteger(h.targetTabId)?'target':'source');
  return false;
 }
 const validContext=()=>{try{return !!chrome?.runtime?.id&&!stopped}catch(_e){return false}};
 const request=async(type,extra={})=>{
  if(!validContext())return null;
  // The target's pageConversation may be null even when extra.conversation
  // names the original source. Both identities are validated independently.
  const pageConversation=(/^\/c\/([0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})(?:\/|$)/i.exec(location.pathname)||[])[1]?.toLowerCase()||null;
  try{return await chrome.runtime.sendMessage({type,...extra,pageConversation})}
  catch(e){if(/context invalidated|extension context/i.test(String(e))){dispose();return null}return null}
 };
 const label=el=>String(el?.innerText||el?.textContent||'').replace(/\s+/g,' ').trim();
 const visible=el=>!!el?.isConnected&&!!el.getClientRects().length&&getComputedStyle(el).visibility!=='hidden';
 const normalize=str=>String(str||'').replace(/[\u200B-\u200D\uFEFF]/g,'').replace(/\s+/g,' ').trim();
 function nativeGenerationActive(){
  const stopButtons=[...document.querySelectorAll(UI('stop')+',button[data-testid="stop-button"]')];
  return stopButtons.some(btn=>visible(btn)&&
   !btn.closest('[id^="chatsequel-"],[id^="relay-"],.cs3-notice-row,[data-cs3-no-tooltip],nav,aside,[role="dialog"]')&&
   (btn.closest('form')||btn.getAttribute('data-testid')==='stop-button')&&
   (btn.getAttribute('data-testid')==='stop-button'||window.CS3_UI_LABELS?.matchControl?.('stop',btn)===true));
 }
 function composer(){
  const candidates=[...document.querySelectorAll('form [contenteditable="true"][role="textbox"],form [contenteditable="true"][aria-label],form textarea,#prompt-textarea,[data-testid="prompt-textarea"],[contenteditable="true"][aria-label="Ask ChatGPT"]')];
  return candidates.find(e=>visible(e)&&!e.closest('[class*="MarkdownRoot"],[class*="DilResponseRoot"],#relay-handoff-automatic,[id^="chatsequel-"],[role="dialog"]'))||null;
 }
 const value=el=>el?.tagName==='TEXTAREA'?el.value:(el?.innerText||el?.textContent||'');
 // v2.4.40: ChatGPT's redesigned composer (Chat/Work switch) can render the
 // native Send control outside the <form> element or with a label such as
 // "Send prompt". Search the form first, then ONLY the composer's own wrapper
 // (the nearest ancestor holding this editor and no second composer).
 function sendScopes(editor){
  const scopes=[];
  const form=editor?.closest('form');
  if(form)scopes.push(form);
  let el=editor?.parentElement;
  for(let depth=0;el&&depth<8;el=el.parentElement,depth++){
   if(el===document.body||el===document.documentElement||el.tagName==='MAIN'||el.tagName==='NAV'||el.tagName==='ASIDE')break;
   const editors=el.querySelectorAll('[contenteditable="true"][role="textbox"],#prompt-textarea,textarea');
   if(editors.length>1)break;
   if(!scopes.includes(el))scopes.push(el);
  }
  return scopes;
 }
 function isNativeSendControl(btn){
  if(!btn||btn.closest('[id^="chatsequel-"],[id^="relay-"],.cs3-notice-row,[data-cs3-no-tooltip],[role="dialog"]'))return false;
  const testid=String(btn.getAttribute('data-testid')||'');
  if(/voice|dictat|stop|attach|plus/i.test(testid))return false;
  if(testid==='send-button'||/^send(?:-|$)/i.test(testid))return true;
  if(window.CS3_UI_LABELS?.matchControl?.('send',btn)===true)return true;
  const aria=String(btn.getAttribute('aria-label')||'').trim();
  if(/^(?:send|submit)(?:\s+(?:prompt|message|now))?$/i.test(aria))return true;
  return btn.getAttribute('type')==='submit';
 }
 function sendButton(editor){
  for(const scope of sendScopes(editor)){
   const hit=[...scope.querySelectorAll('button')].find(btn=>visible(btn)&&!btn.disabled&&
    btn.getAttribute('aria-disabled')!=='true'&&isNativeSendControl(btn));
   if(hit)return hit;
  }
  return null;
 }
 // Content-free DEBUG evidence for send-button-not-ready (no text, no names).
 function sendButtonProbe(editor){
  try{
   const form=editor?.closest('form');
   const scopes=sendScopes(editor);
   const rows=[];
   for(const scope of scopes){
    for(const btn of scope.querySelectorAll('button')){
     if(rows.length>=12)break;
     const testid=String(btn.getAttribute('data-testid')||'').slice(0,40);
     const aria=String(btn.getAttribute('aria-label')||'').slice(0,40);
     const cls=String(btn.className||'').length;
     const candidate=isNativeSendControl(btn)||/send|submit|composer/i.test(testid+' '+aria);
     if(!candidate&&rows.length>=6)continue;
     rows.push({testid,aria,type:btn.getAttribute('type')||null,disabled:!!btn.disabled,
      ariaDisabled:btn.getAttribute('aria-disabled')||null,visible:visible(btn),
      native:isNativeSendControl(btn),inForm:!!form&&form.contains(btn),clsLen:cls});
    }
   }
   return {phase:'send-button-probe',formPresent:!!form,scopeCount:scopes.length,
    buttonRows:rows,generationActive:nativeGenerationActive(),
    attachmentBusy:!!document.querySelector('[data-composer-attachments] [aria-busy="true"],[data-composer-attachments] [role="progressbar"],[data-composer-attachments] .animate-spin')};
  }catch(e){return {phase:'send-button-probe',error:String(e&&e.message||e).slice(0,80)}}
 }
 // Display-only presence probe: React may temporarily disable native Send while
 // attachments settle. A disabled control must not blank the worker-owned 15s
 // countdown; submitDraft still demands sendButton(editor) before clicking.
 function nativeSendControlPresent(editor){
  return sendScopes(editor).some(scope=>[...scope.querySelectorAll('button')].some(btn=>visible(btn)&&isNativeSendControl(btn)));
 }
 function securityBarrier(){
  if(document.querySelector('iframe[src*="challenges.cloudflare.com"],iframe[src*="turnstile"],[class*="cf-turnstile"]'))return true;
  if(Array.from(document.querySelectorAll('[role="alert"],[role="dialog"]')).some(el=>visible(el)&&/cloudflare_challenge|verify you are human|captcha|security check/i.test(label(el).slice(0,500))))return true;
  return Array.from(document.querySelectorAll('button,[role="button"]')).some(b=>{
   if(!visible(b)||![label(b),b.getAttribute('aria-label')].some(x=>L('retry',x)))return false;
   for(let el=b.parentElement,d=0;el&&d<5;el=el.parentElement,d++){
    const text=label(el);if(text.length>450)break;
    if(/cloudflare_challenge|something went wrong|security check|verify you are human/i.test(text))return true;
   }
   return false;
  });
 }
 function isFreshChat(){
  const path=location.pathname;
  // A temporary chat can look identical to a fresh regular composer.
  // Never insert or send a HANDOFF prompt into a nonpersistent chat.
  if(/^(true|1|yes)$/i.test(new URLSearchParams(location.search).get('temporary-chat')||''))return false;
  // A new draft belongs on a fresh ChatGPT composer, never an existing thread.
  if(path.startsWith('/c/'))return false;
  if(!['/','/new'].includes(path))return false;
  const main=(()=>{const a=Array.from(document.querySelectorAll('main'));return a.find(m=>m.getClientRects().length>0)||a[0]||document.querySelector('[role="main"]')||document.body})();
  // Home-screen suggestions sometimes use .whitespace-pre-wrap. They are
  // NOT turns. Only genuine conversation controls/assistant responses block a
  // handoff draft. The /c/ URL guard above remains the primary safety fence.
  if(nativeGenerationActive())return false;
  return !Array.from(main.querySelectorAll(UI('copyMessage')+','+UI('editMessage')+','+UI('readAloud')+',[data-message-author-role],[data-testid^="conversation-turn"]'))
   .some(e=>visible(e)&&!e.closest('form,[role="dialog"],#relay-handoff-automatic,[id^="chatsequel-"]'));
 }
 function insertTextIntoEditor(editor,text,replaceExisting=false){
  editor.focus();
  if(editor.tagName==='TEXTAREA'){
   const setter=Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value')?.set;
   if(setter)setter.call(editor,text);else editor.value=text;
   editor.dispatchEvent(new InputEvent('input',{bubbles:true,data:text,inputType:'insertText'}));
   editor.dispatchEvent(new Event('change',{bubbles:true}));
  }else{
   const selection=getSelection();const range=document.createRange();range.selectNodeContents(editor);
   if(!replaceExisting)range.collapse(false);
   selection.removeAllRanges();selection.addRange(range);
   let inserted=false;
   try{inserted=!!document.execCommand('insertText',false,text)}catch(_e){}
   if(!inserted){editor.textContent=text;
    editor.dispatchEvent(new InputEvent('input',{bubbles:true,data:text,inputType:'insertText'}));}
  }
 }
 async function authorized(phase,conversation,transferId,prompt){
  if(typeof conversation!=='string'||typeof transferId!=='string'||!validContext())
   return {ok:false,error:'handoff-identity-invalid'};
  // chrome.tabs.update() resolves before the old page is necessarily gone.
  // A message can still land in that document. Never insert there, but let
  // the worker retry when the destination's new document has actually loaded.
  if(!isFreshChat())return {ok:false,error:'waiting-for-fresh-chat-navigation',retryable:true};
  const result=await request('CS3_HANDOFF_AUTHORIZE',{phase,conversation,transferId,prompt});
  if(!result)return {ok:false,error:'handoff-authorization-temporarily-unavailable',retryable:true};
  return result?.ok===true?{ok:true}:{ok:false,error:result.error||'handoff-authorization-rejected',retryable:result.retryable===true};
 }
 // Worker verifies saved exact prior drafts before replacement.
 const priorHandoffPrefixes=[
  'AUTOMATIC CHATSEQUEL HANDOFF — EVIDENCE-BASED WORKING BRIEF',
  'AUTOMATIC CHATSEQUEL HANDOFF — CONTEXT ENGINE v2 (BETA)',
  'AUTOMATIC CHATSEQUEL HANDOFF — CONTEXT ENGINE v2',
  'AUTOMATIC CHATSEQUEL HANDOFF — CONTEXT ENGINE'
 ];
 const hasGeneratedHandoffHeader=canonical=>priorHandoffPrefixes.some(prefix=>canonical.startsWith(prefix));
 // ChatGPT may rehydrate its rich-text draft with a leading paragraph, bidi
 // marks and a link glyph beside the original source URL. These are DISPLAY
 // changes, not changes to the saved HANDOFF. Apply the same narrow canonical
 // form in the worker before comparing a previous extension-owned prompt.
 // The canon only discards invisible text controls, whitespace and the known
 // decorative glyph immediately before the Prior conversation URL. It cannot
 // turn arbitrary user text into a saved HANDOFF.
 function handoffCanon(text){
  return normalize(String(text||'').replace(/[\u200E\u200F\u2060]/g,'')
   .replace(/(Prior conversation URL:\s*)(?:(?:🔗|🌐|↗)\uFE0F?\s*)+(?=https:\/\/chatgpt\.com\/c\/)/g,'$1'));
 }
 // v2.4.30: comparison-only canon for editor-vs-prompt checks. ChatGPT's editor can add invisible
 // formatting characters (bidi isolates/embeddings, soft hyphen, NBSP...) to RTL/Hebrew text; they are
 // not content. Fingerprints keep using handoffCanon so they stay byte-identical with the worker.
 function cmpCanon(text){
  // v2.4.31: ALL whitespace is ignored. DEBUG showed a single extra space (U+0020:+1) in the editor text
  // where the prompt has none (an element boundary rendered as a line break), so whitespace-collapsing is not enough.
  return cmpSpaced(text).replace(/\s+/g,'');
 }
 function cmpSpaced(text){
  return handoffCanon(text).replace(/[\p{Cf}\u00AD]/gu,'').replace(/\u00A0/g,' ').replace(/\s+/g,' ').trim();
 }
 // Diagnostic only: index of the first character where the two (whitespace-collapsed) texts diverge.
 function firstDiffIndex(a,b){
  const x=cmpSpaced(a),y=cmpSpaced(b),n=Math.min(x.length,y.length);
  for(let i=0;i<n;i++)if(x[i]!==y[i])return i;
  return x.length===y.length?-1:n;
 }
 // Diagnostic only: counts of NON-letter/digit code points that differ (never text content).
 function canonDiffHint(expected,actual){
  const count=t=>{const m=new Map();for(const ch of cmpSpaced(t)){if(/[\p{L}\p{N}]/u.test(ch))continue;m.set(ch,(m.get(ch)||0)+1)}return m};
  const a=count(expected),b=count(actual),out=[];
  for(const k of new Set([...a.keys(),...b.keys()])){const d=(b.get(k)||0)-(a.get(k)||0);
   if(d)out.push('U+'+k.codePointAt(0).toString(16).toUpperCase().padStart(4,'0')+':'+(d>0?'+':'')+d)}
  return out.slice(0,8);
 }
 async function draftFingerprint(text){
  const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(handoffCanon(text)));
  return [...new Uint8Array(digest)].map(v=>v.toString(16).padStart(2,'0')).join('');
 }
 async function rawDraftFingerprint(text){
  const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map(v=>v.toString(16).padStart(2,'0')).join('');
 }
 function looksLikeGeneratedHandoff(text){
  const canonical=handoffCanon(text);
  return text.length>=90&&text.length<=18000&&hasGeneratedHandoffHeader(canonical)&&
   /Prior conversation URL: https:\/\/chatgpt\.com\/c\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?:\s|$)/i.test(canonical);
 }
 // Native file-upload integration. No network endpoint or hidden ChatGPT API.
 // Fail closed unless ChatGPT's own composer visibly confirms the file.
 // v2.4.50: HANDOFF proof state must survive a re-injection of this agent into the SAME document (the worker re-injects when its
// liveness ping times out under storage stall). Without this, transferMode/attachmentAttempt were wiped and Send failed with
// 'file or Chat/Work mode not verified' although the draft + file tile were visibly fine. A new document gets a fresh window.
const __persist=(window.__cs3HandoffAgentPersist=window.__cs3HandoffAgentPersist||{});
let attachmentAttempt=__persist.attachmentAttempt||null;
 // Limit native dispatch to two attempts per transfer. Unknown native file
 // state always fails closed rather than risking duplicate attachments.
 let attachmentDispatchBudget=__persist.attachmentDispatchBudget||(__persist.attachmentDispatchBudget={transferId:null,count:0});
 const ATTACHMENT_EXTS={txt:'text/plain',prompt:'text/plain',text:'text/plain',md:'text/markdown',markdown:'text/markdown',pdf:'application/pdf',docx:'application/vnd.openxmlformats-officedocument.wordprocessingml.document'};
 function attachmentShape(file){
  if(!file)return true;
  const ext=String(file.name||'').split('.').pop().toLowerCase();
  return file.version===2&&ATTACHMENT_EXTS[ext]===file.mime&&
   typeof file.name==='string'&&file.name.length>0&&file.name.length<=100&&!/[\x00-\x1f]/.test(file.name)&&
   Number.isInteger(file.size)&&file.size>0&&file.size<=1048576&&
   typeof file.base64==='string'&&file.base64.length===4*Math.ceil(file.size/3)&&/^[A-Za-z0-9+/]+={0,2}$/.test(file.base64)&&
   typeof file.sha256==='string'&&/^[a-f0-9]{64}$/.test(file.sha256);
 }
 async function attachmentBytes(file){
  if(!attachmentShape(file)||!file)return null;
  let raw;try{raw=atob(file.base64)}catch(_e){throw Error('attachment-base64-invalid')}
  if(raw.length!==file.size)throw Error('attachment-byte-count-mismatch');
  const bytes=Uint8Array.from(raw,c=>c.charCodeAt(0));
  const hash=new Uint8Array(await crypto.subtle.digest('SHA-256',bytes));
  const hex=[...hash].map(n=>n.toString(16).padStart(2,'0')).join('');
  if(hex!==file.sha256)throw Error('attachment-hash-mismatch');
  return bytes;
 }
 // Native ChatGPT file tiles can show an ellipsized filename in their DOM.
 // Match these only inside the real composer, outside its editable text, and
 // require an unambiguous one-to-one match for EVERY expected attachment.
 function attachmentNameMatches(label,file,allFiles){
  if(label===file.name)return true;
  // Native file cards sometimes append a short status/size line to the full
  // filename. Require a filename boundary and exclude another expected name;
  // a message containing filenames is never examined (editor is excluded).
  if(label.startsWith(file.name)&&label.length<=file.name.length+64&&
     /^\s/.test(label.slice(file.name.length))&&
     !allFiles.some(other=>other!==file&&label.includes(other.name)))return true;
  const display=label.replace(/[\u2026]$/, '...').trim();
  if(!display.endsWith('...'))return false;
  const prefix=display.slice(0,-3);
  return prefix.length>=12&&file.name.startsWith(prefix)&&
   allFiles.filter(candidate=>candidate.name.startsWith(prefix)).length===1;
 }
 // Match a filename to one native file tile. ChatGPT often renders a single
 // tile through several nested labelled nodes; those are not multiple files.
 function attachmentChipCandidates(form,file,allFiles){
  if(!form||!file)return [];
  const editor=composer();
  const attachmentRegion=form.querySelector('[data-composer-attachments]');
  const found=[];
  // Some ChatGPT layouts mount native file tiles alongside the <form> under
  // the same compact composer container. Never search document-wide: only
  // the form's immediate parent, and only for native tile-like elements.
  const adjacentScope=form.parentElement?.contains(form)?form.parentElement:null;
  const tileSelector='[data-testid="file-thumbnail"],[data-testid="file-upload-preview"],'+
   '[data-testid="attachment-preview"],[data-testid="attachment-chip"],'+
   '[data-testid*="attachment-tile"],[class*="attachment-card"],'+
   '[class*="file-card"],[role="listitem"]';
  const scan=scope=>{
   for(const node of scope.querySelectorAll('[title],[aria-label],span,div,p,button')){
    const outsideForm=!form.contains(node);
    if(outsideForm&&scope!==adjacentScope)continue;
    if(editor?.contains(node)||node.closest('[id^="chatsequel-"],[id^="relay-"]'))continue;
    const labels=[node.getAttribute('title'),node.getAttribute('aria-label'),
     node.textContent&&node.textContent.length<=file.name.length+64?node.textContent:null]
     .filter(Boolean).map(v=>String(v).trim());
    if(!labels.some(label=>attachmentNameMatches(label,file,allFiles)))continue;
    if(!node.isConnected||!node.getClientRects().length)continue;
    let chip=node.closest(tileSelector);
    // The actual native tile may be mounted elsewhere in the same composer
    // form rather than inside the data-composer-attachments placeholder.
    if(!chip&&attachmentRegion?.contains(node)){
     let cursor=node;
     while(cursor?.parentElement&&cursor.parentElement!==attachmentRegion)cursor=cursor.parentElement;
     if(cursor?.parentElement===attachmentRegion)chip=cursor;
    }
    if(!chip){
     // Do not promote arbitrary form text mentioning a filename to a file.
     // Outside the dedicated attachment region an actual native tile-like
     // ancestor is mandatory. Existing native tile handling above remains.
     const nativeAncestor=node.closest('[class*="attachment"],[class*="file-card"]');
     if(nativeAncestor)chip=nativeAncestor;
     else if(attachmentRegion?.contains?.(node))chip=node;
     else continue;
    }
    if(outsideForm){
     // Outside form require a native-looking tile ancestor, not mere text.
     const nativeTile=node.closest(tileSelector+', [class*="attachment"], [class*="file-card"]');
     if(!nativeTile||!adjacentScope?.contains(nativeTile)||form.contains(nativeTile))continue;
     chip=nativeTile;
    }
    if(editor?.contains(chip)||!(form.contains(chip)||(adjacentScope?.contains(chip)&&!form.contains(chip))))continue;
    if(!found.includes(chip))found.push(chip);
   }
  };
  if(attachmentRegion)scan(attachmentRegion);
  // Only fall back to the containing form when no matching filename exists
  // in the explicit region. Never scan chat history or the editable prompt.
  if(!found.length&&attachmentRegion!==form)scan(form);
  if(!found.length&&adjacentScope&&adjacentScope!==form)scan(adjacentScope);
  return found.filter(chip=>!found.some(other=>other!==chip&&other.contains(chip)));
 }
 function verifiedAttachmentChips(form,files){
  if(!form||!files.length)return null;
  const chosen=[];
  for(const file of files){
   const matches=attachmentChipCandidates(form,file,files);
   if(matches.length!==1||chosen.includes(matches[0]))return null;
   chosen.push(matches[0]);
  }
  return chosen;
 }
 function attachmentReady(form,file,files=[file]){
  const chips=verifiedAttachmentChips(form,files);
  if(!chips)return false;
  const chip=chips[files.indexOf(file)];if(!chip)return false;
  const region=form.querySelector('[data-composer-attachments]')||chip;
  if(region.querySelector?.('[aria-busy="true"],[role="progressbar"],[data-state="uploading"],[data-testid*="progress"],[data-testid*="uploading"],.animate-spin'))return false;
  if(chip.matches?.('[aria-busy="true"],[data-state="loading"],[data-state="uploading"]')||
     chip.querySelector?.('[role="progressbar"],[aria-busy="true"],[data-state="loading"],[data-state="uploading"],[data-testid*="progress"],[data-testid*="uploading"]'))return false;
  return true;
 }
 // An attachment-region wrapper is not proof of a file. Some ChatGPT
 // composers always mount one empty wrapper even before any upload.
 function nativeAttachmentEvidence(form){
  const root=form?.querySelector('[data-composer-attachments]');
  const uploadSelector='[aria-busy="true"],[role="progressbar"],'+
   '[data-state="uploading"],[data-state="loading"],[data-testid*="progress"],'+
   '[data-testid*="uploading"],.animate-spin';
  const strongTileSelector='[data-testid="file-thumbnail"],'+
   '[data-testid="attachment-chip"],[class*="attachment-card"],'+
   '[class*="file-card"]';
  const tileSelector=strongTileSelector+',[data-testid="file-upload-preview"],'+
   '[data-testid="attachment-preview"],[data-testid*="attachment-tile"]';
  const removeSelector='button[aria-label*="Remove"],button[aria-label*="remove"],'+
   'button[aria-label*="הסר"],button[title*="Remove"]';
  const fileLabel=/(?:\.pdf|\.docx?|\.txt|\.md|\.xlsx?|\.pptx?|\.zip)(?:\b|\u2026|\.{3})/i;
  const matching=(scope,selector)=>scope?.querySelectorAll?
   [...scope.querySelectorAll(selector)]:scope?.querySelector?.(selector)?[scope.querySelector(selector)]:[];
  const meaningful=node=>{
   if(!node||node.isConnected===false)return false;
   if(node.matches?.(strongTileSelector)||node.matches?.(removeSelector))return true;
   if(node.querySelector?.(removeSelector+','+uploadSelector+' ,img[src],video[src],canvas'))return true;
   return fileLabel.test([node.getAttribute?.('title'),node.getAttribute?.('aria-label'),node.textContent]
    .filter(Boolean).join(' '));
  };
  // Never classify a form-wide spinner/aria-busy as an upload. Without a
  // native attachment region, progress state is NOT provable from this form.
  const uploadMarkers=matching(root,uploadSelector).length;
  const inside=matching(root,tileSelector);
  const strongInside=matching(root,strongTileSelector);
  const insideTiles=inside.filter(node=>strongInside.includes(node)||meaningful(node));
  const insideRemovals=matching(root,removeSelector);
  // Some ChatGPT versions mount actual tiles beside the attachment region.
  // Only file-specific markers are allowed outside it, never generic busy or
  // layout placeholders, and never outside the verified composer form.
  const strongOutside=matching(form,strongTileSelector).filter(node=>!root?.contains?.(node));
  const outsideRemovals=matching(form,removeSelector).filter(node=>!root?.contains?.(node));
  const tiles=insideTiles.length+strongOutside.length;
  const removeControls=insideRemovals.length+outsideRemovals.length;
  const extensionText=insideTiles.some(node=>fileLabel.test(
   [node.getAttribute?.('title'),node.getAttribute?.('aria-label'),node.textContent]
    .filter(Boolean).join(' ')));
  return {root:!!root,uploading:uploadMarkers>0,files:tiles>0||removeControls>0,
   tiles,removeControls,extensionText,uploadMarkers,
   ignoredEmptyTiles:Math.max(0,inside.length-insideTiles.length),
   outsideRegionTiles:strongOutside.length,outsideRegionRemoveControls:outsideRemovals.length};
 }
 // Empty native attachment containers can include React layout children. A
 // generic child is NOT a file. Check actual file, removal or upload evidence
 // before treating an existing draft as having foreign attachments.
 function hasNativeComposerAttachment(form){
  if(!form)return false;
  const evidence=nativeAttachmentEvidence(form);
  if(evidence.files||evidence.uploading)return true;
  // Treat React's empty attachment-preview/file-upload-preview placeholders
  // exactly like the preflight uploader. A placeholder is not a user file.
  // Preserve explicit image tiles only when they contain real media/removal
  // evidence, and keep legacy file/progress/remove markers as safety gates.
  const imageTiles=form.querySelectorAll?.('[data-testid="image-attachment"]')||[];
  for(const tile of imageTiles){
   if(tile?.querySelector?.('img[src],video[src],canvas,button[aria-label*="Remove"],button[aria-label*="remove"],button[aria-label*="הסר"]')||
      tile?.getAttribute?.('data-file-id')||tile?.getAttribute?.('data-attachment-id'))return true;
  }
  return !!form.querySelector(
   '[data-testid="attachment-chip"],[data-testid="file-thumbnail"],'+
   '[class*="attachment-card"],[class*="file-card"],'+
   '[data-composer-attachments] [role="progressbar"],'+
   '[data-composer-attachments] [aria-busy="true"],'+
   '[data-composer-attachments] [data-state="uploading"],'+
   '[data-composer-attachments] button[aria-label*="Remove"],'+
   '[data-composer-attachments] button[aria-label*="remove"],'+
   '[data-composer-attachments] button[aria-label*="הסר"],'+
   '[data-composer-attachments] button[title*="Remove"]');
 }
 // A native ChatGPT file tile is sometimes displayed only as a shortened
 // label, so filename matching can fail despite real native Remove controls.
 // The fallback is NOT a count-only check: require an extension-owned, verified
 // binary dispatch into an initially empty composer in this document, for the
 // exact transfer and expected file digests, plus a stable native UI state.
 function ownedNativeAttachmentRemoveProof(form,files){
  const attempt=typeof attachmentAttempt==='undefined'?null:attachmentAttempt;
  if(!attempt||!attempt.dispatched||!attempt.initiallyEmpty||
     attempt.transferId!==attachmentDispatchBudget.transferId||
     attachmentDispatchBudget.count!==attempt.dispatchOrdinal||
     !attempt.form||attempt.form!==form||!form?.isConnected||
     attempt.names.length!==files.length||
     !files.every((file,i)=>file.name===attempt.names[i]&&file.sha256===attempt.hashes[i])||
     Date.now()-attempt.startedAt<2000)return false;
  const region=form.querySelector('[data-composer-attachments]');
  if(!region||!region.isConnected||!form.contains(region))return false;
  const evidence=nativeAttachmentEvidence(form);
  // Require exactly one remove control for every supplied file, with no
  // loading/progress state and no ambiguous extra native tiles.
  // v2.4.16.48: extensionText is NOT required. Newer ChatGPT tiles are not
  // matched by the tile selectors (tiles=0 => extensionText=false) although the
  // files are uploaded and show exactly one Remove control each. Ownership is
  // already proven by the exact extension-owned dispatch (transfer, names,
  // SHA-256, initially empty composer) checked above.
  if(evidence.uploading||evidence.uploadMarkers!==0||
     evidence.removeControls!==files.length||
     (evidence.tiles>0&&evidence.tiles!==files.length))return false;
  const controls=[...region.querySelectorAll(
   'button[aria-label*="Remove"],button[aria-label*="remove"],'+
   'button[aria-label*="הסר"],button[title*="Remove"]')];
  if(controls.length!==files.length||controls.some(button=>
     !button.isConnected||button.disabled||!button.getClientRects().length))return false;
  return true;
 }
 // Filename tiles prove visibility, not origin or file bytes. Before HANDOFF
 // can rely on them, bind the visible files to this exact extension-owned
 // binary dispatch in this document. A pre-existing user attachment with an
 // identical filename is NOT a valid HANDOFF file.
 function ownedAttachmentDispatch(form,files,transferId){
  const attempt=attachmentAttempt;
  return !!attempt?.dispatched&&attempt.initiallyEmpty&&
   attempt.transferId===transferId&&attachmentDispatchBudget.transferId===transferId&&
   attachmentDispatchBudget.count===attempt.dispatchOrdinal&&
   attempt.form===form&&!!form?.isConnected&&
   Number.isFinite(attempt.startedAt)&&Date.now()>=attempt.startedAt&&
   Date.now()-attempt.startedAt<=120000&&
   attempt.names.length===files.length&&attempt.hashes.length===files.length&&
   files.every((file,i)=>file?.name===attempt.names[i]&&file?.sha256===attempt.hashes[i]);
 }
 function ownedAttachmentsReady(form,files,transferId){
  return ownedAttachmentDispatch(form,files,transferId)&&attachmentsReady(form,files);
 }
 // v2.4.16.48: ChatGPT's newer composer can show real, fully uploaded file
 // tiles WITHOUT a labelled Remove button (hover-only) and without the legacy
 // attachment-card/data-composer-attachments markup. The strict proofs above
 // then never succeed and HANDOFF waited 90s, failed with
 // native-attachment-upload-still-pending and never wrote the prompt.
 // Ownership is still proven by the extension-owned dispatch (exact transfer,
 // names and SHA-256 digests, initially empty composer). The UI only needs to
 // show exactly one visible, non-busy tile per expected filename.
 function ownedNativeAttachmentFilenameProof(form,files){
  try{
   const attempt=typeof attachmentAttempt==='undefined'?null:attachmentAttempt;
   if(!attempt||!attempt.dispatched||!attempt.initiallyEmpty||
      attempt.transferId!==attachmentDispatchBudget.transferId||
      attachmentDispatchBudget.count!==attempt.dispatchOrdinal||
      !attempt.form||attempt.form!==form||!form?.isConnected||
      attempt.names.length!==files.length||
      !files.every((file,i)=>file.name===attempt.names[i]&&file.sha256===attempt.hashes[i])||
      Date.now()-attempt.startedAt<3000)return false;
   if(typeof form.querySelectorAll!=='function')return false;
   const evidence=nativeAttachmentEvidence(form);
   if(evidence.uploading||evidence.uploadMarkers!==0)return false;
   const adjacent=form.parentElement?.contains?.(form)?form.parentElement:null;
   const ed=typeof composer==='function'?composer():null;
   const busy='[aria-busy="true"],[role="progressbar"],[data-state="uploading"],'+
    '[data-state="loading"],[data-testid*="progress"],[data-testid*="uploading"],.animate-spin';
   const tiles=[];
   for(const file of files){
    const mine=new Set();
    for(const scope of [form,adjacent]){
     if(!scope)continue;
     for(const node of scope.querySelectorAll('span,div,p,button,[title],[aria-label]')){
      if(ed?.contains(node)||node.closest('[id^="chatsequel-"],[id^="relay-"]')||
         node.closest('[data-message-author-role]'))continue;
      if(!node.isConnected||!node.getClientRects().length)continue;
      const labels=[node.getAttribute('title'),node.getAttribute('aria-label'),
       node.textContent&&node.textContent.length<=file.name.length+64?node.textContent:null]
       .filter(Boolean).map(v=>String(v).trim());
      if(!labels.some(label=>attachmentNameMatches(label,file,files)))continue;
      let tile=node;
      for(let p=node.parentElement,i=0;p&&i<5&&p!==form&&p!==adjacent;p=p.parentElement,i++){
       if(ed&&p.contains(ed))break;
       const text=String(p.textContent||'');
       if(text.length>file.name.length+64||
          files.some(other=>other!==file&&text.includes(other.name)))break;
       tile=p;
      }
      mine.add(tile);
     }
    }
    const all=[...mine];
    const outer=all.filter(tile=>!all.some(other=>other!==tile&&other.contains(tile)));
    if(outer.length!==1)return false;
    if(outer[0].matches(busy)||outer[0].querySelector(busy))return false;
    tiles.push(outer[0]);
   }
   return new Set(tiles).size===files.length&&
    tiles.every((tile,i)=>tiles.every((other,j)=>i===j||(!other.contains(tile)&&!tile.contains(other))));
  }catch(_e){return false}
 }
 function ownedNativeAttachmentProof(form,files){
  return ownedNativeAttachmentRemoveProof(form,files)||ownedNativeAttachmentFilenameProof(form,files);
 }
 function attachmentVerificationProbe(form,files){
  const region=form?.querySelector('[data-composer-attachments]');
  const chips=files.map(file=>attachmentChipCandidates(form,file,files));
  return {phase:'native-attachment-verification',fileCount:files.length,
   regionPresent:!!region,regionChildCount:region?.children?.length||0,
   filenameTileCounts:chips.map(row=>row.length),
   adjacentComposerScope:!!form?.parentElement,
   adjacentNativeTileCount:form?.parentElement?.querySelectorAll?.(
    '[data-testid="file-thumbnail"],[data-testid="file-upload-preview"],'+
    '[data-testid="attachment-preview"],[data-testid="attachment-chip"],'+
    '[class*="attachment-card"],[class*="file-card"]')?.length||0,
   sharedTile:chips.some((row,i)=>row.some(tile=>chips.some((other,j)=>i!==j&&other.includes(tile)))),
   busy:!!form?.querySelector('[data-composer-attachments] [aria-busy="true"],'+
    '[data-composer-attachments] [role="progressbar"],'+
    '[data-composer-attachments] [data-state="uploading"],'+
    '[data-composer-attachments] [data-testid*="progress"],'+
    '[data-composer-attachments] .animate-spin'),
   nativeEvidence:nativeAttachmentEvidence(form),
   dispatchCount:typeof attachmentDispatchBudget==='undefined'?0:attachmentDispatchBudget.count,
   ownedNativeProof:ownedNativeAttachmentProof(form,files),
   verificationBasis:verifiedAttachmentChips(form,files)?'filename-tiles':ownedNativeAttachmentProof(form,files)?'owned-native-remove-controls':null,
   allReady:attachmentsReady(form,files)};
 }
 function attachmentList(value){return !value?[]:Array.isArray(value)?value:[value]}
 function attachmentsReady(form,files){return !!form&&(files.every(file=>attachmentReady(form,file,files))||ownedNativeAttachmentProof(form,files))}
 async function ensureAttachments(attachments,editor,transferId){
  const files=attachmentList(attachments);
  if(!files.length)return {ok:true};
  if(files.length>9||files.some(file=>!attachmentShape(file))||
   new Set(files.map(file=>file.name)).size!==files.length)return {ok:false,error:'invalid-handoff-attachments'};
  const form=editor?.closest('form');if(!form)return {ok:false,error:'attachment-form-missing',retryable:true};
  const editorAtStart=value(editor);
  if(attachmentsReady(form,files))return ownedAttachmentDispatch(form,files,transferId)?
   {ok:true,verified:true}:{ok:false,error:'target-has-unowned-native-attachments',retryable:false};
  // A previous dispatch must not be interpreted as an active upload forever.
  // Do not blindly re-dispatch, however: preserve any visible native chips or
  // upload progress to avoid duplicate attachments on a slow connection.
  if(attachmentAttempt){
   const old=attachmentAttempt;
   const same=old.transferId===transferId;
   const evidence=nativeAttachmentEvidence(form);
   // The evidence classifier already distinguishes native files from empty
   // React preview wrappers. A bare placeholder must not lock the upload path.
   const pendingNative=evidence.uploading||evidence.files||files.some(file=>
    attachmentChipCandidates(form,file,files).length>0);
   // A native file tile left by another transfer is NOT proof that the
   // current transfer uploaded anything. Do not wait/retry the wrong set.
   if(pendingNative&&!same)return {ok:false,error:'target-has-different-or-partial-attachments',retryable:false,
    draftCollisionProbe:{...attachmentVerificationProbe(form,files),phase:'foreign-transfer-attachments',
     previousDispatchAgeMs:Math.max(0,Date.now()-old.startedAt)}};
   if(pendingNative)return {ok:false,error:'native-attachment-upload-still-pending',retryable:true,
    draftCollisionProbe:{...attachmentVerificationProbe(form,files),
     previousDispatchAgeMs:Math.max(0,Date.now()-old.startedAt),
     uploadWaitExceeded:Date.now()-old.startedAt>=90000}};
   // Allow one guarded retry only after the prior attempt's verification
   // window has elapsed and the native composer contains no attachment tiles.
   if(Date.now()-old.startedAt<30000)return {ok:false,error:'handoff-attachments-not-yet-confirmed',retryable:true,
    draftCollisionProbe:attachmentVerificationProbe(form,files)};
   attachmentAttempt=__persist.attachmentAttempt=null;
   if(!same)return {ok:false,error:'previous-attachment-attempt-expired',retryable:true};
  }
  const root=form.querySelector('[data-composer-attachments]');
  // Trust the scoped, meaningful native-evidence classification instead
  // of treating an empty preview placeholder as an uploaded file.
  const evidence=nativeAttachmentEvidence(form);
  if(evidence.uploading||evidence.files||files.some(file=>
   attachmentChipCandidates(form,file,files).length>0))return {ok:false,error:'target-has-different-or-partial-attachments',
   draftCollisionProbe:attachmentVerificationProbe(form,files)};
  // Reuse native upload controls only. A hidden input is normal, but it must
  // belong to this composer or have a unique explicit native upload label.
  // Do not guess among page-global image/avatar upload controls.
  const eligible=input=>input.isConnected&&!input.disabled&&!input.closest('[id^="chatsequel-"],[id^="relay-"]')&&
   (!input.accept||!/(?:image\/|video\/)/i.test(input.accept)||
    /(?:\.pdf|\.docx|\.txt|\.md|application\/|text\/)/i.test(input.accept));
  const nativeInputs=()=>[...document.querySelectorAll('input[type="file"]')].filter(eligible);
  const chooseInput=()=>{
   const inputs=nativeInputs();
   const inComposer=inputs.filter(input=>form.contains(input)||input.form===form);
   if(inComposer.length===1)return {input:inComposer[0]};
   if(inComposer.length>1)return {error:'multiple-composer-upload-inputs-ambiguous'};
   const labeled=inputs.filter(input=>/^(?:attach files|upload files|add photos and files)$/i.test(
    String(input.getAttribute('aria-label')||'').trim()));
   if(labeled.length===1)return {input:labeled[0]};
   // The only global fallback is one unique native input while the REAL
   // composer attachment menu is open. Reject other dialogs and ambiguity.
   const foreignModal=[...document.querySelectorAll('dialog,[role="dialog"],[role="alertdialog"]')]
    .some(node=>node.isConnected&&node.getClientRects().length>0&&
     !node.contains(form)&&!node.closest('[id^="chatsequel-"],[id^="relay-"]'));
   const composerAttachmentMenu=[...form.querySelectorAll(
    'button[aria-expanded="true"],button[data-state="open"]')].filter(button=>
    button.isConnected&&!button.closest('[id^="chatsequel-"],[id^="relay-"]')&&
    (/^(?:add files and more|add photos and files|attach files|add files|more options)$/i.test(
     String(button.getAttribute('aria-label')||button.getAttribute('title')||'').trim())||
     /^(?:composer-plus-btn|composer-add-button|composer-attachment-button)$/.test(
      button.getAttribute('data-testid')||'')));
   if(inputs.length===1&&!foreignModal&&composerAttachmentMenu.length===1&&
      nativeComposerMenuOpen(form)&&
      !inputs[0].closest('[data-testid*="avatar"],[data-testid*="profile"],[id^="chatsequel-"],[id^="relay-"]'))
    return {input:inputs[0]};
   return {error:inputs.length?'multiple-upload-inputs-ambiguous':'native-upload-input-unavailable'};
  };
  let selected=chooseInput();
  if(!selected.input&&selected.error==='native-upload-input-unavailable'){
   // ChatGPT can mount the native input only after opening its + menu.
   // Open only the unique native composer menu; NEVER click a file-picker
   // menu item or invoke showPicker() (which would open an OS dialog).
   const addButtons=[...form.querySelectorAll('button')].filter(button=>
    button.isConnected&&!button.disabled&&!button.closest('[id^="chatsequel-"],[id^="relay-"]')&&(
    /^(?:add files and more|add photos and files|attach files|add files|more options)$/i.test(
     String(button.getAttribute('aria-label')||button.getAttribute('title')||'').trim())||
     /^(?:composer-plus-btn|composer-add-button|composer-attachment-button)$/.test(button.getAttribute('data-testid')||'')));
   if(addButtons.length===1&&!nativeComposerMenuOpen(form)){
    addButtons[0].click();
    await new Promise(resolve=>setTimeout(resolve,300));
    if(!form.isConnected||!editor.isConnected||securityBarrier()||!isFreshChat())
     return {ok:false,error:'attachment-target-changed',retryable:true};
    selected=chooseInput();
   }
  }
  const input=selected.input;
  if(!input)return {ok:false,error:selected.error||'native-upload-input-unavailable',retryable:true};
  if(files.length>1&&!input.multiple)return {ok:false,error:'native-upload-input-does-not-support-multiple-files'};
  let binary;try{binary=await Promise.all(files.map(file=>attachmentBytes(file)))}
  catch(e){return {ok:false,error:String(e?.message||e)}}
  // Converting the archive bytes is asynchronous. ChatGPT may replace its
  // native file input (or remount the composer) while this await is pending.
  // An Event on a detached input is not a real upload. Do not consume a
  // dispatch attempt, and do not reuse a different input without preflight.
  const currentInput=chooseInput();
  if(securityBarrier()||!isFreshChat()||!editor.isConnected||
     !form.isConnected||editor.closest('form')!==form||
     value(editor)!==editorAtStart||!input.isConnected||input.disabled||
     currentInput.input!==input)
   return {ok:false,error:'attachment-target-changed',retryable:true,
    draftCollisionProbe:{...attachmentVerificationProbe(form,files),phase:'pre-dispatch-native-input-changed'}};
  if(attachmentDispatchBudget.transferId!==transferId)
   attachmentDispatchBudget=__persist.attachmentDispatchBudget={transferId,count:0};
  if(attachmentDispatchBudget.count>=2)
   return {ok:false,error:'native-attachment-retries-exhausted',
    draftCollisionProbe:attachmentVerificationProbe(form,files)};
  const dt=new DataTransfer();
  files.forEach((file,i)=>dt.items.add(new File([binary[i]],file.name,{type:file.mime,lastModified:Date.now()})));
  attachmentDispatchBudget.count++;
  attachmentAttempt=__persist.attachmentAttempt={transferId,names:files.map(file=>file.name),hashes:files.map(file=>file.sha256),
   form,initiallyEmpty:true,dispatchOrdinal:attachmentDispatchBudget.count,dispatched:false,startedAt:Date.now()};
  try{input.files=dt.files;
   if(input.files.length!==files.length||files.some((file,i)=>input.files[i]?.name!==file.name||input.files[i]?.size!==file.size))
    throw Error('native-input-did-not-retain-files');
   input.dispatchEvent(new Event('change',{bubbles:true,composed:true}));
   attachmentAttempt.dispatched=true;}
  catch(e){attachmentAttempt=__persist.attachmentAttempt=null;return {ok:false,error:'native-attachment-dispatch-failed'}}
  // The native uploader is asynchronous. A slow but visibly progressing
  // upload must not be mistaken for a missing file at the original timeout.
  // Extension-owned dispatch + stable native attachment proof are still
  // mandatory. Time alone never authorizes drafting or Send.
  const startedWaitingAt=Date.now();
  const initialWaitMs=Math.max(files.length>1?15000:12000,12000+files.length*4500);
  const extendedWaitMs=Math.min(45000,initialWaitMs+15000);
  let observedNativeUpload=false,observedFilenameTile=false,stable=0;
  while(Date.now()-startedWaitingAt < (observedNativeUpload||observedFilenameTile?extendedWaitMs:initialWaitMs)){
   if(securityBarrier()||!isFreshChat()||!editor.isConnected||
      editor.closest('form')!==form||value(editor)!==editorAtStart)
    return {ok:false,error:'attachment-target-changed',retryable:true};
   const evidenceNow=nativeAttachmentEvidence(form);
   if(evidenceNow.uploading)observedNativeUpload=true;
   if(files.some(file=>attachmentChipCandidates(form,file,files).length>0))observedFilenameTile=true;
   if(ownedAttachmentsReady(form,files,transferId)){
    if(++stable>=3)return {ok:true,verified:true};
   }else stable=0;
   await new Promise(resolve=>setTimeout(resolve,200));
  }
  // v2.4.29: v2.4.28 DEBUG - the confirmation loop ran 61.5 s (page/worker starved, nominal window 45 s) and the post-loop
  // probe showed allReady:true, ownedNativeProof:true and a filename tile, i.e. the upload had completed but the three
  // CONSECUTIVE ready ticks never landed inside the window. Give the SAME proof one short, bounded final chance
  // (extension-owned dispatch + stable native evidence stay mandatory; time alone never authorizes anything).
  if(ownedAttachmentsReady(form,files,transferId)){
   const graceStartedAt=Date.now();let graceStable=0;
   while(Date.now()-graceStartedAt<10000){
    if(securityBarrier()||!isFreshChat()||!editor.isConnected||
       editor.closest('form')!==form||value(editor)!==editorAtStart)
     return {ok:false,error:'attachment-target-changed',retryable:true};
    if(ownedAttachmentsReady(form,files,transferId)){
     if(++graceStable>=3)return {ok:true,verified:true,graceVerified:true};
    }else graceStable=0;
    await new Promise(resolve=>setTimeout(resolve,200));
   }
  }
  return {ok:false,error:'handoff-attachments-not-yet-confirmed',retryable:true,
   draftCollisionProbe:{...attachmentVerificationProbe(form,files),
    phase:'native-upload-dispatched-not-verified',
    observedNativeUpload,observedFilenameTile,
    initialWaitMs,waitedMs:Math.max(0,Date.now()-startedWaitingAt),
    dispatchCount:attachmentDispatchBudget.count}};
 }

 let transferMode=__persist.transferMode||null;
 function nativeChatMode(){
  if(!isFreshChat())return {mode:null,reason:'not-fresh-composer'};
  const visibleControl=el=>el?.isConnected&&el.getClientRects().length>0&&
   getComputedStyle(el).visibility!=='hidden'&&!el.disabled;
  const normalizeLabel=el=>String(el.getAttribute('aria-label')||el.innerText||el.textContent||'')
   .replace(/\s+/g,' ').trim().toLowerCase();
  const all=[...document.querySelectorAll('button,[role="tab"],[role="radio"]')]
   .filter(el=>visibleControl(el)&&!el.closest('[id^="chatsequel-"],[id^="relay-"],'+
    '[data-message-author-role],[data-testid*="conversation-turn"],aside,nav,[role="dialog"],'+
    '[role="menu"],[role="listbox"],form [data-cs3-no-tooltip]'))
   .filter(el=>['chat','work'].includes(normalizeLabel(el)));
  const pairs=[];
  for(const a of all){
   if(normalizeLabel(a)!=='chat')continue;
   for(const b of all){
    if(normalizeLabel(b)!=='work')continue;
    let shared=null;
    for(let p=a.parentElement,i=0;p&&i<4;p=p.parentElement,i++){
     if(p.contains(b)){shared=p;break}
    }
    if(shared)pairs.push({chat:a,work:b,root:shared});
   }
  }
  const pair=pairs.length===1?pairs[0]:null;
  const active=el=>el.getAttribute('aria-selected')==='true'||
   el.getAttribute('aria-checked')==='true'||el.getAttribute('aria-pressed')==='true'||
   el.getAttribute('data-state')==='active'||el.getAttribute('data-state')==='checked'||
   el.getAttribute('data-selected')==='true'||el.getAttribute('data-active')==='true';
  const chat=pair&&active(pair.chat),work=pair&&active(pair.work);
  const selected=pair&&chat!==work?(chat?'chat':'work'):null;
  // Native composer placeholder is the authoritative live mode when the
  // selection controls unmount after switching, not an account-wide setting.
  const ed=composer();
  const labels=ed?[ed.getAttribute('aria-label'),ed.getAttribute('data-placeholder'),
   ed.getAttribute('placeholder'),ed.querySelector('[data-placeholder]')?.getAttribute('data-placeholder'),
   ...[...ed.closest('form')?.querySelectorAll('[data-placeholder],[aria-placeholder],[placeholder]')||[]].slice(0,12)
    .flatMap(el=>[el.getAttribute('data-placeholder'),el.getAttribute('aria-placeholder'),el.getAttribute('placeholder')]),
   ...[...ed.closest('form')?.querySelectorAll('p,span')||[]].filter(el=>visibleControl(el)&&el.children.length===0).slice(0,30).map(el=>el.textContent)]
   .filter(Boolean).map(v=>String(v).trim().replace(/\s+/g,' ')):[];
  const composerMode=labels.some(v=>/^Work with ChatGPT$/i.test(v))?'work':
   labels.some(v=>/^(?:Ask ChatGPT|Ask anything|Message ChatGPT|שאלו את ChatGPT|שאל את ChatGPT)$/i.test(v))?'chat':null;
  if(selected&&composerMode&&selected!==composerMode)
   return {mode:null,reason:'native-mode-signals-disagree',pair};
  return {mode:composerMode||selected,reason:composerMode?'native-composer':
   selected?'native-selection':'native-mode-not-yet-visible',pair};
 }
 function verifiedTransferTargetMode(transferId){
  if(transferMode?.transferId!==transferId)return {ok:false,error:'target-mode-not-established'};
  const state=nativeChatMode();
  return state.mode===transferMode.mode?{ok:true,mode:state.mode}:
   {ok:false,error:'handoff-target-mode-not-verified'};
 }
 async function ensureTargetMode(expectedMode,transferId){
  const desired=['chat','work'].includes(expectedMode)?expectedMode:null;
  if(!desired)return {ok:false,error:'source-mode-not-yet-detected',retryable:true};
  const previous=verifiedTransferTargetMode(transferId);
  if(previous.ok)return previous;
  const select=async mode=>{
   for(let attempt=0;attempt<3;attempt++){
    const state=nativeChatMode();
    if(state.mode===mode)return true;
    const button=state.pair?.[mode];
    if(button?.isConnected && !value(composer()||{})?.trim())button.click();
    for(let i=0;i<10;i++){
     await new Promise(resolve=>setTimeout(resolve,180));
     if(!isFreshChat()||securityBarrier())return false;
     if(nativeChatMode().mode===mode)return true;
    }
   }
   return false;
  };
  if(await select(desired)){
   transferMode=__persist.transferMode={transferId,mode:desired};
   return {ok:true,mode:desired};
  }
  // Never silently downgrade Work to Chat (or vice versa). The worker can
  // retry mode selection when the native controls finish rendering.
  return {ok:false,error:'handoff-native-mode-selection-not-ready',retryable:true};
 }
 // The React composer can preserve text which this agent inserted across an
 // asynchronous attachment attempt or a new document-side agent injection.
 // Record the exact post-insertion editor bytes, not merely its recognizable
 // prefix. A matching fresh transfer + prompt hash + editor hash is proof that
 // the draft is unchanged; no arbitrary draft can pass this gate.
 const OWNED_DRAFT_KEY='relay-handoff-owned-draft-v1';
 async function recordOwnedDraft(editor,prompt,transferId){
  try{
   const actual=value(editor);
   if(!actual||actual.length>20000||!isFreshChat())return;
   const [actualHash,promptHash]=await Promise.all([
    rawDraftFingerprint(actual),rawDraftFingerprint(prompt)]);
   // An async digest may yield to an actual user edit; validate the snapshot.
   if(value(editor)!==actual||!editor.isConnected)return;
   sessionStorage.setItem(OWNED_DRAFT_KEY,JSON.stringify({transferId,
    actualHash,promptHash,length:actual.length,at:Date.now()}));
  }catch(_e){}
 }
 async function sameOwnedDraft(editor,prompt,transferId){
  try{
   const raw=sessionStorage.getItem(OWNED_DRAFT_KEY);
   const entry=raw&&JSON.parse(raw),actual=value(editor);
   if(!entry||entry.transferId!==transferId||
      !Number.isFinite(entry.at)||Date.now()<entry.at||
      Date.now()-entry.at>10*60*1000||
      entry.length!==actual.length||!actual||!editor.isConnected||
      !isFreshChat())return false;
   const [actualHash,promptHash]=await Promise.all([
    rawDraftFingerprint(actual),rawDraftFingerprint(prompt)]);
   return actual===value(editor)&&actualHash===entry.actualHash&&
    promptHash===entry.promptHash;
  }catch(_e){return false}
 }
 async function writeDraft(prompt,conversation,transferId,replaceKnownDraft=null,attachment=null,expectedMode=null){
  if(typeof prompt!=='string'||prompt.length<50||prompt.length>18000)return {ok:false,error:'invalid-handoff-prompt'};
  const authority=await authorized('drafting',conversation,transferId,prompt);
  if(!authority.ok)return authority;
  if(securityBarrier())return {ok:false,error:'security-verification-required'};
  if(!isFreshChat())return {ok:false,error:'not-a-fresh-chat',retryable:true};
  const mode=await ensureTargetMode(expectedMode,transferId);
  if(!mode.ok)return mode;
  const editor=composer();if(!editor)return {ok:false,error:'composer-not-loaded',retryable:true};
  // A file-requiring HANDOFF must not leave a misleading text-only prompt
  // when ChatGPT has not exposed a usable native upload input. Upload and
  // verify its attachment FIRST while the target composer is still empty.
  // Existing owned drafts remain on the guarded idempotent path below.
  if(!value(editor).trim()&&attachmentList(attachment).length){
   const prepared=await ensureAttachments(attachment,editor,transferId);
   if(!prepared.ok)return prepared;
   if(value(editor).trim())return {ok:false,error:'composer-changed-during-attachment-preflight',retryable:false};
  }
  // Idempotent even when the message text already exists but the file upload is pending.
  if(cmpCanon(value(editor))===cmpCanon(prompt)||
     await sameOwnedDraft(editor,prompt,transferId)){
   // An owned marker protects from overwrites, not from content mismatch.
   if(cmpCanon(value(editor))!==cmpCanon(prompt))
    return {ok:false,error:'owned-draft-text-does-not-match-prompt',retryable:false,
     draftCollisionProbe:{phase:'owned-draft-verification',actualLength:value(editor).length,expectedLength:prompt.length}};
   const attached=await ensureAttachments(attachment,editor,transferId);
   if(!attached.ok)return attached;
   return sendButton(editor)?{ok:true,verified:true,alreadyPresent:true}:{ok:false,error:'send-button-not-ready',retryable:true,draftCollisionProbe:sendButtonProbe(editor)};
  }
  // Only the exact, unmodified draft previously saved by this extension can
  // be replaced. The worker has already persisted a separate recoverable copy.
  // A typed/edited user draft (or unknown older HANDOFF) is NEVER overwritten.
  const existing=value(editor);
  // A reviewed text replacement never authorizes carrying over native file
  // chips or an upload in progress. The existing draft backup covers text
  // only; preserve attached content in place rather than mixing two transfers.
  const foreignNativeAttachments=()=>hasNativeComposerAttachment(editor.closest('form'));
  let replacedKnownHandoff=false;
  if(existing.trim()){
   if(replaceKnownDraft?.fingerprint&&replaceKnownDraft?.transferId===transferId){
    if(foreignNativeAttachments())return {ok:false,error:'target-has-different-or-partial-attachments',retryable:false,
     draftCollisionProbe:{...attachmentVerificationProbe(editor.closest('form'),attachmentList(attachment)),
      phase:'existing-owned-handoff-native-attachment-conflict'}};
    // Only the worker may issue an explicit-approval replacement. Its exact
    // target text was saved durably BEFORE this message; never replace on a
    // prefix, guessed author, tab identifier or partial text match alone.
    if((!replaceKnownDraft.explicitUserApproval&&!looksLikeGeneratedHandoff(existing))||
       (replaceKnownDraft.explicitUserApproval?await rawDraftFingerprint(existing):
        await draftFingerprint(existing))!==replaceKnownDraft.fingerprint)
     return {ok:false,error:'prior-handoff-draft-changed',retryable:false};
    // The user may have edited or replaced this old text while we awaited
    // the digest. Re-check and re-authorize immediately before writing.
    const renewed=await authorized('drafting',conversation,transferId,prompt);
    if(!renewed.ok)return renewed;
    if(value(editor)!==existing)
     return {ok:false,error:'prior-handoff-draft-changed',retryable:false};
    if(foreignNativeAttachments())return {ok:false,error:'target-has-different-or-partial-attachments',retryable:false,
     draftCollisionProbe:{...attachmentVerificationProbe(editor.closest('form'),attachmentList(attachment)),
      phase:'existing-owned-handoff-native-attachment-conflict'}};
    if(securityBarrier()||!isFreshChat()||!editor.isConnected)
     return {ok:false,error:'prior-handoff-replacement-safety-gate',retryable:true};
    insertTextIntoEditor(editor,prompt,true);
    replacedKnownHandoff=true;
   }else if(looksLikeGeneratedHandoff(existing)){
    // A previous draft with native file chips is not safe to replace: it may
    // contain pending or user-added uploads that cannot be parked as text.
    const form=editor.closest('form');
    if(foreignNativeAttachments())
     return {ok:false,error:'target-has-different-or-partial-attachments',retryable:false,
      draftCollisionProbe:{...attachmentVerificationProbe(form,attachmentList(attachment)),
       phase:'previous-handoff-native-attachment-conflict'}};
    // A previous transfer may have inserted these exact editor bytes, even
    // though its prompt is rendered differently after ChatGPT hydration.
    // The worker MUST match this ownership claim to a durable saved transfer
    // before it authorizes replacing anything. Never infer from header alone.
    let previousOwnedDraft=null;
    try{
     const raw=sessionStorage.getItem(OWNED_DRAFT_KEY);
     const marker=raw&&JSON.parse(raw);
     if(marker&&typeof marker.transferId==='string'&&marker.transferId!==transferId&&
       /^[a-f0-9]{64}$/.test(marker.actualHash)&&/^[a-f0-9]{64}$/.test(marker.promptHash)&&
       Number.isFinite(marker.at)&&Date.now()>=marker.at&&Date.now()-marker.at<24*3600000&&
       marker.length===existing.length&&await rawDraftFingerprint(existing)===marker.actualHash)
      previousOwnedDraft={transferId:marker.transferId,promptHash:marker.promptHash};
    }catch(_e){}
    return {ok:false,error:'composer-contains-previous-handoff',retryable:true,
     staleHandoffFingerprint:await draftFingerprint(existing),staleDraftLength:existing.length,
     staleDraftText:existing,previousOwnedDraft,
     draftCollisionProbe:{phase:'pre-insert-existing-handoff',length:existing.length,
      expectedLength:prompt.length,canonExact:handoffCanon(existing)===handoffCanon(prompt)}};
   }else{
    // Metadata only: enough to diagnose a future mismatch without exporting
    // the user's unrelated draft or creating another storage copy of it.
    const canonical=handoffCanon(existing);
    return {ok:false,error:'composer-already-contains-user-text',retryable:true,
     draftCollisionProbe:{length:existing.length,
      hasHandoffHeader:hasGeneratedHandoffHeader(canonical),
      hasSourceUrl:/Prior conversation URL: https:\/\/chatgpt\.com\/c\//i.test(canonical),
      leadingWhitespace:/^\s/.test(existing)}};
   }
  }else insertTextIntoEditor(editor,prompt);
  // Preserve exact ownership before attachment UI mutates/re-hydrates the
  // composer; no Send authorization is created by this marker.
  await recordOwnedDraft(editor,prompt,transferId);
  // v2.4.30: a ~12K-character insert on a starved page can take seconds to settle in the editor.
  // Poll (bounded, read-only) before failing; never re-insert here.
  {
   const settleUntil=Date.now()+8000;
   while(cmpCanon(value(editor))!==cmpCanon(prompt)&&Date.now()<settleUntil)
    await new Promise(resolve=>setTimeout(resolve,200));
  }
  if(cmpCanon(value(editor))!==cmpCanon(prompt))
   return {ok:false,error:'draft-verification-failed',retryable:false,
    draftCollisionProbe:{phase:'post-insert-verification',actualLength:value(editor).length,expectedLength:prompt.length,
     expectedCanonLength:cmpSpaced(prompt).length,actualCanonLength:cmpSpaced(value(editor)).length,
     rawDiff:canonDiffHint(prompt,value(editor)),firstDiffAt:firstDiffIndex(prompt,value(editor))}};
  await new Promise(resolve=>setTimeout(resolve,180));
  if(cmpCanon(value(editor))!==cmpCanon(prompt)&&
     !await sameOwnedDraft(editor,prompt,transferId))
   return {ok:false,error:'draft-verification-failed'};
  const attached=await ensureAttachments(attachment,editor,transferId);
  if(!attached.ok)return attached;
  if(!sendButton(editor))return {ok:false,error:'send-button-not-ready',retryable:true,draftCollisionProbe:sendButtonProbe(editor)};
  if(!verifiedTransferTargetMode(transferId).ok)return {ok:false,error:'native-mode-changed-after-draft',retryable:true};
  return {ok:true,verified:true,replacedKnownHandoff};
 }
 // React can briefly remount native upload chips between draft verification and Send.
 // Observe only: never redispatch files or infer success from a previous upload.
 async function verifyAttachmentsBeforeSend(editor,files,prompt,transferId){
  const stopAt=Date.now()+1800;
  while(true){
   const form=editor?.closest('form');
   if(!editor?.isConnected||!form||securityBarrier()||!isFreshChat()||
      cmpCanon(value(editor))!==cmpCanon(prompt))return false;
   if(!ownedAttachmentsReady(form,files,transferId)){
    if(Date.now()>=stopAt)return false;
    await new Promise(resolve=>setTimeout(resolve,150));
    continue;
   }
   return true;
  }
 }
 async function submitDraft(prompt,conversation,transferId,attachment=null,expectedMode=null){
  if(sentOnce||__persist.sentOnce===transferId||sendPending)return {ok:false,error:'send-already-clicked-or-in-progress'};
  sendPending=true;
  try{
  if(securityBarrier())return {ok:false,error:'security-verification-required',preAuthorization:true};
  // Another continuation extension is enabled in this tab. Refuse before the
  // one-use authorization so the worker can wait and rearm; nothing is clicked.
  if(window.CS3_UI_LABELS?.foreignContinuationActive?.()===true)
   return {ok:false,error:'foreign-continuation-extension',preAuthorization:true};
  // Verify mode BEFORE Send authorization.
  if(!verifiedTransferTargetMode(transferId).ok)
   return {ok:false,error:'handoff-chat-mode-not-verified',preAuthorization:true,detail:'mode:'+(verifiedTransferTargetMode(transferId).error||'unknown')};
  if(attachmentList(attachment).length){
   const files=attachmentList(attachment);
   if(files.length>9||files.some(file=>!attachmentShape(file)))return {ok:false,error:'invalid-handoff-attachment',preAuthorization:true};
   const ed=composer(),form=ed?.closest('form');
   if(!ed||!form||!await verifyAttachmentsBeforeSend(ed,files,prompt,transferId))return {ok:false,error:'handoff-attachment-not-verified',preAuthorization:true,
    detail:'attachment:'+(!ed||!form?'no-composer':!ownedAttachmentDispatch(form,files,transferId)?'no-owned-dispatch-state':cmpCanon(value(ed))!==cmpCanon(prompt)?'draft-text-differs':'tiles-not-ready')};
  }
  const authority=await authorized('sending',conversation,transferId,prompt);
  if(!authority.ok)return authority;
  if(securityBarrier())return {ok:false,error:'security-verification-required'};
  if(!isFreshChat())return {ok:false,error:'no-longer-a-new-chat'};
  const editor=composer();if(!editor)return {ok:false,error:'composer-missing'};
  if(cmpCanon(value(editor))!==cmpCanon(prompt))return {ok:false,error:'draft-changed-or-missing'};
  if(nativeGenerationActive())return {ok:false,error:'generation-active'};
  const button=sendButton(editor);
  if(!button)return {ok:false,error:'send-button-not-ready'};
  if(attachmentList(attachment).length&&!ownedAttachmentsReady(editor.closest('form'),attachmentList(attachment),transferId))return {ok:false,error:'handoff-attachment-vanished-after-authorization'};
  if(!verifiedTransferTargetMode(transferId).ok)return {ok:false,error:'handoff-chat-mode-changed-after-authorization'};
  if(!validContext())return {ok:false,error:'runtime-not-connected'};
  sentOnce=true;__persist.sentOnce=transferId;
  button.click();
  // Do NOT click again even if no immediate user message appears. The worker
  // records this one attempt durably and leaves an uncertain send for review.
  return {ok:true,clicked:true};
  }finally{sendPending=false;}
 }
 function buildUI(){
  if(stopped)return null;
  if(root?.isConnected){removeDuplicateBubbles();return root;}
  root=document.createElement('div');root.id=bubbleId;root.classList.add('cs3-notice-row');root.setAttribute('data-cs3-no-tooltip','');
  root.style.cssText='position:fixed;right:0;top:0;bottom:auto;z-index:2147483600;background:#34272b;color:#fff;padding:11px 13px;border-radius:15px;box-shadow:0 6px 28px rgba(0,0,0,.4);font:600 13px/1.5 system-ui,-apple-system,Segoe UI,sans-serif;direction:rtl;display:flex;flex-direction:column;align-items:flex-start;gap:0;width:max-content;min-width:0;max-width:calc(100vw - 20px);max-height:min(38vh,320px);overflow-y:auto;box-sizing:border-box;white-space:normal;overflow-wrap:anywhere;opacity:0;visibility:hidden;pointer-events:none;transform:translateY(6px);transition:opacity .22s ease,transform .22s ease,visibility 0s linear .22s';
  const line=document.createElement('div');line.id='cs-handoff-line';line.classList.add('cs3-notice-caption');line.style.cssText='margin:0;white-space:nowrap;min-width:0;display:flex;align-items:center;gap:5px';
  const lineText=document.createElement('span');lineText.id='cs-handoff-caption';
  line.append(lineText);root.append(line);
  // The fallback notice shares the existing vetted CS3_HANDOFF_NOW command.
  // Never trigger NOW by clicking Pause/Resume/Stop/explicit NOW controls.
  root.addEventListener('click',async ev=>{
   if(!ev.isTrusted||ev.target.closest('button')||root.dataset.csSkipCountdown!=='true'||controlling)return;
   ev.preventDefault();ev.stopPropagation();controlling=true;
   try{const result=await request('CS3_HANDOFF_NOW');if(result?.error)lineText.textContent=result.error;}
   finally{controlling=false;nextAgentPollAt=0;await tick(true)}
  });
  line.tabIndex=0;line.setAttribute('role','button');
  line.addEventListener('keydown',ev=>{
   if(!ev.isTrusted||root.dataset.csSkipCountdown!=='true'||(ev.key!=='Enter'&&ev.key!==' '))return;
   ev.preventDefault();ev.stopPropagation();
   if(!controlling){controlling=true;void (async()=>{try{const result=await request('CS3_HANDOFF_NOW');if(result?.error)lineText.textContent=result.error;}finally{controlling=false;nextAgentPollAt=0;await tick(true)}})()}
  });
  const ui=window.CS3_UNIFIED_NOTICE;
  const controls=ui.actions();
  const buttons=[['pause','PAUSE'],['resume','RESUME'],['stop','STOP'],['now','NOW']];
  for(const [name,action] of buttons){const b=ui.button(name);b.dataset.command=action;
   b.addEventListener('click',async ev=>{if(!ev.isTrusted)return;ev.preventDefault();ev.stopPropagation();if(controlling)return;controlling=true;try{const result=await request('CS3_HANDOFF_'+action);if(result?.error)lineText.textContent=result.error;}finally{controlling=false;nextAgentPollAt=0;await tick(true)}});
   controls.append(b);
  }
  // Same shared pill-button component as Stop / Pause / Continue Now, placed in
  // the same action row, so it can no longer be clipped or styled differently.
  const conflictButton=ui.button('resolve');
  conflictButton.id='cs-handoff-conflict-recover';
  conflictButton.hidden=true;
  conflictButton.addEventListener('click',e=>{
   if(!e.isTrusted||conflictButton.hidden||conflictRecoveryBusy)return;
   e.preventDefault();e.stopPropagation();reviewTargetDraftConflict();
  });
  controls.append(conflictButton);
  root.append(controls);document.documentElement.append(root);showRoot(false);removeDuplicateBubbles();return root;
 }
 function anchorToComposer(){
  if(!root?.isConnected)return false;
  const editor=composer();
  if(!editor){
   if(lastDisplayReason!=='verified-target-composer-remount'){
    showRoot(false);return false;
   }
   // No native composer exists during this transient remount: keep the
   // verified clock on-screen, but do not synthesize any Send control.
   window.CS3_UNIFIED_NOTICE.fit(root,Math.min(430,Math.max(160,innerWidth-20)),Math.min(430,Math.max(160,innerWidth-20)));
   root.style.removeProperty('position-anchor');
   root.style.right='auto';root.style.bottom='auto';
   root.style.left='12px';
   root.style.top=Math.max(8,innerHeight-root.offsetHeight-18)+'px';
   return true;
  }
  const form=editor.closest('form');
  const actions=form?[...form.querySelectorAll('button')]:[];
  // An empty composer has Start Voice; with draft it has Send.
  const action=actions.find(btn=>visible(btn)&&(window.CS3_UI_LABELS?.matchControl?.('send',btn)||window.CS3_UI_LABELS?.matchControl?.('startVoice',btn)))||
    actions.find(btn=>visible(btn)&&btn.getAttribute('data-testid')==='send-button');
  const rect=(action||editor).getBoundingClientRect();
  const formRect=form?.getBoundingClientRect();
  const hostRect=(formRect&&formRect.width>0&&formRect.height>0)?formRect:rect;
  // In a tall native composer, keep the verified 15s clock in the viewport.
  // Anchoring above an offscreen form would otherwise position it outside view.
  if(hostRect.width<=0||hostRect.height<=0){
   if(lastDisplayReason!=='verified-target-countdown'){showRoot(false);return false;}
  }
  const rtl=['he','ar','fa'].includes(window.CS3_I18N?.language);
  root.style.direction=rtl?'rtl':'ltr';
  const viewportMax=Math.max(160,window.innerWidth-20);
  if(lastDisplayReason==='verified-target-countdown'&&
     (hostRect.top<0||hostRect.bottom>innerHeight||hostRect.width<=0||hostRect.height<=0)){
   window.CS3_UNIFIED_NOTICE.fit(root,Math.min(viewportMax,430),Math.min(viewportMax,430));
   const width=root.getBoundingClientRect().width;
   root.style.removeProperty('position-anchor');root.style.right='auto';root.style.bottom='auto';
   root.style.left=Math.max(8,Math.min(innerWidth-width-8,Math.max(8,hostRect.left)))+'px';
   root.style.top=Math.max(8,Math.min(innerHeight-root.offsetHeight-8,innerHeight-root.offsetHeight-18))+'px';
   lastDisplayReason='verified-target-viewport-anchor';return true;
  }
  const badge=document.getElementById('relay-status-badge');
  const badgeRect=badge?.getBoundingClientRect();
  const badgeStyle=badge?.isConnected?getComputedStyle(badge):null;
  const badgeVisible=!!(badgeRect?.width&&badgeRect?.height&&badgeRect.right<innerWidth&&badgeRect.bottom<innerHeight&&
    badgeStyle?.display!=='none'&&badgeStyle?.visibility==='visible'&&Number(badgeStyle?.opacity)>0.5&&
    document.documentElement.getAttribute('data-relay-composer-covered')!=='true');
  const margin=8,gap=8;
  const leftBoundary=Math.max(margin,hostRect.left);
  const rightBoundary=Math.min(window.innerWidth-margin,hostRect.right);
  if(badgeVisible){
   // Identical placement rule for the fallback HANDOFF brown notice.
   const positioned=window.CS3_UNIFIED_NOTICE.besideBadge(root,badgeRect,rightBoundary,
    {gap,margin,anchorName:'--relay-status-pill'});
   if(positioned.ok){lastDisplayReason='beside-visible-badge';return true;}
   // Never hide the ONLY HANDOFF countdown just because the regular badge
   // has insufficient room for a notice. Use the independent form anchor.
  }
  {
   const available=Math.min(viewportMax,Math.max(160,rightBoundary-leftBoundary-16));
   window.CS3_UNIFIED_NOTICE.fit(root,available,available);
   const width=root.getBoundingClientRect().width;
   const left=leftBoundary+8;
   root.style.removeProperty('position-anchor');
   root.style.left=Math.max(margin,Math.min(left,window.innerWidth-width-margin))+'px';
   root.style.right='auto';root.style.bottom='auto';
   root.style.top=Math.max(margin,Math.min(innerHeight-root.offsetHeight-margin,hostRect.top-root.offsetHeight-COMPOSER_GAP_PX))+'px';
   lastDisplayReason='independent-composer-anchor';
  }
  return true;
 }
 let fallbackLastFullRenderAt=0;
 function paintFallbackHandoffClock(){
  const h=lastStatusResponse?.handoff;
  if(stopped||!root?.isConnected||root.style.visibility!=='visible'||
     !h||!['wait-open','wait-send','paused'].includes(h.phase))return;
  const node=root.querySelector('#cs-handoff-caption');
  if(!node)return;
  const lang=window.CS3_I18N;
  const seconds=h.phase==='paused'?Math.max(0,Math.ceil((Number(h.remainingMs)||0)/1000)):
   window.CS3_UNIFIED_NOTICE.secondsUntil(h.phase==='wait-open'?
    Math.max(Number(h.dueAt)||0,Number(h.openNotBefore)||0):Number(h.dueAt)||0);
  const phase=h.phase==='paused'?'handoff-paused':h.phase==='wait-send'?'handoff-send':'handoff-open';
  const message=lang?.formatCountdown?.(phase,seconds)||('HANDOFF · '+seconds+' שנ׳');
  window.CS3_UNIFIED_NOTICE.paintText(node,message);
 }
 function render(h,role){
  if(stopped)return;
  if(!h){if(root)showRoot(false);return}
  // A terminal transfer must NOT leave a status bubble behind. The worker
  // keeps the submitted record for diagnostics; the page overlay is ephemeral.
  if(h.phase==='submitted'||h.phase==='stopped'){dispose();return}
  if(!shouldShowHere(h,role)){
   if(root)showRoot(false);
   removeDuplicateBubbles();
   return;
  }
  // Remember the verified fresh target even while the composer is mounted.
  // The same-document route can change before a remount makes the fallback necessary.
  if(h.phase==='wait-send'&&role==='target')verifiedTargetComposerRemount();
  // The persistent Conversation Relay badge owns the compact, in-row 30s/15s timer.
  // Keep this agent active for HANDOFF writing/sending, but avoid a second
  // floating countdown/card when the badge's timer is available.
  const compact=document.getElementById('relay-handoff-countdown');
  const compactStyle=compact?.isConnected?getComputedStyle(compact):null;
  const compactRect=compact?.getBoundingClientRect();
  // Existence alone is not visibility: the primary owner may be OFF, faded,
  // covered by a modal, or suppressed by the notice arbiter. When hidden,
  // the agent must own the target's 15-second fallback instead of vanishing.
  const primaryBadge=document.getElementById('relay-status-badge');
  const primaryBadgeCss=primaryBadge?.isConnected?getComputedStyle(primaryBadge):null;
  const primaryBadgeRect=primaryBadge?.getBoundingClientRect();
  // A fixed badge can retain positive geometry and computed visibility
  // AFTER a route transition leaves it beyond the viewport. Such a stale
  // primary must not suppress the one working target HANDOFF countdown.
  const onScreen=r=>!!r?.width&&!!r?.height&&
   r.left>=-2&&r.top>=-2&&r.right<=innerWidth+2&&r.bottom<=innerHeight+2;
  const primaryBadgeVisible=onScreen(primaryBadgeRect)&&
   primaryBadgeCss?.visibility==='visible'&&primaryBadgeCss?.display!=='none'&&
   Number(primaryBadgeCss?.opacity)>0.05;
  // A still-rendered compact timer can belong to the *previous* transfer.
  // Only the matching transfer can suppress this agent's verified target clock.
  const compactMatchesTransfer=!!h.transferId&&
   compact?.dataset.cs3TransferId===String(h.transferId);
  const compactIsVisible=compactMatchesTransfer&&primaryBadgeVisible&&!!compact?.isConnected&&onScreen(compactRect)&&
   window.CS3_UNIFIED_NOTICE?.surfaceReachable?.(compact)===true&&
   compactStyle?.display!=='none'&&compactStyle?.visibility==='visible'&&
   Number(compactStyle?.opacity)>0.05&&compact.dataset.cs3Suppressed!=='true'&&
   document.documentElement.getAttribute('data-relay-composer-covered')!=='true';
  if(['wait-foreground','wait-open','wait-send','paused'].includes(h.phase)&&compactIsVisible){
   if(root)showRoot(false);
   return;
  }
  buildUI();if(!root||stopped)return;
  root.dataset.cs3TransferId=String(h.transferId||'');
  // When a failed HANDOFF coexists with a verified delivery failure, let the
  // in-place Retry bubble take this position; retain the failure in the popup.
  const recovery=document.getElementById('relay-countdown');
  if(h.phase==='failed'&&recovery?.dataset.csDeliveryRecovery==='true'&&
     getComputedStyle(recovery).visibility!=='hidden'){
   showRoot(false);return;
  }
  removeDuplicateBubbles();showRoot(true);
  window.CS3_UNIFIED_NOTICE?.requestReconcile?.();
  let message='';
  const seconds=window.CS3_UNIFIED_NOTICE.secondsUntil(h.phase==='wait-open'?Math.max(Number(h.dueAt)||0,Number(h.openNotBefore)||0):Number(h.dueAt)||0);
  const lang=window.CS3_I18N;
  const translate=value=>lang?.t(value)||value;
  const duration=(kind,value)=>lang?.formatCountdown?.(kind,value)||('HANDOFF · '+value+' שנ׳');
  if(h.phase==='wait-foreground')message=h.foregroundWaitReason==='generation-active'?
   (lang?.t('HANDOFF waiting for reply')||'HANDOFF waiting for reply'):
   (lang?.t('HANDOFF verifying source')||'HANDOFF verifying source');
  else if(h.phase==='wait-open')message=duration('handoff-open',seconds);
  else if(h.phase==='wait-send')message=duration('handoff-send',seconds);
  else if(h.phase==='paused')message=duration('handoff-paused',Math.ceil((h.remainingMs||0)/1000));
  else if(h.phase==='opening'||h.phase==='drafting'){
   message=h.phase==='drafting'&&/^native-attachment|^handoff-attachments/.test(h.draftLastError||'')?
    'HANDOFF · verifying attached files...':
    translate('HANDOFF · ממתין לשדה ההקלדה בצ׳אט החדש')+'...';
   // Technical error codes remain available in the popup/DEBUG, not inside
   // a partially translated countdown label.
  }
  else if(h.phase==='sending')message=(h.sendClickAcknowledgedAt&&Date.now()-h.sendClickAcknowledgedAt>120000&&h.sendOutcome!=='verified-ui')?
   'HANDOFF: Previous Send unverified — review; no automatic retry':
   h.sendOutcome==='unverified'||h.sendOutcome==='verifying-ui'?
   'HANDOFF: Send outcome unverified — do not resend; checking destination':
   translate('HANDOFF · שולח פעם אחת...');
  else if(h.phase==='failed')message=translate('HANDOFF failed');
  else if(h.phase==='stopped')message=translate('HANDOFF נעצר לפי בקשתך. הטקסט השמור נשאר זמין');
  else message=translate('Attention needed');
  root.querySelector('#cs-handoff-caption').textContent=message;
  const conflictButton=root.querySelector('#cs-handoff-conflict-recover');
  if(conflictButton){
   conflictButton.hidden=!(role==='target'&&h.phase==='failed'&&isFreshChat()&&
    h.sourceTabId===h.targetTabId&&
    ['composer-already-contains-user-text','prior-handoff-draft-not-proven-safe-to-replace',
     'composer-contains-previous-handoff'].includes(h.draftLastError)&&
    !h.draftReadyAt&&!h.sendAuthorizedAt&&!h.sendingAt&&!h.sentAt);
   conflictButton.disabled=conflictRecoveryBusy;
  }
  const skipAllowed=['wait-open','wait-send'].includes(h.phase);
  root.dataset.csSkipCountdown=skipAllowed?'true':'false';
  root.style.cursor=skipAllowed?'pointer':'default';
  const caption=root.querySelector('#cs-handoff-line');
  caption.tabIndex=skipAllowed?0:-1;
  caption.setAttribute('aria-label',skipAllowed?message+' — '+translate('CONTINUE NOW'):message);
  for(const btn of root.querySelectorAll('button[data-command]')){
   const act=btn.dataset.command;
   btn.hidden=(act==='PAUSE'&&h.phase==='paused')||(act==='RESUME'&&h.phase!=='paused');
   btn.disabled=controlling||(act==='PAUSE'&&!['wait-foreground','wait-open','wait-send'].includes(h.phase))||
    (act==='RESUME'&&h.phase!=='paused')||
    (act==='NOW'&&!['wait-open','wait-send'].includes(h.phase))||
    (act==='STOP'&&['submitted','stopped','sending'].includes(h.phase));
  }
  anchorToComposer();
  // Control text is intentionally stable English for all UI languages.
  window.CS3_I18N?.localizeRoot(root);
 }
 async function tick(force=false){
  if(!validContext()||polling)return;
  // 650ms is for display only. Cached data is never used for authorization,
  // timer transitions, draft placement or clicking Send.
  if(!force&&lastStatusResponse&&Date.now()<nextAgentPollAt){
   paintFallbackHandoffClock();
   if(Date.now()-fallbackLastFullRenderAt>=1100){
    fallbackLastFullRenderAt=Date.now();
    render(lastStatusResponse.handoff||null,lastStatusResponse.tabRole||'other');
   }
   return;
  }
  polling=true;
  try{
   const response=await request(lastAgentPhase==='wait-foreground'?'CS3_HANDOFF_STATUS':'CS3_HANDOFF_TICK');
   if(stopped)return;
   if(response?.ok===true){
    lastStatusResponse=response;
    lastAgentPhase=response.handoff?.phase||null;
    nextAgentPollAt=Date.now()+nextAgentPollDelay(response.handoff);
    render(response.handoff||null,response.tabRole||'other');
   }else{
    // Keep the last visible state through a transient worker failure. Do not
    // invent a new phase or restart any timer; poll again with backoff.
    nextAgentPollAt=Date.now()+1500;
    if(lastStatusResponse)
     render(lastStatusResponse.handoff||null,lastStatusResponse.tabRole||'other');
   }
  }finally{polling=false;syncAgentTimer()}
 }
 const listener=(message,_sender,sendResponse)=>{
  if(message?.type==='CS3_HANDOFF_FINISHED'){
   // Immediate cleanup in the source and destination tabs, even when the
   // worker's normal polling tick has not fired yet.
   sendResponse({ok:true,cleared:true});dispose();return false;
  }
  if(message?.type==='CS3_HANDOFF_AGENT_PING'){sendResponse({ok:true,version:AGENT_VERSION,noticeControlsReady:typeof window.CS3_UNIFIED_NOTICE?.actions==='function'&&typeof window.CS3_UNIFIED_NOTICE?.button==='function'});return false;}
  if(message?.type==='CS3_HANDOFF_AGENT_INSPECT'){const el=composer();const btn=el?.closest('form')?.querySelector((window.CS3_UI_LABELS?.btn?.('send')||'button[aria-label="Send"]')+',button[data-testid="send-button"],button[type="submit"]');sendResponse({ok:true,version:AGENT_VERSION,readyState:document.readyState,path:location.pathname,temporaryChat:/^(true|1|yes)$/i.test(new URLSearchParams(location.search).get('temporary-chat')||''),fresh:isFreshChat(),composerFound:!!el,formFound:!!el?.closest('form'),editorValueLength:value(el).length,sendButtonPresent:!!btn,sendButtonEnabled:!!btn&&!btn.disabled,securityBarrier:securityBarrier(),handoffPhase:lastStatusResponse?.handoff?.phase||null,tabRole:lastStatusResponse?.tabRole||'other',countdownExists:!!root?.isConnected,countdownVisible:root?.style.visibility==='visible',countdownReason:lastDisplayReason});return false;}
  if(message?.type==='CS3_HANDOFF_CONFLICT_SNAPSHOT'){
   (async()=>{
    if(!isFreshChat()||securityBarrier())return {ok:false,error:'target-not-safe'};
    const editor=composer(),form=editor?.closest('form');
    if(!editor||!form||!editor.isConnected||nativeGenerationActive())
     return {ok:false,error:'target-composer-unavailable'};
    const nativeAttachmentPresent=()=>hasNativeComposerAttachment(form);
    if(nativeAttachmentPresent())return {ok:false,error:'target-has-attachment'};
    const body=value(editor);
    if(!body.trim())return {ok:false,error:'target-composer-empty'};
    // Existing user text may be longer than the NEW HANDOFF prompt limit.
    // Save only a bounded, byte-exact reviewed draft; never truncate it.
    if(body.length>65536)return {ok:false,error:'target-draft-too-long'};
    const fingerprint=await draftFingerprint(body);
    const rawFingerprint=await rawDraftFingerprint(body);
    // The user or ChatGPT may attach a file while asynchronous hashing runs.
    // An approval snapshot must not become valid after such a mutation.
    if(!editor.isConnected||editor.closest('form')!==form||
       nativeGenerationActive()||securityBarrier()||!isFreshChat()||
       value(editor)!==body)return {ok:false,error:'target-draft-changed'};
    if(nativeAttachmentPresent())return {ok:false,error:'target-has-attachment'};
    return {ok:true,fingerprint,rawFingerprint,length:body.length,
     kind:looksLikeGeneratedHandoff(body)?'handoff-like':'unverified-text',
     ...(message.includeText===true?{text:body}:{})};
   })().then(sendResponse,e=>sendResponse({ok:false,error:String(e)}));return true;
  }
  if(message?.type==='CS3_HANDOFF_WRITE'){
   writeDraft(message.prompt,message.conversation,message.transferId,message.replaceKnownDraft||null,message.attachment||null,message.sourceMode||null)
    .then(sendResponse,e=>sendResponse({ok:false,error:String(e)}));return true;
  }
  if(message?.type==='CS3_HANDOFF_SEND'){
   submitDraft(message.prompt,message.conversation,message.transferId,message.attachment||null,message.sourceMode||null).then(sendResponse,e=>sendResponse({ok:false,error:String(e)}));return true;
  }
  return undefined;
 };
 // No 10Hz polling of a page with no active HANDOFF. The worker owns
 // deadlines; this timer only refreshes the independent page-side display.
 function agentIntervalRate(){
  if(document.hidden)return 1500;
  const phase=lastStatusResponse?.handoff?.phase;
  return ['wait-open','wait-send','paused','opening','drafting','sending'].includes(phase)?100:1250;
 }
 function agentTimerTick(){
  if(stopped)return;
  if(polling)paintFallbackHandoffClock();else tick().catch(()=>{});
  syncAgentTimer();
 }
 function syncAgentTimer(){
  if(stopped)return;
  const desired=agentIntervalRate();
  if(interval&&desired===intervalRate)return;
  clearInterval(interval);
  intervalRate=desired;
  interval=setInterval(agentTimerTick,desired);
 }
 const onAgentVisibility=()=>syncAgentTimer();
 function dispose(){
  if(stopped)return;
  stopped=true;closeConflictConfirm();clearInterval(interval);document.removeEventListener('visibilitychange',onAgentVisibility);domObserver?.disconnect();domObserver=null;
  document.documentElement.removeAttribute(FALLBACK_VERIFIED_ATTR);
  fallbackVisibilityCSS.remove();
  root?.remove();root=null;
  try{chrome.runtime.onMessage.removeListener(listener)}catch(_e){}
 }
 window.__chatSequelHandoffAgentDispose=dispose;
 // One-time cleanup also removes a stale bubble abandoned by an older build.
 removeDuplicateBubbles();
 domObserver=new MutationObserver(records=>{
  if(stopped)return;
  if(records.some(record=>[...record.addedNodes].some(node=>
   node.nodeType===1&&(node.id===bubbleId||!!node.querySelector?.('[id="'+bubbleId+'"]'))))){
    removeDuplicateBubbles();
  }
 });
 domObserver.observe(document.documentElement,{childList:true,subtree:true});
 chrome.runtime.onMessage.addListener(listener);
 document.addEventListener('visibilitychange',onAgentVisibility);
 syncAgentTimer();
 tick().then(()=>syncAgentTimer()).catch(()=>{});
})();
