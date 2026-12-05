'use strict';
// Read-only statistics. Never grant Send/HANDOFF permission from these records.
// A completed HANDOFF must have both a distinct destination conversation and
// the exact UI-observed submitted outcome; legacy URL-only submissions do NOT
// count. Failure/Restart attempts are excluded by design.
const cs3StatsValidConversation=conv=>typeof conv==='string'&&/^[0-9a-f-]{36}$/i.test(conv);
function cs3StatsVerifiedTransfer(source,record){
 return cs3StatsValidConversation(source)&&record?.conversation===source&&
  cs3StatsValidConversation(record.destinationConversation)&&source!==record.destinationConversation&&
  record.phase==='submitted'&&record.sendOutcome==='verified-ui'&&
  record.deliveryStatus==='user-turn-observed'&&Number.isFinite(record.sentAt)&&
  record.sentAt>0&&Number.isInteger(record.sourceTabId)&&record.sourceTabId===record.targetTabId;
}
function cs3VerifiedHandoffHistory(conversation,workflows,ledgers){
 const empty={verifiedHandoffs:0,segments:[],historyIncomplete:false};
 if(!cs3StatsValidConversation(conversation))return empty;
 const incoming=new Map();
 for(const [source,record] of Object.entries(workflows||{})){
  if(!cs3StatsVerifiedTransfer(source,record))continue;
  const dest=record.destinationConversation;
  if(!incoming.has(dest))incoming.set(dest,[]);
  incoming.get(dest).push({source,record});
 }
 let cursor=conversation,historyIncomplete=false;
 const visited=new Set(),backwards=[];
 for(let i=0;i<51;i++){
  if(visited.has(cursor)){historyIncomplete=true;break}
  visited.add(cursor);
  const ledger=ledgers?.[cursor];
  backwards.push({conversation:cursor,
   continues:Number.isSafeInteger(ledger?.segmentCount)&&ledger.segmentCount>=0?ledger.segmentCount:null});
  const preceding=incoming.get(cursor)||[];
  if(preceding.length===0){
   // A carried ledger without its original verified transfer indicates that
   // this retained history is incomplete. Do not invent a count for it.
   if(Object.keys(ledger?.carriedFrom||{}).length)historyIncomplete=true;
   break;
  }
  if(preceding.length!==1){historyIncomplete=true;break}
  const {source,record}=preceding[0];
  const savedTime=ledger?.carriedFrom?.[source];
  if(savedTime!==undefined&&savedTime!==record.sentAt){historyIncomplete=true;break}
  backwards[backwards.length-1].incomingAt=record.sentAt;
  cursor=source;
  if(i===50)historyIncomplete=true;
 }
 const segments=backwards.reverse().map((entry,index,array)=>({
  index:index+1,conversation:entry.conversation,continues:entry.continues,
  current:index===array.length-1
 }));
 const knownSum=segments.reduce((n,row)=>n+(row.continues??0),0);
 const total=ledgers?.[conversation]?.count;
 if(Number.isSafeInteger(total)&&total>knownSum)historyIncomplete=true;
 if(segments.some(row=>row.continues===null))historyIncomplete=true;
 // A user may reopen the last *source* after it handed off successfully.
 // Count that verified outgoing transfer as well, without treating an old
 // failed/restarted attempt as a completed HANDOFF.
 const outgoing=cs3StatsVerifiedTransfer(conversation,workflows?.[conversation])&&
  !visited.has(workflows[conversation].destinationConversation);
 return {verifiedHandoffs:Math.max(0,segments.length-1)+(outgoing?1:0),
  outgoingVerified:!!outgoing,segments,historyIncomplete};
}
async function cs3HandoffStatistics(id){
 const conv=await currentConversation(id);
 if(!conv)return {ok:true,conversation:null,verifiedHandoffs:0,segments:[],historyIncomplete:false};
 try{
  const snapshot=await chrome.storage.local.get([CKEY,HKEY]);
  return {ok:true,conversation:conv,...cs3VerifiedHandoffHistory(conv,
   snapshot[HKEY]||{},snapshot[CKEY]||{})};
 }catch(_e){return {ok:false,error:'HANDOFF statistics unavailable'};}
}
