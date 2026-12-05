(() => {
 'use strict';
 const cs3CompactArchivePreview=text=>{
  const lines=String(text||'').replace(/\r\n?/g,'\n').split('\n');
  const out=[];let blank=false;
  for(const raw of lines){
   const line=String(raw||'').replace(/[\t ]+$/,'');
   if(!line.trim()){
    if(out.length&&!blank){out.push('');blank=true;}
    continue;
   }
   out.push(line);blank=false;
  }
  while(out.length&&!String(out[0]||'').trim())out.shift();
  while(out.length&&!String(out[out.length-1]||'').trim())out.pop();
  return out.join('\n');
 };
 globalThis.__CS3_COMPACT_ARCHIVE_PREVIEW=cs3CompactArchivePreview;
 // Read-only; the worker validates the source tab, route and SHA-256 on demand.
 globalThis.__CS3_RENDER_ARCHIVE_VIEW=function(list,history,editor,setStatus){
  if(!history?.integrity?.chainArchive)return;
  const meta=history.integrity.chainArchive;
  const t=key=>globalThis.CS3_I18N?.t?.(key)||key;
  const fmt=(key,vars)=>globalThis.CS3_I18N?.format?.(key,vars)||Object.entries(vars||{}).reduce((s,[k,v])=>s.replaceAll('{'+k+'}',String(v)),key);
  const wrap=document.createElement('section');wrap.className='cs3ArchiveInspector';
  wrap.style.cssText='border:1px solid #45666a;border-radius:10px;padding:10px;margin:10px 0;display:grid;gap:7px';
  // Keep the technical archive disclosures available, without filling the header with prose.
  const header=document.createElement('header');header.className='cs3ArchiveHeader';
  header.style.cssText='display:grid;gap:9px;padding:2px 0 10px;border-bottom:1px solid #314b50;min-width:0';
  const titleRow=document.createElement('div');
  titleRow.style.cssText='display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap';
  const heading=document.createElement('strong');heading.textContent=t('HANDOFF archive');
  heading.style.cssText='font-size:14px;line-height:1.35;font-weight:700;letter-spacing:.01em;color:#ecf7f5';heading.dir='auto';
  const readOnly=document.createElement('span');readOnly.textContent=t('READ-ONLY');
  readOnly.style.cssText='font:600 10px/1.4 ui-sans-serif,system-ui,sans-serif;letter-spacing:.045em;color:#9bd5c8;border:1px solid #416168;border-radius:999px;padding:3px 8px;white-space:nowrap';
  titleRow.append(heading,readOnly);
  const stats=document.createElement('div');stats.className='cs3ArchiveStats';
  stats.style.cssText='display:flex;gap:6px;flex-wrap:wrap;align-items:center';
  const number=value=>Number.isFinite(value)?value.toLocaleString():String(value??'—');
  const addStat=(value,label,singular=label)=>{
   const chip=document.createElement('span');chip.className='cs3ArchiveStat';
   chip.style.cssText='display:inline-flex;align-items:baseline;gap:5px;padding:4px 8px;border:1px solid #345056;border-radius:6px;background:rgba(104,185,172,.065);font:11px/1.45 ui-sans-serif,system-ui,sans-serif;max-width:100%';
   const valueSpan=document.createElement('strong');valueSpan.textContent=number(value);
   valueSpan.style.cssText='font-weight:700;color:#d8f4ed;font-variant-numeric:tabular-nums';valueSpan.dir='ltr';
   const labelSpan=document.createElement('span');const forms=window.CS3_ARCHIVE_PLURALS?.[window.CS3_I18N?.language]?.[label];const n=Number(value),a=Math.abs(Math.trunc(n)),last=a%10,last2=a%100;const formIndex=a===1?0:(last>=2&&last<=4&&(last2<12||last2>14)?1:2);labelSpan.textContent=Array.isArray(forms)&&forms.length===3&&Number.isFinite(n)?forms[formIndex]:t(value===1?singular:label);
   labelSpan.style.cssText='color:#aebfc1';labelSpan.dir='auto';chip.append(valueSpan,labelSpan);stats.append(chip);
  };
  addStat(meta.observedRecords,'entries','entry');
  addStat(meta.sourceConversations,'chats','chat');
  addStat(meta.parts,'files','file');
  addStat(meta.historicalHandoffBriefs??0,'historical briefs','historical brief');
  const caution=document.createElement('small');
  caution.textContent=t('Locally stored · not proof of delivery');
  caution.style.cssText='color:#97b0b1;font:11px/1.45 ui-sans-serif,system-ui,sans-serif';caution.dir='auto';
  const details=document.createElement('details');details.className='cs3ArchiveDetails';
  details.style.cssText='font:12px/1.5 ui-sans-serif,system-ui,sans-serif;color:#b8c9cc';
  const expand=document.createElement('summary');expand.textContent=t('Archive details and limitations');
  expand.style.cssText='display:list-item;cursor:pointer;color:#99d7cd;user-select:none';expand.dir='auto';
  const note=document.createElement('p');note.style.cssText='margin:7px 0 0;white-space:normal';
  note.textContent=fmt('Stored locally: {count} entries ({user} User / {assistant} Assistant), {chats} conversations, {briefs} historical HANDOFF briefs, {parts} file part(s). Saved briefs are NOT original messages or proof of delivery.',{count:meta.observedRecords,user:meta.observedUserMessages,assistant:meta.observedAssistantMessages,chats:meta.sourceConversations,briefs:meta.historicalHandoffBriefs||0,parts:meta.parts});
  const summary=document.createElement('div');summary.style.cssText='max-height:95px;overflow:auto;margin-top:7px;font:11px/1.5 ui-monospace,monospace';
  for(const row of meta.sourceBreakdown||[]){
   const line=document.createElement('div');line.textContent=fmt('{id} · {count} source entries · {briefs} historical briefs',{id:String(row.conversation),count:row.count,briefs:row.historicalBriefs||0});summary.append(line);
  }
  details.append(expand,note);
  if(summary.childNodes.length)details.append(summary);
  header.append(titleRow,stats,caution,details);
  const btn=document.createElement('button');btn.type='button';btn.className='keepAll';btn.textContent='View archive (from local storage)';
  const status=document.createElement('span');status.style.cssText='font-size:12px;color:#9bd5c8';
  const controls=document.createElement('div');controls.style.cssText='display:flex;gap:6px;align-items:center;flex-wrap:wrap';
  const prev=document.createElement('button'),next=document.createElement('button'),save=document.createElement('button');
  for(const el of [prev,next,save]){el.type='button';el.className='keepAll';el.disabled=true;controls.append(el)}
  const content=document.createElement('pre');content.style.cssText='white-space:pre-wrap;overflow:auto;max-height:260px;max-width:100%;padding:8px;border:1px solid #324a50;border-radius:6px;font:12px/1.55 ui-monospace,monospace;display:none';
  let part=null,index=0,page=0,busy=false;const PAGE=20000;
  const showPage=()=>{
   if(!part)return;
   const total=Math.max(1,Math.ceil(part.text.length/PAGE));page=Math.min(Math.max(0,page),total-1);
   const rawSlice=part.text.slice(page*PAGE,(page+1)*PAGE);
   content.textContent=cs3CompactArchivePreview(rawSlice);
   content.style.display='block';prev.disabled=page===0;next.disabled=page===total-1;
   prev.textContent='Previous page';next.textContent='Next page';save.disabled=false;
   status.textContent=fmt('Part {part}/{parts} · text page {page}/{pages} · SHA-256 checked in worker · not proof of delivery',{part:index+1,parts:part.parts,page:page+1,pages:total});
  };
  const requestPart=async n=>{
   if(busy||n<0||n>=meta.parts)return;
   if(location.pathname!=='/c/'+editor.conversation){status.textContent='Conversation changed; reopen editor.';return}
   busy=true;btn.disabled=true;status.textContent='Reading and checking local archive…';
   try{
    const data=await chrome.runtime.sendMessage({type:'CS3_HANDOFF_ARCHIVE_PART',
     pageConversation:editor.conversation,transferId:editor.transferId||null,partIndex:n});
    if(!data?.ok||typeof data.text!=='string')throw Error(data?.error||'archive unavailable');
    if(location.pathname!=='/c/'+editor.conversation)throw Error('conversation changed');
    part=data;index=n;page=0;showPage();
    btn.textContent=fmt('Next archive file ({current}/{total})',{current:index+1,total:meta.parts});
   }catch(e){status.textContent=fmt('Cannot inspect archive: {reason}',{reason:String(e?.message||e)});content.style.display='none'}
   finally{busy=false;btn.disabled=false}
  };
  btn.addEventListener('click',event=>{if(event.isTrusted)void requestPart(part?(index+1)%meta.parts:0)});
  prev.addEventListener('click',event=>{if(event.isTrusted){page--;showPage()}});
  next.addEventListener('click',event=>{if(event.isTrusted){page++;showPage()}});
  save.textContent='Download this complete part';
  save.addEventListener('click',event=>{
   if(!event.isTrusted||!part)return;
   const url=URL.createObjectURL(new Blob([part.text],{type:'text/plain;charset=utf-8'}));
   const anchor=document.createElement('a');anchor.href=url;anchor.download=part.name;
   document.body.append(anchor);anchor.click();anchor.remove();setTimeout(()=>URL.revokeObjectURL(url),5000);
  });
  if(history.delivery){
   const d=history.delivery,delivery=document.createElement('p');delivery.style.margin='0';
   delivery.textContent=fmt('DELIVERY · archive {archive} · target file chips {chips} · Send click {click} · posted message {posted} · file accessibility/read by ChatGPT NOT verifiable from page UI.',{archive:t(d.localArchivePrepared?'prepared locally':'not prepared'),chips:t(d.composerFileChipsVerified?'observed before Send':'not verified'),click:t(d.sendClickAcknowledged?'acknowledged':'not acknowledged'),posted:t(d.destinationRendered?'seen':'not verified')});
   wrap.append(delivery);
  }
  wrap.prepend(header);
  wrap.append(btn,status,controls,content);list.append(wrap);
 };
})();
