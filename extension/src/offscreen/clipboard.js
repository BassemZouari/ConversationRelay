'use strict';
// The offscreen document has a DOM but cannot receive focus. For that reason,
// it uses selected text with execCommand('copy'), not navigator.clipboard.
chrome.runtime.onMessage.addListener((message,sender,sendResponse)=>{
 if(message?.target!=='CSQ_OFFSCREEN_CLIPBOARD'||message.type!=='WRITE_TEXT')return false;
 if(sender?.id!==chrome.runtime.id || typeof message.text!=='string'){
  sendResponse({ok:false,error:'Rejected clipboard message'});return false;
 }
 const field=document.getElementById('copyText');
 try{
  field.value=message.text;
  field.focus();field.select();field.setSelectionRange(0,field.value.length);
  const accepted=document.execCommand('copy')===true;
  sendResponse(accepted?{ok:true}:{ok:false,error:'Offscreen execCommand copy returned false'});
 }catch(e){sendResponse({ok:false,error:String(e)})}
 finally{field.value=''}
 return false;
});
