'use strict';
// Stage 3B: injection-local factory, no global mutable monitor state.
(()=>{
 window.__CS3ContentFactories=window.__CS3ContentFactories||Object.create(null);
 window.__CS3ContentFactories.diagnostics=(deps)=>{
 const {B,activeGeneration,conversation,deliveryErrorProbe,editor,editorValue,generationProbe,handoffLimitProbe,interactiveSecurityProbe,isRendered,messageRole,messageText,messages,signature,state,platformLimitBannerProbe,terminalRecovered,evidenceAfterLastUser,recognitionProbe}=deps;
 const safeLabel=el=>{
  if(!el)return null;
  const attrs=['data-testid','data-message-author-role','data-turn-id','role','aria-label'];
  const out={tag:el.tagName.toLowerCase()};
  for(const key of attrs){const value=el.getAttribute(key);if(value && value.length<=72 && /^[a-z0-9 _:-]+$/i.test(value))out[key]=value;}
  out.classes=Array.from(el.classList||[]).filter(x=>x.length<=45 && /^[a-z0-9_-]+$/i.test(x)).slice(0,5);
  return out;
 };
 // Privacy-safe evidence of the last user/reply boundary. No message text.
 const terminalEvidenceProbe=()=>{
  const main=(()=>{const a=Array.from(document.querySelectorAll('main'));return a.find(m=>m.getClientRects().length>0)||a[0]||document.querySelector('[role="main"]')||document.body})();
  const follows=(a,b)=>!!a&&!!b&&!!(a.compareDocumentPosition(b)&Node.DOCUMENT_POSITION_FOLLOWING);
  const lastUserButton=Array.from(main.querySelectorAll(B('copyMessage')+'')).filter(isRendered).at(-1);
  const bodies=Array.from(main.querySelectorAll('[class*="DilResponseRoot"],[class*="MarkdownRoot"]'))
   .filter(n=>isRendered(n)&&!n.parentElement?.closest('[class*="DilResponseRoot"],[class*="MarkdownRoot"]'));
  const after=bodies.filter(n=>follows(lastUserButton,n));
  const actions=Array.from(main.querySelectorAll(B('readAloud')+','+B('regenerate')+'')).filter(isRendered);
  const legacy={lastUserControlPresent:!!lastUserButton,visibleAssistantBodiesAfterLastUser:after.length,
   substantialBodiesAfterLastUser:after.filter(n=>(n.innerText||'').trim().length>=40).length,
   assistantActionsAfterLastUser:actions.filter(n=>follows(lastUserButton,n)).length,
   assistantActionAfterLastBody:!!after.length&&actions.some(n=>follows(after.at(-1),n)),
   generationStopControls:generationProbe().stopControls};
  if(typeof evidenceAfterLastUser!=='function')return legacy;
  // SmartContinue: union with the recognizer's ordered evidence (more evidence
  // after the latest user turn is never weaker). The latest user turn is the
  // recognizer's, including layouts without a "Copy message" control.
  const e=evidenceAfterLastUser();
  return {...legacy,
   lastUserControlPresent:e.lastUserPresent?e.lastUserControlPresent:legacy.lastUserControlPresent,
   visibleAssistantBodiesAfterLastUser:Math.max(legacy.visibleAssistantBodiesAfterLastUser,e.assistantBodiesAfterLastUser,e.assistantTurnsAfterLastUser),
   substantialBodiesAfterLastUser:Math.max(legacy.substantialBodiesAfterLastUser,e.tailTextChars>=40?1:0),
   assistantActionsAfterLastUser:Math.max(legacy.assistantActionsAfterLastUser,e.assistantActionsAfterLastUser),
   assistantEvidenceAfterLastUser:e.assistantEvidenceAfterLastUser,tailTextChars:e.tailTextChars,
   recognitionStatus:e.recognitionStatus,recognitionReason:e.recognitionReason,recognitionBlocking:e.recognitionBlocking};
 };
 // Report decision conditions without changing any send or detection behavior.
 const decisionProbe=()=>{
  const main=(()=>{const a=Array.from(document.querySelectorAll('main'));return a.find(m=>m.getClientRects().length>0)||a[0]||document.querySelector('[role="main"]')||document.body})();
  const history=messages(),last=history.at(-1);
  const lastRole=last?messageRole(last):null;
  const gen=activeGeneration();
  const trailingUserControl=!!last && Array.from(main.querySelectorAll(B('copyMessage')+'')).some(button=>
    !!(last.compareDocumentPosition(button)&Node.DOCUMENT_POSITION_FOLLOWING) && !last.contains(button));
  const roots=Array.from(main.querySelectorAll('[class*="DilResponseRoot"]'));
  const renderedRoots=roots.filter(isRendered);
  const markdownRoots=Array.from(main.querySelectorAll('[class*="MarkdownRoot"]')).filter(el=>isRendered(el) && !el.closest('[class*="DilResponseRoot"]') && !el.parentElement?.closest('[class*="MarkdownRoot"]'));
  const reads=Array.from(main.querySelectorAll(B('readAloud')+''));
  const copies=Array.from(main.querySelectorAll(B('copyMessage')+''));
  const extensionMessageCount=Array.from(main.querySelectorAll('.whitespace-pre-wrap')).filter(el=>
    !el.closest('[class*="DilResponseRoot"]')).length;
  // v2.4.38: WHY an element counts as not rendered (first hidden root / toolbar button).
  const whyHidden=el=>{
   if(!el)return null;
   const chain=[];let n=el;
   for(let i=0;n&&n!==main&&i<8;i++,n=n.parentElement){
    const cs=getComputedStyle(n);
    chain.push({tag:n.tagName.toLowerCase(),cls:String(n.className||'').split(/\s+/).slice(0,2).join('.').slice(0,40),
     display:cs.display,visibility:cs.visibility,opacity:cs.opacity,cv:cs.contentVisibility,
     rects:n.getClientRects().length,w:n.offsetWidth,h:n.offsetHeight});
   }
   const r=el.getBoundingClientRect();
   return {rects:el.getClientRects().length,box:[Math.round(r.width),Math.round(r.height)],
    docHidden:document.hidden,visibilityState:document.visibilityState,chain};
  };
  const hiddenCause={root:whyHidden(roots.find(r=>!isRendered(r))),
   read:whyHidden(reads.find(r=>!isRendered(r))),copy:whyHidden(copies.find(r=>!isRendered(r)))};
  // v2.4.39: structure of the LAST turn containers (what ChatGPT really renders now).
  const turnStructure=(()=>{
   try{
    const anchors=Array.from(main.querySelectorAll('.whitespace-pre-wrap,[class*="DilResponseRoot"],[class*="MarkdownRoot"]'));
    if(!anchors.length)return {error:'no-anchors'};
    // lowest common ancestor of first and last anchor = the turn list container
    let c=anchors[0];while(c&&!c.contains(anchors[anchors.length-1]))c=c.parentElement;
    const kids=Array.from(c?.children||[]).slice(-6);
    const attrs=el=>Array.from(el.attributes).filter(a=>a.name!=='class'&&a.name!=='style').slice(0,6).map(a=>a.name+'='+String(a.value).slice(0,24));
    const describe=el=>{const cs=getComputedStyle(el),r=el.getBoundingClientRect();
     const inner=el.querySelector('[data-virtualized-turn-content]');
     return {tag:el.tagName.toLowerCase(),attrs:attrs(el),cls:String(el.className||'').split(/\s+/).slice(0,3).map(x=>x.slice(0,32)),
      display:cs.display,cv:cs.contentVisibility,box:[Math.round(r.width),Math.round(r.height)],top:Math.round(r.top),
      textLen:(el.innerText||'').length,dil:el.querySelectorAll('[class*="DilResponseRoot"]').length,
      md:el.querySelectorAll('[class*="MarkdownRoot"]').length,prewrap:el.querySelectorAll('.whitespace-pre-wrap').length,
      read:el.querySelectorAll(B('readAloud')).length,copy:el.querySelectorAll(B('copyMessage')).length,
      virt:inner?{attrs:attrs(inner),display:getComputedStyle(inner).display,cv:getComputedStyle(inner).contentVisibility,
       box:[Math.round(inner.getBoundingClientRect().width),Math.round(inner.getBoundingClientRect().height)]}:null};};
    return {container:{tag:c.tagName.toLowerCase(),attrs:attrs(c),cls:String(c.className||'').split(/\s+/).slice(0,3)},
     childCount:c.children.length,last:kids.map(describe),viewportH:innerHeight};
   }catch(e){return {error:String(e)}}
  })();
  const recognition=typeof recognitionProbe==='function'?recognitionProbe():null;
  let blockReason='unknown';
  if(!conversation())blockReason='no-conversation-route';
  else if(recognition?.blocking)blockReason='recognition-'+recognition.status+':'+recognition.reason;
  else if(!last)blockReason='no-recognized-turn';
  else if(lastRole!=='assistant')blockReason='last-recognized-turn-not-assistant';
  else if(gen)blockReason='generation-active';
  else if(trailingUserControl)blockReason='user-control-after-last-assistant';
  else blockReason='content-gates-pass';
  return {blockReason,recognition,hiddenCause,turnStructure,lastRole,recognizedTurns:history.length,activeGeneration:gen,trailingUserControl,
    terminalAssistantRecovered:!!last&&terminalRecovered.has(last),
    structuralFallbackEligible:(renderedRoots.length||markdownRoots.length)>0 && (renderedRoots.length||markdownRoots.length)===reads.filter(isRendered).length &&
      extensionMessageCount>0 && extensionMessageCount===copies.length,
    structuralCounts:{markdownRoots:markdownRoots.length,dilRoots:roots.length,visibleDilRoots:renderedRoots.length,hiddenDilRoots:roots.length-renderedRoots.length,readAloud:reads.length,visibleReadAloud:reads.filter(isRendered).length,copyMessage:copies.length,userPrewrapOutsideDil:extensionMessageCount},
    // The final four DIL roots and toolbar controls, only order and tag information; never text.
    trailingElements:[...roots.slice(-4).map(el=>({kind:'dil-root',el})),
      ...reads.slice(-4).map(el=>({kind:'read-aloud',el})),
      ...copies.slice(-4).map(el=>({kind:'copy-message',el}))]
      .sort((a,b)=>a.el===b.el?0:(a.el.compareDocumentPosition(b.el)&Node.DOCUMENT_POSITION_FOLLOWING?-1:1))
      .map(x=>({kind:x.kind,visible:!!(x.el.getClientRects().length),parent:safeLabel(x.el.parentElement),
        grandparent:safeLabel(x.el.parentElement?.parentElement)}))};
 };
 // A user-clicked Resume may request one carefully fenced continuation after a
 // minute without a recognized ChatGPT answer. This is NOT an automatic retry.
 // An unknown/hidden response, pending click, security challenge, limit or draft
 // must never be reinterpreted as permission for an unprompted second message.
 const stalledResumeStatus=()=>{
  const conv=conversation(),history=messages(),last=history.at(-1);
  const reply=!!last&&messageRole(last)==='assistant';
  const input=editor();
  const elapsed=state.unansweredSince?Date.now()-state.unansweredSince:0;
  const main=(()=>{const a=Array.from(document.querySelectorAll('main'));return a.find(m=>m.getClientRects().length>0)||a[0]||document.querySelector('[role="main"]')||document.body})();
  const follows=(a,b)=>!!a&&!!b&&!!(a.compareDocumentPosition(b)&Node.DOCUMENT_POSITION_FOLLOWING);
  // SmartContinue: the old test only knew reply-body classes, so an
  // unrecognized reply in the virtualized layout looked "safe" (defect
  // 2026-12-01). Any assistant evidence or reply-like text after the latest
  // user turn now blocks a manual stalled Resume.
  const after=typeof evidenceAfterLastUser==='function'?evidenceAfterLastUser():null;
  const afterLast=(!!last&&Array.from(main.querySelectorAll('[class*="DilResponseRoot"],[class*="MarkdownRoot"],.markdown,.prose'))
   .some(node=>!last.contains(node)&&follows(last,node)&&(node.innerText||node.textContent||'').trim().length>=20))||
   (!!after&&(after.assistantEvidenceAfterLastUser>0||after.tailTextChars>=20));
  const notices=deliveryErrorProbe();
  let reason='safe';
  if(!conv)reason='not-in-conversation';
  else if(after?.recognitionBlocking)reason='response-recognition-uncertain';
  else if(!last||messageRole(last)!=='user')reason=reply?'assistant-already-available':'last-turn-not-verified-user';
  else if(!messageText(last).trim())reason='last-user-turn-empty';
  else if(afterLast)reason='assistant-content-after-last-user';
  else if(elapsed<60000||!state.unansweredKey||state.unansweredKey!==signature(last))reason='user-turn-not-stalled-for-60-seconds';
  else if(!input)reason='composer-not-found';
  else if(editorValue(input).trim())reason='composer-has-draft';
  else if(activeGeneration())reason='generation-active';
  else if(notices)reason='chatgpt-delivery-error-needs-retry';
  else if(handoffLimitProbe().verified)reason='conversation-limit-needs-handoff';
  else if(interactiveSecurityProbe())reason='human-verification-required';
  return {ok:true,safe:reason==='safe',reason,conversation:conv,
   signature:last&&messageRole(last)==='user'?signature(last):'',elapsedMs:elapsed,
   lastRole:last?messageRole(last):null};
 };
 const domProbe=()=>{
  const main=(()=>{const a=Array.from(document.querySelectorAll('main'));return a.find(m=>m.getClientRects().length>0)||a[0]||document.querySelector('[role="main"]')||document.body})();
  const visible=el=>!!el.getClientRects().length;
  // Collect only the last eight leaf-like evidence nodes. The previous
  // full-page filter called layout-triggering innerText on every candidate
  // and then compared every candidate against every other (quadratic).
  // This is diagnostic ONLY; it does not alter assistant-turn detection.
  const candidates=main.querySelectorAll('p, .whitespace-pre-wrap, .markdown, .prose, [contenteditable]');
  const targets=[];
  for(let i=candidates.length-1;i>=0&&targets.length<8;i--){
   const el=candidates[i];
   if(el.matches('.markdown, .prose')&&el.querySelector('p, .whitespace-pre-wrap'))continue;
   if(el.closest('nav,aside,header,footer,[role="dialog"]'))continue;
   if((el.textContent||'').trim().length<30||!visible(el))continue;
   if(targets.some(child=>el.contains(child)))continue;
   targets.unshift(el);
  }
  const elements=targets.map(el=>{
   const parents=[];let p=el;
   for(let i=0;i<7 && p && p!==main;i++,p=p.parentElement)parents.push(safeLabel(p));
   return {length:(el.textContent||'').trim().length,ancestors:parents};
  });
  const controls=Array.from(main.querySelectorAll('button')).filter(visible).slice(-25).map(b=>({element:safeLabel(b),svg:!!b.querySelector('svg'),labelled:!!b.getAttribute('aria-label')}));
  return {elements,controls,main:safeLabel(main),assistantEvidence:messages().filter(x=>messageRole(x)==='assistant').length};
 };
 return {safeLabel,terminalEvidenceProbe,decisionProbe,stalledResumeStatus,domProbe};
 };
})();
