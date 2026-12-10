'use strict';
// Per-page badge layout helpers, independent from send/claim authorization.
(()=>{
 window.__CS3BadgeFactories=window.__CS3BadgeFactories||Object.create(null);
 window.__CS3BadgeFactories.composer=({composerEditorSelector,foreignComposerSelector,
 controlVisible,composerInForeground})=>{
 function nativeComposerPopupOpen(form){
  if(!form?.isConnected)return false;
  const composerRect=form.getBoundingClientRect();
  // When the composer itself owns an expanded menu trigger, that is stronger
  // evidence than the particular DOM implementation of ChatGPT's portal.
  for(const trigger of form.querySelectorAll(
   'button[aria-expanded="true"],button[data-state="open"][aria-haspopup],'+
   '[role="button"][aria-expanded="true"],button[aria-haspopup][data-state="open"]')){
   if(trigger.closest('[id^="chatsequel-"],[id^="relay-"],#cs3-teacher'))continue;
   const rect=trigger.getBoundingClientRect(),style=getComputedStyle(trigger);
   if(rect.width>1&&rect.height>1&&style.display!=='none'&&style.visibility!=='hidden')return true;
  }
  // On some ChatGPT versions the trigger never exposes aria-expanded; the
  // visible portal does. Require the popup to intersect the composer vicinity
  // rather than treating menus elsewhere in the conversation as blockers.
  const popupSelectors='[role="menu"],[role="listbox"],[data-radix-popper-content-wrapper],'+
   '[data-slot="dropdown-menu-content"],[data-testid*="composer-menu"],'+
   '[data-testid*="attachment-menu"]';
  for(const popup of document.querySelectorAll(popupSelectors)){
   if(popup.closest('[id^="chatsequel-"],[id^="relay-"],#cs3-teacher'))continue;
   const rect=popup.getBoundingClientRect();
   if(rect.width<90||rect.height<45||rect.bottom<composerRect.top-28||
      rect.top>composerRect.bottom+24||rect.right<composerRect.left-32||
      rect.left>composerRect.right+32)continue;
   const style=getComputedStyle(popup);
   if(style.display==='none'||style.visibility==='hidden'||Number(style.opacity)===0||
      popup.getAttribute('aria-hidden')==='true'||popup.closest('[inert]'))continue;
   return true;
  }
  return false;
 }
 function verifiedComposer(){
  const options=[];
  for(const el of document.querySelectorAll(composerEditorSelector)){
   if(!el.isConnected||el.closest(foreignComposerSelector)||el.disabled||el.readOnly)continue;
   if(!el.matches('textarea')&&!el.isContentEditable)continue;
   const r=el.getBoundingClientRect(),style=getComputedStyle(el);
   if(r.width<60||r.height<12||style.visibility==='hidden'||style.display==='none')continue;
   const form=el.closest('form');
   // Reject unrelated input surfaces (Writing Blocks, search, modal dialogs),
   // even when their layout resembles the composer.
   if(!form||form.closest(foreignComposerSelector))continue;
   const fr=form.getBoundingClientRect();
   if(fr.width<180||fr.height<30||fr.height>360||fr.bottom<innerHeight*.53||
      fr.top>innerHeight||fr.right<0||fr.left>innerWidth)continue;
   const controls=[...form.querySelectorAll('button')].filter(controlVisible);
   const composerActions=controls.filter(button=>
    !button.closest(foreignComposerSelector)&&(
     button.matches('[data-testid="send-button"],[data-testid="stop-button"],[type="submit"]')||
     ['send','stop','startVoice','dictate'].some(key=>
       window.CS3_UI_LABELS?.matchControl?.(key,button)===true)));
   if(!composerActions.length)continue;
   // A genuine form should contain the editor and a composer action in the
   // same compact visual region, never the entire conversation transcript.
   if(!composerActions.some(button=>{
    const br=button.getBoundingClientRect();
    return Math.abs(br.bottom-r.bottom)<170&&
      br.left>=fr.left-15&&br.right<=fr.right+15;
   }))continue;
   if(!composerInForeground(el,form))continue;
   const explicit=el.id==='prompt-textarea'||el.matches('[data-testid="prompt-textarea"]');
   const rank=(explicit?1000:0)+(el.matches('[role="textbox"]')?100:0)+
     (el.isContentEditable?20:0)+(fr.bottom/Math.max(1,innerHeight));
   options.push({form,rect:fr,controls,rank});
  }
  options.sort((a,b)=>b.rank-a.rank);
  return options[0]||null;
 }
 return {nativeComposerPopupOpen,verifiedComposer};
 };
})();
