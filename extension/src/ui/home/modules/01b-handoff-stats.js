'use strict';
// Observational display only. Never reconstruct sends or modify counters.
let cs3StatsSnapshot=null,cs3StatsConversation=null,cs3StatsFetchedAt=0;
let cs3StatsInFlight=null;
const cs3StatsNode=id=>document.getElementById(id);
function cs3RenderHandoffStats(state){
 const pane=cs3StatsNode('handoffStats');
 if(!pane)return;
 const conv=state?.conversation;
 pane.hidden=!conv;
 if(!conv)return;
 const stat=cs3StatsConversation===conv?cs3StatsSnapshot:null;
 const number=v=>Number.isSafeInteger(v)&&v>=0?String(v):'—';
 cs3StatsNode('statsTransfers').textContent=stat?number(stat.verifiedHandoffs):'—';
 cs3StatsNode('statsChatContinues').textContent=number(state.segmentCount);
 cs3StatsNode('statsTotalContinues').textContent=number(state.count);
 for(const [id,key] of [
  ['statsTransfersLabel','Verified HANDOFFs'],['statsChatLabel','Continues in this chat'],
  ['statsTotalLabel','Count (chain)'],['statsHistoryLabel','Continues per HANDOFF']
 ])cs3StatsNode(id).textContent=uiText(key);
 const history=cs3StatsNode('statsHistoryList'),note=cs3StatsNode('statsHistoryNote');
 history.replaceChildren();
 if(!stat){note.hidden=false;note.textContent=uiText('Not available');return}
 for(const item of stat.segments){
  const li=document.createElement('li');
  const label=item.current?uiText('Current chat'):(uiText('Previous chat')+' '+item.index);
  const total=item.current?state.segmentCount:item.continues;
  li.textContent=label+' · '+number(total)+' '+uiText('continues')+
   (item.current&&stat.outgoingVerified?' · HANDOFF ✓':'');
  history.append(li);
 }
 note.hidden=!stat.historyIncomplete;
 if(stat.historyIncomplete)note.textContent=uiText('History is incomplete; only UI-verified HANDOFFs are counted.');
}
async function refreshHandoffStats(state,force=false){
 if(!state?.conversation){cs3StatsConversation=null;cs3StatsSnapshot=null;cs3RenderHandoffStats(state);return}
 const conv=state.conversation;
 cs3RenderHandoffStats(state);
 const now=Date.now();
 if(!force&&cs3StatsConversation===conv&&cs3StatsSnapshot&&now-cs3StatsFetchedAt<5000)return;
 if(cs3StatsInFlight)return;
 cs3StatsInFlight=(async()=>{
  try{
   const result=await request('CS3_HANDOFF_STATS');
   if(result?.ok&&result.conversation===conv&&activeConversation===conv){
    cs3StatsConversation=conv;cs3StatsSnapshot=result;cs3StatsFetchedAt=Date.now();
    cs3RenderHandoffStats(lastDisplayedState);
   }
  }catch(_e){/* Keep last known statistics; no impact on HANDOFF. */}
 })();
 try{await cs3StatsInFlight}finally{cs3StatsInFlight=null}
}
