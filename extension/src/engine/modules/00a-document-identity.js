'use strict';
// Source and target document fencing. Chrome 106+ attaches a documentId to
// injection results and content-script messages. Older versions can still
// check the live URL and conversation, but do not pretend to have a UUID.
// Chrome's native extension documentId is a 32-character hexadecimal
// UnguessableToken (no hyphens), NOT a hyphenated RFC-4122 UUID. Keep the
// latter accepted for older fixtures/compatible implementations, but never
// manufacture, normalize or strip characters from a browser document ID.
function cs3DocumentId(v){return typeof v==='string'&&
 (/^[0-9a-f]{32}$/i.test(v)||
  /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(v))?v:null;}
function cs3DocumentConversation(url){try{return conversationFromUrl(url)}catch(_e){return null}}
// A hung or frozen page must never hold the single storage lane (or any other
// await chain) forever. The late result of a timed-out call is discarded.
const CS3_PAGE_SCRIPT_TIMEOUT_MS=8000;
// A document identity requires BOTH the injected page snapshot and the Chrome
// tab's current URL. Never let a frozen tabs.get hold up recovery/validation.
const CS3_DOCUMENT_TAB_LOOKUP_TIMEOUT_MS=2500;
function cs3WithTimeout(promise,ms,label){
 if(!(ms>0))return promise;
 let timer=null;
 const guard=new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error(label||'cs3-timeout')),ms)});
 // Never leave an unhandled rejection behind when the late call settles.
 Promise.resolve(promise).catch(()=>{});
 return Promise.race([promise,guard]).finally(()=>clearTimeout(timer));
}
async function cs3LiveDocument(id){
 try{
  const [shot]=await cs3WithTimeout(chrome.scripting.executeScript({target:{tabId:id,frameIds:[0]},func:scChatPageIdentity}),CS3_PAGE_SCRIPT_TIMEOUT_MS,'cs3-live-document-timeout');
  const tab=await cs3WithTimeout(chrome.tabs.get(id),CS3_DOCUMENT_TAB_LOOKUP_TIMEOUT_MS,'cs3-live-document-tab-timeout');
  if(shot?.frameId!==0||!shot.result?.href||!/^https:\/\/chatgpt\.com(?:\/|$)/.test(shot.result.href)||
     !/^https:\/\/chatgpt\.com(?:\/|$)/.test(String(tab?.url||'')))return {ok:false,error:'document-not-chatgpt-main-frame'};
  // A present but malformed browser documentId is a failed identity
  // proof, not permission to silently downgrade to frameId-only transport.
  const documentId=cs3DocumentId(shot.documentId);
  if(shot.documentId!=null&&!documentId)
   return {ok:false,error:'malformed-chrome-document-id'};
  // SPA route changes do not necessarily change documentId. Compare URL
  // as well as documentId so a route update during an await is rejected.
  if(new URL(shot.result.href).pathname.replace(/\/$/,'')!==
     new URL(tab.url).pathname.replace(/\/$/,'')||
     cs3DocumentConversation(shot.result.href)!==cs3DocumentConversation(tab.url))
   return {ok:false,error:'document-route-race',transient:true};
  return {ok:true,documentId,conversation:shot.result.conversation,project:shot.result.project===true,
   pageUrl:shot.result.href,tabUrl:tab.url};
 }catch(e){return {ok:false,error:'document-identity-unavailable',transient:true,detail:String(e?.message||e).slice(0,120)}}
}
async function cs3VerifyDocument(id,conversation,expectedDocumentId=null){
 if(expectedDocumentId!=null&&!cs3DocumentId(expectedDocumentId))
  return {ok:false,error:'invalid-expected-document-id'};
 const live=await cs3LiveDocument(id);
 if(!live.ok||live.conversation!==conversation)return {ok:false,error:'source-conversation-or-document-changed'};
 if(cs3DocumentId(expectedDocumentId)&&live.documentId!==expectedDocumentId)
  return {ok:false,error:'source-document-changed'};
 return live;
}
async function cs3VerifyContentSender(id,sender,expectedConversation){
 if(!sender?.tab||sender.tab.id!==id||sender.frameId!==0||
    sender.documentLifecycle&&sender.documentLifecycle!=='active')
  return {ok:false,error:'not-active-top-frame'};
 const live=await cs3LiveDocument(id);
 if(!live.ok)return live;
 if(sender.documentId!=null&&!cs3DocumentId(sender.documentId))
  return {ok:false,error:'invalid-sender-document-id'};
 if(cs3DocumentId(sender.documentId)&&live.documentId!==sender.documentId)
  return {ok:false,error:'stale-document-message'};
 // MessageSender.url is the document's URL when the script was loaded.
 // ChatGPT uses SPA history changes without a new document, so an old / or
 // /c/<id> sender URL is not itself evidence of a stale request. A matching
 // Chrome documentId + the message's explicit conversation is authoritative.
 if(!/^https:\/\/chatgpt\.com(?:\/|$)/.test(String(sender.url||'')))
  return {ok:false,error:'sender-not-chatgpt'};
 if(expectedConversation!==undefined&&expectedConversation!==live.conversation)
  return {ok:false,error:'stale-conversation-message'};
 // Chrome versions without documentId have weaker identity guarantees. If
 // the sender was already in a /c/<id>, reject a different live conversation.
 if((!cs3DocumentId(sender.documentId)||!live.documentId)&&
    cs3DocumentConversation(sender.url)&&cs3DocumentConversation(sender.url)!==live.conversation)
  return {ok:false,error:'stale-conversation-message'};
 return live;
}
// A documentId identifies the Chrome document, not its ChatGPT SPA route.
// Every state-changing content request must carry a *page* conversation
// captured when the request was initiated. msg.conversation may intentionally
// refer to the source chat while a HANDOFF agent runs on the fresh target.
async function cs3VerifyBoundContentMutation(id,sender,msg){
 if(!msg||!Object.prototype.hasOwnProperty.call(msg,'pageConversation')||
    !(msg.pageConversation===null||
      (typeof msg.pageConversation==='string'&&
       /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(msg.pageConversation))))
  return {ok:false,error:'page-conversation-binding-required'};
 return cs3VerifyContentSender(id,sender,msg.pageConversation);
}
// bounded=false (default) keeps the old unbounded wait (manual HANDOFF snapshots read the whole chat
// and can legitimately be slow); the cheap platform-limit probe passes bounded=true (8s).
async function cs3CaptureSourceSnapshot(id,conversation,func,args=[],bounded=false){
 const before=await cs3VerifyDocument(id,conversation);
 if(!before.ok)return before;
 if(before.project)return {ok:false,error:'project-handoff-unsupported'};
 try{
  const [shot]=await cs3WithTimeout(chrome.scripting.executeScript({target:{tabId:id,frameIds:[0]},func,args}),bounded?CS3_PAGE_SCRIPT_TIMEOUT_MS:0,'cs3-snapshot-timeout');
  // A negative platform-limit probe can legitimately omit conversation;
  // the caller may then attempt an explicitly approved manual fallback.
  if(shot?.frameId!==0||!shot?.result||
     (shot.result.conversation!==conversation&&
      !(shot.result.verified===false&&shot.result.conversation==null)))
   return {ok:false,error:'snapshot-source-mismatch'};
  if(before.documentId&&shot.documentId!==before.documentId)
   return {ok:false,error:'snapshot-document-changed'};
  const after=await cs3VerifyDocument(id,conversation,shot.documentId||before.documentId);
  if(!after.ok||after.project)return {ok:false,error:'snapshot-invalidated-during-collection'};
  return {ok:true,snapshot:shot.result,conversation,documentId:shot.documentId||before.documentId||null,
   capturedAt:Date.now()};
 }catch(_e){return {ok:false,error:'snapshot-collection-failed'}}
}
function cs3SnapshotBinding(capture,transferId){
 return {conversation:capture.conversation,transferId,documentId:capture.documentId||null,
  capturedAt:capture.capturedAt};
}
async function cs3RevalidateSnapshot(id,capture,transferId=null){
 if(!capture?.ok||transferId&&capture.transferId&&capture.transferId!==transferId)
  return {ok:false,error:'snapshot-transfer-mismatch'};
 return cs3VerifyDocument(id,capture.conversation,capture.documentId);
}
async function cs3VerifyStoredSourceBinding(id,h){
 const binding=h?.sourceSnapshotBinding;
 if(!binding)return {ok:true,legacy:true};
 if(binding.conversation!==h.conversation||binding.transferId!==h.transferId||
    !Number.isFinite(binding.capturedAt)||binding.capturedAt>h.preparedAt)
  return {ok:false,error:'snapshot-binding-invalid'};
 return cs3VerifyDocument(id,binding.conversation,binding.documentId);
}
async function cs3BoundTargetDocument(id,existingDocumentId=null){
 if(existingDocumentId!=null&&!cs3DocumentId(existingDocumentId))
  return {ok:false,error:'invalid-expected-target-document-id'};
 const live=await cs3LiveDocument(id);
 // A failed identity probe (timeout, frozen page, route race) is TRANSIENT and says nothing
 // about freshness: report its own reason so callers retry instead of failing the HANDOFF.
 if(!live.ok)return {ok:false,error:live.error||'document-identity-unavailable',transient:true};
 if(live.conversation!==null||!isFreshChatUrl(live.pageUrl))
  return {ok:false,error:'target-document-not-fresh',transient:true};
 if(cs3DocumentId(existingDocumentId)&&live.documentId!==existingDocumentId)
  return {ok:false,error:'target-document-changed'};
 return live;
}
// Pin lazy content-script injections to an explicitly verified main-frame
// document. A navigation that wins the race cannot receive code intended
// for the earlier document, even if the physical tabId is reused.
async function cs3PinInjectionTarget(id){
 const live=await cs3LiveDocument(id);
 if(!live.ok)return {ok:false,error:live.error};
 return {...live,target:live.documentId?{tabId:id,documentIds:[live.documentId]}:
  {tabId:id,frameIds:[0]}};
}
async function cs3VerifyPinnedInjection(id,before){
 if(!before?.ok)return false;
 const after=await cs3LiveDocument(id);
 return !!after.ok&&after.conversation===before.conversation&&
  (before.documentId?after.documentId===before.documentId:
   new URL(after.pageUrl).pathname===new URL(before.pageUrl).pathname);
}
// Read/preflight JS is also document-specific: a returned DOM result from
// a replaced document is discarded before it can influence a HANDOFF or
// recovery authorization. Only one top-level document may be inspected.
async function cs3ExecuteBoundPageScript(injection){
 const id=injection?.target?.tabId;
 if(!Number.isInteger(id))throw Error('cs3-script-tab-required');
 // Callers may pass timeoutMs (0 = unbounded, for slow MAIN-world network
 // readers). Probe functions default to a bounded wait; file injections are
 // unchanged. timeoutMs is NOT a Chrome API field and is stripped.
 const {timeoutMs:requested,...chromeInjection}=injection;
 const limit=Number.isFinite(requested)?requested:(chromeInjection.func?CS3_PAGE_SCRIPT_TIMEOUT_MS:0);
 return cs3WithTimeout((async()=>{
  const pinned=await cs3PinInjectionTarget(id);
  if(!pinned.ok)throw Error('cs3-script-document-unavailable:'+pinned.error);
  // A caller may already provide a stricter documentIds/frameIds target.
  if(Array.isArray(chromeInjection.target.documentIds)&&
      (chromeInjection.target.documentIds.length!==1||
       chromeInjection.target.documentIds[0]!==pinned.documentId))
   throw Error('cs3-script-original-document-replaced');
  const result=await chrome.scripting.executeScript({...chromeInjection,target:pinned.target});
  if(!await cs3VerifyPinnedInjection(id,pinned))
   throw Error('cs3-script-document-or-SPA-route-changed');
  return result;
 })(),limit,'cs3-script-timeout');
}
// Route every worker->page message to the exact active MAIN-FRAME Chrome
// document, not merely to a reusable numeric tab ID. The optional page
// conversation check prevents same-document SPA route races when the caller
// knows which conversation it is querying or acting upon.
async function cs3SendBoundTabMessage(id,message,expectedConversation=undefined){
 const live=await cs3LiveDocument(id);
 if(!live.ok)throw Error('cs3-document-message-rejected:'+live.error);
 const type=String(message?.type||'');
 const wanted=expectedConversation!==undefined?expectedConversation:
  (typeof message?.conversation==='string'&&!type.startsWith('CS3_HANDOFF_')?
   message.conversation:undefined);
 if(wanted!==undefined&&live.conversation!==wanted)
  throw Error('cs3-document-message-rejected:conversation-changed');
 // A response may outlive navigation. These options bind the request to
 // Chrome's actual document; the new document never receives an old message.
 const options=live.documentId?{documentId:live.documentId}:{frameId:0};
 return chrome.tabs.sendMessage(id,message,options);
}
async function cs3SendToTargetDocument(id,message,expectedDocumentId=null){
 const live=await cs3BoundTargetDocument(id,expectedDocumentId);
 if(!live.ok)return {ok:false,error:live.error,preAuthorization:true,retryable:live.transient===true};
 // Chrome can address the specific document, not just the tab. An old page
 // cannot consume a message that belongs to its replacement document.
 const options=live.documentId?{documentId:live.documentId}:{frameId:0};
 return chrome.tabs.sendMessage(id,message,options);
}
