/* ELDOMTECS SAT · módulo gastos (se carga después de core.js) */
SAT_MODS.gastos={n:'Gastos, justificantes y trimestre (303, 111, 115)',v:'1.1'};
/* ================= GASTOS, JUSTIFICANTES Y TRIMESTRE =================
   Cada gasto: proveedor, nº, fecha, líneas de base por tipo de IVA, % de IVA deducible, retención (115 alquiler / 111 profesional)
   y justificantes (foto o PDF). Los justificantes se guardan aparte (tabla sat_gastos_docs, solo usuarios con sesión).
   El trimestre junta las facturas emitidas de la app con los gastos y prepara los borradores de los modelos 303, 111 y 115. */
const GAS=()=>DB.gastos||(DB.gastos=[]);
let curG=null,gDraft=null,gDocsNew=[],gOcrFile=null,gastosErr='',gSel=null;
const GDOCS={};
const GCAT={rep:'Repuestos y material',alq:'Alquiler del local',sum:'Luz, agua, teléfono e internet',her:'Herramientas y equipos',veh:'Vehículo y combustible',sof:'Software y suscripciones',ase:'Gestoría y profesionales',pub:'Publicidad y web',seg:'Seguros',ban:'Bancos y comisiones',otr:'Otros'};
const GDOC={fac:'Factura (con el NIF de la SL)',tic:'Ticket o factura simplificada',rec:'Recibo (alquiler, seguro, banco…)'};
const GPAGO=['Tarjeta','Efectivo','Transferencia','Domiciliación'];
const GRET={'':'Sin retención',alq:'Alquiler del local (modelo 115)',prof:'Profesional (modelo 111)'};
const GIVAS=[21,10,4,0];
const gNif=s=>String(s||'').toUpperCase().replace(/[^A-Z0-9]/g,'').replace(/^ES(?=[A-Z0-9]{9}$)/,'');
const miNIF=()=>gNif(DB.cfg.empresa.cif);
const alqCfg=()=>DB.cfg.alq||{};
const qRango=(y,q)=>[y+'-'+pad(q*3+1)+'-01',y+'-'+pad(q*3+3)+'-'+(q===0||q===3?'31':'30')];
const qHoy=()=>{const t=today();return{y:+t.slice(0,4),q:Math.floor((+t.slice(5,7)-1)/3)}};
const qSel=()=>gSel||(gSel=qHoy());
const QN=['1.er trimestre','2.º trimestre','3.er trimestre','4.º trimestre'];
function gCalc(g){
  const L=(g.lineas||[]).filter(l=>num(l.b)||num(l.c)),pd_=num(g.pctDed??100)/100;
  const base=r2(L.reduce((t,l)=>t+num(l.b),0)),cuota=r2(L.reduce((t,l)=>t+num(l.c),0));
  return{base,cuota,ret:r2(num(g.ret)),total:r2(base+cuota-num(g.ret)),bDed:r2(base*pd_),cDed:r2(cuota*pd_)};
}
const gTxt=g=>(g.prov?.nombre||'(sin proveedor)')+(g.num?' · nº '+g.num:'');
/* plazos (si el último día es sábado, domingo o festivo nacional, pasa al siguiente hábil) */
function gPlazo(y,q,mod){
  let s=q<3?y+'-'+pad(q*3+4)+'-20':(y+1)+'-01-'+(mod==='303'?'30':'20');
  for(let i=0;i<7;i++){const d=pd(s),w=d.getDay();if(w>0&&w<6&&!festivos(d.getFullYear()).has(s))break;s=addD(s,1)}
  return s;
}

/* ---------- cálculo del trimestre ---------- */
function trimCalc(y,q){
  const[d,h]=qRango(y,q),em=facTodas(d,h),dev={};
  const add=(p,b,c)=>{const k=String(num(p));dev[k]=dev[k]||{b:0,c:0};dev[k].b+=num(b);dev[k].c+=num(c)};
  for(const f of em){if(f.rebuInt)add(f.rebuInt.ivaPct,f.rebuInt.base,f.rebuInt.cuota);else add(f.ivaPct,f.base,f.iva)}
  const G=GAS().filter(g=>!g.deleted&&g.fecha>=d&&g.fecha<=h).sort((a,b)=>(a.fecha+(a.prov?.nombre||'')).localeCompare(b.fecha+(b.prov?.nombre||'')));
  const dc={b:0,c:0},di={b:0,c:0};let noDed=0;
  for(const g of G){const k=gCalc(g),o=g.inv?di:dc;o.b+=k.bDed;o.c+=k.cDed;noDed+=k.cuota-k.cDed}
  const mod=t=>{const L=G.filter(g=>g.retTipo===t&&num(g.ret));return{n:new Set(L.map(g=>gNif(g.prov?.nif)||g.prov?.nombre)).size,b:r2(L.reduce((s,g)=>s+gCalc(g).base,0)),r:r2(L.reduce((s,g)=>s+num(g.ret),0)),L}};
  const m115=mod('alq'),m111=mod('prof');
  for(const k in dev){dev[k].b=r2(dev[k].b);dev[k].c=r2(dev[k].c)}
  dc.b=r2(dc.b);dc.c=r2(dc.c);di.b=r2(di.b);di.c=r2(di.c);
  const totDev=r2(Object.values(dev).reduce((t,o)=>t+o.c,0)),totDed=r2(dc.c+di.c);
  const a=alqCfg(),hoyM=today().slice(0,7);
  const faltaAlq=num(a.base)>0?[0,1,2].map(i=>y+'-'+pad(q*3+1+i)).filter(m=>m<=hoyM&&m>=(a.desde||'')&&!G.some(g=>g.retTipo==='alq'&&g.fecha.slice(0,7)===m)):[];
  const sinDoc=G.filter(g=>!num(g.ndocs)&&!(g.docsL||[]).length);
  return{y,q,d,h,em,dev,dc,di,noDed:r2(noDed),G,m115,m111,totDev,totDed,res:r2(totDev-totDed),faltaAlq,sinDoc};
}
const CAS303={'4':['01','02','03'],'10':['04','05','06'],'21':['07','08','09']};

/* ---------- sincronización (tablas sat_gastos y sat_gastos_docs) ---------- */
async function syncGastos(){
  if(!SB||!cloudOn())return false;
  const S=DB.syncG||(DB.syncG={h:{},last:''});let ch=false;
  for(const g of GAS()){
    if(g.docsL?.length){
      const{error}=await SB.from('sat_gastos_docs').upsert(g.docsL.map(x=>({id:x.id,gasto_id:g.id,nombre:x.n,data:x.d})));if(error)throw error;
      GDOCS[g.id]=null;delete g.docsL;ch=true}
    if(g.deleted&&!g.docsBorrados){const{error}=await SB.from('sat_gastos_docs').delete().eq('gasto_id',g.id);if(error)throw error;g.docsBorrados=true}
    const h=hsh(stable(g));
    if(S.h[g.id]!==h){const{error}=await SB.from('sat_gastos').upsert({id:g.id,data:g,deleted:!!g.deleted});if(error)throw error;S.h[g.id]=h}
  }
  const{data,error}=await SB.from('sat_gastos').select('id,data,updated_at').gt('updated_at',S.last||'1970-01-01T00:00:00Z').order('updated_at',{ascending:true});
  if(error)throw error;
  for(const r of data||[]){const L=GAS(),i=L.findIndex(x=>x.id===r.id),loc=i>=0?L[i]:null;
    if(!loc||(r.data._t||'')>(loc._t||'')){const n=structuredClone(r.data);if(loc?.docsL)n.docsL=loc.docsL;if(i>=0)L[i]=n;else L.push(n);ch=true;GDOCS[r.id]=null}
    S.h[r.id]=hsh(stable(i>=0?L[i]:r.data));S.last=r.updated_at}
  return ch;
}

/* ---------- justificantes ---------- */
const leerURL=f=>new Promise((ok,ko)=>{const r=new FileReader();r.onload=()=>ok(r.result);r.onerror=()=>ko(r.error);r.readAsDataURL(f)});
async function gComprimir(file){
  if(file.type==='application/pdf'||/\.pdf$/i.test(file.name)){if(file.size>4e6)throw new Error('el PDF pasa de 4 MB');return{id:uid(),n:file.name||'justificante.pdf',d:await leerURL(file)}}
  if(!/^image\//.test(file.type))throw new Error('solo fotos o PDF');
  const bmp=await createImageBitmap(file),s=Math.min(1,1800/Math.max(bmp.width,bmp.height)),c=document.createElement('canvas');
  c.width=Math.round(bmp.width*s);c.height=Math.round(bmp.height*s);const x=c.getContext('2d');x.fillStyle='#fff';x.fillRect(0,0,c.width,c.height);x.drawImage(bmp,0,0,c.width,c.height);
  return{id:uid(),n:(file.name||'foto').replace(/\.[^.]+$/,'')+'.jpg',d:c.toDataURL('image/jpeg',.82)};
}
async function gDocsDe(g){
  let L=[...(g?.docsL||[])];
  if(g&&cloudOn()&&num(g.ndocs)>L.length){
    if(!GDOCS[g.id]){const{data,error}=await SB.from('sat_gastos_docs').select('id,nombre,data').eq('gasto_id',g.id).order('created_at',{ascending:true});if(error)throw error;GDOCS[g.id]=(data||[]).map(r=>({id:r.id,n:r.nombre,d:r.data}))}
    L=[...GDOCS[g.id],...L]}
  return L;
}
async function gDocsPintar(){
  const box=$('#gdocs');if(!box)return;const g=curG?GAS().find(x=>x.id===curG):null;let L=[];
  try{L=await gDocsDe(g)}catch(e){box.innerHTML='<span class="note">No se pudieron cargar los justificantes guardados (sin conexión).</span>'}
  const mini=(x,nuevo)=>`<div style="display:inline-flex;flex-direction:column;align-items:center;gap:4px;margin:0 8px 8px 0;vertical-align:top">${/^data:image/.test(x.d)?`<img src="${x.d}" alt="${esc(x.n)}" data-gver="${esc(x.id)}" style="width:96px;height:120px;object-fit:cover;border:1px solid var(--line);border-radius:6px;cursor:zoom-in">`:`<button class="btn" data-gver="${esc(x.id)}" style="width:96px;height:120px">📄 PDF<br><span class="note">${esc(x.n.slice(0,14))}</span></button>`}${nuevo?`<button class="btn d" data-gquita="${esc(x.id)}" style="padding:2px 8px">Quitar</button>`:''}</div>`;
  box.innerHTML=L.map(x=>mini(x,false)).join('')+gDocsNew.map(x=>mini(x,true)).join('')||'<span class="note">Sin justificantes todavía.</span>';
  box._docs=[...L,...gDocsNew];
}
function gVerDoc(x){
  if(!x)return;const blob=dataBlob(x.d),u=URL.createObjectURL(blob);
  if(/^data:image/.test(x.d)){const d=$('#dlg');d.className='';d.innerHTML=`<div class="bar" style="margin-bottom:8px"><b style="margin-right:auto">${esc(x.n)}</b><button class="btn" value="x">Cerrar</button></div><img src="${u}" alt="${esc(x.n)}" style="max-width:100%;max-height:78vh;display:block;margin:auto">`;d.onclick=e=>{if(e.target.closest('button'))d.close()};d.showModal()}
  else window.open(u,'_blank');
}
function dataBlob(d){const[h,b]=d.split(',');const bin=atob(b),a=new Uint8Array(bin.length);for(let i=0;i<bin.length;i++)a[i]=bin.charCodeAt(i);return new Blob([a],{type:(h.match(/data:([^;]+)/)||[])[1]||'application/octet-stream'})}

/* ---------- leer el ticket (texto de la foto) ---------- */
function ticketSugerir(txt){
  const T=String(txt||''),U=T.toUpperCase(),out={nombre:'',nif:'',fecha:'',num:'',total:0,base:0,cuota:0,pct:0};
  const yo=miNIF();
  const nifs=[...U.matchAll(/\b(?:ES)?([ABCDEFGHJNPQRSUVW])[\s.\-]?(\d{7})[\s.\-]?([0-9A-J])\b|\b(\d{8})[\s.\-]?([A-Z])\b|\b([XYZ])[\s.\-]?(\d{7})[\s.\-]?([A-Z])\b/g)].map(m=>m[1]?m[1]+m[2]+m[3]:m[4]?m[4]+m[5]:m[6]+m[7]+m[8]);
  out.nif=nifs.find(n=>n!==yo)||'';
  const fm=T.match(/\b(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{4}|\d{2})\b/);
  if(fm){const y=fm[3].length===2?'20'+fm[3]:fm[3],mo=+fm[2],da=+fm[1];if(mo>=1&&mo<=12&&da>=1&&da<=31)out.fecha=y+'-'+pad(mo)+'-'+pad(da)}
  const amt=s=>{s=s.replace(/\s/g,'');if(/,\d{2}$/.test(s))s=s.replace(/\./g,'').replace(',','.');else s=s.replace(/,/g,'');return parseFloat(s)};
  const RX=/(\d{1,3}(?:[.\s]\d{3})*,\d{2}|\d+\.\d{2}|\d+,\d{2})(?!\d)/g;
  const lines=T.split(/\r?\n/).map(l=>l.trim()).filter(Boolean);
  const amts=l=>[...l.matchAll(RX)].map(m=>amt(m[1])).filter(v=>isFinite(v));
  let tot=0;
  for(const l of lines){const L=l.toUpperCase();if(/TOTAL/.test(L)&&!/SUB\s?TOTAL|TOTAL\s+(?:BASE|IVA|CUOTA)/.test(L)){const a=amts(l);if(a.length)tot=Math.max(tot,a[a.length-1])}}
  if(!tot){const all=lines.flatMap(amts);if(all.length)tot=Math.max(...all)}
  out.total=r2(tot);
  const pm=U.match(/\b(21|10|4)[,.]?0{0,2}\s?%/);if(pm)out.pct=+pm[1];
  for(const l of lines){const L=l.toUpperCase(),a=amts(l);if(!a.length)continue;
    if(!out.base&&/\bBASE\b|B\.\s?IMP/.test(L))out.base=a.find(v=>v<tot+0.01&&v>0)||0;
    if(!out.cuota&&/\b(?:CUOTA|I\.?V\.?A\.?)\b/.test(L)&&!/INCLUIDO|INCL/.test(L)){const c=a.filter(v=>v>0&&v<tot);if(c.length)out.cuota=c[c.length-1]}}
  if(out.base&&out.cuota&&!out.pct){const p=Math.round(out.cuota/out.base*100);if([21,10,4].includes(p))out.pct=p}
  if(out.total&&out.pct&&!out.base){out.base=r2(out.total/(1+out.pct/100));out.cuota=r2(out.total-out.base)}
  if(out.base&&out.pct&&!out.cuota)out.cuota=r2(out.base*out.pct/100);
  if(out.base&&out.cuota&&Math.abs(out.base+out.cuota-out.total)>0.05&&out.total&&out.pct){out.base=r2(out.total/(1+out.pct/100));out.cuota=r2(out.total-out.base)}
  const nm=U.match(/(?:FACTURA|FRA\.?|TICKET|N[º°O]\.?\s*(?:DE\s*)?(?:FACTURA|DOC\.?|DOCUMENTO))\s*(?:SIMPLIFICADA\s*)?(?:N[º°O]\.?|NUM\.?|NÚM\.?)?\s*[:.#]?\s*([A-Z]{0,4}[\-\/]?\d[A-Z0-9\-\/]{1,20})/);
  if(nm)out.num=nm[1];
  const nl=lines.find(l=>/[A-Za-zÁÉÍÓÚÑáéíóúñ]{3}/.test(l)&&(l.replace(/[^0-9]/g,'').length<l.length/3)&&!/FACTURA|TICKET|FECHA|NIF|CIF|TEL|C\/|CALLE|AVDA/i.test(l));
  if(nl)out.nombre=nl.replace(/\s{2,}/g,' ').slice(0,60);
  return out;
}
async function gLeerTicket(){
  if(!gOcrFile){toast('Primero añade una foto del ticket');return}
  if(typeof cargarTesseract!=='function'){toast('Falta el módulo del lector de texto');return}
  const d=$('#dlg');d.className='';d.innerHTML=`<p style="margin-top:0"><b>Leyendo el ticket…</b></p><p class="note" id="ocrm">La primera vez descarga el lector de texto en español (unos segundos).</p>`;d.showModal();
  const msg=t=>{const m=$('#ocrm');if(m)m.textContent=t};let texto='';
  try{await cargarTesseract();msg('Reconociendo el texto…');
    const r=await Tesseract.recognize(gOcrFile,'spa',{logger:x=>{if(x.status==='recognizing text')msg('Reconociendo el texto… '+Math.round(x.progress*100)+' %')}});texto=r?.data?.text||''}
  catch(e){msg('No se pudo leer la foto ('+(e.message||e)+'). Escribe los datos a mano.');setTimeout(()=>d.open&&d.close(),3500);return}
  const s=ticketSugerir(texto);
  const fila=(k,lab,val)=>`<label style="display:flex;gap:8px;align-items:center;flex-direction:row"><input type="checkbox" data-gocr="${k}"${val?' checked':''} style="width:auto"><span style="min-width:110px">${lab}</span><input id="gocr_${k}" value="${esc(val)}" style="flex:1"></label>`;
  d.innerHTML=`<p style="margin-top:0"><b>Datos leídos</b> · revísalos: el lector se equivoca con tickets arrugados o borrosos</p>
  ${fila('nombre','Proveedor',s.nombre)}${fila('nif','NIF',s.nif)}${fila('fecha','Fecha',s.fecha?fd(s.fecha):'')}${fila('num','Nº factura',s.num)}
  ${fila('base','Base',s.base?String(s.base).replace('.',','):'')}${fila('pct','IVA %',s.pct||'')}${fila('cuota','Cuota IVA',s.cuota?String(s.cuota).replace('.',','):'')}${fila('total','Total',s.total?String(s.total).replace('.',','):'')}
  <details style="margin-top:6px"><summary class="note">Texto leído</summary><pre style="white-space:pre-wrap;font-size:12px;max-height:30vh;overflow:auto">${esc(texto.trim())}</pre></details>
  <div class="bar" style="justify-content:flex-end;margin-top:8px"><button class="btn" value="">Cancelar</button><button class="btn p" value="ok">Aplicar lo marcado</button></div>`;
  d.onclick=e=>{const b=e.target.closest('button');if(!b)return;
    if(b.value==='ok'){const on=k=>d.querySelector(`[data-gocr="${k}"]`)?.checked,v=k=>V('gocr_'+k),set=(id,x)=>{const el=$('#'+id);if(el&&x!=='')el.value=x};
      if(on('nombre'))set('g_pn',v('nombre'));if(on('nif'))set('g_pnif',gNif(v('nif')));if(on('num'))set('g_num',v('num'));
      if(on('fecha')){const m=v('fecha').match(/(\d{1,2})\/(\d{1,2})\/(\d{4})/);if(m)set('g_fecha',m[3]+'-'+pad(+m[2])+'-'+pad(+m[1]))}
      if(on('pct')&&[21,10,4,0].includes(+v('pct')))set('gl_p0',String(+v('pct')));
      if(on('base'))set('gl_b0',v('base'));if(on('cuota'))set('gl_c0',v('cuota'));else if(on('base'))gCuotaAuto(0);
      if(on('total'))set('g_tot',v('total'));
      gAviso();toast('Datos aplicados: revísalos antes de guardar')}
    d.close()};
}

/* ---------- vistas ---------- */
function vGastos(){
  const{y,q}=qSel(),k=trimCalc(y,q),a=alqCfg(),ys=[...new Set([qHoy().y,qHoy().y-1,y,...GAS().map(g=>+String(g.fecha).slice(0,4)).filter(Boolean)])].sort((a,b)=>b-a);
  const cas=(n,l,v)=>`<tr><td class="note" style="width:44px">${n}</td><td>${l}</td><td class="n"><b>${v}</b></td></tr>`;
  const devRows=Object.entries(k.dev).sort((a,b)=>+a[0]-+b[0]).map(([p,o])=>{const c=CAS303[p];return c?cas(c[0]+'·'+c[2],'Base y cuota al '+p+' %',eur(o.b)+' · '+eur(o.c)):cas('—','Al '+p+' % (fuera de las casillas 01-09: compruébalo)',eur(o.b)+' · '+eur(o.c))}).join('')||cas('','Sin facturas emitidas en el trimestre','—');
  const pl=m=>{const s=gPlazo(y,q,m),dd=diffD(today(),s);return fd(s)+(dd>=0&&dd<=20?` <b style="color:#b42318">(quedan ${dd} días)</b>`:dd<0?' (vencido)':'')};
  const res=k.res;
  const fila=g=>{const c=gCalc(g),nd=num(g.ndocs)+(g.docsL?.length&&!num(g.ndocs)?g.docsL.length:0);return`<div class="it" data-gir="${esc(g.id)}" style="cursor:pointer"><div class="c">${fd(g.fecha)}</div>
    <div><b>${esc(gTxt(g))}</b> <span class="note">${esc(GCAT[g.cat]||'')}</span><br><span class="note">Base ${eur(c.base)} · IVA ${eur(c.cuota)}${num(g.pctDed??100)<100?' (deducible '+num(g.pctDed)+' %)':''}${c.ret?' · retención '+eur(c.ret):''} · total ${eur(c.total)} · ${nd?'📎 '+nd:'<span style="color:#b42318">sin justificante</span>'}</span></div></div>`};
  return`<h2>Gastos y trimestre<button class="hl" data-help="gastos" aria-label="Ayuda">?</button></h2>
  ${gastosErr?`<div class="warn">${esc(gastosErr)}</div>`:''}
  <div class="bar card"><select id="g_qy" style="flex:0 1 110px">${ys.map(v=>`<option${v===y?' selected':''}>${v}</option>`).join('')}</select>
    <select id="g_qq" style="flex:1 1 160px">${QN.map((t,i)=>`<option value="${i}"${i===q?' selected':''}>${t} (${['ene-mar','abr-jun','jul-sep','oct-dic'][i]})</option>`).join('')}</select>
    <button class="btn p" data-gact="nuevo">+ Nuevo gasto</button>${num(a.base)>0?'<button class="btn" data-gact="alquiler">+ Recibo del alquiler</button>':''}</div>
  ${k.faltaAlq.length?`<div class="warn">⚠ Falta el recibo del alquiler de ${k.faltaAlq.map(m=>['enero','febrero','marzo','abril','mayo','junio','julio','agosto','septiembre','octubre','noviembre','diciembre'][+m.slice(5)-1]).join(', ')}: sin él, el 115 y el 303 salen mal.</div>`:''}
  ${k.sinDoc.length?`<div class="warn">📎 ${k.sinDoc.length} gasto${k.sinDoc.length>1?'s':''} sin justificante. Hacienda puede pedirlos: añade la foto o el PDF.</div>`:''}
  <div class="card"><h3 style="margin-top:0">Modelo 303 · IVA · ${QN[q]} ${y} <span class="note" style="font-weight:400">plazo: ${pl('303')}</span></h3>
    <table class="tq" style="width:100%;border-collapse:collapse">
    <tr><td colspan="3"><b>IVA devengado</b> (de ${k.em.length} factura${k.em.length===1?'':'s'} emitida${k.em.length===1?'':'s'} en la app)</td></tr>${devRows}
    ${cas('27','Total cuota devengada',eur(k.totDev))}
    <tr><td colspan="3" style="padding-top:8px"><b>IVA deducible</b> (de ${k.G.length} gasto${k.G.length===1?'':'s'})</td></tr>
    ${cas('28·29','Operaciones interiores corrientes: base · cuota',eur(k.dc.b)+' · '+eur(k.dc.c))}
    ${k.di.b?cas('30·31','Bienes de inversión: base · cuota',eur(k.di.b)+' · '+eur(k.di.c)):''}
    ${cas('45','Total a deducir',eur(k.totDed))}
    ${cas('46',res>=0?'Resultado: <b>a ingresar</b>':'Resultado: <b>a compensar</b> (o a devolver en el 4.º trimestre)',eur(res))}</table>
    ${k.noDed?`<p class="note">IVA pagado no deducible (tickets sin NIF, parte personal del vehículo…): ${eur(k.noDed)}. Es gasto, pero no entra en el 303.</p>`:''}
    <p class="note" style="margin-bottom:0">Si el trimestre anterior salió a compensar, réstalo en el apartado de «cuotas a compensar de periodos anteriores». Comprueba siempre las casillas en el formulario de Hacienda antes de presentar.</p></div>
  <div class="card"><h3 style="margin-top:0">Modelo 115 · retención del alquiler <span class="note" style="font-weight:400">plazo: ${pl('115')}</span></h3>
    <table style="width:100%;border-collapse:collapse">${cas('01','Nº de perceptores (arrendadores)',k.m115.n)}${cas('02','Base de las retenciones',eur(k.m115.b))}${cas('03','Retenciones a ingresar',eur(k.m115.r))}</table>
    ${num(a.base)>0?'':'<p class="note">Configura el alquiler abajo para que la app cree el recibo de cada mes con su retención.</p>'}
    <p class="note" style="margin-bottom:0">El resumen anual (modelo 180) se presenta en enero con los datos de los cuatro trimestres.</p></div>
  <div class="card"><h3 style="margin-top:0">Modelo 111 · retenciones a profesionales <span class="note" style="font-weight:400">${k.m111.L.length?'plazo: '+pl('111'):''}</span></h3>
    ${k.m111.L.length?`<table style="width:100%;border-collapse:collapse">${cas('07','Nº de perceptores',k.m111.n)}${cas('08','Importe de las percepciones',eur(k.m111.b))}${cas('09','Retenciones a ingresar',eur(k.m111.r))}</table>`:'<p class="note" style="margin-bottom:0">Este trimestre no hay facturas de profesionales con retención: no hay que presentar el 111.</p>'}</div>
  <div class="card"><h3 style="margin-top:0">Gastos del trimestre (${k.G.length})</h3>${k.G.map(fila).join('')||'<p class="note">No hay gastos apuntados en este trimestre.</p>'}
    <div class="bar" style="margin-top:10px"><button class="btn" data-gact="csv">📒 Libro de facturas recibidas (Excel)</button><button class="btn" data-gact="zip">🗜 Justificantes del trimestre (zip)</button><button class="btn" data-gact="resumen">📄 Resumen del trimestre (PDF)</button></div></div>
  <details class="card"${num(a.base)>0?'':' open'}><summary><b>Alquiler del local</b> <span class="note">${num(a.base)>0?esc(a.nombre||'')+' · '+eur(a.base)+'/mes + IVA '+(a.iva??21)+' % − retención '+(a.ret??19)+' %':'sin configurar'}</span></summary>
    <div class="grid" style="margin-top:10px">${F('ga_nombre','Arrendador (nombre o empresa)',a.nombre||'')}${F('ga_nif','NIF del arrendador',a.nif||'')}
    ${F('ga_base','Renta mensual sin IVA (€)',a.base||'','inputmode="decimal"')}
    <label>IVA del alquiler<select id="ga_iva">${[21,0].map(v=>`<option value="${v}"${num(a.iva??21)===v?' selected':''}>${v} %${v?'':' (sin IVA)'}</option>`).join('')}</select></label>
    ${F('ga_ret','Retención (%)',a.ret??19,'inputmode="decimal"')}
    <label>Forma de pago<select id="ga_pago">${GPAGO.map(p=>`<option${(a.pago||'Transferencia')===p?' selected':''}>${p}</option>`).join('')}</select></label></div>
    <div class="bar" style="margin-top:10px"><button class="btn p" data-gact="alqGuardar">Guardar alquiler</button></div>
    <p class="note" style="margin-bottom:0">Si el arrendador es una empresa o persona que no aplica retención (lo pone su factura), pon 0 %.</p></details>
  ${vAnual(y)}`;
}
/* ---------- v47: resúmenes anuales 390 · 180 · 190 · 347 ---------- */
const M347=3005.06;
function anualCalc(y){
  const T=[0,1,2,3].map(q=>trimCalc(y,q)),dev={};
  for(const k of T)for(const[p,o]of Object.entries(k.dev)){dev[p]=dev[p]||{b:0,c:0};dev[p].b+=o.b;dev[p].c+=o.c}
  for(const p in dev){dev[p].b=r2(dev[p].b);dev[p].c=r2(dev[p].c)}
  const sum=f=>r2(T.reduce((t,k)=>t+f(k),0));
  const r={y,T,dev,totDev:sum(k=>k.totDev),dcB:sum(k=>k.dc.b),dcC:sum(k=>k.dc.c),diB:sum(k=>k.di.b),diC:sum(k=>k.di.c),totDed:sum(k=>k.totDed),res:T.map(k=>k.res),
    m180:{b:sum(k=>k.m115.b),r:sum(k=>k.m115.r)},m190:{b:sum(k=>k.m111.b),r:sum(k=>k.m111.r)}};
  // perceptores del 180 / 190
  const per=t=>{const P={};for(const k of T)for(const g of k['m'+(t==='alq'?'115':'111')].L){const id=gNif(g.prov?.nif)||g.prov?.nombre||'?';P[id]=P[id]||{nif:gNif(g.prov?.nif),nombre:g.prov?.nombre||'',b:0,r:0};P[id].b+=gCalc(g).base;P[id].r+=num(g.ret)}return Object.values(P).map(p=>({...p,b:r2(p.b),r:r2(p.r)}))};
  r.p180=per('alq');r.p190=per('prof');
  // 347: clientes (facturas emitidas, total con IVA) y proveedores (gastos, total)
  const C={},Pv={},qOf=f=>Math.floor((+String(f).slice(5,7)-1)/3);
  for(const k of T){
    for(const f of k.em){if(f.anulada)continue;const nif=gNif(f.cliente?.nif);if(!nif)continue;const o=C[nif]=C[nif]||{nif,nombre:f.cliente?.nombre||'',t:0,q:[0,0,0,0]};const v=num(f.total);o.t+=v;o.q[qOf(f.fecha)]+=v}
    for(const g of k.G){const nif=gNif(g.prov?.nif);if(!nif)continue;if(g.retTipo==='alq'||g.retTipo==='prof')continue;const o=Pv[nif]=Pv[nif]||{nif,nombre:g.prov?.nombre||'',t:0,q:[0,0,0,0]};const v=gCalc(g).total;o.t+=v;o.q[qOf(g.fecha)]+=v}}
  const fin=O=>Object.values(O).map(o=>({...o,t:r2(o.t),q:o.q.map(r2)})).filter(o=>o.t>M347).sort((a,b)=>b.t-a.t);
  r.c347=fin(C);r.p347=fin(Pv);
  r.sinNif=T.reduce((t,k)=>t+k.em.filter(f=>!f.anulada&&!gNif(f.cliente?.nif)).length,0);
  return r;
}
function vAnual(y){
  const a=anualCalc(y),tr=(l,v)=>`<tr><td>${l}</td><td class="n"><b>${v}</b></td></tr>`;
  const plz=`hasta el ${fd(gPlazo(y,3,'303'))}`;
  const tabla=(L,cols)=>L.length?`<table class="tbl" style="width:100%"><tr>${cols.map(c=>`<th${c[2]?' class="n"':''}>${c[0]}</th>`).join('')}</tr>${L.map(o=>`<tr>${cols.map(c=>`<td${c[2]?' class="n"':''}>${c[1](o)}</td>`).join('')}</tr>`).join('')}</table>`:'<p class="note">Nadie supera el límite.</p>';
  const q4=o=>o.q.map(eur).join(' · ');
  return `<details class="card" id="anual"><summary><b>📅 Resúmenes anuales de ${y}</b> · 390, 180, 190 y 347</summary>
  <p class="note">Suma de los cuatro trimestres de ${y} con los datos de la app. Sirve para rellenar los modelos en la sede de la AEAT y para que el asesor los revise. Comprueba antes que los cuatro trimestres están completos.</p>
  <h3>Modelo 390 · resumen anual del IVA <span class="note">(${plz})</span></h3>
  <table class="tbl" style="width:100%">${Object.entries(a.dev).sort((x,z)=>+x[0]-+z[0]).map(([p,o])=>tr('IVA devengado al '+p+' % · base '+eur(o.b),eur(o.c))).join('')}
  ${tr('Total IVA devengado',eur(a.totDev))}${tr('IVA deducible en gastos corrientes · base '+eur(a.dcB),eur(a.dcC))}${tr('IVA deducible en bienes de inversión · base '+eur(a.diB),eur(a.diC))}${tr('Total IVA deducible',eur(a.totDed))}
  ${tr('Resultado de los 303 por trimestre',a.res.map(eur).join(' · '))}</table>
  <h3>Modelo 180 · retenciones del alquiler <span class="note">(${plz})</span></h3>
  <p>Base ${eur(a.m180.b)} · retenciones <b>${eur(a.m180.r)}</b> (debe coincidir con la suma de los cuatro 115).</p>
  ${tabla(a.p180,[['NIF',o=>esc(o.nif||'—')],['Arrendador',o=>esc(o.nombre)],['Base',o=>eur(o.b),1],['Retención',o=>eur(o.r),1]])}
  <p class="note">El 180 pide además la referencia catastral y la dirección del local: están en el contrato de alquiler.</p>
  <h3>Modelo 190 · retenciones de profesionales <span class="note">(${plz})</span></h3>
  ${a.p190.length?`<p>Base ${eur(a.m190.b)} · retenciones <b>${eur(a.m190.r)}</b> (debe coincidir con la suma de los cuatro 111).</p>`+tabla(a.p190,[['NIF',o=>esc(o.nif||'—')],['Profesional',o=>esc(o.nombre)],['Base',o=>eur(o.b),1],['Retención',o=>eur(o.r),1]]):'<p class="note">No hubo retenciones a profesionales: no hay que presentar el 190.</p>'}
  <h3>Modelo 347 · operaciones de más de ${eur(M347)} <span class="note">(hasta el ${fd(y+1+'-03-01')} aprox.)</span></h3>
  <p class="note">Importes con IVA, por trimestres (1T · 2T · 3T · 4T). No incluye el alquiler ni los profesionales con retención (van en el 180 y el 190). Las ventas en REBU y las de clientes sin NIF no se pueden incluir sin NIF${a.sinNif?`: hay <b>${a.sinNif}</b> facturas sin NIF del cliente`:''}.</p>
  <h4>Clientes</h4>${tabla(a.c347,[['NIF',o=>esc(o.nif)],['Cliente',o=>esc(o.nombre)],['Total',o=>eur(o.t),1],['Por trimestre',o=>q4(o),1]])}
  <h4>Proveedores</h4>${tabla(a.p347,[['NIF',o=>esc(o.nif)],['Proveedor',o=>esc(o.nombre)],['Total',o=>eur(o.t),1],['Por trimestre',o=>q4(o),1]])}
  <div class="bar"><button class="btn" data-anual="csv" data-y="${y}">⬇ Descargar resumen (Excel / CSV)</button></div></details>`;
}
function anualCSV(y){const a=anualCalc(y),n=v=>String(r2(v).toFixed(2)).replace('.',','),q=v=>'"'+String(v??'').replace(/"/g,'""')+'"',R=[];
  R.push(['RESUMEN ANUAL '+y]);R.push([]);R.push(['Modelo 390','Tipo %','Base','Cuota']);
  for(const[p,o]of Object.entries(a.dev))R.push(['IVA devengado',p,n(o.b),n(o.c)]);
  R.push(['IVA deducible corriente','',n(a.dcB),n(a.dcC)]);R.push(['IVA deducible inversión','',n(a.diB),n(a.diC)]);R.push(['Resultado anual','','',n(a.totDev-a.totDed)]);R.push([]);
  for(const[t,L]of[['Modelo 180',a.p180],['Modelo 190',a.p190]]){R.push([t,'NIF','Nombre','Base','Retención']);for(const o of L)R.push(['',o.nif,o.nombre,n(o.b),n(o.r)]);R.push([])}
  for(const[t,L]of[['Modelo 347 clientes',a.c347],['Modelo 347 proveedores',a.p347]]){R.push([t,'NIF','Nombre','Total','1T','2T','3T','4T']);for(const o of L)R.push(['',o.nif,o.nombre,n(o.t),...o.q.map(n)]);R.push([])}
  return '\ufeff'+R.map(r=>r.map(q).join(';')).join('\r\n')}
document.addEventListener('click',e=>{const b=e.target.closest('[data-anual]');if(!b)return;const y=+b.dataset.y;
  const bl=new Blob([anualCSV(y)],{type:'text/csv;charset=utf-8'}),u=URL.createObjectURL(bl),l=document.createElement('a');l.href=u;l.download='Resumen anual '+y+'.csv';document.body.appendChild(l);l.click();l.remove();setTimeout(()=>URL.revokeObjectURL(u),2000)});
function vGasto(){
  const g=curG?GAS().find(x=>x.id===curG):null,o=g||gDraft||{fecha:today(),doc:'fac',cat:'rep',lineas:[{b:'',p:21,c:''}],pctDed:100,retTipo:'',ret:'',pago:'Tarjeta',prov:{nombre:'',nif:''}};
  const L=[0,1,2].map(i=>o.lineas?.[i]||{b:'',p:21,c:''});
  const sel=(id,lab,opts,v,extra='')=>`<label${extra}>${lab}<select id="${id}">${opts.map(([k,t])=>`<option value="${esc(k)}"${String(v)===String(k)?' selected':''}>${esc(t)}</option>`).join('')}</select></label>`;
  const nv=v=>v===''||v===undefined||v===null?'':String(v).replace('.',',');
  const linea=(l,i)=>`<div class="grid" style="${i&&!num(l.b)?'':''}">${F('gl_b'+i,(i?'Base '+(i+1):'Base imponible')+' (€)',nv(l.b),'inputmode="decimal"')}${sel('gl_p'+i,'IVA',GIVAS.map(v=>[v,v+' %']),num(l.p??21))}${F('gl_c'+i,'Cuota IVA (€)',nv(l.c),'inputmode="decimal"')}</div>`;
  return`<div class="bar" style="margin-bottom:8px"><button class="btn" data-gact="volver">← Gastos</button></div>
  <h2>${g?'Gasto · '+esc(gTxt(g)):'Nuevo gasto'}</h2>
  <div class="card"><h3 style="margin-top:0">Justificante</h3>
    <div id="gdocs"></div>
    <div class="bar" style="margin-top:8px"><label class="btn" style="cursor:pointer">📷 Foto o PDF<input id="g_file" type="file" accept="image/*,application/pdf" multiple style="display:none"></label>
    <button class="btn" data-gact="leer"${gOcrFile?'':' disabled'} id="g_leer">🔍 Leer los datos de la foto</button></div>
    <p class="note" style="margin-bottom:0">Haz la foto recta y con buena luz. Las fotos se reducen para ocupar poco y se guardan en la nube privada, nunca en la web.</p></div>
  <div class="card"><h3 style="margin-top:0">Datos</h3><div class="grid">
    ${F('g_fecha','Fecha de la factura',o.fecha||today(),'type="date"')}${sel('g_doc','Documento',Object.entries(GDOC),o.doc||'fac')}
    ${F('g_pn','Proveedor',o.prov?.nombre||'')}${F('g_pnif','NIF del proveedor',o.prov?.nif||'')}
    ${F('g_num','Nº de factura o ticket',o.num||'')}${sel('g_cat','Categoría',Object.entries(GCAT),o.cat||'rep')}</div>
    <h3>Importes</h3>${L.map(linea).join('')}
    <p class="note">Si la factura tiene varios tipos de IVA, usa una línea para cada uno. La cuota se calcula sola: cámbiala si la factura pone otra.</p>
    <div class="grid">
    ${sel('g_ded','IVA deducible',[[100,'Sí, todo (100 %)'],[50,'La mitad (50 %, vehículo de uso mixto)'],[0,'No (ticket sin NIF, gasto personal…)']],num(o.pctDed??100))}
    ${sel('g_rt','Retención de IRPF',Object.entries(GRET),o.retTipo||'')}${F('g_ret','Retención (€)',nv(o.ret),'inputmode="decimal"')}
    ${F('g_tot','Total que pone la factura (para comprobar)',nv(o.totDoc),'inputmode="decimal"')}
    ${sel('g_pago','Forma de pago',GPAGO.map(p=>[p,p]),o.pago||'Tarjeta')}
    <label style="flex-direction:row;align-items:center;gap:8px"><input type="checkbox" id="g_inv"${o.inv?' checked':''} style="width:auto"> Bien de inversión (más de 3.005,06 € y dura más de un año)</label>
    ${F('g_notas','Notas',o.notas||'','w2')}</div>
    <div id="gav" style="margin-top:8px"></div>
    <div class="bar" style="margin-top:10px"><button class="btn p" data-gact="guardar">Guardar gasto</button><button class="btn" data-gact="volver">Cancelar</button>${g?'<button class="btn d" data-gact="borrar" style="margin-left:auto">Borrar</button>':''}</div></div>`;
}
function gLeer(){
  const lineas=[0,1,2].map(i=>({b:r2(num(V('gl_b'+i))),p:+V('gl_p'+i),c:V('gl_c'+i)===''?r2(num(V('gl_b'+i))*(+V('gl_p'+i))/100):r2(num(V('gl_c'+i)))})).filter(l=>l.b||l.c);
  return{fecha:V('g_fecha')||today(),doc:V('g_doc'),prov:{nombre:V('g_pn'),nif:gNif(V('g_pnif'))},num:V('g_num'),cat:V('g_cat'),lineas,
    pctDed:+V('g_ded'),retTipo:V('g_rt'),ret:r2(num(V('g_ret'))),totDoc:V('g_tot')===''?'':r2(num(V('g_tot'))),pago:V('g_pago'),inv:!!V('g_inv'),notas:V('g_notas')};
}
function gCuotaAuto(i){const b=num(V('gl_b'+i)),p=+V('gl_p'+i),c=$('#gl_c'+i);if(c)c.value=V('gl_b'+i)===''?'':String(r2(b*p/100)).replace('.',',')}
function gAviso(){
  const el=$('#gav');if(!el)return;const o=gLeer(),k=gCalc(o),w=[];
  const ok=t=>`<div class="note">✔ ${t}</div>`,wr=t=>`<div class="warn" style="margin:4px 0">${t}</div>`;
  let h=ok(`Base ${eur(k.base)} + IVA ${eur(k.cuota)}${k.ret?' − retención '+eur(k.ret):''} = <b>${eur(k.total)}</b>${o.pctDed<100?' · IVA deducible '+eur(k.cDed):''}`);
  if(o.totDoc!==''&&Math.abs(num(o.totDoc)-k.total)>0.02)h+=wr(`⚠ La factura dice ${eur(num(o.totDoc))} y los importes suman ${eur(k.total)}: revisa la base, la cuota o la retención.`);
  if(o.doc==='tic'&&o.pctDed>0)h+=wr('⚠ Un ticket normal no deja deducir el IVA. Solo vale si es una factura simplificada con el <b>NIF de la SL</b> y el IVA desglosado. Si no, pon «IVA deducible: No» y pide la factura la próxima vez.');
  if(o.doc==='fac'&&!o.prov.nif)h+=wr('⚠ Falta el NIF del proveedor: sin él la factura no vale para deducir.');
  if(o.prov.nif&&o.prov.nif===miNIF())h+=wr('⚠ Ese NIF es el de tu propia empresa: pon el del proveedor.');
  if(o.cat==='veh'&&o.pctDed===100)h+=wr('ℹ Vehículo: si es un turismo que también se usa para fines personales, Hacienda solo admite en principio el 50 % del IVA.');
  if(k.base>3005.06&&!o.inv&&(o.cat==='her'||o.cat==='otr'))h+=wr('ℹ Más de 3.005,06 €: si es una máquina o equipo que dura más de un año, marca «Bien de inversión».');
  if(o.retTipo==='alq'&&k.base&&!k.ret)h+=wr('⚠ Alquiler sin retención: si el arrendador no la aplica, compruébalo en su factura.');
  if(o.retTipo==='prof'&&k.base&&!k.ret)h+=wr('⚠ Marcaste profesional con retención pero la retención está a 0.');
  const dup=o.prov.nif&&o.num?GAS().find(g=>!g.deleted&&g.id!==curG&&gNif(g.prov?.nif)===o.prov.nif&&String(g.num).trim().toUpperCase()===o.num.toUpperCase()):null;
  if(dup)h+=wr(`⚠ Ya hay un gasto de este proveedor con el nº ${esc(o.num)} (${fd(dup.fecha)}). ¿Está repetido?`);
  if(o.fecha>today())h+=wr('⚠ La fecha es posterior a hoy.');
  el.innerHTML=h;
}
function gResumenDoc(k){
  const e=DB.cfg.empresa,css=`.doc{font:9.5pt/1.35 Arial,Helvetica,sans-serif;color:#111}.doc .page{padding:14mm 14mm;box-sizing:border-box;min-height:297mm}.doc h1{font-size:15pt;margin:0 0 1mm}.doc h2{font-size:11pt;margin:6mm 0 2mm;border-bottom:.3mm solid #111}.doc table{width:100%;border-collapse:collapse}.doc td,.doc th{padding:1mm 1.5mm;border-bottom:.2mm solid #ddd;text-align:left;vertical-align:top}.doc .n{text-align:right;white-space:nowrap}.doc .s{color:#555;font-size:8.5pt}`;
  const r=(a,b,c)=>`<tr><td style="width:16mm" class="s">${a}</td><td>${b}</td><td class="n"><b>${c}</b></td></tr>`;
  const dev=Object.entries(k.dev).sort((a,b)=>+a[0]-+b[0]).map(([p,o])=>{const c=CAS303[p];return r(c?c[0]+'·'+c[2]:'—','Base y cuota al '+p+' %',eur(o.b)+' · '+eur(o.c))}).join('');
  const gs=k.G.map(g=>{const c=gCalc(g);return`<tr><td>${fd(g.fecha)}</td><td>${esc(g.prov?.nombre||'')}<br><span class="s">${esc(g.prov?.nif||'')}${g.num?' · nº '+esc(g.num):''}</span></td><td class="n">${eur(c.base)}</td><td class="n">${eur(c.cuota)}${num(g.pctDed??100)<100?'<br><span class="s">ded. '+eur(c.cDed)+'</span>':''}</td><td class="n">${c.ret?eur(c.ret):''}</td><td class="n">${eur(c.total)}</td></tr>`}).join('');
  return{css,title:'Resumen '+QN[k.q]+' '+k.y,pages:[`<div class="page"><h1>Resumen fiscal · ${QN[k.q]} ${k.y}</h1><div class="s">${esc(e.nombre)} · NIF ${esc(e.cif)} · del ${fd(k.d)} al ${fd(k.h)} · preparado el ${fd(today())} · borrador orientativo: compruébalo antes de presentar</div>
  <h2>Modelo 303 (IVA) · plazo ${fd(gPlazo(k.y,k.q,'303'))}</h2><table>${dev||r('','Sin facturas emitidas','—')}${r('27','Total cuota devengada',eur(k.totDev))}${r('28·29','Deducible, operaciones corrientes',eur(k.dc.b)+' · '+eur(k.dc.c))}${k.di.b?r('30·31','Deducible, bienes de inversión',eur(k.di.b)+' · '+eur(k.di.c)):''}${r('45','Total a deducir',eur(k.totDed))}${r('46','Resultado',eur(k.res))}</table>
  <h2>Modelo 115 (retenciones del alquiler) · plazo ${fd(gPlazo(k.y,k.q,'115'))}</h2><table>${r('01','Nº de perceptores',k.m115.n)}${r('02','Base',eur(k.m115.b))}${r('03','Retenciones',eur(k.m115.r))}</table>
  ${k.m111.L.length?`<h2>Modelo 111 (retenciones a profesionales) · plazo ${fd(gPlazo(k.y,k.q,'111'))}</h2><table>${r('07','Nº de perceptores',k.m111.n)}${r('08','Percepciones',eur(k.m111.b))}${r('09','Retenciones',eur(k.m111.r))}</table>`:''}
  <h2>Gastos del trimestre (${k.G.length})</h2><table><tr><th>Fecha</th><th>Proveedor</th><th class="n">Base</th><th class="n">IVA</th><th class="n">Retención</th><th class="n">Total</th></tr>${gs||'<tr><td colspan="6">Sin gastos</td></tr>'}</table></div>`]};
}
function gCSV(k){
  const n=v=>String(r2(v).toFixed(2)).replace('.',','),q=v=>'"'+String(v??'').replace(/"/g,'""')+'"';
  const H=['Fecha','Nº factura','Proveedor','NIF proveedor','Documento','Categoría','Base imponible','Tipo IVA %','Cuota IVA','% deducible','Cuota deducible','Bien de inversión','Retención','Tipo de retención','Total','Forma de pago','Justificantes','Notas'];
  const R=[];
  for(const g of k.G){const c=gCalc(g),L=(g.lineas||[]).filter(l=>num(l.b)||num(l.c));
    L.forEach((l,i)=>R.push([fd(g.fecha),g.num,g.prov?.nombre,g.prov?.nif,GDOC[g.doc]||'',GCAT[g.cat]||'',n(l.b),l.p,n(l.c),num(g.pctDed??100),n(num(l.c)*num(g.pctDed??100)/100),g.inv?'Sí':'No',i?'':n(c.ret),i?'':(GRET[g.retTipo||'']||''),i?'':n(c.total),g.pago,i?'':num(g.ndocs)||(g.docsL||[]).length,i?'':g.notas||'']))}
  const T=['TOTAL','','','','','',n(k.G.reduce((t,g)=>t+gCalc(g).base,0)),'',n(k.G.reduce((t,g)=>t+gCalc(g).cuota,0)),'',n(k.G.reduce((t,g)=>t+gCalc(g).cDed,0)),'',n(k.G.reduce((t,g)=>t+gCalc(g).ret,0)),'',n(k.G.reduce((t,g)=>t+gCalc(g).total,0)),'','',''];
  return'﻿'+[H,...R,T].map(r=>r.map(q).join(';')).join('\r\n');
}
/* zip sin compresión (las fotos ya van comprimidas) */
const CRC=(()=>{const t=new Uint32Array(256);for(let n=0;n<256;n++){let c=n;for(let k=0;k<8;k++)c=c&1?0xEDB88320^(c>>>1):c>>>1;t[n]=c>>>0}return t})();
function crc32(a){let c=0xFFFFFFFF;for(let i=0;i<a.length;i++)c=CRC[(c^a[i])&255]^(c>>>8);return(c^0xFFFFFFFF)>>>0}
function zipStore(files){
  const enc=new TextEncoder(),parts=[],cen=[];let off=0;
  const u16=v=>[v&255,(v>>>8)&255],u32=v=>[v&255,(v>>>8)&255,(v>>>16)&255,(v>>>24)&255];
  const d=new Date(),dt=((d.getHours()<<11)|(d.getMinutes()<<5)|(d.getSeconds()>>1)),dd=(((d.getFullYear()-1980)<<9)|((d.getMonth()+1)<<5)|d.getDate());
  for(const f of files){const nm=enc.encode(f.name),c=crc32(f.data),sz=f.data.length;
    const h=new Uint8Array([...u32(0x04034b50),...u16(20),...u16(0x0800),...u16(0),...u16(dt),...u16(dd),...u32(c),...u32(sz),...u32(sz),...u16(nm.length),...u16(0)]);
    parts.push(h,nm,f.data);
    cen.push(new Uint8Array([...u32(0x02014b50),...u16(20),...u16(20),...u16(0x0800),...u16(0),...u16(dt),...u16(dd),...u32(c),...u32(sz),...u32(sz),...u16(nm.length),...u16(0),...u16(0),...u16(0),...u16(0),...u32(0),...u32(off)]),nm);
    off+=h.length+nm.length+sz}
  const cs=cen.reduce((t,a)=>t+a.length,0);
  return new Blob([...parts,...cen,new Uint8Array([...u32(0x06054b50),...u16(0),...u16(0),...u16(files.length),...u16(files.length),...u32(cs),...u32(off),...u16(0)])],{type:'application/zip'});
}
const nomArch=s=>String(s||'').normalize('NFD').replace(/[̀-ͯ]/g,'').replace(/[^A-Za-z0-9 ._-]+/g,' ').replace(/\s+/g,' ').trim().slice(0,60)||'doc';
async function gZip(k){
  const files=[],usados=new Set();
  for(const g of k.G){let L;try{L=await gDocsDe(g)}catch(e){throw new Error('sin conexión con la nube')}
    L.forEach((x,i)=>{const ext=/^data:application\/pdf/.test(x.d)?'pdf':'jpg';let nm=nomArch(g.fecha+' '+(g.prov?.nombre||'')+(g.num?' '+g.num:''))+(L.length>1?' ('+(i+1)+')':'')+'.'+ext;
      while(usados.has(nm))nm=nm.replace(/(\.\w+)$/,'_$1');usados.add(nm);
      const b=atob(x.d.split(',')[1]),a=new Uint8Array(b.length);for(let j=0;j<b.length;j++)a[j]=b.charCodeAt(j);files.push({name:nm,data:a})})}
  return files;
}

/* ---------- acciones ---------- */
document.addEventListener('input',e=>{if(view!=='gasto'||!e.target.closest('#main'))return;const m=e.target.id.match(/^gl_b(\d)$/);if(m)gCuotaAuto(+m[1]);gAviso()});
document.addEventListener('change',async e=>{
  if(view==='gastos'&&(e.target.id==='g_qy'||e.target.id==='g_qq')){gSel={y:+V('g_qy'),q:+V('g_qq')};render();return}
  if(view!=='gasto'||!e.target.closest('#main'))return;const t=e.target;
  const m=t.id.match(/^gl_p(\d)$/);if(m)gCuotaAuto(+m[1]);
  if(t.id==='g_rt'){const b=gCalc(gLeer()).base,p=t.value==='alq'?num(alqCfg().ret??19):t.value==='prof'?15:0;$('#g_ret').value=p&&b?String(r2(b*p/100)).replace('.',','):'';if(t.value==='alq'&&V('g_cat')!=='alq')$('#g_cat').value='alq'}
  if(t.id==='g_doc'&&t.value==='tic'&&$('#g_ded'))$('#g_ded').value='0';
  if(t.id==='g_cat'&&t.value==='veh'&&$('#g_ded')&&V('g_ded')==='100')$('#g_ded').value='50';
  if(t.id==='g_file'){const fs=[...t.files];t.value='';let n=0;
    for(const f of fs){try{gDocsNew.push(await gComprimir(f));n++;if(/^image\//.test(f.type))gOcrFile=f}catch(x){toast('«'+f.name+'»: '+x.message)}}
    if(n){gDocsPintar();const b=$('#g_leer');if(b&&gOcrFile)b.disabled=false;toast(n+' justificante'+(n>1?'s':'')+' añadido'+(n>1?'s':'')+(gOcrFile?': pulsa «Leer los datos» si quieres':''))}}
  gAviso();
});
document.addEventListener('click',async e=>{
  const r=e.target.closest('[data-gir]');if(r&&view==='gastos'){curG=r.dataset.gir;gDraft=null;gDocsNew=[];gOcrFile=null;go('gasto');return}
  const vd=e.target.closest('[data-gver]');if(vd&&view==='gasto'){const L=$('#gdocs')?._docs||[];gVerDoc(L.find(x=>x.id===vd.dataset.gver));return}
  const qt=e.target.closest('[data-gquita]');if(qt&&view==='gasto'){gDocsNew=gDocsNew.filter(x=>x.id!==qt.dataset.gquita);if(!gDocsNew.length)gOcrFile=null;gDocsPintar();return}
  const b=e.target.closest('[data-gact]');if(!b)return;const a=b.dataset.gact;
  if(a==='nuevo'){curG=null;gDraft=null;gDocsNew=[];gOcrFile=null;go('gasto');return}
  if(a==='alquiler'){const c=alqCfg(),base=r2(num(c.base)),iva=num(c.iva??21),ret=num(c.ret??19),mes=today().slice(0,7);
    curG=null;gDocsNew=[];gOcrFile=null;
    gDraft={fecha:mes+'-01',doc:'rec',cat:'alq',prov:{nombre:c.nombre||'',nif:gNif(c.nif)},num:'',lineas:[{b:base,p:iva,c:r2(base*iva/100)}],pctDed:100,retTipo:ret?'alq':'',ret:r2(base*ret/100),totDoc:'',pago:c.pago||'Transferencia',notas:'Alquiler del local · '+['enero','febrero','marzo','abril','mayo','junio','julio','agosto','septiembre','octubre','noviembre','diciembre'][+mes.slice(5)-1]+' '+mes.slice(0,4)};
    go('gasto');toast('Recibo del alquiler preparado: comprueba la fecha y añade el justificante');return}
  if(a==='volver'){gDraft=null;gDocsNew=[];gOcrFile=null;go('gastos');return}
  if(a==='leer'){gLeerTicket();return}
  if(a==='alqGuardar'){const nb=r2(num(V('ga_base'))),nif=gNif(V('ga_nif'));
    if(nb<0){toast('Renta no válida');return}
    DB.cfg.alq={desde:alqCfg().desde||today().slice(0,7),nombre:V('ga_nombre'),nif,base:nb,iva:+V('ga_iva'),ret:r2(num(V('ga_ret'))),pago:V('ga_pago')};st().cfgDirty=true;await save();render();toast('Alquiler guardado');return}
  if(a==='guardar'){
    const o=gLeer(),k=gCalc(o),falta=[];
    if(!o.prov.nombre)falta.push('proveedor');if(!o.lineas.length||!(k.base||k.cuota))falta.push('importe');if(!o.fecha)falta.push('fecha');
    if(falta.length){toast('Falta: '+falta.join(', '));return}
    if(o.doc==='fac'&&!o.prov.nif&&!(await confirmar('La factura no tiene el NIF del proveedor. ¿Guardar igualmente?')))return;
    if(o.totDoc!==''&&Math.abs(num(o.totDoc)-k.total)>0.02&&!(await confirmar(`Los importes suman ${eur(k.total)} y la factura dice ${eur(num(o.totDoc))}. ¿Guardar igualmente?`)))return;
    let g=curG?GAS().find(x=>x.id===curG):null;
    if(!g){g={id:uid(),creado:new Date().toISOString(),por:quien(),ndocs:0};GAS().push(g)}
    Object.assign(g,o);
    if(gDocsNew.length){g.docsL=[...(g.docsL||[]),...gDocsNew];g.ndocs=num(g.ndocs)+gDocsNew.length}
    g._t=new Date().toISOString();
    gDocsNew=[];gOcrFile=null;gDraft=null;await save();
    const[y,mo]=[+g.fecha.slice(0,4),+g.fecha.slice(5,7)];gSel={y,q:Math.floor((mo-1)/3)};
    go('gastos');toast('Gasto guardado'+(g.ndocs?'':' (sin justificante: añádelo cuando puedas)'));return}
  if(a==='borrar'){const g=GAS().find(x=>x.id===curG);if(!g)return;
    if(!(await confirmar('¿Borrar este gasto y sus justificantes? No se puede deshacer.')))return;
    g.deleted=true;delete g.docsL;g._t=new Date().toISOString();await save();go('gastos');toast('Gasto borrado');return}
  const{y,q}=qSel(),k=trimCalc(y,q),nm=`${y} ${q+1}T`;
  if(a==='csv'){bajar(new Blob([gCSV(k)],{type:'text/csv;charset=utf-8'}),'Facturas recibidas '+nm+'.csv');return}
  if(a==='resumen'){verDoc(gResumenDoc(k),'Resumen fiscal '+nm+'.pdf','Resumen del '+QN[q]+' '+y);return}
  if(a==='zip'){if(!k.G.length){toast('No hay gastos en este trimestre');return}toast('Preparando los justificantes…');
    try{const f=await gZip(k);if(!f.length){toast('Ningún gasto del trimestre tiene justificante');return}bajar(zipStore(f),'Justificantes '+nm+'.zip');toast(f.length+' justificantes en el zip')}
    catch(x){toast('No se pudo preparar el zip: '+x.message)}return}
});
/* candado: la pestaña se ve siempre; al entrar pide la contraseña del Modo Dios una vez (hasta cerrar la app) */
let gastosOK=false;
async function gastosAbrir(){
  if(gastosOK||diosOn()||!diosPuesta()){gastosOK=true;go('gastos');return}
  const d=$('#dlg');d.className='';
  const pw=await new Promise(ok=>{d.innerHTML=`<p style="margin-top:0"><b>🔒 Gastos</b></p><p class="note">Escribe la contraseña del Modo Dios. Queda abierto hasta que cierres la app.</p><label>Contraseña<input id="gpw" type="password" autocomplete="current-password"></label><div class="bar" style="justify-content:flex-end;margin-top:8px"><button class="btn" value="">Cancelar</button><button class="btn p" value="ok">Entrar</button></div>`;
    d.onclick=e=>{const b=e.target.closest('button');if(!b)return;const v=b.value?$('#gpw').value:'';d.close();ok(v)};d.showModal();setTimeout(()=>$('#gpw')?.focus(),50);
    $('#gpw').onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();const v=$('#gpw').value;d.close();ok(v)}}});
  if(!pw)return;
  if(!(await diosComprobar(pw))){if(diosFallos.n<5)toast('Contraseña incorrecta');return}
  gastosOK=true;go('gastos');
}
document.addEventListener('click',e=>{const b=e.target.closest('nav button[data-v="gastos"]');if(!b)return;e.preventDefault();e.stopImmediatePropagation();gastosAbrir()},true);
