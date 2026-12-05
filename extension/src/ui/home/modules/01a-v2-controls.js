'use strict';
// V2 is the only context engine. The inherited storage/message IDs are kept
// to preserve existing saved evidence and consent across the v2.0 upgrade.
let betaSeenConversation=null;
const betaNode=id=>document.getElementById(id);
function setBetaFeedback(message){betaNode('betaMessage').textContent=message||'';}
function renderBetaChoice(data){
 const count=Number(data?.storedTurns)||0;
 betaNode('betaStoredCount').textContent=uiFormat('{count} saved excerpts',{count});
 betaNode('betaCarryToggle').checked=data?.carryEnabled===true;
 const lineage=data?.lineage;
 betaNode('betaLineageStatus').textContent=lineage?.generation?
  uiFormat('Inherited verified context · generation {generation} · {count} excerpts (local only).',{generation:lineage.generation,count:lineage.excerptsInherited||0}):'';
}
async function refreshBetaForConversation(force=false){
 const conv=activeConversation;
 if(!conv){betaNode('betaCard').hidden=true;betaSeenConversation=null;return;}
 betaNode('betaCard').hidden=false;
 if(!force&&conv===betaSeenConversation)return;
 betaSeenConversation=conv;
 const r=await request('CS3_BETA_STATUS');
 if(activeConversation!==conv)return;
 if(r?.ok)renderBetaChoice(r);else setBetaFeedback(uiFormat('Saved-history status: {reason}',{reason:r?.error||uiText('unavailable')}));
}
const updateBetaButtons=busy=>['betaCarryToggle','betaPreview','betaClear'].forEach(id=>betaNode(id).disabled=busy);
betaNode('betaCarryToggle').onchange=async()=>{
 const box=betaNode('betaCarryToggle'),approved=box.checked;
 updateBetaButtons(true);
 try{
  const r=await request('CS3_BETA_CARRY_SELECT',{enabled:approved,userApproved:true});
  if(!r?.ok)throw Error(r?.error||uiText('Could not update context inheritance consent'));
  setBetaFeedback(approved?uiText('Saved excerpts can be inherited by the next verified HANDOFF. No extra Send permission.'):uiText('Saved-excerpt inheritance disabled for future HANDOFFs.'));
 }catch(e){setBetaFeedback(String(e))}
 finally{updateBetaButtons(false);await refreshBetaForConversation(true)}
};
betaNode('betaPreview').onclick=()=>openHandoffViewer();
betaNode('betaClear').onclick=async()=>{
 const confirmed=window.confirm(uiText('Delete the saved context for this chat and disable future cross-chat carry? The HANDOFF engine stays active and may collect new excerpts while this conversation is monitored. Existing HANDOFF safety records are unaffected.'));
 if(!confirmed)return;
 updateBetaButtons(true);
 try{
  const r=await request('CS3_BETA_CLEAR',{userApproved:true});
  if(!r?.ok)throw Error(r?.error||uiText('Could not clear saved context'));
  setBetaFeedback(uiText('Saved context cleared; The HANDOFF engine stays active and may collect new excerpts while monitored. Cross-chat carry is OFF.'));
  await refreshBetaForConversation(true);
 }catch(e){setBetaFeedback(String(e))}finally{updateBetaButtons(false)}
};
