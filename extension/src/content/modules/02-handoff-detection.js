'use strict';
// Stage 3A: factories live in the Chrome isolated content world.
// Each monitoring injection creates its own state and closure.
(()=>{
 window.__CS3ContentFactories=window.__CS3ContentFactories||Object.create(null);
 window.__CS3ContentFactories.handoffDetection=({B,L,isRendered,activeGeneration,messages,messageRole,messageText})=>{
 // HANDOFF wins over continuation only for a *current* terminal platform signal.
 // Never match an old copied conversation-limit message inside transcript text.
 const normalizeLimitText=text=>String(text||'').replace(/\s+/g,' ').trim();
 const explicitLimitText=text=>{
  const t=normalizeLimitText(text);
  if(!t||t.length>700)return false;
  return [/maximum length for this (?:conversation|chat)/i,/(?:conversation|chat) (?:has |is )?(?:reached|exceeded|at) (?:its |the )?(?:maximum (?:length|size)|length limit)/i,/(?:conversation|chat) (?:is |has become )?too long/i,/(?:start|open) a new (?:chat|conversation).{0,85}(?:limit|length)/i,/you(?:'ve| have) (?:reached|hit).{0,70}(?:limit|maximum).{0,70}(?:conversation|chat)/i,/השיחה.{0,40}(?:הגיעה|חרגה).{0,50}(?:מגבלת|אורך|מקסימלי)/i,/(?:מגבלת|האורך המרבי).{0,50}שיחה/i].some(re=>re.test(t));
 };
 const canonicalTerminalLimitText=text=>{
  const t=normalizeLimitText(text);
  if(t.length<25||t.length>500)return false;
  // Only a complete, short, platform-like terminal reply. Ordinary assistant
  // explanations or quoted historic prompts cannot serve as a limit signal.
  const begins=[/^(?:this|the|your) (?:conversation|chat) (?:has )?(?:reached|exceeded) (?:its |the )?(?:maximum (?:length|size)|length limit)/i,/^(?:this|the|your) (?:conversation|chat) (?:is|has become) too long/i,/^you(?:'ve| have) (?:reached|hit) (?:the |your )?(?:maximum|length) limit (?:for|of) (?:this |the )?(?:conversation|chat)/i,/^(?:השיחה (?:הזו )?(?:הגיעה|חרגה) (?:למגבלת|ממגבלת|מאורך)|הגעת למגבלת האורך של השיחה)/i].some(re=>re.test(t));
  return begins&&explicitLimitText(t);
 };
 // A current assistant directive must be recognized in the LATEST reply.
 // Do not require the reply to be a single short text node: ChatGPT's DIL
 // layout can concatenate headings, paragraphs and cards into one long line.
 const assistantHandoffDirective=text=>{
  const t=normalizeLimitText(text).replace(/^(?:[-*•]|\d+[.)])\s*/,'').replace(/^#{1,6}\s*/, '').trim();
  if(t.length<7||t.length>520||/^\s*[>|`'“]/.test(t))return false;
  // A quoted example, a negated command, or an explanation of the feature is
  // not a request to perform a HANDOFF.
  if(/\b(?:do not|don't|should not|must not|not needed|not required|without|avoid|instead of|never|no)\b.{0,85}\bhand[ -]?off\b/i.test(t)||
     /\bhand[ -]?off\b.{0,45}\b(?:not|isn't|is not|no longer)\s+(?:required|needed|requested|necessary)\b/i.test(t)||
     /(?:אין צורך|לא צריך|אל|בלי|לא להפעיל|לא לבצע|אין לבצע).{0,85}hand[ -]?off/i.test(t))return false;
  if(/\bhand[ -]?off\b/i.test(t)){
   return /(?:^|[.?!:]\s*)(?:please\s+)?(?:prepare|initiate|trigger|perform|start|activate|request|do|begin|switch\s+to|proceed\s+with)\s+(?:the\s+|a\s+)?hand[ -]?off\b/i.test(t)||
    // "HANDOFF NOW" is both a button LABEL and a possible command. Do not
    // interpret the label at the beginning of a feature explanation as a
    // request to switch chats (e.g. "HANDOFF NOW מפנה למסלול התאוששות").
    /^(?:handoff|hand-off)\s+now[.!?]?$/i.test(t)||
    /^(?:handoff|hand-off)\s*(?:is\s+)?(?:required|requested|needed|necessary|please)\b/i.test(t)||
    /\b(?:we\s+(?:need|must|should)\s+(?:to\s+)?|(?:it'?s|it is)\s+time\s+to\s+|please\s+)(?:\w+\s+){0,8}hand[ -]?off\b/i.test(t)||
    // v2.4.68: JS \b ignores Hebrew letters, so "בצע" matched inside the descriptive
    // "ומבצע HANDOFF" ("...and performs HANDOFF") and froze auto-continue. A Hebrew
    // command word must start a word (no Hebrew letter directly before it).
    /(?<![֐-׿])(?:נא|אנא|בבקשה|צריך|יש לבצע|יש להפעיל|נדרש|הגיע הזמן|מבקש(?:ת)?|הכן|הפעל|נעבור ל|בצע|מעבירים ל)\s+(?:את\s+|ל)?(?:ה[-־])?hand[ -]?off\b/i.test(t)||
    /(?:^|[.?!]\s*)(?:נא|אנא|בבקשה)\s+להפעיל\s+(?:את\s+)?hand[ -]?off\b/i.test(t)||
    /\bhand[ -]?off\b\s*(?:נדרש|מתבקש|כעת|עכשיו|בבקשה|נא|צריך|מומלץ|דרוש)/i.test(t);
  }
  // The assistant can ask for a new chat without literally saying HANDOFF.
  // Require an operational instruction in a single terminal paragraph, not an
  // incidental feature mention in a longer response.
  return /^(?:(?:please|now|you (?:need|must|should) to)\s+)?(?:start|open|create|switch to|continue (?:in|with))\s+(?:a\s+|the\s+)?new\s+(?:chat|conversation)\b.{0,145}(?:continu(?:e|ation)|context|limit|length)/i.test(t)||
   /^(?:כדי להמשיך|אנא|בבקשה|צריך|יש|נא|מומלץ|הגיע הזמן)\s.{0,50}(?:לפתוח|ליצור|להתחיל|לעבור)\s+(?:ל)?(?:שיחה|צ'אט)\s+(?:חדש(?:ה)?|אחר(?:ת)?).{0,125}(?:להמשיך|המשך|הקשר|מגבל|אורך)/i.test(t);
 };
 // Only paragraphs in the current response are eligible. In an unmounted
 // clone, innerText is empty: preserve paragraph boundaries via textContent.
 const handoffDirectiveSegments=el=>{
  const copy=el.cloneNode(true);
  copy.querySelectorAll('blockquote,pre,code,q,[contenteditable="true"],#relay-countdown,[id^="chatsequel-"]').forEach(n=>n.remove());
  const blocks=Array.from(copy.querySelectorAll('p,li,h1,h2,h3,h4,h5,h6,[role="alert"],[role="status"]'))
   .filter(n=>!n.closest('blockquote,pre,code,q'))
   .map(n=>(n.textContent||'').replace(/\s+/g,' ').trim()).filter(Boolean);
  const raw=(copy.textContent||'').trim();
  const lines=raw.split(/\n+/).map(x=>x.trim()).filter(Boolean);
  const relevant=blocks.length?blocks:lines;
  // Terminal instructions may have a heading and multiple explanatory blocks.
  // The latest assistant reply is bounded by the latest user turn, so checking
  // all its explicit instructions does not scan the prior conversation.
  return Array.from(new Set([...relevant,...(raw.length<=520?[raw]:[])]));
 };
 const assistantHandoffRequestProbe=()=>{
  if(activeGeneration())return {verified:false,kind:'generation-active',waitUntilComplete:true};
  const main=(()=>{const a=Array.from(document.querySelectorAll('main'));return a.find(m=>m.getClientRects().length>0)||a[0]||document.querySelector('[role="main"]')||document.body})();
  const userControls=Array.from(main.querySelectorAll(B('copyMessage')+'')).filter(isRendered);
  const lastUser=userControls.at(-1);
  if(!lastUser)return {verified:false,kind:'no-last-user-control'};
  const follows=(a,b)=>!!a&&!!b&&!!(a.compareDocumentPosition(b)&Node.DOCUMENT_POSITION_FOLLOWING);
  const checked=[];
  const collect=el=>{
   const segments=handoffDirectiveSegments(el);
   // A bare "HANDOFF NOW" label in a heading or feature list is not an
   // instruction. Accept it only when it constitutes the ENTIRE reply.
   // Other imperative directives remain eligible within a longer response.
   const entireReply=normalizeLimitText(el.textContent||'');
   const matched=segments.find(segment=>assistantHandoffDirective(segment)&&
    (!/^(?:handoff|hand-off)\s+now[.!?]?$/i.test(normalizeLimitText(segment))||
     normalizeLimitText(segment)===entireReply));
   checked.push({segments:segments.length,hasDirective:!!matched,
    // Only the directive itself is included in DEBUG, not entire chat text.
    directivePreview:matched?matched.slice(0,180):'',blockTypes:(el.className||'').toString().slice(0,100)});
   return !!matched;
  };
  const last=messages().at(-1);
  if(last&&messageRole(last)==='assistant'&&follows(lastUser,last)&&
     !userControls.some(b=>follows(last,b))&&collect(last)){
   return {verified:true,source:'assistant-handoff-request',kind:'latest-assistant-request',checked};
  }
  // A rendered DIL card need not carry a message role, Read aloud, or an
  // assistant toolbar. Inspect all top-level bodies after the most recent user
  // copy control, not just the final DIL root. A long reply can have several.
  const bodies=Array.from(main.querySelectorAll('[class*="MarkdownRoot"],[class*="DilResponseRoot"],.markdown,.prose'))
   .filter(el=>isRendered(el)&&!el.closest('.whitespace-pre-wrap,[class*="user-message-bubble"],[data-testid="user-message"],nav,aside,header,footer,form,[role="dialog"],[contenteditable="true"],#relay-countdown,[id^="chatsequel-"]')&&
    !el.parentElement?.closest('[class*="MarkdownRoot"],[class*="DilResponseRoot"],.markdown,.prose') &&
    follows(lastUser,el)&&!userControls.some(b=>follows(el,b)));
  for(const body of bodies){
   if(body===last)continue;
   if(collect(body))return {verified:true,source:'assistant-handoff-request',kind:'last-rendered-assistant-request',bodiesAfterLastUser:bodies.length,checked};
  }
  return {verified:false,kind:'no-current-assistant-handoff-request',bodiesAfterLastUser:bodies.length,checked};
 };
 // The actual ChatGPT length-limit UI is a red inline strip containing
 // "You've reached the maximum length for this conversation" and a
 // "Start new chat" button. It is not necessarily role=alert/status.
 const platformLimitBannerProbe=()=>{
  const visible=el=>!!el?.isConnected&&el.getClientRects().length>0&&getComputedStyle(el).visibility!=='hidden';
  const normalized=el=>String(el?.innerText||el?.textContent||'').replace(/\s+/g,' ').trim();
  const startNew=text=>L('startNewChat',text);
  const buttons=Array.from(document.querySelectorAll('button,[role="button"]'));
  for(const button of buttons){
   if(!visible(button)||button.disabled||button.closest('#relay-countdown,[id^="chatsequel-"],[class*="MarkdownRoot"],[class*="DilResponseRoot"],.whitespace-pre-wrap,[data-testid="user-message"]'))continue;
   if(!startNew(normalized(button))&&!startNew(button.getAttribute('aria-label')||''))continue;
   let parent=button.parentElement;
   for(let depth=0;parent&&depth<9;depth++,parent=parent.parentElement){
    if(parent.matches('main,nav,aside,header,[role="main"],[role="navigation"]')||parent===document.body||parent===document.documentElement)break;
    const text=normalized(parent);
    if(text.length>1000)break;
    if(window.CS3_UI_LABELS?.isLimitText?.(text)||/(?:you(?:'ve| have) reached the maximum length for this conversation|reached the maximum length for this (?:conversation|chat)|השיחה.{0,45}(?:מגבלת האורך|האורך המקסימלי))/i.test(text)){
     return {verified:true,source:'verified-platform-limit-alert',kind:'inline-start-new-chat-banner'};
    }
   }
  }
  const standalone=window.CS3_UI_LABELS?.standaloneLimitStrip?.();
  if(standalone?.verified)return {verified:true,source:'verified-platform-limit-alert',kind:standalone.kind};
  return {verified:false,kind:'no-current-inline-platform-limit-banner'};
 };
 const terminalErrorNewChatProbe=()=>{
  const shown=el=>!!el?.isConnected&&el.getClientRects().length>0&&getComputedStyle(el).visibility!=='hidden';
  const label=el=>String(el?.innerText||el?.textContent||'').replace(/\s+/g,' ').trim();
  for(const button of document.querySelectorAll('button,[role="button"]')){
   if(!shown(button)||button.disabled||button.closest('[id^="chatsequel"],[id^="relay-"],[class*="chatsequel"],[class*="MarkdownRoot"],[class*="DilResponseRoot"],.whitespace-pre-wrap,[data-testid="user-message"]'))continue;
   if(!L('startNewChat',label(button))&&!L('startNewChat',button.getAttribute('aria-label')||'')&&!/^(?:start new chat|start a new chat)$/i.test(label(button)))continue;
   for(let p=button.parentElement,d=0;p&&d<6;p=p.parentElement,d++){
    if(p.matches('main,nav,aside,header,[role="main"]')||p===document.body)break;
    const t=label(p);
    if(t.length<12||t.length>360||!/(?:unknown error|something went wrong|this action couldn.t be completed|אירעה שגיאה|שגיאה לא ידועה)/i.test(t))continue;
    if(Array.from(p.querySelectorAll('button,[role="button"]')).some(x=>shown(x)&&/^(?:retry|try again|נסה שוב)$/i.test(label(x))))continue;
    let red=false;
    const check=v=>{const m=/rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)/i.exec(v||'');if(!m)return false;const [r,g,b]=m.slice(1).map(Number);return r>125&&r>g*1.3&&r>b*1.2};
    for(let el=p,n=0;el&&n<3&&!red;el=el.parentElement,n++){
     const css=getComputedStyle(el);red=check(css.color)||check(css.borderColor)||check(css.backgroundColor);
    }
    if(red)return {verified:true,source:'verified-terminal-response-failure',kind:'inline-terminal-error-start-new-chat-no-retry'};
   }
  }
  return {verified:false,kind:'no-native-terminal-error-cta'};
 };
 const handoffLimitProbe=()=>{
  const inline=platformLimitBannerProbe();
  if(inline.verified)return inline;
  const directive=assistantHandoffRequestProbe();
  if(directive.verified)return directive;
  const selectors='[role="alert"],[role="status"],[aria-live="assertive"],[data-testid*="conversation-limit"],[data-testid*="length-limit"],[data-testid*="message-limit"]';
  const nodes=Array.from(document.querySelectorAll(selectors)).slice(-50);
  for(const el of nodes){
   if(!el.isConnected||!isRendered(el))continue;
   if(el.closest('nav,aside,#relay-countdown,[id^="chatsequel-"],[class*="MarkdownRoot"],[class*="DilResponseRoot"],.whitespace-pre-wrap,[data-message-author-role],[data-testid^="conversation-turn-"],[role="textbox"],[contenteditable="true"]'))continue;
   const t=normalizeLimitText(el.innerText||el.textContent);
   if(t.length>=20&&t.length<=700&&explicitLimitText(t))return {verified:true,source:'verified-platform-limit-alert',kind:'visible-platform-notification'};
  }
  const history=messages(),last=history.at(-1);
  if(last&&messageRole(last)==='assistant'&&!activeGeneration()&&canonicalTerminalLimitText(messageText(last))){
   return {verified:true,source:'terminal-platform-limit-message',kind:'terminal-assistant-limit'};
  }
  // The terminal platform reply may have no Read aloud/Copy response toolbar.
  // Only an entire, last, short, explicitly worded assistant-style body after
  // the final user control is accepted. Historical quoted text is excluded.
  if(!activeGeneration()){
   const main=(()=>{const a=Array.from(document.querySelectorAll('main'));return a.find(m=>m.getClientRects().length>0)||a[0]||document.querySelector('[role="main"]')||document.body})();
   const userControls=Array.from(main.querySelectorAll(B('copyMessage')+'')).filter(isRendered);
   const userControl=userControls.at(-1);
   if(userControl){
    const bodies=Array.from(main.querySelectorAll('[class*="MarkdownRoot"],[class*="DilResponseRoot"]')).filter(el=>
      isRendered(el)&&!el.closest('.whitespace-pre-wrap,[class*="user-message-bubble"],[data-testid="user-message"]')&&
      !el.parentElement?.closest('[class*="MarkdownRoot"],[class*="DilResponseRoot"]')&&
      !!(userControl.compareDocumentPosition(el)&Node.DOCUMENT_POSITION_FOLLOWING)&&
      !userControls.some(b=>!!(el.compareDocumentPosition(b)&Node.DOCUMENT_POSITION_FOLLOWING)));
    const tail=bodies.at(-1);
    if(tail&&canonicalTerminalLimitText(messageText(tail))){
     return {verified:true,source:'terminal-platform-limit-message',kind:'terminal-rendered-no-toolbar'};
    }
   }
  }
  return {verified:false,source:'',kind:'',notificationsInspected:nodes.length};
 };

 return {assistantHandoffRequestProbe,platformLimitBannerProbe,handoffLimitProbe,terminalErrorNewChatProbe};
 };
})();
