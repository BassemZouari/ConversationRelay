'use strict';
// Conversation Relay — "teach a button or message" picker (v0.3.116).
// The user chooses what an item is in the popup, then clicks that item on the ChatGPT page.
// While picking, page clicks are swallowed: NOTHING is clicked, sent or retried. The user sees
// the exact text and confirms before anything is stored. Stored labels only widen label
// matching in labels.js; all existing structural and safety gates stay in force.
(()=>{
 // Re-injection: keep a LIVE instance, but replace one whose extension context was invalidated
 // (extension reloaded/updated while the tab stayed open); its message listener is dead.
 const prev=window.__cs3Teacher;
 const extensionVersion=chrome.runtime.getManifest().version;
 const aliveNow=()=>{try{return !!chrome.runtime?.id}catch(_e){return false}};
 if(prev?.version===2&&prev.extensionVersion===extensionVersion&&prev.alive?.())return;
 try{(prev?.dispose||prev?.stop)?.call(prev)}catch(_e){}
 const USER_KEY='cs3:userLabels',USER_MAX=40,BUTTON_MAX=60,BANNER_MAX=160,CONTAINER_MAX=300;
 const COMPOSER_KEYS=['send','stop','startVoice','dictate'];
 const TOOLBAR_KEYS=['readAloud','regenerate','copyResponse','copyMessage'];
 const BANNER_KEYS={limitBanner:'startNewChat',deliveryTimeout:'retry'};
 const norm=t=>String(t??'').normalize('NFKC').replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g,' ').replace(/\s+/gu,' ').trim();
 const fmt=(s,v)=>Object.entries(v||{}).reduce((o,[k,x])=>o.replaceAll('{'+k+'}',String(x)),String(s));
 const DEFAULT_UI={
  hint:'Click the item to teach. Nothing will be clicked or sent. Esc cancels.',
  cancel:'Cancel',save:'Save',
  confirm:'Save “{text}” as: {role}?',
  confirmBanner:'Save the message “{text}” as: {role}?',
  alsoButton:'Also save its button “{button}” as: {buttonRole}.',
  saved:'Saved. Conversation Relay will recognize it now.',
  notButton:'That is not a button. Click the button itself.',
  noBanner:'Could not find a short message with one button here. Click on the message itself.',
  tooLong:'The text is too long. Pick the short message, not the conversation.',
  badLabel:'This button has no usable label.',
  wrongPlace:'This item is in the wrong place for this role.',
  already:'Conversation Relay already recognizes this.',
  conflict:'This text is already used for a different role.',
  full:'The list is full. Remove an item in the popup first.',
  failed:'Could not save.',
  roles:{}
 };
 let session=null,root=null,hoverEl=null,hoverOutline='';
 const closingRoots=new Set();
 const fadeReduced=window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches||false;
 const teachFadeMs=fadeReduced?0:180;
 function fadeRemove(node){
  if(!node)return;
  node.setAttribute('aria-hidden','true');
  node.style.pointerEvents='none';
  if(!node.isConnected||fadeReduced){node.remove();return}
  closingRoots.add(node);
  node.style.opacity='0';
  node.style.transform='translateX(-50%) translateY(-8px) scale(.985)';
  setTimeout(()=>{node.remove();closingRoots.delete(node)},teachFadeMs+25);
 }

 const L=()=>window.CS3_UI_LABELS;
 const ui=()=>({...DEFAULT_UI,...(session?.ui||{}),roles:{...(session?.ui?.roles||{})}});
 const roleName=key=>ui().roles[key]||key;

 function build(){
  // Avoid duplicate #cs3-teacher nodes if + is clicked during the exit fade.
  for(const old of closingRoots){old.remove();closingRoots.delete(old)}
  root=document.createElement('div');
  root.id='cs3-teacher';root.setAttribute('role','dialog');root.dir='auto';
  root.style.cssText='position:fixed;z-index:2147483647;left:50%;top:12px;transform:translateX(-50%) translateY(-8px) scale(.985);opacity:0;max-width:min(560px,92vw);background:#1d2733;color:#fff;border:2px solid #36c;border-radius:12px;padding:10px 14px;font:14px/1.45 system-ui,sans-serif;box-shadow:0 6px 24px rgba(0,0,0,.45);text-align:start;transition:opacity 180ms ease,transform 180ms cubic-bezier(.2,.7,.2,1);';
  if(fadeReduced)root.style.transition='none';
  document.documentElement.appendChild(root);
  // Commit the hidden first frame before fading in, including on the first open.
  void root.offsetWidth;
  requestAnimationFrame(()=>{if(root&&root.isConnected){root.style.opacity='1';root.style.transform='translateX(-50%) translateY(0) scale(1)'}});
 }
 function render(message,{buttons=[],tone=''}={}){
  if(!root)build();
  root.textContent='';
  const p=document.createElement('div');p.textContent=message;if(tone==='bad')p.style.color='#ffb4a8';
  root.appendChild(p);
  if(buttons.length){
   const row=document.createElement('div');row.style.cssText='margin-top:8px;display:flex;gap:8px;flex-wrap:wrap';
   for(const b of buttons){
    const x=document.createElement('button');x.type='button';x.textContent=b.label;
    x.style.cssText='cursor:pointer;border:1px solid #fff5;background:'+(b.primary?'#2f6fed':'#33404f')+';color:#fff;border-radius:8px;padding:5px 12px;font:inherit';
    x.addEventListener('click',e=>{e.preventDefault();e.stopPropagation();b.onClick()});
    row.appendChild(x);
   }
   root.appendChild(row);
  }
 }
 function clearHover(){if(hoverEl){hoverEl.style.outline=hoverOutline;hoverEl=null}}
 function stop(){
  clearHover();
  for(const [t,f] of listeners)window.removeEventListener(t,f,true);
  listeners.length=0;
  const closing=root;root=null;session=null;fadeRemove(closing);
 }
 const inRoot=e=>!!root&&(e.target===root||root.contains(e.target));
 const swallow=e=>{if(!session||inRoot(e))return;e.preventDefault();e.stopImmediatePropagation()};
 const listeners=[];
 const on=(t,f)=>{window.addEventListener(t,f,true);listeners.push([t,f])};

 function candidate(target){
  if(session.kind==='button')return target?.closest?.('button,[role="button"],a[href]')||null;
  return target?.nodeType===1?target:target?.parentElement||null;
 }
 function labelOf(el){return norm(el.getAttribute?.('aria-label')||el.getAttribute?.('title')||el.innerText||el.textContent)}
 function placeProblem(el,key){
  const inForm=!!el.closest('form'),inNav=!!el.closest('nav,aside');
  if(COMPOSER_KEYS.includes(key))return inForm?null:'wrongPlace';
  if(TOOLBAR_KEYS.includes(key))return (inForm||inNav)?'wrongPlace':null;
  // Notification buttons (Retry, Start new chat): ChatGPT may render the banner INSIDE the composer
  // form, so "not in a form" is the wrong test. They sit alone, with a message, in a small container.
  if(key==='retry'||key==='startNewChat'){const hit=findBanner(el.parentElement);return hit&&hit.button===el?null:'wrongPlace'}
  return 'wrongPlace';
 }
 function findBanner(start){
  let el=start;
  for(let i=0;el&&i<7;i++,el=el.parentElement){
   if(el===document.body||el===document.documentElement)break;
   if(el.querySelector('form,textarea,[contenteditable="true"]'))continue;
   const btns=el.querySelectorAll('button,[role="button"]');
   if(btns.length!==1)continue;
   const full=norm(el.innerText),label=labelOf(btns[0]);
   if(!label||full.length>CONTAINER_MAX)continue;
   const text=norm(full.endsWith(label)?full.slice(0,-label.length):full.replace(label,' '));
   if(text.length>=15)return {el,text,button:btns[0],label};
  }
  return null;
 }
 function showError(code){const u=ui();render(u[code]||u.failed,{tone:'bad',buttons:[{label:u.cancel,onClick:stop}]});}

 function handlePick(target){
  const u=ui(),key=session.key,api=L();
  if(session.kind==='button'){
   const el=candidate(target);
   if(!el)return render(u.notButton,{tone:'bad',buttons:[{label:u.cancel,onClick:stop}]});
   const label=labelOf(el);
   if(!label||label.length>BUTTON_MAX)return showError('badLabel');
   const bad=placeProblem(el,key);if(bad)return showError(bad);
   const known=api?.knownKeys?.(label)||[];
   if(known.includes(key))return showError('already');
   if(known.length)return showError('conflict');
   return confirm(fmt(u.confirm,{text:label,role:roleName(key)}),[{type:'button',key,text:label}]);
  }
  const hit=findBanner(candidate(target));
  if(!hit)return showError('noBanner');
  if(hit.text.length>BANNER_MAX)return showError('tooLong');
  const items=[],btnKey=BANNER_KEYS[key];
  const textKnown=key==='limitBanner'?api?.isLimitText?.(hit.text):api?.errorKind?.(hit.text)==='delivery-timeout';
  if(!textKnown)items.push({type:'banner',key,text:hit.text});
  let extra='';
  if(btnKey&&hit.label.length<=BUTTON_MAX&&!placeProblem(hit.button,btnKey)){
   const known=api?.knownKeys?.(hit.label)||[];
   if(!known.length){items.push({type:'button',key:btnKey,text:hit.label});extra=' '+fmt(u.alsoButton,{button:hit.label,buttonRole:roleName(btnKey)})}
  }
  if(!items.length)return showError('already');
  return confirm(fmt(u.confirmBanner,{text:hit.text,role:roleName(key)})+extra,items);
 }
 function confirm(message,items){
  const u=ui();session.stage='confirm';clearHover();
  render(message,{buttons:[
   {label:u.save,primary:true,onClick:()=>save(items)},
   {label:u.cancel,onClick:stop}]});
 }
 async function save(items){
  const u=ui();
  try{
   const r=await chrome.storage.local.get(USER_KEY);
   const cur=Array.isArray(r?.[USER_KEY]?.items)?r[USER_KEY].items:[];
   const merged=[...cur];
   for(const it of items){
    const id=it.type+'|'+it.key+'|'+norm(it.text).toLowerCase();
    if(!merged.some(x=>x.type+'|'+x.key+'|'+norm(x.text).toLowerCase()===id))merged.push({...it,at:Date.now()});
   }
   if(merged.length>USER_MAX)return showError('full');
   await chrome.storage.local.set({[USER_KEY]:{v:1,items:merged}});
   render(u.saved);session.stage='done';
   setTimeout(()=>{if(session?.stage==='done')stop()},2200);
  }catch(_e){showError('failed')}
 }
 // ---- In-page entry: the small button next to the status badge opens this menu ----
 const BANNER_ROLES=['limitBanner','deliveryTimeout'];
 const strings=()=>{const all=window.CS3_TEACH_STRINGS;if(!all)return null;
  const locale=window.CS3_I18N?.language||'en';return all[locale]||all.en};
 function openMenu(){
  const s=strings(),all=window.CS3_TEACH_STRINGS;if(!s||!all)return false;
  stop();
  session={kind:'menu',key:'',ui:{},stage:'menu'};
  build();
  const rtl=['he','ar','fa'].includes(window.CS3_I18N?.language);root.dir=rtl?'rtl':'ltr';
  root.textContent='';
  const title=document.createElement('strong');title.textContent=s.title;
  const help=document.createElement('div');help.textContent=s.help;help.style.cssText='margin:4px 0 8px;font-size:12px;opacity:.85';
  const sel=document.createElement('select');sel.setAttribute('aria-label',s.roleAria);
  sel.style.cssText='width:100%;box-sizing:border-box;padding:6px 8px;border-radius:8px;border:1px solid #fff5;background:#33404f;color:#fff;font:inherit';
  for(const k of all.order){const o=document.createElement('option');o.value=k;o.textContent=s.roles[k]||k;sel.appendChild(o)}
  const row=document.createElement('div');row.style.cssText='margin-top:8px;display:flex;gap:8px;flex-wrap:wrap';
  const mk=(label,primary,fn)=>{const b=document.createElement('button');b.type='button';b.textContent=label;
   b.style.cssText='cursor:pointer;border:1px solid #fff5;background:'+(primary?'#2f6fed':'#33404f')+';color:#fff;border-radius:8px;padding:5px 12px;font:inherit';
   b.addEventListener('click',e=>{e.preventDefault();e.stopPropagation();fn()});return b};
  row.append(mk(s.pick,true,()=>{const role=sel.value;
   start({kind:BANNER_ROLES.includes(role)?'banner':'button',key:role,ui:{...s.overlay,roles:s.roles}})}),mk(s.overlay.cancel,false,stop));
  root.append(title,help,sel,row);
  on('keydown',e=>{if(e.key==='Escape'&&session?.stage==='menu'){e.preventDefault();e.stopImmediatePropagation();stop()}});
  return true;
 }
 function start(msg){
  stop();
  const kind=msg?.kind==='banner'?'banner':'button',key=String(msg?.key||'');
  const allowed=kind==='button'?L()?.userButtonKeys:L()?.userBannerKeys;
  if(!Array.isArray(allowed)||!allowed.includes(key))return false;
  session={kind,key,ui:msg.ui&&typeof msg.ui==='object'?msg.ui:{},stage:'pick'};
  render(ui().hint,{buttons:[{label:ui().cancel,onClick:stop}]});
  on('click',e=>{
   if(!session||inRoot(e))return;
   e.preventDefault();e.stopImmediatePropagation();
   if(session.stage==='pick')handlePick(e.target);
  });
  for(const t of ['mousedown','mouseup','pointerdown','pointerup','auxclick','dblclick','contextmenu','submit'])on(t,swallow);
  on('mouseover',e=>{
   if(!session||session.stage!=='pick'||inRoot(e))return;
   const c=candidate(e.target);if(c===hoverEl)return;
   clearHover();if(c&&c.style){hoverEl=c;hoverOutline=c.style.outline;c.style.outline='2px solid #36c'}
  });
  on('keydown',e=>{if(e.key==='Escape'&&session){e.preventDefault();e.stopImmediatePropagation();stop()}});
  return true;
 }
 const onMessage=(msg,_sender,reply)=>{
  if(msg?.type!=='CS3_TEACH_START'&&msg?.type!=='CS3_TEACH_CANCEL')return;
  if(Object.hasOwn(msg,'pageConversation')){
   const active=(/^\/c\/([0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})(?:\/|$)/i.exec(location.pathname)||[])[1]?.toLowerCase()||null;
   if(msg.pageConversation!==active){reply({ok:false,error:'stale-popup-conversation'});return}
  }
  if(msg.type==='CS3_TEACH_START'){reply({ok:start(msg)});return}
  stop();reply({ok:true});
 };
 try{chrome.runtime.onMessage.addListener(onMessage)}catch(_e){}
 function dispose(){
  stop();
  try{chrome.runtime.onMessage.removeListener(onMessage)}catch(_e){}
  if(window.__cs3Teacher?.dispose===dispose)delete window.__cs3Teacher;
 }
 window.__cs3Teacher={version:2,extensionVersion,alive:aliveNow,stop,dispose,openMenu,_start:start,_roles:{COMPOSER_KEYS,TOOLBAR_KEYS}};
})();
