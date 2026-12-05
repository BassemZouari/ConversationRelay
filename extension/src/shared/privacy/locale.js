/* Load only the locale displayed on the Privacy page. No other dictionaries on startup. */
(()=>{'use strict';
const STORAGE_KEY='cs3:uiLanguage';
const supported=['en','he','de','ru','es','fr','it','pl','th','pt_BR','id','tr','vi','zh_CN','zh_TW','hi','ja','ko','ar','fa'];
const activeLoads=new Map();
let latest=0;
function normalize(input){
 const s=String(input||'en').replace(/-/g,'_');
 if(supported.includes(s))return s;
 const low=s.toLowerCase();
 if(['zh_tw','zh_hk','zh_hant'].includes(low))return 'zh_TW';
 if(low==='pt_pt')return 'en';
 if(low.startsWith('pt'))return 'pt_BR';
 if(low.startsWith('zh'))return 'zh_CN';
 return supported.find(x=>x.toLowerCase()===low)|| (supported.includes(low.split('_')[0])?low.split('_')[0]:'en');
}
function fetchPack(language){
 const strings=window.CS3_PRIVACY_STRINGS;
 if(strings?.[language])return Promise.resolve(true);
 if(activeLoads.has(language))return activeLoads.get(language);
 const request=new Promise(resolve=>{
  const script=document.createElement('script');
  script.src=chrome.runtime.getURL('src/shared/i18n/'+language+'.js');
  script.onload=()=>{script.remove();resolve(!!window.CS3_PRIVACY_STRINGS?.[language]);};
  script.onerror=()=>{script.remove();resolve(false);};
  document.head.appendChild(script);
 }).finally(()=>activeLoads.delete(language));
 activeLoads.set(language,request);return request;
}
async function apply(input){
 const token=++latest,language=normalize(input);
 if(!await fetchPack(language)||token!==latest)return;
 const pack=window.CS3_PRIVACY_STRINGS[language];
 document.documentElement.lang=language.replaceAll('_','-');
 document.documentElement.dir=['he','ar','fa'].includes(language)?'rtl':'ltr';
 for(const el of document.querySelectorAll('[data-privacy-key]')){
  const key=el.getAttribute('data-privacy-key');
  if(Object.hasOwn(pack,key))el.textContent=pack[key].replace(/\bChatSequel\b/g,'Conversation Relay');
 }
 document.title=pack.title.replace(/\bChatSequel\b/g,'Conversation Relay');
}
async function init(){
 try{const data=await chrome.storage.local.get(STORAGE_KEY);
  await apply(data[STORAGE_KEY]||chrome.i18n?.getUILanguage?.()||'en');
 }catch(_e){await apply(chrome.i18n?.getUILanguage?.()||'en')}
}
chrome.storage.onChanged?.addListener((changes,area)=>{
 if(area==='local'&&Object.hasOwn(changes,STORAGE_KEY))void apply(changes[STORAGE_KEY].newValue||'en');
});
void init();
})();
