/* Conversation Relay i18n runtime. Locale dictionaries load from one file per language. */
(()=>{
'use strict';
const PACKS=window.__CS3_I18N_PACKS||(window.__CS3_I18N_PACKS=Object.create(null));
const EMPTY_PACK=Object.freeze(Object.create(null));
const pack=()=>PACKS[locale]||EMPTY_PACK;
// This ordering belongs to the locale-independent runtime, not to en.js.
const teach=window.CS3_TEACH_STRINGS||(window.CS3_TEACH_STRINGS=Object.create(null));
teach.order=['retry','startNewChat','limitBanner','deliveryTimeout','stop','send','startVoice','dictate','readAloud','regenerate','copyResponse','copyMessage'];

const LANG_KEY='cs3:uiLanguage';
const supported=['en','he','de','ru','es','fr','it','pl','th','pt_BR','id','tr','vi','zh_CN','zh_TW','hi','ja','ko','ar','fa'];

let locale='en';
const observed=new WeakMap();
const attrState=new WeakMap();
// Static per-language UI prefixes: avoid filtering/sorting ~500 keys for
// every unmatched countdown or status string. Cleared on language updates.
const prefixKeysByLocale=new Map();
let changed=null;
let disposed=false;
try{window.CS3_I18N?.dispose?.()}catch(_e){}
const normalizeLang=x=>{
 const raw=String(x||'').toLowerCase().replaceAll('_','-');
 if(raw==='pt-pt')return 'en'; // Only Brazilian Portuguese is supported.
 if(raw==='zh-tw'||raw==='zh-hk'||raw==='zh-hant')return 'zh_TW'; // Traditional-script fallback uses Taiwan terminology.
 const key=raw.split('-')[0];
 if(key==='iw')return 'he';
 if(key==='pt')return 'pt_BR';
 if(key==='zh')return 'zh_CN';
 return supported.includes(key)?key:'en';
};
// Match user-visible templates literally except for named {variables}.
// Regex metacharacters in ordinary punctuation (notably (), ?, and +) must
// be escaped, otherwise dynamic statuses acquire duplicate punctuation or
// fail to localize. This only affects string recognition, never send logic.
const escapeRegex = value => String(value).replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
// Specific templates must match before generic ones such as '{seconds} sec'.
// Otherwise a full Resume-at message is consumed by the generic time suffix.
const templateRulesByLocale=new Map();
function getTemplateRules(){
 if(templateRulesByLocale.has(locale))return templateRulesByLocale.get(locale);
 const current=pack();
 const rules=Object.keys(current).filter(k=>/\{[a-z]+\}/.test(k))
  .sort((a,b)=>b.replace(/\{[a-z]+\}/g,'').length-a.replace(/\{[a-z]+\}/g,'').length)
  .map(key=>({
   key,
   rx:new RegExp('^'+key.split(/(\{[a-z]+\})/g).map(segment=>{
    const variable=segment.match(/^\{([a-z]+)\}$/);
    return variable?'(?<'+variable[1]+'>.*?)':escapeRegex(segment);
   }).join('')+'$')
  }));
 if(Object.keys(current).length)templateRulesByLocale.set(locale,rules);
 return rules;
}
// The optional audit records only literal dictionary keys, never DOM/chat text.
function auditHit(key,value,kind){try{window.CS3_I18N_USAGE_AUDIT?.record?.(locale,key,kind,value===key)}catch(_e){}}
function translate(input){const raw=String(input??'');const map=pack();if(Object.hasOwn(map,raw)){auditHit(raw,map[raw],'exact');return map[raw];}
 // Translate complete dynamic notices, never independent Hebrew/English fragments.
 const cloudflare=raw.match(/^Cloudflare: ממתין (\d+) שניות — לחץ לניסיון עכשיו$/);
 if(cloudflare)return format('Cloudflare: ממתין {seconds} שניות — לחץ לניסיון עכשיו',{seconds:cloudflare[1]});
 const retryAgain=raw.match(/^Retry ראשון בוצע — ניסיון אוטומטי נוסף בעוד (\d+) שניות$/);
 if(retryAgain)return format('Retry ראשון בוצע — ניסיון אוטומטי נוסף בעוד {seconds} שניות',{seconds:retryAgain[1]});
 const handoffSuffix=' — HANDOFF מוכן בחלונית התוסף';
 if(raw.endsWith(handoffSuffix))return t(raw.slice(0,-handoffSuffix.length))+' — '+t('HANDOFF מוכן בחלונית התוסף');
 for(const {key,rx} of getTemplateRules()){const match=raw.match(rx);if(match){auditHit(key,map[key]||key,'template');let out=map[key]||key;for(const [name,v] of Object.entries(match.groups||{}))out=out.replace('{'+name+'}',v);return out}}
 // Prefix/suffix composites: time/countdown statuses are assembled by the existing engines.
 const prefixes=['המשך בעוד ','HANDOFF · צ\'אט חדש בעוד ','HANDOFF הוכנס לפרומפט · שליחה בעוד ','HANDOFF מושהה · נותרו '];
 for(const p of prefixes){if(raw.startsWith(p)){if(Object.hasOwn(map,p))auditHit(p,map[p],'prefix');let suffix=raw.slice(p.length);suffix=suffix.replace(/ (?:שנ׳|שניות)$/,map[' שנ׳']||' sec');return (map[p]||p)+suffix}}
 // Translate message prefixes while preserving technical error text as-is.
 let prefixKeys=prefixKeysByLocale.get(locale);
 if(!prefixKeys){
  prefixKeys=Object.keys(map).filter(k=>k.endsWith(': ')||k.endsWith(' from ')||k.endsWith(' · '))
   .sort((a,b)=>b.length-a.length);
  prefixKeysByLocale.set(locale,prefixKeys);
 }
 for(const key of prefixKeys)if(raw.startsWith(key)){auditHit(key,map[key]||key,'prefix');return (map[key]||key)+raw.slice(key.length);}
 // Live countdown labels with variable seconds.
 const sec=raw.match(/^([0-9]+(?:[.]?[0-9]+)?)s$/);if(sec)return sec[1]+(map[' שנ׳']||' sec');
 return raw;
} 
function t(input){return translate(input).replace(/\bChatSequel\b/g,'Conversation Relay')}
// Render countdowns atomically in the selected language. Do not concatenate a
// translated English prefix with a Hebrew unit after the fact.
const countdownPrefixes=Object.freeze({
 'handoff-open': "HANDOFF · צ'אט חדש בעוד ",
 'handoff-send': 'HANDOFF הוכנס לפרומפט · שליחה בעוד ',
 'handoff-paused': 'HANDOFF מושהה · נותרו ',
 'continue': 'המשך בעוד '
});
// Full-sentence countdown templates for languages whose grammar needs more
// than a translated prefix plus a translated unit. Keeps numbers and units
// together, avoiding unnatural spacing and word order in dynamic bubbles.
const fullCountdowns=window.CS3_COUNTDOWN_TEMPLATES||(window.CS3_COUNTDOWN_TEMPLATES=Object.create(null));
function formatCountdown(kind,seconds){
 const key=countdownPrefixes[kind];
 if(!key)throw new Error('unknown-countdown-kind');
 const p=pack();
 if(Object.hasOwn(p,key))auditHit(key,p[key],'countdown');
 const value=(Number.isFinite(Number(seconds))?String(seconds):'0');
 const template=fullCountdowns[locale]?.[kind];
 if(template)return template.replace('{seconds}',value);
 // Chinese requires the time phrase before the verb. Prefix+number+suffix
 // produces incomplete clauses such as “新对话将在 23 秒”.
 return (p[key]||key)+value+(p[' שנ׳']||' sec');
}
// Interpolate only localized, exact template keys. The interpolation argument
// is always data (usually a number), never another UI-language fragment.


function format(key,vars={}){
 const p=pack();
 let value=Object.hasOwn(p,key)?p[key]:String(key);
 if(Object.hasOwn(p,key))auditHit(key,value,'format');
 // Source-only template migrations must not erase translations of existing
 // complete literal fragments (e.g. "Total: " and " · In this chat: ").
 // Only assemble a legacy localized fallback when EVERY literal segment is
 // already translated; otherwise keep the entire English source sentence.
 // Values are interpolated afterwards as data and are never translated.
 if(!Object.hasOwn(p,key)&&locale!=='en'){
  let complete=true,localized=false;
  const parts=String(key).split(/(\{[a-z]+\})/g).map(part=>{
   if(!part||/^\{[a-z]+\}$/.test(part)||!part.trim())return part;
   if(Object.hasOwn(p,part)){localized=true;return p[part]}
   // Preserve an existing translated label with a trailing visual separator.
   const suffix=part.match(/^(.*?)( [—·] )$/);
   if(suffix&&Object.hasOwn(p,suffix[1])){localized=true;return p[suffix[1]]+suffix[2]}
   complete=false;
   return part;
  });
  if(complete&&localized)value=parts.join('');
 }
 for(const [field,replacement] of Object.entries(vars)){
  value=value.replaceAll('{'+field+'}',String(replacement));
 }
 return value;
}
function localizeTextNode(node){const actual=node.nodeValue;if(!actual||!actual.trim())return;
 const prior=observed.get(node);const canonical=prior&&actual===prior.translated?prior.canonical:actual;
 const leading=canonical.match(/^\s*/)[0],trailing=canonical.match(/\s*$/)[0],core=canonical.trim();
 const translated=t(core),result=leading+translated+trailing;
 observed.set(node,{canonical,translated:result});if(actual!==result)node.nodeValue=result;
}


function localizeRoot(root){if(disposed||!root)return;const target=root.nodeType===9?root.documentElement:root;
 if(!target)return;
 if(target.nodeType===3){localizeTextNode(target);return}
 if(target.closest?.('pre,code,textarea,input,[contenteditable="true"],#debugOutput,#handoffPreview'))return;
 const walk=document.createTreeWalker(target,NodeFilter.SHOW_TEXT);let n;
 while((n=walk.nextNode())){if(n.parentElement?.closest('pre,code,textarea,input,[contenteditable="true"],#debugOutput,#handoffPreview,script,style'))continue;localizeTextNode(n)}
 const els=[target,...(target.querySelectorAll?.('[title],[aria-label],[placeholder]')||[])];
 for(const el of els){
  if(!el.getAttribute)continue;
  const previous=attrState.get(el)||{};
  for(const attr of ['title','aria-label','placeholder']){
   const value=el.getAttribute(attr);
   if(!value)continue;
   // A live counter or other control can replace its attribute after the last
   // translation. Treat that as fresh canonical text, never as the old value.
   const old=previous[attr];
   const canonical=old&&value===old.translated?old.canonical:value;
   const translated=t(canonical);
   previous[attr]={canonical,translated};
   attrState.set(el,previous);
   el.setAttribute('data-cs3-original-'+attr,canonical);
   if(value!==translated)el.setAttribute(attr,translated);
  }
 }
}
function monitor(root=document.body){if(disposed)return;if(changed)changed.disconnect();localizeRoot(root);changed=new MutationObserver(records=>{
 for(const record of records){if(record.type==='characterData'){localizeTextNode(record.target)}else for(const el of record.addedNodes)localizeRoot(el)}
 });changed.observe(root,{subtree:true,childList:true,characterData:true});}
// On ChatGPT, the worker inserts a validated locale into the isolated world.
// On extension pages, load the same packaged locale through a local script.
// No locale script is preloaded merely because of a fallback language.
const localeLoads=new Map();
const localeFiles=Object.freeze({"en":"src/shared/i18n/en.js","he":"src/shared/i18n/he.js","de":"src/shared/i18n/de.js","ru":"src/shared/i18n/ru.js","es":"src/shared/i18n/es.js","fr":"src/shared/i18n/fr.js","it":"src/shared/i18n/it.js","pl":"src/shared/i18n/pl.js","th":"src/shared/i18n/th.js","pt_BR":"src/shared/i18n/pt_BR.js","id":"src/shared/i18n/id.js","tr":"src/shared/i18n/tr.js","vi":"src/shared/i18n/vi.js","zh_CN":"src/shared/i18n/zh_CN.js","zh_TW":"src/shared/i18n/zh_TW.js","hi":"src/shared/i18n/hi.js","ja":"src/shared/i18n/ja.js","ko":"src/shared/i18n/ko.js","ar":"src/shared/i18n/ar.js","fa":"src/shared/i18n/fa.js"});
function loadExtensionLocale(value){
 return new Promise(resolve=>{
  const path=localeFiles[value];
  if(!path||!document.head){resolve(false);return}
  const script=document.createElement('script');
  script.src=chrome.runtime.getURL(path);
  script.onload=()=>{script.remove();resolve(!disposed&&!!PACKS[value]);};
  script.onerror=()=>{script.remove();resolve(false);};
  document.head.appendChild(script);
 });
}
async function ensureLocale(value){
 if(PACKS[value])return true;
 if(!Object.hasOwn(localeFiles,value))return false;
 let pending=localeLoads.get(value);
 if(!pending){
  pending=Promise.resolve().then(()=>location.hostname==='chatgpt.com'
   ?chrome.runtime.sendMessage({type:'CS3_I18N_LOAD_LANGUAGE',language:value})
      .then(reply=>reply?.ok===true&&!!PACKS[value])
   :loadExtensionLocale(value))
   .catch(()=>false).finally(()=>localeLoads.delete(value));
  localeLoads.set(value,pending);
 }
 return pending;
}
function repaintLanguage(){
 if(disposed)return;
 if(location.hostname!=='chatgpt.com'){
  localizeRoot(document.body);
  document.documentElement.lang=locale.replaceAll('_','-');
  document.documentElement.dir=['he','ar','fa'].includes(locale)?'rtl':'ltr';
 }else for(const id of ['chatsequel-status-badge','chatsequel-countdown','chatsequel-handoff-automatic','chatsequel-handoff-countdown','chatsequel-resume-at-countdown','chatsequel-pause-notice','chatsequel-prior-handoff-notice','chatsequel-teach-button','chatsequel-usage-pulse','chatsequel-composer-usage','chatsequel-composer-usage-toggle'])
  localizeRoot(document.getElementById(id));
}
let languageRequestId=0;
function setLanguage(value){
 if(disposed)return Promise.resolve(false);
 const requestId=++languageRequestId;
 const wanted=normalizeLang(value);
 locale=wanted;
 prefixKeysByLocale.clear();
 // Display canonical UI text until the selected dictionary arrives.
 // A late load must never override the user's more recent choice.
 repaintLanguage();
 if(PACKS[wanted]){
  // Already-loaded locale switches must refresh dynamic controls too; these
  // are outside the static localizeRoot sweep (e.g. the collapsed Usage U).
  if(typeof window.dispatchEvent==='function'&&typeof Event==='function')window.dispatchEvent(new Event('cs3:i18n-ready'));
  return Promise.resolve(true);
 }
 return ensureLocale(wanted).then(ready=>{
  if(disposed||locale!==wanted||requestId!==languageRequestId)return false;
  if(ready){prefixKeysByLocale.delete(wanted);templateRulesByLocale.delete(wanted)}
  repaintLanguage();
  if(ready)window.dispatchEvent(new Event('cs3:i18n-ready'));
  return ready;
 });
}
async function syncLanguage(){
 if(disposed)return;
 // A startup storage read may finish after an explicit language change.
 // Never let stale initialization overwrite the user's newest selection.
 const requestId=languageRequestId;
 try{
  const saved=await chrome.storage.local.get(LANG_KEY);
  if(!disposed&&requestId===languageRequestId)await setLanguage(saved[LANG_KEY]||chrome.i18n?.getUILanguage?.()||'en');
 }catch(_e){if(!disposed&&requestId===languageRequestId)await setLanguage('en')}
}
const onLanguageChange=(changes,area)=>{if(!disposed&&area==='local'&&changes[LANG_KEY])setLanguage(changes[LANG_KEY].newValue||'en')};
chrome.storage.onChanged?.addListener(onLanguageChange);
window.CS3_I18N={t,format,formatCountdown,get language(){return locale},setLanguage,syncLanguage,monitor,localizeRoot,supported,normalizeLang,dispose(){disposed=true;languageRequestId++;changed?.disconnect();changed=null;chrome.storage.onChanged?.removeListener(onLanguageChange)}};
void syncLanguage();
})();
