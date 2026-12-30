/* ELDOMTECS SAT · módulo facturas (se carga después de core.js) */
SAT_MODS.facturas={n:'Facturas',v:'1.0'};
/* ================= FACTURAS ================= */
const FAC_LIM=400;
const facInicio=()=>DB.cfg.facInicio||'2027-01-01';
const esCIF=n=>{const s=String(n||'').toUpperCase().replace(/[^A-Z0-9]/g,'');return/^(ES)?[ABCDEFGHJNPQRSUVW]\d{7}[0-9A-J]$/.test(s)||!!euVat(s)};
const facActiva=it=>(it.facturas||[]).filter(f=>f.serie!=='FR'&&!f.anulada&&!f.anticipo).slice(-1)[0]||null;
const facAnt=it=>(it.facturas||[]).find(f=>f.anticipo&&!f.anulada)||null;
/* v57: la revisión cobrada al dejar el aparato se factura en ese momento (anticipo). Sus datos salen en el resguardo: no se imprime otra hoja. */
const antToca=it=>!it.web&&!it.garantia&&num(it.op?.rev)>0&&it.op?.revPago&&it.op.revPago!=='no'&&!facAnt(it)&&today()>=facInicio();
async function facAnticipo(it,silencio){
  if(facAnt(it))return facAnt(it);
  const g=num(it.op.rev),p=1+DB.cfg.iva/100,b=r2(g/p),L=[{g,desc:'Anticipo a cuenta: revisión y diagnóstico del aparato (entrada '+it.code+')',cant:1,ud:'',precio:b,imp:b}],k=facCalc(L,0),t=facTipo(it,k.total),e=DB.cfg.empresa;
  const f={serie:t.tipo==='completa'?'F':'FS',tipo:t.tipo,num:'',fecha:today(),fOper:it.fRec||today(),pago:({efectivo:'Efectivo',tarjeta:'Tarjeta',transferencia:'Transferencia'})[it.op.revPago]||it.op.revPago,anticipo:true,
    emisor:{nombre:e.nombre,cif:e.cif,dir:e.dir,cp:e.cp},cliente:{nombre:it.cli.nombre,nif:it.cli.dni,dtipo:it.cli.dtipo||'nif',dom:it.cli.dom,cp:it.cli.cp},garMeses:0,garExt:null,entrada:it.code,aparato:apTxt(it.ap),lineas:L,...k,cuentaTxt:''};
  try{f.num=await facNumero(f.serie)}catch(err){if(!silencio)toast(err.message);return null}
  if(typeof vfAlEmitir==='function')await vfAlEmitir(f);
  f.emitida=new Date().toISOString();const pr=persona(YO);f.por=pr?pr.nombre:'';
  (it.facturas=it.facturas||[]).push(f);log(it,'Factura de anticipo '+f.num+' (revisión cobrada al dejar el aparato): '+eur(f.total));return f;
}
const facDatosFalta=c=>[['nombre','nombre o razón social'],['dni','DNI / NIF / CIF'],['dom','domicilio'],['cp','código postal y población']].filter(([k])=>!String(c[k]||'').trim()).map(x=>x[1]);
function facLineas(it,conAlm){
  const iva=1+DB.cfg.iva/100,L=[];
  if(garCubre(it)==='si')return L;
  const ac=it.acept?.estado;
  const sinPresu=!it.op?.presu&&ac!=='no';
  if((ac==='si'||sinPresu)&&(it.presu?.lineas||[]).length){
    for(const l of it.presu.lineas){const c=num(l.cant)||0;if(!c||!num(l.precio))continue;
      L.push({desc:(TIPO[l.t]||'')+(l.desc&&l.desc.trim().toLowerCase()!==(TIPO[l.t]||'').toLowerCase()?': '+l.desc.trim():''),cant:c,ud:l.t==='mo'?'h':'',precio:r2(num(l.precio)),imp:r2(c*num(l.precio))})}
  }else if(num(it.op.rev)>0&&ac!=='si'){
    const g=num(it.op.rev),b=r2(g/iva);L.push({g,desc:it.presu?.sinAveria?'Revisión y diagnóstico: no se encuentra avería':'Revisión y elaboración de presupuesto'+(ac==='no'?' (presupuesto no aceptado)':''),cant:1,ud:'',precio:b,imp:b});
  }
  if(it.garExt&&(ac==='si'||sinPresu)&&L.length){const g=num(it.garExt.precio),b=r2(g/iva);L.push({g,desc:'Ampliación de garantía comercial: +'+it.garExt.meses+' meses (total '+(garMeses(it)+num(it.garExt.meses))+' meses desde la recogida)',cant:1,ud:'',precio:b,imp:b})}
  const a=almacenaje(it);
  if(conAlm&&a.importe>0){const g=a.importe,b=r2(g/iva);L.push({g,desc:'Almacenaje: '+a.dias+' días × '+eur(a.rate)+' (IVA incl.)',cant:1,ud:'',precio:b,imp:b})}
  for(const x of transpL(it)){const g=x.imp,b=r2(g/iva);L.push({g,desc:x.t,cant:1,ud:'',precio:b,imp:b})}
  const an=facAnt(it);
  if(an){const i=L.findIndex(l=>/^Revisión/.test(l.desc));if(i>=0)L.splice(i,1);
    if(L.length){const g=-num(an.total),b=r2(g/iva);L.push({g,desc:'Anticipo ya facturado en '+an.num+' ('+fd(an.fecha)+')',cant:1,ud:'',precio:b,imp:b})}}
  return L;
}
/* g = precio cerrado con IVA (revisión, transporte…): el total respeta esos precios al céntimo y el redondeo se ajusta en la última de esas líneas */
function facCalc(L,cuenta){
  const p=1+DB.cfg.iva/100,ult=L.filter(l=>l.g).pop();let base=r2(L.reduce((t,l)=>t+l.imp,0)),total=r2(base+r2(base*(p-1)));
  if(ult){total=r2(L.reduce((t,l)=>t+(l.g||l.imp*p),0));const d=r2(r2(total/p)-base);base=r2(base+d);ult.imp=ult.precio=r2(ult.imp+d)}
  for(const l of L)delete l.g;
  return{base,iva:r2(total-base),ivaPct:DB.cfg.iva,total,cuenta:r2(cuenta||0),pagar:r2(total-(cuenta||0))};
}
function facTipo(it,total){ // {tipo:'completa'|'simplificada', obliga:true si tiene que ser completa, falta:[...], motivo}
  const c=it.cli||{},falta=facDatosFalta(c),prof=!!c.prof||esCIF(c.dni);
  const obliga=prof||total>FAC_LIM;
  const motivo=prof?'cliente empresa o profesional':total>FAC_LIM?'importe superior a '+FAC_LIM+' € (IVA incluido)':'';
  if(obliga&&falta.length&&diosOn()&&prof&&total<=FAC_LIM)return{tipo:'simplificada',obliga:false,falta,motivo:'MODO DIOS: cliente profesional sin datos completos',dios:true};
  if(obliga)return{tipo:'completa',obliga,falta,motivo};
  return{tipo:falta.length?'simplificada':'completa',obliga:false,falta,motivo:falta.length?'faltan datos del cliente para la completa':'datos del cliente completos'};
}
function facBorrador(it,opt={}){
  const L=facLineas(it,opt.alm!==false),cu=it.op.revPago&&L.length&&!facAnt(it)?r2(num(it.op.rev)+webIda(it)):0,k=facCalc(L,cu),t=facTipo(it,k.total),e=DB.cfg.empresa;
  return{serie:t.tipo==='completa'?'F':'FS',tipo:t.tipo,num:'',fecha:today(),fOper:opt.fOper||it.fEntrega||today(),pago:opt.pago||'',
    emisor:{nombre:e.nombre,cif:e.cif,dir:e.dir,cp:e.cp},cliente:{nombre:it.cli.nombre,nif:it.cli.dni,dtipo:it.cli.dtipo||'nif',dom:it.cli.dom,cp:it.cli.cp},
    garMeses:garMeses(it),garExt:it.garExt?{...it.garExt}:null,entrada:it.code,aparato:apTxt(it.ap)+(it.ap.nserie?' · S/N '+it.ap.nserie:''),
    lineas:L,...k,cuentaTxt:cu?(it.web?'Pagado a cuenta en la web ('+fd(it.web.fPago)+')':'Pagado a cuenta al dejar el aparato ('+fd(it.fRec)+')'):'',_t:t};
}
const FAC_TIT={completa:'FACTURA',simplificada:'FACTURA SIMPLIFICADA',rectificativa:'FACTURA RECTIFICATIVA'};
function facDoc(f,borrador){
  const e=f.emisor,c=f.cliente,neg=f.tipo==='rectificativa';
  const rows=f.lineas.map(l=>`<tr><td>${esc(l.desc)}</td><td class="n">${String(l.cant).replace('.',',')}${l.ud?' '+l.ud:''}</td><td class="n">${eur(l.precio)}</td><td class="n">${eur(l.imp)}</td></tr>`).join('');
  const cli=f.tipo==='simplificada'?`<b>${esc(c.nombre)||'—'}</b>${c.nif?'<br>'+docLbl(c.nif,c.dtipo)+': '+esc(c.nif):''}`:`<b>${esc(c.nombre)}</b><br>${docLbl(c.nif,c.dtipo)}: ${esc(c.nif)}<br>${esc(c.dom)}${c.cp?', '+esc(c.cp):''}`;
  return{css:PRESU_CSS+`.doc .wm{position:absolute;top:110mm;left:0;right:0;text-align:center;font-size:48pt;color:rgba(180,35,24,.18);transform:rotate(-24deg);font-weight:700;letter-spacing:2mm}.doc .page{position:relative}.doc .pie{margin-top:6mm;font-size:8.5pt;color:#444}`,title:(borrador?'Borrador ':'Factura ')+(f.num||''),
  pages:[`<div class="page">${borrador?'<div class="wm">BORRADOR · SIN VALIDEZ</div>':''}
  <div class="hd">${LOGO}<div class="co" style="flex:none"><b>${esc(e.nombre)}</b>NIF ${esc(e.cif)}<br>${esc(e.dir)} · ${esc(e.cp)}</div>${typeof MM_HTML_S==='string'?MM_HTML_S:''}<div class="tt"><h1>${FAC_TIT[f.tipo]}</h1><div>Nº <b>${esc(f.num||'(sin número)')}</b></div><div>Fecha de expedición: ${fd(f.fecha)}</div>${f.fOper&&f.fOper!==f.fecha?`<div>Fecha de la operación: ${fd(f.fOper)}</div>`:''}${f.entrada?bcDocHTML(f.entrada):''}</div></div>
  <div class="two"><div class="box"><h2>Cliente</h2>${cli}</div><div class="box"><h2>Referencia</h2>Entrada nº <b>${esc(f.entrada)}</b><br>${esc(f.aparato)}</div></div>
  ${neg?`<div class="sec"><h2>Rectifica la factura nº ${esc(f.rect.num)} de ${fd(f.rect.fecha)}</h2>Motivo: ${esc(f.rect.motivo)}. Rectificación por diferencias (importes en negativo).</div>`:''}
  <div class="sec"><table><tr><th>Concepto</th><th class="n">Cant.</th><th class="n">Precio</th><th class="n">Importe</th></tr>${rows}</table>
  <table class="totp"><tr><td>Base imponible</td><td class="n">${eur(f.base)}</td></tr><tr><td>IVA ${f.ivaPct} %</td><td class="n">${eur(f.iva)}</td></tr>
  <tr class="b"><td>TOTAL${f.tipo==='simplificada'?' (IVA incluido)':''}</td><td class="n">${eur(f.total)}</td></tr>
  ${f.cuenta?`<tr><td>${esc(f.cuentaTxt)}</td><td class="n">−${eur(f.cuenta)}</td></tr><tr class="b"><td>Importe pagado al recoger</td><td class="n">${eur(f.pagar)}</td></tr>`:''}</table></div>
  ${f.pago?`<p>Forma de pago: <b>${esc(f.pago)}</b></p>`:''}
  ${typeof vfBloqueFactura==='function'?vfBloqueFactura(f):''}
  <div class="pie">${neg||(f.lineas||[]).every(l=>/^(Revisión|Almacenaje|Transporte|Recogida|Envío)/i.test(l.desc||''))?'':f.garExt?`<b>Garantía: ${f.garMeses||3} meses + ${f.garExt.meses} meses de ampliación comercial contratada, en total hasta el ${fd(addM(f.fOper||f.fecha,(f.garMeses||3)+num(f.garExt.meses)))}</b>, desde la fecha de la operación (recogida del aparato), sobre las piezas sustituidas y el trabajo realizado. Garante: ${esc(e.nombre)}, ${esc(e.dir)}, ${esc(e.cp)}. Para usarla, presente esta factura en nuestro taller. La ampliación es una garantía comercial adicional y no afecta a sus derechos legales de garantía, que son independientes y gratuitos.<br>`:'Garantía de la reparación: '+(f.garMeses||3)+' meses desde la fecha de la operación (recogida del aparato), sobre las piezas sustituidas y el trabajo realizado.<br>'}${esc(e.nombre)} · NIF ${esc(e.cif)}. Los datos del cliente se tratan según la información de protección de datos del resguardo de depósito.</div>
  </div>`]};
}
function facTexto(f,pdf){
  const e=f.emisor;
  return `${e.nombre} · NIF ${e.cif}\n${FAC_TIT[f.tipo]} Nº ${f.num} (${fd(f.fecha)})\nEntrada nº ${f.entrada} · ${f.aparato}\n\nTotal: ${eur(f.total)} (IVA incluido)${f.cuenta?`\nPagado a cuenta: ${eur(f.cuenta)}\nPagado al recoger: ${eur(f.pagar)}`:''}\n\n${pdf?'Le adjuntamos la factura en PDF.':'Si necesita la factura en PDF, pídanosla y se la enviamos.'} Gracias por su confianza.`;
}
async function facNumero(serie){
  if(SB){if(!cloudOn())throw new Error('Inicia sesión en la nube (Ajustes) para numerar la factura');
    const{data,error}=await SB.rpc('sat_next_code',{p_serie:serie});if(error||!data)throw new Error('Sin conexión con la nube: no se puede numerar la factura. Inténtalo de nuevo.');return data}
  return nextCode(serie);
}
function facCard(it){
  const fs=it.facturas||[],act=facActiva(it),bor=facBorrador(it,{}),t=bor._t,ini=facInicio(),antes=today()<ini;
  const lista=fs.map((f,i)=>`<li style="margin:6px 0"><b>${esc(f.num)}</b> · ${FAC_TIT[f.tipo].toLowerCase()}${f.anticipo?' (anticipo de la revisión, sale en el resguardo)':''} · ${fd(f.fecha)} · <b>${eur(f.total)}</b>${f.anulada?' · <span class="alm">rectificada por '+esc(f.anulada)+'</span>':''}
    <div class="bar" style="margin-top:4px"><button class="btn" data-fac="${i}" data-fa="print">👁 Ver / imprimir</button><button class="btn wa" data-fac="${i}" data-fa="share">PDF / WhatsApp</button><button class="btn" data-fac="${i}" data-fa="mail">Email</button>${f.serie!=='FR'&&!f.anulada?`<button class="btn d" data-fac="${i}" data-fa="rect">Rectificar…</button>`:''}</div></li>`).join('');
  let nueva='';const gx=GX(it);
  const gxBtn=garCubre(it)==='si'||it.garantia||(usoProf(it)||GX(it).meses<=0)&&!it.garExt?'':it.garExt?`<div class="bar" style="margin:0 0 8px;align-items:center"><span>✅ <b>Garantía ampliada +${it.garExt.meses} meses</b> (${eur(it.garExt.precio)})${it.fEntrega?' · cubre hasta el '+fd(garHasta(it)):''}</span>${act?'':'<button class="btn" data-act="garExtQuitar">Quitar</button>'}</div>`:act?'':`<div class="bar" style="margin:0 0 8px"><button class="btn" data-act="garExt">➕ Ampliar garantía a ${gx.total} meses (+${gx.meses}, ${eur(gx.precio)})</button></div>`;
  const antB=antToca(it)?`<div class="warn">La revisión (${eur(num(it.op.rev))}) se cobró al dejar el aparato pero aún no tiene factura de anticipo. <button class="btn" data-act="facAnt">🧾 Facturar el anticipo</button></div>`:'';
  if(!act){
    if(!bor.lineas.length)nueva=antB+(facAnt(it)?`<p class="note">Solo se ha cobrado la revisión y ya está facturada (${esc(facAnt(it).num)}): no hace falta otra factura.</p>`:'')+`<p class="note">${garCubre(it)==='si'?'Reparación en garantía cubierta: no se factura.':'Nada que facturar todavía: el presupuesto no está aceptado o no tiene líneas, y no hay revisión cobrada.'}</p>`;
    else{
      const bloq=t.obliga&&t.falta.length;
      nueva=`<div class="grid">${F('fa_fOper','Fecha de la operación (recogida)',it.fEntrega||today(),'type="date"')}${S('fa_pago','Forma de pago',envPrevio(it)?ENV_PAGO:'Efectivo',[...(envPrevio(it)?[[ENV_PAGO,ENV_PAGO]]:[]),['Efectivo','Efectivo'],['Tarjeta','Tarjeta'],['Transferencia','Transferencia']])}</div>
      ${almacenaje(it).importe>0?C('fa_alm','Incluir almacenaje ('+eur(almacenaje(it).importe)+')',true):''}
      ${!it.op?.presu&&num(it.op.renuncia)&&bor.total>num(it.op.renuncia)?`<div class="warn">El importe (${eur(bor.total)}) supera lo que el cliente autorizó sin presupuesto (${eur(num(it.op.renuncia))}). Necesitas su conformidad antes de cobrarle la diferencia.</div>`:''}
      <p style="margin:10px 0 4px">Se hará una <b>${t.tipo==='completa'?'factura completa':'factura simplificada'}</b> de <b>${eur(bor.total)}</b>${bor.cuenta?' (pagado a cuenta '+eur(bor.cuenta)+', a pagar '+eur(bor.pagar)+')':''}. <span class="note">${esc(t.motivo)}</span></p>
      ${bloq?`<div class="warn">Tiene que ser factura completa (${esc(t.motivo)}) y faltan datos del cliente: <b>${esc(t.falta.join(', '))}</b>. Pulsa «Editar datos» arriba y complétalos.</div>`:''}
      ${!bloq&&t.tipo==='simplificada'?'<p class="note">Si el cliente pide factura completa, añade su NIF, domicilio y código postal con «Editar datos».</p>':''}
      ${antes?(diosOn()?`<div class="warn">⚡ MODO DIOS: la facturación con la app empieza el <b>${fd(ini)}</b>; se emitirá igualmente.</div>`:`<div class="warn">La facturación con la app empieza el <b>${fd(ini)}</b>. Hasta entonces solo puedes ver el borrador.</div>`):''}
      ${t.dios?`<div class="warn">⚡ MODO DIOS: cliente empresa o profesional sin ${esc(t.falta.join(', '))}. Se hará factura simplificada: no podrá deducirse el IVA con ella.</div>`:''}
      <div class="bar" style="margin-top:8px"><button class="btn" data-act="facVer">👁 Ver borrador</button>${(!antes||diosOn())&&!bloq?'<button class="btn p" data-act="facEmitir">🧾 Emitir factura</button>':''}</div>`;
    }
  }
  return `<div class="card"><h3>Factura<button class="hl" data-help="facturas" aria-label="Ayuda">?</button></h3>
    ${!it.fEntrega&&!act?`<div class="bar" style="margin:0 0 8px"><button class="btn p" data-act="entregarFac">📦 Entregar y facturar</button></div>`:''}${gxBtn}${fs.length?`<ul style="padding-left:18px;margin:0 0 8px">${lista}</ul>`:''}${nueva}</div>`;
}
function facLeerOpt(){return{fOper:V('fa_fOper')||today(),pago:V('fa_pago'),alm:$('#fa_alm')?V('fa_alm'):true}}
async function facEmitir(it){
  const opt=facLeerOpt(),f=facBorrador(it,opt),t=f._t;delete f._t;
  if(!f.lineas.length){toast('Nada que facturar');return}
  if(t.obliga&&t.falta.length){toast('Faltan datos del cliente para la factura completa');return}
  const dios=[];
  if(today()<facInicio()){if(!diosOn()){toast('La facturación empieza el '+fd(facInicio()));return}dios.push('factura antes de la fecha de inicio ('+fd(facInicio())+')')}
  if(t.dios)dios.push('simplificada a cliente profesional sin '+t.falta.join(', '));
  if(dios.length&&!(await confirmar('⚡ MODO DIOS. Vas a saltarte: '+dios.join('; ')+'. ¿Seguir?')))return;
  if(facActiva(it)){toast('Esta entrada ya tiene factura');return}
  if(f.cliente.nif&&!(await nifConfirmar(f.cliente.nif,'el cliente',f.cliente.dtipo)))return;
  if(!(await confirmar(`¿Emitir ${t.tipo==='completa'?'factura completa':'factura simplificada'} de ${eur(f.total)} a ${it.cli.nombre}? Una vez emitida no se puede modificar ni borrar: solo rectificar.`)))return;
  try{f.num=await facNumero(f.serie)}catch(e){toast(e.message);return}
  if(typeof vfAlEmitir==='function')await vfAlEmitir(f);
  f.emitida=new Date().toISOString();const pr=persona(YO);f.por=pr?pr.nombre:'';
  (it.facturas=it.facturas||[]).push(f);it.factura=f.num;
  log(it,'Factura '+f.num+' emitida: '+eur(f.total)+(f.pago?' · '+f.pago:'')+(dios.length?' · ⚡ MODO DIOS: '+dios.join('; ')+(quien()?' ('+quien()+')':''):''));
  await save();render();toast('Factura '+f.num+' emitida');
}
async function facRectificar(it,i){
  const o=it.facturas[i];if(!o||o.anulada||o.serie==='FR')return;
  const d=$('#dlg');
  const motivo=await new Promise(ok=>{d.innerHTML=`<p style="margin-top:0"><b>Rectificar la factura ${esc(o.num)}</b></p><p class="note">Se emite una factura rectificativa que anula la original (importes en negativo). Después podrás hacer la factura correcta.</p><label>Motivo<textarea id="rmot" placeholder="Ej.: error en los datos del cliente, importe incorrecto…"></textarea></label><div class="bar" style="justify-content:flex-end;margin-top:8px"><button class="btn" value="">Cancelar</button><button class="btn d" value="ok">Emitir rectificativa</button></div>`;
    d.onclick=ev=>{const b=ev.target.closest('button');if(!b)return;const v=b.value?($('#rmot').value||'').trim():null;if(b.value&&!v){toast('Escribe el motivo');return}d.close();ok(v)};d.showModal()});
  if(!motivo)return;
  const f=structuredClone(o);delete f.anulada;delete f.emitida;delete f.por;
  f.serie='FR';f.tipo='rectificativa';f.fecha=today();f.rect={num:o.num,fecha:o.fecha,motivo};
  f.lineas=o.lineas.map(l=>({...l,cant:-l.cant,imp:-l.imp}));Object.assign(f,{base:-o.base,iva:-o.iva,total:-o.total,cuenta:0,pagar:-o.total,cuentaTxt:''});
  try{f.num=await facNumero('FR')}catch(e){toast(e.message);return}
  if(typeof vfAlEmitir==='function')await vfAlEmitir(f);
  f.emitida=new Date().toISOString();const pr=persona(YO);f.por=pr?pr.nombre:'';
  o.anulada=f.num;it.facturas.push(f);it.factura='';
  log(it,'Factura '+o.num+' rectificada por '+f.num+' · '+motivo);
  await save();render();toast('Rectificativa '+f.num+' emitida');
}
/* libro de facturas emitidas */
function facTodas(d,h){const o=[];for(const it of DB.items)for(const f of(it.facturas||[]))if(f.fecha>=d&&f.fecha<=h)o.push(f);for(const u of USD())for(const f of(u.facturas||[]))if(f.fecha>=d&&f.fecha<=h)o.push(f);return o.sort((a,b)=>(a.fecha+a.num).localeCompare(b.fecha+b.num))}
function facCSV(L){
  const n=v=>String(r2(v).toFixed(2)).replace('.',','),q=v=>'"'+String(v??'').replace(/"/g,'""')+'"';
  const H=['Nº factura','Serie','Tipo','Régimen','Fecha expedición','Fecha operación','Cliente','NIF cliente','Base imponible','Tipo IVA %','Cuota IVA','Total','Pagado a cuenta','Forma de pago','Entrada / documento de compra','Rectifica a','Rectificada por'];
  const R=L.map(f=>[f.num,f.serie,f.tipo,f.rebuInt?'REBU (margen)':'General',fd(f.fecha),fd(f.fOper),f.cliente.nombre,f.cliente.nif,n(f.base),f.ivaPct,n(f.iva),n(f.total),n(f.cuenta||0),f.pago,f.entrada,f.rect?.num||'',f.anulada||'']);
  const tot=['TOTAL','','','','','','','',n(L.reduce((t,f)=>t+f.base,0)),'',n(L.reduce((t,f)=>t+f.iva,0)),n(L.reduce((t,f)=>t+f.total,0)),'','','','',''];
  return '﻿'+[H,...R,tot].map(r=>r.map(q).join(';')).join('\r\n');
}
function facLibroCard(){
  const y=today().slice(0,4),m=+today().slice(5,7),q=Math.floor((m-1)/3);
  const qd=(yy,qq)=>[yy+'-'+pad(qq*3+1)+'-01',yy+'-'+pad(qq*3+3)+'-'+(qq===0||qq===3?'31':'30')];
  const [d0,h0]=qd(y,q);
  const L=facTodas(V('lb_d')||d0,V('lb_h')||h0);
  return `<div class="card"><h3>Libro de facturas emitidas<button class="hl" data-help="facturas" aria-label="Ayuda">?</button></h3>
  <div class="grid">${F('lb_d','Desde',d0,'type="date"')}${F('lb_h','Hasta',h0,'type="date"')}</div>
  <div class="bar" style="margin-top:8px"><button class="btn p" data-act="libroCSV">📒 Descargar libro (Excel)</button><button class="btn" data-act="libroPDF">📄 PDF con todas las facturas</button></div>
  <p class="note" style="margin-bottom:0">Por defecto, el trimestre actual. El libro se abre con Excel. Mándalo a la gestoría junto con el PDF.</p></div>`;
}
