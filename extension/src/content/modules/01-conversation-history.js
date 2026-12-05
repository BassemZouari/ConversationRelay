'use strict';
// Stage 3A: factories live in the Chrome isolated content world.
// Each monitoring injection creates its own state and closure.
(()=>{
 window.__CS3ContentFactories=window.__CS3ContentFactories||Object.create(null);
 window.__CS3ContentFactories.history=({B,perfAudit,activeGeneration,hasVisibleStop,manualTailAccept})=>{
 const conversation=()=>location.pathname.match(/^\/c\/([^/?#]+)/)?.[1]||'';
 // ChatGPT uses more than one conversation-turn DOM shape; detect both with no duplicates.
 const roleOf=el=>{const direct=el.getAttribute('data-message-author-role');if(direct==='assistant'||direct==='user')return direct;
  const inside=el.querySelector('[data-message-author-role="assistant"],[data-message-author-role="user"]');if(inside)return inside.getAttribute('data-message-author-role');
  const token=(el.getAttribute('data-testid')||'')+' '+(el.getAttribute('class')||'');
  if(/\bagent-turn\b|assistant/i.test(token))return 'assistant';if(/\buser-turn\b|human-turn|user-message/i.test(token))return 'user';return ''};
 // Newer ChatGPT builds sometimes remove all historical turn attributes.
 // Use semantic assistant markdown and user bubble surfaces as a conservative fallback.
 // A virtualized/offscreen hidden DIL duplicate is not an active assistant turn.
 // v2.4.38: display:contents wrappers (and nodes whose box is reported empty while
 // their children are laid out) have NO client rects of their own but are on screen.
 const isRendered=el=>{
  if(!el||!el.isConnected)return false;
  const cs=getComputedStyle(el);
  if(cs.visibility==='hidden'||cs.display==='none')return false;
  if(el.getClientRects().length)return true;
  if(cs.display==='contents')return Array.from(el.children).some(c=>c.getClientRects().length>0&&getComputedStyle(c).visibility!=='hidden');
  return false;
 };
 const fallbackRole=new WeakMap();
 const terminalRecovered=new WeakSet();
 const messageRole=el=>fallbackRole.get(el)||roleOf(el);
 // Long conversations can have hundreds of mounted turns. A complete role/toolbar
 // reconstruction is needed when the transcript changes, but not on every
 // 2-second worker-state tick while the transcript is static. Never cache the
 // worker state, draft, generation, timers, or send authorization.
 let transcriptMutationEpoch=0;
 const historyCache={main:null,conversation:'',epoch:-1,at:0,turns:null};
 const HISTORY_CACHE_MAX_AGE_MS=5000; // also recovers from attribute-only UI changes
 // Some current ChatGPT builds mount the final DIL reply without its
 // Read-aloud/Regenerate toolbar. A body alone is NOT completion evidence:
 // require an unchanged, substantial tail after the latest native user Copy
 // control for 22 seconds, with no Stop/generation or later user message.
 // This never uses a timer to authorize Send; worker claims remain mandatory.
 let toolbarlessTailEvidence=null;
 let toolbarlessTailDiagnostic={status:'not-observed'};
 const TOOLBARLESS_TAIL_STABLE_MS=22000;
 // v2.4.69: a SHORT toolbarless tail (no root >=120 chars, total >=40) needs a longer quiet window.
 const TOOLBARLESS_SHORT_TAIL_STABLE_MS=120000;
 // v2.4.70: after an explicit Continue Now click the unchanged tail needs only this long (still >=40 chars total).
 const TOOLBARLESS_MANUAL_TAIL_STABLE_MS=3000;
 const cheapTextFingerprint=value=>{
  let hash=2166136261;
  for(let i=0;i<value.length;i++){hash^=value.charCodeAt(i);hash=Math.imul(hash,16777619)}
  return String(value.length)+':'+String(hash>>>0);
 };
 const messages=()=>{
  const main=(()=>{const a=Array.from(document.querySelectorAll('main'));return a.find(m=>m.getClientRects().length>0)||a[0]||document.querySelector('[role="main"]')||document.body})();
  const conv=conversation(),now=performance.now();
  if(historyCache.turns&&historyCache.main===main&&historyCache.conversation===conv &&
     historyCache.epoch===transcriptMutationEpoch&&now-historyCache.at<HISTORY_CACHE_MAX_AGE_MS &&
     (!historyCache.turns.length || (historyCache.turns[0].isConnected&&historyCache.turns.at(-1).isConnected))){
   perfAudit.historyCacheHits++;return historyCache.turns;
  }
  perfAudit.historyCacheMisses++;
  const roots=Array.from(main.querySelectorAll('[data-testid^="conversation-turn-"],[data-turn-id],article[data-message-author-role],div[data-message-author-role],.agent-turn,.user-turn'));
  const out=[];
  // v2.4.69: the recovery passes below must test the turn that is LAST ON THE PAGE. `out` is filled
  // in discovery order (an older assistant can be appended after the newest user), not DOM order.
  const domLastRole=()=>{let l=null;for(const n of out)if(!l||(l.compareDocumentPosition(n)&Node.DOCUMENT_POSITION_FOLLOWING))l=n;return l?messageRole(l):null};
  const rootSet=new Set(roots);
  for(const node of roots){
   let parent=node.parentElement,nested=false;
   while(parent){if(rootSet.has(parent)){nested=true;break}parent=parent.parentElement}
   if(nested)continue;
   const role=roleOf(node);if(role){fallbackRole.set(node,role);out.push(node)}
  }
  // ChatGPT's DIL renderer does not carry the legacy message-role attributes.
  // Anchor to *turn-specific controls*, not typography. "Copy message" is the
  // user toolbar; "Read aloud" belongs to the assistant toolbar.
  const assistantButtons=Array.from(main.querySelectorAll(B('readAloud')+','+B('copyResponse')+''));
  const userButtons=Array.from(main.querySelectorAll(B('copyMessage')+''));
  const candidates=[];
  const inChrome=el=>!!el.closest('nav,aside,header,footer,[role="dialog"],form,[contenteditable="true"]');
  // Callers need only an existence test. At least one outermost reply root
  // exists iff the candidate subtree contains any reply root. Avoid the old
  // quadratic all-replies-vs-all-replies layout traversal on long chats.
  const hasReplyRoot=el=>!!el.querySelector('[class*="DilResponseRoot"],.markdown,.prose');
  const nearestTurn=(button,kind)=>{
   if(inChrome(button))return null;
   let node=button.parentElement;
   for(let depth=0;node&&node!==main&&depth<12;depth++,node=node.parentElement){
    if(inChrome(node))return null;
    const ownActions=node.querySelectorAll(kind==='assistant'?''+B('readAloud')+'':''+B('copyMessage')+'');
    if(ownActions.length!==1)continue;
    // Expensive innerText/layout extraction only when this ancestor is a
    // plausible single-turn container.
    const text=(node.innerText||'').trim();
    if(text.length<2||text.length>50000)continue;
    if(kind==='assistant'){
     if(!hasReplyRoot(node)||node.querySelector(B('copyMessage')+''))continue;
    }else{
     if(hasReplyRoot(node)||node.querySelector(B('readAloud')+''))continue;
     // Require a recognizable user-message text surface. The action button
     // itself is not sufficient proof of a complete turn.
     if(!node.querySelector('.whitespace-pre-wrap,[class*="user-message"],[data-testid="user-message"]'))continue;
    }
    return node;
   }
   return null;
  };
  for(const button of assistantButtons){const turn=nearestTurn(button,'assistant');if(turn)candidates.push({node:turn,role:'assistant'})}
  for(const button of userButtons){const turn=nearestTurn(button,'user');if(turn)candidates.push({node:turn,role:'user'})}
  // Existing recognized turns take priority. Replace all-pairs containment
  // scans (quadratic on long conversations) with ancestor membership sets.
  // Reject exactly the same nested / conflicting role candidates as before.
  const candidateRoles=new Map();
  for(const item of candidates){
   let roles=candidateRoles.get(item.node);
   if(!roles){roles=new Set();candidateRoles.set(item.node,roles)}
   roles.add(item.role);
  }
  const accepted=new Set(out),acceptedAncestors=new Set();
  const trackAncestors=node=>{
   for(let parent=node.parentElement;parent;parent=parent.parentElement){
    acceptedAncestors.add(parent);
    if(parent===main)break;
   }
  };
  for(const node of out)trackAncestors(node);
  for(const item of candidates){
   const node=item.node;
   if(accepted.has(node)||acceptedAncestors.has(node))continue;
   let nested=false,conflicting=false;
   for(let parent=node;parent;parent=parent.parentElement){
    if(parent!==node&&accepted.has(parent)){nested=true;break}
    const roles=candidateRoles.get(parent);
    if(roles&&roles.has(item.role==='assistant'?'user':'assistant')){conflicting=true;break}
    if(parent===main)break;
   }
   if(nested||conflicting)continue;
   fallbackRole.set(node,item.role);out.push(node);
   accepted.add(node);trackAncestors(node);
  }
  // ChatGPT DIL responses can render in a separate sibling of the response
  // toolbar. The closest-toolbar-parent heuristic above consequently fails.
  // Only use this structural fallback when the main area exposes a matching
  // count of explicit assistant READ-ALOUD controls and DIL response roots,
  // with clear standalone user text surfaces and their COPY-MESSAGE controls.
  if(!out.some(node=>messageRole(node)==='assistant')){
   const dilRoots=Array.from(main.querySelectorAll('[class*="DilResponseRoot"]'))
     .filter(node=>!inChrome(node) && isRendered(node) && (node.innerText||'').trim().length>0 &&
       !node.parentElement?.closest('[class*="DilResponseRoot"]'));
   // ChatGPT renders some conversations with MarkdownRoot instead of DIL.
   // Use one outermost visible markdown body per explicit Read aloud control.
   // Keep DIL as the preferred path for conversations that already work.
   const markdownRoots=Array.from(main.querySelectorAll('[class*="MarkdownRoot"]'))
     .filter(node=>!inChrome(node) && isRendered(node) && (node.innerText||'').trim().length>0 &&
       !node.parentElement?.closest('[class*="MarkdownRoot"]') &&
       !node.closest('[class*="DilResponseRoot"]'));
   const userTexts=Array.from(main.querySelectorAll('.whitespace-pre-wrap'))
     .filter(node=>!inChrome(node) && isRendered(node) && (node.innerText||'').trim().length>0 &&
       !node.closest('[class*="DilResponseRoot"],[class*="MarkdownRoot"]'));
   const readButtons=Array.from(main.querySelectorAll(B('readAloud')+'')).filter(b=>!inChrome(b) && isRendered(b));
   const copyButtons=Array.from(main.querySelectorAll(B('copyMessage')+'')).filter(b=>!inChrome(b) && isRendered(b));
   const assistantRoots=dilRoots.length?dilRoots:markdownRoots;
   const exactControls=assistantRoots.length>0 && assistantRoots.length===readButtons.length &&
       userTexts.length>0 && userTexts.length===copyButtons.length;
   // Each assistant content must precede its corresponding Read aloud action,
   // and each user bubble must precede its Copy message action. This rejects
   // incidental MarkdownRoot blocks elsewhere on the page.
   const precedes=(a,b)=>!!(a.compareDocumentPosition(b)&Node.DOCUMENT_POSITION_FOLLOWING);
   const controlsAligned=exactControls && assistantRoots.every((node,i)=>precedes(node,readButtons[i]) &&
       (i===assistantRoots.length-1 || precedes(readButtons[i],assistantRoots[i+1]))) &&
     userTexts.every((node,i)=>precedes(node,copyButtons[i]) &&
       (i===userTexts.length-1 || precedes(copyButtons[i],userTexts[i+1])));
   if(controlsAligned){
    out.length=0;
    for(const node of [...assistantRoots,...userTexts]){
     fallbackRole.set(node,assistantRoots.includes(node)?'assistant':'user');
     out.push(node);
    }
   }
   // A recent ChatGPT DIL response can lack its Read aloud action while the
   // response body and a *later* assistant action (Regenerate response) are
   // already visible. The old global equality discarded ALL assistant turns.
   // Only recover a terminal turn with positive, ordered user & assistant
   // evidence; an unmatched user bubble MUST remain a user turn.
   if(!controlsAligned && userTexts.length && userTexts.length===copyButtons.length && assistantRoots.length){
    const orderedUsers=userTexts.every((node,i)=>precedes(node,copyButtons[i]) &&
     (i===userTexts.length-1 || precedes(copyButtons[i],userTexts[i+1])));
    const tail=assistantRoots.at(-1);
    const lastUserAction=copyButtons.at(-1);
    const tailAfterLatestUser=precedes(lastUserAction,tail);
   // Generic localized assistant Copy labels are not independent proof of
   // response completion (code blocks and menus can also contain Copy).
   const replyActions=Array.from(main.querySelectorAll(
     ''+B('readAloud')+','+B('regenerate')+''))
     .filter(button=>!inChrome(button)&&isRendered(button)&&precedes(tail,button));
    const noLaterUser=userTexts.every(node=>!precedes(tail,node)) &&
     copyButtons.every(button=>!precedes(tail,button));
    const notAUserContainer=!tail.querySelector(B('copyMessage')+',.whitespace-pre-wrap');
    const substantialReply=(tail.innerText||'').trim().length>=40;
    if(orderedUsers && tailAfterLatestUser && noLaterUser && replyActions.length &&
       notAUserContainer && substantialReply && !hasVisibleStop()){
     // Explicitly recognize the user turns, but only the verified final
     // assistant. Other DIL fragments may belong to the same assistant turn.
     out.length=0;
     for(const node of userTexts){fallbackRole.set(node,'user');out.push(node)}
     fallbackRole.set(tail,'assistant');terminalRecovered.add(tail);out.push(tail);
    }
   }
   // v2.4.35: ATTACHMENT-ONLY user turn. A conversation whose user message is only a file/document
    // tile has NO .whitespace-pre-wrap text and NO Copy message control, so every rule above needs
    // userTexts>0 and rejected the whole page (DEBUG: messages 0, readAloud 1, dilRoots 1, pre 0, copy 0).
    // Recognize ONLY the final assistant reply, and only with positive proof: no user text/copy
    // controls anywhere in main, one ordered Read aloud action per assistant body, a substantial reply,
    // no visible Stop. The signature still has to stabilize in check().
    if(!controlsAligned && !out.some(node=>messageRole(node)==='assistant') &&
       userTexts.length===0 && copyButtons.length===0 && assistantRoots.length>0 &&
       assistantRoots.length===readButtons.length){
     const tail=assistantRoots.at(-1);
     const orderedReplies=assistantRoots.every((node,i)=>precedes(node,readButtons[i]) &&
       (i===assistantRoots.length-1 || precedes(readButtons[i],assistantRoots[i+1])));
     const substantial=(tail.innerText||'').trim().length>=40;
     const notAUserContainer=!tail.querySelector(B('copyMessage')+',.whitespace-pre-wrap');
     if(orderedReplies && substantial && notAUserContainer && !hasVisibleStop()){
      out.length=0;
      fallbackRole.set(tail,'assistant');terminalRecovered.add(tail);out.push(tail);
     }
    }
  }
  // Late assistant toolbars can disappear from virtualized turns. Recover only
  // the FINAL assistant reply, using local ordered proof rather than demanding
  // equal global counts (which vary while ChatGPT mounts/unmounts turns).
  // The latest user COPY-MESSAGE must precede a substantial visible reply body,
  // and the reply must precede its own assistant action. Never infer a reply
  // from the message body alone: an unanswered last user turn must stay blocked.
  if(domLastRole()!=='assistant'){
   const following=(a,b)=>!!a&&!!b&&!!(a.compareDocumentPosition(b)&Node.DOCUMENT_POSITION_FOLLOWING);
   const userActions=Array.from(main.querySelectorAll(B('copyMessage')+''))
     .filter(b=>!inChrome(b)&&isRendered(b));
   const lastUserAction=userActions.at(-1);
   const userTexts=Array.from(main.querySelectorAll('.whitespace-pre-wrap'))
     .filter(n=>!inChrome(n)&&isRendered(n)&&!n.closest('[class*="MarkdownRoot"],[class*="DilResponseRoot"]')&&(n.innerText||'').trim());
   const lastUserText=userTexts.at(-1);
   const replyBodies=Array.from(main.querySelectorAll('[class*="DilResponseRoot"],[class*="MarkdownRoot"],.markdown,.prose'))
     .filter(n=>!inChrome(n)&&isRendered(n)&&(n.innerText||'').trim().length>=40 &&
       !n.closest('.whitespace-pre-wrap,[class*="user-message-bubble"],[data-testid="user-message"]') &&
       !n.parentElement?.closest('[class*="DilResponseRoot"],[class*="MarkdownRoot"],.markdown,.prose'));
   const actions=Array.from(main.querySelectorAll(B('readAloud')+','+B('regenerate')+''))
     .filter(b=>!inChrome(b)&&isRendered(b));
   const reply=replyBodies.filter(body=>following(lastUserAction,body)&&
     actions.some(a=>following(body,a))&& !userActions.some(b=>following(body,b))).at(-1);
   if(lastUserAction&&lastUserText&&following(lastUserText,lastUserAction)&&reply&&
     !userTexts.some(n=>following(reply,n)) && !hasVisibleStop()){
    // Restore only the proven latest user and reply. Older virtualized turns
    // are not needed to schedule a safe new continuation.
    out.length=0;
    fallbackRole.set(lastUserText,'user');out.push(lastUserText);
    fallbackRole.set(reply,'assistant');terminalRecovered.add(reply);out.push(reply);
   }
  }
  // Late ChatGPT DIL replies sometimes omit their Read aloud control even
  // though preceding turns still have theirs. Do not discard every assistant
  // turn just because the final toolbar has not mounted. Recognize the final
  // reply ONLY when preceding user/reply/toolbars prove a complete ordered
  // pattern, the final DIL body is after the latest user action, and generation
  // is no longer active. Its signature still has to stabilize (see check()).
  if(domLastRole()!=='assistant'){
   const mainUsers=Array.from(main.querySelectorAll('.whitespace-pre-wrap'))
     .filter(n=>!inChrome(n)&&isRendered(n)&&(n.innerText||'').trim() &&
       !n.closest('[class*="DilResponseRoot"],[class*="MarkdownRoot"]'));
   const mainCopies=Array.from(main.querySelectorAll(B('copyMessage')+''))
     .filter(n=>!inChrome(n)&&isRendered(n));
   const mainDils=Array.from(main.querySelectorAll('[class*="DilResponseRoot"]'))
     .filter(n=>!inChrome(n)&&isRendered(n)&&(n.innerText||'').trim().length>=40 &&
       !n.parentElement?.closest('[class*="DilResponseRoot"]'));
   const mainReads=Array.from(main.querySelectorAll(B('readAloud')+''))
     .filter(n=>!inChrome(n)&&isRendered(n));
   const follows=(a,b)=>!!a&&!!b&&!!(a.compareDocumentPosition(b)&Node.DOCUMENT_POSITION_FOLLOWING);
   // We require at least two known good, finished previous assistant turns;
   // each must be immediately bracketed by the user Copy action and the
   // assistant Read aloud control. The *only* unmatched response is the last.
   const priorProof=mainReads.length>=2 && mainDils.length===mainReads.length+1 &&
     mainUsers.length===mainCopies.length && mainUsers.length===mainDils.length &&
     mainUsers.every((u,i)=>follows(u,mainCopies[i])&&follows(mainCopies[i],mainDils[i])) &&
     mainReads.every((read,i)=>follows(mainDils[i],read)&&
       follows(read,mainUsers[i+1])) &&
     !mainUsers.some(u=>follows(mainDils.at(-1),u)) &&
     !mainCopies.some(b=>follows(mainDils.at(-1),b)) &&
     !mainReads.some(b=>follows(mainDils.at(-1),b));
   if(priorProof && !hasVisibleStop()){
    out.length=0;
    for(let i=0;i<mainUsers.length;i++){
     fallbackRole.set(mainUsers[i],'user');out.push(mainUsers[i]);
     fallbackRole.set(mainDils[i],'assistant');out.push(mainDils[i]);
    }
    terminalRecovered.add(mainDils.at(-1));
   }
  }
  // Completion controls can remain mounted while ChatGPT remounts only SOME
  // DIL/Markdown replies. Global counts (three users, two Read aloud controls,
  // three DIL roots) are NOT enough to discard independently verified turns.
  // Recover each finished assistant reply strictly between the preceding user's
  // Copy-message action and its own Read-aloud action. No response is invented
  // from text alone, and the newest streaming reply remains unconfirmed.
  if(!out.some(node=>messageRole(node)==='assistant')){
   const precedes=(a,b)=>!!a&&!!b&&!!(a.compareDocumentPosition(b)&Node.DOCUMENT_POSITION_FOLLOWING);
   const userActions=Array.from(main.querySelectorAll(B('copyMessage')+'')).filter(b=>!inChrome(b)&&isRendered(b));
   const reads=Array.from(main.querySelectorAll(B('readAloud')+'')).filter(b=>!inChrome(b)&&isRendered(b));
   const replies=Array.from(main.querySelectorAll('[class*="DilResponseRoot"],[class*="MarkdownRoot"]'))
    .filter(n=>!inChrome(n)&&isRendered(n)&&(n.innerText||'').trim().length>=40&&
      !n.parentElement?.closest('[class*="DilResponseRoot"],[class*="MarkdownRoot"]')&&
      !n.closest('.whitespace-pre-wrap,[class*="user-message-bubble"],[data-testid="user-message"]'));
   for(const read of reads){
    const previousUser=userActions.filter(b=>precedes(b,read)).at(-1);
    if(!previousUser)continue;
    const segment=replies.filter(body=>precedes(previousUser,body)&&precedes(body,read)&&
      !userActions.some(b=>precedes(body,b)&&precedes(b,read)));
    // Multiple body roots might be tool-card fragments, not one assistant turn.
    if(segment.length!==1)continue;
    const body=segment[0];
    if(out.some(existing=>existing===body||existing.contains(body)||body.contains(existing)))continue;
    fallbackRole.set(body,'assistant');out.push(body);
   }
  }
  // The latest native user Copy control is also an independent DOM boundary
  // when ChatGPT omits ALL assistant completion actions. This is a timed,
  // read-only reconstruction of a visible response, NOT a delivery receipt.
  // Do not infer an answer from a lone user message, partial streaming markup,
  // or an older assistant body that precedes the latest user control.
  if(domLastRole()!=='assistant'){
   const follows=(a,b)=>!!a&&!!b&&!!(a.compareDocumentPosition(b)&Node.DOCUMENT_POSITION_FOLLOWING);
   const userTexts=Array.from(main.querySelectorAll('.whitespace-pre-wrap'))
    .filter(n=>!inChrome(n)&&isRendered(n)&&(n.textContent||'').trim()&&
      !n.closest('[class*="DilResponseRoot"],[class*="MarkdownRoot"]'));
   const userCopies=Array.from(main.querySelectorAll(B('copyMessage')+''))
    .filter(n=>!inChrome(n)&&isRendered(n));
   const lastCopy=userCopies.at(-1),lastText=userTexts.at(-1);
   const userOrderOk=userTexts.length>0&&userTexts.length===userCopies.length&&
     userTexts.every((u,i)=>follows(u,userCopies[i])&&
       (i===userTexts.length-1||follows(userCopies[i],userTexts[i+1])));
   const replyNodes=lastCopy&&userOrderOk?
    Array.from(main.querySelectorAll('[class*="DilResponseRoot"],[class*="MarkdownRoot"]'))
     .filter(n=>!inChrome(n)&&isRendered(n)&&
       !n.parentElement?.closest('[class*="DilResponseRoot"],[class*="MarkdownRoot"]')&&
       !n.closest('.whitespace-pre-wrap,[class*="user-message-bubble"],[data-testid="user-message"]')&&
       follows(lastCopy,n)&&!userCopies.some(b=>follows(n,b))):[];
   const replyText=replyNodes.map(n=>(n.textContent||'').trim()).filter(Boolean);
   const sufficientReply=replyText.some(t=>t.length>=120)&&replyText.join('').length>=160;
   const shortReply=!sufficientReply&&replyText.join('').length>=40;
   const baseRequiredMs=sufficientReply?TOOLBARLESS_TAIL_STABLE_MS:TOOLBARLESS_SHORT_TAIL_STABLE_MS;
   const manualNow=typeof manualTailAccept==='function'&&!!manualTailAccept();
   // A latch keeps an already manually-accepted tail accepted after the intent is consumed.
   const requiredStableMs=(manualNow||toolbarlessTailEvidence?.manualLatched)?
    Math.min(baseRequiredMs,TOOLBARLESS_MANUAL_TAIL_STABLE_MS):baseRequiredMs;
   const noLaterUser=!!lastText&&!!lastCopy&&
     !userTexts.some(n=>follows(lastCopy,n))&&
     !userCopies.some(n=>follows(lastCopy,n));
   const assistantActions=lastCopy?Array.from(main.querySelectorAll(B('readAloud')+','+B('regenerate')+''))
     .filter(n=>!inChrome(n)&&isRendered(n)&&follows(lastCopy,n)):[];
   const eligible=!!conv&&userOrderOk&&noLaterUser&&(sufficientReply||shortReply)&&
     !assistantActions.length&&!hasVisibleStop()&&!activeGeneration();
   if(!eligible){
    toolbarlessTailEvidence=null;
    toolbarlessTailDiagnostic={status:'ineligible',userOrderOk,noLaterUser,
     replyRoots:replyNodes.length,substantialReply:sufficientReply,shortReply,
     assistantActionsAfterUser:assistantActions.length,generationActive:!!activeGeneration(),
     stopVisible:!!hasVisibleStop()};
   }else{
    const fingerprint=cheapTextFingerprint(replyText.join('\u001f'));
    const tail=replyNodes.at(-1),now=Date.now();
    const visibleFingerprint=cheapTextFingerprint((tail?.innerText||'').trim());
    if(!toolbarlessTailEvidence||toolbarlessTailEvidence.conversation!==conv||
       toolbarlessTailEvidence.userControl!==lastCopy||toolbarlessTailEvidence.tail!==tail||
       toolbarlessTailEvidence.fingerprint!==fingerprint||
       toolbarlessTailEvidence.visibleFingerprint!==visibleFingerprint||
       toolbarlessTailEvidence.replyRootCount!==replyNodes.length||
       toolbarlessTailEvidence.baseRequiredMs!==baseRequiredMs){
     toolbarlessTailEvidence={conversation:conv,userControl:lastCopy,tail,fingerprint,
      visibleFingerprint,replyRootCount:replyNodes.length,requiredStableMs,baseRequiredMs,since:now,manualLatched:false};
    }else if(now-toolbarlessTailEvidence.since>=requiredStableMs){
     toolbarlessTailEvidence.requiredStableMs=requiredStableMs;
     if(requiredStableMs<baseRequiredMs)toolbarlessTailEvidence.manualLatched=true;
     // Retain only the latest native user and corresponding verified-stable
     // response tail. Earlier virtualized turns need not be reconstructed.
     out.length=0;
     fallbackRole.set(lastText,'user');out.push(lastText);
     fallbackRole.set(tail,'assistant');terminalRecovered.add(tail);out.push(tail);
    }
    toolbarlessTailDiagnostic={status:domLastRole()==='assistant'?'stable-recovered':'stabilizing',
     replyRoots:replyNodes.length,stableMs:Math.max(0,now-toolbarlessTailEvidence.since),
     requiredStableMs};
   }
  }else{toolbarlessTailEvidence=null;toolbarlessTailDiagnostic={status:'native-assistant-observed'}};
  // Fallback only for explicitly labelled user bubbles or assistant markdown.
  if(!out.length){
   const semantic=Array.from(main.querySelectorAll('[class*="user-message-bubble"],[data-testid="user-message"],.markdown,.prose'));
   for(const node of semantic){
    if(inChrome(node)||!(node.innerText||'').trim()||out.some(x=>x.contains(node)||node.contains(x)))continue;
    const role=node.matches('.markdown,.prose')?'assistant':'user';
    if(role==='assistant'&&node.closest('[class*="user-message-bubble"],[data-testid="user-message"]'))continue;
    fallbackRole.set(node,role);out.push(node);
   }
  }
  const ordered=out.sort((a,b)=>a===b?0:(a.compareDocumentPosition(b)&Node.DOCUMENT_POSITION_FOLLOWING?-1:1));
  historyCache.main=main;historyCache.conversation=conv;
  historyCache.epoch=transcriptMutationEpoch;historyCache.at=performance.now();historyCache.turns=ordered;
  return ordered;
 };
 const messageText=el=>(el.innerText||el.textContent||'').trim();
 const invalidateHistory=()=>{transcriptMutationEpoch++;};
 // Overlap the full-body 22-second stability proof with the independent 8s
 // terminal hold ONLY when they describe the same single response root.
 // This is read-only evidence: it cannot schedule, authorize or click Send.
 // Revalidate the full text on every use, even if the turn list was cached.
 const toolbarlessTailStableMs=last=>{
  const proof=toolbarlessTailEvidence;
  if(!proof||!last||last!==proof.tail||!last.isConnected||
     !proof.userControl?.isConnected||proof.conversation!==conversation()||
     proof.replyRootCount!==1||!terminalRecovered.has(last)||
     !last.getClientRects().length||!isRendered(last)||
     hasVisibleStop()||activeGeneration())return 0;
  if(cheapTextFingerprint((last.textContent||'').trim())!==proof.fingerprint||
     cheapTextFingerprint((last.innerText||'').trim())!==proof.visibleFingerprint)return 0;
  const main=(()=>{const a=Array.from(document.querySelectorAll('main'));return a.find(m=>m.getClientRects().length>0)||a[0]||document.querySelector('[role="main"]')||document.body})();
  // A newly mounted native user toolbar invalidates the previous tail.
  if(Array.from(main.querySelectorAll(B('copyMessage')+'')).some(control=>
    isRendered(control)&&!!(last.compareDocumentPosition(control)&Node.DOCUMENT_POSITION_FOLLOWING)))return 0;
  if(Array.from(main.querySelectorAll('.whitespace-pre-wrap,[data-testid="user-message"]')).some(node=>
    isRendered(node)&&!node.closest('[class*="DilResponseRoot"],[class*="MarkdownRoot"]')&&
    !!(last.compareDocumentPosition(node)&Node.DOCUMENT_POSITION_FOLLOWING)))return 0;
  const age=Date.now()-proof.since;
  return age>=(proof.requiredStableMs||TOOLBARLESS_TAIL_STABLE_MS)?age:0;
 };
 const toolbarlessTailProbe=()=>({...toolbarlessTailDiagnostic});
 return {conversation,isRendered,messageRole,messages,messageText,terminalRecovered,invalidateHistory,toolbarlessTailProbe,toolbarlessTailStableMs};
 };
})();
