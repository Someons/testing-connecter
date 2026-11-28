'use strict';
const $ = id => document.getElementById(id);
const make = (tag,cls,text) => {const n=document.createElement(tag);if(cls)n.className=cls;if(text!==undefined)n.textContent=text;return n;};
const paths={
 inbox:'<rect x="3" y="4" width="18" height="16" rx="3"/><path d="M3 13h5l2 3h4l2-3h5"/>',text:'<path d="M5 4h10l4 4v12H5zM15 4v5h4M8 12h8m-8 4h6"/>',link:'<path d="M10 13a4 4 0 0 0 6 0l3-3a4 4 0 0 0-6-6l-2 2m3 5a4 4 0 0 0-6 0l-3 3a4 4 0 0 0 6 6l2-2"/>',image:'<rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="m21 15-5-5L5 21"/>',video:'<rect x="3" y="5" width="18" height="14" rx="3"/><path d="m10 9 5 3-5 3z"/>',file:'<path d="M5 3h9l5 5v13H5zM14 3v6h5"/>',audio:'<path d="M9 18V5l11-2v13M9 18a3 2 0 1 1-6 0 3 2 0 0 1 6 0Zm11-2a3 2 0 1 1-6 0 3 2 0 0 1 6 0Z"/>',search:'<circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 5 5"/>',refresh:'<path d="M20 7v5h-5M4 17v-5h5M5.5 8a7 7 0 0 1 12-3L20 8M4 16l2.5 3a7 7 0 0 0 12-3"/>',lock:'<rect x="4" y="10" width="16" height="12" rx="3"/><path d="M8 10V7a4 4 0 0 1 8 0v3m-4 5v2"/>',phone:'<rect x="6" y="2" width="12" height="20" rx="3"/><path d="M10 18h4"/>',shield:'<path d="M12 3 4 6v6c0 4 3 7 8 9 5-2 8-5 8-9V6z"/><path d="m9 12 2 2 4-5"/>',sun:'<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5"/>',moon:'<path d="M20 15A9 9 0 0 1 9 4a9 9 0 1 0 11 11Z"/>',upload:'<path d="M12 16V4m-5 5 5-5 5 5M4 15v5h16v-5"/>',download:'<path d="M12 4v12m-5-5 5 5 5-5M4 17v3h16v-3"/>',copy:'<rect x="8" y="8" width="12" height="13" rx="2"/><path d="M16 8V3H3v13h5"/>',external:'<path d="M14 4h6v6m0-6-10 10m7-1v7H4V7h7"/>',trash:'<path d="M4 7h16M9 7V4h6v3m3 0-1 14H7L6 7m4 4v6m4-6v6"/>'};
function icon(name){const n=document.createElementNS('http://www.w3.org/2000/svg','svg');n.setAttribute('viewBox','0 0 24 24');n.setAttribute('fill','none');n.setAttribute('stroke','currentColor');n.setAttribute('stroke-width','1.7');n.setAttribute('stroke-linecap','round');n.setAttribute('stroke-linejoin','round');n.setAttribute('aria-hidden','true');n.innerHTML=paths[name]||paths.file;return n;}
function putIcon(id,name){$(id).replaceChildren(icon(name));}
const categories=[['all','All items','inbox'],['text','Text notes','text'],['link','Links','link'],['image','Photos','image'],['video','Videos','video'],['file','Files','file'],['audio','Audio','audio']];
const labels={text:'Text',link:'Link',image:'Photo',video:'Video',file:'File',audio:'Audio'};
const mode=/^\/phone\/?$/.test(location.pathname)?'phone':'desktop';
let role=null,secure=false,expires=null,items=[],used=0,maxStorage=30*1024**2,maxFile=3*1024**2,filter='all',queue=[],busy=false,currentCode=null,codeExpires=0,polling=null,lastItems='',lastSessions='',toastTimer,started=false;
function endpoint(path){return '/api/pocket?path='+encodeURIComponent(path);}
function apiError(message,status){return Object.assign(new Error(message),{status});}
async function api(path,method='GET',data){const opts={method,credentials:'same-origin',cache:'no-store',headers:{'X-View':mode}};if(role)opts.headers['X-Account']=username;if(method!=='GET'){opts.headers['X-Pocket']='1';if(data!==undefined){opts.headers['Content-Type']='application/json';opts.body=JSON.stringify(data);}}let res;try{res=await fetch(endpoint(path),opts);}catch{throw apiError('Cannot reach your server. Check the connection.',0);}const json=await res.json().catch(()=>({error:'Unexpected server response.'}));if(!res.ok)throw apiError(json.error||'Request failed.',res.status);return json;}
function bytes(n){if(n<1024)return `${n} B`;if(n<1024**2)return `${(n/1024).toFixed(n<10240?1:0)} KB`;if(n<1024**3)return `${(n/1024**2).toFixed(1)} MB`;return `${(n/1024**3).toFixed(2)} GB`;}
function timeAgo(t){const d=Math.max(0,Date.now()-t);if(d<60000)return'Just now';if(d<3600000)return`${Math.floor(d/60000)}m ago`;if(d<86400000)return`${Math.floor(d/3600000)}h ago`;return new Date(t).toLocaleDateString(undefined,{month:'short',day:'numeric'});}
function remaining(t){const sec=Math.max(0,Math.ceil((t-Date.now())/1000));return `${Math.floor(sec/60).toString().padStart(2,'0')}:${(sec%60).toString().padStart(2,'0')}`;}
function safeURL(s){try{const u=new URL(s);return['http:','https:'].includes(u.protocol)?u.href:null;}catch{return null;}}
function setNet(ok,caption){$('netStatus').className='status-pill '+(ok?'online':'offline');$('netStatus').lastElementChild.textContent=caption||(ok?'Server online':'Offline');}
function errorAt(id,msg){const n=$(id);n.textContent=msg||'';n.hidden=!msg;}
function toast(msg,error=false){clearTimeout(toastTimer);$('toast').textContent=msg;$('toast').className='toast'+(error?' error-toast':'');$('toast').hidden=false;toastTimer=setTimeout(()=>$('toast').hidden=true,3800);}
function theme(t){document.documentElement.dataset.theme=t;try{localStorage.setItem('pocket-theme',t);}catch{}putIcon('themeButton',t==='dark'?'sun':'moon');}
try{theme(localStorage.getItem('pocket-theme')||'dark');}catch{theme('dark');}
$('themeButton').addEventListener('click',()=>theme(document.documentElement.dataset.theme==='dark'?'light':'dark'));
for(const [id,n] of [['searchIcon','search'],['refresh','refresh'],['privacyIcon','shield'],['emptyIcon','inbox'],['uploadIcon','upload']])putIcon(id,n);
let username = '';
let accountTab = 'signup';
let legacyGate = false;
let legacyEnrolled = false;

function renderGate() {
  const phone = mode === 'phone';
  const useLegacy = legacyGate;
  const isSignup = phone && accountTab === 'signup';
  const showAccount = !useLegacy;
  const input = $('gateInput');
  $('accountTabs').hidden = !phone || useLegacy;
  for (const tab of document.querySelectorAll('[data-account-tab]')) {
    const selected = tab.dataset.accountTab === accountTab;
    tab.classList.toggle('active', selected);
    tab.setAttribute('aria-pressed', String(selected));
  }
  $('accountName').hidden = $('accountNameLabel').hidden = !showAccount;
  $('accountName').required = showAccount;
  $('gateEyebrow').textContent = phone ? 'PRIVATE ACCOUNT' : 'BROWSER ACCESS';
  $('gateTitle').textContent = phone
    ? useLegacy ? 'Original inbox' : isSignup ? 'Create your account' : 'Sign in to your inbox'
    : useLegacy ? 'Unlock the original inbox' : 'Unlock your inbox';
  $('gateDescription').textContent = phone
    ? useLegacy
      ? legacyEnrolled ? 'The original inbox already has an enrolled phone.' : 'Use the original setup key to enroll this device.'
      : isSignup ? 'Choose a username and password to get your own private inbox.' : 'Use your username and password to open your private inbox.'
    : useLegacy ? 'Enter a six-digit code from the original enrolled phone.' : 'Enter your username and the six-digit code from your signed-in device.';
  $('gateLabel').textContent = phone ? useLegacy ? 'Phone setup key' : 'Password' : 'One-time access code';
  input.type = phone ? 'password' : 'text';
  input.inputMode = phone ? 'text' : 'numeric';
  input.maxLength = phone ? useLegacy ? 80 : 128 : 6;
  input.minLength = phone && !useLegacy ? 12 : 0;
  input.placeholder = phone ? useLegacy ? 'Your private setup key' : 'At least 12 characters' : '000000';
  input.autocomplete = phone ? useLegacy ? 'off' : isSignup ? 'new-password' : 'current-password' : 'one-time-code';
  input.classList.toggle('setup', phone);
  input.disabled = phone && useLegacy && legacyEnrolled;
  $('browserName').hidden = $('browserLabel').hidden = phone;
  $('gateSubmit').disabled = input.disabled;
  $('gateSubmit').textContent = phone ? useLegacy ? 'Enroll phone' : isSignup ? 'Create account' : 'Sign in' : 'Unlock inbox';
  $('gateFoot').textContent = phone
    ? useLegacy ? 'Use this only if you already have a PocketLink setup key.' : 'Save your password. Password reset is currently unavailable.'
    : 'Codes expire after two minutes and can be used once.';
  $('switchMode').href = phone ? '/' : '/phone';
  $('switchMode').textContent = phone ? 'Open browser access' : 'Create account or sign in';
  $('legacyToggle').textContent = useLegacy ? 'Use an account instead' : 'Use the original inbox';
  putIcon('gateIcon', phone ? 'phone' : 'lock');
}

function showGate(enrolled, notice = '') {
 role=null;expires=null;currentCode=null;codeExpires=0;items=[];lastItems='';lastSessions='';queue=[];filter='all';$('itemsGrid').replaceChildren();$('stats').replaceChildren();$('sessionList').replaceChildren();$('previewBody').replaceChildren();$('previewActions').replaceChildren();$('previewTitle').textContent='';$('phoneCode').textContent='••• •••';$('codeCountdown').textContent='No active code';$('copyCode').hidden=true;$('search').value='';$('noteText').value='';$('noteTitle').value='';$('gateInput').value='';for(const d of ['addDialog','previewDialog'])if($(d).open)$(d).close();$('workspace').hidden=true;$('loading').hidden=true;$('gate').hidden=false;$('logout').hidden=true;errorAt('gateError',notice);
  username = '';
  legacyEnrolled = enrolled;
  renderGate();
}

function showWorkspace(info) {
  role = info.role;
  username = info.username || '';
  expires = info.expires;
  secure = info.secure;
  maxFile = info.maxFile || maxFile;
  $('gate').hidden = true;
  $('loading').hidden = true;
  $('workspace').hidden = false;
  $('logout').hidden = mode === 'phone';
  $('phonePanel').hidden = mode !== 'phone';
  $('desktopHero').hidden = mode === 'phone';
  $('greeting').textContent = username ? '@' + username : mode === 'phone' ? 'ENROLLED PHONE' : 'PERSONAL WORKSPACE';
  $('pageTitle').replaceChildren(document.createTextNode(mode === 'phone' ? 'Your phone' : 'Your pocket'), make('span', '', '.'));
  $('pageSubtitle').textContent = mode === 'phone' ? 'Save content and control browser access.' : 'Everything you’ve shared, in one place.';
  $('accessHelp').textContent = username
    ? 'On the other device, enter ' + username + ' and the one-time code below. Access lasts 15 minutes.'
    : 'Use the original inbox option on the other device and enter the one-time code below.';
  $('unpairHelp').textContent = username
    ? 'Sign out of this device and lock all browsers. Your saved inbox stays in PocketLink.'
    : 'Unenroll this phone and revoke browser access. Your saved inbox stays in PocketLink.';
  $('unpair').textContent = username ? 'Sign out' : 'Unenroll phone';
  $('footerSecurity').textContent = secure ? 'HTTPS connection' : 'HTTP · local use';
  $('privacyText').textContent = 'Only signed-in devices have access.';
  render(true);
  tick();
}

async function boot() {
  try {
    const me = await api('/api/me');
    setNet(true);
    if (me.role === mode) {
      showWorkspace(me);
      await sync(true);
    } else showGate(me.enrolled);
    started = true;
  } catch (e) {
    setNet(false);
    showGate(false, e.message);
    started = true;
  }
}

for (const tab of document.querySelectorAll('[data-account-tab]')) {
  tab.addEventListener('click', () => {
    accountTab = tab.dataset.accountTab;
    $('gateInput').value = '';
    errorAt('gateError', '');
    renderGate();
  });
}
$('legacyToggle').addEventListener('click', () => {
  legacyGate = !legacyGate;
  $('gateInput').value = '';
  errorAt('gateError', '');
  renderGate();
});
$('gateInput').addEventListener('input', () => {
  if (mode === 'desktop') $('gateInput').value = $('gateInput').value.replace(/\D/g, '').slice(0, 6);
});
$('gateForm').addEventListener('submit', async e => {
  e.preventDefault();
  const input = $('gateInput');
  const button = $('gateSubmit');
  if (button.disabled) return;
  errorAt('gateError', '');
  button.disabled = true;
  const handle = legacyGate ? '' : $('accountName').value;
  try {
    if (mode === 'phone') {
      if (legacyGate) await api('/api/setup', 'POST', {key: input.value});
      else await api('/api/' + accountTab, 'POST', {username: handle, password: input.value});
    } else {
      if (!/^\d{6}$/.test(input.value)) throw Error('Enter all six digits.');
      await api('/api/login', 'POST', {username: handle, code: input.value, label: $('browserName').value || 'Browser'});
    }
    input.value = '';
    const me = await api('/api/me');
    if (me.role !== mode) throw Error('The browser could not save your session. Check its cookie settings.');
    showWorkspace(me);
    await sync(true);
    toast(mode === 'phone' ? 'Inbox ready.' : 'Inbox unlocked.');
  } catch (e) {
    errorAt('gateError', e.message);
  } finally {
    button.disabled = input.disabled;
  }
});
async function lock(){try{await api('/api/logout','POST',{});showGate(true);toast('Browser locked.');}catch(e){toast(e.message,true);}}
$('logout').addEventListener('click',lock);
function handleError(e){if(e.status===401&&role){showGate(true,'Your access ended. Generate a new code on your phone.');}else toast(e.message||'Something went wrong.',true);}
async function sync(force=false){if(polling){if(!force)return;await polling;}if(!role)return;const task=syncInbox(force);polling=task;try{await task;}finally{if(polling===task)polling=null;}}
async function syncInbox(force) {
  try {
    const data = await api('/api/snapshot');
    const me = data.me;
    if (!role || me.role !== mode || (me.username || '') !== username) return;
    expires = me.expires;
    if (mode === 'phone' && currentCode && me.activeCodeExpires !== codeExpires) {
      currentCode = null;
      codeExpires = 0;
      tick();
    }
    items = data.items;
    used = data.used;
    maxStorage = data.maxStorage;
    const itemSignature = JSON.stringify(items.map(i => [i.id, i.created, i.name, i.size]));
    if (force || itemSignature !== lastItems) {
      lastItems = itemSignature;
      render(true);
    }
    if (mode === 'phone') {
      const sessionSignature = JSON.stringify(data.sessions);
      if (force || sessionSignature !== lastSessions) {
        lastSessions = sessionSignature;
        renderSessions(data.sessions);
      }
    }
    setNet(true);
  } catch (e) {
    if (e.status === 401) showGate(false, 'Your access ended. Sign in again.');
    else {
      setNet(false);
      if (force) toast(e.message, true);
    }
  }
}
function categoryCount(k){return k==='all'?items.length:items.filter(i=>i.kind===k).length;}
function nav(container){container.replaceChildren();for(const [k,l,i]of categories){const b=make('button','nav-btn'+(filter===k?' active':''));b.type='button';b.setAttribute('aria-pressed',String(filter===k));b.append(icon(i),make('span','',l),make('span','nav-count',categoryCount(k)));b.addEventListener('click',()=>{filter=k;render(false);});container.append(b);}}
function render(full){if(!role)return;nav($('sideNav'));nav($('mobileTabs'));if(full){$('stats').replaceChildren();for(const [k,label,i]of [['all','Total items','inbox'],['text','Notes','text'],['image','Photos','image'],['link','Links','link']]){const card=make('div','stat'),ic=make('span','stat-icon'),txt=make('div');ic.append(icon(i));txt.append(make('strong','',categoryCount(k)),make('small','',label));card.append(ic,txt);$('stats').append(card);}const pct=Math.min(100,Math.round(used/maxStorage*1000)/10);$('storagePct').textContent=pct<1&&pct>0?'<1%':`${Math.round(pct)}%`;$('storageFill').style.width=pct+'%';$('storageText').textContent=`${bytes(used)} of ${bytes(maxStorage)} used`;}
 const q=$('search').value.trim().toLowerCase();let shown=items.filter(i=>(filter==='all'||i.kind===filter)&&(!q||`${i.name} ${i.text||''} ${i.source}`.toLowerCase().includes(q)));const sort=$('sort').value;if(sort==='old')shown.sort((a,b)=>a.created-b.created);else if(sort==='name')shown.sort((a,b)=>a.name.localeCompare(b.name));else shown.sort((a,b)=>b.created-a.created);$('listTitle').textContent=categories.find(c=>c[0]===filter)?.[1]||'All items';$('itemCount').textContent=`${shown.length} ${shown.length===1?'item':'items'}`;$('itemsGrid').replaceChildren();for(const i of shown)$('itemsGrid').append(card(i));$('empty').hidden=shown.length>0;$('emptyTitle').textContent=items.length?'No matching items':'Nothing in your pocket yet';$('emptyText').textContent=items.length?'Try a different search or category.':'Add a note, a link or choose photos and files from your phone.';$('emptyAdd').hidden=items.length>0;}
function fileURL(i,download=false){return endpoint('/api/items/'+i.id+'/file')+'&view='+mode+'&account='+encodeURIComponent(username)+(download?'&download=1':'');}
function action(label,ic,fn,cls=''){const b=make('button','mini-action '+cls);b.type='button';b.append(icon(ic));if(label)b.append(make('span','',label));b.addEventListener('click',fn);return b;}
function card(i){const c=make('article','item-card'),p=make('button','item-preview'+(i.kind==='text'?' text-preview':i.kind==='link'?' link-preview':''));p.type='button';p.setAttribute('aria-label','Preview '+i.name);p.append(make('span','kind-badge',labels[i.kind]||'File'));if(i.kind==='text')p.append(make('span','text-snippet',i.text));else{const ci=make('span','card-icon');ci.append(icon(i.kind));p.append(ci);if(i.kind==='image'&&fileURL(i)){const img=make('img');img.src=fileURL(i);img.alt='';img.loading='lazy';img.addEventListener('error',()=>img.hidden=true);p.append(img);}}p.addEventListener('click',()=>preview(i));const b=make('div','item-body'),name=make('button','item-name',i.name);name.title=i.name;name.type='button';name.addEventListener('click',()=>preview(i));const meta=make('div','item-meta');meta.append(make('span','',`${i.source} · ${timeAgo(i.created)}`),make('span','',bytes(i.size||0)));const a=make('div','item-actions');if(i.text!==undefined){a.append(action('Copy','copy',()=>copy(i.text)));if(i.kind==='link')a.append(action('Open','external',()=>openLink(i.text)));}else{a.append(action('Download','download',()=>download(i)));}if(mode==='phone'){const d=action('','trash',()=>remove(i),'delete');d.title='Delete '+i.name;d.setAttribute('aria-label','Delete '+i.name);a.append(d);}b.append(name,meta,a);c.append(p,b);return c;}
$('search').addEventListener('input',()=>render(false));$('sort').addEventListener('change',()=>render(false));$('refresh').addEventListener('click',()=>sync(true));
async function copy(text){try{if(navigator.clipboard&&window.isSecureContext){await navigator.clipboard.writeText(text);}else{const el=make('textarea');el.value=text;el.className='visually-hidden';const parent=document.querySelector('dialog[open]')||document.body;parent.append(el);el.focus();el.select();let ok=false;try{ok=document.execCommand('copy');}finally{el.remove();}if(!ok)throw Error();}toast('Copied to clipboard.');}catch{toast('Clipboard unavailable. Open the item and select the text manually.',true);}}
function openLink(text){const u=safeURL(text);if(!u){toast('This URL cannot be opened safely.',true);return;}window.open(u,'_blank','noopener,noreferrer');}
function download(i){const url=fileURL(i,true);const a=make('a');a.href=url;a.download=i.name;a.rel='noopener';document.body.append(a);a.click();a.remove();}
async function remove(i){if(!confirm(`Delete “${i.name}” from the inbox? This cannot be undone.`))return;try{await api('/api/items/'+encodeURIComponent(i.id),'DELETE');if($('previewDialog').open)$('previewDialog').close();await sync(true);toast('Item deleted.');}catch(e){handleError(e);}}
function preview(i){$('previewTitle').textContent=i.name;$('previewType').textContent=`${labels[i.kind]||'File'} · ${bytes(i.size||0)}`;$('previewBody').replaceChildren();$('previewActions').replaceChildren();const b=$('previewBody'),a=$('previewActions');const url=fileURL(i);function pButton(label,fn,cls='secondary'){const t=make('button','button '+cls,label);t.type='button';t.addEventListener('click',fn);a.append(t);}
 if(i.text!==undefined){b.append(make('pre','',i.text));pButton('Copy text',()=>copy(i.text),'primary');if(i.kind==='link')pButton('Open link',()=>openLink(i.text));}else{if(i.kind==='image'&&url){const im=make('img');im.src=url;im.alt=i.name;im.addEventListener('error',()=>{im.remove();b.append(make('p','muted','This image format cannot be previewed. Download the original file.'));});b.append(im);}else if(['video','audio'].includes(i.kind)&&url){const media=make(i.kind);media.src=url;media.controls=true;media.preload='metadata';media.playsInline=true;media.addEventListener('error',()=>b.append(make('p','muted','Playback is not supported by this browser. Download the original.')),{once:true});b.append(media);}else b.append(make('p','muted','Download this file to open it in a compatible app.'));pButton('Download',()=>download(i),'primary');}if(mode==='phone')pButton('Delete',()=>remove(i),'danger');$('previewDialog').showModal();}
$('previewDialog').addEventListener('close',()=>{$('previewBody').replaceChildren();$('previewActions').replaceChildren();});
function openAdd(){if(!role)return;renderQueue();errorAt('addError','');$('addDialog').showModal();}
$('newButton').addEventListener('click',openAdd);$('emptyAdd').addEventListener('click',openAdd);
for(const b of document.querySelectorAll('[data-close]'))b.addEventListener('click',()=>{if(!busy||b.dataset.close!=='addDialog')$(b.dataset.close).close();});
$('addDialog').addEventListener('cancel',e=>{if(busy)e.preventDefault();});
for(const b of document.querySelectorAll('[data-add-tab]'))b.addEventListener('click',()=>{if(busy)return;for(const n of document.querySelectorAll('[data-add-tab]'))n.classList.toggle('active',n===b);$('textForm').hidden=b.dataset.addTab!=='text';$('fileForm').hidden=b.dataset.addTab!=='file';errorAt('addError','');});
$('paste').addEventListener('click',async()=>{try{if(!navigator.clipboard||!window.isSecureContext)throw Error();$('noteText').value=(await navigator.clipboard.readText()).slice(0,8000);}catch{toast('Tap and hold in the text box, then choose Paste.',true);}});
$('textForm').addEventListener('submit',async e=>{e.preventDefault();if(busy)return;const text=$('noteText').value.trim();if(!text){errorAt('addError','Enter some text first.');return;}busy=true;$('saveText').disabled=true;errorAt('addError','');try{await api('/api/text','POST',{title:$('noteTitle').value,text});$('noteTitle').value='';$('noteText').value='';$('addDialog').close();await sync(true);toast('Saved to your pocket.');}catch(e){if(e.status===401)handleError(e);else errorAt('addError',e.message);}finally{busy=false;$('saveText').disabled=false;}});
function addFiles(fs){if(busy)return;let bad=0;for(const f of fs){if(f.size<=0||f.size>maxFile){bad++;continue;}if(!queue.some(x=>x.name===f.name&&x.size===f.size&&x.lastModified===f.lastModified))queue.push(f);}renderQueue();errorAt('addError',bad?`${bad} file(s) skipped. Each file must be between 1 byte and 3 MiB.`:'');}
function renderQueue(){const box=$('fileQueue');box.replaceChildren();for(const f of queue){const r=make('div','queue-row'),t=make('div');t.append(make('strong','',f.name),make('small','',bytes(f.size)));const b=make('button','','×');b.type='button';b.disabled=busy;b.setAttribute('aria-label','Remove '+f.name);b.addEventListener('click',()=>{queue=queue.filter(x=>x!==f);renderQueue();});r.append(t,b);box.append(r);}$('uploadFiles').disabled=busy||!queue.length;$('uploadFiles').textContent=queue.length?`Upload ${queue.length} file${queue.length!==1?'s':''}`:'Upload files';}
$('fileInput').addEventListener('change',e=>{addFiles(e.target.files);e.target.value='';});
for(const evt of ['dragenter','dragover'])$('dropZone').addEventListener(evt,e=>{e.preventDefault();$('dropZone').classList.add('dragover');});for(const evt of ['dragleave','drop'])$('dropZone').addEventListener(evt,e=>{e.preventDefault();$('dropZone').classList.remove('dragover');});$('dropZone').addEventListener('drop',e=>addFiles(e.dataTransfer.files));
function upload(f,progress){return new Promise((resolve,reject)=>{const x=new XMLHttpRequest();x.open('POST',endpoint('/api/upload'));x.timeout=10*60*1000;x.setRequestHeader('X-Pocket','1');x.setRequestHeader('X-View',mode);x.setRequestHeader('X-Account',username);x.setRequestHeader('X-File-Name',encodeURIComponent(f.name));x.setRequestHeader('Content-Type',f.type||'application/octet-stream');x.upload.onprogress=e=>{if(e.lengthComputable)progress(Math.round(e.loaded/e.total*100));};x.onload=()=>{if(x.status>=200&&x.status<300)resolve();else{let msg='Upload failed.';try{msg=JSON.parse(x.responseText).error||msg;}catch{}reject(apiError(msg,x.status));}};x.onerror=x.ontimeout=()=>reject(apiError('Upload interrupted. Check your network.',0));x.send(f);});}
$('uploadFiles').addEventListener('click',async()=>{if(busy||!queue.length)return;busy=true;renderQueue();errorAt('addError','');let done=0;try{for(const f of [...queue]){await upload(f,pct=>{$('uploadFiles').textContent=`Uploading ${done+1}/${done+queue.length} · ${pct}%`;});done++;queue=queue.filter(x=>x!==f);}if($('addDialog').open)$('addDialog').close();toast(`${done} file${done===1?'':'s'} saved.`);}catch(e){if(e.status===401)handleError(e);else errorAt('addError',`${done?`${done} saved. `:''}${e.message} Remaining files can be retried.`);}finally{busy=false;renderQueue();await sync(true);}});
$('generateCode').addEventListener('click',async()=>{const b=$('generateCode');b.disabled=true;try{const x=await api('/api/code','POST',{});currentCode=x.code;codeExpires=x.expires;tick();}catch(e){handleError(e);}finally{b.disabled=false;}});
$('copyCode').addEventListener('click',()=>{if(currentCode)copy(currentCode);});
function renderSessions(sessions){const n=$('sessionList');n.replaceChildren();$('revokeAll').disabled=!sessions.length&&!currentCode;if(!sessions.length){n.append(make('span','muted','No active browser sessions.'));return;}for(const s of sessions){const r=make('div','session-row'),v=make('div');v.append(make('strong','',s.label),make('small','','Expires at '+new Date(s.expires).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'})));const b=make('button','button secondary small','Lock');b.type='button';b.addEventListener('click',()=>revoke({id:s.id}));r.append(v,b);n.append(r);}}
async function revoke(data){try{await api('/api/revoke','POST',data);if(data.all){currentCode=null;codeExpires=0;tick();}await sync(true);toast(data.all?'All browsers locked.':'Browser locked.');}catch(e){handleError(e);}}
$('revokeAll').addEventListener('click',()=>revoke({all:true}));$('unpair').addEventListener('click',async()=>{const managed=Boolean(username);if(!confirm(managed?'Sign out and lock all browsers?':'Unenroll your phone and lock all browsers?'))return;try{await api('/api/unpair','POST',{});if(managed)accountTab='signin';showGate(false,managed?'Signed out.':'Phone unenrolled.');}catch(e){handleError(e);}});
function tick(){if(!role)return;if(mode==='desktop'&&expires){if(expires<=Date.now()){showGate(true,'Your 15-minute session expired. Generate a new code.');return;}$('sessionClock').textContent=`Session ${remaining(expires)} left`;}if(mode==='phone'){if(currentCode&&codeExpires>Date.now()){$('phoneCode').textContent=currentCode.slice(0,3)+' '+currentCode.slice(3);$('codeCountdown').textContent=`Expires in ${remaining(codeExpires)}`;$('copyCode').hidden=false;$('revokeAll').disabled=false;}else{currentCode=null;codeExpires=0;$('phoneCode').textContent='••• •••';$('codeCountdown').textContent='No active code';$('copyCode').hidden=true;}}}
setInterval(tick,500);setInterval(()=>{if(role&&!document.hidden)sync();},15000);document.addEventListener('visibilitychange',()=>{if(!document.hidden){tick();if(role)sync();}});window.addEventListener('online',()=>{if(role)sync(true);else if(started)boot();});window.addEventListener('offline',()=>setNet(false));
boot();
