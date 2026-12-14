/* ELDOMTECS SAT · módulo historial (se carga después de core.js) */
SAT_MODS.historial={n:'Historial de facturas antiguas (importación de Contasimple)',v:'1.0'};
/* ================= HISTORIAL CONTASIMPLE =================
   Importa el Excel «Exportación avanzada» de Contasimple (Listado Facturas con detalle y cobros) y lo guarda
   como historial de SOLO CONSULTA: buscar facturas antiguas de un cliente (garantías, reclamaciones) y rellenar
   sus datos al escribir su NIF. No cuenta para los impuestos de la app. El archivo se lee en el propio aparato. */
const HIST=()=>DB.hist||(DB.hist=[]);
let histQ='',histY='',histErr='',histUlt=null;
const HIST_GEN=/CLIENTES?\s+VARIOS|CONTADO|PARTICULAR(ES)?$/i;

/* ---------- leer un .xlsx sin librerías (zip + XML) ---------- */
async function unzipXlsx(buf){
  const u8=new Uint8Array(buf),dv=new DataView(buf),out={};
  let e=-1;for(let i=u8.length-22;i>=Math.max(0,u8.length-66000);i--){if(dv.getUint32(i,true)===0x06054b50){e=i;break}}
  if(e<0)throw new Error('no es un archivo .xlsx válido');
  const n=dv.getUint16(e+10,true);let p=dv.getUint32(e+16,true);const dec=new TextDecoder();
  for(let k=0;k<n;k++){
    if(dv.getUint32(p,true)!==0x02014b50)throw new Error('zip dañado');
    const met=dv.getUint16(p+10,true),cs=dv.getUint32(p+20,true),nl=dv.getUint16(p+28,true),xl=dv.getUint16(p+30,true),cl=dv.getUint16(p+32,true),lo=dv.getUint32(p+42,true);
    const name=dec.decode(u8.subarray(p+46,p+46+nl));p+=46+nl+xl+cl;
    if(!/\.(xml|rels)$/i.test(name))continue;
    const ln=dv.getUint16(lo+26,true),lx=dv.getUint16(lo+28,true),d=u8.subarray(lo+30+ln+lx,lo+30+ln+lx+cs);
    if(met===0)out[name]=dec.decode(d);
    else if(met===8){const s=new Blob([d]).stream().pipeThrough(new DecompressionStream('deflate-raw'));out[name]=await new Response(s).text()}
  }
  return out;
}
function xlsxHojas(files){
  const P=new DOMParser(),X=t=>P.parseFromString(t,'application/xml');
  const ss=files['xl/sharedStrings.xml']?[...X(files['xl/sharedStrings.xml']).getElementsByTagName('si')].map(si=>[...si.getElementsByTagName('t')].map(t=>t.textContent).join('')):[];
  const wb=X(files['xl/workbook.xml']||''),rels=X(files['xl/_rels/workbook.xml.rels']||''),rmap={};
  for(const r of rels.getElementsByTagName('Relationship'))rmap[r.getAttribute('Id')]=r.getAttribute('Target');
  const hojas={};
  for(const s of wb.getElementsByTagName('sheet')){
    const rid=s.getAttribute('r:id')||s.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships','id');
    let t=rmap[rid]||'';t=t.replace(/^\//,'');if(!t.startsWith('xl/'))t='xl/'+t;
    const doc=files[t];if(!doc)continue;const filas=[];
    for(const row of X(doc).getElementsByTagName('row')){const r=+row.getAttribute('r'),o={};
      for(const c of row.getElementsByTagName('c')){const ref=c.getAttribute('r')||'',col=ref.replace(/\d+/g,''),ty=c.getAttribute('t');
        const v=c.getElementsByTagName('v')[0]?.textContent;let val;
        if(ty==='s')val=ss[+v]??'';else if(ty==='inlineStr')val=[...c.getElementsByTagName('t')].map(x=>x.textContent).join('');else if(ty==='str'||ty==='b')val=v??'';else val=v===undefined?'':(isNaN(+v)?v:+v);
        o[col]=val}
      filas[r]=o}
    hojas[s.getAttribute('name')]=filas}
  return hojas;
}
/* ---------- convertir las filas de Contasimple en facturas ---------- */
const csTxt=v=>String(v??'').replace(/_x000D_/g,'').replace(/\r/g,'').replace(/[ \t]+\n/g,'\n').trim();
const csNum=v=>{if(typeof v==='number')return v;let s=String(v||'').replace(/[€%\s]/g,'');if(!s)return 0;if(/,\d{1,2}$/.test(s)||/,/.test(s)&&!/\.\d{1,2}$/.test(s))s=s.replace(/\./g,'').replace(',','.');else s=s.replace(/,/g,'');const n=parseFloat(s);return isFinite(n)?n:0};
const csPct=v=>{const n=csNum(v);return typeof v==='number'&&n>0&&n<1?r2(n*100):r2(n)};
const csFecha=v=>{if(typeof v==='number'&&v>20000&&v<80000){const d=new Date(Date.UTC(1899,11,30)+v*864e5);return d.toISOString().slice(0,10)}
  const m=String(v||'').match(/(\d{1,2})\/(\d{1,2})\/(\d{4})/);return m?m[3]+'-'+pad(+m[2])+'-'+pad(+m[1]):''};
function csFacturas(filas){
  let hdr=-1;for(let r=1;r<Math.min(filas.length,15);r++){const f=filas[r]||{};if(/TIPO\s*L/i.test(f.B||'')&&/N[ÚU]MERO/i.test(f.C||'')){hdr=r;break}}
  if(hdr<0)throw new Error('no encuentro la cabecera (columna B «Tipo línea» y C «Número»). ¿Es la «Exportación avanzada» de Contasimple con «Listado Facturas» marcado?');
  const F=new Map();let cur=null;
  for(let r=hdr+1;r<filas.length;r++){const x=filas[r];if(!x)continue;const tipo=csTxt(x.B).toLowerCase(),num=csTxt(x.C);if(!num)continue;
    let f=F.get(num);
    if(!f){f={id:'cs-'+num,num,fecha:'',venc:'',estado:'',cli:{},lineas:[],base:0,iva:0,retPct:0,ret:0,total:0,notas:'',notasP:'',cobros:[],origen:'Contasimple'};F.set(num,f)}
    if(tipo.startsWith('cabecera')){
      f.fecha=csFecha(x.D);f.venc=csFecha(x.E);f.estado=csTxt(x.F);f.base=r2(csNum(x.Q));f.iva=r2(csNum(x.R));f.retPct=csPct(x.T);f.ret=r2(csNum(x.U));f.total=r2(csNum(x.V));
      f.tipoOp=csTxt(x.Y);f.cli={nombre:csTxt(x.AI),nif:csTxt(x.AJ).toUpperCase().replace(/[^A-Z0-9]/g,''),dom:csTxt(x.AK),cp:csTxt(x.AL),pob:csTxt(x.AM),prov:csTxt(x.AN),pais:csTxt(x.AO),tel:csTxt(x.AP)};
      f.notas=csTxt(x.AQ);f.notasP=csTxt(x.AR);f.rebu=/R[ÉE]GIMEN\s+ESPECIAL/i.test(f.notas);cur=f}
    if((tipo.startsWith('detalle')||tipo.startsWith('cabecera'))&&(csTxt(x.I)||csNum(x.M))){
      f.lineas.push({c:csTxt(x.I),pu:r2(csNum(x.J)),q:csNum(x.K)||1,dto:csPct(x.L),b:r2(csNum(x.M)),p:csPct(x.N),cu:r2(csNum(x.O)),desc:csTxt(x.P)})}
    if(tipo.startsWith('cobro')&&(csNum(x.AT)||csFecha(x.AS)))f.cobros.push({f:csFecha(x.AS),imp:r2(csNum(x.AT)),met:csTxt(x.AU),tipo:csTxt(x.AV)});
    if(!f.fecha)f.fecha=csFecha(x.D);
  }
  return[...F.values()].filter(f=>f.fecha);
}
async function histImportar(file){
  const files=await unzipXlsx(await file.arrayBuffer()),hojas=xlsxHojas(files);
  const nom=Object.keys(hojas).find(n=>/EMITIDAS/i.test(n))||Object.keys(hojas)[0];
  if(!nom)throw new Error('el archivo no tiene hojas');
  const L=csFacturas(hojas[nom]);if(!L.length)throw new Error('no he encontrado facturas en la hoja «'+nom+'»');
  const H=HIST();let nuevas=0,act=0;const t=new Date().toISOString();
  for(const f of L){f._t=t;const i=H.findIndex(x=>x.id===f.id);if(i<0){H.push(f);nuevas++}else if(stable(H[i])!==stable({...f,_t:H[i]._t})){H[i]=f;act++}}
  H.sort((a,b)=>(b.fecha+b.num).localeCompare(a.fecha+a.num));
  const ys=[...new Set(L.map(f=>f.fecha.slice(0,4)))].sort();
  return{hoja:nom,n:L.length,nuevas,act,ys,tot:r2(L.reduce((s,f)=>s+f.total,0))};
}

/* ---------- sincronización (tabla sat_hist): se sube por tandas ---------- */
async function syncHist(){
  if(!SB||!cloudOn())return false;
  const S=DB.syncH||(DB.syncH={h:{},last:''});let ch=false;
  const pend=HIST().filter(f=>S.h[f.id]!==hsh(stable(f)));
  for(let i=0;i<pend.length;i+=200){const tanda=pend.slice(i,i+200);
    const{error}=await SB.from('sat_hist').upsert(tanda.map(f=>({id:f.id,data:f})));if(error)throw error;
    for(const f of tanda)S.h[f.id]=hsh(stable(f))}
  let more=true;
  while(more){const{data,error}=await SB.from('sat_hist').select('id,data,updated_at').gt('updated_at',S.last||'1970-01-01T00:00:00Z').order('updated_at',{ascending:true}).limit(1000);
    if(error)throw error;more=(data||[]).length===1000;
    for(const r of data||[]){const H=HIST(),i=H.findIndex(x=>x.id===r.id);if(i<0||(r.data._t||'')>(H[i]._t||'')){if(i<0)H.push(r.data);else H[i]=r.data;ch=true}
      S.h[r.id]=hsh(stable(r.data));S.last=r.updated_at}}
  if(ch)HIST().sort((a,b)=>(b.fecha+b.num).localeCompare(a.fecha+a.num));
  return ch;
}

/* ---------- búsquedas ---------- */
const histNorm=s=>String(s||'').normalize('NFD').replace(/[̀-ͯ]/g,'').toLowerCase();
function histPorNIF(nif){const n=nifN(nif);if(n.length<8)return[];return HIST().filter(f=>nifN(f.cli?.nif)===n&&!HIST_GEN.test(f.cli?.nombre||''))}
function histBuscar(q,y){
  const t=histNorm(q).trim(),ws=t.split(/\s+/).filter(Boolean),nq=nifN(q);
  return HIST().filter(f=>{if(y&&!f.fecha.startsWith(y))return false;if(!ws.length)return true;
    if(nq.length>=5&&nifN(f.cli?.nif).includes(nq))return true;
    const s=histNorm([f.num,f.cli?.nombre,f.cli?.nif,f.cli?.tel,f.cli?.dom,f.cli?.pob,f.notas,f.notasP,...f.lineas.map(l=>l.c+' '+l.desc)].join(' '));
    return ws.every(w=>s.includes(w))});
}
function histVer(id){
  const f=HIST().find(x=>x.id===id);if(!f)return;const d=$('#dlg');d.className='';
  const c=f.cli||{};
  d.innerHTML=`<div class="bar" style="margin-bottom:6px"><b style="margin-right:auto">Factura ${esc(f.num)} · ${fd(f.fecha)}</b><button class="btn" value="x">Cerrar</button></div>
  <p class="note" style="margin:0 0 8px">Historial de ${esc(f.origen||'Contasimple')} · solo consulta${f.rebu?' · <b>usado (REBU)</b>':''}${f.estado?' · '+esc(f.estado):''}</p>
  <div class="card" style="margin:0 0 8px"><b>${esc(c.nombre||'(sin nombre)')}</b>${c.nif?' · '+esc(c.nif):''}<br><span class="note">${esc([c.dom,c.cp,c.pob,c.prov].filter(Boolean).join(', '))}${c.tel?' · ☎ '+esc(c.tel):''}</span></div>
  <table style="width:100%;border-collapse:collapse;font-size:14px">${f.lineas.map(l=>`<tr><td style="padding:4px 0;border-bottom:1px solid var(--line)">${esc(l.c)}${l.desc?`<br><span class="note">${esc(l.desc)}</span>`:''}</td><td class="n" style="white-space:nowrap;padding-left:8px;border-bottom:1px solid var(--line)">${l.q!==1?String(l.q).replace('.',',')+' × ':''}${eur(l.pu)}${l.dto?' −'+l.dto+' %':''}<br><span class="note">IVA ${l.p} %</span></td><td class="n" style="padding-left:8px;border-bottom:1px solid var(--line)"><b>${eur(l.b)}</b></td></tr>`).join('')}</table>
  <p style="text-align:right;margin:8px 0">Base ${eur(f.base)} · IVA ${eur(f.iva)}${f.ret?' · retención '+eur(f.ret):''} · <b>Total ${eur(f.total)}</b></p>
  ${f.cobros.length?`<p class="note" style="margin:0">Cobros: ${f.cobros.map(x=>fd(x.f)+' '+eur(x.imp)+' ('+esc(x.tipo||x.met||'')+')').join(' · ')}</p>`:''}
  ${f.notas?`<p class="note">Notas: ${esc(f.notas)}</p>`:''}${f.notasP?`<p class="note">Notas privadas: ${esc(f.notasP)}</p>`:''}
  ${garantiaTxt(f)}`;
  d.onclick=e=>{if(e.target.closest('button[value=x]'))d.close()};d.showModal();
}
function garantiaTxt(f){
  const usado=f.rebu||f.lineas.some(l=>/OCASI[OÓ]N|SEMINUEV|USAD/i.test(l.c));
  const txt=[f.notas,...f.lineas.map(l=>l.c+' '+l.desc)].join(' '),m=txt.match(/(\d{1,2})\s*MES(?:ES)?\s*(?:DE\s*)?GARANT|GARANT[IÍ]A\s*(?:DE\s*)?(\d{1,2})\s*MES/i),dice=m?+(m[1]||m[2]):0;
  const meses=usado?Math.max(12,dice):(dice||3);
  const fin=addD(f.fecha,Math.round(meses*30.44)),dd=diffD(today(),fin);
  const avisoUsado=usado&&dice&&dice<12?` La factura dice ${dice} meses, pero para un consumidor la garantía legal mínima de un bien de segunda mano es de 1 año.`:'';
  return`<div class="${dd>=0?'warn':''}" style="${dd>=0?'':'margin-top:6px'}" ><span class="note">Garantía orientativa: ${meses} meses${usado?' (aparato usado)':' (reparación)'} → hasta el ${fd(fin)}. ${dd>=0?'<b>Todavía en garantía</b> (quedan '+dd+' días).':'Ya vencida.'}${avisoUsado} Comprueba lo que pone la propia factura.</span></div>`;
}

/* ---------- vista ---------- */
function vHist(){
  const H=HIST(),ys=[...new Set(H.map(f=>f.fecha.slice(0,4)))].sort().reverse(),R=histBuscar(histQ,histY),N=200;
  const fila=f=>`<div class="it" data-hver="${esc(f.id)}"><div class="c">${esc(f.num)}<br><span class="note" style="font-weight:400">${fd(f.fecha)}</span></div>
    <div><b>${esc(f.cli?.nombre||'(sin nombre)')}</b>${f.cli?.nif?' <span class="note">'+esc(f.cli.nif)+'</span>':''}${f.rebu?' <span class="note">· usado</span>':''}<br><span class="note">${esc(f.lineas.map(l=>l.c).filter(Boolean).join(' · ').slice(0,140))}</span></div><div class="c">${eur(f.total)}</div></div>`;
  return`<div class="bar" style="margin-bottom:8px"><button class="btn" data-hact="volver">← Registro</button></div>
  <h2>Historial de facturas antiguas<button class="hl" data-help="historial" aria-label="Ayuda">?</button></h2>
  ${histErr?`<div class="warn">${esc(histErr)}</div>`:''}
  ${histUlt?`<div class="card" style="border-color:#1a7f37"><b>✔ Importado</b> de la hoja «${esc(histUlt.hoja)}»: ${histUlt.n} facturas (${histUlt.ys.join(', ')}) · ${histUlt.nuevas} nuevas · ${histUlt.act} actualizadas · total ${eur(histUlt.tot)}</div>`:''}
  <div class="card"><div class="bar"><input id="h_q" placeholder="Buscar: nombre, NIF, teléfono, nº de factura o reparación…" value="${esc(histQ)}" style="flex:1 1 260px">
    <select id="h_y" style="flex:0 1 120px"><option value="">Todos los años</option>${ys.map(y=>`<option${y===histY?' selected':''}>${y}</option>`).join('')}</select></div>
    <p class="note" style="margin:8px 0 0">${H.length?`${H.length} facturas antiguas guardadas. Se muestran ${Math.min(R.length,N)} de ${R.length}.`:'Todavía no hay historial: impórtalo abajo.'} Solo consulta: no cuentan para los impuestos de la app.</p></div>
  <div id="h_res">${R.slice(0,N).map(fila).join('')}</div>
  <details class="card"${H.length?'':' open'}><summary><b>Importar de Contasimple</b></summary>
    <ol class="note" style="margin:8px 0;padding-left:18px"><li>En Contasimple: Ventas → Exportar → <b>Exportación avanzada</b>.</li><li>Arriba a la derecha elige el año. Marca <b>Listado Facturas</b>, <b>Incluir el detalle de las facturas</b> y <b>de los Pagos/Cobros</b>. Formato Excel.</li><li>Elige aquí el archivo. Puedes importar un año detrás de otro; si repites uno, se actualiza sin duplicar.</li></ol>
    <label class="btn p" style="cursor:pointer;display:inline-block">📥 Elegir el Excel de Contasimple<input id="h_file" type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" style="display:none"></label>
    <p class="note" style="margin-bottom:0">El archivo se lee en este aparato; no se envía a ningún sitio salvo a vuestra nube privada de Supabase, como el resto de datos. No se guardan números de cuenta ni de tarjeta.</p></details>`;
}
function histPintarRes(){const b=$('#h_res');if(!b)return;const R=histBuscar(histQ,histY),N=200;
  const tmp=document.createElement('div');tmp.innerHTML=vHist();b.replaceWith(tmp.querySelector('#h_res'));
  const n=$('#main .card .note');if(n&&HIST().length)n.textContent=`${HIST().length} facturas antiguas guardadas. Se muestran ${Math.min(R.length,N)} de ${R.length}. Solo consulta: no cuentan para los impuestos de la app.`}
document.addEventListener('input',e=>{if(view==='hist'&&e.target.id==='h_q'){histQ=e.target.value;histPintarRes()}});
document.addEventListener('change',async e=>{
  if(view!=='hist')return;
  if(e.target.id==='h_y'){histY=e.target.value;histPintarRes();return}
  if(e.target.id==='h_file'){const f=e.target.files[0];e.target.value='';if(!f)return;
    if(!(diosOn()||(typeof gastosOK!=='undefined'&&gastosOK))){toast('Para importar, activa el Modo Dios (o entra antes en Gastos con la contraseña)');return}
    toast('Leyendo el Excel…');
    try{histUlt=await histImportar(f);histErr='';await save();render();toast('Historial importado: '+histUlt.n+' facturas')}
    catch(x){console.log(x);histErr='No se pudo importar: '+(x.message||x);render()}}
});
document.addEventListener('click',e=>{
  if(view==='hist'){const v=e.target.closest('[data-hver]');if(v){histVer(v.dataset.hver);return}
    const a=e.target.closest('[data-hact]');if(a?.dataset.hact==='volver'){go('reg');return}}
  const b=e.target.closest('[data-hnif]');if(b){e.preventDefault();histListaNIF(b.dataset.hnif)}
});
function histListaNIF(nif){
  const L=histPorNIF(nif);if(!L.length)return;const d=$('#dlg');d.className='';
  d.innerHTML=`<div class="bar" style="margin-bottom:6px"><b style="margin-right:auto">${esc(L[0].cli.nombre)} · ${L.length} factura${L.length>1?'s':''} antigua${L.length>1?'s':''}</b><button class="btn" value="x">Cerrar</button></div>
  ${L.map(f=>`<div class="it" data-hver2="${esc(f.id)}" style="margin-bottom:6px"><div class="c">${esc(f.num)}<br><span class="note" style="font-weight:400">${fd(f.fecha)}</span></div><div class="note">${esc(f.lineas.map(l=>l.c).join(' · ').slice(0,120))}</div><div class="c">${eur(f.total)}</div></div>`).join('')}`;
  d.onclick=e=>{if(e.target.closest('button[value=x]')){d.close();return}const r=e.target.closest('[data-hver2]');if(r){d.close();histVer(r.dataset.hver2)}};d.showModal();
}
