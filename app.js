/* ProdXStore Admin — app code. Don't edit: change config.js instead. */
(function(){
"use strict";
const C = window.PXS_CONFIG;
const $app = document.getElementById('app');
if(!C){ $app.innerHTML='<p style="padding:40px">config.js is missing or has a syntax error.</p>'; return; }
document.documentElement.style.setProperty('--accent', C.brand.accent || '#BE185D');
document.title = C.brand.name + ' Admin';
const DEMO = C.mode === 'demo';
const T = C.tables;

/* ================= helpers ================= */
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const money = (minor, cur) => new Intl.NumberFormat(C.locale.currencyLocale,{style:'currency',currency:cur||C.locale.currency,maximumFractionDigits:2,minimumFractionDigits:0}).format((Number(minor)||0)/C.locale.moneyDivisor);
const dayKey = d => d ? new Intl.DateTimeFormat('en-CA',{timeZone:C.locale.timezone}).format(new Date(d)) : '';
const fmtTime = d => d ? new Intl.DateTimeFormat('en-IN',{timeZone:C.locale.timezone,hour:'2-digit',minute:'2-digit',hour12:false}).format(new Date(d)) : '';
const fmtDate = d => d ? new Intl.DateTimeFormat('en-IN',{timeZone:C.locale.timezone,day:'numeric',month:'short',year:'numeric'}).format(new Date(d)) : '';
const fmtWhen = d => !d ? '—' : dayKey(d)===dayKey(new Date()) ? fmtTime(d) : fmtDate(d)+' · '+fmtTime(d);
const getPath = (o,p) => (p||[]).reduce((a,k)=> (a && typeof a==='object') ? a[k] : undefined, o);
const icon = (p,s=16) => `<svg aria-hidden="true" width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${p}</svg>`;
const LABEL = {paid:'Paid',refunded:'Refunded',part_paid:'Part-paid',pending:'Pending',failed:'Failed'};
const chip = (s,text,cls) => `<span class="chip s-${esc(cls||s)}">${esc(text||LABEL[s]||s)}</span>`;
const kindLabel = k => (C.kindLabels||{})[String(k||'').toLowerCase()] || k || '';
const toRupees = p => p==null||p==='' ? '' : String((Number(p)||0)/C.locale.moneyDivisor);
const toMinor = v => String(v).trim()==='' ? null : Math.round(parseFloat(v)*C.locale.moneyDivisor);
const lines = v => String(v||'').split('\n').map(s=>s.trim()).filter(Boolean);
const checkoutLink = slug => C.brand.checkoutUrl.replace(/\/$/,'') + C.brand.checkoutPath.replace('{slug}', encodeURIComponent(slug||''));
function toast(msg){const t=document.createElement('div');t.className='toast';t.setAttribute('role','status');t.textContent=msg;document.body.appendChild(t);setTimeout(()=>t.remove(),3200);}
function mapRow(row, cols){const o={_raw:row};for(const k in cols){o[k]=row[cols[k]];}return o;}
function downloadCsv(name, rows){
  const cell=v=>{let s=String(v??'');if(/^[=+\-@]/.test(s)) s="'"+s;return '"'+s.replace(/"/g,'""')+'"';};
  const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([rows.map(r=>r.map(cell).join(',')).join('\n')],{type:'text/csv'}));a.download=name;a.click();
}
async function copy(text){try{await navigator.clipboard.writeText(text);toast('Copied');}catch{prompt('Copy this:',text);}}

/* ================= state ================= */
const S = { range:C.ui.defaultRange||'today', q:'', txFilter:'all', reviewFilter:'all', msgFilter:'open', view:'dashboard',
  tx:[], orders:[], downloads:[], items:[], refunds:[], products:[], reviews:[], messages:[], subs:[], offer:null, spend:[],
  user:null, error:'', loading:false, lastLoad:null };
let sb = null;

/* ================= normalise ================= */
function isBump(t){return (C.bumpKinds||[]).includes(String(t.kind||'').toLowerCase()) || (C.bumpProductNames||[]).some(w=>String(t.product||'').toLowerCase().includes(w.toLowerCase()));}
function normTx(t){
  const st=C.statusMap.transactions[String(t.status||'').toLowerCase()]||String(t.status||'pending').toLowerCase();
  const base=t._raw ? t._raw[C.tracking.sourceColumn] : t.raw;
  const src=String(getPath(base,C.tracking.sourcePath)||'');
  const camp=String(getPath(base,C.tracking.campaignPath)||'');
  return Object.assign(t,{st,when:t.paidAt||t.createdAt,bump:isBump(t),source:src,campaign:camp,meta:(C.meta.matchSources||[]).includes(src.toLowerCase())});
}
function normOrder(o){
  let st=C.statusMap.orders[String(o.status||'').toLowerCase()]||String(o.status||'pending').toLowerCase();
  if(st==='paid' && Number(o.paid)>0 && Number(o.paid)<Number(o.total)) st='part_paid';
  return Object.assign(o,{st,due:Math.max(0,(Number(o.total)||0)-(Number(o.paid)||0))});
}
/* Order items: main product + optional add-on, each with its own delivery status.
   Before the 20261223 migration there is no fulfillment column: delivered = a download link exists. */
function normItem(i){
  const st=String(i.status||'active').toLowerCase();
  let f=i.fulfillment==null?null:String(i.fulfillment).toLowerCase();
  if(f==null) f=S.downloads.some(d=>String(d.orderId)===String(i.orderId)&&String(d.productId)===String(i.productId))?'delivered':'pending';
  return Object.assign(i,{st,ful:st==='refunded'?'refunded':f,price:Number(i.price)||0,bump:String(i.kind).toLowerCase()==='bump'});
}
function attachItems(){
  const live=new Set(S.orders.map(o=>String(o.id)));          // orders are already live-only
  S.items=S.items.filter(i=>live.has(String(i.orderId))).map(normItem);
  S.refunds=S.refunds.filter(r=>!r.orderId||live.has(String(r.orderId)));
  const by={}; S.items.forEach(i=>{(by[i.orderId]=by[i.orderId]||[]).push(i);});
  S.orders.forEach(o=>{o.items=(by[o.id]||[]).sort((a,b)=>(a.bump?1:0)-(b.bump?1:0));});
  const ob={}; S.orders.forEach(o=>ob[o.id]=o);
  S.tx.forEach(t=>{const o=ob[t.orderId]; t.items=o?o.items:[]; if(t.items.some(i=>i.bump)) t.withAddon=true;});
}
const fulChip=i=>i.ful==='delivered'?chip('paid','Delivered'):i.ful==='failed'?chip('failed','Not delivered'):i.ful==='refunded'?chip('refunded','Refunded'):chip('pending','Pending');
function itemLines(o,{dl=null,price=true}={}){
  if(!o.items||!o.items.length) return '';
  return `<ul class="items">${o.items.map(i=>{
    const d=dl?dl.find(x=>String(x.productId)===String(i.productId)):null;
    return `<li><span>${esc(i.product)}${i.bump?' <span class="tag">Add-on</span>':''}</span>${price?`<span class="num sub">${money(i.price)}</span>`:''}${fulChip(i)}${i.ful==='failed'&&i.fulfillmentError?`<span class="sub" style="color:var(--bad)">${esc(i.fulfillmentError)}</span>`:''}${dl?`<span class="sub num">${d?`${+d.count||0} / ${+d.max||'∞'} downloads`:'no link'}</span>`:''}</li>`;}).join('')}</ul>`;
}
const EMPTY_OFFER={enabled:false,label:'',text:'',link_url:'',link_label:'',countdown_minutes:60};

/* ================= data: demo ================= */
function demoData(){
  const now=Date.now(),h=3600e3,d=24*h;
  const P=[['Meta Ads Launch Kit',49900,'Marketing','meta-ads-launch-kit'],['Mega AI Prompt Vault',39900,'AI Prompts','mega-ai-prompt-vault'],['Kids Worksheets Bundle',29900,'Kids Learning','kids-worksheets'],['Kids Stories Bundle',49900,'Kids Learning','kids-stories'],['Instagram Growth prompt book',39900,'AI Prompts','instagram-growth-prompts'],['Claude Media Buyer Pack',14900,'Marketing','claude-media-buyer-pack']];
  S.products=P.map((p,i)=>({id:'p'+i,name:p[0],slug:p[3],price_paise:p[1],mrp_paise:p[1]*2,deposit_paise:i===4?20000:null,currency:'INR',category:p[2],tagline:'',description:'',image:'',gallery:[],features:[],is_active:true,show_in_store:i!==5,featured:i<2,coming_soon:false,display_order:i,badge:i===0?'Best Seller':'',gst_note:'incl. GST',billing_period:'one-time',offer_badge:'',offer_ends_at:null,landing_url:'',external_checkout_url:'',thank_you_url:''}));
  const names=['Ravi K.','Ananya S.','Meena R.','Priya T.','Arjun M.','Sandeep V.','Kiran P.','Divya N.','Rahul J.','Sneha L.','Vikram D.','Lakshmi B.'];
  const tx=[];let n=418;
  const add=(ago,pi,status,method,src,extra={})=>{const nm=names[n%names.length];const amt=extra.amount??P[pi][1];tx.push({id:'t'+n,invoice:'PXS-2026-0'+n,orderId:'o'+n,productId:'p'+pi,product:P[pi][0],kind:extra.kind||(pi===5?'bump':'full'),customer:nm,email:nm.split(' ')[0].toLowerCase()+'@example.com',phone:'+91 98xxx xx'+(100+n%900),amount:amt,currency:'INR',gateway:'Razorpay',gatewayOrderId:'order_demo'+n,gatewayPaymentId:'pay_demo'+n,method,status,fee:Math.round(amt*0.02),tax:0,raw:{notes:{source:'prodxstore',utm_source:src,utm_campaign:src?'kit_launch_dec':''}},paidAt:new Date(now-ago).toISOString(),createdAt:new Date(now-ago).toISOString()});n--;};
  add(.4*h,0,'success','upi','facebook');add(.41*h,5,'success','upi','facebook');add(2*h,1,'success','card','instagram');add(5*h,2,'success','upi','');
  add(7*h,3,'success','upi','');add(10*h,4,'success','upi','',{amount:20000,kind:'deposit'});add(12*h,0,'refunded','card','facebook');add(13*h,1,'failed','upi','facebook');
  for(let i=1;i<28;i++){const pi=i%5;add(i*d+(i%7)*h,pi,i%9===0?'refunded':'success',i%3?'upi':'card',i%2?'facebook':'');}
  S.tx=tx.map(normTx);
  S.orders=tx.filter(t=>!t.bump).map(t=>normOrder({id:t.orderId,orderNo:t.invoice.replace('PXS','ORD'),productId:t.productId,product:t.product,customer:t.customer,email:t.email,phone:t.phone,plan:t.kind==='deposit'?'deposit':'full',total:t.kind==='deposit'?39900:t.amount,paid:t.status==='success'?t.amount:0,status:t.status==='success'?'paid':t.status==='refunded'?'refunded':'pending',emailStatus:t.status==='success'?(t.invoice.endsWith('15')?'failed':'sent'):'',emailError:t.invoice.endsWith('15')?'Mailbox full':'',emailSentAt:t.createdAt,createdAt:t.createdAt}));
  S.downloads=S.orders.filter(o=>o.st!=='pending'&&o.st!=='failed').map((o,i)=>({id:'d'+i,orderId:o.id,productId:o.productId,max:5,count:i%4===0?0:Math.min(5,1+i%5),expiresAt:new Date(new Date(o.createdAt).getTime()+7*d).toISOString(),lastAt:i%4===0?null:o.createdAt,createdAt:o.createdAt}));
  // Itemized orders (main product + Business Communication Template Kit add-on at 199)
  S.items=[]; S.refunds=[];
  S.orders.filter(o=>o.plan==='full').forEach((o,k)=>{
    const t=S.tx.find(x=>x.orderId===o.id);
    S.items.push({id:'i'+o.id,orderId:o.id,productId:o.productId,kind:'main',product:o.product,price:o.total,status:o.st==='refunded'?'refunded':'active',fulfillment:'delivered'});
    if(k%3===0&&o.st!=='pending'){
      const partial=k===3, refundedKit=k===6;
      S.items.push({id:'k'+o.id,orderId:o.id,productId:'kit',kind:'bump',product:'Business Communication Template Kit',price:19900,status:(o.st==='refunded'||refundedKit)?'refunded':'active',fulfillment:partial?'failed':'delivered',fulfillmentError:partial?'file_unavailable':null});
      o.total+=19900; o.paid+=o.st==='paid'?19900:0; if(t){t.amount+=19900;t.product=o.product+' + Template Kit';}
      if(partial) o.emailStatus='partial';
      if(refundedKit) S.refunds.push({id:'rf'+o.id,refundId:'rfnd_demo'+k,paymentId:t&&t.gatewayPaymentId,orderId:o.id,amount:19900,outcome:'item',itemId:'k'+o.id,createdAt:o.createdAt});
      if(!partial) S.downloads.push({id:'dk'+o.id,orderId:o.id,productId:'kit',max:5,count:k%2,expiresAt:new Date(new Date(o.createdAt).getTime()+7*d).toISOString(),lastAt:null,createdAt:o.createdAt});
    }
  });
  attachItems();
  S.reviews=[{id:'r1',product_id:'p0',customer_name:'Ravi K.',customer_email:'ravi@example.com',rating:5,body:'Sample review text for the demo.',status:'pending',is_featured:false,created_at:new Date(now-5*h).toISOString()},{id:'r2',product_id:'p1',customer_name:'Ananya S.',customer_email:'ananya@example.com',rating:4,body:'Another sample review for the demo.',status:'approved',is_featured:true,created_at:new Date(now-3*d).toISOString()}];
  S.messages=[{id:'m1',name:'Kiran P.',email:'kiran@example.com',topic:'Download link',message:'Sample message: my download link expired, can you resend?',resolved:false,created_at:new Date(now-3*h).toISOString()}];
  S.subs=[0,1,2,3].map(i=>({id:'s'+i,email:'reader'+(i+1)+'@example.com',created_at:new Date(now-i*2*d).toISOString()}));
  S.offer={enabled:true,label:'Launch offer',text:'Meta Ads Launch Kit at ₹499 for today only',link_url:'https://prodxstore.com',link_label:'Grab it',countdown_minutes:60};
  S.spend=[0,1,2,3,4,5,6].map(i=>({date:dayKey(now-i*d),spend:[1180,900,1050,760,1200,980,1100][i]*C.locale.moneyDivisor,reported:[9,6,7,4,8,5,7][i]}));
}

/* ================= data: live ================= */
async function loadLive(){
  const lim=C.ui.rowsLimit||2000, env=C.paymentEnv;
  const withEnv=q=>(env&&env.column)?q.eq(env.column,env.value):q;
  const jobs={
    tx: withEnv(sb.from(T.transactions.name).select('*')).order(T.transactions.columns.createdAt,{ascending:false}).limit(lim),
    orders: withEnv(sb.from(T.orders.name).select('*')).order(T.orders.columns.createdAt,{ascending:false}).limit(lim),
    products: sb.from(T.products.name).select('*').order('display_order').order('created_at'),
  };
  if(T.orderItems) jobs.items=sb.from(T.orderItems.name).select('*').order(T.orderItems.columns.createdAt,{ascending:false}).limit(lim*2);
  if(T.refunds) jobs.refunds=withEnv(sb.from(T.refunds.name).select('*')).order(T.refunds.columns.createdAt,{ascending:false}).limit(lim);
  if(C.sections.tracking) jobs.downloads=sb.from(T.downloads.name).select('*').order(T.downloads.columns.createdAt,{ascending:false}).limit(lim);
  if(C.sections.reviews) jobs.reviews=sb.rpc(T.reviews.adminListRpc);
  if(C.sections.messages) jobs.messages=sb.from(T.messages.name).select('*').order('created_at',{ascending:false}).limit(500);
  if(C.sections.subscribers) jobs.subs=sb.from(T.subscribers.name).select('*').order('created_at',{ascending:false}).limit(5000);
  if(C.sections.offer) jobs.offer=sb.from(T.settings.name).select('value').eq('key',T.settings.offerKey).maybeSingle();
  if(C.meta.enabled&&C.meta.spendSource==='table') jobs.spend=sb.from(C.meta.spendTable).select('*').order('date',{ascending:false}).limit(400);
  const keys=Object.keys(jobs), res=await Promise.all(Object.values(jobs)), R={};
  const problems=[];
  keys.forEach((k,i)=>{ if(res[i].error) problems.push(k+': '+res[i].error.message); R[k]=res[i].data; });
  if(R.tx===undefined||res[0].error) throw new Error(problems.join(' · '));
  S.tx=(R.tx||[]).map(r=>normTx(mapRow(r,T.transactions.columns)));
  S.orders=(R.orders||[]).map(r=>normOrder(mapRow(r,T.orders.columns)));
  S.products=R.products||[];
  S.downloads=(R.downloads||[]).map(r=>mapRow(r,T.downloads.columns));
  S.items=T.orderItems?(R.items||[]).map(r=>mapRow(r,T.orderItems.columns)):[];
  S.refunds=T.refunds?(R.refunds||[]).map(r=>mapRow(r,T.refunds.columns)):[];
  attachItems();
  S.reviews=R.reviews||[]; S.messages=R.messages||[]; S.subs=R.subs||[];
  S.offer=Object.assign({},EMPTY_OFFER,(R.offer&&R.offer.value)||{});
  S.spend = C.meta.spendSource==='table'
    ? (R.spend||[]).map(r=>({date:String(r.date).slice(0,10),spend:Number(r.spend_paise)||0,reported:Number(r.reported_purchases)||0}))
    : (C.meta.entries||[]).map(e=>({date:e.date,spend:(Number(e.spend)||0)*C.locale.moneyDivisor,reported:Number(e.reported)||0}));
  if(problems.length) S.error='Some sections could not load — '+problems.join(' · ');
}
async function load(){
  S.loading=true; S.error='';
  try{ if(DEMO) demoData(); else await loadLive(); S.lastLoad=new Date(); }
  catch(e){ S.error=e.message||String(e); }
  S.loading=false; render();
}
/* write helper: live → Supabase, demo → local only */
async function write(fn, demoApply, okMsg){
  if(DEMO){ demoApply&&demoApply(); render(); toast('Demo mode — not saved'); return true; }
  const {error}=await fn();
  if(error){ toast('Failed: '+error.message); return false; }
  toast(okMsg||'Saved'); await load(); return true;
}

/* ================= range & search ================= */
function inRange(d){
  if(S.range==='all') return true;
  const days={today:1,'7d':7,'30d':30}[S.range]||1;
  const k=dayKey(d); if(!k) return false;
  return k>=dayKey(Date.now()-(days-1)*864e5);
}
const rangeLabel=()=>({today:'Today','7d':'Last 7 days','30d':'Last 30 days',all:'All time'}[S.range]);
function search(list,fields){const q=S.q.trim().toLowerCase();if(!q) return list;return list.filter(x=>fields.some(f=>String(typeof f==='function'?f(x):x[f]??'').toLowerCase().includes(q)));}
const productName = id => (S.products.find(p=>p.id===id)||{}).name || '—';

/* ================= layout ================= */
const NAV=[
 ['dashboard','Dashboard','<path d="M3 12h4l3-8 4 16 3-8h4"/>'],
 ['sales','Sales','<path d="M4 6h16M4 12h16M4 18h10"/>'],
 ['orders','Orders','<path d="M6 3h9l4 4v14H6z"/><path d="M9 12h7M9 16h5"/>'],
 ['tracking','Delivery tracking','<path d="M12 3v12M7 10l5 5 5-5M4 21h16"/>'],
 ['products','Products','<path d="M4 7l8-4 8 4v10l-8 4-8-4z"/><path d="M4 7l8 4 8-4M12 11v10"/>'],
 ['customers','Customers','<circle cx="12" cy="8" r="4"/><path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6"/>'],
 ['ads','Ad spend','<path d="M4 16l4-4 4 4 8-8"/><path d="M14 8h6v6"/>'],
 ['reviews','Reviews','<path d="M12 3l2.6 5.6 6 .7-4.5 4.1 1.2 6L12 16.5 6.7 19.4l1.2-6L3.4 9.3l6-.7z"/>'],
 ['messages','Messages','<path d="M4 5h16v11H8l-4 4z"/>'],
 ['subscribers','Subscribers','<path d="M4 6h16v12H4z"/><path d="M4 7l8 6 8-6"/>'],
 ['offer','Offer banner','<path d="M3 11l14-6v14L3 13z"/><path d="M7 13v5h3"/>'],
 ['settings','Settings','<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M4.9 19.1L7 17M17 7l2.1-2.1"/>']
];
const enabledNav=()=>NAV.filter(n=>C.sections[n[0]]!==false&&(n[0]!=='ads'||C.meta.enabled));

function shell(inner){
  const badge={
    messages:S.messages.filter(m=>!m.resolved).length,
    reviews:S.reviews.filter(r=>r.status==='pending').length,
    tracking:S.orders.filter(o=>String(o.emailStatus||'').toLowerCase()==='failed'||(o.items||[]).some(i=>i.st==='active'&&i.ful==='failed')).length
  };
  const tone={messages:'info',reviews:'info',tracking:'warn'};
  return `<div class="shell"><aside class="side">
  <div class="brand"><span class="logo">${esc(C.brand.initials||C.brand.name.slice(0,2).toUpperCase())}</span><div><div style="font-weight:600;font-size:15px">${esc(C.brand.name)}</div><div class="muted" style="font-size:12px">${esc(C.brand.adminDomain)}</div></div></div>
  <nav class="nav" aria-label="Admin">${enabledNav().map(n=>`<a href="#/${n[0]}" ${S.view===n[0]?'aria-current="page"':''}><span class="l">${icon(n[2])}${n[1]}</span>${badge[n[0]]?`<span class="pill num" style="color:var(--${tone[n[0]]});background:var(--${tone[n[0]]}-bg)">${badge[n[0]]}</span>`:''}</a>`).join('')}</nav>
  <div class="side-foot"><span><span class="dot" style="${DEMO?'background:var(--warn)':''}"></span>${DEMO?'Demo mode':'Live · Supabase'}</span>
  <span><span class="dot"></span>${esc(C.brand.checkoutUrl.replace(/^https?:\/\//,''))}</span>
  ${S.user?`<span style="word-break:break-all">${esc(S.user.email)}</span><button class="btn ghost sm" data-act="logout" style="align-self:flex-start">Sign out</button>`:''}</div>
  </aside><main class="main">${inner}</main></div>`;
}
function topbar(title,{range=true,searchPh='Invoice, email, phone or name',extra=''}={}){
  return `<div class="top"><div style="display:flex;align-items:baseline;gap:12px;flex-wrap:wrap"><h1>${esc(title)}</h1><span class="muted">${S.lastLoad?'Updated '+fmtTime(S.lastLoad):''}</span>${DEMO?'<span class="chip" style="border:1px dashed var(--rule-2);color:var(--ink-3)">SAMPLE DATA</span>':''}</div>
  <div class="tools">${range?`<div class="seg" role="group" aria-label="Date range">${['today','7d','30d','all'].map(r=>`<button data-range="${r}" aria-pressed="${S.range===r}">${{today:'Today','7d':'7 days','30d':'30 days',all:'All'}[r]}</button>`).join('')}</div>`:''}
  ${searchPh?`<label class="search">${icon('<circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/>',15)}<span class="hidden">Search</span><input id="q" type="search" placeholder="${esc(searchPh)}" value="${esc(S.q)}"></label>`:''}
  <button class="btn ghost" data-act="reload" aria-label="Refresh">${icon('<path d="M21 12a9 9 0 1 1-3-6.7L21 8"/><path d="M21 3v5h-5"/>',15)}</button>${extra}</div></div>
  ${S.error?`<div class="banner bad"><strong>Problem loading data:</strong> ${esc(S.error)}</div>`:''}`;
}
const section=(title,body,right='',sub='')=>`<section class="card"><div class="thead"><div><h2>${esc(title)}</h2>${sub?`<div class="sub">${sub}</div>`:''}</div>${right}</div>${body}</section>`;
const table=(head,rows,empty)=>rows.length?`<div class="scroll"><table><thead><tr>${head.map(h=>`<th scope="col" class="${h[2]||''}" style="width:${h[1]}%">${esc(h[0])}</th>`).join('')}</tr></thead><tbody>${rows.join('')}</tbody></table></div>`:`<div class="empty">${esc(empty)}</div>`;

/* ================= Dashboard ================= */
function metaStats(){
  const spend=S.spend.filter(s=>inRange(s.date+'T12:00:00+05:30'));
  const sp=spend.reduce((a,s)=>a+s.spend,0),rep=spend.reduce((a,s)=>a+s.reported,0);
  const matched=S.tx.filter(t=>inRange(t.when)&&t.st==='paid'&&t.meta);
  const rev=matched.reduce((a,t)=>a+(+t.amount||0),0);
  return {sp,rep,sales:matched.filter(t=>!t.bump).length,rev,roas:sp?rev/sp:0,hasSpend:spend.length>0};
}
function metaCard(m){
  if(!m.hasSpend) return `<section class="card pad dark" style="flex:2 1 300px;min-width:0;display:flex;flex-direction:column;gap:12px"><p class="eyebrow">Real vs reported · Meta Ads</p><p class="muted" style="margin:0;line-height:1.5">No ad spend entered for this period. Add each day's spend and Meta-reported purchases in <span class="mono">config.js → meta.entries</span>.</p><p style="margin:0;font-size:13px">Paid sales from Meta links: <strong class="num">${m.sales}</strong> · ${money(m.rev)}</p></section>`;
  const pct=m.rep?Math.min(100,m.sales/m.rep*100):0;
  return `<section class="card pad dark" style="flex:2 1 300px;min-width:0;display:flex;flex-direction:column;gap:18px" aria-label="Real versus reported">
  <div><p class="eyebrow">Real vs reported · Meta Ads</p><p class="muted" style="margin:6px 0 0;line-height:1.5">Purchases Meta says it drove, checked against payments that actually landed.</p></div>
  <div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px"><div class="tile"><div class="muted" style="font-size:12px">Meta reported</div><div class="num" style="font-size:32px;font-weight:600">${m.rep}</div></div><div class="tile" style="box-shadow:inset 0 0 0 1px var(--accent-soft)"><div class="muted" style="font-size:12px">Payments confirmed</div><div class="num" style="font-size:32px;font-weight:600;color:var(--accent-soft)">${m.sales}</div></div></div>
  <div><div style="display:flex;height:8px;border-radius:4px;overflow:hidden;background:rgba(246,244,238,.12)"><span style="width:${pct}%;background:var(--accent-soft)"></span></div><p class="muted" style="margin:6px 0 0;font-size:13px">${m.rep>m.sales?`${m.rep-m.sales} of ${m.rep} have no matching payment. Check Pixel events before raising budget.`:'Reported purchases match real payments.'}</p></div>
  <dl class="num" style="margin:0;display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;font-size:12px;border-top:1px solid rgba(246,244,238,.12);padding-top:14px">
  <div><dt class="muted">Spend</dt><dd style="margin:2px 0 0;font-size:15px;font-weight:600">${money(m.sp)}</dd></div><div><dt class="muted">Matched sales</dt><dd style="margin:2px 0 0;font-size:15px;font-weight:600">${money(m.rev)}</dd></div><div><dt class="muted">Real ROAS</dt><dd style="margin:2px 0 0;font-size:15px;font-weight:600;${m.roas<1?'color:#FCA5A5':''}">${m.roas.toFixed(2)}×</dd></div></dl></section>`;
}
function viewDashboard(){
  const tx=S.tx.filter(t=>inRange(t.when)), paid=tx.filter(t=>t.st==='paid');
  // Part refunds (one add-on, or an amount sent for review) leave the payment paid: count them here.
  const partRef=S.refunds.filter(r=>r.outcome!=='full'&&inRange(r.createdAt)).reduce((a,r)=>a+(+r.amount||0),0);
  const collected=paid.reduce((a,t)=>a+(+t.amount||0),0)-partRef, refunded=tx.filter(t=>t.st==='refunded').reduce((a,t)=>a+(+t.amount||0),0)+partRef;
  const main=paid.filter(t=>!t.bump), bumps=paid.filter(t=>t.bump);
  // Add-ons: itemized orders (one payment for main + add-on) and older separate bump payments.
  const withAddon=main.filter(t=>t.withAddon);
  const addonItems=withAddon.flatMap(t=>t.items.filter(i=>i.bump&&i.st==='active'));
  const addonRev=addonItems.reduce((a,i)=>a+i.price,0)+bumps.reduce((a,t)=>a+(+t.amount||0),0);
  const addonOrders=withAddon.length+bumps.length, attach=main.length?addonOrders/main.length:0, aov=main.length?collected/main.length:0;
  // By product: split one payment into its items when the items add up to it.
  const byP={}; paid.forEach(t=>{
    const its=t.items||[];  // refunded items are already taken off "Collected" above
    if(its.length>1&&its.reduce((a,i)=>a+i.price,0)===+t.amount) its.filter(i=>i.st==='active').forEach(i=>{byP[i.product]=(byP[i.product]||0)+i.price;});
    else {const k=t.product||'—';byP[k]=(byP[k]||0)+(+t.amount||0);}
  });
  const rows=Object.entries(byP).sort((a,b)=>b[1]-a[1]), max=rows[0]?rows[0][1]:1;
  const bySrc={}; paid.forEach(t=>{const k=t.source||'direct / unknown';bySrc[k]=(bySrc[k]||0)+1;});
  const due=S.orders.filter(o=>o.st==='part_paid').reduce((a,o)=>a+o.due,0);
  const failedMail=S.orders.filter(o=>String(o.emailStatus||'').toLowerCase()==='failed').length;
  const undelivered=S.items.filter(i=>i.st==='active'&&i.ful==='failed').length;
  const review=S.refunds.filter(r=>r.outcome==='review').length;
  const todo=[
    failedMail&&`<a href="#/tracking">${failedMail} delivery email${failedMail>1?'s':''} failed</a>`,
    undelivered&&`<a href="#/tracking">${undelivered} purchased item${undelivered>1?'s':''} not delivered</a>`,
    review&&`<a href="#/orders">${review} refund${review>1?'s':''} to review</a>`,
    S.reviews.filter(r=>r.status==='pending').length&&`<a href="#/reviews">${S.reviews.filter(r=>r.status==='pending').length} review(s) waiting for approval</a>`,
    S.messages.filter(m=>!m.resolved).length&&`<a href="#/messages">${S.messages.filter(m=>!m.resolved).length} open message(s)</a>`
  ].filter(Boolean);
  return topbar(rangeLabel()) + (todo.length?`<div class="banner warn" style="display:flex;flex-wrap:wrap;gap:6px 18px"><strong>To do:</strong> ${todo.join('')}</div>`:'') + `
  <div class="row"><section class="card pad" style="flex:3 1 420px;min-width:0;display:flex;flex-direction:column;gap:20px" aria-label="Money in">
  <div style="display:flex;flex-wrap:wrap;justify-content:space-between;gap:16px;align-items:flex-end"><div><p class="eyebrow">Collected · ${esc(rangeLabel())}</p><p class="hero num">${money(collected)}</p></div>
  <dl class="stats num"><div><dt>Sales</dt><dd>${main.length}</dd></div><div><dt>Avg order value</dt><dd>${money(aov)}</dd></div><div><dt>Refunded</dt><dd style="color:var(--warn)">${money(refunded)}</dd></div><div><dt>Balance due</dt><dd>${money(due)}</dd></div></dl></div>
  <dl class="addon num" aria-label="Add-on performance"><div><dt>Add-on orders</dt><dd>${addonOrders} <span class="muted" style="font-size:13px;font-weight:500">of ${main.length}</span></dd></div><div><dt>Attachment rate</dt><dd>${main.length?Math.round(attach*100)+'%':'—'}</dd></div><div><dt>Add-on revenue</dt><dd>${money(addonRev)}</dd></div></dl>
  <div class="row" style="gap:28px"><div style="flex:2 1 280px;min-width:0"><p style="margin:0 0 10px;font-size:13px;font-weight:600;color:var(--ink-2)">By product</p>
  ${rows.length?`<div class="bars">${rows.map(([p,v])=>`<div><div>${esc(p)}</div><div class="bar" style="width:${Math.max(4,v/max*100)}%;${p===rows[0][0]?'background:var(--accent)':''}"></div></div><span class="num r" style="font-weight:600">${money(v)}</span>`).join('')}</div>`:`<p class="muted" style="margin:0">No paid sales in this period yet.</p>`}</div>
  <div style="flex:1 1 160px;min-width:0"><p style="margin:0 0 10px;font-size:13px;font-weight:600;color:var(--ink-2)">Where buyers came from</p>${Object.keys(bySrc).length?`<dl class="kv" style="grid-template-columns:minmax(0,1fr) auto">${Object.entries(bySrc).sort((a,b)=>b[1]-a[1]).map(([k,v])=>`<dt>${esc(k)}</dt><dd class="num r" style="font-weight:600">${v}</dd>`).join('')}</dl>`:'<p class="muted" style="margin:0">—</p>'}</div></div>
  </section>${C.meta.enabled?metaCard(metaStats()):''}</div>
  ${txTable(tx.slice(0,10),'Latest payments',`<a class="btn ghost sm" href="#/sales">View all</a>`)}`;
}

/* ================= Sales ================= */
function txTable(list,title,right=''){
  return section(title, table([['Invoice',16],['Product',27],['Buyer',20],['Source',11],['Status',11],['Amount',15,'r']], list.map(t=>`<tr class="click" data-tx="${esc(t.id)}" tabindex="0">
  <th scope="row" style="font-weight:400"><div class="mono">${esc(t.invoice||'—')}</div><div class="sub">${esc(fmtWhen(t.when))}</div></th>
  <td><div>${esc(t.product)}</div><div class="sub">${t.bump?'<span style="color:var(--accent);font-weight:500">Order bump</span>':t.withAddon?`<span style="color:var(--accent);font-weight:500">With add-on</span> · ${t.items.length} items`:esc(kindLabel(t.kind))}</div></td>
  <td><div>${esc(t.customer||'—')}</div><div class="sub">${esc(t.email||t.phone||'')}</div></td>
  <td><div style="font-size:13px">${esc(t.source||'—')}</div><div class="sub" style="text-transform:uppercase">${esc(t.method||'')}</div></td>
  <td>${chip(t.st)}</td>
  <td class="r num" style="font-weight:600;${t.st==='refunded'||t.st==='failed'?'color:var(--ink-3);text-decoration:line-through':''}">${money(t.amount,t.currency)}</td></tr>`),'No payments here yet.'), right);
}
function viewSales(){
  let tx=S.tx.filter(t=>inRange(t.when)); if(!C.ui.showFailedPayments) tx=tx.filter(t=>t.st!=='failed');
  const counts={all:tx.length}; tx.forEach(t=>counts[t.st]=(counts[t.st]||0)+1);
  let list=S.txFilter==='all'?tx:tx.filter(t=>t.st===S.txFilter);
  list=search(list,['invoice','email','phone','customer','product','gatewayPaymentId','source']);
  const f=['all','paid','refunded','failed','pending'].filter(k=>k==='all'||counts[k]);
  return topbar('Sales',{extra:`<button class="btn" data-act="csv-sales">${icon('<path d="M12 3v12M7 10l5 5 5-5M4 21h16"/>',15)}Export CSV</button>`}) +
  txTable(list,`${rangeLabel()} · ${list.length} payments`,`<div class="filters">${f.map(k=>`<button data-txf="${k}" aria-pressed="${S.txFilter===k}">${k==='all'?'All':LABEL[k]} <span class="num">${counts[k]||0}</span></button>`).join('')}</div>`);
}

/* ================= Orders ================= */
function viewOrders(){
  const list=search(S.orders.filter(o=>inRange(o.createdAt)),['orderNo','email','phone','customer','product']);
  return topbar('Orders') + section(`${list.length} orders · ${rangeLabel()}`, table([['Order',16],['Product',26],['Buyer',20],['Status',13],['Delivery email',11],['Paid / total',14,'r']], list.map(o=>`<tr>
  <th scope="row" style="font-weight:400"><div class="mono">${esc(o.orderNo||'—')}</div><div class="sub">${esc(fmtWhen(o.createdAt))}</div></th>
  <td>${o.items&&o.items.length>1?itemLines(o):`${esc(o.product)}<div class="sub">${esc(kindLabel(o.plan))}</div>`}${refundLines(o)}</td><td>${esc(o.customer||'—')}<div class="sub">${esc(o.email||o.phone||'')}</div></td>
  <td>${chip(o.st)}${o.due?`<div class="sub num">${money(o.due)} due</div>`:''}</td>
  <td>${mailChip(o)}</td><td class="r num"><strong>${money(o.paid)}</strong><div class="sub">of ${money(o.total)}</div></td></tr>`),'No orders in this period.'));
}
function mailChip(o){const s=String(o.emailStatus||'').toLowerCase();return s==='failed'?chip('failed','Failed'):s==='sent'||s==='delivered'?chip('paid','Sent'):s==='partial'?chip('pending','Partial'):s?chip('pending',o.emailStatus):'<span class="sub">—</span>';}
function refundLines(o){
  const rs=S.refunds.filter(r=>String(r.orderId)===String(o.id)); if(!rs.length) return '';
  const name=r=>{const i=(o.items||[]).find(x=>String(x.id)===String(r.itemId));return r.outcome==='full'?'Full refund':r.outcome==='item'?'Refunded: '+(i?i.product:'add-on'):'Refund to review';};
  return rs.map(r=>`<div class="sub" style="color:${r.outcome==='review'?'var(--bad)':'var(--warn)'}">${esc(name(r))} · ${money(r.amount)} · ${esc(fmtDate(r.createdAt))}</div>`).join('');
}

/* ================= Delivery tracking ================= */
function viewTracking(){
  const dl={}; S.downloads.forEach(d=>{(dl[d.orderId]=dl[d.orderId]||[]).push(d);});
  let list=S.orders.filter(o=>inRange(o.createdAt)&&(o.st==='paid'||o.st==='part_paid'));
  list=search(list,['orderNo','email','phone','customer','product']);
  const failed=list.filter(o=>String(o.emailStatus||'').toLowerCase()==='failed').length;
  const never=list.filter(o=>!(dl[o.id]||[]).some(d=>+d.count>0)).length;
  const notDelivered=list.reduce((a,o)=>a+(o.items||[]).filter(i=>i.st==='active'&&i.ful!=='delivered').length,0);
  const canResend=!!C.actions.resendEmailEndpoint&&!DEMO;
  return topbar('Delivery tracking') + `<div class="row">
  <section class="card pad" style="flex:1 1 200px"><p class="eyebrow">Paid orders</p><p class="num" style="font-size:28px;font-weight:600;margin:6px 0 0">${list.length}</p></section>
  <section class="card pad" style="flex:1 1 200px"><p class="eyebrow">Email failed</p><p class="num" style="font-size:28px;font-weight:600;margin:6px 0 0;${failed?'color:var(--bad)':''}">${failed}</p></section>
  <section class="card pad" style="flex:1 1 200px"><p class="eyebrow">Items not delivered</p><p class="num" style="font-size:28px;font-weight:600;margin:6px 0 0;${notDelivered?'color:var(--bad)':''}">${notDelivered}</p></section>
  <section class="card pad" style="flex:1 1 200px"><p class="eyebrow">Not downloaded yet</p><p class="num" style="font-size:28px;font-weight:600;margin:6px 0 0">${never}</p></section></div>` +
  section('Did every buyer get their product?', table([['Order',15],['Buyer',22],['Product',22],['Email',13],['Downloads',15],['Link expires',13]], list.map(o=>{
    const ds=dl[o.id]||[]; const used=ds.reduce((a,d)=>a+(+d.count||0),0), max=ds.reduce((a,d)=>a+(+d.max||0),0);
    const exp=ds.map(d=>d.expiresAt).filter(Boolean).sort().pop(); const expired=exp&&new Date(exp)<new Date();
    return `<tr><th scope="row" style="font-weight:400"><div class="mono">${esc(o.orderNo||'—')}</div><div class="sub">${esc(fmtWhen(o.createdAt))}</div></th>
    <td>${esc(o.customer||'—')}<div class="sub">${esc(o.email||o.phone||'')}</div></td><td>${o.items&&o.items.length>1?itemLines(o,{dl:ds,price:false}):esc(o.product)}</td>
    <td>${mailChip(o)}${o.emailError?`<div class="sub" style="color:var(--bad)">${esc(o.emailError)}</div>`:''}${['failed','partial',''].includes(String(o.emailStatus||'').toLowerCase())?`<div style="margin-top:6px"><button class="btn ghost sm" data-resend="${esc(o.id)}" ${canResend?'':'disabled title="Set actions.resendEmailEndpoint in config.js"'}>Resend</button></div>`:''}</td>
    <td>${ds.length?`<span class="num">${used} / ${max||'∞'}</span><div class="prog"><span style="width:${max?Math.min(100,used/max*100):0}%"></span></div>${ds[0].lastAt?`<div class="sub">last ${esc(fmtWhen(ds[0].lastAt))}</div>`:'<div class="sub">never opened</div>'}`:'<span class="sub">no link</span>'}</td>
    <td>${exp?`<span style="${expired?'color:var(--bad);font-weight:600':''}">${esc(fmtDate(exp))}</span>${expired?'<div class="sub">expired</div>':''}`:'—'}</td></tr>`;}),'No paid orders in this period.'), '', 'Delivery email status and download-link usage for each paid order.');
}

/* ================= Products ================= */
function viewProducts(){
  const sold={}; S.tx.filter(t=>t.st==='paid').forEach(t=>{const k=t.productId||t.product;sold[k]=sold[k]||{n:0,v:0};sold[k].n++;sold[k].v+=+t.amount||0;});
  const list=search(S.products,['name','category','slug']);
  return topbar('Products',{range:false,searchPh:'Product name or slug',extra:`<button class="btn" data-act="new-product">${icon('<path d="M12 5v14M5 12h14"/>',14)}New product</button>`}) +
  section(`${S.products.length} products`, table([['Product',34],['Price',13,'r'],['Status',15],['Sales',9,'r'],['Revenue',13,'r'],['',16,'r']], list.map(p=>{
    const s=sold[p.id]||sold[p.name]||{n:0,v:0};
    const status=!p.is_active?chip('failed','Off'):p.coming_soon?chip('pending','Coming soon'):p.show_in_store===false?chip('pending','Hidden in store'):chip('paid','Selling');
    return `<tr><th scope="row" style="font-weight:500"><div style="display:flex;gap:12px;align-items:center">${p.image?`<img class="thumb" src="${esc(p.image)}" alt="">`:'<span class="thumb"></span>'}<div>${esc(p.name)}<div class="sub mono">${esc(p.slug)}</div><div class="sub">${esc(p.category||'')}${p.featured?' · Featured':''}</div></div></div></th>
    <td class="r num">${money(p.price_paise,p.currency)}${p.mrp_paise?`<div class="sub" style="text-decoration:line-through">${money(p.mrp_paise,p.currency)}</div>`:''}${p.deposit_paise?`<div class="sub">deposit ${money(p.deposit_paise,p.currency)}</div>`:''}</td>
    <td>${status}</td><td class="r num">${s.n}</td><td class="r num" style="font-weight:600">${money(s.v)}</td>
    <td class="r"><div style="display:flex;gap:6px;justify-content:flex-end;flex-wrap:wrap"><button class="btn ghost sm" data-copy="${esc(p.external_checkout_url||checkoutLink(p.slug))}">Copy buy link</button><button class="btn ghost sm" data-edit="${esc(p.id)}">Edit</button></div></td></tr>`;}),'No products yet — add your first one.'), '', `Buy links go to <span class="mono">${esc(C.brand.checkoutUrl.replace(/\/$/,'')+C.brand.checkoutPath)}</span>`);
}
function productForm(p){
  p=p||{};
  const cats=[...new Set([...(T.products.categories||[]),...S.products.map(x=>x.category).filter(Boolean)])];
  const v=k=>esc(p[k]??'');
  const local=iso=>iso?new Date(new Date(iso).getTime()-new Date().getTimezoneOffset()*6e4).toISOString().slice(0,16):'';
  const cb=(k,l,def)=>`<label><input type="checkbox" name="${k}" ${(p[k]??def)?'checked':''}> ${l}</label>`;
  return `<form class="form" id="pform"><div style="display:flex;justify-content:space-between;align-items:center"><h2 style="margin:0;font-size:18px">${p.id?'Edit product':'New product'}</h2><button type="button" class="btn ghost sm" data-close>Close</button></div>
  <label class="f">Name<input name="name" required value="${v('name')}"></label>
  <div class="row2"><label class="f">URL slug (buy link)<input name="slug" required value="${v('slug')}" pattern="[a-z0-9-]+"></label><label class="f">Category<input name="category" list="cats" value="${v('category')}"><datalist id="cats">${cats.map(c=>`<option value="${esc(c)}">`).join('')}</datalist></label></div>
  <label class="f">Tagline<input name="tagline" value="${v('tagline')}"></label>
  <label class="f">Description<textarea name="description" rows="3">${v('description')}</textarea></label>
  <label class="f">Cover image<div style="display:flex;gap:8px;align-items:center">${p.image?`<img class="thumb" src="${v('image')}" alt="" id="pimg">`:'<span class="thumb" id="pimg"></span>'}<input name="image" value="${v('image')}" placeholder="Image URL or upload"><label class="btn ghost sm" style="flex:none">Upload<input type="file" accept="image/*" hidden id="pupload"></label></div></label>
  <label class="f">Gallery images (one URL per line)<textarea name="gallery" rows="2">${esc((p.gallery||[]).join('\n'))}</textarea></label>
  <div class="row2"><label class="f">Price<input name="price" type="number" step="0.01" min="0" required value="${esc(toRupees(p.price_paise))}"></label><label class="f">Currency<select name="currency">${['INR','USD'].map(c=>`<option ${(p.currency||'INR')===c?'selected':''}>${c}</option>`).join('')}</select></label></div>
  <div class="row2"><label class="f">MRP (shown struck out)<input name="mrp" type="number" step="0.01" value="${esc(toRupees(p.mrp_paise))}"></label><label class="f">Deposit (blank = no part payment)<input name="deposit" type="number" step="0.01" value="${esc(toRupees(p.deposit_paise))}"></label></div>
  <div class="row2"><label class="f">Price note<input name="gst_note" value="${v('gst_note')}" placeholder="incl. GST"></label><label class="f">Billing<input name="billing_period" value="${esc(p.billing_period||'one-time')}"></label></div>
  <div class="row2"><label class="f">Card badge<input name="badge" value="${v('badge')}" placeholder="Best Seller"></label><label class="f">Sort order (smaller = first)<input name="display_order" type="number" value="${esc(p.display_order??0)}"></label></div>
  <div class="row2"><label class="f">Checkout offer badge<input name="offer_badge" value="${v('offer_badge')}"></label><label class="f">Offer ends<input name="offer_ends_at" type="datetime-local" value="${local(p.offer_ends_at)}"></label></div>
  <label class="f">Features (one per line)<textarea name="features" rows="4">${esc((p.features||[]).join('\n'))}</textarea></label>
  <label class="f">Landing page URL<input name="landing_url" value="${v('landing_url')}"></label>
  <label class="f">External checkout URL (blank = sell through ${esc(C.brand.checkoutUrl.replace(/^https?:\/\//,''))})<input name="external_checkout_url" value="${v('external_checkout_url')}"></label>
  <label class="f">After-payment page (download / thank-you)<input name="thank_you_url" value="${v('thank_you_url')}"></label>
  <div class="checks">${cb('is_active','Live',true)}${cb('show_in_store','Show on store',true)}${cb('featured','Featured',false)}${cb('coming_soon','Coming soon',false)}</div>
  <p class="err" id="perr"></p><div style="display:flex;gap:8px;justify-content:flex-end"><button type="button" class="btn ghost" data-close>Cancel</button><button class="btn" type="submit">Save product</button></div></form>`;
}
function openProduct(id){
  const p=id?S.products.find(x=>String(x.id)===String(id)):null;
  const el=openDrawer(productForm(p),'Product editor');
  const f=el.querySelector('#pform'), err=el.querySelector('#perr');
  if(!p) f.elements.name.addEventListener('input',()=>{f.elements.slug.value=f.elements.name.value.toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'').slice(0,70);});
  el.querySelector('#pupload').addEventListener('change',async e=>{
    const file=e.target.files[0]; if(!file) return;
    if(file.size>8*1024*1024){err.textContent='Image must be under 8 MB';return;}
    if(DEMO){err.textContent='Demo mode — uploads are off.';return;}
    err.textContent='Uploading…';
    const ext=(file.name.split('.').pop()||'jpg').toLowerCase().replace(/[^a-z0-9]/g,'');
    const path=`${Date.now()}-${Math.random().toString(36).slice(2,8)}.${ext}`;
    const {error}=await sb.storage.from(T.products.imageBucket).upload(path,file,{contentType:file.type});
    if(error){err.textContent='Upload failed: '+error.message;return;}
    f.elements.image.value=sb.storage.from(T.products.imageBucket).getPublicUrl(path).data.publicUrl; err.textContent='';
  });
  f.addEventListener('submit',async e=>{
    e.preventDefault(); const g=n=>f.elements[n];
    const row={name:g('name').value.trim(),slug:g('slug').value.trim().toLowerCase(),category:g('category').value.trim()||(T.products.categories||[])[0]||'General',
      tagline:g('tagline').value||null,description:g('description').value||null,image:g('image').value||null,gallery:lines(g('gallery').value),
      price_paise:toMinor(g('price').value)??0,currency:g('currency').value,mrp_paise:toMinor(g('mrp').value),deposit_paise:toMinor(g('deposit').value),
      gst_note:g('gst_note').value||null,billing_period:g('billing_period').value||'one-time',badge:g('badge').value||null,
      display_order:parseInt(g('display_order').value||'0',10),offer_badge:g('offer_badge').value||null,
      offer_ends_at:g('offer_ends_at').value?new Date(g('offer_ends_at').value).toISOString():null,features:lines(g('features').value),
      landing_url:g('landing_url').value||null,external_checkout_url:g('external_checkout_url').value||null,thank_you_url:g('thank_you_url').value||null,
      is_active:g('is_active').checked,show_in_store:g('show_in_store').checked,featured:g('featured').checked,coming_soon:g('coming_soon').checked,updated_at:new Date().toISOString()};
    if(!/^[a-z0-9-]+$/.test(row.slug)) return err.textContent='URL slug: lowercase letters, numbers and dashes only.';
    if(row.currency!=='INR'&&!row.external_checkout_url) return err.textContent='Razorpay checkout sells INR only — add an external checkout URL for USD products.';
    if(row.deposit_paise&&row.deposit_paise>=row.price_paise) return err.textContent='Deposit must be less than the price.';
    const ok=await write(()=>p?sb.from(T.products.name).update(row).eq('id',p.id):sb.from(T.products.name).insert(row),
      ()=>{ if(p) Object.assign(p,row); else S.products.push(Object.assign({id:'new'+Date.now()},row)); },'Product saved — live on the store');
    if(ok) el.remove();
  });
}

/* ================= Customers ================= */
function viewCustomers(){
  const by={}; S.tx.forEach(t=>{const k=(t.email||t.phone||t.customer||'').toLowerCase();if(!k) return;const c=by[k]=by[k]||{name:t.customer,email:t.email,phone:t.phone,n:0,v:0,last:t.when,products:new Set(),src:t.source};if(t.st==='paid'){c.n++;c.v+=+t.amount||0;c.products.add(t.product);}if(t.when>c.last) c.last=t.when;});
  const all=Object.values(by).filter(c=>c.n>0).sort((a,b)=>b.v-a.v), list=search(all,['name','email','phone']);
  const repeat=all.filter(c=>c.n>1).length;
  return topbar('Customers',{range:false,searchPh:'Name, email or phone',extra:`<button class="btn" data-act="csv-customers">Export CSV</button>`}) +
  section(`${all.length} paying customers · ${repeat} bought more than once`, table([['Customer',27],['Bought',37],['Orders',9,'r'],['Spent',13,'r'],['Last',14,'r']], list.map(c=>`<tr><th scope="row" style="font-weight:500">${esc(c.name||'—')}<div class="sub">${esc(c.email||'')}${c.phone?' · '+esc(c.phone):''}</div></th><td class="muted">${esc([...c.products].join(', '))}</td><td class="r num">${c.n}</td><td class="r num" style="font-weight:600">${money(c.v)}</td><td class="r sub">${esc(fmtDate(c.last))}</td></tr>`),'No paying customers yet.'));
}

/* ================= Ads ================= */
function viewAds(){
  const days=S.spend.filter(s=>inRange(s.date+'T12:00:00+05:30')).sort((a,b)=>b.date.localeCompare(a.date));
  const camp={}; S.tx.filter(t=>inRange(t.when)&&t.st==='paid'&&t.meta).forEach(t=>{const k=t.campaign||'(no campaign tag)';camp[k]=camp[k]||{n:0,v:0};if(!t.bump) camp[k].n++;camp[k].v+=+t.amount||0;});
  return topbar('Ad spend',{searchPh:''}) + `<div class="row">${metaCard(metaStats())}<section class="card pad" style="flex:3 1 420px;min-width:0;display:flex;flex-direction:column;gap:10px"><p class="eyebrow">Sales by campaign</p>
  ${Object.keys(camp).length?`<dl class="kv" style="grid-template-columns:minmax(0,1fr) auto auto">${Object.entries(camp).sort((a,b)=>b[1].v-a[1].v).map(([k,v])=>`<dt>${esc(k)}</dt><dd class="num r">${v.n} sales</dd><dd class="num r" style="font-weight:600">${money(v.v)}</dd>`).join('')}</dl>`:'<p class="muted" style="margin:0">No Meta-tagged sales in this period.</p>'}
  <p class="muted" style="margin:8px 0 0;font-size:13px;line-height:1.5">A sale counts as Meta when <span class="mono">${esc(C.tracking.sourcePath.join('.'))}</span> is ${esc(C.meta.matchSources.join(', '))}. Spend comes from <strong>${C.meta.spendSource==='table'?'table '+esc(C.meta.spendTable):'config.js → meta.entries'}</strong>.</p></section></div>` +
  section('By day', table([['Date',30],['Spend',20,'r'],['Meta reported',20,'r'],['Confirmed',15,'r'],['ROAS',15,'r']], days.map(d=>{const mt=S.tx.filter(t=>t.st==='paid'&&t.meta&&dayKey(t.when)===d.date);const rev=mt.reduce((a,t)=>a+(+t.amount||0),0);return `<tr><th scope="row" style="font-weight:500">${esc(fmtDate(d.date+'T12:00:00+05:30'))}</th><td class="r num">${money(d.spend)}</td><td class="r num">${d.reported}</td><td class="r num">${mt.filter(t=>!t.bump).length}</td><td class="r num" style="font-weight:600;${d.spend&&rev/d.spend<1?'color:var(--bad)':''}">${d.spend?(rev/d.spend).toFixed(2)+'×':'—'}</td></tr>`;}),'No spend recorded for this period.'));
}

/* ================= Reviews ================= */
function viewReviews(){
  const sts=T.reviews.statuses;
  let list=S.reviews.filter(r=>S.reviewFilter==='all'||r.status===S.reviewFilter);
  list=search(list,['customer_name','customer_email','body',r=>productName(r.product_id)]);
  return topbar('Reviews',{range:false,searchPh:'Name, product or text'}) + section('Reviews', table([['Customer',20],['Product',18],['Rating',10],['Review',28],['Status',14],['Home page',10]], list.map(r=>`<tr>
  <th scope="row" style="font-weight:500">${esc(r.customer_name)}<div class="sub">${esc(r.customer_email||'')}</div><div class="sub">${esc(fmtWhen(r.created_at))}</div></th><td>${esc(productName(r.product_id))}</td>
  <td class="stars" aria-label="${r.rating} of 5">${'★'.repeat(r.rating)}<span style="color:var(--rule-2)">${'★'.repeat(5-r.rating)}</span></td><td style="white-space:pre-wrap">${esc(r.body)}</td>
  <td><select class="search" style="min-height:34px;padding:0 8px" data-review-status="${esc(r.id)}" aria-label="Review status">${sts.map(s=>`<option ${r.status===s?'selected':''}>${s}</option>`).join('')}</select></td>
  <td><input type="checkbox" data-review-feature="${esc(r.id)}" ${r.is_featured?'checked':''} aria-label="Feature on home page" style="width:20px;height:20px"></td></tr>`),'No reviews here.'),
  `<div class="filters">${['all',...sts].map(s=>`<button data-rf="${s}" aria-pressed="${S.reviewFilter===s}">${s==='all'?'All':s} <span class="num">${s==='all'?S.reviews.length:S.reviews.filter(r=>r.status===s).length}</span></button>`).join('')}</div>`,'Approve to publish on the product page; tick Home page to feature it.');
}
async function patchReview(id,body){const r=S.reviews.find(x=>String(x.id)===String(id));await write(()=>sb.from(T.reviews.name).update(body).eq('id',id),()=>Object.assign(r,body),'Review updated');}

/* ================= Messages ================= */
function viewMessages(){
  let list=S.messages.filter(m=>S.msgFilter==='all'||!m.resolved); list=search(list,['name','email','topic','message']);
  const ref=id=>'PX-'+String(id).replace(/-/g,'').slice(0,6).toUpperCase();
  return topbar('Messages',{range:false,searchPh:'Name, email or text'}) + section('Contact messages', list.length?list.map(m=>`<div style="padding:16px 20px;border-top:1px solid var(--rule);display:flex;flex-direction:column;gap:6px;${m.resolved?'opacity:.6':''}">
  <div style="display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap"><strong>${esc(m.name||'—')} <span class="muted" style="font-weight:400">· ${esc(m.email||'')} · ${esc(ref(m.id))}</span></strong><span class="sub">${esc(fmtWhen(m.created_at))} ${m.resolved?chip('paid','Resolved'):chip('pending','Open')}</span></div>
  <div class="sub" style="font-weight:600;color:var(--ink-2)">${esc(m.topic||'')}</div><div style="line-height:1.5;white-space:pre-wrap">${esc(m.message)}</div>
  <div style="display:flex;gap:8px;flex-wrap:wrap">${m.email?`<a class="btn ghost sm" href="mailto:${esc(m.email)}?subject=${encodeURIComponent('Re: '+(m.topic||C.brand.name)+' ('+ref(m.id)+')')}">Reply by email</a>`:''}<button class="btn ghost sm" data-resolve="${esc(m.id)}">${m.resolved?'Reopen':'Mark resolved'}</button></div></div>`).join(''):`<div class="empty">${S.msgFilter==='open'?'No open messages.':'No messages yet.'}</div>`,
  `<div class="filters">${['open','all'].map(s=>`<button data-mf="${s}" aria-pressed="${S.msgFilter===s}">${s==='open'?'Open':'All'}</button>`).join('')}</div>`,'From the contact form on your store.');
}

/* ================= Subscribers ================= */
function viewSubscribers(){
  const list=search(S.subs,['email']);
  return topbar('Subscribers',{range:false,searchPh:'Email',extra:`<button class="btn" data-act="csv-subs">Export CSV</button>`}) + section(`${S.subs.length} newsletter subscribers`, table([['Email',60],['Joined',25],['',15,'r']], list.map(s=>`<tr><th scope="row" style="font-weight:400">${esc(s.email)}</th><td class="muted">${esc(fmtDate(s.created_at))}</td><td class="r"><button class="btn ghost sm" data-unsub="${esc(s.id)}">Remove</button></td></tr>`),'No subscribers yet.'));
}

/* ================= Offer banner ================= */
function viewOffer(){
  const o=Object.assign({},EMPTY_OFFER,S.offer||{});
  return topbar('Offer banner',{range:false,searchPh:''}) + `<section class="card pad" style="max-width:720px"><form class="form" id="oform">
  <p class="muted" style="margin:0">The thin bar at the top of ${esc(C.brand.storeUrl.replace(/^https?:\/\//,''))}.</p>
  <div class="checks"><label><input type="checkbox" name="enabled" ${o.enabled?'checked':''}> Show the offer banner</label></div>
  <div class="row2"><label class="f">Label<input name="label" maxlength="40" value="${esc(o.label)}"></label><label class="f">Countdown (minutes, 0 = none)<input name="countdown_minutes" type="number" min="0" max="1440" value="${esc(o.countdown_minutes)}"></label></div>
  <label class="f">Text<input name="text" maxlength="160" value="${esc(o.text)}"></label>
  <div class="row2"><label class="f">Button link<input name="link_url" placeholder="https://" value="${esc(o.link_url)}"></label><label class="f">Button text<input name="link_label" maxlength="30" value="${esc(o.link_label)}"></label></div>
  <div style="border-radius:8px;background:var(--ink);color:var(--paper);padding:10px 14px;font-size:13px;display:flex;gap:10px;flex-wrap:wrap;align-items:center" aria-label="Preview"><strong style="color:var(--accent-soft)" id="pv-l">${esc(o.label)}</strong><span id="pv-t">${esc(o.text)}</span><span style="text-decoration:underline" id="pv-b">${esc(o.link_label)}</span></div>
  <p class="err" id="oerr"></p><div><button class="btn" type="submit">Save banner</button></div></form></section>`;
}

/* ================= Settings ================= */
function viewSettings(){
  const safe=JSON.parse(JSON.stringify(C)); safe.supabase.publishableKey=(safe.supabase.publishableKey||'').slice(0,18)+'…';
  const checks=[['Mode',DEMO?'Demo — sample data':'Live'],['Supabase project',C.supabase.url],['Signed in as',S.user?S.user.email:(DEMO?'— (demo)':'—')],['Sign-in method',C.auth.method],
    ['Rows loaded',`${S.tx.length} payments · ${S.orders.length} orders · ${S.products.length} products · ${S.downloads.length} download links`],
    ['Refund button',C.actions.refundEndpoint?'Connected':'Off — set actions.refundEndpoint'],['Resend email button',C.actions.resendEmailEndpoint?'Connected':'Off — set actions.resendEmailEndpoint'],
    ['Meta spend source',C.meta.enabled?(C.meta.spendSource==='table'?'Table '+C.meta.spendTable:'config.js entries ('+(C.meta.entries||[]).length+' days)'):'Disabled']];
  return topbar('Settings',{range:false,searchPh:''}) + `<div class="banner info">Everything here comes from <span class="mono">config.js</span>. Edit that file and redeploy — no code changes needed.</div>
  <section class="card pad"><dl class="kv">${checks.map(c=>`<dt>${esc(c[0])}</dt><dd>${esc(c[1])}</dd>`).join('')}</dl></section>
  <section class="card pad"><p class="eyebrow" style="margin-bottom:10px">Active configuration</p><pre class="mono" style="margin:0;white-space:pre-wrap;font-size:12px;line-height:1.5;max-height:420px;overflow:auto">${esc(JSON.stringify(safe,null,2))}</pre></section>`;
}

/* ================= drawer / transaction / invoice ================= */
function openDrawer(html,label){
  const el=document.createElement('div'); el.className='scrim';
  el.innerHTML=`<div class="drawer" role="dialog" aria-modal="true" aria-label="${esc(label)}">${html}</div>`;
  document.body.appendChild(el);
  const onKey=e=>{if(e.key==='Escape'){el.remove();document.removeEventListener('keydown',onKey);}};
  document.addEventListener('keydown',onKey);
  el.addEventListener('click',e=>{if(e.target===el||e.target.closest('[data-close]')){el.remove();document.removeEventListener('keydown',onKey);}});
  const first=el.querySelector('input,button'); first&&first.focus();
  return el;
}
function openTx(id){
  const t=S.tx.find(x=>String(x.id)===String(id)); if(!t) return;
  const order=S.orders.find(o=>String(o.id)===String(t.orderId));
  const ds=S.downloads.filter(d=>String(d.orderId)===String(t.orderId));
  const canRefund=!!C.actions.refundEndpoint&&t.st==='paid'&&!DEMO, canResend=!!C.actions.resendEmailEndpoint&&!DEMO;
  const el=openDrawer(`<div style="display:flex;justify-content:space-between;align-items:center;gap:12px"><div><p class="eyebrow">Payment</p><h2 class="mono" style="margin:4px 0 0;font-size:18px">${esc(t.invoice||t.id)}</h2></div><button class="btn ghost sm" data-close>Close</button></div>
  <div style="display:flex;align-items:baseline;gap:12px"><span class="num" style="font-size:32px;font-weight:600">${money(t.amount,t.currency)}</span>${chip(t.st)}</div>
  <dl class="kv"><dt>Product</dt><dd>${esc(t.product)} · ${t.bump?'Order bump':esc(kindLabel(t.kind))}</dd><dt>Buyer</dt><dd>${esc(t.customer||'—')}</dd><dt>Email</dt><dd>${esc(t.email||'—')}</dd><dt>Phone</dt><dd>${esc(t.phone||'—')}</dd>
  <dt>Paid via</dt><dd>${esc((t.gateway||'')+' · '+(t.method||'—'))}</dd><dt>Payment ID</dt><dd class="mono">${esc(t.gatewayPaymentId||'—')}</dd><dt>Gateway order</dt><dd class="mono">${esc(t.gatewayOrderId||'—')}</dd>
  <dt>Fee / tax</dt><dd class="num">${money(t.fee)} / ${money(t.tax)}</dd><dt>When</dt><dd>${esc(fmtDate(t.when)+' · '+fmtTime(t.when))}</dd>
  <dt>Source</dt><dd>${esc(t.source||'—')}${t.campaign?' · '+esc(t.campaign):''}</dd>
  ${order?`<dt>Order</dt><dd class="mono">${esc(order.orderNo||'')} · ${esc(LABEL[order.st]||order.st)}${order.due?' · '+money(order.due)+' due':''}</dd><dt>Delivery email</dt><dd>${esc(order.emailStatus||'—')}${order.emailError?' — '+esc(order.emailError):''}</dd>`:''}
  ${order&&order.items&&order.items.length>1?`<dt>Items</dt><dd>${itemLines(order,{dl:ds})}${refundLines(order)}</dd>`:''}
  ${ds.length?`<dt>Downloads</dt><dd class="num">${ds.reduce((a,d)=>a+(+d.count||0),0)} / ${ds.reduce((a,d)=>a+(+d.max||0),0)} · expires ${esc(fmtDate(ds[0].expiresAt))}</dd>`:''}</dl>
  <div style="display:flex;flex-wrap:wrap;gap:8px"><button class="btn" data-print>Print invoice</button>${t.gatewayPaymentId?`<a class="btn ghost" target="_blank" rel="noopener" href="https://dashboard.razorpay.com/app/payments/${encodeURIComponent(t.gatewayPaymentId)}">Open in Razorpay</a>`:''}
  <button class="btn ghost" data-resend="${esc(t.orderId||'')}" ${canResend?'':'disabled title="Set actions.resendEmailEndpoint in config.js"'}>Resend download email</button>
  <button class="btn ghost" data-refund style="color:var(--bad)" ${canRefund?'':'disabled title="Set actions.refundEndpoint in config.js"'}>Refund</button></div>${invoiceHtml(t)}`,'Payment '+(t.invoice||''));
  el.addEventListener('click',async e=>{
    if(e.target.closest('[data-print]')) return window.print();
    const rs=e.target.closest('[data-resend]'); if(rs&&!rs.disabled) return callAction(C.actions.resendEmailEndpoint,{order_id:rs.dataset.resend});
    if(e.target.closest('[data-refund]')&&canRefund){ if(!confirm(`Refund ${money(t.amount)} to ${t.customer||t.email}? This can't be undone.`)) return; if(await callAction(C.actions.refundEndpoint,{transaction_id:t.id})){el.remove();load();} }
  });
}
function invoiceHtml(t){
  const I=C.invoice;
  return `<div class="invoice"><div style="display:flex;justify-content:space-between;gap:16px;flex-wrap:wrap"><div><div style="font-weight:700;font-size:16px">${esc(I.businessName)}</div><div class="muted">${esc(I.address)}</div>${I.gstin?`<div class="muted">GSTIN ${esc(I.gstin)}</div>`:''}<div class="muted">${esc(C.brand.supportEmail)}</div></div>
  <div style="text-align:right"><div class="eyebrow">Invoice</div><div class="mono">${esc(t.invoice||'')}</div><div class="muted">${esc(fmtDate(t.when))}</div></div></div>
  <div style="margin:18px 0"><div class="eyebrow">Billed to</div><div>${esc(t.customer||'')}</div><div class="muted">${esc(t.email||'')}${t.phone?' · '+esc(t.phone):''}</div></div>
  <table style="min-width:0"><thead><tr><th scope="col" style="width:70%">Item</th><th scope="col" class="r" style="width:30%">Amount</th></tr></thead><tbody>${(t.items||[]).length>1&&t.items.reduce((a,i)=>a+i.price,0)===+t.amount?t.items.map(i=>`<tr><td>${esc(i.product)}${i.st==='refunded'?' (refunded)':''}</td><td class="r num">${money(i.price,t.currency)}</td></tr>`).join(''):`<tr><td>${esc(t.product)}${t.kind&&!t.bump&&t.kind!=='full'?' ('+esc(kindLabel(t.kind))+')':''}</td><td class="r num">${money(t.amount,t.currency)}</td></tr>`}</tbody><tfoot><tr><th scope="row" style="border:0">Total ${t.st==='refunded'?'(refunded)':'paid'}</th><td class="r num" style="border:0;font-weight:700">${money(t.amount,t.currency)}</td></tr></tfoot></table>
  <p class="muted" style="margin:16px 0 0;font-size:12px">Payment ${esc(t.gatewayPaymentId||'')} · ${esc(I.footer)}</p></div>`;
}
async function callAction(url,body){
  try{
    const {data:{session}}=await sb.auth.getSession();
    const r=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json','Authorization':'Bearer '+(session?.access_token||''),'apikey':C.supabase.publishableKey},body:JSON.stringify(body)});
    const j=await r.json().catch(()=>({})); if(!r.ok) throw new Error(j.error||('HTTP '+r.status));
    toast('Done'); return true;
  }catch(e){toast('Failed: '+e.message);return false;}
}

/* ================= CSV ================= */
function csvSales(){
  const tx=S.tx.filter(t=>inRange(t.when)), d=C.locale.moneyDivisor;
  downloadCsv(`prodxstore-sales-${S.range}-${dayKey(new Date())}.csv`,[['invoice','paid_at','product','type','customer','email','phone','method','status','amount','fee','tax','source','campaign','razorpay_payment_id'],
    ...tx.map(t=>[t.invoice,t.when,t.product,t.bump?'bump':t.kind,t.customer,t.email,t.phone,t.method,t.st,((+t.amount||0)/d).toFixed(2),((+t.fee||0)/d).toFixed(2),((+t.tax||0)/d).toFixed(2),t.source,t.campaign,t.gatewayPaymentId])]);
}

/* ================= login ================= */
function viewLogin(msg=''){
  const m=C.auth.method;
  $app.innerHTML=`<div class="login"><form class="card pad" id="login"><div class="brand" style="padding:0"><span class="logo">${esc(C.brand.initials||'PX')}</span><div><div style="font-weight:600;font-size:16px">${esc(C.brand.name)} Admin</div><div class="muted" style="font-size:12px">${esc(C.brand.adminDomain)}</div></div></div>
  ${msg?`<div class="banner ${msg.startsWith('✓')?'info':'bad'}">${esc(msg.replace('✓ ',''))}</div>`:''}
  ${m==='google'?`<button class="btn" type="submit" style="justify-content:center;min-height:44px">${icon('<path d="M21 12.2c0-.7-.1-1.3-.2-1.9H12v3.6h5.1a4.4 4.4 0 0 1-1.9 2.9v2.4h3.1c1.8-1.7 2.7-4.1 2.7-7z"/><path d="M12 21c2.6 0 4.7-.9 6.3-2.3l-3.1-2.4c-.9.6-2 .9-3.2.9-2.5 0-4.6-1.7-5.3-3.9H3.5v2.5A9.5 9.5 0 0 0 12 21z"/>',16)}Sign in with Google</button>`:
  `<label class="field">Email<input type="email" name="email" autocomplete="username" required></label>${m==='password'?`<label class="field">Password<input type="password" name="password" autocomplete="current-password" required></label>`:''}<button class="btn" type="submit" style="justify-content:center;min-height:44px">${m==='password'?'Sign in':'Email me a sign-in link'}</button>`}
  <p class="muted" style="margin:0;font-size:12px;line-height:1.5">Only accounts with the admin role can see data.</p></form></div>`;
  document.getElementById('login').addEventListener('submit',async e=>{
    e.preventDefault(); const f=new FormData(e.target); e.target.querySelector('button[type=submit]').disabled=true;
    const back=location.origin+location.pathname;
    if(m==='google'){const {error}=await sb.auth.signInWithOAuth({provider:'google',options:{redirectTo:back}});if(error) viewLogin(error.message);return;}
    if(m==='magic_link'){const {error}=await sb.auth.signInWithOtp({email:f.get('email'),options:{emailRedirectTo:back,shouldCreateUser:false}});return viewLogin(error?error.message:'✓ Check your email for the sign-in link.');}
    const {data,error}=await sb.auth.signInWithPassword({email:f.get('email'),password:f.get('password')});
    if(error) return viewLogin(error.message); afterAuth(data.user);
  });
}
async function afterAuth(user){
  S.user=user;
  if(C.auth.adminCheckRpc){
    const {data,error}=await sb.rpc(C.auth.adminCheckRpc,{_user_id:user.id});
    if(error||data!==true){await sb.auth.signOut();S.user=null;return viewLogin(error?'Admin check failed: '+error.message:'This account ('+user.email+') is not an admin.');}
  }
  route(); render(); load();
}

/* ================= routing & events ================= */
const VIEWS={dashboard:viewDashboard,sales:viewSales,orders:viewOrders,tracking:viewTracking,products:viewProducts,customers:viewCustomers,ads:viewAds,reviews:viewReviews,messages:viewMessages,subscribers:viewSubscribers,offer:viewOffer,settings:viewSettings};
function route(){const v=location.hash.replace(/^#\/?/,'')||'dashboard';S.view=(VIEWS[v]&&C.sections[v]!==false)?v:'dashboard';}
function render(){
  if(!DEMO&&!S.user) return;
  const a=document.activeElement, hadQ=a&&a.id==='q', pos=hadQ?a.selectionStart:0;
  $app.innerHTML=shell(S.loading&&!S.lastLoad?'<div class="empty">Loading…</div>':VIEWS[S.view]());
  if(hadQ){const q=document.getElementById('q');if(q){q.focus();q.setSelectionRange(pos,pos);}}
  const of=document.getElementById('oform'); if(of) bindOffer(of);
}
function bindOffer(f){
  const E=f.elements;
  const pv=()=>{document.getElementById('pv-l').textContent=E.label.value;document.getElementById('pv-t').textContent=E.text.value;document.getElementById('pv-b').textContent=E.link_label.value;};
  f.addEventListener('input',pv);
  f.addEventListener('submit',async e=>{
    e.preventDefault(); const err=document.getElementById('oerr');
    const o={enabled:E.enabled.checked,label:E.label.value,text:E.text.value,link_url:E.link_url.value.trim(),link_label:E.link_label.value,countdown_minutes:Number(E.countdown_minutes.value)||0};
    if(o.link_url&&!/^https:\/\//.test(o.link_url)) return err.textContent='The link must start with https://';
    await write(()=>sb.from(T.settings.name).upsert({key:T.settings.offerKey,value:o,updated_at:new Date().toISOString()}),()=>{S.offer=o;},'Banner saved — live on the store');
  });
}
$app.addEventListener('click',async e=>{
  const b=e.target.closest('button,a,tr[data-tx]'); if(!b) return; const d=b.dataset;
  if(d.range){S.range=d.range;render();}
  else if(d.txf){S.txFilter=d.txf;render();}
  else if(d.rf){S.reviewFilter=d.rf;render();}
  else if(d.mf){S.msgFilter=d.mf;render();}
  else if(d.tx){openTx(d.tx);}
  else if(d.edit){openProduct(d.edit);}
  else if(d.copy){copy(d.copy);}
  else if(d.resolve){const m=S.messages.find(x=>String(x.id)===d.resolve);await write(()=>sb.from(T.messages.name).update({resolved:!m.resolved}).eq('id',m.id),()=>{m.resolved=!m.resolved;},m.resolved?'Reopened':'Marked resolved');}
  else if(d.unsub){const s=S.subs.find(x=>String(x.id)===d.unsub);if(confirm(`Remove ${s.email} from the newsletter list?`)) await write(()=>sb.from(T.subscribers.name).delete().eq('id',s.id),()=>{S.subs=S.subs.filter(x=>x!==s);},'Removed');}
  else if(d.resend!==undefined&&!b.disabled){await callAction(C.actions.resendEmailEndpoint,{order_id:d.resend});}
  else if(d.act==='reload'){load();}
  else if(d.act==='new-product'){openProduct(null);}
  else if(d.act==='csv-sales'){csvSales();}
  else if(d.act==='csv-subs'){downloadCsv('prodxstore-subscribers.csv',[['email','subscribed_at'],...S.subs.map(s=>[s.email,s.created_at])]);}
  else if(d.act==='csv-customers'){const by={};S.tx.filter(t=>t.st==='paid').forEach(t=>{const k=(t.email||t.phone||'').toLowerCase();if(!k)return;const c=by[k]=by[k]||[t.customer,t.email,t.phone,0,0];c[3]++;c[4]+=(+t.amount||0)/C.locale.moneyDivisor;});downloadCsv('prodxstore-customers.csv',[['name','email','phone','orders','spent'],...Object.values(by)]);}
  else if(d.act==='logout'){sb.auth.signOut().then(()=>{S.user=null;viewLogin();});}
});
$app.addEventListener('change',e=>{
  const t=e.target;
  if(t.dataset.reviewStatus) patchReview(t.dataset.reviewStatus,{status:t.value});
  else if(t.dataset.reviewFeature) patchReview(t.dataset.reviewFeature,{is_featured:t.checked});
});
$app.addEventListener('keydown',e=>{const r=e.target.closest('tr[data-tx]');if(r&&(e.key==='Enter'||e.key===' ')){e.preventDefault();openTx(r.dataset.tx);}});
$app.addEventListener('input',e=>{if(e.target.id==='q'){S.q=e.target.value;render();}});
window.addEventListener('hashchange',()=>{route();S.q='';render();window.scrollTo(0,0);});
if(C.ui.refreshSeconds>0) setInterval(()=>{if((DEMO||S.user)&&!document.hidden&&!document.querySelector('.scrim')&&!(document.activeElement&&document.activeElement.closest&&document.activeElement.closest('form'))) load();},C.ui.refreshSeconds*1000);

/* ================= boot ================= */
route();
if(DEMO){ load(); }
else{
  if(!window.supabase){$app.innerHTML='<p style="padding:40px">Could not load the Supabase library. Check your internet connection.</p>';return;}
  sb=window.supabase.createClient(C.supabase.url,C.supabase.publishableKey,{auth:{persistSession:true,autoRefreshToken:true,detectSessionInUrl:true}});
  sb.auth.getSession().then(({data})=>{if(data.session) afterAuth(data.session.user); else viewLogin();});
  sb.auth.onAuthStateChange((ev,session)=>{if(ev==='SIGNED_IN'&&session&&!S.user) afterAuth(session.user);});
}
})();
