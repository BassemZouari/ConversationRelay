(()=>{
 'use strict';
 // Dispose the previous page-side arbiter before any reinjection.
 try{window.CS3_UNIFIED_NOTICE?.dispose?.()}catch(_e){}
 // Shared controls: all countdown/ HANDOFF views use the same icons, labels
 // and horizontal CSS instead of maintaining divergent local button markup.
 const definitions={
  stop:['⏹','Stop'],pause:['⏸','Pause'],resume:['▶','Resume'],now:['⏭','Continue Now'],
  resolve:['💾','Save existing draft & continue']
 };
 function button(action,handler){
  const el=document.createElement('button');el.type='button';
  el.className='cs3-notice-btn';el.dataset.action=action;
  setAction(el,action);
  if(handler)el.addEventListener('click',handler);
  return el;
 }
 function setAction(el,action){
  const [icon,label]=definitions[action]||definitions.now;
  // The on-page notice controls must use the SAME selected language as the
  // popup. Refreshing an already-mounted button must update its accessible
  // label as well as visible text (even if its action did not change).
  const key=action==='now'?'Continue Now':label;
  const translated=window.CS3_I18N?.t(key)||label;
  if(el.dataset.action===action&&el.childElementCount===2&&
     el.lastElementChild?.textContent===translated&&
     el.getAttribute('aria-label')===translated)return;
  el.dataset.action=action;
  el.replaceChildren();
  const i=document.createElement('span');i.className='cs3-notice-btn-icon';i.setAttribute('aria-hidden','true');i.textContent=icon;
  const t=document.createElement('span');t.textContent=translated;
  el.append(i,t);el.setAttribute('aria-label',translated);el.removeAttribute('title');
 }
 // The background worker owns the deadline. UI updates use the same
 // absolute deadline without polling the worker for every visible tick.
 function secondsUntil(dueAt, now=Date.now()){
  const remaining=Number(dueAt)-now;
  return Number.isFinite(remaining)?Math.max(0,Math.ceil(remaining/1000)):0;
 }
 function tenthsUntil(dueAt, now=Date.now()){
  const remaining=Number(dueAt)-now;
  return Number.isFinite(remaining)?(Math.max(0,Math.ceil(remaining/100))/10).toFixed(1):'0.0';
 }
 // Mutate an existing text node rather than replacing its child each second.
 // This prevents our timer from creating spurious childList layout events.
 function paintText(el,text){
  if(!el)return false;
  if(el.textContent===text)return false;
  if(el.childNodes.length===1&&el.firstChild.nodeType===Node.TEXT_NODE)
   el.firstChild.nodeValue=text;
  else el.textContent=text;
  return true;
 }
 function actions(){const el=document.createElement('div');el.className='cs3-notice-actions';return el;}
 function visible(el,on){el.hidden=!on;}
 // Every notice is a one-row peer of the status badge. A long caption
 // ellipsizes; it must NEVER turn the notice into a second row or extend
 // below the status badge. Controls take priority over explanatory text.
 const textCanvas=document.createElement('canvas');
 const textContext=textCanvas.getContext('2d');
 const actionWidths=new WeakMap();
 function fit(pill,inlineAvailable,_unusedAvailable){
  const caption=pill?.querySelector('.cs3-notice-caption');
  const controls=pill?.querySelector('.cs3-notice-actions');
  if(!pill||!caption||!controls)return {stacked:false,width:0};
  const available=Math.max(0,Math.floor(inlineAvailable));
  pill.classList.remove('cs3-notice-two-line');
  const captionStyle=getComputedStyle(caption);
  const captionText=String(caption.textContent||'');
  let captionWidth=caption.scrollWidth;
  if(textContext){
   textContext.font=captionStyle.font||'700 13px system-ui';
   captionWidth=Math.ceil(textContext.measureText(captionText).width)+8;
  }
  const buttons=[...controls.children].filter(el=>!el.hidden&&getComputedStyle(el).display!=='none');
  const gap=parseFloat(getComputedStyle(controls).columnGap)||4;
  // Reuse measurements across countdown ticks. Changing the button label
  // (Pause -> Resume), viewport width or browser zoom invalidates this cache.
  const key=buttons.map(b=>b.dataset.action+':'+b.textContent).join('|')+';'+
   innerWidth+';'+devicePixelRatio+';'+gap;
  let measured=actionWidths.get(controls);
  if(!measured||measured.key!==key){
   const buttonWidth=()=>buttons.reduce((sum,el)=>sum+Math.ceil(el.getBoundingClientRect().width),0)+
    Math.max(0,buttons.length-1)*gap;
   pill.classList.remove('cs3-notice-icon-actions');
   const full=buttonWidth();
   pill.classList.add('cs3-notice-icon-actions');
   const icons=buttonWidth();
   measured={key,full,icons};actionWidths.set(controls,measured);
  }
  const compact=available<measured.full+(captionText?64:0)+32;
  pill.classList.toggle('cs3-notice-icon-actions',compact);
  const controlsWidth=compact?measured.icons:measured.full;
  const required=Math.ceil(captionWidth+controlsWidth+38);
  const width=Math.min(available,Math.max(controlsWidth+24,required));
  pill.style.width=Math.max(0,width)+'px';
  const badge=document.getElementById('chatsequel-status-badge');
  const badgeHeight=badge?.getBoundingClientRect().height||30;
  pill.style.setProperty('--cs3-badge-height',badgeHeight+'px');
  return {stacked:false,width:Math.max(0,width),required,controlsWidth,
   compact:pill.classList.contains('cs3-notice-icon-actions')};
 }
 // Center pills precisely against the *middle* of the status badge, not
 // its top edge. Leave equal inner margins at each side of the composer.
 // A small difference in borders/line-height otherwise shows as a 2-4px drift.
 function badgeCenteredTop(pill,badgeRect){
  const h=pill.getBoundingClientRect().height||badgeRect.height;
  return badgeRect.top+(badgeRect.height-h)/2;
 }
 function besideBadge(pill,badgeRect,rightLimit,{gap=8,margin=8,anchorName=''}={}){
  const end=Math.min(window.innerWidth-margin,Number.isFinite(rightLimit)?rightLimit-6:window.innerWidth-margin);
  const left=badgeRect.right+gap;
  const available=Math.max(0,Math.floor(end-left));
  if(available<24)return {ok:false,stacked:false,width:0};
  const layout=fit(pill,available,available);
  if(!layout.width||layout.controlsWidth+14>available)return {ok:false,stacked:false,width:0};
  pill.style.removeProperty('position-anchor');
  pill.style.right='auto';pill.style.bottom='auto';
  const alignedTop=badgeCenteredTop(pill,badgeRect);
  pill.style.left=left+'px';pill.style.top=alignedTop+'px';
  // The badge's visual center is the one vertical anchor, including if the
  // notice's rendered height differs slightly from the 30px badge.
  if(anchorName&&window.CSS?.supports?.('position-anchor: '+anchorName)&&
     window.CSS?.supports?.('top: anchor(top)')){
   pill.style.setProperty('position-anchor',anchorName);
   pill.style.left='calc(anchor(right) + '+gap+'px)';
   pill.style.top='calc(anchor(top) + '+(alignedTop-badgeRect.top)+'px)';
   const actual=pill.getBoundingClientRect();
   if(Math.abs(actual.left-left)>2||Math.abs(actual.top-alignedTop)>2){
    pill.style.removeProperty('position-anchor');
    pill.style.left=left+'px';pill.style.top=alignedTop+'px';pill.style.right='auto';
   }
  }
  return {ok:true,stacked:false,width:layout.width,left,top:alignedTop};
 }

 // Presentation-only arbiter for the extension's independently rendered pills.
 // Never changes HANDOFF, pending Send, retry, timer or authorization state.
 const noticeIds={compact:'chatsequel-handoff-countdown',fallback:'chatsequel-handoff-automatic',
  continuation:'chatsequel-countdown',resumeAt:'chatsequel-resume-at-countdown',blocker:'chatsequel-pause-notice',
  prior:'chatsequel-prior-handoff-notice'};
 let reconcileFrame=0;
 function intendedVisible(el){
  return !!el?.isConnected && el.style.visibility==='visible' && el.style.display!=='none' &&
   el.style.opacity!=='0' && !el.hidden;
 }
 // A pill can have valid geometry and computed visibility while a native
 // ChatGPT layer physically covers it. Require an unobstructed hit at one
 // of three interior points before allowing it to suppress a fallback.
 // This is a read-only display probe; it never authorizes an action.
 function surfaceReachable(el){
  if(!el?.isConnected||typeof document.elementFromPoint!=='function')return false;
  const r=el.getBoundingClientRect();
  if(!r.width||!r.height)return false;
  for(const fraction of [0.2,0.5,0.8]){
   const x=r.left+r.width*fraction,y=r.top+r.height/2;
   if(x<0||y<0||x>=innerWidth||y>=innerHeight)continue;
   const hit=document.elementFromPoint(x,y);
   if(hit&&(hit===el||el.contains(hit)))return true;
  }
  return false;
 }
 function suppress(el,on){
  if(!el)return;
  if(on)el.setAttribute('data-cs3-suppressed','true');
  else el.removeAttribute('data-cs3-suppressed');
 }
 // A HANDOFF plus its real, independently actionable Send recovery may both
 // be relevant. Share the available horizontal space instead of reusing the
 // same absolute (left,top) as two independent renderers do.
 function placePair(first,second){
  const badge=document.getElementById('chatsequel-status-badge');
  if(!intendedVisible(badge))return false;
  const b=badge.getBoundingClientRect();
  if(!b.width||!b.height)return false;
  const form=document.querySelector('#prompt-textarea')?.closest('form');
  const formEnd=form?.getBoundingClientRect().right;
  const margin=8,gap=8,left=b.right+gap;
  const end=Math.min(innerWidth-margin,Number.isFinite(formEnd)&&formEnd>left?formEnd-6:innerWidth-margin);
  const available=Math.floor(end-left-gap);
  if(available<80)return false;
  const a=fit(first,available,available),c=fit(second,available,available);
  const minA=Math.max(145,a.controlsWidth+24),minC=Math.max(145,c.controlsWidth+24);
  if(available<minA+minC)return false;
  const desiredA=Math.max(minA,Math.min(a.required,available));
  const desiredC=Math.max(minC,Math.min(c.required,available));
  let widthA=desiredA,widthC=desiredC;
  if(desiredA+desiredC>available){
   widthA=Math.max(minA,Math.min(available-minC,
    Math.round(available*desiredA/(desiredA+desiredC))));
   widthC=available-widthA;
  }
  fit(first,widthA,widthA);fit(second,widthC,widthC);
  for(const [el,x] of [[first,left],[second,left+widthA+gap]]){
   el.style.removeProperty('position-anchor');
   el.style.right='auto';el.style.bottom='auto';
   el.style.left=x+'px';el.style.top=badgeCenteredTop(el,b)+'px';
  }
  return true;
 }
 let lastNoticeLayout={active:[],suppressed:[],paired:false};
 function reconcile(){
  reconcileFrame=0;
  const nodes=Object.fromEntries(Object.entries(noticeIds).map(([key,id])=>[key,document.getElementById(id)]));
  const wanted=Object.fromEntries(Object.entries(nodes).map(([key,el])=>[key,intendedVisible(el)]));
  // A badge may still be in the DOM with inline visibility/opacity of 1 while
  // the composer-cover rule hides it via !important CSS. In that case its
  // compact HANDOFF countdown is NOT visible: do not suppress the independent
  // target countdown just because the stale primary node exists.
  // If the two independent renderers disagree about the current transfer,
  // the compact one is stale; never let it suppress the active fallback.
  if(wanted.compact&&wanted.fallback&&
     nodes.compact?.dataset.cs3TransferId!==nodes.fallback?.dataset.cs3TransferId)
   wanted.compact=false;
  if(wanted.compact){
   const badge=document.getElementById('chatsequel-status-badge');
   // Examine the primary as it would look without OUR own arbitration flag.
   // Otherwise yesterday's suppressed state would prevent it from ever
   // becoming primary again. CSS hidden by another mechanism is not ignored.
   const compact=nodes.compact;
   const suppressed=compact.hasAttribute('data-cs3-suppressed');
   if(suppressed)compact.removeAttribute('data-cs3-suppressed');
   const css=badge?.isConnected?getComputedStyle(badge):null;
   const rect=badge?.getBoundingClientRect();
   const pillCss=getComputedStyle(compact);
   const pillRect=compact.getBoundingClientRect();
   const onScreen=r=>!!r?.width&&!!r?.height&&r.left>=-2&&r.top>=-2&&
    r.right<=innerWidth+2&&r.bottom<=innerHeight+2;
   if(!onScreen(rect)||!onScreen(pillRect)||css?.visibility!=='visible'||
      css?.display==='none'||Number(css?.opacity)<0.05||
      pillCss.visibility!=='visible'||pillCss.display==='none'||
      Number(pillCss.opacity)<0.05||
      !surfaceReachable(compact)||
      document.documentElement.getAttribute('data-chatsequel-composer-covered')==='true')
    wanted.compact=false;
   if(suppressed)compact.setAttribute('data-cs3-suppressed','true');
  }
  const primaryHandoff=wanted.compact?'compact':wanted.fallback?'fallback':null;
  const retry=wanted.continuation&&nodes.continuation?.dataset.csDeliveryRecovery==='true';
  const strongBlocker=wanted.blocker&&['security','paused','attachment','worker-unavailable']
   .includes(nodes.blocker?.dataset.noticeState);
  let primary=null,secondary=null;
  if(primaryHandoff){primary=primaryHandoff;if(retry)secondary='continuation';}
  else if(strongBlocker){primary='blocker';if(retry)secondary='continuation';}
  else if(wanted.continuation)primary='continuation';
  else if(wanted.resumeAt)primary='resumeAt';
  else if(wanted.blocker)primary='blocker';
  else if(wanted.prior)primary='prior';
  const keep=new Set([primary,secondary].filter(Boolean));
  for(const [key,node] of Object.entries(nodes))suppress(node,wanted[key]&&!keep.has(key));
  let paired=false;
  if(primary&&secondary){
   paired=placePair(nodes[primary],nodes[secondary]);
   if(!paired){
    // Never stack a second notice over the first or obscure its buttons.
    // The separate recovery remains available from the existing popup.
    suppress(nodes[secondary],true);keep.delete(secondary);
   }
  }
  // Restore full-width layout immediately when a previously paired notice
  // becomes the only relevant message; never leave a half-width stale pill.
  if(lastNoticeLayout.paired&&!paired&&primary&&primary!=='prior'){
   const badge=document.getElementById('chatsequel-status-badge');
   if(intendedVisible(badge)){
    const b=badge.getBoundingClientRect();
    const formEnd=document.querySelector('#prompt-textarea')?.closest('form')?.getBoundingClientRect().right;
    besideBadge(nodes[primary],b,Number.isFinite(formEnd)?formEnd:innerWidth-8,
     {anchorName:'--chatsequel-status-pill'});
   }
  }
  lastNoticeLayout={active:[...keep],suppressed:Object.keys(wanted).filter(k=>wanted[k]&&!keep.has(k)),paired};
 }
 function requestReconcile(){
  if(!disposed&&!reconcileFrame)reconcileFrame=requestAnimationFrame(reconcile);
 }
 function noticeLayoutDebug(){return {...lastNoticeLayout};}

 // Locale changes can happen while ChatGPT remains open. Update only our
 // extension-owned controls; never walk or edit ChatGPT's conversation text.
 let disposed=false;
 const onLanguageChange=(changes,area)=>{
  if(disposed||area!=='local'||!changes['cs3:uiLanguage'])return;
  const next=changes['cs3:uiLanguage'].newValue||'en';
  window.CS3_I18N?.setLanguage(next);
  for(const node of document.querySelectorAll('.cs3-notice-btn[data-action]'))
   setAction(node,node.dataset.action);
  requestReconcile();
 };
 const onI18nReady=()=>{
  if(disposed)return;
  for(const node of document.querySelectorAll('.cs3-notice-btn[data-action]'))
   setAction(node,node.dataset.action);
  requestReconcile();
 };
 function dispose(){
  if(disposed)return;
  disposed=true;
  if(reconcileFrame)cancelAnimationFrame(reconcileFrame);
  reconcileFrame=0;
  try{chrome.storage.onChanged?.removeListener(onLanguageChange)}catch(_e){}
  window.removeEventListener('cs3:i18n-ready',onI18nReady);
  for(const id of Object.values(noticeIds)){
   const node=document.getElementById(id);
   node?.removeAttribute('data-cs3-suppressed');
  }
  if(window.CS3_UNIFIED_NOTICE===api)delete window.CS3_UNIFIED_NOTICE;
 }
 try{chrome.storage.onChanged?.addListener(onLanguageChange)}catch(_e){}
 window.addEventListener('cs3:i18n-ready',onI18nReady);
 const api={button,setAction,actions,visible,fit,besideBadge,secondsUntil,tenthsUntil,paintText,surfaceReachable,requestReconcile,noticeLayoutDebug,dispose};
 window.CS3_UNIFIED_NOTICE=api;
})();
