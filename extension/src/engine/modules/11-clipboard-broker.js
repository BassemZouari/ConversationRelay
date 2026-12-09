'use strict';
// Scoped solely to an explicit user click from our extension popup.
// Keep this separate from CS3_ engine messages and storage serialization.
let clipboardOffscreenCreation=null;
let clipboardWriteQueue=Promise.resolve();
async function ensureClipboardOffscreen(){
 const url=chrome.runtime.getURL('pages/clipboard.html');
 const contexts=await chrome.runtime.getContexts({contextTypes:['OFFSCREEN_DOCUMENT'],documentUrls:[url]});
 if(contexts.length)return;
 if(!clipboardOffscreenCreation){
  clipboardOffscreenCreation=chrome.offscreen.createDocument({
   url:'pages/clipboard.html',reasons:['CLIPBOARD'],
   justification:'Copy a user-selected Conversation Relay DEBUG report as plain text after the popup copy failed.'
  }).finally(()=>{clipboardOffscreenCreation=null});
 }
 await clipboardOffscreenCreation;
}
async function forwardClipboardCopy(value){
 await ensureClipboardOffscreen();
 // Unlike navigator.clipboard.writeText in the popup, the offscreen document
 // is not destroyed when the user switches windows during this async step.
 const response=await chrome.runtime.sendMessage({target:'CSQ_OFFSCREEN_CLIPBOARD',type:'WRITE_TEXT',text:value});
 if(response?.ok!==true)throw new Error(response?.error||'Offscreen copy refused');
 return {ok:true,method:'chrome-offscreen'};
}
chrome.runtime.onMessage.addListener((message,sender,sendResponse)=>{
 if(message?.type!=='CSQ_CLIPBOARD_WRITE')return false;
 // Only the popup may initiate a clipboard change; not web/content scripts.
 if(sender?.id!==chrome.runtime.id || sender?.tab || sender?.url!==chrome.runtime.getURL('pages/home.html')){
  sendResponse({ok:false,error:'Clipboard request origin rejected'});return false;
 }
 if(typeof message.text!=='string'||!message.text||message.text.length>2_000_000){
  sendResponse({ok:false,error:'Invalid clipboard text length'});return false;
 }
 // Serialize only clipboard requests. Never run this through the chat state's
 // storage queue (which can be busy or waiting on unrelated work).
 const job=clipboardWriteQueue.catch(()=>{}).then(()=>forwardClipboardCopy(message.text));
 clipboardWriteQueue=job;
 job.then(sendResponse,e=>sendResponse({ok:false,error:String(e)}));
 return true;
});
