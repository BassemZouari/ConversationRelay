'use strict';
// Modelled on the update-opening flow in the user-supplied Prax9 extension.
// Chrome may reject action.openPopup outside a user gesture; never create a tab,
// steal focus or claim a successful opening when the browser rejects it.
const CS3_UPDATE_PREFIX='cs3:update-popup:';
const CS3_UPDATE_RETRY_MS=10*60*1000;
let cs3UpdatePopupOpening=false;
const CS3_UPDATE_STANDALONE_WINDOW=false;
// Prefer the toolbar popup. If Chrome refuses a background-initiated popup,
// open the *same* pages/home.html UI in a small standalone extension window.
// windows.create is not gated by the action popup's user-gesture restriction.
// Keep one update window per version; do not touch chat tabs or automation.
async function cs3OpenStandaloneUpdateWindow(version){
 const key=CS3_UPDATE_PREFIX+'windowId';
 const saved=await chrome.storage.local.get([key,CS3_UPDATE_PREFIX+'windowVersion']);
 if(saved[CS3_UPDATE_PREFIX+'windowVersion']===version&&Number.isInteger(saved[key])){
  try{
   const existing=await chrome.windows.get(saved[key]);
   if(existing?.id===saved[key]){
    await chrome.windows.update(saved[key],{focused:true});
    await chrome.storage.local.set({[CS3_UPDATE_PREFIX+'lastAttempt']:'focused-existing-window'});
    return true;
   }
  }catch(_error){/* Window closed: an update may open a new one. */}
 }
 if(typeof chrome.windows?.create!=='function')return false;
 const popup=await chrome.windows.create({
  url:chrome.runtime.getURL('pages/home.html?updateWindow=1'),type:'popup',
  width:560,height:720,focused:true
 });
 if(!Number.isInteger(popup?.id))return false;
 await chrome.storage.local.set({
  [key]:popup.id,[CS3_UPDATE_PREFIX+'windowVersion']:version,
  [CS3_UPDATE_PREFIX+'lastAttempt']:'opened-standalone-window'
 });
 return true;
}
// v2.4.26: open the REAL toolbar popup, never a separate window. Chrome only honours openPopup() when a
// normal browser window exists and is focused, which is often not yet true right after a reload; so target
// the last-focused NORMAL window explicitly and retry a few times with short pauses.
const CS3_UPDATE_POPUP_ATTEMPTS=4,CS3_UPDATE_POPUP_PAUSE_MS=[1200,2500,5000];
const cs3Sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function cs3OpenToolbarPopupWithRetries(){
 let lastError=null;
 for(let attempt=0;attempt<CS3_UPDATE_POPUP_ATTEMPTS;attempt++){
  try{
   const win=await chrome.windows.getLastFocused({windowTypes:['normal']}).catch(()=>null);
   if(!win||!Number.isInteger(win.id))throw new Error('no-normal-browser-window');
   await chrome.action.openPopup({windowId:win.id});
   return {ok:true,attempt};
  }catch(error){
   lastError=error;
   if(attempt<CS3_UPDATE_POPUP_ATTEMPTS-1)await cs3Sleep(CS3_UPDATE_POPUP_PAUSE_MS[attempt]||5000);
  }
 }
 return {ok:false,error:String(lastError?.message||lastError)};
}
async function cs3TryOpenUpdatePopup(version,retry=false){
 if(cs3UpdatePopupOpening)return false;
 cs3UpdatePopupOpening=true;
 try{
  const storage=await chrome.storage.local.get([
   CS3_UPDATE_PREFIX+'unread',CS3_UPDATE_PREFIX+'lastAttempt',
   CS3_UPDATE_PREFIX+'retryAt',CS3_UPDATE_PREFIX+'retryUsed'
  ]);
  if(storage[CS3_UPDATE_PREFIX+'unread']!==version)return false;
  if(retry&&Date.now()-Number(storage[CS3_UPDATE_PREFIX+'retryAt']||0)>CS3_UPDATE_RETRY_MS)return false;
  let blockedReason='action popup unsupported';
  try{
   const pinned=typeof chrome.action?.getUserSettings==='function'
    ?(await chrome.action.getUserSettings())?.isOnToolbar!==false:true;
   if(!pinned)blockedReason='icon not pinned';
   else if(typeof chrome.action?.openPopup==='function'){
    const opened=await cs3OpenToolbarPopupWithRetries();
    if(opened.ok){
     await chrome.storage.local.set({[CS3_UPDATE_PREFIX+'lastAttempt']:retry?'opened-on-focus':'opened'});
     return true;
    }
    blockedReason=opened.error.slice(0,180);
   }
  }catch(error){blockedReason=String(error?.message||error).slice(0,180);}
  // v2.4.25: the standalone window is OFF by default. Whenever Chrome refused action.openPopup()
  // (no user gesture / no focused window - common right after a reload) it used to open the whole
  // Conversation Relay UI as a separate window. The release notice is shown as a banner inside the normal
  // toolbar popup on the next click instead (see ui/home/modules/06-startup.js).
  try{
   if(CS3_UPDATE_STANDALONE_WINDOW&&await cs3OpenStandaloneUpdateWindow(version))return true;
  }catch(error){
   blockedReason+='; standalone window: '+String(error?.message||error).slice(0,140);
  }
  await chrome.storage.local.set({[CS3_UPDATE_PREFIX+'lastAttempt']:'blocked: '+blockedReason});
  return false;
 }finally{cs3UpdatePopupOpening=false;}
}
chrome.runtime.onInstalled.addListener(details=>{
 if(details?.reason!=='update')return; // Not on initial install or browser startup.
 void (async()=>{
  const version=chrome.runtime.getManifest().version;
  const state=await chrome.storage.local.get(CS3_UPDATE_PREFIX+'lastVersion');
  // A reload with the same manifest version must not repeatedly open the popup.
  if(state[CS3_UPDATE_PREFIX+'lastVersion']===version)return;
  await chrome.storage.local.set({
   [CS3_UPDATE_PREFIX+'lastVersion']:version,
   [CS3_UPDATE_PREFIX+'previousVersion']:details.previousVersion||'',
   [CS3_UPDATE_PREFIX+'unread']:version,
   [CS3_UPDATE_PREFIX+'lastAttempt']:'not-attempted',
   [CS3_UPDATE_PREFIX+'retryAt']:Date.now(),
   [CS3_UPDATE_PREFIX+'retryUsed']:false
  });
  await cs3TryOpenUpdatePopup(version);
 })().catch(error=>log('update popup unavailable',String(error)));
});
// Chrome can lack an eligible foreground window during onInstalled. At most
// one retry on return to a Chrome window during the next ten minutes.
chrome.windows.onFocusChanged.addListener(windowId=>{
 if(windowId===chrome.windows.WINDOW_ID_NONE)return;
 void (async()=>{
  const version=chrome.runtime.getManifest().version;
  const s=await chrome.storage.local.get([
   CS3_UPDATE_PREFIX+'unread',CS3_UPDATE_PREFIX+'lastAttempt',
   CS3_UPDATE_PREFIX+'retryAt',CS3_UPDATE_PREFIX+'retryUsed'
  ]);
  // Retry on each return to a Chrome window for ten minutes, until it opens once (or the banner is read).
  if(s[CS3_UPDATE_PREFIX+'unread']!==version||
     ['opened','opened-on-focus','opened-standalone-window','focused-existing-window'].includes(s[CS3_UPDATE_PREFIX+'lastAttempt'])||
     Date.now()-Number(s[CS3_UPDATE_PREFIX+'retryAt']||0)>CS3_UPDATE_RETRY_MS)return;
  await cs3TryOpenUpdatePopup(version,true);
 })().catch(error=>log('update popup focus retry unavailable',String(error)));
});
