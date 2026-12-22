import { FIELD_NAMES, OPS } from '../contract.ts'
import type { Campaign } from './store.ts'

export const esc = (s: unknown): string =>
  String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)

/** JSON that is safe inside a <script> element. */
export const scriptJson = (v: unknown): string => JSON.stringify(v).replace(/</g, '\\u003c')

const page = (title: string, body: string): string => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title><style>
*{box-sizing:border-box}body{margin:0;font:15px/1.45 system-ui,sans-serif;color:#1d2733;background:#eef1f5}
.bar{background:#22384f;color:#fff;padding:12px 24px;display:flex;justify-content:space-between;gap:16px}
.bar a{color:#fff;text-decoration:none;font-weight:600}.sim{opacity:.8}
main{max-width:900px;margin:24px auto;padding:0 24px}h1{font-size:22px;margin:0 0 16px}h2{font-size:15px;margin:22px 0 8px}
.panel{background:#fff;border:1px solid #d3dae3;border-radius:6px;padding:20px}
table{width:100%;border-collapse:collapse}td,th{text-align:left;padding:10px 8px;border-bottom:1px solid #e3e8ee}
label{display:block;font-weight:600;margin:12px 0 4px}input,select{font:inherit;padding:8px;border:1px solid #aab6c4;border-radius:4px;background:#fff}
label+input{width:100%}.row{display:grid;grid-template-columns:1fr 150px 1fr 90px;gap:8px;margin-bottom:8px}
button{font:inherit;font-weight:600;padding:8px 14px;border:1px solid #22384f;border-radius:4px;background:#fff;color:#22384f;cursor:pointer}
button.primary{background:#22384f;color:#fff}.actions{display:flex;gap:8px;margin-top:20px}
.pill{border-radius:99px;padding:2px 10px;background:#e3e8ee;font-size:13px}.pill.active{background:#cdeed8}
#toast{min-height:44px;margin-bottom:12px}#toast p{margin:0;padding:10px 14px;border-radius:4px;background:#d9f2e2}#toast p.err{background:#fbdcdc}
</style></head><body><div class="bar"><a id="nav-campaigns" href="/campaigns">Simulated marketing platform</a><span class="sim">Sample data, not a real product</span></div>
<main><div id="toast" role="status"></div>${body}</main></body></html>`

const TOAST = `const toast=(m,err)=>{const p=document.createElement('p');p.textContent=m;if(err)p.className='err';document.getElementById('toast').replaceChildren(p)};`

export const loginPage = (): string =>
  page('Sign in', `<div class="panel"><h1>Sign in</h1><form method="post" action="/login"><button id="sign-in" class="primary">Sign in as agent</button></form></div>`)

export const listPage = (campaigns: Campaign[]): string =>
  page('Campaigns', `<h1>Campaigns</h1><div class="panel"><table><thead><tr><th>Name</th><th>Reference</th><th>Status</th></tr></thead><tbody>
${campaigns.map((c) => `<tr data-ref="${esc(c.ref)}"><td><a id="open-${c.id}" href="/campaigns/${c.id}">${esc(c.name)}</a></td><td>${esc(c.ref)}</td><td><span class="pill ${c.status}">${c.status}</span></td></tr>`).join('')}
</tbody></table></div>
<h2>New campaign</h2><form id="create" class="panel"><label for="new-name">Name</label><input id="new-name" required>
<label for="new-ref">Reference</label><input id="new-ref" required><div class="actions"><button id="create-campaign" class="primary">Create campaign</button></div></form>
<script>${TOAST}
document.getElementById('create').addEventListener('submit',async e=>{e.preventDefault();
const r=await fetch('/ui/campaigns',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({name:document.getElementById('new-name').value,ref:document.getElementById('new-ref').value})});
if(!r.ok)return toast('Request timed out. Try again.',true);const j=await r.json();location.href='/campaigns/'+j.id});</script>`)

export const editorPage = (c: Campaign): string =>
  page(c.name, `<h1><span id="campaign-name">${esc(c.name)}</span> <span id="status" class="pill ${c.status}">${c.status}</span></h1>
<div class="panel"><h2 style="margin-top:0">Audience: people who match every filter</h2><div id="filters"></div>
<button id="add-filter" type="button">Add filter</button> <button id="estimate" type="button">Estimate audience</button>
<h2>Email</h2><label for="subject">Subject line</label><input id="subject" value="${esc(c.subject)}">
<div class="actions"><button id="save" class="primary" type="button">Save draft</button><button id="activate" type="button">Activate</button></div></div>
<script>${TOAST}
const FIELDS=${scriptJson(FIELD_NAMES)},OPS=${scriptJson(OPS)},ID=${c.id};let n=0;const box=document.getElementById('filters');
const sel=(id,opts,v,label)=>{const s=document.createElement('select');s.id=id;s.setAttribute('aria-label',label);for(const o of opts)s.add(new Option(o,o,false,o===v));return s};
function add(f){n++;const row=document.createElement('div');row.className='row';const v=document.createElement('input');v.id='value-'+n;v.value=f.value;v.setAttribute('aria-label','Filter '+n+' value');
const x=document.createElement('button');x.type='button';x.id='remove-'+n;x.textContent='Remove';x.onclick=()=>row.remove();
row.append(sel('field-'+n,FIELDS,f.field,'Filter '+n+' field'),sel('op-'+n,OPS,f.op,'Filter '+n+' operator'),v,x);box.append(row)}
${scriptJson(c.engineFilters)}.forEach(add);
document.getElementById('add-filter').onclick=()=>add({field:FIELDS[0],op:'is',value:''});
const read=()=>[...box.querySelectorAll('.row')].map(r=>{const[a,b]=r.querySelectorAll('select');return{field:a.value,op:b.value,value:r.querySelector('input').value}});
const form=()=>JSON.stringify([read(),document.getElementById('subject').value]);let saved=form();
document.getElementById('save').onclick=async()=>{const sent=form();const r=await fetch('/ui/campaigns/'+ID,{method:'PUT',headers:{'content-type':'application/json'},body:JSON.stringify({filters:read(),subject:document.getElementById('subject').value})});
if(r.ok){saved=sent;toast('Saved')}else toast('Could not save',true)};
document.getElementById('activate').onclick=async()=>{const r=await fetch('/ui/campaigns/'+ID+'/activate',{method:'POST'});if(r.ok)location.reload();else toast('Could not activate',true)};
document.getElementById('estimate').onclick=async()=>{if(form()!==saved)return toast('Save your changes before estimating',true);const r=await fetch('/ui/campaigns/'+ID+'/estimate');try{toast('Saved filters match '+(await r.json()).count+' people')}catch{toast('Could not estimate',true)}};
</script>`)
