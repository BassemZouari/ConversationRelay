'use strict';
// V2 deterministic excerpt selection. No speculative task resolution,
// AI, navigation, storage, or side effects. Matching a word is not a fact claim.
(()=>{
 const stops=new Set(('the a and for from with this that then not you your into onto have has was were will should about please could would also ' +
  'fix add make build new old test need want work task step after before same latest next just only user assistant ' +
  'אני אתה את זה של על אל עם בלי גם רק בוא בואו לנו לי לך היא הוא היה כבר עוד כבר מה האם איך ' +
  'שיחה שיחות המשך להמשיך ממשיכים המשךהמשך שפר לשפר תוסף הצעד שלב הבא בדיקה לעשות ').split(/\s+/));
 const tokenize=text=>{
  const words=String(text??'').normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}]+/gu)||[];
  return [...new Set(words.filter(x=>x.length>=3&&x.length<=32&&!stops.has(x)&&!/^\d+$/.test(x)))].slice(0,160);
 };
 const isAnchor=row=>row?.role==='User'&&typeof row.text==='string'&&
  !/^(?:המשך|תמשיך|בוא\s+נמשיך|continue|continue now|next|go on)[\s.!…]*$/iu.test(row.text.trim())&&
  !/^(?:AUTOMATIC CHATSEQUEL HANDOFF|```|>)/.test(row.text.trim());
 function anchors(rows){
  const users=(Array.isArray(rows)?rows:[]).filter(isAnchor);
  return users.slice(-2).reverse().map((x,i)=>({terms:new Set(tokenize(x.text)),factor:i===0?1:.45}));
 }
 function relevance(row,anchor){
  if(!row||!Array.isArray(anchor)||!anchor.length)return 0;
  const words=tokenize(row.text);if(!words.length)return 0;
  const terms=new Set(words);let best=0;
  for(const a of anchor){
   const common=[...a.terms].filter(w=>terms.has(w));
   // Single generic keyword matches are too weak to outweigh recency.
   const significant=common.filter(w=>w.length>=7);
   if(common.length<2&&!significant.length)continue;
   const score=(common.length>=2?Math.min(6,common.length)*22:13)*a.factor;
   best=Math.max(best,score);
  }
  return best;
 }
 // A positive statement that a piece of background is unrelated is reliable
 // evidence for omitting that *optional* quotation from the short brief.
 // This is not applied to current tasks, rules, or the raw user-selected archive.
 function explicitlyOffTopic(row){
  const text=String(row?.text||'');
  if(text.length>500||!text)return false;
  // Do not drop a restriction ABOUT irrelevant material (e.g. "do not include noise").
  if(/\b(?:do not|don't|never|must not)\s+(?:include|add|forward|send)\b|(?:אל\s+ת(?:כלול|צרף|עביר)|לא\s+לכלול|אסור\s+לכלול)/iu.test(text))return false;
  return /(?:\b(?:off[ -]topic|unrelated\s+to\s+(?:the\s+|this\s+)?(?:task|project|requirements)|not\s+related\s+to\s+(?:the\s+|this\s+)?(?:task|project|requirements))\b|(?:אין\s+(?:לכך\s+)?קשר\s+(?:ל|אל)\s*(?:דרישות|משימה|תהליך|פרויקט|תוכנה)|לא\s+קשור\s+(?:ל|אל)\s*(?:משימה|תהליך|דרישות|פרויקט|תוכנה)))/iu.test(text);
 }
 function select(items,sourceRows,anchor,count,options={}){
  const input=Array.isArray(items)?items:[],rows=Array.isArray(sourceRows)?sourceRows:[];
  if(count<=0||!input.length)return [];
  const position=new Map(rows.map((r,i)=>[r,i]));
  const scored=input.map((item,i)=>{
   const origin=item?.sourceRow||item;
   const index=position.has(origin)?position.get(origin):rows.length+i;
   const age=rows.length<=1?1:index/Math.max(1,rows.length-1);
   const critical=options.critical&&item.role==='User'&&
    /\b(?:never|must not|do not|don't|must|preserve|without)\b|(?:אסור|לא למחוק|לא לשנות|חייב|בלי)/iu.test(item.text)?9:0;
   return {item,index,score:relevance(item,anchor)+age*30+critical};
  });
  scored.sort((a,b)=>b.score-a.score||b.index-a.index);
  const winners=scored.slice(0,count);
  // Evidence is *presented* chronologically, not in arbitrary score order.
  winners.sort((a,b)=>a.index-b.index);
  return winners.map(x=>x.item);
 }
 globalThis.__CS3_BETA_RELEVANCE={anchors,select,relevance,tokenize,explicitlyOffTopic};
})();
