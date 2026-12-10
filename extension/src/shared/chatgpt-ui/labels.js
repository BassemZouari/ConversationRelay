'use strict';
// ChatGPT button labels. These are NOT Conversation Relay's own UI translations.
// Verified dictionary values include browser-observed button aria-labels for
// 14 native ChatGPT UI languages in the supplied Codex LIVE evidence archive.
// Historical source variants remain for backward compatibility; unverified
// linguistic candidates are not evidence of a successful click on their own.
// All languages are searched together: ChatGPT and Conversation Relay language settings
// are independent. Structural selectors and safety checks take precedence.
(()=>{
 // Real-page labels below are corroborated by the provided Codex LIVE DOM
 // captures in 14 native ChatGPT UI languages (2026-10-10).
 // Prior source labels remain supported. Rare actions such as Retry and
 // limit-specific Start New Chat were NOT independently verified LIVE.
 // Browser-observed generic Copy is a detection CANDIDATE, not proof of
 // assistant identity or authorization for an automated action.
 const VERIFIED={
  readAloud:{"en":["Read aloud"],"de":["Vorlesen"],"ru":["Прочитать вслух"],"es":["Leer en voz alta"],"fr":["Lire à voix haute"],"pt_BR":["Ler em voz alta"],"id":["Bacakan"],"tr":["Sesli oku"],"vi":["Đọc to"],"zh_CN":["朗读"],"ja":["読み上げ"],"ko":["소리 내어 읽기"],"ar":["قراءة بصوت عالٍ"],"fa":["خواندن با صدای بلند"]},
  copyResponse:{"en":["Copy"],"de":["Kopieren"],"ru":["Копировать"],"es":["Copiar"],"fr":["Copier"],"pt_BR":["Copiar"],"id":["Salin"],"tr":["Kopyala"],"vi":["Sao chép"],"zh_CN":["复制"],"ja":["コピーする"],"ko":["복사"],"ar":["نسخ"],"fa":["کپی کردن"]},
  copyMessage:{"en":["Copy message"],"de":["Nachricht kopieren"],"ru":["Скопировать сообщение"],"es":["Copiar mensaje"],"fr":["Copier le message"],"pt_BR":["Copiar mensagem"],"id":["Salin pesan"],"tr":["Mesajı kopyala"],"vi":["Sao chép tin nhắn"],"zh_CN":["复制消息"],"ja":["メッセージをコピーする"],"ko":["메시지 복사"],"ar":["نسخ الرسالة"],"fa":["کپی پیام"]},
  regenerate:{"en":["Regenerate response"],"de":["Antwort neu generieren"],"ru":["Сгенерировать ответ заново"],"es":["Regenerar respuesta"],"fr":["Régénérer la réponse"],"pt_BR":["Gerar resposta novamente"],"id":["Buat ulang respons"],"tr":["Yanıtı yeniden oluştur"],"vi":["Tạo lại câu trả lời"],"zh_CN":["重新生成回复"],"ja":["回答を再生成"],"ko":["응답 다시 생성"],"ar":["إعادة إنشاء الرد"],"fa":["تولید مجدد پاسخ"]},
  send:{"en":["Send"],"de":["Senden"],"ru":["Отправить"],"es":["Enviar"],"fr":["Envoyer"],"pt_BR":["Enviar"],"id":["Kirim"],"tr":["Gönder"],"vi":["Gửi"],"zh_CN":["发送"],"ja":["送信"],"ko":["보내기"],"ar":["إرسال"],"fa":["ارسال"]},
  startVoice:{"en":["Start Voice"],"de":["Sprachchat starten"],"fr":["Démarrer une conversation vocale"],"es":["Iniciar Voz"],"tr":["Sesli iletişimi başlat"]},
  dictate:{"en":["Dictate"],"de":["Diktieren"],"fr":["Dicter"],"es":["Dictar"],"tr":["Dikte et"]},
  stop:{"en":["Stop","Stop generating","Stop streaming"],"de":["Stoppen"],"ru":["Остановить"],"fr":["Arrêter"],"pt_BR":["Parar"],"id":["Hentikan"],"tr":["Durdur"],"vi":["Ngừng"],"zh_CN":["停止"],"ko":["중지"],"ar":["إيقاف"],"fa":["توقف"]},
  editMessage:{"en":["Edit message"],"de":["Nachricht bearbeiten"]},
  retry:{"en":["Retry","Try again"],"de":["Erneut versuchen"],"fr":["Réessayer"],"es":["Reintentar"],"tr":["Yeniden dene"],"he":["נסה שוב","ניסיון חוזר"]},
  startNewChat:{"en":["Start new chat","Start a new chat"],"de":["Neuen Chat starten"],"fr":["Démarrer un nouveau chat"],"he":["פתח שיחה חדשה","התחל שיחה חדשה"]}
 };
 // Unverified candidates: not an assertion of exact ChatGPT accessibility labels.
 // Real-page label snapshots should replace/add strings as evidence arrives.
 const CANDIDATES={
  en:{copyResponse:['Copy response']},
  de:{copyResponse:['Antwort kopieren'],retry:['Wiederholen'],startNewChat:['Neuen Chat starten','Neuen Chat beginnen']},
  he:{readAloud:['הקראה','הקרא בקול','קרא בקול'],copyMessage:['העתק הודעה'],copyResponse:['העתק תגובה'],regenerate:['צור תשובה מחדש','צור תגובה מחדש'],send:['שלח','שלח הודעה'],startVoice:['התחל שיחה קולית','התחל צ׳אט קולי'],dictate:['הכתבה'],stop:['עצור','עצור יצירה','עצור יצירת תשובה'],editMessage:['ערוך הודעה'],retry:['נסה שוב'],startNewChat:['התחל צ׳אט חדש']},
  es:{readAloud:['Leer en voz alta'],copyMessage:['Copiar mensaje'],copyResponse:['Copiar respuesta'],regenerate:['Regenerar respuesta','Volver a generar respuesta'],send:['Enviar','Enviar mensaje'],startVoice:['Iniciar chat de voz','Iniciar voz'],dictate:['Dictar'],stop:['Detener','Detener generación'],editMessage:['Editar mensaje'],retry:['Reintentar','Volver a intentar','Intentar de nuevo'],startNewChat:['Iniciar un nuevo chat','Iniciar nuevo chat']},
  fr:{readAloud:['Lire à voix haute'],copyMessage:['Copier le message'],copyResponse:['Copier la réponse'],regenerate:['Régénérer la réponse','Regénérer la réponse'],send:['Envoyer','Envoyer le message'],startVoice:['Démarrer une conversation vocale','Démarrer le mode vocal'],dictate:['Dicter'],stop:['Arrêter','Arrêter la génération'],editMessage:['Modifier le message'],retry:['Réessayer','Réessayer à nouveau'],startNewChat:['Démarrer une nouvelle discussion','Commencer une nouvelle discussion']},
  pt_BR:{readAloud:['Ler em voz alta'],copyMessage:['Copiar mensagem'],copyResponse:['Copiar resposta'],regenerate:['Gerar resposta novamente','Regenerar resposta'],send:['Enviar','Enviar mensagem'],startVoice:['Iniciar conversa por voz','Iniciar chat por voz'],dictate:['Ditar'],stop:['Parar','Parar geração'],editMessage:['Editar mensagem'],retry:['Tentar novamente','Repetir'],startNewChat:['Iniciar novo chat','Iniciar uma nova conversa']},
  ru:{readAloud:['Прочитать вслух','Читать вслух'],copyMessage:['Копировать сообщение'],copyResponse:['Копировать ответ'],regenerate:['Повторить ответ','Сгенерировать ответ заново'],send:['Отправить','Отправить сообщение'],startVoice:['Начать голосовой чат','Начать голосовой разговор'],dictate:['Диктовать','Диктовка'],stop:['Остановить','Остановить генерацию'],editMessage:['Редактировать сообщение'],retry:['Повторить','Повторить попытку','Попробовать снова'],startNewChat:['Начать новый чат','Создать новый чат']},
  id:{readAloud:['Bacakan','Baca dengan suara keras'],copyMessage:['Salin pesan'],copyResponse:['Salin respons'],regenerate:['Buat ulang respons','Regenerasi respons'],send:['Kirim','Kirim pesan'],startVoice:['Mulai obrolan suara','Mulai percakapan suara'],dictate:['Dikte'],stop:['Hentikan','Berhenti'],editMessage:['Edit pesan'],retry:['Coba lagi','Ulangi'],startNewChat:['Mulai chat baru','Mulai obrolan baru']},
  tr:{readAloud:['Sesli oku'],copyMessage:['Mesajı kopyala'],copyResponse:['Yanıtı kopyala'],regenerate:['Yanıtı yeniden oluştur'],send:['Gönder','Mesaj gönder'],startVoice:['Sesli sohbet başlat','Sesli görüşme başlat'],dictate:['Dikte et'],stop:['Durdur','Oluşturmayı durdur'],editMessage:['Mesajı düzenle'],retry:['Tekrar dene','Yeniden dene'],startNewChat:['Yeni sohbet başlat','Yeni bir sohbet başlat']},
  vi:{readAloud:['Đọc to','Đọc thành tiếng'],copyMessage:['Sao chép tin nhắn'],copyResponse:['Sao chép câu trả lời'],regenerate:['Tạo lại câu trả lời','Tạo lại phản hồi'],send:['Gửi','Gửi tin nhắn'],startVoice:['Bắt đầu trò chuyện bằng giọng nói'],dictate:['Đọc chính tả'],stop:['Dừng','Dừng tạo'],editMessage:['Chỉnh sửa tin nhắn'],retry:['Thử lại'],startNewChat:['Bắt đầu cuộc trò chuyện mới','Bắt đầu đoạn chat mới']},
  zh_CN:{readAloud:['朗读','大声朗读'],copyMessage:['复制消息'],copyResponse:['复制回复','复制回答'],regenerate:['重新生成回复','重新生成回答'],send:['发送','发送消息'],startVoice:['开始语音聊天','开始语音对话'],dictate:['听写'],stop:['停止','停止生成'],editMessage:['编辑消息'],retry:['重试','再试一次'],startNewChat:['开始新聊天','开始新的聊天']},
  ja:{readAloud:['音声で読み上げる','読み上げ'],copyMessage:['メッセージをコピー'],copyResponse:['回答をコピー','応答をコピー'],regenerate:['回答を再生成','再生成する'],send:['送信','メッセージを送信'],startVoice:['音声チャットを開始','音声会話を開始'],dictate:['音声入力'],stop:['停止','生成を停止'],editMessage:['メッセージを編集'],retry:['再試行','もう一度試す'],startNewChat:['新しいチャットを開始','新しいチャットを始める']},
  ko:{readAloud:['소리 내어 읽기','음성으로 읽기'],copyMessage:['메시지 복사'],copyResponse:['답변 복사','응답 복사'],regenerate:['응답 다시 생성','답변 재생성'],send:['보내기','메시지 보내기'],startVoice:['음성 채팅 시작','음성 대화 시작'],dictate:['받아쓰기'],stop:['중지','생성 중지'],editMessage:['메시지 수정'],retry:['다시 시도'],startNewChat:['새 채팅 시작','새로운 채팅 시작']},
  ar:{readAloud:['القراءة بصوت عالٍ','قراءة بصوت عال'],copyMessage:['نسخ الرسالة'],copyResponse:['نسخ الرد'],regenerate:['إعادة إنشاء الرد','إعادة توليد الرد'],send:['إرسال','إرسال الرسالة'],startVoice:['بدء محادثة صوتية','بدء الدردشة الصوتية'],dictate:['إملاء'],stop:['إيقاف','إيقاف الإنشاء'],editMessage:['تعديل الرسالة'],retry:['إعادة المحاولة','حاول مرة أخرى'],startNewChat:['بدء محادثة جديدة','بدء دردشة جديدة']},
  fa:{readAloud:['بلند خواندن','خواندن با صدای بلند'],copyMessage:['کپی پیام'],copyResponse:['کپی پاسخ'],regenerate:['ایجاد دوباره پاسخ','تولید دوباره پاسخ'],send:['ارسال','ارسال پیام'],startVoice:['شروع گفتگوی صوتی','شروع چت صوتی'],dictate:['دیکته'],stop:['توقف','توقف تولید'],editMessage:['ویرایش پیام'],retry:['تلاش مجدد','دوباره امتحان کنید'],startNewChat:['شروع گفتگوی جدید','شروع چت جدید']}
 };
 const LABELS={};
 for(const [key,langs] of Object.entries(VERIFIED)) LABELS[key]={...langs};
 for(const [lang,keys] of Object.entries(CANDIDATES)) for(const [key,items] of Object.entries(keys))
  LABELS[key] ??= {}, LABELS[key][lang]=[...new Set([...(LABELS[key][lang]||[]),...items])];
 const normalize=value=>String(value??'').normalize('NFKC').replace(/[\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g,'').replace(/\s+/gu,' ').trim().toLocaleLowerCase();
 const all=key=>[...new Set(Object.values(LABELS[key]||{}).flat())];
 // The dictionary only changes through applyUser. Cache its normalized forms,
 // not arbitrary page text, so repeated DOM scans do not rebuild and normalize
 // every translated candidate for every control.
 const normalizedLabels=new Map();
 const match=(key,value)=>{
  const normalized=normalize(value);
  if(!normalized||!Object.prototype.hasOwnProperty.call(LABELS,key))return false;
  let candidates=normalizedLabels.get(key);
  if(!candidates){candidates=new Set(all(key).map(normalize));normalizedLabels.set(key,candidates)}
  return candidates.has(normalized);
 };
 // Read layout-dependent innerText only if the cheaper attributes did not
 // already match. Preserve the same ordered OR of all five evidence sources.
 const matchControl=(key,element)=>!!element&&(
  match(key,element.getAttribute?.('aria-label'))||match(key,element.getAttribute?.('title'))||
  match(key,element.getAttribute?.('value'))||match(key,element.innerText)||match(key,element.textContent));
 const attrEscape=s=>s.replace(/\\/g,'\\\\').replace(/"/g,'\\"');
 const selectorCache=new Map();
 const btn=(key,suffix='')=>{const ck=key+'|'+suffix;if(selectorCache.has(ck))return selectorCache.get(ck);const selector=all(key).map(s=>'button[aria-label="'+attrEscape(s)+'"]'+suffix).join(',')||'button[data-cs3-no-match="'+key+'"]';selectorCache.set(ck,selector);return selector;};
 const alt=keys=>[...new Set(keys.flatMap(key=>Object.entries(LABELS[key]||{}).filter(([lg])=>lg!=='en').flatMap(([,v])=>v)))].map(s=>'|'+normalize(s).replace(/[.*+?^${}()|[\]\\]/g,'\\$&')).join('');
 // Phrase fragments are only meaningful INSIDE a short ChatGPT platform
 // notification with a matching New Chat control, NEVER in conversation text.
 const LIMIT_FRAGMENTS=[
  'you have reached the maximum length for this conversation',"you've reached the maximum length for this conversation",
  'reached the maximum length for this conversation', 'מגבלת האורך','האורך המקסימלי',
  'maximale länge dieser unterhaltung','maximale länge dieses chats',
  'longitud máxima de esta conversación','longitud máxima de este chat',
  'vous avez atteint la longueur maximum pour cette conversation','longueur maximale de cette conversation','taille maximale de cette conversation',
  'comprimento máximo desta conversa','limite máximo desta conversa',
  'максимальной длины этого чата','максимальную длину этого разговора',
  'panjang maksimum percakapan ini','batas panjang percakapan',
  'bu sohbetin maksimum uzunluğuna','maksimum sohbet uzunluğuna',
  'độ dài tối đa của cuộc trò chuyện','giới hạn độ dài cuộc trò chuyện',
  '此对话的最大长度','此聊天的最大长度','对话长度上限',
  'この会話の最大長','会話の最大長','チャットの長さの上限',
  '이 대화의 최대 길이','대화 최대 길이',
  'الحد الأقصى لطول هذه المحادثة','الحد الأقصى لطول المحادثة',
  'حداکثر طول این گفتگو','حداکثر طول این مکالمه'
 ];
 const ERROR_FRAGMENTS={
  timeout:['message delivery timed out','העברת ההודעה נכשלה','שליחת ההודעה נכשלה','zeitüberschreitung bei der übermittlung der nachricht','le délai de réception du message a expiré','se ha agotado el tiempo de espera para entregar el mensaje','mesaj iletimi zaman aşımına uğradı','zeitüberschreitung bei der nachrichtenzustellung','el envío del mensaje ha agotado el tiempo','délai de livraison du message dépassé','tempo limite de entrega da mensagem','превышено время доставки сообщения','waktu pengiriman pesan habis','mesaj gönderimi zaman aşımına uğradı','hết thời gian gửi tin nhắn','消息发送超时','メッセージの送信がタイムアウト','메시지 전송 시간이 초과','انتهت مهلة تسليم الرسالة','مهلت ارسال پیام به پایان رسید'],
  response:['something went wrong','error in message stream','unable to load conversation','אירעה שגיאה','es ist ein fehler aufgetreten','algo salió mal','une erreur s’est produite','une erreur est survenue','algo deu errado','что-то пошло не так','terjadi kesalahan','bir şeyler ters gitti','đã xảy ra lỗi','出现了错误','問題が発生しました','문제가 발생했습니다','حدث خطأ ما','مشکلی پیش آمد'],
  security:['cloudflare_challenge','cloudflare challenge']
 };
 // Static arrays are immutable internally; taught-fragment arrays are replaced
 // on every update. Weak keys allow obsolete taught arrays to be collected.
 const normalizedFragments=new WeakMap();
 const contains=(arr,value)=>{
  const s=normalize(value);if(!s)return false;
  let fragments=normalizedFragments.get(arr);
  if(!fragments){fragments=arr.map(normalize);normalizedFragments.set(arr,fragments)}
  return fragments.some(fragment=>s.includes(fragment));
 };
 // Only a live, first-party, red length-limit STRIP adjacent to the composer
 // qualifies without a Start-new-chat control. The Oct 2026 ChatGPT layout
 // displays this strip without a matching named button; requiring both made
 // the 30-second HANDOFF pre-navigation check stop an otherwise valid transfer.
 // Crucially, historical conversation/Markdown text and extension UI NEVER qualify.
 const standaloneLimitStrip=()=>{
  const main=document.querySelector('main,[role="main"]');
  const composer=document.querySelector('[role="textbox"][contenteditable="true"],textarea[placeholder]');
  if(!main||!composer)return {verified:false,kind:'no-main-or-editor'};
  const visible=el=>!!el?.isConnected&&el.getClientRects().length>0&&getComputedStyle(el).visibility!=='hidden';
  if(!visible(composer))return {verified:false,kind:'editor-not-visible'};
  const editorRect=composer.getBoundingClientRect();
  const candidates=Array.from(main.querySelectorAll('p,span,div,[role="alert"],[role="status"]')).slice(-1200);
  for(const el of candidates){
   if(!visible(el)||el.closest('[data-message-author-role],[data-testid="user-message"],[data-testid^="conversation-turn-"],.whitespace-pre-wrap,[class*="MarkdownRoot"],[class*="DilResponseRoot"],.markdown,.prose,blockquote,pre,code,[contenteditable="true"],#relay-countdown,[id^="chatsequel"],[id^="relay-"],[class*="chatsequel"],[id^="cs3-"],[class*="cs3-"]'))continue;
   const t=String(el.innerText||el.textContent||'').replace(/\s+/g,' ').trim();
   if(t.length<50||t.length>350)continue;
   const exactEnglish=/^you(?:['’]ve| have) reached the maximum length for this conversation\b/i.test(t);
   if(!exactEnglish&&!contains(LIMIT_FRAGMENTS,t))continue;
   const box=el.getBoundingClientRect();
   if(box.width<150||box.height<8||box.top<0||box.bottom>editorRect.bottom||
      editorRect.top-box.bottom>600||box.right<editorRect.left-150||box.left>editorRect.right+150)continue;
   // Reject any banner-like text unless it is styled as a platform error.
   // A red foreground or border is a second independent signal beyond text,
   // location and exclusion of the rendered conversation transcript.
   const red=css=>{
    const m=/rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)/i.exec(css||'');
    if(!m)return false;
    const [r,g,b]=m.slice(1).map(Number);
    return r>=140&&r>g*1.35&&r>b*1.28;
   };
   let styleProof=red(getComputedStyle(el).color);
   for(let parent=el,n=0;parent&&n<3&&!styleProof;parent=parent.parentElement,n++){
    const css=getComputedStyle(parent);
    styleProof=red(css.borderColor)||red(css.borderTopColor)||red(css.borderBottomColor);
   }
   if(!styleProof)continue;
   return {verified:true,kind:'visible-red-platform-limit-strip'};
  }
  return {verified:false,kind:'no-verified-standalone-limit-strip'};
 };
 const errorKind=value=>contains(ERROR_FRAGMENTS.security,value)?'security-challenge':(contains(ERROR_FRAGMENTS.timeout,value)||contains(USER.timeout,value))?'delivery-timeout':contains(ERROR_FRAGMENTS.response,value)?'response-failure':null;

 // ---- User-taught labels (v0.3.116) --------------------------------------------------
 // Written by label-teacher.js after the user picked a REAL element on the ChatGPT page and
 // confirmed it. They only widen label/text matching; every structural and safety gate that
 // consumes this dictionary is unchanged. Validated, capped and removable from the popup.
 const USER_KEY='cs3:userLabels',USER_MAX=40,USER_BUTTON_MAX=60,USER_BANNER_MAX=160;
 const USER_BUTTON_KEYS=['readAloud','regenerate','copyResponse','copyMessage','send','stop','startVoice','dictate','retry','startNewChat'];
 const USER_BANNER_KEYS=['limitBanner','deliveryTimeout'];
 const USER={limit:[],timeout:[]};
 const userItems=[];
 const cleanUserItems=raw=>{
  const out=[],seen=new Set();
  if(!Array.isArray(raw))return out;
  for(const it of raw){
   if(out.length>=USER_MAX)break;
   if(!it||typeof it!=='object'||typeof it.text!=='string')continue;
   const type=it.type==='button'||it.type==='banner'?it.type:null;
   if(!type||!(type==='button'?USER_BUTTON_KEYS:USER_BANNER_KEYS).includes(it.key))continue;
   const text=it.text.normalize('NFKC').replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g,' ').replace(/\s+/gu,' ').trim();
   const max=type==='button'?USER_BUTTON_MAX:USER_BANNER_MAX,min=type==='button'?1:15;
   if(text.length<min||text.length>max)continue;
   const id=type+'|'+it.key+'|'+normalize(text);
   if(seen.has(id))continue;
   seen.add(id);out.push({type,key:it.key,text,at:Number.isFinite(it.at)?it.at:0});
  }
  return out;
 };
 const applyUser=raw=>{
  const items=cleanUserItems(raw);
  for(const k of Object.keys(LABELS))if(LABELS[k].user)delete LABELS[k].user;
  USER.limit=[];USER.timeout=[];
  for(const it of items){
   if(it.type==='button'){(LABELS[it.key]??={});(LABELS[it.key].user??=[]).push(it.text)}
   else if(it.key==='limitBanner')USER.limit.push(it.text);
   else if(it.key==='deliveryTimeout')USER.timeout.push(it.text);
  }
  selectorCache.clear();
  normalizedLabels.clear();
  userItems.splice(0,userItems.length,...items);
 };
 const knownKeys=text=>Object.keys(LABELS).filter(k=>match(k,text));
 try{
  const st=globalThis.chrome?.storage;
  let touched=false; // a live change that arrives before the first read finishes must not be overwritten by it
  st?.local?.get?.(USER_KEY)?.then?.(r=>{if(!touched)applyUser(r?.[USER_KEY]?.items)}).catch?.(()=>{});
  if(st?.onChanged?.addListener){
   if(window.__cs3UserLabelListener){try{st.onChanged.removeListener(window.__cs3UserLabelListener)}catch(_e){}}
   window.__cs3UserLabelListener=(changes,area)=>{if(area==='local'&&changes?.[USER_KEY]){touched=true;applyUser(changes[USER_KEY].newValue?.items)}};
   st.onChanged.addListener(window.__cs3UserLabelListener);
  }
 }catch(_e){}
 // The store ChatSequel and SmartContinue share Relay's ancestry and still mark
 // their in-page chip with the inherited ID. While that chip shows its enabled
 // layer, two extensions would continue the same chat. A chip drawn by this
 // extension (an older Relay build left in an open tab) is never foreign.
 // Shared here because every Relay page script, the HANDOFF agent included,
 // loads this file.
 const foreignContinuationActive=()=>{
  let own='';
  try{own=chrome.runtime.getURL('')}catch(_e){return false}
  for(const chip of document.querySelectorAll('[id="chatsequel-status-badge"]')){
   if(!chip.isConnected||!chip.getClientRects().length)continue;
   const icon=chip.querySelector('img[src^="chrome-extension://"]');
   if(!icon||icon.src.startsWith(own))continue;
   const on=chip.querySelector(':scope>.cs3-badge-on');
   if(on&&Number(getComputedStyle(on).opacity)>=0.5)return true;
  }
  return false;
 };
 window.CS3_UI_LABELS=Object.freeze({version:2,foreignContinuationActive,btn,alt,match,matchControl,all,labels:LABELS,
   verified:VERIFIED,candidates:CANDIDATES,coverage:()=>Object.fromEntries(Object.entries(LABELS).map(([k,v])=>[k,Object.keys(v)])),
   isLimitText:value=>contains(LIMIT_FRAGMENTS,value)||contains(USER.limit,value),standaloneLimitStrip,errorKind,
   userKey:USER_KEY,userButtonKeys:USER_BUTTON_KEYS,userBannerKeys:USER_BANNER_KEYS,cleanUserItems,knownKeys,userLabels:()=>userItems.map(x=>({...x}))});
})();
