'use strict';
// SmartContinue-owned module (not vendor code). Response recognition.
// Injected right after the vendor src/content/modules/01-conversation-history.js
// (see engine/modules/02-content-probes.js) and REPLACES its `history` factory
// while keeping the interface (plus additive helpers). Registered as an
// intentional replacement in REPLACED.md; review it whenever upstream changes
// the vendor history factory or its consumers.
//
// ChatGPT ships several transcript renderers at once: legacy conversation-turn
// articles with data-message-author-role, a virtualized-turn renderer with
// obfuscated classes, and the "octane" renderer (li[data-message-role]). The
// upstream recognizer required reply-body CSS classes (DilResponseRoot,
// MarkdownRoot, .markdown, .prose) and so recognized NO assistant turn in the
// virtualized layout (DEBUG 2026-12-01: assistantCount 0, readAloud 2).
//
// This module reads ONE document-ordered stream of independent evidence:
//   role    data-message-author-role / data-message-role / data-turn elements
//   lead    accessible turn headings ("You said:", "ChatGPT said:")
//   content user bubbles and assistant markdown roots (where the layout has them)
//   weak    legacy .whitespace-pre-wrap user bubble surface
//   trail   native turn actions (Copy message / Edit message for the user;
//           Read aloud / Regenerate / Good|Bad response / Copy response for replies)
// and segments messages strictly by DOM order. Containers do not matter, so a
// virtualized container that holds both a user and an assistant message is
// split correctly. A message body is the DOM range between boundaries.
//
// Recognition never authorizes a Send. Completion and stability gates remain
// in 06-auto-continue.js and the worker claim protocol. Asymmetric risk rule:
// user evidence is accepted cheaply (it only suppresses sends); an assistant
// tail needs positive assistant evidence. When the tail is uncertain the
// history is truncated after the latest user turn (so no OLDER reply can be
// mistaken for the latest) and a precise reason is reported.
(()=>{
 const F=window.__CS3ContentFactories=window.__CS3ContentFactories||Object.create(null);
 F.conversationFromPath=path=>scChatPageIdentity(path,'').conversation||'';

 F.recognition=({B})=>{
  const sel=key=>{try{return B(key)||''}catch(_e){return ''}};
  const norm=v=>String(v??'').normalize('NFKC').replace(/[​-‏‪-‮⁦-⁩]/g,'')
   .replace(/\s+/gu,' ').trim().toLocaleLowerCase();
  const labelMatch=(key,el)=>{try{return !!window.CS3_UI_LABELS?.matchControl?.(key,el)}catch(_e){return false}};
  // Native labels missing from the upstream dictionary. Generic "Copy" is
  // deliberately absent: it also appears on user turns and code blocks.
  const EXTRA={
   strongAssistantAction:['Good response','Bad response','Gute Antwort','Schlechte Antwort','Bonne réponse','Mauvaise réponse',
    'Buena respuesta','Mala respuesta','Boa resposta','Resposta ruim','Хороший ответ','Плохой ответ','תגובה טובה','תגובה גרועה'],
   assistantAction:['Copy response','Antwort kopieren','Copier la réponse','Copiar respuesta','Copiar resposta','Копировать ответ','העתק תגובה'],
   userAction:['Edit message','Nachricht bearbeiten','Modifier le message','Editar mensaje','Editar mensagem','Редактировать сообщение','ערוך הודעה','עריכת הודעה'],
   assistantLabel:['ChatGPT said:','ChatGPT hat gesagt:','ChatGPT a dit :','ChatGPT a dit:','ChatGPT dijo:','ChatGPT disse:','ChatGPT сказал:','ChatGPT אמר:'],
   userLabel:['You said:','Du hast gesagt:','Vous avez dit :','Vous avez dit:','Dijiste:','Você disse:','Вы сказали:','אמרת:']
  };
  const extra=Object.fromEntries(Object.entries(EXTRA).map(([k,v])=>[k,new Set(v.map(norm))]));
  const ariaSel=list=>list.map(s=>'button[aria-label="'+s.replace(/\\/g,'\\\\').replace(/"/g,'\\"')+'"]').join(',');
  const ROLE_SEL='[data-message-author-role],[data-message-role],[data-turn="user"],[data-turn="assistant"]';
  const USER_CONTENT_SEL='[data-user-message-bubble],[data-testid="user-message"],[class*="user-message-bubble"]';
  const USER_WEAK_SEL='.whitespace-pre-wrap';
  const ASSISTANT_CONTENT_SEL='[data-assistant-markdown-root],[class*="DilResponseRoot"],[class*="MarkdownRoot"],.markdown,.prose';
  const USER_ACTION_SEL='[data-user-message-actions]';
  const STRONG_ASSISTANT_TESTIDS='[data-testid="voice-play-turn-action-button"],[data-testid="good-response-turn-action-button"],[data-testid="bad-response-turn-action-button"]';
  const ASSISTANT_ACTION_SEL='[data-assistant-message-actions],'+STRONG_ASSISTANT_TESTIDS;
  // Only accessible turn headings: attribution headings, aria-labelled
  // headings and visually hidden (sr-only) headings. Visible headings inside a
  // reply are never turn boundaries.
  const HEADING_SEL='[data-message-attribution],h1.sr-only,h2.sr-only,h3.sr-only,h4.sr-only,h5.sr-only,h6.sr-only,'+
   'h1[aria-label],h2[aria-label],h3[aria-label],h4[aria-label],h5[aria-label],h6[aria-label],[role="heading"][aria-label]';
  const UNIT_SEL='[data-virtualized-turn],[data-testid^="conversation-turn"],li[data-message-role],article[data-turn]';
  const STREAMING_SEL='[data-message-streaming],[data-is-streaming="true"],.result-streaming';
  let evidenceSelector='';
  const evidenceSel=()=>evidenceSelector||(evidenceSelector=[ROLE_SEL,USER_CONTENT_SEL,USER_WEAK_SEL,ASSISTANT_CONTENT_SEL,
   USER_ACTION_SEL,ASSISTANT_ACTION_SEL,HEADING_SEL,sel('readAloud'),sel('regenerate'),sel('copyMessage'),sel('editMessage'),
   ariaSel(EXTRA.strongAssistantAction),ariaSel(EXTRA.assistantAction),ariaSel(EXTRA.userAction)].filter(Boolean).join(','));
  // Page chrome and the extension's own UI never contribute evidence.
  const EXT_UI_SEL='[id^="chatsequel-"],[id^="relay-"],[id^="cs3-"],[data-chatsequel-ui]';
  const TEXT_CHROME_SEL='nav,aside,header,footer,form,[role="dialog"],[role="alertdialog"],'+EXT_UI_SEL;
  const EVIDENCE_CHROME_SEL=TEXT_CHROME_SEL+',[contenteditable="true"]';
  const inChrome=el=>!!el.closest(EVIDENCE_CHROME_SEL);
  const hasBox=el=>{
   if(!el||!el.isConnected)return false;
   if(el.getClientRects().length)return true;
   const cs=getComputedStyle(el);
   if(cs.display==='contents')return Array.from(el.children).some(c=>c.getClientRects().length>0);
   return false;
  };
  // Hover toolbars may be display:none until hovered. Accept a hidden control
  // only when a near ancestor (its message area) is mounted. A whole hidden
  // (virtualized duplicate) turn is rejected.
  const controlMounted=el=>{
   if(hasBox(el))return true;
   let n=el.parentElement;
   for(let d=0;n&&d<3;d++,n=n.parentElement)if(hasBox(n))return true;
   return false;
  };
  const headingRole=el=>{
   if(el.closest(ASSISTANT_CONTENT_SEL))return '';
   const raw=el.getAttribute('aria-label')||el.textContent||'';
   if(raw.length>48)return '';
   const v=norm(raw);
   if(!v)return '';
   if(extra.assistantLabel.has(v))return 'assistant';
   if(extra.userLabel.has(v))return 'user';
   if(v.endsWith(':')&&v.startsWith('chatgpt')&&v.length<=32)return 'assistant';
   return '';
  };
  const buttonInfo=el=>{
   const label=norm(el.getAttribute('aria-label')||el.getAttribute('title')||'');
   if(el.matches(STRONG_ASSISTANT_TESTIDS)||labelMatch('readAloud',el)||labelMatch('regenerate',el)||extra.strongAssistantAction.has(label))
    return {role:'assistant',strong:true};
   if(el.matches(ASSISTANT_ACTION_SEL)||extra.assistantAction.has(label))return {role:'assistant',strong:false};
   if(labelMatch('copyMessage',el)||labelMatch('editMessage',el)||extra.userAction.has(label))return {role:'user',strong:false};
   return null;
  };
  const classify=el=>{
   const r=el.getAttribute('data-message-author-role')??el.getAttribute('data-message-role')??el.getAttribute('data-turn');
   if(r!==null)return r==='user'||r==='assistant'?{role:r,kind:'role'}:null;
   if(el.matches('button,[role="button"]')){const b=buttonInfo(el);return b?{role:b.role,kind:'trail',strong:b.strong}:null}
   if(el.matches(USER_ACTION_SEL))return {role:'user',kind:'trail'};
   if(el.matches(ASSISTANT_ACTION_SEL))return {role:'assistant',kind:'trail',strong:false};
   if(el.matches(HEADING_SEL)){const role=headingRole(el);return role?{role,kind:'lead'}:null}
   if(el.matches(ASSISTANT_CONTENT_SEL))return el.parentElement?.closest(ASSISTANT_CONTENT_SEL)?null:{role:'assistant',kind:'content'};
   if(el.matches(USER_CONTENT_SEL)){
    if(el.closest(ASSISTANT_CONTENT_SEL)||el.parentElement?.closest(USER_CONTENT_SEL))return null;
    return {role:'user',kind:'content'};
   }
   if(el.matches(USER_WEAK_SEL)){
    if(el.closest(ASSISTANT_CONTENT_SEL+','+USER_CONTENT_SEL+',pre,code')||el.parentElement?.closest(USER_WEAK_SEL))return null;
    return {role:'user',kind:'weak'};
   }
   return null;
  };
  const follows=(a,b)=>!!a&&!!b&&a!==b&&!!(a.compareDocumentPosition(b)&Node.DOCUMENT_POSITION_FOLLOWING);

  // ---- Range text without controls (deterministic, no layout reads) ----
  const SKIP_TAGS=new Set(['BUTTON','svg','SVG','STYLE','SCRIPT','NOSCRIPT','TEMPLATE','TEXTAREA','INPUT','SELECT']);
  const BLOCK_TAGS=new Set(['P','DIV','LI','UL','OL','H1','H2','H3','H4','H5','H6','PRE','TABLE','TR','BLOCKQUOTE','SECTION',
   'ARTICLE','HR','BR','DL','DT','DD','FIGURE','FIGCAPTION']);
  const skipElement=el=>SKIP_TAGS.has(el.tagName)||el.hidden||el.getAttribute('aria-hidden')==='true'||
   el.getAttribute('role')==='button'||el.matches(TEXT_CHROME_SEL)||(el.matches(HEADING_SEL)&&!!headingRole(el));
  const nextAfter=(node,scope)=>{let n=node;while(n&&n!==scope&&!n.nextSibling)n=n.parentNode;return n&&n!==scope?n.nextSibling:null};
  const rangeStart=(scope,start)=>{
   let from=!start?scope.firstChild:start.after?nextAfter(start.node,scope):start.node;
   if(from){
    let skipped=null;
    for(let n=from.parentNode;n&&n!==scope;n=n.parentNode)if(n.nodeType===1&&skipElement(n))skipped=n;
    if(skipped)from=nextAfter(skipped,scope);
   }
   return from;
  };
  // start/end: {node, after:boolean} or null (= scope start / scope end).
  const walkRange=(scope,start,end,visit)=>{
   if(!scope)return;
   let n=rangeStart(scope,start);
   const stop=!end?null:end.after?nextAfter(end.node,scope):end.node;
   while(n){
    if(n===stop)return;
    let descend=false;
    if(n.nodeType===1){
     if(skipElement(n)){if(stop&&n.contains(stop))return}
     else{if(visit(n)===false)return;descend=!!n.firstChild}
    }else if(n.nodeType===3&&visit(n)===false)return;
    n=descend?n.firstChild:nextAfter(n,scope);
   }
  };
  const textBetween=(scope,start,end,limit=200000,proseOnly=false)=>{
   let out='';
   walkRange(scope,start,end,n=>{
    if(proseOnly&&(n.nodeType===1?n:n.parentElement)?.closest('pre,code,blockquote,q,.sr-only'))return true;
    if(n.nodeType===3){const t=n.nodeValue;if(t&&/\S/.test(t))out+=t.replace(/[\t\r\n ]+/g,' ')}
    else if(BLOCK_TAGS.has(n.tagName)&&out&&!out.endsWith('\n'))out+='\n';
    return out.length<limit;
   });
   return out.split('\n').map(x=>x.trim()).filter(Boolean).join('\n');
  };
  // Lowest common ancestor that strictly contains every node.
  const lca=nodes=>{
   if(!nodes.length)return null;
   let c=nodes[0];
   for(const n of nodes)while(c&&!c.contains(n))c=c.parentElement;
   if(c&&nodes.includes(c))c=c.parentElement;
   return c;
  };
  const nativeId=el=>{
   if(!el?.getAttribute)return '';
   const direct=el.getAttribute('data-message-id')||'';
   if(direct)return direct;
   const own=el.closest('[data-message-id]')?.getAttribute('data-message-id');
   if(own)return own;
   const roleNode=el.closest('[data-message-role][id],[data-message-author-role][id]');
   if(roleNode&&/^[0-9a-f][0-9a-f-]{15,}$/i.test(roleNode.id))return roleNode.id;
   const inner=el.querySelectorAll('[data-message-id]');
   if(inner.length)return inner[inner.length-1].getAttribute('data-message-id')||'';
   return el.getAttribute('data-turn-id')||el.closest('[data-turn-id]')?.getAttribute('data-turn-id')||'';
  };
  // Highest ancestor of `from` below `scope` that contains no other message's evidence.
  const representative=(from,scope,prevBoundary,nextBoundary)=>{
   let node=from;
   while(node?.parentElement&&node.parentElement!==scope&&scope?.contains(node.parentElement)){
    const p=node.parentElement;
    if((prevBoundary&&p.contains(prevBoundary))||(nextBoundary&&p.contains(nextBoundary)))break;
    node=p;
   }
   return node;
  };
  // One full scan. Pure DOM read: no timers, observers or writes.
  const scan=main=>{
   const raw=main?Array.from(main.querySelectorAll(evidenceSel())):[];
   const events=[];
   const counts={role:0,lead:0,content:0,weak:0,trail:0,hidden:0,chrome:0,units:0};
   for(const el of raw){
    if(inChrome(el)){counts.chrome++;continue}
    const c=classify(el);
    if(!c)continue;
    if(c.kind==='trail'?!controlMounted(el):!hasBox(el)){counts.hidden++;continue}
    counts[c.kind]++;
    events.push({el,role:c.role,kind:c.kind,strong:!!c.strong});
   }
   const units=main?Array.from(main.querySelectorAll(UNIT_SEL)).filter(u=>!inChrome(u)&&hasBox(u)):[];
   counts.units=units.length;
   const explicit=main?.querySelector('[data-conversation-transcript]');
   let scope=null;
   if(explicit&&!inChrome(explicit)&&events.every(e=>explicit.contains(e.el)))scope=explicit;
   else scope=lca([...units,...events.map(e=>e.el)]);
   if(!scope||(main&&!main.contains(scope)))scope=main;
   const msgs=[];let cur=null;
   const open=(ev,implicit)=>{
    cur={role:ev.role,events:[ev],roleEls:ev.kind==='role'?[ev.el]:[],trails:ev.kind==='trail'?[ev]:[],
     implicit:!!implicit,native:ev.kind==='role',lead:ev.kind==='lead',content:ev.kind==='content',weak:ev.kind==='weak',
     conflicts:0,sameRoleGap:false};
    msgs.push(cur);
   };
   const add=ev=>{
    cur.events.push(ev);
    if(ev.kind==='trail')cur.trails.push(ev);
    else if(ev.kind==='content')cur.content=true;
    else if(ev.kind==='weak')cur.weak=true;
    else if(ev.kind==='lead')cur.lead=true;
   };
   for(const ev of events){
    const {el,role,kind}=ev;
    const container=cur&&cur.roleEls.find(r=>r.contains(el));
    if(container&&el!==container){
     if(role===cur.role){add(ev);continue}
     if(kind==='weak'||kind==='content')continue; // e.g. a pre-wrap block inside a native reply
     cur.conflicts++;continue;
    }
    if(kind==='role'){
     if(cur&&cur.role===role&&!cur.trails.length){add(ev);cur.roleEls.push(el);cur.native=true;continue}
     open(ev,false);continue;
    }
    if(kind==='lead'){open(ev,false);continue}
    if(kind==='content'||kind==='weak'){
     if(cur&&cur.role===role&&!cur.trails.length){add(ev);continue}
     open(ev,false);continue;
    }
    // trail
    if(cur&&cur.role===role){
     if(!cur.trails.length){add(ev);continue}
     // Another toolbar of the same role: same toolbar group, or a new message
     // whose opposite-role boundary was not recognized.
     const gap=textBetween(scope,{node:cur.trails.at(-1).el,after:true},{node:el,after:false},200);
     if(!gap){add(ev);continue}
     open(ev,true);cur.sameRoleGap=true;continue;
    }
    open(ev,true);
   }
   const bodyEvent=m=>m.events.find(e=>e.kind!=='trail')||null;
   for(let i=0;i<msgs.length;i++){
    const m=msgs[i],prev=msgs[i-1],next=msgs[i+1],b=bodyEvent(m);
    m.start=m.implicit||!b?(prev?{node:prev.events.at(-1).el,after:true}:null):{node:b.el,after:false};
    if(next){
     const nb=bodyEvent(next);
     m.end=next.implicit||!nb?{node:m.events.at(-1).el,after:true}:{node:nb.el,after:false};
    }else m.end=m.trails.length?{node:m.trails.at(-1).el,after:true}:null;
    m.prevBoundary=prev?prev.events.at(-1).el:null;
    m.nextBoundary=next?next.events[0].el:null;
    const from=m.roleEls.at(-1)||(b?b.el:m.events[0].el);
    m.node=m.roleEls.length===1?m.roleEls[0]:representative(from,scope,m.prevBoundary,m.nextBoundary);
    m.strongTrail=m.trails.some(t=>t.strong);
   }
   const completeMarkerFamily=!!main?.querySelector('[data-message-complete]');
   return {scope,events,msgs,counts,completeMarkerFamily};
  };
  const streamingWithin=(roleEls,node)=>[...roleEls,node].filter(Boolean).some(el=>
   el.matches?.(STREAMING_SEL)||!!el.querySelector?.(STREAMING_SEL));
  return {scan,textBetween,walkRange,nativeId,streamingWithin,follows,hasBox,controlMounted,inChrome,norm,STREAMING_SEL};
 };

 F.history=({B,perfAudit,activeGeneration,hasVisibleStop,manualTailAccept})=>{
  const R=F.recognition({B});
  const conversation=()=>F.conversationFromPath(location.pathname);
  const isRendered=el=>{
   if(!el||!el.isConnected)return false;
   const cs=getComputedStyle(el);
   if(cs.visibility==='hidden'||cs.display==='none')return false;
   if(el.getClientRects().length)return true;
   if(cs.display==='contents')return Array.from(el.children).some(c=>c.getClientRects().length>0&&getComputedStyle(c).visibility!=='hidden');
   return false;
  };
  const mainArea=()=>{const a=Array.from(document.querySelectorAll('main'));return a.find(m=>m.getClientRects().length>0)||a[0]||document.querySelector('[role="main"]')||document.body};
  let records=new WeakMap();             // representative node -> message record
  const terminalRecovered=new WeakSet(); // assistant turns recognized WITHOUT a native role element
  let transcriptMutationEpoch=0;
  const historyCache={main:null,conversation:'',epoch:-1,at:0,turns:null};
  const HISTORY_CACHE_MAX_AGE_MS=5000;
  let snapshot={status:'not-scanned',blocking:false,reason:''};
  let lastScan=null;
  // Toolbar-less reply: positive assistant evidence (reply body root, native
  // heading) after the latest user turn but no reply action. A body alone is
  // NOT completion evidence: require the unchanged reply for 22 s (>=120
  // chars) or 120 s (>=40 chars), with no Stop/generation (upstream 2.4.69+).
  let toolbarless=null;
  let toolbarlessDiagnostic={status:'not-observed'};
  const TOOLBARLESS_STABLE_MS=22000,TOOLBARLESS_SHORT_STABLE_MS=120000,TOOLBARLESS_MANUAL_STABLE_MS=3000;
  const fingerprint=v=>{let h=2166136261;for(let i=0;i<v.length;i++){h^=v.charCodeAt(i);h=Math.imul(h,16777619)}return v.length+':'+(h>>>0)};
  const rangeText=(rec,limit)=>{
   const ok=rec.scope?.isConnected&&(!rec.start||rec.start.node.isConnected)&&(!rec.end||rec.end.node.isConnected);
   return ok?R.textBetween(rec.scope,rec.start,rec.end,limit):'';
  };
  const messageRole=el=>records.get(el)?.role||'';
  const messageText=el=>{
   const rec=records.get(el);
   if(rec){const t=rangeText(rec);if(t||!el.isConnected)return t}
   return (el?.innerText||el?.textContent||'').trim();
  };
  const timingTurnText=el=>{
   const rec=records.get(el),trail=rec?.strongTrailEls.at(-1);
   if(rec?.role!=='assistant'||!trail?.isConnected||!rec.start?.node?.isConnected||!R.follows(rec.start.node,trail)||!R.controlMounted(trail))return messageText(el);
   if(rec.end&&rec.end.node!==trail&&!R.follows(trail,rec.end.node))return messageText(el);
   // The next turn can extend the overall recognition range beyond this
   // reply's native controls. Timing binds the text before its own toolbar.
   return rangeText({...rec,end:{node:trail,after:false}});
  };
  const messageId=el=>records.get(el)?.id||R.nativeId(el);
  const smartTurnProse=el=>{
   const rec=records.get(el);
   if(rec?.role!=='assistant'||!rec.scope.isConnected||rec.start&&!rec.start.node.isConnected||
      rec.end&&!rec.end.node.isConnected)return '';
   const firstAction=rec.trailEls.find(action=>action.isConnected&&rec.start&&R.follows(rec.start.node,action)&&
    (!rec.end||action===rec.end.node||R.follows(action,rec.end.node)));
   return R.textBetween(rec.scope,rec.start,firstAction?{node:firstAction,after:false}:rec.end,200001,true);
  };
  const turnAnchor=el=>records.get(el)?.anchor||null;
  const order=(a,b)=>a===b?0:(a.compareDocumentPosition(b)&Node.DOCUMENT_POSITION_FOLLOWING?-1:1);
  const build=main=>{
   const started=performance.now();
   const conv=conversation();
   const sc=R.scan(main);
   const {scope,msgs,counts}=sc;
   const next=new WeakMap();
   for(const m of msgs){
    if(!m.node)continue;
    const rec={role:m.role,scope,start:m.start,end:m.end,native:m.native,id:R.nativeId(m.roleEls.at(-1)||m.node),
     anchor:m.roleEls.at(-1)||m.events[0]?.el,
     trailEls:m.trails.map(t=>t.el),strongTrailEls:m.trails.filter(t=>t.strong).map(t=>t.el),roleEls:m.roleEls,
     evidence:{lead:m.lead,content:m.content,weak:m.weak,trails:m.trails.length,implicit:m.implicit,conflicts:m.conflicts,sameRoleGap:m.sameRoleGap}};
    rec.hasText=!!rangeText(rec,48);
    m.rec=rec;next.set(m.node,rec);
   }
   const live=msgs.filter(m=>m.rec);
   let status='ok',reason='',blocking=false,withhold=null;
   const tail=live.at(-1),before=live.at(-2);
   if(!tail){status='no-turns';reason=counts.units?'turn-containers-without-evidence':'no-message-evidence'}
   else if(tail.conflicts){status='ambiguous';reason='tail-role-conflict'}
   else if(tail.role==='assistant'){
    const anchored=tail.native||tail.trails.length>0;
    if(tail.sameRoleGap){status='ambiguous';reason='tail-missing-user-boundary'}
    else if(!before||before.role!=='user'){status='ambiguous';reason='tail-assistant-without-preceding-user'}
    else if(!tail.rec.hasText){status='pending';reason='tail-assistant-without-readable-body'}
    else if(sc.completeMarkerFamily&&tail.native&&!tail.roleEls.some(el=>el.hasAttribute('data-message-complete'))){status='pending';reason='tail-assistant-not-marked-complete'}
    else if(!anchored){status='toolbarless';reason='tail-assistant-without-reply-actions'}
   }
   if(status==='ambiguous'||status==='pending'){blocking=true;withhold=tail}
   // ---- toolbar-less reply stabilization ----
   if(status==='toolbarless'){
    const text=rangeText(tail.rec,100000);
    const sufficient=text.length>=120,short=!sufficient&&text.length>=40;
    const baseMs=sufficient?TOOLBARLESS_STABLE_MS:TOOLBARLESS_SHORT_STABLE_MS;
    const manualNow=typeof manualTailAccept==='function'&&!!manualTailAccept();
    const requiredMs=(manualNow||toolbarless?.manualLatched)?Math.min(baseMs,TOOLBARLESS_MANUAL_STABLE_MS):baseMs;
    const stop=!!hasVisibleStop(),gen=!!activeGeneration();
    const anchor=before.events.at(-1).el;
    if(!conv||!(sufficient||short)||stop||gen){
     toolbarless=null;
     toolbarlessDiagnostic={status:'ineligible',replyChars:text.length,substantialReply:sufficient,shortReply:short,
      generationActive:gen,stopVisible:stop};
     withhold=tail;status='toolbarless-ineligible';
    }else{
     const fp=fingerprint(text),wall=Date.now();
     if(!toolbarless||toolbarless.conversation!==conv||toolbarless.anchor!==anchor||toolbarless.fingerprint!==fp||toolbarless.baseMs!==baseMs){
      toolbarless={conversation:conv,anchor,fingerprint:fp,baseMs,requiredMs,since:wall,manualLatched:false,node:null};
     }
     toolbarless.requiredMs=requiredMs;
     if(requiredMs<baseMs)toolbarless.manualLatched=true;
     const age=wall-toolbarless.since;
     if(age>=requiredMs){toolbarless.node=tail.node;terminalRecovered.add(tail.node);status='toolbarless-stable'}
     else{withhold=tail;status='toolbarless-stabilizing'}
     toolbarlessDiagnostic={status:status==='toolbarless-stable'?'stable-recovered':'stabilizing',replyChars:text.length,stableMs:age,requiredStableMs:requiredMs};
    }
   }else{
    toolbarless=null;
    toolbarlessDiagnostic={status:tail&&tail.role==='assistant'?'assistant-actions-observed':'not-applicable'};
   }
   let kept=live;
   if(blocking){
    // Truncate after the latest user turn: never expose an older reply as the latest.
    let cut=-1;for(let i=live.length-1;i>=0;i--)if(live[i].role==='user'&&live[i]!==withhold){cut=i;break}
    kept=live.slice(0,cut+1);
   }else if(withhold)kept=live.filter(m=>m!==withhold);
   for(const m of kept)if(m.role==='assistant'&&!m.native&&m.trails.length)terminalRecovered.add(m.node);
   records=next;
   const turns=kept.map(m=>m.node).sort(order);
   const lastUser=[...live].reverse().find(m=>m.role==='user')||null;
   lastScan={sc,live,kept,lastUser,tail,withhold};
   snapshot={status,blocking,reason,
    family:live.some(m=>m.native)?(live.every(m=>m.native)?'role-attribute':'mixed'):live.length?'evidence-segmentation':'none',
    counts,turns:turns.length,assistantTurns:kept.filter(m=>m.role==='assistant').length,userTurns:kept.filter(m=>m.role==='user').length,
    lastRole:kept.at(-1)?.role||null,withheldRole:withhold?.role||null,
    tailNative:!!tail?.native,tailTrails:tail?.trails.length||0,tailStrongTrail:!!tail?.strongTrail,
    completeMarkerFamily:sc.completeMarkerFamily,scanMs:Math.round((performance.now()-started)*10)/10};
   return turns;
  };
  const messages=()=>{
   const main=mainArea();
   const conv=conversation(),now=performance.now();
   const timeDependent=snapshot.status==='toolbarless-stabilizing';
   if(!timeDependent&&historyCache.turns&&historyCache.main===main&&historyCache.conversation===conv&&
      historyCache.epoch===transcriptMutationEpoch&&now-historyCache.at<HISTORY_CACHE_MAX_AGE_MS&&
      historyCache.turns.every(n=>n.isConnected)){
    perfAudit.historyCacheHits++;return historyCache.turns;
   }
   perfAudit.historyCacheMisses++;
   const turns=build(main);
   historyCache.main=main;historyCache.conversation=conv;historyCache.epoch=transcriptMutationEpoch;
   historyCache.at=performance.now();historyCache.turns=turns;
   return turns;
  };
  const invalidateHistory=()=>{transcriptMutationEpoch++};
  // Status for check(): blocking statuses must stop all automation.
  const recognitionStatus=()=>{messages();return {...snapshot}};
  const recognitionProbe=()=>{messages();return {...snapshot,toolbarlessTail:{...toolbarlessDiagnostic}}};
  const turnEvidence=el=>{
   const rec=records.get(el);
   if(!rec)return null;
   return {role:rec.role,native:rec.native,id:rec.id,trails:rec.trailEls.length,strongTrails:rec.strongTrailEls.length,
    hasText:rec.hasText,streaming:R.streamingWithin(rec.roleEls,el),evidence:{...rec.evidence}};
  };
  // A strong native reply action (Read aloud / Regenerate / feedback) closes
  // THIS reply after its readable body. Copy response alone is not enough: the
  // octane renderer shows it while the reply is still streaming.
  const completionActionFollows=el=>{
   const rec=records.get(el);
   if(!rec||rec.role!=='assistant'||!el?.isConnected||!rec.hasText)return false;
   return rec.strongTrailEls.some(t=>t.isConnected&&R.controlMounted(t)&&(!rec.start||R.follows(rec.start.node,t)));
  };
  const nativeReplyComplete=el=>{
   const rec=records.get(el);
   return !!(el?.isConnected&&rec?.role==='assistant'&&rec.native&&rec.hasText&&
    rec.roleEls.some(n=>n.isConnected&&n.matches('[data-message-complete]:not([data-message-complete="false"])'))&&
    !rec.roleEls.some(n=>n.matches('[data-message-streaming]:not([data-message-streaming="false"]),[data-is-streaming="true"],.result-streaming')));
  };
  const toolbarlessTailStableMs=last=>{
   const proof=toolbarless;
   if(!proof||!last||proof.node!==last||!last.isConnected||!proof.anchor?.isConnected||
      proof.conversation!==conversation()||!terminalRecovered.has(last)||hasVisibleStop()||activeGeneration())return 0;
   const rec=records.get(last);
   if(!rec||fingerprint(rangeText(rec,100000))!==proof.fingerprint)return 0;
   const age=Date.now()-proof.since;
   return age>=(proof.requiredMs||TOOLBARLESS_STABLE_MS)?age:0;
  };
  const toolbarlessTailProbe=()=>({...toolbarlessDiagnostic});
  // One shared definition of "something that may be a reply follows the latest
  // user turn", for stalled-response recovery, HANDOFF offers and diagnostics.
  const evidenceAfterLastUser=()=>{
   messages();
   const s=lastScan;
   const out={lastUserPresent:false,lastUserControlPresent:false,assistantTurnsAfterLastUser:0,assistantBodiesAfterLastUser:0,
    assistantActionsAfterLastUser:0,assistantEvidenceAfterLastUser:0,tailTextChars:0,
    recognitionStatus:snapshot.status,recognitionBlocking:snapshot.blocking,recognitionReason:snapshot.reason};
   if(!s)return out;
   const u=s.lastUser;
   if(!u){
    out.assistantEvidenceAfterLastUser=s.sc.events.filter(e=>e.role==='assistant').length;
    out.assistantActionsAfterLastUser=s.sc.events.filter(e=>e.role==='assistant'&&e.kind==='trail').length;
    return out;
   }
   out.lastUserPresent=true;
   out.lastUserControlPresent=u.trails.length>0;
   const anchor=u.events.at(-1).el;
   const afterEvents=s.sc.events.filter(e=>e.role==='assistant'&&R.follows(anchor,e.el)&&!anchor.contains(e.el));
   out.assistantEvidenceAfterLastUser=afterEvents.length;
   out.assistantActionsAfterLastUser=afterEvents.filter(e=>e.kind==='trail').length;
   out.assistantBodiesAfterLastUser=afterEvents.filter(e=>e.kind!=='trail').length;
   const idx=s.live.indexOf(u);
   out.assistantTurnsAfterLastUser=s.live.slice(idx+1).filter(m=>m.role==='assistant').length;
   out.tailTextChars=R.textBetween(s.sc.scope,{node:anchor,after:true},null,4000).length;
   return out;
  };
  return {conversation,isRendered,messageRole,messages,messageText,messageId,turnAnchor,timingTurnText,smartTurnProse,terminalRecovered,invalidateHistory,
   toolbarlessTailProbe,toolbarlessTailStableMs,turnEvidence,completionActionFollows,nativeReplyComplete,evidenceAfterLastUser,
   recognitionStatus,recognitionProbe,mainArea};
 };
})();
