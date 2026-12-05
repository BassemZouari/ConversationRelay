(()=>{
'use strict';
// ChatGPT's document-level observer cannot traverse a closed ShadowRoot.
// Scope localization to extension-owned dialog text; never alter raw HANDOFF
// or archive PRE/CODE payloads, which must remain byte-for-byte unchanged.
globalThis.__CS3_LOCALIZE_HANDOFF_SHADOW=(dialog)=>{
 const localize=node=>{
  if(node?.nodeType===3&&node.parentElement?.closest('pre,code,textarea,input,[contenteditable="true"],#debugOutput,#handoffPreview,script,style'))return;
  window.CS3_I18N?.localizeRoot?.(node);
 };
 const sync=()=>localize(dialog);
 const watch=new MutationObserver(changes=>{
  for(const change of changes){
   if(change.type==='characterData'||change.type==='attributes')localize(change.target);
   else for(const node of change.addedNodes)localize(node);
  }
 });
 watch.observe(dialog,{subtree:true,childList:true,characterData:true,attributes:true,attributeFilter:['title','aria-label','placeholder']});
 window.addEventListener('cs3:i18n-ready',sync);sync();
 return {sync,dispose(){watch.disconnect();window.removeEventListener('cs3:i18n-ready',sync)}};
};
})();
