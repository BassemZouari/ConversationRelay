'use strict';
// A manifest content script is not automatically loaded into a tab that was
// already open when Chrome loaded/reloaded the unpacked extension. Unlike the
// Auto Continue monitor, this independent status badge must also work on OFF tabs.
async function ensureBadge(id){
 const active=badgeReconnectInFlight.get(id);
 if(active)return active;
 const work=(async()=>{
  try{
   const tab=await chrome.tabs.get(id);
   if(!tab.url?.startsWith('https://chatgpt.com/'))return {ok:false,error:'not-chatgpt'};
   try{
    const status=await cs3SendBoundTabMessage(id,{type:'CS3_BADGE_PING'});
    if(status?.ok&&status.version===CONTENT_VERSION&&status.noticeControlsReady===true)return {ok:true,recovered:false};
   }catch(_e){}
   // Reinjecting replaces an old badge instance via its cleanup hook;
   // it never changes enabled, settings, pending sends, or COUNT.
   // The page might predate extension installation. Inject CSS and the single shared
   // controls module before status-badge: ui.actions() must never see undefined.
   const pinned=await cs3PinInjectionTarget(id);
   if(!pinned.ok)return {ok:false,error:'badge-document-unavailable:'+pinned.error};
   await chrome.scripting.insertCSS({target:pinned.target,files:[NOTICE_CONTROLS_CSS]});
   await chrome.scripting.executeScript({target:pinned.target,files:['src/smartcontinue/routes.js',...LOCALE_SCRIPTS,UI_LABELS_SCRIPT,TEACH_SCRIPT,GRAPHIC_TOOLTIP_SCRIPT,NOTICE_CONTROLS_SCRIPT,BADGE_BLOCKER_SCRIPT,BADGE_COMPOSER_SCRIPT,BADGE_SCRIPT]});
   if(!await cs3VerifyPinnedInjection(id,pinned))return {ok:false,error:'badge-document-changed-during-injection'};
   // status-badge.js intentionally boots 1800ms after window load. An
   // immediate ping after executeScript() can therefore race the boot even
   // when the injection succeeded. Poll boundedly against the *same*
   // document instead of reinjecting, and never treat a new SPA route as
   // proof that the original badge is ready.
   const badgeDeadline=Date.now()+6500;
   let lastBadgeStatus=null;
   do{
    if(!await cs3VerifyPinnedInjection(id,pinned))
     return {ok:false,error:'badge-document-changed-before-ready'};
    try{
     lastBadgeStatus=await cs3SendBoundTabMessage(id,{type:'CS3_BADGE_PING'},pinned.conversation);
     if(lastBadgeStatus?.ok&&lastBadgeStatus.version===CONTENT_VERSION&&lastBadgeStatus.noticeControlsReady===true)
      return {ok:true,recovered:true};
    }catch(_e){}
    if(Date.now()>=badgeDeadline)break;
    await new Promise(resolve=>setTimeout(resolve,350));
   }while(true);
   return {ok:false,error:'status-badge-or-notice-controls-not-ready-after-boot',
    diagnostic:{badgeResponded:!!lastBadgeStatus?.ok,
     versionMatches:lastBadgeStatus?.version===CONTENT_VERSION,
     noticeControlsReady:lastBadgeStatus?.noticeControlsReady===true}};
  }catch(e){return {ok:false,error:String(e)}}
 })();
 badgeReconnectInFlight.set(id,work);
 try{return await work}
 finally{if(badgeReconnectInFlight.get(id)===work)badgeReconnectInFlight.delete(id)}
}
// Chrome does not replace content scripts in already-open tabs after an extension reload.
// Serialize repair per tab to avoid duplicate instances and repeated DOM observers.
// v2.4.55: force:true re-injects even when the live monitor answers CS3_CONTENT_PING with the current version (a monitor that is
// alive but stuck in a silent branch). The old monitor is told to shut down first (existing CS3_SHUTDOWN), then a fresh one is injected.
async function ensureContent(id,{allowOff=false,force=false}={}){
  const existing=reconnectInFlight.get(id);
  if(existing)return existing;
  const work=(async()=>{
    try{
      const tab=await chrome.tabs.get(id);
      if(!tab.url?.startsWith('https://chatgpt.com/'))return {ok:false,error:'not-chatgpt'};
      const badge=await ensureBadge(id);
      if(!badge?.ok)return {ok:false,error:'badge-dependency-repair-failed: '+(badge?.error||'unknown')};
      {const light=await cs3LightTabEnabled(id);
        if(!light)return {ok:false,error:'tab-state-unavailable; retry on next wake'};
        if(!light.enabled&&!allowOff)return {ok:false,error:'tab-disabled; monitoring is not injected during DEBUG'};}
      let observed=null;
      try{
        observed=await cs3SendBoundTabMessage(id,{type:'CS3_CONTENT_PING'});
        if(observed?.ok && observed.contentVersion===CONTENT_VERSION && !force)
          return {ok:true,recovered:false,expectedVersion:CONTENT_VERSION};
      }catch(_e){}
      if(force){
        try{await cs3SendBoundTabMessage(id,{type:'CS3_SHUTDOWN'})}catch(_e){}
        await new Promise(resolve=>setTimeout(resolve,250));
      }
      const pinned=await cs3PinInjectionTarget(id);
      if(!pinned.ok)return {ok:false,error:'content-document-unavailable:'+pinned.error};
      await chrome.scripting.executeScript({target:pinned.target,files:['src/smartcontinue/routes.js',...LOCALE_SCRIPTS,UI_LABELS_SCRIPT,'src/content/modules/00b-countdown-ui.js','src/content/modules/01-conversation-history.js','src/smartcontinue/content/recognition.js','src/smartcontinue/content/timing.js','src/smartcontinue/content/smart.js','src/content/modules/02-handoff-detection.js','src/content/modules/04-delivery-probes.js','src/content/modules/05-continuation-send.js','src/content/modules/06a-auto-continue-receipt.js','src/content/modules/06-auto-continue.js','src/content/modules/07-diagnostics.js',NOTICE_CONTROLS_SCRIPT,'src/content/generated/content-runtime.js']});
      if(!await cs3VerifyPinnedInjection(id,pinned))return {ok:false,error:'content-document-changed-during-injection'};
      // Disable can race with an in-flight injection. If it did, immediately
      // shut down the newly injected monitor rather than leaving an orphan.
      const lightAfter=await cs3LightTabEnabled(id); // unreadable => keep the monitor; an explicit Disable sends its own shutdown
      if(lightAfter&&!lightAfter.enabled&&!allowOff){
        try{await cs3SendBoundTabMessage(id,{type:'CS3_SHUTDOWN'})}catch(_e){}
        return {ok:false,error:'tab-disabled-during-injection'};
      }
      const result=await cs3SendBoundTabMessage(id,{type:'CS3_CONTENT_PING'},pinned.conversation);
      if(!await cs3VerifyPinnedInjection(id,pinned))return {ok:false,error:'content-document-changed-after-injection'};
      if(result?.ok && result.contentVersion===CONTENT_VERSION)
        return {ok:true,recovered:true,expectedVersion:CONTENT_VERSION,previousVersion:observed?.contentVersion||null};
      return {ok:false,error:'content-version-mismatch; refresh the ChatGPT tab',
        expectedVersion:CONTENT_VERSION,observedVersion:result?.contentVersion||null,diagnostic:result};
    }catch(e){return {ok:false,error:String(e),expectedVersion:CONTENT_VERSION}}
  })();
  reconnectInFlight.set(id,work);
  try{return await work}
  finally{if(reconnectInFlight.get(id)===work)reconnectInFlight.delete(id)}
}
// A passive, one-shot DOM proof. Works even after the content monitor has
// been shut down. The worker does NOT trust an unverified page-message claim.
// A historical conversation-limit quote cannot qualify: a visible Start new
// chat CONTROL must be in the SAME short container as the platform text.
function platformLimitSnapshot(expectedSource='verified-platform-limit-alert'){
 const visible=el=>!!el?.isConnected&&el.getClientRects().length>0&&getComputedStyle(el).visibility!=='hidden';
 const label=el=>String(el?.innerText||el?.textContent||'').replace(/\s+/g,' ').trim();
 const start=text=>window.CS3_UI_LABELS?.match?.('startNewChat',text)||/^(?:start new chat|start a new chat|פתח שיחה חדשה|התחל שיחה חדשה)$/i.test(text);
 const banner=text=>window.CS3_UI_LABELS?.isLimitText?.(text)||/(?:you(?:'ve| have) reached the maximum length for this conversation|reached the maximum length for this (?:conversation|chat)|השיחה.{0,45}(?:מגבלת האורך|האורך המקסימלי))/i.test(text);
 let found=false;
 let verificationKind=null;
 // Independent terminal-failure policy: only a genuine native Start new chat
 // action in the very SAME short error container qualifies. An ordinary
 // app error, copied text, an absent Retry, or a hidden button alone does not.
 // This mode is invoked ONLY after 60+ seconds of the exact unanswered
 // extension Continue, and is rechecked again before navigating.
 if(expectedSource==='verified-terminal-response-failure'){
  const controls=Array.from(document.querySelectorAll('button,[role="button"]'));
  for(const button of controls){
   if(!visible(button)||button.disabled||button.closest('[id^="chatsequel"],[id^="relay-"],[class*="chatsequel"],[class*="MarkdownRoot"],[class*="DilResponseRoot"],.whitespace-pre-wrap,[data-testid="user-message"]'))continue;
   if(!start(label(button))&&!start(button.getAttribute('aria-label')||''))continue;
   for(let el=button.parentElement,d=0;el&&d<6;el=el.parentElement,d++){
    if(el.matches('main,nav,aside,header,[role="main"]')||el===document.body)break;
    const t=label(el);
    if(t.length<12||t.length>360)continue;
    if(!/(?:unknown error|something went wrong|this action couldn.t be completed|אירעה שגיאה|שגיאה לא ידועה)/i.test(t))continue;
    const retry=Array.from(el.querySelectorAll('button,[role="button"]')).some(b=>visible(b)&&/^(?:retry|try again|נסה שוב)$/i.test(label(b)));
    if(retry)continue;
    const css=getComputedStyle(el);
    const red=v=>{const m=/rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)/i.exec(v||'');if(!m)return false;const [r,g,b]=m.slice(1).map(Number);return r>125&&r>g*1.3&&r>b*1.2};
    let redProof=red(css.color)||red(css.borderColor)||red(css.backgroundColor);
    for(let p=el.parentElement,n=0;p&&n<2&&!redProof;p=p.parentElement,n++){
     const st=getComputedStyle(p);redProof=red(st.borderColor)||red(st.color)||red(st.backgroundColor);
    }
    if(!redProof)continue;
    found=true;verificationKind='inline-terminal-error-start-new-chat-no-retry';break;
   }
   if(found)break;
  }
  if(!found)return {verified:false,reason:'no-native-terminal-error-and-start-new-chat-proof'};
 }
 else if(expectedSource!=='verified-platform-limit-alert')return {verified:false,reason:'unknown-proof-source'};
 if(expectedSource==='verified-platform-limit-alert')for(const button of document.querySelectorAll('button,[role="button"]')){
  if(!visible(button)||button.disabled||button.closest('[class*="MarkdownRoot"],[class*="DilResponseRoot"],.whitespace-pre-wrap,[data-testid="user-message"],#relay-countdown,[id^="chatsequel-"]'))continue;
  if(!start(label(button))&&!start(button.getAttribute('aria-label')||''))continue;
  for(let el=button.parentElement,d=0;el&&d<9;el=el.parentElement,d++){
   if(el.matches('main,nav,aside,header,[role="main"],[role="navigation"]')||el===document.body||el===document.documentElement)break;
   const text=label(el);
   if(text.length>1000)break;
   if(banner(text)){found=true;break}
  }
  if(found)break;
 }
 // This function is executed through chrome.scripting.executeScript as an
 // independently serialized function. Do NOT rely on a content-script global:
 // even a live red platform banner can otherwise fail the final HANDOFF gate.
 // Mirror the strict first-party, red, composer-adjacent strip proof used by
 // CS3_UI_LABELS.standaloneLimitStrip, but keep this proof self-contained.
 verificationKind=verificationKind||(found?'inline-start-new-chat-banner':null);
 let snapshotReason='no-verified-platform-limit';
 if(!found&&expectedSource==='verified-platform-limit-alert'){
  const main=document.querySelector('main,[role="main"]');
  const composer=Array.from(document.querySelectorAll('[role="textbox"][contenteditable="true"],textarea[placeholder]'))
   .find(el=>visible(el)&&!el.closest('[class*="WritingBlock"],[class*="writing-block"],[role="dialog"]'));
  if(!main||!composer)snapshotReason='main-or-composer-missing';
  else{
   const editorRect=composer.getBoundingClientRect();
   const fragments=[
    'you have reached the maximum length for this conversation',"you've reached the maximum length for this conversation",
    'reached the maximum length for this conversation','מגבלת האורך','האורך המקסימלי',
    'maximale länge dieser unterhaltung','maximale länge dieses chats',
    'longitud máxima de esta conversación','longitud máxima de este chat',
    'longueur maximale de cette conversation','taille maximale de cette conversation',
    'comprimento máximo desta conversa','limite máximo desta conversa',
    'максимальной длины этого чата','максимальную длину этого разговора',
    'panjang maksimum percakapan ini','batas panjang percakapan',
    'bu sohbetin maksimum uzunluğuna','maksimum sohbet uzunluğuna',
    'độ dài tối đa của cuộc trò chuyện','giới hạn độ dài cuộc trò chuyện',
    '此对话的最大长度','此聊天的最大长度','对话长度上限',
    'この会話の最大長','会話の最大長','チャットの長さの上限',
    '이 대화의 최대 길이','대화 최대 길이',
    'الحد الأقصى لطول هذه المحادثة','الحد الأقصى لطول المحادثة',
    'حداکثر طول این گفتگو','حداکثر طول این مکالمه'
   ];
   const red=css=>{
    const m=/rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)/i.exec(css||'');
    if(!m)return false;
    const [r,g,b]=m.slice(1).map(Number);
    return r>=140&&r>g*1.35&&r>b*1.28;
   };
   const excluded='[data-message-author-role],[data-testid="user-message"],[data-testid^="conversation-turn-"],.whitespace-pre-wrap,[class*="MarkdownRoot"],[class*="DilResponseRoot"],.markdown,.prose,blockquote,pre,code,[contenteditable="true"],#relay-countdown,[id^="chatsequel"],[id^="relay-"],[class*="chatsequel"],[id^="cs3-"],[class*="cs3-"]';
   const candidates=Array.from(main.querySelectorAll('p,span,div,[role="alert"],[role="status"]')).slice(-1200);
   let textMatch=false,nearComposer=false,styleMatch=false;
   for(const el of candidates){
    if(!visible(el)||el.closest(excluded))continue;
    const t=label(el);
    if(t.length<50||t.length>350)continue;
    const normalized=t.toLocaleLowerCase().replace(/[’]/g,"'");
    const textOk=/^you(?:'ve| have) reached the maximum length for this conversation\b/i.test(normalized)||
     fragments.some(s=>normalized.includes(s));
    if(!textOk)continue;
    textMatch=true;
    const box=el.getBoundingClientRect();
    if(box.width<150||box.height<8||box.top<0||box.bottom>editorRect.bottom||
       editorRect.top-box.bottom>600||box.right<editorRect.left-150||box.left>editorRect.right+150)continue;
    nearComposer=true;
    let styleProof=red(getComputedStyle(el).color);
    for(let parent=el,n=0;parent&&n<3&&!styleProof;parent=parent.parentElement,n++){
     const css=getComputedStyle(parent);
     styleProof=red(css.borderColor)||red(css.borderTopColor)||red(css.borderBottomColor);
    }
    if(!styleProof)continue;
    styleMatch=true;
    found=true;
    verificationKind='visible-red-platform-limit-strip';
    break;
   }
   if(!found)snapshotReason=!textMatch?'no-matching-platform-text':!nearComposer?'platform-text-not-near-composer':!styleMatch?'platform-text-not-red':'no-verified-platform-limit';
  }
 }
 if(!found)return {verified:false,reason:snapshotReason};
 const main=(()=>{const a=Array.from(document.querySelectorAll('main'));return a.find(m=>m.getClientRects().length>0)||a[0]||document.querySelector('[role="main"]')||document.body})();
 // Preserve document order. The old implementation concatenated all user
 // bubbles before all assistant blocks, reversing their actual interleaving.
 // Skip nested renderer roots to avoid duplicating the same assistant text.
 const contextText=el=>String(el?.innerText||el?.textContent||'').replace(/\n{3,}/g,'\n\n').trim();
 const excerptText=el=>{const v=contextText(el);return v.length<=5000?v:v.slice(0,2800)+'\n[...middle omitted...]\n'+v.slice(-2100)};
 const gathered=Array.from(main.querySelectorAll('.whitespace-pre-wrap,[class*="MarkdownRoot"],[class*="DilResponseRoot"]'))
  .filter(el=>visible(el))
  .filter(el=>{
   if(el.matches('.whitespace-pre-wrap'))return !el.closest('[class*="MarkdownRoot"],[class*="DilResponseRoot"]');
   return !el.parentElement?.closest('[class*="MarkdownRoot"],[class*="DilResponseRoot"]');
  })
  .map(el=>({role:el.matches('.whitespace-pre-wrap')?'User':'Assistant',text:excerptText(el),
   fullText:contextText(el),sourceMessageId:el.getAttribute('data-message-id')||el.closest('[data-message-id]')?.getAttribute('data-message-id')||''}))
  .filter(x=>x.text.length>5);
 const turns=(gathered.length>95?[...gathered.slice(0,5),...gathered.slice(-90)]:gathered)
  .map(({fullText,sourceMessageId,...t})=>t);
 const archiveTurns=gathered.map(t=>({role:t.role,text:t.fullText,sourceMessageId:t.sourceMessageId}));
 return {verified:true,source:expectedSource,verificationKind,conversation:(/^\/c\/([0-9a-f-]{36})(?:\/|$)/i.exec(location.pathname)||[])[1]?.toLowerCase()||null,title:document.title.slice(0,220),turns,archiveTurns,contextMethod:'visible-dom-chronological',mayBeIncomplete:true};
}
// Explicit popup rescue: independent of the automatic content monitor.
// A source page may have stopped responding to CS3_CHECK or Auto Continue;
// inspect the DOM in an isolated, one-time execution instead of trusting that
// the monitor or its cached message-role classification is still functioning.
function manualHandoffSnapshot(){
 const conv=(/^\/c\/([0-9a-f-]{36})(?:\/|$)/i.exec(location.pathname)||[])[1]?.toLowerCase()||null;
 const main=(()=>{const a=Array.from(document.querySelectorAll('main'));return a.find(m=>m.getClientRects().length>0)||a[0]||document.querySelector('[role="main"]')||null})();
 if(!conv||!main)return {ok:false,error:'conversation-main-not-found',conversation:conv};
 const visible=node=>!!node?.isConnected&&node.getClientRects().length>0&&getComputedStyle(node).visibility!=='hidden';
 const content=node=>String(node?.innerText||node?.textContent||'').replace(/\n{3,}/g,'\n\n').trim();
 const excerpt=node=>{const t=content(node);return t.length<=5600?t:t.slice(0,3100)+'\n[...middle omitted...]\n'+t.slice(-2400)};
 // Use only established ChatGPT turn containers when present. Fall back to
 // the same source DOM primitives as the existing evidence-only HANDOFF.
 const canonical=[...main.querySelectorAll('[data-message-author-role]')]
  .filter(node=>visible(node)&&!node.parentElement?.closest('[data-message-author-role]'))
  .map(node=>({role:node.getAttribute('data-message-author-role')==='assistant'?'Assistant':
   node.getAttribute('data-message-author-role')==='user'?'User':'Unknown',text:excerpt(node),
   fullText:content(node),sourceMessageId:node.getAttribute('data-message-id')||node.closest('[data-message-id]')?.getAttribute('data-message-id')||''}))
  .filter(x=>x.role!=='Unknown'&&x.text.length>1);
 const fallback=[...main.querySelectorAll('.whitespace-pre-wrap,[class*="MarkdownRoot"],[class*="DilResponseRoot"]')]
  .filter(node=>visible(node)&&!node.closest('form,[role="dialog"],#relay-countdown,[id^="chatsequel-"],#relay-handoff-automatic,[class*="WritingBlock"]'))
  .filter(node=>node.matches('.whitespace-pre-wrap')?!node.closest('[class*="MarkdownRoot"],[class*="DilResponseRoot"]'):
   !node.parentElement?.closest('[class*="MarkdownRoot"],[class*="DilResponseRoot"]'))
  .map(node=>({role:node.matches('.whitespace-pre-wrap')?'User':'Assistant',text:excerpt(node),
   fullText:content(node),sourceMessageId:node.getAttribute('data-message-id')||node.closest('[data-message-id]')?.getAttribute('data-message-id')||''}))
  .filter(x=>x.text.length>1);
 // ChatGPT virtualizes turns: one canonical User container does NOT prove
 // that the visible Assistant answer is absent. If the canonical collection
 // misses Assistant, use the visibly rendered Markdown/DIL evidence instead.
 // Never synthesize an Assistant turn or rely on saved text as live evidence.
 const canonicalHasAssistant=canonical.some(t=>t.role==='Assistant'&&t.text.length>=30);
 const fallbackHasAssistant=fallback.some(t=>t.role==='Assistant'&&t.text.length>=30);
 const useFallback=!canonicalHasAssistant&&fallbackHasAssistant;
 const turns=useFallback||!canonical.length?fallback:canonical;
 return {ok:true,conversation:conv,title:document.title.slice(0,220),
  turns:(turns.length>95?[...turns.slice(0,5),...turns.slice(-90)]:turns).map(({fullText,sourceMessageId,...t})=>t),
  archiveTurns:turns.map(t=>({role:t.role,text:t.fullText,sourceMessageId:t.sourceMessageId})),
  extractedCount:turns.length,contextMethod:useFallback?'rendered-chat-dom-assistant-recovery':canonical.length>=1?'explicit-turn-role-dom':'rendered-chat-dom',
  canonicalHasAssistant,fallbackHasAssistant,mayBeIncomplete:true};
}
// One-shot preflight for an explicit retry of a FAILED HANDOFF. The source
// tab must be the currently displayed conversation, with no unsent user draft.
// Never clear a draft or an attachment to make room for the transfer.
function handoffRestartComposerProbe(options={}){
 const visible=el=>!!el?.isConnected&&el.getClientRects().length>0&&getComputedStyle(el).visibility!=='hidden';
 const candidates=[...document.querySelectorAll('form [contenteditable="true"][role="textbox"],form [contenteditable="true"][aria-label],form textarea,#prompt-textarea,[data-testid="prompt-textarea"]')];
 const editor=candidates.find(el=>visible(el)&&!el.closest('[role="dialog"],[class*="WritingBlock"]'));
 if(!editor)return {ok:false,reason:'source-composer-unavailable'};
 const form=editor.closest('form');
 if(!form)return {ok:false,reason:'source-composer-form-unavailable'};
 const text=editor.tagName==='TEXTAREA'?editor.value:(editor.innerText||editor.textContent||'');
 const draft=String(text||'').trim();
 if(draft && !options.allowTextDraft)return {ok:false,reason:'source-has-unsent-draft'};
 if(draft.length>6000)return {ok:false,reason:'source-text-draft-too-long'};
 // A populated file input is direct evidence even if the input is hidden.
 if([...form.querySelectorAll('input[type="file"]')].some(el=>el.files?.length))
  return {ok:false,reason:'source-has-file-attachment',attachmentEvidence:'selected-file-input'};
 // Toolbar/model-selector icons belong to the composer <form> too. Their
 // presence alone must NOT be interpreted as an unsent attachment.
 // Only explicit file-preview containers, removal controls, or real media
 // in the editable area / non-interactive preview area block navigation.
 const accessory=el=>!!el.closest('button,[role="button"],a,[role="menuitem"],[role="option"],label,[role="menu"],[role="listbox"],[role="dialog"],[class*="WritingBlock"]');
 const previewId=/(?:^|[-_])(?:attachment|file|upload|image)[-_]?(?:preview|thumbnail|chip|card|tile|item)(?:[-_]|$)|(?:^|[-_])(?:preview|thumbnail)[-_]?(?:attachment|file|upload|image)(?:[-_]|$)/i;
 const previewEl=[...form.querySelectorAll('[data-testid]')].find(el=>{
  const id=el.getAttribute('data-testid')||'';
  // A preview tile may itself be clickable; ignore only action names such
  // as file-preview-button / attachment-picker-trigger, not thumbnail chips.
  return visible(el)&&previewId.test(id)&&!/(?:^|[-_])(?:button|trigger|picker|menu|action|control)(?:[-_]|$)/i.test(id)&&
   !el.closest('[role="dialog"],[role="menu"],[role="listbox"],[class*="WritingBlock"]');
 });
 if(previewEl)return {ok:false,reason:'source-may-have-unsent-attachment',attachmentEvidence:'file-preview-container'};
 const removeFile=/(?:remove|delete|discard|cancel|clear|הסר|מחק|הסרה).{0,35}(?:file|attachment|upload|image|photo|קובץ|קובץ מצורף|תמונה)|(?:file|attachment|upload|image|photo|קובץ|תמונה).{0,35}(?:remove|delete|discard|cancel|clear|הסר|מחק)/i;
 const removalControl=[...form.querySelectorAll('button,[role="button"]')].find(el=>visible(el)&&removeFile.test(el.getAttribute('aria-label')||el.getAttribute('title')||''));
 if(removalControl)return {ok:false,reason:'source-may-have-unsent-attachment',attachmentEvidence:'attachment-removal-control'};
 let ignoredToolbarMedia=0;
 for(const el of form.querySelectorAll('img,video,canvas,object,embed')){
  if(!visible(el))continue;
  if(accessory(el)){ignoredToolbarMedia++;continue;}
  // Inline pasted media in the editable message is never safe to discard.
  if(editor.contains(el))return {ok:false,reason:'source-may-have-unsent-attachment',attachmentEvidence:'inline-editor-media'};
  const rect=el.getBoundingClientRect();
  const src=String(el.currentSrc||el.src||el.getAttribute('src')||'');
  // A substantial media thumbnail outside the controls is also a preview,
  // even when ChatGPT changes its data-testid/class names.
  if(src.startsWith('blob:')||(rect.width>=40&&rect.height>=40))
   return {ok:false,reason:'source-may-have-unsent-attachment',attachmentEvidence:'media-preview'};
 }
 // Determine the actual mode from this conversation's native composer,
 // not from the account-wide last-used selector or a generic thinking chip.
 // Work progress is supporting evidence only when tied to a native agent turn.
 const composerLabels=[editor.getAttribute('aria-label'),editor.getAttribute('data-placeholder'),
  editor.getAttribute('placeholder'),editor.querySelector('[data-placeholder]')?.getAttribute('data-placeholder'),
  form.getAttribute('aria-label'),
  ...[...form.querySelectorAll('[data-placeholder],[aria-placeholder],[placeholder]')].slice(0,12)
   .flatMap(el=>[el.getAttribute('data-placeholder'),el.getAttribute('aria-placeholder'),el.getAttribute('placeholder')]),
  ...[...form.querySelectorAll('p,span')].filter(el=>visible(el)&&el.children.length===0).slice(0,30).map(el=>el.textContent)
 ].filter(Boolean).map(v=>String(v).trim().replace(/\s+/g,' '));
 const nativeComposerMode=composerLabels.some(v=>/^Work with ChatGPT$/i.test(v))?'work':
  composerLabels.some(v=>/^(?:Ask ChatGPT|Ask anything|Message ChatGPT|שאלו את ChatGPT|שאל את ChatGPT)$/i.test(v))?'chat':null;
 const main=document.querySelector('main,[role="main"]');
 const taskTurn=!!main?.querySelector('[data-chatgpt-agent-turn-start]');
 const workProgress=taskTurn&&[...main.querySelectorAll('button')].some(el=>{
  if(!visible(el)||el.closest('aside,nav,form,[role="dialog"],'+
    '[data-message-author-role="user"],[data-author-role="user"],[id^="chatsequel-"],[id^="relay-"]'))return false;
  const label=String(el.textContent||'').trim().replace(/\s+/g,' ');
  return /^Worked for \d+(?:[.,]\d+)?\s*(?:s|m|h|seconds?|minutes?|hours?)(?:\s*\d+\s*(?:s|m))?$/i.test(label)||
   /^Working(?:\s*\.{1,3}|\s+for\s+\d+\s*(?:s|m|h))?$/i.test(label);
 });
 // The composer is the strongest CURRENT-conversation evidence, including
 // after assistant turns are virtualized. Task evidence fills missing labels.
 const sourceMode=nativeComposerMode||(workProgress?'work':'unknown');
 // Only native ChatGPT generation controls count. The always-present
 // Conversation Relay brown notice also has a Stop button, which must NEVER turn
 // a completed response into a false generation-active navigation failure.
 const stopSelector=(window.CS3_UI_LABELS?.btn?.('stop')||'button[aria-label="Stop"]')+',button[data-testid="stop-button"]';
 const nativeStop=[...document.querySelectorAll(stopSelector)].some(button=>
  visible(button)&&!button.closest('[id^="chatsequel-"],[id^="relay-"],#relay-handoff-automatic,#relay-countdown,#relay-pause-notice,.cs3-notice-row,[data-cs3-no-tooltip],nav,aside,[role="dialog"]')&&
  (form.contains(button)||button.getAttribute('data-testid')==='stop-button'));
 if(nativeStop)return {ok:false,reason:'generation-active'};
 if(draft && options.allowTextDraft){
  if(options.expectedDraft!==undefined && draft!==options.expectedDraft)
   return {ok:false,reason:'source-text-draft-changed'};
  return {ok:true,reason:'source-text-draft-verified',draftText:draft,draftPresent:true,ignoredToolbarMedia,sourceMode};
 }
 if(options.expectedDraft!==undefined && options.expectedDraft!=='')
  return {ok:false,reason:'source-text-draft-changed'};
 return {ok:true,reason:'source-composer-empty-and-safe',draftPresent:false,ignoredToolbarMedia,sourceMode};
}
// A long ChatGPT thread may be virtualized: never pretend that visible DOM
// excerpts constitute a full export or a verified summary of prior research.
// V2 HANDOFF content is generated in the worker from a source-bound DOM
// snapshot, not from a page-provided (untrusted) legacy prompt.

async function recoveredContextPayload(conv,snapshot,ledger){
 const previous=typeof ledger?.lastDone==='string'?ledger.lastDone.split('|').slice(3).join('|'):'';
 return cs3V2HandoffBriefWithBase({
  title:snapshot.title,conversation:conv,turns:snapshot.turns||[],fullTurns:snapshot.archiveTurns,previousReply:previous,
  trigger:'Verified platform conversation-length limit; recovered from currently visible page content'
 });
}
async function recoveredContextPrompt(conv,snapshot,ledger){
 return (await recoveredContextPayload(conv,snapshot,ledger)).prompt;
}
// A two-stage automatic HANDOFF survives popup closure and Chrome worker idle.
// Stage 1: 30 seconds until opening the new chat and putting a draft in it.
// Stage 2: 15 seconds with editable draft visible, then exactly one Send.
