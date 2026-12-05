'use strict';
// Stage 3B: injection-local factory, no global mutable monitor state.
(()=>{
 window.__CS3ContentFactories=window.__CS3ContentFactories||Object.create(null);
 window.__CS3ContentFactories.deliveryProbes=(deps)=>{
 const {L,isRendered,messageText,state}=deps;
 const deliveryErrorProbe=(diagnostic=null)=>{
  // ChatGPT may put the failure strip in the composer FOOTER, not in <main>.
  // Do not exclude footer. Instead, require an exact Retry control paired with
  // one known error message inside a short, visible, single-control strip.
  // ChatGPT can render a partially streamed assistant response and then show
  // the native `Error in message stream` row beside a Retry button.
  // It must be handled as an in-place response failure, NOT a new Continue turn.
  const regex=/error\s+in\s+message\s+stream|unable\s+to\s+load\s+(?:the\s+)?conversation|unknown\s+error|message\s+delivery\s+timed\s+out|something\s+went\s+wrong\.?\s*please\s+try\s+again|cloudflare[_\s-]*challenge|העברת\s+ההודעה\s+נכשלה|שליחת\s+ההודעה\s+נכשלה/i;
  const errorKind=text=>window.CS3_UI_LABELS?.errorKind?.(text)||(/cloudflare[_\s-]*challenge/i.test(text)?'security-challenge':/(?:error\s+in\s+message\s+stream|unable\s+to\s+load\s+(?:the\s+)?conversation|something\s+went\s+wrong|unknown\s+error)/i.test(text)?'response-failure':'delivery-timeout');
  const isError=text=>!!window.CS3_UI_LABELS?.errorKind?.(text)||regex.test(text);
  const normalise=text=>String(text||'').replace(/\s+/g,' ').trim();
  const visible=el=>{
   if(!el?.isConnected||!el.getClientRects().length)return false;
   const rect=el.getBoundingClientRect();
   return rect.width>0&&rect.height>0&&rect.bottom>0&&rect.top<innerHeight&&getComputedStyle(el).visibility!=='hidden';
  };
  const isRetry=el=>{
   const labels=[el.innerText,el.textContent,el.getAttribute?.('aria-label'),el.getAttribute?.('title'),el.getAttribute?.('value')];
   return labels.some(value=>L('retry',normalise(value)));
  };
  // v0.3.48 still rejected a real, visible Retry merely because some page
  // layouts wrap the error panel in <header>, <nav> or <aside>. Layout position
  // is never proof that a control is unsafe; the short, visible error strip
  // and unique Retry control are checked separately below.
  // Keep strict content boundaries so quoted messages and extension UI cannot
  // masquerade as a ChatGPT platform Retry button.
  const exclusionTypes=el=>{
   if(!el?.closest)return [];
   const contexts=[
    ['extension','#chatsequel-countdown'],
    ['editor','[contenteditable="true"]'],
    ['userMessage','.whitespace-pre-wrap'],
    ['markdown','[class*="MarkdownRoot"]'],
    ['dil','[class*="DilResponseRoot"]'],
    ['dialog','[role="dialog"]']
   ];
   return contexts.filter(([,selector])=>!!el.closest(selector)).map(([name])=>name);
  };
  const excluded=el=>exclusionTypes(el).length>0;
  const compact=pane=>{
   if(!visible(pane))return false;
   const rect=pane.getBoundingClientRect();
   return rect.height<=260 && rect.width<=1750;
  };
  const paneLabel=pane=>normalise(`${pane.innerText||''} ${pane.textContent||''}`);
  let scanned=0,matches=0,nonContentMatches=0,nearButtons=0;
  let retryCandidates=0,retryPairs=0,compactCandidates=0,fragmentMatches=0;
  let retryLabelsInDom=0,retryLabelsVisible=0,retryLabelsInFooter=0;
  let retryLabelsExcluded=0,retryLabelsHidden=0,retryTextNodes=0,retryWithoutErrorRow=0;
  let retryLabelsInLayout=0;
  const excludedReasons={extension:0,editor:0,userMessage:0,markdown:0,dil:0,dialog:0};
  let banner=null;
  const trace=()=>({matches,nonContentMatches,retryCandidates,retryPairs,compactCandidates,fragmentMatches,
   retryLabelsInDom,retryLabelsVisible,retryLabelsInFooter,retryLabelsInLayout,retryLabelsExcluded,
   excludedReasons:{...excludedReasons},retryLabelsHidden,retryTextNodes,retryWithoutErrorRow});
  const persist=()=>{if(diagnostic)Object.assign(diagnostic,trace())};
  // Include keyboard-accessible React controls and links if ChatGPT switches
  // away from native buttons, but require the same exact one-control error row.
  const clickableSelector='button,[role="button"],input[type="button"],input[type="submit"],a[href],[tabindex]';
  const candidates=new Set(Array.from(document.querySelectorAll(clickableSelector)));
  // A stylized Retry label may be nested inside a clickable ancestor.
  // Find it without treating arbitrary text elsewhere as a button.
  const retryWalker=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT);
  let labelScan=0;
  while(retryWalker.nextNode()&&labelScan++<20000){
   const text=normalise(retryWalker.currentNode.nodeValue);
   if(!L('retry',text))continue;
   retryTextNodes++;
   let p=retryWalker.currentNode.parentElement;
   for(let d=0;d<5&&p&&p!==document.body;d++,p=p.parentElement){
    if(p.matches?.(clickableSelector)){candidates.add(p);break;}
   }
  }
  for(const button of candidates){
   if(!isRetry(button))continue;
   retryLabelsInDom++;
   if(button.closest?.('footer'))retryLabelsInFooter++;
   if(!visible(button)||button.disabled){retryLabelsHidden++;continue;}
   retryLabelsVisible++;
   if(button.closest?.('nav,aside,header'))retryLabelsInLayout++;
   const reasons=exclusionTypes(button);
   if(reasons.length){
    retryLabelsExcluded++;
    for(const reason of reasons)excludedReasons[reason]++;
    continue;
   }
   retryCandidates++;
   let pane=button;
   let paired=false;
   for(let i=0;i<10 && pane && pane!==document.body;i++,pane=pane.parentElement){
    if(!compact(pane))break;
    compactCandidates++;
    // Never click an error quoted inside the actual conversation content.
    if(pane.querySelector('[class*="MarkdownRoot"],[class*="DilResponseRoot"],.whitespace-pre-wrap'))continue;
    const raw=paneLabel(pane);
    if(raw.length>700)break;
    if(!isError(raw))continue;
    const potential=Array.from(pane.querySelectorAll(clickableSelector))
      .filter(el=>visible(el)&&!el.disabled&&isRetry(el));
    // If a keyboard-focus wrapper surrounds a native button, use the actual
    // innermost clickable control rather than incorrectly counting two.
    const controls=potential.filter(el=>!potential.some(other=>other!==el&&el.contains?.(other)));
    if(controls.length!==1||controls[0]!==button)continue;
    paired=true;
    retryPairs++;
    nearButtons=1;
    persist();
    return {visible:true,kind:errorKind(raw),streamError:/error\s+in\s+message\s+stream/i.test(raw),reason:errorKind(raw)==='security-challenge'?'cloudflare_challenge — manual security verification required':errorKind(raw)==='response-failure'?'ChatGPT response stream failed; retry the original request in place':'Message delivery timed out',retryButton:button,nearButtons,scan:trace()};
   }
   if(!paired)retryWithoutErrorRow++;
  }
  // Do not silently lose the entire error when Retry cannot be validated:
  // a visible notice is preferable to attempting a new user message.
  const walker=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT);
  while(walker.nextNode()&&scanned++<20000){
   const node=walker.currentNode;
   const text=node.nodeValue||'';
   const el=node.parentElement;
   if(!el||excluded(el)||!visible(el))continue;
   if(isError(text))matches++;
   let pane=el,fragmentFound=false;
   for(let i=0;i<8&&pane&&pane!==document.body;i++,pane=pane.parentElement){
    if(!compact(pane))break;
    if(pane.querySelector('[class*="MarkdownRoot"],[class*="DilResponseRoot"],.whitespace-pre-wrap'))continue;
    const raw=paneLabel(pane);
    if(raw.length>700)break;
    if(!isError(raw))continue;
    fragmentFound=true;
    banner=pane;
    break;
   }
   if(fragmentFound){nonContentMatches++;fragmentMatches++;break}
  }
  persist();
  return banner?{visible:true,kind:errorKind(paneLabel(banner)),streamError:/error\s+in\s+message\s+stream/i.test(paneLabel(banner)),reason:'ChatGPT error banner without a verified nearby Retry',retryButton:null,nearButtons,scan:trace()}:null;
 };
 const deliveryProbeDebug=()=>{
  const diagnostic={};
  const probe=deliveryErrorProbe(diagnostic);
  return {visible:!!probe,kind:probe?.kind||'',hasRetry:!!probe?.retryButton,nearButtons:probe?.nearButtons||0,
   scan:probe?.scan||diagnostic,notice:state.deliveryNotice||''};
 };
 const deliveryFingerprint=()=>{
  // Use a nonreversible page-local identifier; never persist the user's text.
  const main=(()=>{const a=Array.from(document.querySelectorAll('main'));return a.find(m=>m.getClientRects().length>0)||a[0]||document.querySelector('[role="main"]')||document.body})();
  const items=Array.from(main.querySelectorAll('.whitespace-pre-wrap'))
    .filter(el=>!el.closest('[class*="DilResponseRoot"],[class*="MarkdownRoot"]') && el.getClientRects().length);
  const last=items.at(-1);
  const text=last?messageText(last):'';
  if(!text)return '';
  let hash=2166136261;
  for(let i=0;i<text.length;i++){hash^=text.charCodeAt(i);hash=Math.imul(hash,16777619)}
  return `${items.length}:${text.length}:${(hash>>>0).toString(16)}`;
 };
 return {deliveryErrorProbe,deliveryProbeDebug,deliveryFingerprint};
 };
})();
