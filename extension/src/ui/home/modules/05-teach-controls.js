'use strict';
// ---- Teach Conversation Relay a button or message (v0.3.116) ------------------------------------
// The user picks a role here, then clicks the real item on the ChatGPT page (label-teacher.js).
// Stored in chrome.storage.local["cs3:userLabels"]; labels.js reads it in every ChatGPT tab.
(()=>{
 const KEY='cs3:userLabels';
 const BANNERS=['limitBanner','deliveryTimeout'];
 const ROLE_ORDER=['retry','startNewChat','limitBanner','deliveryTimeout','stop','send','startVoice','dictate','readAloud','regenerate','copyResponse','copyMessage'];
 const S=()=>{
  const locale=window.CS3_I18N?.language||'en';
  return window.CS3_TEACH_STRINGS?.[locale]||null;
 };
 const status=(text)=>{const n=el('teachStatus');if(n)n.textContent=text||''};
 async function load(){const r=await chrome.storage.local.get(KEY);return Array.isArray(r?.[KEY]?.items)?r[KEY].items:[]}
 async function renderList(){
  const s=S(),ul=el('teachList');if(!ul||!s)return;
  ul.textContent='';
  let items=[];try{items=await load()}catch(_e){}
  if(!items.length){const li=document.createElement('li');li.textContent=s.none;ul.appendChild(li);return}
  items.forEach((it,i)=>{
   const li=document.createElement('li');
   const t=document.createElement('span');t.textContent=uiFormat('{role}: “{text}” ',{role:s.roles[it.key]||it.key,text:it.text});
   const b=document.createElement('button');b.type='button';b.textContent=s.remove;b.style.marginInlineStart='6px';
   b.onclick=async()=>{const cur=await load();cur.splice(i,1);await chrome.storage.local.set({[KEY]:{v:1,items:cur}});status(s.removed);renderList()};
   li.append(t,b);ul.appendChild(li);
  });
 }
 function renderStatic(){
  const s=S();if(!s)return;
  const set=(id,text)=>{const n=el(id);if(n)n.textContent=text};
  set('teachTitle',s.title);set('teachHelp',s.help);set('teachPick',s.pick);set('teachClear',s.clear);
  const sel=el('teachRole');
  if(sel){
   const keep=sel.value;sel.textContent='';sel.setAttribute('aria-label',s.roleAria);
   for(const k of ROLE_ORDER){const o=document.createElement('option');o.value=k;o.textContent=s.roles[k];sel.appendChild(o)}
   if(keep)sel.value=keep;
  }
  renderList();
 }
 async function pick(){
  const s=S();if(!s)return;status('');
  if(!tabId){status(s.needTab);return}
  const role=el('teachRole').value;
  const msg={type:'CS3_TEACH_START',kind:BANNERS.includes(role)?'banner':'button',key:role,ui:{...s.overlay,roles:s.roles}};
  // A tab opened before this version can have other Conversation Relay listeners but no teacher: then
  // sendMessage RESOLVES with undefined (it does not throw). Treat anything but ok:true as
  // "teacher not running here", inject the scripts once, and ask again.
  let identity;
  try{identity=await popupCaptureBoundDocument(tabId)}
  catch(e){status(s.reach+String(e?.message||e));return}
  const send=async()=>{try{return await boundPopupTabMessage(tabId,msg,identity)}catch(_e){return null}};
  let res=await send();
  if(res?.ok!==true){
   try{
    await popupInjectBoundDocument(tabId,identity,
     ['src/shared/i18n/runtime.js','src/shared/chatgpt-ui/labels.js','src/content/label-teacher.js']);
   }catch(e2){status(s.reach+String(e2?.message||e2));return}
   res=await send();
  }
  if(res?.ok===true)window.close();else status(s.reload);
 }
 window.addEventListener('cs3:i18n-ready',renderStatic);
 el('teachPick')?.addEventListener('click',pick);
 el('teachClear')?.addEventListener('click',async()=>{await chrome.storage.local.remove(KEY);status(S().removed);renderList()});
 el('footerDebug')?.addEventListener('click',renderStatic);
 el('language')?.addEventListener('change',()=>setTimeout(renderStatic,80));
 chrome.storage.onChanged.addListener((ch,area)=>{if(area!=='local')return;if(ch[KEY])renderList();if(ch['cs3:uiLanguage'])setTimeout(renderStatic,0)});
 renderStatic();
})();
