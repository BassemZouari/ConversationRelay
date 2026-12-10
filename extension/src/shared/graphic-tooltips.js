'use strict';
// Conversation Relay graphical tooltips for extension-owned controls only.
// Never changes titles or semantics of ChatGPT's own controls.
(()=>{
 if(window.CS3_GRAPHIC_TOOLTIPS?.revision===2)return;
 // Older revision has no disposer; do not duplicate its live listeners.
 if(window.CS3_GRAPHIC_TOOLTIPS?.version===1&&!window.CS3_GRAPHIC_TOOLTIPS?.dispose)return;
 try{window.CS3_GRAPHIC_TOOLTIPS?.dispose?.()}catch(_e){}
 const STYLE_ID='cs3-graphic-tooltip-style';
 const instances=new Map();
 const STYLE=`
 .cs3-graphic-tooltip{position:fixed;inset:auto;margin:0;z-index:2147483647;box-sizing:border-box;display:flex;align-items:flex-start;gap:9px;
   width:max-content;max-width:min(300px,calc(100vw - 18px));padding:9px 11px;border:1px solid #536779;
   border-radius:10px;background:linear-gradient(180deg,#293440,#1b252f);color:#eef5f8;
   box-shadow:0 12px 32px rgba(0,0,0,.45),inset 0 1px rgba(255,255,255,.06);
   font:500 11px/1.45 system-ui,-apple-system,'Segoe UI',sans-serif;letter-spacing:normal;
   text-align:start;white-space:normal;overflow-wrap:anywhere;direction:auto;pointer-events:none;
   opacity:0;visibility:hidden;transform:translateY(5px) scale(.985);
   transition:opacity 160ms ease,transform 160ms ease,visibility 0s linear 160ms;}
 .cs3-graphic-tooltip.cs3-tip-visible{opacity:1;visibility:visible;transform:translateY(0) scale(1);transition-delay:0s;}
 .cs3-graphic-tooltip-icon{display:flex;align-items:center;justify-content:center;flex:none;
   width:18px;height:18px;border-radius:50%;border:1px solid rgba(114,217,185,.35);
   background:rgba(63,193,154,.12);color:#9be4c8;font:800 11px/1 system-ui,sans-serif;}
 .cs3-graphic-tooltip-text{min-width:0;max-width:260px;unicode-bidi:plaintext;}
 @media(prefers-reduced-motion:reduce){.cs3-graphic-tooltip{transition:none!important;transform:none!important}}
 `;
 function install({mode='popup'}={}){
  if(instances.has(mode))return instances.get(mode);
  // A reload may leave an orphaned visual DOM node with dead listeners.
  document.querySelector('[data-cs3-graphic-tip-owner="'+mode+'"]')?.remove();
  if(!document.getElementById(STYLE_ID)){
   const style=document.createElement('style');style.id=STYLE_ID;style.textContent=STYLE;
   (document.head||document.documentElement).appendChild(style);
  }
  const tip=document.createElement('div');tip.className='cs3-graphic-tooltip';
  tip.id='cs3-graphic-tooltip-'+mode;tip.setAttribute('popover','manual');tip.setAttribute('role','tooltip');tip.setAttribute('aria-hidden','true');tip.dataset.cs3GraphicTipOwner=mode;
  const icon=document.createElement('span');icon.className='cs3-graphic-tooltip-icon';icon.textContent='i';icon.setAttribute('aria-hidden','true');
  const label=document.createElement('span');label.className='cs3-graphic-tooltip-text';
  tip.append(icon,label);(document.body||document.documentElement).appendChild(tip);
  let current=null,originalTitle=null,addedAria=false,originalDescription=null,showTimer=null,hideTimer=null,titleWatch=null;
  const pageScope='[id^="chatsequel-"],[id^="relay-"],#cs3-teacher';
  const scopeOk=node=>mode==='popup'||!!node.closest?.(pageScope);
  const iconOnly=node=>{
   const tag=node.tagName?.toLowerCase();if(!['a','button','summary'].includes(tag))return false;
   const text=(node.textContent||'').trim();
   return !text||text.length<3||!!node.querySelector('svg,img');
  };
  function find(element){
   // The About rating and app cards already show their full labels inline.
   // Keep aria-labels for accessibility without generating redundant hover/focus tooltips.
   if((element?.nodeType===1?element:element?.parentElement)?.closest?.('[data-cs3-no-tooltip]'))return null;
   for(let n=element?.nodeType===1?element:element?.parentElement;n&&n!==document.documentElement;n=n.parentElement){
    if(n===tip||tip.contains(n))return null;
    if(n.hasAttribute?.('data-cs3-no-tooltip'))return null;
    if(!scopeOk(n))continue;
    const title=n.getAttribute?.('title')||'';
    const data=n.getAttribute?.('data-tooltip')||'';
    const aria=n.getAttribute?.('aria-label')||'';
    if(title.trim()||data.trim()||(aria.trim()&&iconOnly(n)))return n;
   }
   return null;
  }
  function measurePosition(){
   if(!current||!current.isConnected)return;
   const r=current.getBoundingClientRect(),vw=window.innerWidth,vh=window.innerHeight;
   if(!r.width||!r.height)return;
   tip.style.left='0px';tip.style.top='0px';
   const w=tip.offsetWidth,h=tip.offsetHeight;
   const x=Math.min(Math.max(8,r.left+r.width/2-w/2),Math.max(8,vw-w-8));
   const above=r.top>=h+12;
   const y=above?r.top-h-9:Math.min(vh-h-8,r.bottom+9);
   tip.style.left=Math.round(x)+'px';tip.style.top=Math.max(8,Math.round(y))+'px';
  }
  function hide(){
   titleWatch?.disconnect();titleWatch=null;
   if(showTimer){clearTimeout(showTimer);showTimer=null}
   tip.classList.remove('cs3-tip-visible');tip.setAttribute('aria-hidden','true');
   if(hideTimer)clearTimeout(hideTimer);
   hideTimer=setTimeout(()=>{if(!current&&tip.matches(':popover-open')){try{tip.hidePopover()}catch(_e){}}},175);
   if(current){
    if(originalTitle!==null)current.setAttribute('title',originalTitle);
    if(addedAria)current.removeAttribute('aria-label');
    if(originalDescription===null)current.removeAttribute('aria-describedby');
    else current.setAttribute('aria-describedby',originalDescription);
   }
   current=null;originalTitle=null;addedAria=false;originalDescription=null;
  }
  function show(target){
   if(!target||target===current)return;
   hide();current=target;
   const t=target.getAttribute('title'),data=target.getAttribute('data-tooltip'),aria=target.getAttribute('aria-label');
   const value=(data||t||aria||'').trim();if(!value){current=null;return}
   // Temporarily suppress native browser tooltips; restore the title on blur/exit.
   if(t!==null){
    originalTitle=t;target.removeAttribute('title');
    // Some badge labels update on each poll. Never let a native tooltip reappear
    // while our graphical tooltip owns the hovered/focused control.
    titleWatch=new MutationObserver(()=>{
     if(current!==target)return;
     const updated=target.getAttribute('title');
     if(updated===null)return;
     originalTitle=updated;
     if(!data){label.textContent=updated;label.dir=/[\u0590-\u08ff]/.test(updated)?'rtl':'auto';measurePosition()}
     target.removeAttribute('title');
    });
    titleWatch.observe(target,{attributes:true,attributeFilter:['title']});
   }
   if(!aria&&iconOnly(target)){target.setAttribute('aria-label',value);addedAria=true;}
   originalDescription=target.getAttribute('aria-describedby');
   target.setAttribute('aria-describedby',[originalDescription,tip.id].filter(Boolean).join(' '));
   label.textContent=value;
   label.dir=/[\u0590-\u08ff]/.test(value)?'rtl':'auto';
   if(hideTimer){clearTimeout(hideTimer);hideTimer=null}
   try{
    // Native Popover places the graphical tooltip above modal <dialog>s.
    if(tip.matches(':popover-open')&&target.closest('dialog[open]'))tip.hidePopover();
    if(!tip.matches(':popover-open'))tip.showPopover();
   }catch(_e){} // Older browsers keep the ordinary fixed-position fallback.
   measurePosition();
   showTimer=setTimeout(()=>{if(current===target){measurePosition();tip.setAttribute('aria-hidden','false');tip.classList.add('cs3-tip-visible')}},110);
  }
  function go(event){const next=find(event.target);if(next)show(next);else if(event.type==='focusin')hide()}
  function out(event){if(!current)return;
   if(event.type==='focusout'&&current.contains(event.relatedTarget))return;
   if(event.type==='pointerout'&&current.contains(event.relatedTarget))return;
   // If focus remains on a control, leave the tooltip visible until blur.
   if(event.type==='pointerout'&&current===document.activeElement)return;
   hide();
  }
  document.addEventListener('pointerover',go,true);
  document.addEventListener('focusin',go,true);
  document.addEventListener('pointerout',out,true);
  document.addEventListener('focusout',out,true);
  const onKey=e=>{if(e.key==='Escape')hide()};
  const onScroll=()=>{if(current){if(current.isConnected)measurePosition();else hide()}};
  const onResize=()=>{if(current)measurePosition()};
  document.addEventListener('keydown',onKey,true);
  window.addEventListener('scroll',onScroll,true);
  window.addEventListener('resize',onResize);
  function dispose(){
   hide();clearTimeout(showTimer);clearTimeout(hideTimer);titleWatch?.disconnect();
   document.removeEventListener('pointerover',go,true);
   document.removeEventListener('focusin',go,true);
   document.removeEventListener('pointerout',out,true);
   document.removeEventListener('focusout',out,true);
   document.removeEventListener('keydown',onKey,true);
   window.removeEventListener('scroll',onScroll,true);
   window.removeEventListener('resize',onResize);
   try{if(tip.matches(':popover-open'))tip.hidePopover()}catch(_e){}
   tip.remove();instances.delete(mode);current=null;
  }
  const control={hide,dispose,get active(){return current},get element(){return tip}};
  instances.set(mode,control);return control;
 }
 function dispose(){
  for(const instance of [...instances.values()])instance.dispose();
  document.getElementById(STYLE_ID)?.remove();
 }
 window.CS3_GRAPHIC_TOOLTIPS={version:1,revision:2,install,dispose};
})();
