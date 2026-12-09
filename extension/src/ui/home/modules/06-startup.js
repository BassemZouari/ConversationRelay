'use strict';
// Start only after the popup modules have defined their dependencies.
(async()=>{
 // Saved HANDOFF backup is independent of this tab's count/status. Never hold
 // the first real state fetch behind a large storage read or formatting task.
 void renderSavedHandoff().catch(()=>{});
 const[t]=await cs3PopupActiveTabQuery();
 if(!t?.url?.startsWith('https://chatgpt.com/')){
  el('tabStatus').textContent=uiText('Open a ChatGPT tab');el('toggleTab').disabled=true;return;
 }
 tabId=t.id;
 // Recover even the last keystroke from a popup that was closed before the
 // debounced full-settings request had time to execute.
 try{await loadPhraseDraft()}catch(e){console.warn('[Conversation Relay] TEXT journal read failed',String(e))}
 // A toolbar popup can take document focus away from ChatGPT without the
 // user selecting a different tab. Keep a short-lived, same-window proof
 // while THIS popup exists; the worker validates source identity afresh.
 try{
  const presence=chrome.runtime.connect({name:'cs3-handoff-popup-presence'});
  const beat=()=>{try{presence.postMessage({tabId:t.id,windowId:t.windowId})}catch(_e){}};
  beat();const heartbeat=setInterval(beat,1000);
  window.addEventListener('pagehide',()=>{clearInterval(heartbeat);try{presence.disconnect()}catch(_e){}},{once:true});
 }catch(_e){}
 // Explicitly check the page badge on every popup open. The popup footer
 // showing this version alone does not prove the page script was upgraded.
 // Keep the ordinary state view responsive while a stale badge is repaired.
 const badgeRepair=request('CS3_BADGE_REFRESH').catch(e=>({ok:false,error:String(e)}));
 await refresh();
 await refreshResumeAt();
 let badgeResult=await badgeRepair;
 // v2.4.54: also treat a badge that is still booting after a repair as transient.
 // v2.4.16.52: right after an update (or while ChatGPT is busy/loading) the page
 // identity probe can time out. That is transient and the badge repair is best-effort,
 // so retry once and, if it still fails for such a reason, log quietly instead of
 // adding a warning to chrome://extensions > Errors. Real errors are still warned.
 const transientBadge=new Set(['document-identity-unavailable','document-not-chatgpt-main-frame','document-route-race','status-badge-or-notice-controls-not-ready-after-boot','badge-document-changed-before-ready','badge-document-changed-during-injection']);
 if(!badgeResult?.ok&&transientBadge.has(badgeResult?.error)){
  await new Promise(resolve=>setTimeout(resolve,1500));
  badgeResult=await request('CS3_BADGE_REFRESH').catch(e=>({ok:false,error:String(e)}));
 }
 if(!badgeResult?.ok)(transientBadge.has(badgeResult?.error)?console.debug:console.warn)('[Conversation Relay] badge update unavailable:',badgeResult?.error);

})().catch(e=>{el('tabStatus').textContent=uiText('Unable to load tab state');feedback(String(e))});

// Update announcement fallback. Chrome does not guarantee action.openPopup()
// on extension updates; the release stays discoverable in the normal popup
// until dismissed. The banner is UI-only: never touches per-tab automation.
(async()=>{
 const prefix='cs3:update-popup:',version=chrome.runtime.getManifest().version;
 const keys=[prefix+'unread',prefix+'lastSeen'];
 const state=await chrome.storage.local.get(keys);
 if(state[prefix+'unread']!==version||state[prefix+'lastSeen']===version)return;
 const host=el('appMain');if(!host)return;
 const notice=document.createElement('section');
 notice.className='cs3-update-release-banner';notice.setAttribute('role','status');
 const title=document.createElement('strong');title.textContent='Conversation Relay · v'+version;
 const whatsNew=document.createElement('button');whatsNew.type='button';
 whatsNew.textContent=uiText('What\'s New');
 const dismiss=document.createElement('button');dismiss.type='button';
 dismiss.textContent='×';dismiss.setAttribute('aria-label',uiText('Close'));
 // The update badge is informational, not a permanent second header.
 // Give users time to read it, then fade/slide it away and collapse its space.
 // Hover/focus suspends automatic dismissal so What's New remains usable.
 let closing=false,autoDismissTimer=null,removeTimer=null;
 const visibleMs=8000,exitMs=460;
 function clearAuto(){if(autoDismissTimer!==null){clearTimeout(autoDismissTimer);autoDismissTimer=null}}
 function scheduleAuto(){
  if(closing)return;
  clearAuto();autoDismissTimer=setTimeout(()=>{void markRead().catch(console.warn)},visibleMs);
 }
 async function markRead(){
  if(closing)return;
  closing=true;clearAuto();
  notice.style.maxHeight=notice.scrollHeight+'px';
  // Start the CSS transition on a later frame so max-height has a start value.
  requestAnimationFrame(()=>{requestAnimationFrame(()=>notice.classList.add('cs3-update-release-banner--leaving'))});
  removeTimer=setTimeout(()=>{notice.remove();removeTimer=null},exitMs);
  const current=await chrome.storage.local.get(prefix+'unread');
  if(current[prefix+'unread']===version){
   await chrome.storage.local.set({[prefix+'lastSeen']:version});
   await chrome.storage.local.remove(prefix+'unread');
  }
 }
 dismiss.addEventListener('click',()=>{void markRead().catch(console.warn)});
 whatsNew.addEventListener('click',()=>{
  el('footerWhatsNew')?.click();
  void markRead().catch(console.warn);
 });
 notice.addEventListener('mouseenter',clearAuto);
 notice.addEventListener('mouseleave',scheduleAuto);
 notice.addEventListener('focusin',clearAuto);
 notice.addEventListener('focusout',()=>{if(!notice.contains(document.activeElement))scheduleAuto()});
 window.addEventListener('pagehide',()=>{clearAuto();if(removeTimer!==null)clearTimeout(removeTimer)},{once:true});
 notice.append(title,whatsNew,dismiss);
 host.querySelector('.top')?.after(notice);
 scheduleAuto();
})().catch(error=>console.warn('[Conversation Relay] update announcement unavailable',error));
