/* ELDOMTECS SAT · módulo recogidas web (se carga después de core.js) */
SAT_MODS.recogidas={n:'Recogidas pagadas en la web',v:'1.0'};
/* ================= RECOGIDAS WEB =================
   Las crea la nube cuando un cliente paga en masmasters.es (recogidas.sql). Aquí se apuntan transportista, seguimiento
   y fechas. «Recibido en el taller» crea la entrada TM con todos los datos. La nube manda: los cambios necesitan conexión. */
let recogErr='',rcVerTodas=false,rcOcupado=false;
const RCG=()=>DB.recog||(DB.recog=[]);
const RC_TRANSP=['CTT Express','SEUR','Correos Express','GLS','MRW'];
const RC_EST={anulada:'Anulada',recibida:'Recibida',camino:'En camino al taller',prog:'Recogida programada',nueva:'Por programar'};
const rcEstado=r=>r.itemId?'recibida':r.anulada?'anulada':r.fRecog?'camino':r.fPrev||r.seg?'prog':'nueva';
const rcAbiertas=()=>(DB?.recog||[]).filter(r=>!r.itemId&&!(r.anulada&&r.vista));
const webIda=it=>it?.op?.trIda?Math.min(num(it.web?.ida),num(it.op.trIdaImp)):0; // recogida ya pagada en la web

async function syncRecogidas(){
  if(!SB||!cloudOn())return false;
  const S=DB.syncR||(DB.syncR={last:''});let ch=false;
  const{data,error}=await SB.from('sat_recogidas').select('id,data,deleted,updated_at').gt('updated_at',S.last||'1970-01-01T00:00:00Z').order('updated_at',{ascending:true});
  if(error)throw error;
  for(const r of data||[]){const L=RCG(),i=L.findIndex(x=>x.id===r.id);
    if(r.deleted){if(i>=0)L.splice(i,1)}
    else{if(i<0&&S.last&&!r.data.itemId)toast('🚚 Nueva recogida pagada en la web: '+(r.data.cli?.nombre||''));if(i>=0)L[i]=r.data;else L.push(r.data)}
    S.last=r.updated_at;ch=true}
  return ch;
}
/* guarda solo los campos cambiados sobre lo último que haya en la nube */
async function rcGuardar(id,cambios,txt){
  if(!cloudOn()){toast('Sin conexión con la nube: no se puede guardar ahora');return false}
  const{data,error}=await SB.from('sat_recogidas').select('data').eq('id',id).single();
  if(error){toast('No se pudo guardar: '+error.message);return false}
  const d={...data.data,...cambios};
  if(txt)d.hist=[...(d.hist||[]),{t:new Date().toISOString(),u:quien(),a:txt}];
  const r=await SB.from('sat_recogidas').update({data:d}).eq('id',id);
  if(r.error){toast('No se pudo guardar: '+r.error.message);return false}
  await sync();return true;
}
function rcAviso(r){
  const n=(r.cli.nombre||'').split(' ')[0];
  return `Hola${n?', '+n:''}. Somos Masmasters. Hemos programado la recogida de tu Thermomix ${r.modelo}${r.fPrev?' para el '+fd(r.fPrev):''}${r.transp?' con '+r.transp:''}.${r.seg?'\nNº de seguimiento: '+r.seg:''}\n\nTen la máquina embalada, completa (base, vaso y tapa) y con tu nombre y teléfono dentro de la caja. Te avisaremos cuando llegue al taller.`;
}
function rcCard(r){
  const e=rcEstado(r),cer=e==='recibida',x=esc(r.id),f=(k,l,v,ex='')=>F('rc_'+k+'_'+r.id,l,v||'',ex+(cer?' disabled':''));
  return `<div class="card${r.anulada?' warnc':''}" data-rcid="${x}"><div class="bar"><h3 style="margin:0;text-transform:none">Pedido web ${esc(r.pedido)} · ${esc(r.cli.nombre)}</h3><span class="sp"></span><span class="st ${cer?'entregado':e==='camino'?'aceptado':e==='anulada'?'rechazado':'presupuestado'}">${RC_EST[e]}</span></div>
  ${r.anulada?`<div class="warn" style="margin-top:8px">⚠ Pedido anulado o devuelto en la web el ${fd(r.anulada)}. ${cer?'':'Cancela la recogida con el transportista si ya está pedida.'}</div>`:''}
  <dl class="kv" style="margin-top:10px"><dt>Aparato</dt><dd>Thermomix ${esc(r.modelo)}${r.uso==='profesional'?' · <b>uso profesional</b>':''}</dd><dt>Avería</dt><dd>${esc(r.averia)}</dd>
    <dt>Dirección</dt><dd>${esc([r.cli.dom,r.cli.cp].filter(Boolean).join(', '))}</dd><dt>Contacto</dt><dd>${esc([r.cli.tel,r.cli.email].filter(Boolean).join(' · '))}</dd>
    ${r.horario?`<dt>Días y horas en casa</dt><dd>${esc(r.horario)}</dd>`:''}<dt>Pagado</dt><dd>${eur(num(r.rev)+num(r.ida))} el ${fd(r.fPago)} (${esc(r.medio)}): revisión ${eur(num(r.rev))} + recogida ${eur(num(r.ida))}</dd>
    ${cer?`<dt>Recibida</dt><dd>${fd(r.fLleg)} · entrada <a href="#" data-goto="${esc(r.itemId)}">${esc(r.code)}</a></dd>`:''}</dl>
  <div class="grid" style="margin-top:10px">${f('transp','Transportista',r.transp,`list="rc_tr"`)}${f('seg','Nº de seguimiento',r.seg,'autocomplete="off"')}
    ${f('fPrev','Fecha prevista de recogida',r.fPrev,'type="date"')}${f('fRecog','Recogida por el mensajero el',r.fRecog,'type="date"')}${f('notas','Notas',r.notas,'w2')}</div>
  <div class="bar" style="margin-top:10px">${cer?'':`<button class="btn" data-rc="guardar">Guardar</button><button class="btn wa" data-rc="wa">Avisar al cliente</button><button class="btn" data-rc="trans">📨 Avisar al transportista</button>`}${r.conFoto&&!cer?'<button class="btn" data-rc="foto">📷 Ver foto</button>':''}
    <span class="sp"></span>${cer?'':r.anulada?'<button class="btn d" data-rc="archivar">Archivar</button>':''}${cer?'':'<button class="btn p" data-rc="recibir">✔ Recibido en el taller</button>'}</div>
  <div data-rcfoto></div></div>`;
}
const rcSinGuardar=()=>[...document.querySelectorAll('[data-rcid] input')].some(i=>i.value!==i.defaultValue);
function vRecogidas(){
  const L=[...(DB.recog||[])].filter(r=>rcVerTodas||(!r.itemId&&!(r.anulada&&r.vista))).sort((a,b)=>rcVerTodas?b.fPago.localeCompare(a.fPago):a.fPago.localeCompare(b.fPago));
  return `<h2>Recogidas de la web</h2>${recogErr?`<div class="warn">${esc(recogErr)}</div>`:''}
  <p class="note">Cada pago en masmasters.es aparece aquí solo. Apunta el transportista, el seguimiento y las fechas. Cuando llegue la máquina, pulsa «Recibido en el taller»: se crea la entrada con todos los datos.</p>
  <label class="chk"><input type="checkbox" id="rc_todas"${rcVerTodas?' checked':''}>Ver también las recibidas y archivadas</label>
  <datalist id="rc_tr">${RC_TRANSP.map(t=>`<option value="${t}">`).join('')}</datalist>
  ${L.map(rcCard).join('')||'<div class="empty">No hay recogidas pendientes.</div>'}
  <details class="card"><summary><b>Envíos</b>: transportista, IBAN y web</summary><div class="grid" style="margin-top:10px">${F('ev_cont','Correo o WhatsApp del transportista',ENV().trCont)}${F('ev_iban','IBAN para transferencias',ENV().iban)}${F('ev_web','Dirección de la web',ENV().web,'type="url"')}</div><div class="bar" style="margin-top:8px"><button class="btn" data-env="cfg">Guardar</button></div></details>`;
}
document.addEventListener('change',e=>{if(e.target.id==='rc_todas'){rcVerTodas=e.target.checked;render()}});
document.addEventListener('click',async e=>{
  const b=e.target.closest('[data-rc]');if(!b||view!=='recog'||rcOcupado)return;
  const box=b.closest('[data-rcid]'),id=box.dataset.rcid,r=RCG().find(x=>x.id===id);if(!r)return;
  const leer=()=>{const c={};for(const k of['transp','seg','fPrev','fRecog','notas']){const v=V('rc_'+k+'_'+id);if(v!==(r[k]||''))c[k]=v}return c};
  const guardar=async()=>{const c=leer(),N={transp:'transportista',seg:'seguimiento',fPrev:'fecha prevista',fRecog:'recogida por el mensajero',notas:'notas'};
    return Object.keys(c).length?rcGuardar(id,c,'Cambio: '+Object.entries(c).map(([k,v])=>N[k]+(k==='notas'?'':' '+(k[0]==='f'?fd(v)||'sin fecha':v||'vacío'))).join(', ')):true};
  rcOcupado=true;b.disabled=true;
  try{switch(b.dataset.rc){
    case'guardar':if(await guardar()){toast('Recogida guardada');render()}break;
    case'wa':{const c=leer();abrirWa(r.cli.tel,rcAviso({...r,...c}));await guardar();render();break} // primero la ventana: si no, el navegador la bloquea
    case'trans':{const c=leer();if(transpAviso({cli:r.cli,horario:r.horario,fecha:c.fPrev??r.fPrev,seg:c.seg??r.seg,ref:'Pedido web '+r.pedido}))await guardar();render();break}
    case'foto':{const{data,error}=await SB.from('sat_recogidas').select('foto').eq('id',id).single();
      box.querySelector('[data-rcfoto]').innerHTML=error||!data?.foto?'<p class="note">No se pudo cargar la foto.</p>':`<img src="${esc(data.foto)}" alt="Foto enviada por el cliente" style="max-width:100%;border-radius:8px;margin-top:10px">`;break}
    case'archivar':if(await rcGuardar(id,{vista:true},'Archivada'))render();break;
    case'recibir':{
      if(!(await confirmar(`¿Ha llegado al taller la Thermomix ${r.modelo} de ${r.cli.nombre}? Se creará la entrada con su número.${r.anulada?' OJO: el pedido está anulado o devuelto en la web.':''}`)))break;
      if(!(await guardar()))break;
      const{data,error}=await SB.rpc('sat_recogida_recibir',{p_id:id,p_quien:quien(),p_recibe:yoValido()});
      if(error||!data){toast('No se pudo crear la entrada: '+(error?.message||'sin respuesta'));break}
      for(let i=0;i<40&&!DB.items.some(x=>x.id===data.id);i++){await sync();await new Promise(ok=>setTimeout(ok,250))}
      if(!DB.items.some(x=>x.id===data.id)){toast('Entrada '+data.code+' creada. Aparecerá al sincronizar.');break}
      go('ficha',data.id);toast('Entrada '+data.code+(data.nuevo?' creada. Completa nº de serie y estado visible':' ya estaba creada'));break}
  }}finally{rcOcupado=false;b.disabled=false}
});

/* ================= ENVÍO DE VUELTA (reparado o no) =================
   Factura → cobro previo (enlace con tarjeta o transferencia) → etiqueta y aviso al transportista → seguimiento → confirmación. */
const ENV=()=>({web:'https://masmasters.es/',iban:'',trCont:'',...(DB.cfg.envio||{})});
const envPagar=it=>{const f=facActiva(it);return f?num(f.pagar):garCubre(it)==='si'?0:num(facBorrador(it,{}).pagar)};
const envPagado=it=>r2((it.cobros||[]).reduce((t,c)=>t+num(c.importe),0)+num(it.envio?.transf?.importe));
const envFalta=it=>Math.max(0,r2(envPagar(it)-envPagado(it)));
/* factura que se cobra antes de enviar: en la Caja cuenta cada cobro el día que llega, no la factura */
const ENV_PAGO='Antes del envío (tarjeta o transferencia)',envPrevio=it=>!!(it.op?.trVuelta&&(it.web||it.envio)&&!it.fEntrega);
const envFacOk=it=>!!facActiva(it)||!facBorrador(it,{}).lineas.length;
function envPaso(it){
  const p=(col,txt,sel)=>({col,k:'env',sel,txt});
  if(!envFacOk(it))return p('avi','Emite la factura antes de enviar','button[data-act=facEmitir]');
  if(envFalta(it)>0)return it.fAviso?p('rec','Esperando el pago del cliente antes de enviar','[data-env=pago]'):p('avi','Pide el pago al cliente antes de enviar','[data-env=pago]');
  if(!it.envio?.fSalida)return p('tra','Prepara el envío: etiqueta, transportista y seguimiento','[data-env=etq]');
  return p('tra','Enviado: esperando que el cliente confirme que lo ha recibido','[data-env=entregado]');
}
function envCard(it){
  if(it.salida)return'';
  const listo=it.fRep||it.acept?.estado==='no'||it.fAviso||garCubre(it)==='si';
  if(!it.op?.trVuelta)return it.fEntrega||!listo&&!it.web?'':`<div class="card"><h3>Envío al cliente</h3><div class="bar"><button class="btn" data-env="activar">🚚 Enviar a casa del cliente</button><span class="note">${it.web?'Vino por recogida web. ':''}Añade el envío a la factura. Si lo recoge en el taller, no hace falta.</span></div></div>`;
  if(it.fEntrega&&!it.envio&&!it.recibidoWeb)return'';
  const e=it.envio||{},pag=envPagar(it),falta=envFalta(it),fac=envFacOk(it),fin=!!it.fEntrega,ok=x=>x?'✅':'▫️';
  return `<div class="card" id="envcard"><h3>Envío al cliente${it.acept?.estado==='no'?' · sin reparar':''}</h3>
  <p style="margin:6px 0">${ok(fac)} <b>1. Factura</b> ${fac?(facActiva(it)?esc(facActiva(it).num)+' · a pagar '+eur(pag):'no hace falta: nada que cobrar'):'· emítela arriba antes de enviar (incluye el envío)'}</p>
  <p style="margin:6px 0">${ok(fac&&falta<=0)} <b>2. Pago</b> ${pag<=0?'· nada pendiente':falta<=0?'· cobrado '+eur(envPagado(it)):'· pendiente '+eur(falta)}
    ${(it.cobros||[]).map(c=>`<br><span class="note">${eur(num(c.importe))} · web, ${esc(c.medio)} · ${fd(c.fecha)} · pedido ${esc(c.pedido)}</span>`).join('')}${e.transf?`<br><span class="note">${eur(num(e.transf.importe))} · transferencia anotada el ${fd(e.transf.fecha)}</span>`:''}</p>
  ${fac&&falta>0&&!fin?`<div class="bar"><button class="btn wa" data-env="pago">💳 Enviar enlace de pago</button><button class="btn wa" data-env="transf">🏦 Pedir transferencia</button><button class="btn" data-env="transfOk">✔ Transferencia recibida</button></div>`:''}
  <p style="margin:12px 0 6px">${ok(e.fSalida)} <b>3. Transportista</b>${e.fSalida?' · salió el '+fd(e.fSalida):''}</p>
  <div class="grid"><datalist id="rc_tr2">${RC_TRANSP.map(t=>`<option value="${t}">`).join('')}</datalist>${F('en_transp','Transportista',e.transp||it.web?.transp||'','list="rc_tr2"')}${F('en_seg','Nº de seguimiento',e.seg||'','autocomplete="off"')}${F('en_fecha','Fecha de recogida en el taller',e.fecha||'','type="date"')}</div>
  <div class="bar" style="margin-top:8px"><button class="btn" data-env="guardar">Guardar</button><button class="btn" data-env="etq">🏷 Etiqueta de envío</button><button class="btn" data-env="trans">📨 Avisar al transportista</button>${fin?'':'<button class="btn wa" data-env="enviado">🚚 Enviado: avisar al cliente</button>'}</div>
  <p style="margin:12px 0 6px">${ok(fin)} <b>4. Entrega</b> ${it.recibidoWeb?'· el cliente lo confirmó el '+fdt(it.recibidoWeb):fin?'· '+fd(it.fEntrega):e.fSalida?'· esperando la confirmación del cliente':''}</p>
  ${!fin&&e.fSalida?'<div class="bar"><button class="btn" data-env="entregado">✔ Entregado (lo confirma el transportista)</button></div>':''}</div>`;
}
const envRemite=()=>{const e=DB.cfg.empresa;return `MASMASTERS · ${e.nombre}\n${e.dir}, ${e.cp}\nTel. ${e.tel}`};
function etqEnvioDoc(it){
  const c=it.cli,e=it.envio||{},tr=V('en_transp')||e.transp||'',sg=V('en_seg')||e.seg||'',m=DB.cfg.empresa;
  return{page:'100mm 150mm',title:'Envío '+it.code,css:`.doc .env{width:100mm;height:149mm;padding:6mm;box-sizing:border-box;font-family:Arial,Helvetica,sans-serif;color:#000;display:flex;flex-direction:column;gap:4mm;overflow:hidden}.doc .env small{font-size:8pt;text-transform:uppercase;letter-spacing:.4pt}.doc .env .r{font-size:9pt;line-height:1.3;border-bottom:.5mm solid #000;padding-bottom:3mm}.doc .env .d{font-size:15pt;line-height:1.25;flex:1}.doc .env .d b{font-size:18pt}.doc .env .p{border:.7mm solid #000;text-align:center;font-weight:700;font-size:13pt;padding:2mm}.doc .env .t{font-size:11pt}`,
  pages:[`<div class="env"><div class="r"><small>Remitente</small><br><b>MASMASTERS</b> · ${esc(m.nombre)}<br>${esc(m.dir)} · ${esc(m.cp)}<br>Tel. ${esc(m.tel)}</div>
  <div class="d"><small>Destinatario</small><br><b>${esc(c.nombre)}</b><br>${esc(c.dom)}<br><b>${esc(c.cp)}</b><br>Tel. ${esc(c.tel)}</div>
  <div class="p">FRÁGIL · ESTE LADO ARRIBA ↑</div>
  <div class="t">${tr?'Transportista: <b>'+esc(tr)+'</b><br>':''}${sg?'Seguimiento: <b>'+esc(sg)+'</b><br>':''}Ref.: <b>${esc(it.code)}</b></div><div>${bcSVG(it.code,'width:88mm;height:14mm')}</div></div>`]};
}
/* aviso al transportista: ida (casa del cliente → taller) o vuelta (taller → cliente) */
function transpAviso(o){
  const t=ENV().trCont;if(!t){toast('Pon el correo o el WhatsApp del transportista en Recogidas → Envíos');return}
  const e=DB.cfg.empresa,taller=`MASMASTERS (${e.nombre})\n${e.dir}, ${e.cp}\nTel. ${e.tel}\nL-V 9:30-14:00 y 17:00-19:00`,cli=`${o.cli.nombre}\n${o.cli.dom}, ${o.cli.cp}\nTel. ${o.cli.tel}${o.horario?'\nHorario: '+o.horario:''}`;
  const txt=`Hola. Solicitamos una recogida${o.fecha?' para el '+fd(o.fecha):''}.\n\nRECOGER EN:\n${o.vuelta?taller:cli}\n\nENTREGAR EN:\n${o.vuelta?cli:taller}\n\nBulto: 1 caja, robot de cocina, unos 10 kg. Frágil.\nReferencia: ${o.ref}${o.seg?'\nSeguimiento: '+o.seg:'\n\nPor favor, envíennos el número de seguimiento.'}`;
  return t.includes('@')?abrirMail(t,'Recogida '+o.ref+' · Masmasters',txt):abrirWa(t,txt);
}
async function envEnlace(it,tipo,imp){
  if(!cloudOn())throw new Error('sin conexión con la nube');
  await sync();
  const{data,error}=await SB.rpc('sat_web_enlace',{p_item:it.id,p_tipo:tipo,p_importe:imp||0});
  if(error||!data)throw new Error(error?.message||'sin respuesta');
  return ENV().web.replace(/\/*$/,'/')+data;
}
/* WhatsApp con enlace: la ventana se abre con el toque y se rellena al llegar el enlace (si no, el navegador la bloquea) */
async function waConEnlace(it,tipo,imp,texto){
  if(!waNum(it.cli.tel)){toast('El cliente no tiene teléfono');return false}
  const w=window.open('about:blank','_blank');
  try{const u=await envEnlace(it,tipo,imp),url='https://wa.me/'+waNum(it.cli.tel)+'?text='+encodeURIComponent(texto(u));if(w)w.location.href=url;else location.href=url;return true}
  catch(x){w?.close();toast('No se pudo crear el enlace: '+x.message);return false}
}
document.addEventListener('click',async ev=>{
  const b=ev.target.closest('[data-env]');if(!b||rcOcupado)return;
  if(b.dataset.env==='cfg'){DB.cfg.envio={...DB.cfg.envio,trCont:V('ev_cont'),iban:V('ev_iban'),web:V('ev_web')||'https://masmasters.es/'};if(SB)st().cfgDirty=true;await save();render();toast('Guardado');return}
  if(view!=='ficha')return;
  const id=cur,get=()=>DB.items.find(i=>i.id===id);let it=get();if(!it)return;
  const n=(it.cli.nombre||'').split(' ')[0],ap=apTxt(it.ap);
  const campos=()=>{const o=get(),e=o.envio||{},c={transp:V('en_transp'),seg:V('en_seg'),fecha:V('en_fecha')};return{...e,...c}};
  rcOcupado=true;
  try{switch(b.dataset.env){
    case'activar':{const f=facActiva(it);if(f&&!(await confirmar('La factura '+f.num+' ya está emitida sin el envío. Para cobrarlo tendrás que rectificarla. ¿Añadir el envío igualmente?')))break;
      it=get();it.op.trVuelta=true;const gar=garCubre(it)==='si';if(gar)it.op.trVueltaImp='';else if(!num(it.op.trVueltaImp))it.op.trVueltaImp=it.web?'10':(DB.cfg.transp?.vuelta||'10');
      it.envio=it.envio||{};log(it,'Envío a domicilio añadido'+(gar?' (gratis, en garantía)':': '+eur(num(it.op.trVueltaImp))));await save();render();break}
    case'pago':{const imp=envFalta(it);const ok=await waConEnlace(it,'pago',imp,u=>`Hola${n?', '+n:''}. Tu ${ap} (entrada ${it.code}) está ${it.acept?.estado==='no'?'lista para devolvértela sin reparar':'reparada'}. Antes de enviártela, puedes pagar ${eur(imp)} con tarjeta aquí:\n${u}\n\nEn cuanto recibamos el pago, sale hacia tu casa.`);
      if(ok){it=get();it.fAviso=it.fAviso||today();log(it,'Enlace de pago enviado: '+eur(imp));await save();render()}break}
    case'transf':{const iban=ENV().iban;if(!iban){toast('Pon el IBAN en Recogidas → Envíos');break}
      const imp=envFalta(it);if(abrirWa(it.cli.tel,`Hola${n?', '+n:''}. Tu ${ap} (entrada ${it.code}) está ${it.acept?.estado==='no'?'lista para devolvértela sin reparar':'reparada'}. Antes de enviártela, haz una transferencia de ${eur(imp)}:\n\nTitular: ${DB.cfg.empresa.nombre}\nIBAN: ${iban}\nConcepto: ${it.code}\n\nEn cuanto llegue, sale hacia tu casa.`)){it.fAviso=it.fAviso||today();log(it,'Transferencia pedida: '+eur(imp));await save();render()}break}
    case'transfOk':{const imp=envFalta(it);if(!(await confirmar('¿Ha llegado al banco la transferencia de '+eur(imp)+' de '+it.cli.nombre+'?')))break;it=get();
      it.envio={...it.envio,transf:{fecha:today(),importe:r2(num(it.envio?.transf?.importe)+imp)}};log(it,'Transferencia recibida: '+eur(imp));await save();render();break}
    case'guardar':it.envio=campos();log(it,'Datos del envío guardados'+(it.envio.seg?' · seguimiento '+it.envio.seg:''));await save();render();toast('Guardado');break;
    case'etq':if(!envFacOk(it)){toast('Emite antes la factura');break}if(envFalta(it)>0){toast('Falta cobrar '+eur(envFalta(it))+': la etiqueta se imprime cuando conste el pago');break}verDoc(etqEnvioDoc(it),'Envio '+it.code+'.pdf','Etiqueta de envío '+it.code);break;
    case'trans':{const c=campos();if(transpAviso({vuelta:true,cli:it.cli,fecha:c.fecha,seg:c.seg,ref:it.code})){it.envio=c;log(it,'Aviso al transportista');await save()}break}
    case'enviado':{const c=campos();
      if(!envFacOk(it)||envFalta(it)>0){if(!(await confirmar(!envFacOk(it)?'Falta emitir la factura. ¿Enviar de todas formas?':'Faltan por cobrar '+eur(envFalta(it))+'. ¿Enviar de todas formas?')))break}
      if(!c.seg&&!(await confirmar('No has puesto el nº de seguimiento. ¿Seguir sin él?')))break;
      const ok=await waConEnlace(it,'recibido',0,u=>`Hola${n?', '+n:''}. Tu ${ap} (entrada ${it.code}) va de camino${c.transp?' con '+c.transp:''}.${c.seg?'\nNº de seguimiento: '+c.seg:''}\n\nCuando la recibas, confírmanoslo aquí:\n${u}\n\nRevisa la caja delante del mensajero. Si tiene golpes, haz fotos y escríbenos.`);
      if(ok){it=get();it.envio={...it.envio,...c,fSalida:today()};it.fAviso=it.fAviso||today();log(it,'Enviado al cliente'+(c.transp?' con '+c.transp:'')+(c.seg?' · '+c.seg:''));await save();render()}break}
    case'entregado':if(await confirmar('¿Consta como entregado al cliente? La garantía empieza a contar hoy.')){it=get();it.fEntrega=today();log(it,'Entregado al cliente por el transportista');await save();render()}break;
  }}finally{rcOcupado=false}
});

/* ================= EL APARATO NO VUELVE AL CLIENTE =================
   Presupuesto rechazado: renuncia al aparato, o lo vende al taller para piezas. Sin envío, con aceptación por escrito. */
const SALN={renuncia:'El cliente no lo quiere de vuelta',venta:'El cliente lo vende para piezas'};
let SALCOMPRA=null; // entrada cuya compra se está preparando en «Usados»
function salPaso(it){
  const s=it.salida,p=(col,txt,sel)=>({col,k:'sal',sel,txt});
  if(!it.salidaAcep)return s.fPedido?p('rec','Esperando que el cliente acepte por escrito','[data-sal=enlace]'):p('avi','Pide al cliente que lo acepte por escrito','[data-sal=enlace]');
  return s.tipo==='venta'?p('rec','Haz el documento de compra y paga al cliente','[data-sal=comprar]'):p('rec','Aceptado: cierra la entrada','[data-sal=cerrar]');
}
function salCerrar(it,txt){it.fEntrega=today();it.salida.fin=today();log(it,txt)}
const salTexto=it=>it.salida.tipo==='venta'
  ?`${it.cli.nombre} declara que el aparato ${apTxt(it.ap)} (entrada ${it.code}) es suyo, de procedencia lícita y libre de cargas, y lo vende a ${DB.cfg.empresa.nombre} para piezas por ${eur(num(it.salida.precio))}.`
  :`${it.cli.nombre} declara que el aparato ${apTxt(it.ap)} (entrada ${it.code}) es suyo, no quiere que se le devuelva y lo cede gratis a ${DB.cfg.empresa.nombre}, que puede reciclarlo o aprovechar sus piezas.`;
function salCard(it){
  const s=it.salida;
  if(!s){
    if(it.acept?.estado!=='no'||it.fEntrega||it.envio?.fSalida||it.serie==='M')return'';
    return `<div class="card"><h3>¿No quiere el aparato de vuelta?</h3><div class="bar" style="align-items:flex-end"><button class="btn" data-sal="renuncia">♻️ No lo quiere</button>${F('sal_precio','Precio que le pagas (€)','','inputmode="decimal"')}<button class="btn" data-sal="venta">💶 Lo vende para piezas</button></div><p class="note">En los dos casos no hay envío de vuelta ni se cobra.</p></div>`;
  }
  const a=it.salidaAcep;
  return `<div class="card"><h3>${SALN[s.tipo]}${s.tipo==='venta'?' · '+eur(num(s.precio)):''}</h3>
  <p style="margin:6px 0">${a?`✅ Aceptado por escrito el ${fdt(a.t)} · ${a.medio==='web'?'en la web':'firma en pantalla'} · ${esc(a.nombre)}${a.doc?' · '+esc(a.doc):''}${a.iban&&!s.fin?'<br>IBAN para pagarle: <b>'+esc(a.iban)+'</b>':''}`:'▫️ Falta que el cliente lo acepte por escrito'+(s.fPedido?' · enlace enviado el '+fd(s.fPedido):'')}</p>
  ${a?.img?`<img src="${esc(a.img)}" alt="Firma" style="height:56px;background:#fff;border-radius:6px">`:''}
  ${s.fin?`<p style="margin:6px 0">✅ Entrada cerrada el ${fd(s.fin)}${s.compra?' · documento de compra '+esc(s.compra):''}</p>`:`<div class="bar">${a?(s.tipo==='venta'?'<button class="btn p" data-sal="comprar">🧾 Hacer el documento de compra</button>':'<button class="btn p" data-sal="cerrar">✔ Cerrar la entrada</button>'):'<button class="btn wa" data-sal="enlace">Enviar enlace para que acepte</button><button class="btn" data-sal="firma">✍ Firma aquí</button>'}<button class="btn" data-sal="deshacer">Deshacer: lo quiere de vuelta</button></div>`}</div>`;
}
document.addEventListener('click',async ev=>{
  const b=ev.target.closest('[data-sal]');if(!b||rcOcupado||view!=='ficha')return;
  const id=cur,get=()=>DB.items.find(i=>i.id===id);let it=get();if(!it)return;
  const a=b.dataset.sal,n=(it.cli.nombre||'').split(' ')[0];
  rcOcupado=true;
  try{switch(a){
    case'renuncia':case'venta':{
      const precio=r2(num(V('sal_precio')));if(a==='venta'&&!(precio>0)){toast('Escribe el precio que le pagas');break}
      const f=facActiva(it);if(f&&it.op?.trVuelta&&!(await confirmar('La factura '+f.num+' ya incluye el envío de vuelta y habría que rectificarla. ¿Seguir?')))break;
      it=get();it.salida={tipo:a,...(a==='venta'?{precio}:{}),fecha:today(),vuelta:!!it.op?.trVuelta};it.op.trVuelta=false;
      log(it,SALN[a]+(a==='venta'?' por '+eur(precio):''));await save();render();break}
    case'enlace':{const s=it.salida,v=s.tipo==='venta';
      const ok=await waConEnlace(it,s.tipo,v?num(s.precio):0,u=>`Hola${n?', '+n:''}. Sobre tu ${apTxt(it.ap)} (entrada ${it.code}): ${v?`te lo compramos para piezas por ${eur(num(s.precio))}`:'nos dices que no lo quieres de vuelta'}. Confírmanoslo por escrito aquí:\n${u}\n\nAsí no hay envío de vuelta ni tienes que pagarlo.`);
      if(ok){it=get();it.salida.fPedido=today();log(it,'Pedida la aceptación por escrito');await save();render()}break}
    case'firma':{const img=await abrirPad(SALN[it.salida.tipo]+' · '+it.code,salTexto(it));if(!img)break;
      it=get();if(!it.salida||it.salidaAcep)break;it.salidaAcep={t:new Date().toISOString(),medio:'firma',nombre:it.cli.nombre,doc:it.cli.dni||'',img};log(it,'El cliente firma: '+SALN[it.salida.tipo].toLowerCase());await save();render();break}
    case'cerrar':if(await confirmar('¿Cerrar la entrada? El aparato se queda en el taller.')){it=get();salCerrar(it,'Entrada cerrada: el aparato se queda en el taller');await save();render()}break;
    case'comprar':{const s=it.salida,c=it.cli,d=it.salidaAcep?.doc||c.dni||'';SALCOMPRA=it.id;go('usadoNuevo');
      const P={uv_nombre:it.salidaAcep?.nombre||c.nombre,uv_dni:d,uv_dom:c.dom,uv_cp:c.cp,uv_tel:c.tel,a_tipo:it.ap.tipo,a_marca:it.ap.marca,a_modelo:it.ap.modelo,a_nserie:it.ap.nserie,u_desc:'Averiado, para piezas',u_precio:String(s.precio).replace('.',','),u_pago:it.salidaAcep?.iban?'Transferencia':'Efectivo'};
      for(const k in P){const e=$('#'+k);if(e)e.value=P[k]||''}break}
    case'deshacer':if(await confirmar('¿Volver al envío o recogida normal? Se borra la aceptación del cliente.')){it=get();if(it.salida.vuelta)it.op.trVuelta=true;delete it.salida;delete it.salidaAcep;log(it,'Deshecho: el cliente quiere el aparato de vuelta');await save();render()}break;
  }}finally{rcOcupado=false}
});
