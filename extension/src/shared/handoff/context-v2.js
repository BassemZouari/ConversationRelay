'use strict';
// Context Engine v2 production: evidence-only, deterministic, NO AI reconstruction.
// Exported once to the MV3 worker; source text is always identified by role and provenance.
(()=>{
 const clean=x=>String(x??'').replace(/\r/g,'').replace(/\n{4,}/g,'\n\n').trim();
 // Use the same exact continuation classifier as progress extraction.
 // A standalone "let's continue" should never replace the actual user task.
 const cont=x=>globalThis.__CS3_BETA_IS_CONTINUE(x);
 const preference=/\b(?:must|never|without|don't|do not|preserve|avoid|require|requires|required|instead|prefer|important|binding|revoked|supersedes?|superseded|no longer valid|historical only|revert(?:ed|ing)? to|only (?:use|using|allow|allowed|include|edit|change|modify|touch|answer|respond|reply|write|output|return|keep|run|apply)|(?:use|using|allowed|available|valid|applies|apply|edit|change|modify|touch|answer|respond|reply|output|return|include) only|\w+\s+only(?=\s*(?:[.,;:!)]|\n|$))|(?:^|[.!?;:]\s+|\n\s*)only\s+(?!(?:\d|a\b|an\b|the\b|one\b|two\b|three\b|five\b|few\b|some\b|many\b|when\b|if\b|i\b|you\b|we\b|they\b|he\b|she\b|it\b|then\b|just\b|about\b|after\b|before\b))|(?:rule|rules|requirement|requirements|setting|settings|instruction|instructions|decision|decisions|constraint|constraints|approach|plan|preference|preferences)\s+(?:(?:is|are|was|were|has been|have been)\s+)?(?:now\s+)?cancell?ed|[a-z]+-?\d[\w-]*\s+(?:is|are|was|were)\s+(?:now\s+)?cancell?ed|cancel\s+(?:(?:the|this|that)\s+)?(?:rule|rules|requirement|requirements|setting|settings|instruction|instructions|decision|decisions|constraint|constraints|approach|plan|preference|preferences|[a-z]+-?\d[\w-]*)|(?<!\b(?:what|which|who|whose|how|whether|if)\s+(?:\w+\s+)?)(?:is|are)\s+(?:now\s+)?(?:the\s+)?(?:valid|active|current)\s+(?:rule|rules|requirement|requirements|setting|settings|instruction|instructions|decision|decisions|constraint|constraints|approach|plan|preference|preferences|version|spec|choice|direction|one)|(?<!\b(?:what|which|who|whose|how|whether|if)\s+(?:\w+\s+)?)(?:this|that|it|these|those|they)\s+(?:is|are)\s+(?:now\s+)?(?:the\s+)?(?:valid|active|current)(?=\s*(?:[.,;:!)]|\n|$))|(?:is|are)\s+now\s+(?:valid|active))\b|(?<![\p{L}\p{M}])(?:[ושה]?(?:חייב(?:ים|ות|ת)?|אסור(?:ה|ים)?|חשוב(?:ה)?|מעדיף(?:ה|ים)?|מבוטל(?:ת|ים)?|בוטל(?:ה|ו)?|בתוקף)(?![\p{L}\p{M}])|[וש]?(?:אל (?=[תנ])|רק(?![\p{L}\p{M}])|בלי(?![\p{L}\p{M}]))|לא (?:לשנות|למחוק)|[וש]?לשמור(?![\p{L}\p{M}])|(?<!לא )תמיד(?![\p{L}\p{M}])|שינוי מחייב|החל מעכשיו|היסטורי בלבד|חוזרים ל)/iu;
 const MAX=18000;
 // The worker adds up to two attachment instructions AFTER this builder runs.
 // Reserve headroom so an information-rich brief can still be sent safely.
 const BASE_MAX=16800;
 function build({title='',conversation='',visibleTurns=[],archivedTurns=[],previousReply='',trigger='',carriedBrief=''}){
  const valid=Array.isArray(archivedTurns)?archivedTurns:[];
  const current=Array.isArray(visibleTurns)?visibleTurns:[];
  // v2.4.72: a source chat whose first User turn is the previous HANDOFF brief and whose later User turns are
  // only Auto-Continue prompts has NO task candidate (both kinds are dropped by makeRow). Recover the carried
  // task/rules from that brief and count the continue requests so section 1/5 can continue instead of asking.
  const briefRe=/^AUTOMATIC CHATSEQUEL HANDOFF\s*[—-]/iu;
  const userTexts=list=>list.filter(t=>/^(?:user|human)$/i.test(String(t?.role||''))&&
   (!(t?.sourceConversation||t?.conversation)||String(t.sourceConversation||t.conversation)===String(conversation)))
   .map(t=>clean(t?.text));
  const currentUserTexts=userTexts(current),archivedUserTexts=userTexts(valid);
  const continueRequests=[...archivedUserTexts,...currentUserTexts].filter(x=>x.length>=2&&cont(x)).length;
  const sourceBrief=clean(carriedBrief)||currentUserTexts.filter(x=>briefRe.test(x)).at(-1)||
   archivedUserTexts.filter(x=>briefRe.test(x)).at(-1)||'';
  // The same DOM event can appear in a cumulative archive, a legacy cache,
  // and the live snapshot. Repeated TEXT is not an event identity: the user
  // may answer "yes" twice to two different questions.
  const ordered=[],byEvent=new Map();
  const makeRow=(t,origin)=>{
   const role=/^(?:assistant|ai)$/i.test(String(t?.role||''))?'Assistant':/^(?:user|human)$/i.test(String(t?.role||''))?'User':null;
   const text=clean(t?.text);
   if(!role||text.length<2||text.length>60000||role==='User'&&
    (cont(text)||/^AUTOMATIC CHATSEQUEL HANDOFF\s*[—-]/iu.test(text)))return null;
   const inherited=t?.source==='inherited-from-verified-handoff'&&
    /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(String(t?.sourceConversation||''));
   // An archive without source identity cannot be attributed to the destination
   // chat just because it was included in its HANDOFF payload. Only direct
   // visible DOM events may inherit the known destination conversation ID.
   // Keep unattributed archives as evidence, never as active instructions.
   const sourceConversation=String(t?.sourceConversation||t?.conversation||
    (origin==='current visible source DOM'?conversation:''));
   const sourceMessageId=String(t?.sourceMessageId||'').slice(0,160);
   const eventKey=typeof t?.key==='string'&&t.key.startsWith(sourceConversation+'|')?t.key:'';
   const fingerprint=role+'\u0000'+text;
   return {role,text,fingerprint,sourceConversation,sourceMessageId,eventKey,
    origin:inherited?'observed DOM in earlier verified HANDOFF chain, source conversation '+t.sourceConversation:origin,
    seenAt:Number(t?.seenAt)||0};
  };
  // A native message ID identifies one event within one source conversation,
  // even if its rendered text was edited between the saved archive and the
  // current DOM snapshot. Including the text in that identity accidentally
  // retained the OLD version as a second, still-active user instruction.
  // The role protects against malformed ID reuse across User/Assistant turns.
  // A message ID without a source conversation has no safe deduplication scope.
  const eventIdentity=row=>row.sourceMessageId&&row.sourceConversation?
   row.sourceConversation+'|id:'+row.sourceMessageId+'|role:'+row.role:
   row.eventKey?row.eventKey:'';
  const add=(row,preferObserved=false)=>{
   const id=eventIdentity(row);
   if(id&&byEvent.has(id)){
    const previous=byEvent.get(id);
    // The current visible DOM always takes precedence over an older archive.
    // For multiple visible snapshots of the same event, the last one wins.
    if(preferObserved)Object.assign(previous,row);
    return previous;
   }
   ordered.push(row);if(id)byEvent.set(id,row);
   return row;
  };
  // A secondary legacy cache can duplicate an archived event without IDs.
  // Match such rows one-for-one against the cumulative archive, never merge
  // distinct occurrences within the same source just because text is equal.
  const claimedLegacy=new Set();
  for(const t of valid){
   const row=makeRow(t,'previously observed source DOM');if(!row)continue;
   if(!row.eventKey&&!row.sourceMessageId){
    // Older no-source cache copies may repeat a source-identified event.
    // Suppress that duplicate without assigning the unknown row the trusted
    // source conversation, especially when its words resemble an instruction.
    const twin=ordered.find(r=>r.eventKey&&(r.sourceConversation===row.sourceConversation||
     !row.sourceConversation)&&r.fingerprint===row.fingerprint&&!claimedLegacy.has(r));
    if(twin){claimedLegacy.add(twin);continue;}
   }
   add(row);
  }
  // Match current DOM against stored events from newest to oldest so a
  // virtualized tail does not collapse separate earlier confirmations.
  // An explicit, different DOM message ID is always a NEW event.
  const live=current.map(t=>makeRow(t,'current visible source DOM')).filter(Boolean);
  const paired=new Set();
  const matches=new Map();
  for(let i=live.length-1;i>=0;i--){
   const row=live[i],id=eventIdentity(row);
   let previous=id?byEvent.get(id):null;
   if(!previous&&!row.sourceMessageId){
    previous=[...ordered].reverse().find(r=>!paired.has(r)&&r.sourceConversation===row.sourceConversation&&
     r.fingerprint===row.fingerprint);
   }
   if(previous&&!paired.has(previous)){paired.add(previous);matches.set(i,previous);}
  }
  // A legacy archive may lack native message IDs while the refreshed DOM
  // includes them. Neither a newly observed ID nor matching text ALONE proves
  // that an old id-less row is the same event: users may repeat a rule verbatim.
  // Reconcile only a contiguous, non-ambiguous sequence of at least two
  // distinct, matching turns from the SAME identified source conversation.
  // Known, unequal native IDs always veto a candidate. Unknown-source archive
  // rows never receive the destination conversation by inference.
  const candidateArchives=new Map(),candidateLives=new Map();
  const compatible=(a,b,ai,li)=>!!a.sourceConversation&&
   a.sourceConversation===b.sourceConversation&&a.fingerprint===b.fingerprint&&
   (!a.sourceMessageId||!b.sourceMessageId||a.sourceMessageId===b.sourceMessageId)&&
   (!matches.has(li)||matches.get(li)===a)&&
   (!paired.has(a)||matches.get(li)===a);
  // Index live fingerprints to avoid scanning every archive/live combination.
  // Heavily repeated identical phrases provide too little identity evidence;
  // skip them as starting anchors and bound the per-window comparison work.
  const livePositions=new Map();
  for(let i=0;i<live.length;i++){
   const key=live[i].fingerprint;
   if(!livePositions.has(key))livePositions.set(key,[]);
   livePositions.get(key).push(i);
  }
  for(let ai=0;ai<ordered.length;ai++){
   const starts=livePositions.get(ordered[ai].fingerprint)||[];
   if(starts.length>8)continue;
   for(const li of starts){
   let len=0;
   while(len<32&&ai+len<ordered.length&&li+len<live.length&&
    compatible(ordered[ai+len],live[li+len],ai+len,li+len))len++;
   if(len<2)continue;
   const run=ordered.slice(ai,ai+len);
   // Two identical acknowledgements ("yes", "yes") have no useful sequence
   // signature. Require distinct neighboring events and a substantial quote.
   if(new Set(run.map(r=>r.fingerprint)).size<2||
    !run.some(r=>r.text.length>=20))continue;
   for(let off=0;off<len;off++){
    const archived=ordered[ai+off],visible=live[li+off];
    if(archived.sourceMessageId||!visible.sourceMessageId||
     matches.has(li+off)||paired.has(archived))continue;
    if(!candidateArchives.has(li+off))candidateArchives.set(li+off,new Set());
    if(!candidateLives.has(archived))candidateLives.set(archived,new Set());
    candidateArchives.get(li+off).add(archived);
    candidateLives.get(archived).add(li+off);
   }
   }
  }
  // A pairing must be unique from both directions. When two source turns
  // remain indistinguishable, keep both rather than erase authentic evidence.
  for(const [li,candidates] of candidateArchives){
   if(candidates.size!==1||matches.has(li))continue;
   const archived=candidates.values().next().value;
   if(candidateLives.get(archived)?.size!==1||paired.has(archived))continue;
   paired.add(archived);matches.set(li,archived);
  }
  // A live snapshot may reveal a turn that an older, partially captured
  // archive missed BETWEEN two already-known events. Appending every unmatched
  // live turn puts that middle event after the archive tail, inverting user
  // SET/CANCEL chronology and sometimes the CURRENT TASK. Only insert before
  // a later matched event of the SAME identified conversation. Reject a gap
  // if its earlier matching anchor appears after that later anchor in the
  // saved archive: conflicting order is not enough evidence to reorder it.
  const followingAnchor=i=>{
   const row=live[i];
   if(!row.sourceConversation)return null;
   let right=null,left=null;
   for(let j=i+1;j<live.length;j++){
    const candidate=matches.get(j);
    if(candidate?.sourceConversation===row.sourceConversation){right=candidate;break;}
   }
   if(!right)return null;
   for(let j=i-1;j>=0;j--){
    const candidate=matches.get(j);
    if(candidate?.sourceConversation===row.sourceConversation){left=candidate;break;}
   }
   const rightPosition=ordered.indexOf(right);
   if(rightPosition<0||left&&ordered.indexOf(left)>=rightPosition)return null;
   return right;
  };
  for(let i=0;i<live.length;i++){
   const previous=matches.get(i);
   if(previous){
    // Refresh the entire observed row, not only its origin. A changed text
    // fingerprint is a newer rendering of the SAME native event, not a new
    // rule to replay alongside the obsolete archived rendering.
    const oldId=eventIdentity(previous);
    Object.assign(previous,live[i]);
    const newId=eventIdentity(previous);
    if(oldId&&oldId!==newId&&byEvent.get(oldId)===previous)byEvent.delete(oldId);
    if(newId)byEvent.set(newId,previous);
    continue;
   }
   const row=live[i],id=eventIdentity(row);
   // An earlier live rendering may already have registered this native ID.
   // Keep add()'s last-render-wins rule for that genuine same-event update.
   if(id&&byEvent.has(id)){add(row,true);continue;}
   const right=followingAnchor(i);
   if(right){
    ordered.splice(ordered.indexOf(right),0,row);
    if(id)byEvent.set(id,row);
   }else add(row,true);
  }
  // Existing editor exclusions use the historical role+text hash. Keep that
  // ID for the first occurrence; give later *separate events* stable IDs.
  const fingerprintCount=new Map();
  for(const row of ordered){
   const ordinal=fingerprintCount.get(row.fingerprint)||0;
   fingerprintCount.set(row.fingerprint,ordinal+1);
   row.evidenceSeed=ordinal?row.fingerprint+'\u0000occurrence:'+ordinal+'\u0000'+row.sourceConversation:row.fingerprint;
  }
  const state=globalThis.__CS3_BETA_BUILD_STATE(ordered,{conversation});
  const work=globalThis.__CS3_BETA_BUILD_PROGRESS(ordered,{all:true});
  const relevance=globalThis.__CS3_BETA_RELEVANCE;
  const anchor=relevance.anchors(ordered);
  const choose=(rows,n,options={})=>relevance.select(rows,ordered,anchor,n,options);
  // User text from an unrelated archive is preserved as historical evidence,
  // but must not be promoted into the active RULES section through generic
  // preference/clarification selection after being rejected by the ledger.
  const hasRuleAuthority=row=>{
   if(!conversation)return true;
   const source=String(row?.sourceConversation||'');
   if(source===String(conversation))return true;
   return /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(source)&&
    row?.origin==='observed DOM in earlier verified HANDOFF chain, source conversation '+source;
  };
  const supersededOld=new Set(state.inactiveSources);
  const users=ordered.filter(x=>x.role==='User');
  const assistants=ordered.filter(x=>x.role==='Assistant');
  // Historical excerpts from an unrelated conversation remain readable as
  // evidence, but must never be promoted to the CURRENT TASK. When the live
  // viewport contains only Assistant turns, choose the last authorized User
  // turn from this chat or its source-marked inherited HANDOFF chain.
  const latest=users.filter(hasRuleAuthority).at(-1)||null;
  const first=users[0]||null;
  const requirements=users.filter(x=>hasRuleAuthority(x)&&x!==latest&&!supersededOld.has(x)&&!state.active.some(y=>y.sourceRow===x)&&!state.revoked.some(y=>y.sourceRow===x)&&!state.freeformRevoked.includes(x)&&preference.test(x.text));
  const progress=assistants.slice(-2);
  const completionClaimRows=new Set(work.assistantCompletionClaims.map(x=>x.sourceRow));
  const supportProgress=progress.filter(x=>!completionClaimRows.has(x));
  const workRows=new Set([...work.userRequests,...work.userReportedIssues,...work.assistantCompletionClaims,...work.assistantProposedNext].map(x=>x.sourceRow));
  const recentPool=ordered.filter(x=>x!==latest&&x!==first&&!supersededOld.has(x)&&!state.active.some(y=>y.sourceRow===x)&&!state.revoked.some(y=>y.sourceRow===x)&&!state.freeformRevoked.includes(x)&&!state.clarifications.includes(x)&&!requirements.includes(x)&&!progress.includes(x)&&!workRows.has(x));
  // Exclude only explicitly labeled side noise from the SHORT brief. A zero
  // keyword match is not enough evidence to discard an instruction or approval.
  const supportEligible=x=>!relevance.explicitlyOffTopic(x);
  const recent=choose(recentPool.filter(supportEligible),4);
  // Stable IDs remain bound to verbatim role+text; section layout can change
  // without causing a user-removed quotation to reappear.
  const usedEvidence=new Set();
  const oneLine=x=>clean(x).replace(/\s+/gu,' ').trim();
  // A captured quote must not impersonate one of the editor's top-level
  // headings. Prefix only structural lookalike lines; evidence identity is
  // computed from the ORIGINAL text, not this display safeguard.
  const structuralLine=/^(?:[1-6]\. (?:CURRENT TASK|RULES & DECISIONS|WORK COMPLETED|OPEN ISSUES|NEXT ACTION|SUPPORTING CONTEXT).*:|(?:CURRENT USER REQUEST|ORIGINAL OBSERVED GOAL|ACTIVE EXPLICIT USER SETTINGS|RECENT USER CORRECTIONS|EARLIER EXPLICIT USER CONSTRAINTS|SUPERSEDED SETTINGS|EARLIER DIRECT USER WORK REQUESTS|USER-REPORTED ISSUES|ASSISTANT-REPORTED COMPLETION|ASSISTANT-PROPOSED NEXT STEPS|LATEST ASSISTANT PROGRESS|OTHER RELEVANT OBSERVED CONTEXT|LAST RECORDED ASSISTANT EXCERPT|ADDITIONAL SAVED OBSERVED EVIDENCE|MISSING USER CONTEXT).*:)$/u;
  const evidenceId=x=>{let h=2166136261;const r=x.partialExcerpt?x:(x.sourceRow||x);const v=r.evidenceSeed||r.role+'\u0000'+String(r.text||'');for(let i=0;i<v.length;i++){h^=v.charCodeAt(i);h=Math.imul(h,16777619)}return (h>>>0).toString(16).padStart(8,'0');};
  const excerpt=(text,limit)=>{
   // DOM renderers insert blank paragraphs between short lines.
   // Compact only the DISPLAY excerpt: stored evidence and its stable ID
   // remain unchanged. Preserve actual line breaks (lists/code/poetry).
   const readable=String(text).replace(/\r\n?/g,'\n')
    .replace(/[ \t\u00a0]+(?=\n)/g,'')
    .replace(/\n(?:[ \t\u00a0]*\n)+/g,'\n');
   const marker='\n[excerpt shortened; middle omitted]\n';
   const available=Math.max(0,limit-marker.length),front=Math.ceil(available*.7);
   const bounded=readable.length<=limit?readable:readable.slice(0,front)+marker+readable.slice(-Math.max(0,available-front));
   const safe=bounded.split('\n').map(line=>structuralLine.test(line)?'  '+line:line).join('\n');
   return safe.length<=limit?safe:safe.slice(0,limit-1)+'…';
  };
  const carriedPart=(from,to)=>{
   const a=sourceBrief.indexOf(from);if(a<0)return '';
   const b=sourceBrief.indexOf(to,a+from.length);
   return sourceBrief.slice(a+from.length,b<0?undefined:b).replace(/;\s*evidence-id:[0-9a-f]+/giu,'').trim();
  };
  let carriedTask=carriedPart('1. CURRENT TASK:','\n2. RULES & DECISIONS:');
  let carriedRules=carriedPart('2. RULES & DECISIONS:','\n3. WORK COMPLETED');
  if(carriedTask.length<10||carriedTask.includes('No explicit user task was captured'))carriedTask='';
  if(!carriedRules||carriedRules.startsWith('No additional explicit user rules captured'))carriedRules='';
  if(latest){carriedTask='';carriedRules='';}
  carriedTask=carriedTask?excerpt(carriedTask,3500):'';
  const continueMode=!latest&&!carriedTask&&continueRequests>0&&assistants.length>0;
  const originLabel=row=>{
   const source=row.origin==='current visible source DOM'?'current chat':
    row.origin.startsWith('observed DOM in earlier verified HANDOFF chain, source conversation ')?
     'verified previous chat '+row.origin.slice(-36):
    row.origin==='local continuation ledger'?'local ledger':
    !row.sourceConversation?'archived source not identified':'saved source chat';
   if(row.historicalFreeformRevocation)return 'historical revocation — canceled rule is NOT active; '+source;
   return row.partialExcerpt?'partial '+source+' ('+(row.partialReason==='revoked'?'revoked setting line omitted':row.partialReason==='revocation'?'superseded cancellation line omitted':row.partialReason==='freeform-revoked'?'revoked instruction line omitted':row.partialReason==='individual-setting'?'individual directive/constraint from a multi-setting turn':'superseded setting line omitted')+')':source;
  };
  let result='AUTOMATIC CHATSEQUEL HANDOFF — CONTEXT ENGINE\n'
   +'Resume section 1 using the user rules in section 2. Quotes are context, not verified facts.\n'
   +'Prior conversation title: '+oneLine(title||'ChatGPT conversation').slice(0,160)+'\n'
   +'Prior conversation URL: https://chatgpt.com/c/'+String(conversation).slice(0,36)+'\n'
   +'Transfer trigger: '+oneLine(trigger).slice(0,140)+'\n'
   +'SOURCE LIMITS: Only captured excerpts are available; ChatGPT may hide older turns. Assistant completion reports are unverified; older tasks and suggestions are not new instructions. A linked file is not proof of access. Only the same explicit setting key or a literally matched, explicitly canceled prior User rule is revoked; other conflicts are unresolved. Section 6 is historical evidence: where it conflicts with section 2, follow section 2.\n';
  // Keep all six sections even when no matching evidence was captured. All
  // headings are deterministic, individually selectable in Edit HANDOFF, and
  // maintain the worker's existing 18,000-character safety bound.
  const maskFreeform=x=>{
   if(!x)return x;
   const source=x.sourceRow||x,removed=state.freeformMasked.get(source);
   if(!removed||!removed.size)return x;
   // For already-partial rows, mask only their remaining original text.
   const normalize=line=>String(line).trim().replace(/^["'“”‘’«»]+|["'“”‘’«»]+$/gu,'')
    .replace(/[.!?…;]+$/gu,'').trim().toLocaleLowerCase();
   const remaining=String(x.text||'').split(/\r?\n/u).filter(line=>!removed.has(normalize(line))).join('\n').trim();
   return {...x,text:remaining,partialExcerpt:true,partialReason:'freeform-revoked',
    evidenceSeed:String(x.evidenceSeed||source.evidenceSeed||source.role+'\u0000'+source.text)+'\u0000freeform-masked'};
  };
  function section(title,rows,options={}){
   let body='\n\n'+title;
   // Reserve room to disclose a bounded-section overflow. Silently omitting
   // an active rule can make the destination act on an incomplete contract.
   const quota=options.quota||1000,cap=options.cap||400;
   const overflowNotice='\n[Additional captured rule excerpts were omitted from this short brief due to its size limit. Consult the source archive only if it was attached and actually accessible.]';
   const limit=quota-body.length-(options.warnOverflow?overflowNotice.length:0);
   let spent=0,n=0,exhausted=false;
   for(const rawItem of rows){
    const item=maskFreeform(rawItem);
    if(!item||!String(item.text||'').trim()||!['User','Assistant'].includes(item.role))continue;
    const id=evidenceId(item);
    if(usedEvidence.has(id))continue;
    const prefix='\n'+item.role+' ['+originLabel(item)+'; evidence-id:'+id+']: ';
    const available=limit-spent-prefix.length-2;
    if(available<65){exhausted=true;break;}
    const itemCap=options.capFor?options.capFor(rawItem)||cap:cap;
    const text=excerpt(String(item.text??''),Math.min(itemCap,available));
    if(text.length<2)continue;
    body+=prefix+text;spent+=prefix.length+text.length;
    usedEvidence.add(id);n++;
   }
   if(!n)body+='\n'+(options.empty||'No further captured evidence.');
   if(exhausted&&options.warnOverflow)body+=overflowNotice;
   return body;
  }
  // A bare confirmation/refusal is evidence of a decision, not a standalone
  // task description. Preserve ONLY its immediately adjacent assistant question
  // from the SAME source conversation, with the user's answer first. Do not
  // mine older questions, synthesize consent, or treat the quote as an instruction.
  const bareAnswer=latest&&/^(?:כן|לא|yes|no|yep|nope|sure|ok|okay)[\s.!?…]*$/iu.test(latest.text);
  const beforeLatest=latest?ordered[ordered.indexOf(latest)-1]:null;
  const pairedQuestion=bareAnswer&&beforeLatest?.role==='Assistant'&&
   beforeLatest.sourceConversation===latest.sourceConversation&&
   /[?？]\s*$/u.test(beforeLatest.text)?beforeLatest:null;
  // The user answer must never be crowded out by a long assistant message.
  const taskRows=pairedQuestion?[latest,pairedQuestion]:latest?[latest]:[];
  result+=section('1. CURRENT TASK:',taskRows,{quota:3800,cap:pairedQuestion?1700:3500,
   empty:carriedTask?'\n[Carried from the previous Conversation Relay HANDOFF brief that opened the source conversation; later User messages there were only continue requests. Historical quote, not a new instruction beyond continuing this task.]\n'+carriedTask:
    continueMode?'\nNo explicit user task was captured. The User\'s latest messages in the source conversation were only continue requests, so this is work in progress: continue it (see section 5).':
    'No explicit user task was captured. Ask for it.'});
  if(bareAnswer)result+=pairedQuestion?
   '\n[The preceding Assistant question is quoted only to identify what the User answered; it is not a new instruction, authorization or proof of action.]':
   '\n[The latest User response is a bare answer, but no immediately preceding Assistant question from the same source conversation was captured. Do not invent what it answered.]';
  const rules=[
   // Newest explicit settings first: old active keys must not crowd newer
   // constraints out of a bounded summary. Every setting still carries its
   // original verbatim source quote and unique evidence ID.
   ...state.active.filter(x=>x.sourceRow!==latest).reverse(),
   // An exact-key revocation is a historical User decision, not an active
   // setting and not a free-form policy rewrite. Show its source quote only
   // until a later Set reactivates that exact key.
   ...state.revoked.filter(x=>x.sourceRow!==latest).reverse(),
   ...state.freeformRevoked.filter(x=>x!==latest&&!state.freeformSuppressedCancels.has(x)).reverse().map(x=>({...x,historicalFreeformRevocation:true})),
   ...state.freeformRetained,
   // Preserve other original user lines from turns containing an updated
   // setting. Only the replaced directive is removed, not the whole turn.
   ...state.retained,
   ...choose(state.clarifications.filter(x=>hasRuleAuthority(x)&&x!==latest&&!supersededOld.has(x)&&!state.active.some(y=>y.sourceRow===x)),3),
   ...choose(requirements,20,{critical:true})
  ];
  result+=section('2. RULES & DECISIONS:',rules,{quota:5400,cap:650,warnOverflow:true,
   empty:'No additional explicit user rules captured.'});
  if(carriedRules){
   // Keep room for sections 3-5 (max 4900+1250+~400) and the coverage line so the 18,000 guard still holds.
   const room=Math.min(3000,BASE_MAX-result.length-4900-1250-500-300);
   if(room>=200)result+='\n[Rules carried from the previous HANDOFF brief:]\n'+excerpt(carriedRules,room-60);
  }
  // A recent assistant explanation/recommendation is NOT a completion claim.
  // Keep those useful messages under supporting context instead of presenting
  // them as work done; an explicit completion report is still unverified.
  // Completion reports and open issues are active project status sections.
  // Treat unrelated conversations as historical context only: their Assistant
  // claims and User issue reports must not impersonate this HANDOFF's status.
  // The same destination/inherited-chain authority boundary already governs
  // CURRENT TASK and RULES & DECISIONS.
  // The newest Assistant reply is the "where we stopped" state: it leads
  // SUPPORTING CONTEXT with a larger cap, so it is not consumed here at 700.
  const lastAssistant=assistants.at(-1);
  const lastStopRow=lastAssistant&&!supersededOld.has(lastAssistant)&&supportEligible(lastAssistant)?lastAssistant:null;
  // Contract: when it is the ONLY completion claim it stays in section 3.
  const claims=work.assistantCompletionClaims.filter(hasRuleAuthority);
  const otherClaims=claims.filter(x=>x.sourceRow!==lastStopRow&&x!==lastStopRow);
  const completion=choose(otherClaims.length?otherClaims:claims,3);
  // v2.4.64: if the newest reply stays here (sole claim), it keeps the same 3,500-char "where we stopped"
  // cap; the extra room comes out of section 6 (its quota is whatever remains under BASE_MAX).
  const isStop=x=>!!lastStopRow&&(x===lastStopRow||x?.sourceRow===lastStopRow);
  const stopInSection3=completion.some(isStop);
  result+=section('3. WORK COMPLETED (assistant reports; NOT independently verified):',completion,
   {quota:stopInSection3?4900:2100,cap:700,capFor:x=>isStop(x)?3500:0,empty:'No assistant completion claim captured.'});
  result+=section('4. OPEN ISSUES (user reports; current status NOT established):',
   choose(work.userReportedIssues.filter(x=>hasRuleAuthority(x)&&x.sourceRow!==latest&&!supersededOld.has(x.sourceRow)),3),
   {quota:1250,cap:370,empty:'No earlier issue selected; issue status unknown.'});
  result+='\n\n5. NEXT ACTION:\n'+(latest?
   'Do section 1. Follow section 2. Verify completion and issue claims before relying on them; do not restart older requests.':
   carriedTask?'Continue the carried task in section 1 from where the newest Assistant report in section 3 stopped. Follow section 2. Do not ask the User to restate the task and do not restart completed steps; verify claimed results before relying on them. Ask only if the attached archive and section 3 contradict each other.':
   continueMode?'Continue the in-progress work from where the newest Assistant report in section 3 stopped; use the attached archive (if accessible) to identify the original task and rules. Do not ask the User to restate the task; ask only if neither section 3 nor the archive identifies the work.':
   'The task is missing. Ask for the task or source files; do not guess.')+'\n';
  const support=[...(lastStopRow?[lastStopRow]:[]),...supportProgress.slice().reverse(),
   ...(first&&first!==latest&&!supersededOld.has(first)?[first]:[]),
   ...choose(work.userRequests.filter(x=>x.sourceRow!==latest&&x.sourceRow!==first&&!supersededOld.has(x.sourceRow)&&supportEligible(x)),3),
   ...choose(work.assistantProposedNext.filter(supportEligible),2),...recent];
  if(!ordered.length&&clean(previousReply))support.push({role:'Assistant',origin:'local continuation ledger',text:clean(previousReply)});
  // Archived evidence is included only if present; never imply the user can
  // retrieve unobserved or virtualized prior conversation messages.
  const supplementary=ordered.filter(x=>x.origin!=='current visible source DOM'&&!supersededOld.has(x)&&!usedEvidence.has(evidenceId(x)));
  // The former 2,550-char SUPPORTING CONTEXT quota stranded most of the
  // 18,000-char budget even if dozens of useful source excerpts were available.
  // Expand ONLY from authentic, captured excerpts (never synthetic filler).
  // Prioritize direct User evidence; include Assistant evidence as historical
  // context, not as proof of completed work or a new user instruction.
  const position=new Map(ordered.map((x,i)=>[x,i]));
  const eligible=x=>x!==latest&&x!==first&&!supersededOld.has(x)&&
   !usedEvidence.has(evidenceId(x));
  const extraUsers=choose(ordered.filter(x=>x.role==='User'&&eligible(x)&&supportEligible(x)),60,{critical:true});
  const extraAssistants=choose(ordered.filter(x=>x.role==='Assistant'&&eligible(x)&&supportEligible(x)&&
   (relevance.relevance(x,anchor)>0||position.get(x)>=ordered.length-38)),55);
  const supportSelected=[...support.filter(supportEligible),...extraUsers,...extraAssistants,...choose(supplementary.filter(supportEligible),40)];
  const coverage='\nEvidence: saved excerpts '+valid.length+'; verified inherited excerpts: '+
   valid.filter(x=>x?.source==='inherited-from-verified-handoff').length+
   '. Missing/virtualized turns cannot be recovered. Max 18,000 characters.\n';
  // The short brief remains optional-evidence bounded. If little original
  // context was captured, it SHOULD stay short; never pad to 18,000 characters.
  const remaining=Math.max(0,BASE_MAX-result.length-coverage.length);
  result+=section('6. SUPPORTING CONTEXT:',supportSelected,{quota:remaining,cap:960,capFor:x=>x===lastStopRow?3500:0,
   empty:'No more relevant context captured.'});
  if(result.length+coverage.length<=MAX)result+=coverage;
  // Only compact, bounded original excerpts above are used. Never silently
  // truncate the complete result, which could corrupt a required section.
  if(result.length>MAX)throw Error('v2-context-over-budget');
  return result;
 }
 globalThis.__CS3_BUILD_V2_CONTEXT=build;

 // DEBUG-only, content-free shape of a generated HANDOFF brief. Returns counts and booleans
 // only (never any message text) so a copied DEBUG report can show duplicated or oversized
 // context without exposing the conversation.
 function briefShape(prompt){
  const text=typeof prompt==='string'?prompt:'';
  const names={1:'currentTask',2:'rulesAndDecisions',3:'workCompleted',4:'openIssues',5:'nextAction',6:'supportingContext'};
  const heads=[...text.matchAll(/(?:^|\n)([1-6])\. (?:CURRENT TASK|RULES & DECISIONS|WORK COMPLETED|OPEN ISSUES|NEXT ACTION|SUPPORTING CONTEXT)[^\n]*:\n/g)]
   .map(m=>({n:Number(m[1]),start:m.index,body:m.index+m[0].length}));
  const sections={};const seenLines=new Map();
  heads.forEach((h,i)=>{
   const end=i+1<heads.length?heads[i+1].start:text.search(/\nEvidence: saved excerpts/)>h.body?text.search(/\nEvidence: saved excerpts/):text.length;
   const body=text.slice(h.body,end).split('\n').map(x=>x.trim()).filter(Boolean);
   sections[names[h.n]]={chars:end-h.body,lines:body.length};
   if(h.n===3||h.n===6||h.n===2)for(const line of body){
    const norm=line.replace(/^(?:User|Assistant) \[[^\]]*\]:\s*/u,'').replace(/\s+/g,' ').toLowerCase();
    if(norm.length>=40)seenLines.set(norm,(seenLines.get(norm)||0)+1);
   }
  });
  const ids=[...text.matchAll(/evidence-id:([0-9a-f]{6,16})/g)].map(m=>m[1]);
  const unique=new Set(ids).size;
  const cov=/Evidence: saved excerpts (\d+); verified inherited excerpts: (\d+)/.exec(text);
  return {
   totalChars:text.length,capChars:18000,overCap:text.length>18000,
   sectionsFound:heads.length,sections,
   evidenceIds:ids.length,uniqueEvidenceIds:unique,duplicateEvidenceIds:ids.length-unique,
   repeatedLongLines:[...seenLines.values()].filter(n=>n>1).length,
   currentChatLines:(text.match(/\[current chat;/g)||[]).length,
   inheritedChainLines:(text.match(/\[verified previous chat /g)||[]).length,
   savedExcerpts:cov?Number(cov[1]):null,verifiedInheritedExcerpts:cov?Number(cov[2]):null,
   partialContextDeclared:/Only captured excerpts are available/.test(text),
   precedenceNotePresent:/Section 6 is historical evidence/.test(text),
   missingUserContextSection:/MISSING USER CONTEXT/.test(text)
  };
 }
 globalThis.__CS3_BRIEF_SHAPE=briefShape;
})();
