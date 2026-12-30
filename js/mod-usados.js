/* ELDOMTECS SAT · módulo usados (se carga después de core.js) */
SAT_MODS.usados={n:'Usados: compra y venta (REBU)',v:'1.0'};
/* ================= USADOS: COMPRA A PARTICULARES Y VENTA (REBU) ================= */
/* Compra: documento de compra (serie C) firmado por el vendedor.
   Venta: factura en régimen especial de bienes usados (serie FU), sin IVA desglosado (art. 138 Ley 37/1992),
          o, si se renuncia, factura normal (F / FS) con IVA. El margen, la base y la cuota se calculan por dentro
          para el libro REBU (art. 51 Reglamento IVA) y el modelo 303. */
const USD=()=>DB.usados||(DB.usados=[]);
let curU=null,usadosErr='';
const uTouch=u=>{u._t=new Date().toISOString()};
const uLog=(u,t)=>{(u.hist=u.hist||[]).push({t:new Date().toISOString(),q:quien()||'',txt:t})};
const UEST={stock:'A la venta',vendido:'Vendido',anulado:'Compra anulada',piezas:'Para piezas'};
const uAp=u=>apTxt(u.ap)+(u.ap.nserie?' · S/N '+u.ap.nserie:'');
function rebuCalc(compra,venta){const iva=DB.cfg.iva||21,m=r2(num(venta)-num(compra)),base=m>0?r2(m*100/(100+iva)):0;return{margen:m,base,cuota:r2(Math.max(0,m)-base),ivaPct:iva}}
const uFacActiva=u=>(u.facturas||[]).filter(f=>f.serie!=='FR'&&!f.anulada).slice(-1)[0]||null;

/* ---------- sincronización (tabla sat_usados) ---------- */
async function syncUsados(){
  if(!SB||!cloudOn())return false;
  const S=DB.syncU||(DB.syncU={h:{},last:''});let ch=false;
  for(const u of USD()){const h=hsh(stable(u));if(S.h[u.id]!==h){const{error}=await SB.from('sat_usados').upsert({id:u.id,data:u,deleted:!!u.deleted});if(error)throw error;S.h[u.id]=h}}
  const{data,error}=await SB.from('sat_usados').select('id,data,updated_at').gt('updated_at',S.last||'1970-01-01T00:00:00Z').order('updated_at',{ascending:true});
  if(error)throw error;
  for(const r of data||[]){const L=USD(),i=L.findIndex(x=>x.id===r.id),loc=i>=0?L[i]:null;
    if(!loc||(r.data._t||'')>(loc._t||'')){if(i>=0)L[i]=r.data;else L.push(r.data);ch=true}
    S.h[r.id]=hsh(stable(i>=0?L[i]:r.data));S.last=r.updated_at}
  return ch;
}

/* ---------- vistas ---------- */
function vUsados(){
  const L=USD().filter(u=>!u.deleted),st=L.filter(u=>u.estado==='stock'),vd=L.filter(u=>u.estado==='vendido').slice(-30).reverse(),pz=L.filter(u=>u.estado==='piezas').slice(-30).reverse();
  const fila=u=>{const f=uFacActiva(u);return`<div class="it" data-uir="${esc(u.id)}" style="cursor:pointer"><div class="c">${esc(u.compra.num||'(sin documento)')} <span class="note">${fd(u.compra.fecha)}</span></div>
    <div><b>${u.compra.donacion?'🎁 ':''}${esc(uAp(u))}</b><br><span class="note">${u.compra.donacion?'Donado por '+esc(u.compra.vend.nombre):'Comprado a '+esc(u.compra.vend.nombre)+' por '+eur(u.compra.precio)}${f?' · vendido '+fd(f.fecha)+' por '+eur(f.total)+' ('+esc(f.num)+')':''}</span></div></div>`};
  return`<h2>Usados <span class="note" style="font-weight:400">compra a particulares y venta</span></h2>
  ${usadosErr?`<div class="warn">${esc(usadosErr)}</div>`:''}
  <div class="bar" style="margin-bottom:10px"><button class="btn p" data-uact="nueva">➕ Comprar un aparato usado</button><button class="btn" data-uact="donado">🎁 Registrar aparato donado</button></div>
  <div class="card"><h3 style="margin-top:0">A la venta (${st.length})</h3>${st.map(fila).join('')||'<p class="note">No hay aparatos usados a la venta.</p>'}</div>
  ${pz.length?`<div class="card"><h3 style="margin-top:0">Comprados para piezas (últimos)</h3>${pz.map(fila).join('')}</div>`:''}
  <div class="card"><h3 style="margin-top:0">Vendidos (últimos)</h3>${vd.map(fila).join('')||'<p class="note">Todavía no se ha vendido ninguno.</p>'}</div>
  ${rebuLibroCard()}`;
}
let DONA=false;
function vUsadoNuevo(){
  return`<h2>${DONA?'🎁 Aparato donado (cesión gratuita)':'Comprar un aparato usado a un particular'}</h2>
  ${DONA?'<p class="note">Para aparatos que un cliente te regala o deja para piezas. Se hace un documento de cesión gratuita firmado por quien lo dona: así queda claro que el aparato es de la empresa y se puede reparar y vender (REBU, coste 0 €) o aprovechar para piezas.</p>':''}
  <div class="card"><h3 style="margin-top:0">${DONA?'Quien lo dona (particular)':'Vendedor (particular)'}</h3><div class="grid">
    ${F('uv_nombre','Nombre y apellidos *','')}${F('uv_dni','DNI / NIE / pasaporte *','','autocapitalize="characters"')}${S('uv_dtipo','Tipo de documento','nif',DTIPOS)}
    ${F('uv_dom','Domicilio *','','w2')}${F('uv_cp','Código postal y población *','')}${F('uv_tel','Teléfono','','type="tel"')}</div>
    <p class="note" style="margin-bottom:0">Si vende una empresa o un autónomo, debe darte su factura: este documento es solo para particulares.</p></div>
  <div class="card"><h3 style="margin-top:0">Aparato</h3><div class="grid">
    <div class="w2" style="display:flex;gap:8px;flex-wrap:wrap"><label class="btn" style="display:inline-flex;flex-direction:row;cursor:pointer">📷 Leer la placa<input type="file" id="placain" accept="image/*" capture="environment" hidden></label><label class="btn" style="display:inline-flex;flex-direction:row;cursor:pointer">📷 Reconocer Thermomix<input type="file" id="recin" accept="image/*" capture="environment" hidden></label></div>
    ${CB('a_tipo','Tipo de aparato *','')}${CB('a_marca','Marca','')}${CB('a_modelo','Modelo','')}${F('a_nserie','Nº de serie','')}
    ${F('u_desc','Estado / accesorios (opcional)','','w2 placeholder="Ej.: con vaso, tapa y cubilete; funciona"')}</div></div>
  <div class="card"><h3 style="margin-top:0">${DONA?'Donación':'Compra'}</h3><div class="grid">
    ${DONA?`<label class="chk w2"><input type="checkbox" id="u_piezas"> Solo para piezas (no se va a vender entero)</label>`:F('u_precio','Precio pagado (€) *','','inputmode="decimal"')+S('u_pago','Forma de pago','Efectivo',[['Efectivo','Efectivo'],['Transferencia','Transferencia'],['Bizum','Bizum']])}
    ${F('u_fecha','Fecha','' +today(),'type="date"')}</div>
    <p class="note">${DONA?'Quien lo dona firmará que el aparato es suyo, de procedencia lícita y libre de cargas, y que lo cede gratis a la empresa.':'El vendedor firmará que el aparato es suyo, de procedencia lícita y libre de cargas, y que recibe el precio.'}</p>
    ${today()<facInicio()&&!diosOn()?`<div class="warn">Los documentos de compra empiezan el <b>${fd(facInicio())}</b>, como las facturas. Hasta entonces puedes ver el borrador.</div>`:''}
    <div class="bar" style="margin-top:8px"><button class="btn" data-uact="cancelar">Cancelar</button><button class="btn" data-uact="borrador">👁 Ver borrador</button><button class="btn p" data-uact="comprar">✍ ${DONA?'Firmar y emitir documento de cesión':'Firmar y emitir documento de compra'}</button></div></div>`;
}
function vUsado(){
  const u=USD().find(x=>x.id===curU);if(!u)return'<p>No encontrado.</p>';
  const f=uFacActiva(u),c=u.compra,fs=u.facturas||[];
  const lista=fs.map((x,i)=>`<li style="margin:6px 0"><b>${esc(x.num)}</b> · ${x.rebu?'REBU':'régimen general'} · ${x.tipo==='rectificativa'?'rectificativa':x.tipo==='simplificada'?'simplificada':'completa'} · ${fd(x.fecha)} · <b>${eur(x.total)}</b>${x.anulada?' · <span class="alm">rectificada por '+esc(x.anulada)+'</span>':''}
    <div class="bar" style="margin-top:4px"><button class="btn" data-uact="verfac" data-i="${i}">👁 Ver / imprimir / PDF</button>${x.serie!=='FR'&&!x.anulada?`<button class="btn d" data-uact="rectfac" data-i="${i}">Rectificar…</button>`:''}</div></li>`).join('');
  let venta='';
  if(u.estado==='stock'){
    venta=`<div class="card"><h3 style="margin-top:0">Vender</h3>
    <p class="note" style="margin-top:0">Datos del comprador: vacíos = factura simplificada (hasta ${FAC_LIM} €). Con NIF, domicilio y CP = factura completa.</p>
    <div class="grid">${F('uc_nombre','Comprador','')}${F('uc_nif','DNI / NIF / pasaporte','','autocapitalize="characters"')}${S('uc_dtipo','Tipo de documento','nif',DTIPOS)}${F('uc_dom','Domicilio','','w2')}${F('uc_cp','Código postal y población','')}
    ${F('uc_precio','Precio de venta (€, IVA incluido) *','','inputmode="decimal"')}${S('uc_pago','Forma de pago','Efectivo',[['Efectivo','Efectivo'],['Tarjeta','Tarjeta'],['Transferencia','Transferencia'],['Bizum','Bizum']])}
    ${S('uc_gar','Garantía','12',[['12','12 meses'],['6','6 meses']])}${F('uc_fecha','Fecha de la venta',today(),'type="date"')}</div>
    ${C('uc_gen','Renunciar al REBU en esta venta: factura normal con IVA desglosado (por ejemplo, si el comprador es una empresa y quiere deducirse el IVA)',false)}
    <div id="ucav"></div>
    <div class="bar" style="margin-top:8px"><button class="btn" data-uact="verventa">👁 Ver borrador</button><button class="btn p" data-uact="vender">🧾 Emitir factura de venta</button></div></div>`;
  }
  return`<h2>${esc(uAp(u))}</h2><p class="note" style="margin-top:-6px">${UEST[u.estado]||u.estado}${u.ap.desc?' · '+esc(u.ap.desc):''}</p>
  <div class="card"><h3 style="margin-top:0">${c.donacion?'🎁 Donación':'Compra'}</h3>
    <p>Documento <b>${esc(c.num)}</b> · ${fd(c.fecha)} · <b>${c.donacion?'cesión gratuita':eur(c.precio)+'</b> ('+esc(c.pago)+')<b>'}</b><br>${c.donacion?'Donado por':'Vendedor'}: ${esc(c.vend.nombre)} · ${c.vend.dtipo==='pas'?'pasaporte ':c.vend.dtipo==='ext'?'doc. ':''}${esc(c.vend.dni)}<br><span class="note">${esc(c.vend.dom)}, ${esc(c.vend.cp)}${c.vend.tel?' · '+esc(c.vend.tel):''}</span></p>
    <div class="bar"><button class="btn" data-uact="vercompra">👁 Ver / imprimir / PDF</button>${(u.estado==='stock'||u.estado==='piezas')&&!fs.length?'<button class="btn d" data-uact="anularcompra">Anular compra…</button>':''}</div>
    ${c.anulada?`<div class="warn">Compra anulada: ${esc(c.anulada)}</div>`:''}</div>
  ${fs.length?`<div class="card"><h3 style="margin-top:0">Facturas de venta</h3><ul style="padding-left:18px;margin:0">${lista}</ul></div>`:''}
  ${venta}
  <div class="card"><h3 style="margin-top:0">Historial</h3>${(u.hist||[]).map(h=>`<div class="note">${new Date(h.t).toLocaleString('es-ES')} · ${esc(h.txt)}${h.q?' ('+esc(h.q)+')':''}</div>`).join('')}</div>
  <div class="bar"><button class="btn" data-uact="volver">← Usados</button></div>`;
}

/* ---------- documentos ---------- */
const UDECL_D='Declaro que el aparato descrito es de mi propiedad, de procedencia lícita y libre de cargas, y que lo cedo gratuitamente y de forma definitiva a la empresa, que podrá repararlo, venderlo, aprovechar sus piezas o reciclarlo. No recibo ningún pago por él.';
const UDECL='El vendedor declara que es el propietario legítimo del aparato descrito, que no procede de ninguna actividad ilícita, que lo vende libre de cargas y que recibe en este acto el precio indicado. Transmite la propiedad a la empresa compradora.';
function compraDoc(u,borrador){
  const e=DB.cfg.empresa,c=u.compra;
  return{css:PRESU_CSS+`.doc .wm{position:absolute;top:110mm;left:0;right:0;text-align:center;font-size:48pt;color:rgba(180,35,24,.18);transform:rotate(-24deg);font-weight:700}.doc .page{position:relative}.doc .pie{margin-top:6mm;font-size:8.5pt;color:#444}.doc .two>div{min-width:0}.doc .fir img{display:block;height:24mm;max-width:100%;object-fit:contain;object-position:left center;border-bottom:1px solid #999}`,title:'Documento de compra '+(c.num||''),
  pages:[`<div class="page">${borrador?'<div class="wm">BORRADOR · SIN VALIDEZ</div>':''}
  <div class="hd">${LOGO}<div class="co"><b>${esc(e.nombre)}</b>NIF ${esc(e.cif)}<br>${esc(e.dir)} · ${esc(e.cp)}</div><div class="tt"><h1>${c.donacion?'CESIÓN GRATUITA':'DOCUMENTO DE COMPRA'}</h1><div>Nº <b>${esc(c.num||'(sin número)')}</b></div><div>Fecha: ${fd(c.fecha)}</div>${c.num?bcDocHTML(c.num):''}</div></div>
  <div class="two"><div class="box"><h2>${c.donacion?'Recibe':'Comprador'}</h2><b>${esc(e.nombre)}</b><br>NIF: ${esc(e.cif)}<br>${esc(e.dir)}, ${esc(e.cp)}</div>
  <div class="box"><h2>${c.donacion?'Cede (particular)':'Vendedor (particular)'}</h2><b>${esc(c.vend.nombre)}</b><br>${c.vend.dtipo==='pas'?'Pasaporte nº':c.vend.dtipo==='ext'?'Doc. identidad nº':'DNI/NIE'}: ${esc(c.vend.dni)}<br>${esc(c.vend.dom)}, ${esc(c.vend.cp)}${c.vend.tel?'<br>Tel.: '+esc(c.vend.tel):''}</div></div>
  <div class="sec"><table><tr><th>${c.donacion?'Bien cedido (usado)':'Bien adquirido (usado)'}</th><th class="n">Precio</th></tr><tr><td>${esc(uAp(u))}${u.ap.desc?'<br><span style="font-size:9pt">'+esc(u.ap.desc)+'</span>':''}</td><td class="n">${c.donacion?'Gratuito':eur(c.precio)}</td></tr></table>
  ${c.donacion?'':`<table class="totp"><tr class="b"><td>TOTAL PAGADO</td><td class="n">${eur(c.precio)}</td></tr></table>`}</div>
  ${c.donacion?'':`<p>Forma de pago: <b>${esc(c.pago)}</b></p>`}
  <div class="sec"><p>${esc(c.donacion?UDECL_D:UDECL)}</p></div>
  <div class="two"><div class="box fir"><h2>${c.donacion?'Firma de quien cede':'Firma del vendedor'}</h2>${c.firma?.web?`Aceptado por escrito en la web<br><b>${esc(c.vend.nombre)}</b> · ${esc(c.vend.dni)}<br>${new Date(c.firma.t).toLocaleString('es-ES')}`:c.firma?`<img src="${c.firma.img}" alt="Firma"><br><span style="font-size:8pt">${esc(c.vend.nombre)} · ${new Date(c.firma.t).toLocaleString('es-ES')}</span>`:'<br><br><br>'}</div><div class="box"><h2>Por la empresa</h2><br><br>${esc(c.por||'')}</div></div>
  <div class="pie">${c.donacion?'Cesión gratuita a la empresa de un aparato usado'+(u.piezas?' para aprovechar sus piezas':', que podrá repararse y venderse en el régimen especial de los bienes usados (coste de adquisición 0 €)')+'. No hay contraprestación.':u.piezas?'Adquisición a un particular de un aparato usado para aprovechar sus piezas'+(u.entrada?' (entrada '+esc(u.entrada)+')':'')+'.':'Adquisición a un particular de un bien usado para su reventa, acogido al régimen especial de los bienes usados (arts. 135 a 139 de la Ley 37/1992 del IVA).'} Operación no sujeta a IVA por parte del vendedor.${c.anulada?'<br><b>DOCUMENTO ANULADO: '+esc(c.anulada)+'</b>':''}</div>
  </div>`]};
}
function ventaBorrador(u,o){
  const e=DB.cfg.empresa,precio=r2(num(o.precio)),cli={nombre:o.nombre||'',nif:o.nif||'',dtipo:o.dtipo||'nif',dom:o.dom||'',cp:o.cp||''};
  const falta=facDatosFalta({nombre:cli.nombre,dni:cli.nif,dom:cli.dom,cp:cli.cp}),prof=esCIF(cli.nif),obliga=prof||precio>FAC_LIM;
  const tipo=obliga||!falta.length?'completa':'simplificada',rebu=!o.gen;
  const serie=rebu?'FU':(tipo==='completa'?'F':'FS');
  const desc='Aparato usado: '+uAp(u);let k;
  if(rebu){const r=rebuCalc(u.compra.precio,precio);k={base:r.base,iva:r.cuota,ivaPct:r.ivaPct,total:precio,rebuInt:{compra:r2(u.compra.precio),...r}}}
  else{const b=r2(precio*100/(100+DB.cfg.iva)),iv=r2(precio-b);k={base:b,iva:iv,ivaPct:DB.cfg.iva,total:precio}}
  return{serie,tipo,rebu,num:'',fecha:o.fecha||today(),fOper:o.fecha||today(),pago:o.pago||'',emisor:{nombre:e.nombre,cif:e.cif,dir:e.dir,cp:e.cp},cliente:cli,
    entrada:u.compra.num,aparato:uAp(u),gar:+o.gar||12,lineas:[{desc,cant:1,ud:'',precio:rebu?precio:k.base,imp:rebu?precio:k.base}],regimen:rebu?'REBU':'General',...k,cuenta:0,pagar:precio,
    _t:{obliga,falta,prof,motivo:prof?'comprador empresa o profesional':precio>FAC_LIM?'importe superior a '+FAC_LIM+' €':falta.length?'faltan datos del comprador':'datos del comprador completos'}};
}
function ventaDoc(f,borrador){
  const e=f.emisor,c=f.cliente,neg=f.tipo==='rectificativa',rebu=!!f.rebuInt;
  const tit=neg?'FACTURA RECTIFICATIVA':f.tipo==='simplificada'?'FACTURA SIMPLIFICADA':'FACTURA';
  const cli=f.tipo==='simplificada'?`<b>${esc(c.nombre)||'—'}</b>${c.nif?'<br>'+docLbl(c.nif,c.dtipo)+': '+esc(c.nif):''}`:`<b>${esc(c.nombre)}</b><br>${docLbl(c.nif,c.dtipo)}: ${esc(c.nif)}<br>${esc(c.dom)}${c.cp?', '+esc(c.cp):''}`;
  const tot=rebu?`<table class="totp"><tr class="b"><td>TOTAL (IVA incluido)</td><td class="n">${eur(f.total)}</td></tr></table>
    <div class="rebu">Régimen especial de los bienes usados</div><p style="font-size:9pt">IVA incluido en el precio. No se desglosa, conforme al artículo 138 de la Ley 37/1992 del IVA.</p>`
    :`<table class="totp"><tr><td>Base imponible</td><td class="n">${eur(f.base)}</td></tr><tr><td>IVA ${f.ivaPct} %</td><td class="n">${eur(f.iva)}</td></tr><tr class="b"><td>TOTAL</td><td class="n">${eur(f.total)}</td></tr></table>`;
  return{css:PRESU_CSS+`.doc .wm{position:absolute;top:110mm;left:0;right:0;text-align:center;font-size:48pt;color:rgba(180,35,24,.18);transform:rotate(-24deg);font-weight:700}.doc .page{position:relative}.doc .pie{margin-top:6mm;font-size:8.5pt;color:#444}.doc .rebu{border:1.5px solid #222;padding:2mm 3mm;font-weight:700;display:inline-block;margin-top:2mm}`,title:(borrador?'Borrador ':'Factura ')+(f.num||''),
  pages:[`<div class="page">${borrador?'<div class="wm">BORRADOR · SIN VALIDEZ</div>':''}
  <div class="hd">${LOGO}<div class="co" style="flex:none"><b>${esc(e.nombre)}</b>NIF ${esc(e.cif)}<br>${esc(e.dir)} · ${esc(e.cp)}</div>${typeof MM_HTML_S==='string'?MM_HTML_S:''}<div class="tt"><h1>${tit}</h1><div>Nº <b>${esc(f.num||'(sin número)')}</b></div><div>Fecha de expedición: ${fd(f.fecha)}</div>${f.num?bcDocHTML(f.num):''}</div></div>
  <div class="two"><div class="box"><h2>Cliente</h2>${cli}</div><div class="box"><h2>Bien vendido</h2>${esc(f.aparato)}</div></div>
  ${neg?`<div class="sec"><h2>Rectifica la factura nº ${esc(f.rect.num)} de ${fd(f.rect.fecha)}</h2>Motivo: ${esc(f.rect.motivo)}. Importes en negativo.</div>`:''}
  <div class="sec"><table><tr><th>Concepto</th><th class="n">Cant.</th><th class="n">Importe</th></tr>${f.lineas.map(l=>`<tr><td>${esc(l.desc)}</td><td class="n">${l.cant}</td><td class="n">${eur(l.imp)}</td></tr>`).join('')}</table>${tot}</div>
  ${f.pago?`<p>Forma de pago: <b>${esc(f.pago)}</b></p>`:''}
  ${typeof vfBloqueFactura==='function'?vfBloqueFactura(f):''}
  <div class="pie">${neg?'':garUsadoTxt(f)+' <b>Condiciones generales al dorso.</b>'}</div></div>`].concat(neg?[]:[condUsadosHTML(f)])};
}
/* v45.5: condiciones generales de venta de usados (dorso de la factura) */
function condUsadosHTML(f){const e={...DB.cfg.empresa,...(f.emisor||{})},g=f.gar||12,P=(t,x)=>`<p><b>${t}</b> ${x}</p>`;
  return `<div class="page cond-us" style="font-size:8.6pt;line-height:1.32">
  <h2 style="text-align:center;margin:0 0 1mm;font-size:11.5pt">CONDICIONES GENERALES DE VENTA DE APARATOS DE SEGUNDA MANO</h2>
  <p style="text-align:center;margin:0 0 3mm">${esc(e.nombre)} · NIF ${esc(e.cif)} · MASMASTERS Servicio Técnico · ${esc(e.dir)} · ${esc(e.cp)}${e.tel?' · Tel. '+esc(e.tel):''}${e.email?' · '+esc(e.email):''}</p>
  ${P('1. El aparato.','Se vende un aparato usado, revisado y probado en nuestro taller, en el estado descrito en la factura. Las marcas de uso, arañazos o diferencias de aspecto propias de un aparato de segunda mano, visibles en el momento de la compra, no se consideran defecto.')}
  ${P(`2. Garantía de ${g} meses.`,`El comprador y ${esc(e.nombre)} pactan expresamente una garantía de <b>${g} meses desde la entrega</b>, como permite el artículo 120.1 de la Ley General para la Defensa de los Consumidores y Usuarios para bienes de segunda mano. Durante ese plazo se presume que cualquier falta de conformidad ya existía en la entrega, salvo prueba en contrario (art. 121).`)}
  ${P('3. Qué cubre.','Cualquier fallo de funcionamiento que impida el uso normal del aparato. Elegiremos con el comprador la solución: reparación o sustitución por un aparato equivalente. Si no es posible o no se hace en un plazo razonable, el comprador podrá pedir una rebaja del precio o la devolución del importe. La reparación en garantía es <b>gratuita</b>, incluidas las piezas, la mano de obra y, en aparatos que no se puedan traer al taller, la recogida y entrega. El plazo de garantía se suspende mientras el aparato está en reparación.')}
  <p><b>4. Qué no cubre.</b> Desgaste normal de piezas de uso (juntas, gomas, filtros, escobillas, bombillas, mandos a distancia y accesorios) · golpes, caídas, humedad, cal, cortes o subidas de tensión, instalación incorrecta y uso distinto al doméstico · manipulación, instalación o reparación por personas ajenas a ${esc(e.nombre)} · daños en el transporte cuando lo realice el propio comprador.</p>
  ${P('5. Entrega, transporte e instalación.','Si el aparato se lleva a domicilio, el transporte se cobra aparte según la factura. Rogamos comprobar el aparato a la entrega y comunicarnos cualquier daño visible en ese momento. La instalación se puede contratar con nosotros y se cobra aparte según la factura; si la hacemos nosotros, también queda cubierta por la garantía.')}
  ${P('6. Cómo reclamar.',`Presente la factura en el taller${e.tel?' o llámenos al '+esc(e.tel):''}. Para aparatos grandes, coordinaremos la recogida. La factura es el justificante de la garantía: consérvela.`)}
  ${P('7. Devoluciones.','No se admiten devoluciones por cambio de opinión: las compras en el establecimiento no tienen derecho legal de desistimiento. Solo se devuelve el importe cuando, dentro de la garantía, el aparato no se puede reparar ni sustituir por otro equivalente (punto 3).')}
  ${P('8. Régimen fiscal.','Operación sujeta al régimen especial de los bienes usados (artículos 135 y siguientes de la Ley 37/1992 del IVA). El IVA está incluido en el precio y no se desglosa en la factura.')}
  ${P('9. Protección de datos.',`Responsable: ${esc(e.nombre)}${/\.$/.test(e.nombre)?'':'.'} Finalidad: gestionar la venta, la factura y la garantía. Base: contrato y obligación legal. No se ceden datos salvo obligación legal. Puede ejercer sus derechos${e.email?' en '+esc(e.email):''} y reclamar ante la Agencia Española de Protección de Datos (aepd.es).`)}
  ${P('10. Reclamaciones.','Hay hojas oficiales de reclamaciones a su disposición en el establecimiento.')}
  <div style="border:1px solid #000;border-radius:2mm;padding:3mm;margin-top:4mm">
   <b>Conformidad del comprador.</b> He sido informado de estas condiciones antes de la compra y acepto expresamente el plazo de garantía de ${g} meses. Factura nº ${esc(f.num||'—')}.
   <div style="display:flex;gap:6mm;margin-top:9mm"><div style="flex:2;border-top:1px solid #000;padding-top:1mm">Nombre y DNI</div><div style="flex:2;border-top:1px solid #000;padding-top:1mm">Firma</div><div style="flex:1;border-top:1px solid #000;padding-top:1mm">Fecha</div></div>
  </div></div>`}
function garUsadoTxt(f){const e=f.emisor;return`<b>Garantía: ${f.gar||12} meses desde la entrega (${fd(f.fOper||f.fecha)}), hasta el ${fd(addM(f.fOper||f.fecha,f.gar||12))}.</b> Bien de segunda mano. Garante: ${esc(e.nombre)}, ${esc(e.dir)}, ${esc(e.cp)}. Para usarla, presente esta factura.`}

/* ---------- libro REBU (art. 51 RIVA) ---------- */
function rebuLibroCard(){
  const y=today().slice(0,4),m=+today().slice(5,7),q=Math.floor((m-1)/3),d0=y+'-'+pad(q*3+1)+'-01',h0=y+'-'+pad(q*3+3)+'-'+(q===0||q===3?'31':'30');
  return`<div class="card"><h3 style="margin-top:0">Libro de bienes usados (REBU)</h3><div class="grid">${F('ur_d','Desde',d0,'type="date"')}${F('ur_h','Hasta',h0,'type="date"')}</div>
  <div class="bar" style="margin-top:8px"><button class="btn p" data-uact="libro">📒 Descargar libro REBU (Excel)</button></div>
  <p class="note" style="margin-bottom:0">Compras y ventas del periodo con precio de compra, precio de venta, margen, base y cuota de IVA del margen (para el modelo 303). Las facturas de venta salen también en el libro de facturas emitidas (Registro).</p></div>`;
}
function rebuCSV(d,h){
  const n=v=>String(r2(v).toFixed(2)).replace('.',','),q=v=>'"'+String(v??'').replace(/"/g,'""')+'"';
  const H=['Descripción del bien','Nº documento de compra','Fecha compra','Vendedor','DNI vendedor','Precio de compra','Nº factura de venta','Fecha venta','Precio de venta','Régimen','Margen','Base imponible','Tipo IVA %','Cuota IVA','Estado'];
  const R=[];let tb=0,tc=0;
  for(const u of USD().filter(x=>!x.deleted)){
    const c=u.compra,enC=c.fecha>=d&&c.fecha<=h,vs=(u.facturas||[]).filter(f=>f.fecha>=d&&f.fecha<=h);
    if(!enC&&!vs.length)continue;
    if(!vs.length)R.push([uAp(u),c.num,fd(c.fecha),c.vend.nombre,c.vend.dni,n(c.precio),'','','','','','','','',c.anulada?'Compra anulada':UEST[u.estado]]);
    for(const f of vs){const rb=f.rebuInt;
      if(rb){tb+=num(rb.base);tc+=num(rb.cuota)}
      R.push([uAp(u),c.num,fd(c.fecha),c.vend.nombre,c.vend.dni,n(c.precio),f.num,fd(f.fecha),n(f.total),rb?'REBU':'General (renuncia)',rb?n(rb.margen):'',n(rb?rb.base:f.base),rb?rb.ivaPct:f.ivaPct,n(rb?rb.cuota:f.iva),f.tipo==='rectificativa'?'Rectificativa':f.anulada?'Rectificada por '+f.anulada:'Vendido'])}
  }
  const T=['TOTAL REBU','','','','','','','','','','',n(tb),'',n(tc),''];
  return'﻿'+[H,...R,T].map(r=>r.map(q).join(';')).join('\r\n');
}

/* ---------- acciones ---------- */
function uLeerCompra(){
  return{vend:{nombre:V('uv_nombre').trim(),dni:V('uv_dni').trim().toUpperCase(),dtipo:V('uv_dtipo'),dom:V('uv_dom').trim(),cp:V('uv_cp').trim(),tel:V('uv_tel').trim()},
    ap:{tipo:V('a_tipo').trim(),marca:V('a_marca').trim(),modelo:V('a_modelo').trim(),nserie:V('a_nserie').trim(),desc:V('u_desc').trim()},
    precio:DONA?0:r2(num(V('u_precio'))),pago:DONA?'—':V('u_pago'),fecha:V('u_fecha')||today(),piezas:DONA&&!!$('#u_piezas')?.checked};
}
function uLeerVenta(){return{nombre:V('uc_nombre').trim(),nif:V('uc_nif').trim().toUpperCase(),dtipo:V('uc_dtipo'),dom:V('uc_dom').trim(),cp:V('uc_cp').trim(),precio:V('uc_precio'),pago:V('uc_pago'),gar:V('uc_gar'),fecha:V('uc_fecha')||today(),gen:V('uc_gen')}}
function uAvisoVenta(u){
  const el=$('#ucav');if(!el||!u)return;const o=uLeerVenta(),p=num(o.precio);let h='';
  if(+o.gar===6&&!esCIF(o.nif))h+='<div class="warn">⚠ 6 meses solo vale si el comprador es una empresa o un autónomo. A un particular la ley exige como mínimo <b>12 meses</b> en bienes de segunda mano: con 6, esa cláusula sería nula.</div>';
  if(p>0){const b=ventaBorrador(u,o);
    h+=`<p class="note">Se hará una <b>factura ${b.tipo}</b> ${b.rebu?'<b>REBU</b> (serie FU, sin IVA desglosado)':'en <b>régimen general</b> (serie '+b.serie+', IVA '+b.ivaPct+' % desglosado: '+eur(b.iva)+')'} de <b>${eur(p)}</b>. ${esc(b._t.motivo)}.${b.rebu?' Para el libro: margen '+eur(b.rebuInt.margen)+', IVA del margen '+eur(b.rebuInt.cuota)+'.':''}</p>`;
    if(b._t.obliga&&b._t.falta.length)h+=`<div class="warn">Tiene que ser factura completa (${esc(b._t.motivo)}): faltan ${esc(b._t.falta.join(', '))}.</div>`;}
  el.innerHTML=h;
}
document.addEventListener('input',e=>{if(view==='usado'&&e.target.closest('#main'))uAvisoVenta(USD().find(x=>x.id===curU))});
document.addEventListener('change',e=>{if(view==='usado'&&e.target.closest('#main'))uAvisoVenta(USD().find(x=>x.id===curU))});
document.addEventListener('click',async e=>{
  const r=e.target.closest('[data-uir]');if(r&&view==='usados'){curU=r.dataset.uir;go('usado');return}
  const b=e.target.closest('[data-uact]');if(!b)return;const a=b.dataset.uact,u=USD().find(x=>x.id===curU);
  if(a==='nueva'||a==='donado'){SALCOMPRA=null;DONA=a==='donado';go('usadoNuevo');return}
  if(a==='cancelar'||a==='volver'){go('usados');return}
  if(a==='libro'){bajar(new Blob([rebuCSV(V('ur_d'),V('ur_h'))],{type:'text/csv;charset=utf-8'}),'Libro REBU '+V('ur_d')+' a '+V('ur_h')+'.csv');return}
  if(a==='borrador'||a==='comprar'){
    const c=uLeerCompra(),falta=[];
    if(!c.vend.nombre)falta.push('nombre');if(!c.vend.dni)falta.push('DNI');if(!c.vend.dom)falta.push('domicilio');if(!c.vend.cp)falta.push('CP y población');if(!c.ap.tipo)falta.push('tipo de aparato');if(!DONA&&!(c.precio>0))falta.push('precio');
    const nu={id:uid(),estado:c.piezas?'piezas':'stock',...(c.piezas?{piezas:true}:{}),ap:c.ap,compra:{fecha:c.fecha,vend:c.vend,precio:c.precio,pago:c.pago,num:'',...(DONA?{donacion:true}:{})},facturas:[],hist:[]};
    const sal=SALCOMPRA&&DB.items.find(i=>i.id===SALCOMPRA&&i.salida?.tipo==='venta');if(sal)Object.assign(nu,{estado:'piezas',piezas:true,entrada:sal.code});
    if(a==='borrador'){verDoc(compraDoc(nu,true),'Borrador compra.pdf','Borrador del documento de compra');return}
    if(falta.length){toast('Falta: '+falta.join(', '));return}
    if(!(await nifConfirmar(c.vend.dni,'el vendedor',c.vend.dtipo)))return;
    if(esCIF(c.vend.dni)&&!(await confirmar('Ese NIF parece de una empresa. A una empresa o autónomo hay que pedirle su factura, no hacer documento de compra. ¿Seguir igualmente?')))return;
    if(today()<facInicio()){if(!diosOn()){toast('Los documentos de compra empiezan el '+fd(facInicio()));return}if(!(await confirmar('⚡ MODO DIOS: documento de compra antes del '+fd(facInicio())+'. ¿Seguir?')))return}
    const ced=DONA&&SALCOMPRA&&DB.items.find(i=>i.id===SALCOMPRA&&i.salida?.tipo==='renuncia'&&i.salidaAcep);
    const enWeb=sal?.salidaAcep?.medio==='web'&&r2(num(sal.salida.precio))===c.precio||ced?.salidaAcep?.medio==='web';
    const img=enWeb?'web':ced?.salidaAcep?.img?ced.salidaAcep.img:DONA?await abrirPad('Firma de quien dona · '+apTxt(c.ap),`${c.vend.nombre} (${c.vend.dni}) cede gratuitamente a ${DB.cfg.empresa.nombre} el aparato ${apTxt(c.ap)}${c.ap.nserie?' (S/N '+c.ap.nserie+')':''}. ${UDECL_D}`):await abrirPad('Firma del vendedor · compra de '+apTxt(c.ap),`${c.vend.nombre} (${c.vend.dni}) vende a ${DB.cfg.empresa.nombre} el aparato ${apTxt(c.ap)}${c.ap.nserie?' (S/N '+c.ap.nserie+')':''} por ${eur(c.precio)}, pagados en ${c.pago.toLowerCase()}. ${UDECL}`);
    if(!img){toast('Sin firma no se emite el documento');return}
    try{nu.compra.num=await facNumero('C')}catch(x){toast(x.message);return}
    const pr=persona(YO);nu.compra.por=pr?pr.nombre:'';nu.compra.firma=enWeb?{web:true,t:(sal||ced).salidaAcep.t}:{img,t:ced?.salidaAcep?.t||new Date().toISOString()};if(ced){const o=DB.items.find(i=>i.id===ced.id);o.destino={t:'venta',f:today(),por:quien()||'',usado:nu.compra.num};log(o,'Almacén: pasa a Usados · documento de cesión '+nu.compra.num);SALCOMPRA=null}nu.compra.emitida=new Date().toISOString();
    uLog(nu,DONA?'Donado por '+c.vend.nombre+' · documento de cesión '+nu.compra.num:'Comprado a '+c.vend.nombre+' por '+eur(c.precio)+' · documento '+nu.compra.num);DONA=false;uTouch(nu);USD().push(nu);if(sal){const o=DB.items.find(i=>i.id===sal.id);salCerrar(o,'Comprado para piezas por '+eur(c.precio)+' · documento '+nu.compra.num);o.salida.compra=nu.compra.num;SALCOMPRA=null}await save();curU=nu.id;go('usado');
    toast((nu.compra.donacion?'Documento de cesión ':'Documento de compra ')+nu.compra.num+' emitido');verDoc(compraDoc(nu),(nu.compra.donacion?'Cesión ':'Compra ')+nu.compra.num+'.pdf','Documento de compra '+nu.compra.num);return}
  if(!u)return;
  if(a==='vercompra'){verDoc(compraDoc(u),(u.compra.donacion?'Cesión ':'Compra ')+u.compra.num+'.pdf','Documento de compra '+u.compra.num);return}
  if(a==='anularcompra'){const m=prompt('Motivo de la anulación (el documento se conserva con la marca ANULADO):','');if(!m||!m.trim())return;
    u.compra.anulada=m.trim()+' ('+fd(today())+')';u.estado='anulado';uLog(u,'Compra anulada: '+m.trim());uTouch(u);await save();render();return}
  if(a==='verventa'){const o=uLeerVenta();if(!(num(o.precio)>0)){toast('Pon el precio de venta');return}const f=ventaBorrador(u,o);verDoc(ventaDoc(f,true),'Borrador venta.pdf','Borrador de la factura de venta');return}
  if(a==='vender'){
    const o=uLeerVenta(),p=num(o.precio);if(!(p>0)){toast('Pon el precio de venta');return}
    const f=ventaBorrador(u,o),t=f._t;delete f._t;
    if(t.obliga&&t.falta.length){toast('Faltan datos del comprador para la factura completa');return}
    if(f.cliente.nif&&!(await nifConfirmar(f.cliente.nif,'el comprador',f.cliente.dtipo)))return;
    if(today()<facInicio()){if(!diosOn()){toast('La facturación empieza el '+fd(facInicio()));return}if(!(await confirmar('⚡ MODO DIOS: factura antes del '+fd(facInicio())+'. ¿Seguir?')))return}
    if(f.gar===6&&!esCIF(f.cliente.nif)&&!(await confirmar('Has puesto 6 meses de garantía y el comprador no parece empresa. A un particular la ley exige mínimo 12 meses. ¿Emitir igualmente con 6?')))return;
    if(!(await confirmar(`¿Emitir factura ${f.rebu?'REBU':'en régimen general'} (${f.tipo}) de ${eur(f.total)}? Después no se puede modificar ni borrar: solo rectificar.`)))return;
    try{f.num=await facNumero(f.serie)}catch(x){toast(x.message);return}
  if(typeof vfAlEmitir==='function')await vfAlEmitir(f);
    f.emitida=new Date().toISOString();const pr=persona(YO);f.por=pr?pr.nombre:'';
    u.facturas.push(f);u.estado='vendido';uLog(u,'Vendido por '+eur(f.total)+' · factura '+f.num+(f.rebu?' (REBU)':' (régimen general)')+' · garantía '+f.gar+' meses');uTouch(u);await save();render();
    toast('Factura '+f.num+' emitida');verDoc(ventaDoc(f),'Factura '+f.num+'.pdf','Factura '+f.num);return}
  if(a==='verfac'){const f=u.facturas[+b.dataset.i];verDoc(ventaDoc(f),'Factura '+f.num+'.pdf','Factura '+f.num);return}
  if(a==='rectfac'){const o=u.facturas[+b.dataset.i];if(!o||o.anulada||o.serie==='FR')return;
    const m=prompt('Motivo de la rectificación (por ejemplo: devolución del aparato, error en el precio):','');if(!m||!m.trim())return;
    const f=structuredClone(o);delete f.anulada;delete f.emitida;delete f.por;
    Object.assign(f,{serie:'FR',tipo:'rectificativa',fecha:today(),rect:{num:o.num,fecha:o.fecha,motivo:m.trim()},base:-o.base,iva:-o.iva,total:-o.total,pagar:-o.total,lineas:o.lineas.map(l=>({...l,cant:-l.cant,imp:-l.imp}))});
    if(o.rebuInt)f.rebuInt={...o.rebuInt,margen:-o.rebuInt.margen,base:-o.rebuInt.base,cuota:-o.rebuInt.cuota};
    try{f.num=await facNumero('FR')}catch(x){toast(x.message);return}
  if(typeof vfAlEmitir==='function')await vfAlEmitir(f);
    f.emitida=new Date().toISOString();o.anulada=f.num;u.facturas.push(f);u.estado='stock';
    uLog(u,'Factura '+o.num+' rectificada por '+f.num+' · '+m.trim()+' · el aparato vuelve a estar a la venta');uTouch(u);await save();render();toast('Rectificativa '+f.num+' emitida');return}
});
