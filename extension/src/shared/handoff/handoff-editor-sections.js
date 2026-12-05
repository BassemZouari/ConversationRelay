'use strict';
// Pure deterministic section editor. An exclusion is a user-selected policy,
// never permission to Send. Only text already authored by Context Engine v2
// is eligible; no content from the web page is accepted as a new prompt.
(()=>{
 const headings=[
  ['task','1. CURRENT TASK:',true],
  ['rules','2. RULES & DECISIONS:'],
  ['work-done','3. WORK COMPLETED (assistant reports; NOT independently verified):'],
  ['open-issues','4. OPEN ISSUES (user reports; current status NOT established):'],
  ['next-action','5. NEXT ACTION:',true],
  ['support','6. SUPPORTING CONTEXT:'],
  ['current-request','CURRENT USER REQUEST / WHAT TO DO NEXT (direct evidence):',true],
  ['original-goal','ORIGINAL OBSERVED GOAL (might have changed):'],
  ['settings','ACTIVE EXPLICIT USER SETTINGS (last value for the SAME named setting, directly quoted):'],
  ['corrections','RECENT USER CORRECTIONS OR CLARIFICATIONS (direct quotes; may replace older instructions):'],
  ['constraints','EARLIER EXPLICIT USER CONSTRAINTS (historical quotes; prefer newer user statements):'],
  ['superseded','SUPERSEDED SETTINGS (exact-key updates only; older excerpts are historical, not active):'],
  ['requests','EARLIER DIRECT USER WORK REQUESTS (status unknown; do not re-execute automatically):'],
  ['issues','USER-REPORTED ISSUES (historical reports; current resolution not established):'],
  ['completed','ASSISTANT-REPORTED COMPLETION (claims ONLY, not validated results):'],
  ['proposals','ASSISTANT-PROPOSED NEXT STEPS (suggestions, NOT user instructions):'],
  ['progress','LATEST ASSISTANT PROGRESS (claims, not independently verified):'],
  ['other','OTHER RELEVANT OBSERVED CONTEXT (original sequence; selected by keyword overlap and recency):'],
  ['previous-assistant','LAST RECORDED ASSISTANT EXCERPT (not independently verified):'],
  ['missing-context','MISSING USER CONTEXT: Current source text does not prove an actionable user request. Ask only for the missing task or required files.',true],
  ['extra-evidence','ADDITIONAL SAVED OBSERVED EVIDENCE (historical excerpts; not a full transcript):']
 ];
 const titleByLine=new Map(headings.map(([id,title,required])=>[title,{id,title,required:!!required}]));
 const valid=text=>typeof text==='string'&&text.length<=18000&&[
 'AUTOMATIC CHATSEQUEL HANDOFF — CONTEXT ENGINE\n',
 'AUTOMATIC CHATSEQUEL HANDOFF — CONTEXT ENGINE v2\n',
 'AUTOMATIC CHATSEQUEL HANDOFF — CONTEXT ENGINE v2 (BETA)\n'
 ].some(prefix=>text.startsWith(prefix));
 // FNV-1a; the worker ALWAYS checks against its own authoritative prompt,
 // so these IDs are display/selection keys, not security tokens.
 const digest=value=>{let h=2166136261;for(let i=0;i<value.length;i++){h^=value.charCodeAt(i);h=Math.imul(h,16777619)}return (h>>>0).toString(16).padStart(8,'0')};
 function parse(text){
  if(!valid(text))throw Error('invalid-v2-handoff');
  const matches=[];
  // Only headings preceded by an empty line can split the prompt.
  const lines=text.split('\n');let index=0;
  for(let i=0;i<lines.length;i++){
   const header=titleByLine.get(lines[i]);
   if(header&&i>=1&&lines[i-1]===''){ 
    const at=index;
    matches.push({...header,start:Math.max(0,at-2)}); // consume one leading newline, leave whitespace in base
   }
   index+=lines[i].length+1;
  }
  const footer=text.includes('\n\n5. NEXT ACTION:')?-1:text.lastIndexOf('\n\nNEXT ACTION:');
  const blocks=[];
  const limit=footer>=0?footer:text.length;
  for(let i=0;i<matches.length;i++){
   const info=matches[i],next=i+1<matches.length?matches[i+1].start:limit;
   if(info.start<0||info.start>=limit||next<=info.start)continue;
   const raw=text.slice(info.start,next);
   const items=[];
   // Each quoted source excerpt is a separate optional block; the heading
   // and critical current request remain fixed.
   if(!info.required){
    const matcher=/\n(?=(?:User|Assistant) \[[^\n]{1,280}\]: )/g;
    let m;const starts=[];
    while((m=matcher.exec(raw)))starts.push(m.index);
    const count=starts.length;
    for(let j=0;j<count;j++){
     const s=starts[j],e=j+1<count?starts[j+1]:raw.length;
     const itemText=raw.slice(s,e);
     const ref=/evidence-id:([0-9a-f]{8})/.exec(itemText.slice(0,300));
     const key=ref?ref[1]:digest(itemText.trim());
     items.push({id:'excerpt:'+info.id+':'+key,title:itemText.trim().slice(0,110),length:itemText.length,start:s,end:e});
    }
   }
   blocks.push({id:'section:'+info.id,title:info.title,required:info.required,
    text:raw,length:raw.length,start:info.start,end:next,items});
  }
  return {blocks,preamble:text.slice(0,blocks[0]?.start??limit),footer:text.slice(limit),length:text.length};
 }
 const keys=text=>{const p=parse(text),all=new Set();for(const s of p.blocks){if(!s.required)all.add(s.id);for(const item of s.items)all.add(item.id)}return all};
 function apply(text,excluded=[]){
  const p=parse(text),ex=new Set(excluded),all=keys(text);
  if(excluded.length>250||ex.size!==excluded.length||[...ex].some(id=>!all.has(id)))throw Error('unknown-or-duplicate-exclusion');
  let result=p.preamble;
  for(const s of p.blocks){
   if(!s.required&&ex.has(s.id))continue;
   if(!s.items.length){result+=s.text;continue}
   let position=0;
   for(const item of s.items){result+=s.text.slice(position,item.start);
    if(!ex.has(item.id))result+=s.text.slice(item.start,item.end);
    position=item.end;
   }
   result+=s.text.slice(position);
  }
  result+=p.footer;
  if(!valid(result)||result.length<150)throw Error('edited-handoff-invalid');
  return result;
 }
 globalThis.__CS3_HANDOFF_EDITOR={parse,keys,apply,digest,valid};
})();
