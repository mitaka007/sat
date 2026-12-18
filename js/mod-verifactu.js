/* ELDOMTECS SAT · módulo verifactu (se carga después de core.js) */
SAT_MODS.verifactu={n:'Verifactu (preparado, DESACTIVADO)',v:'0.9'};
/* ================= VERI*FACTU — PREPARADO, SIN USAR =================
   Todo listo para cuando sea obligatorio (anunciado: octubre de 2028). Mientras DB.cfg.vf.on no sea true:
   - no se toca ninguna factura, no se guarda nada, no se envía nada;
   - solo hay una tarjeta de prueba en Ajustes (Modo Dios) que simula la cadena con las facturas ya emitidas.
   Normativa: RD 1007/2023, Orden HAC/1177/2024 y especificaciones técnicas de la AEAT
   (huella SHA-256 encadenada, QR tributario, registro de alta y de anulación, servicio web SOAP). */
const VF={
  ver:'1.0',
  urlQR:{prod:'https://www2.agenciatributaria.gob.es/wlpl/TIKE-CONT/ValidarQR',pru:'https://prewww2.aeat.es/wlpl/TIKE-CONT/ValidarQR'},
  urlWS:{prod:'https://www1.agenciatributaria.gob.es/wlpl/TIKE-CONT/ws/SistemaFacturacion/VerifactuSOAP',pru:'https://prewww1.aeat.es/wlpl/TIKE-CONT/ws/SistemaFacturacion/VerifactuSOAP'},
  nsLR:'https://www2.agenciatributaria.gob.es/static_files/common/internet/dep/aplicaciones/es/aeat/tike/cont/ws/SuministroLR.xsd',
  nsSI:'https://www2.agenciatributaria.gob.es/static_files/common/internet/dep/aplicaciones/es/aeat/tike/cont/ws/SuministroInformacion.xsd'
};
const vfOn=()=>DB.cfg.vf?.on===true;
const vfImp=n=>(Math.round(num(n)*100)/100).toFixed(2);
const vfFecha=iso=>{const[y,m,d]=String(iso).slice(0,10).split('-');return d+'-'+m+'-'+y};
const vfNif=s=>String(s||'').toUpperCase().replace(/[^0-9A-Z]/g,'');
/* Fecha y hora con huso, p. ej. 2026-12-18T07:41:05+01:00 */
function vfAhora(d=new Date()){const p=n=>String(n).padStart(2,'0'),o=-d.getTimezoneOffset(),s=o>=0?'+':'-',a=Math.abs(o);
  return `${d.getFullYear()}-${p(d.getMonth()+1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}${s}${p(a/60|0)}:${p(a%60)}`}
async function vfSha(t){const b=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(t));return[...new Uint8Array(b)].map(x=>x.toString(16).padStart(2,'0')).join('').toUpperCase()}
const vfT=v=>String(v??'').trim();
/* Cadena de la huella (especificación AEAT): campos fijos, nombre=valor, unidos con & */
const vfCadAlta=r=>`IDEmisorFactura=${vfT(r.nif)}&NumSerieFactura=${vfT(r.num)}&FechaExpedicionFactura=${vfT(r.fecha)}&TipoFactura=${vfT(r.tipo)}&CuotaTotal=${vfT(r.cuota)}&ImporteTotal=${vfT(r.total)}&Huella=${vfT(r.prev)}&FechaHoraHusoGenRegistro=${vfT(r.fh)}`;
const vfCadAnul=r=>`IDEmisorFacturaAnulada=${vfT(r.nif)}&NumSerieFacturaAnulada=${vfT(r.num)}&FechaExpedicionFacturaAnulada=${vfT(r.fecha)}&Huella=${vfT(r.prev)}&FechaHoraHusoGenRegistro=${vfT(r.fh)}`;
const vfHuella=r=>vfSha(r.anul?vfCadAnul(r):vfCadAlta(r));
/* Autoprueba con los 3 ejemplos oficiales de la AEAT */
async function vfAutoprueba(){
  const a={nif:'89890001K',num:'12345678/G33',fecha:'01-01-2024',tipo:'F1',cuota:'12.35',total:'123.45',prev:'',fh:'2024-01-01T19:20:30+01:00'};
  const ha=await vfHuella(a),b={...a,num:'12345679/G34',prev:ha,fh:'2024-01-01T19:20:35+01:00'},hb=await vfHuella(b);
  const hc=await vfHuella({anul:1,nif:'89890001K',num:'12345679/G34',fecha:'01-01-2024',prev:hb,fh:'2024-01-01T19:20:40+01:00'});
  return ha==='3C464DAF61ACB827C65FDA19F352A4E3BDC2C640E9E9FC4CC058073F38F12F60'&&hb==='F7B94CFD8924EDFF273501B01EE5153E4CE8F259766F88CF6ACB8935802A2B97'&&hc==='177547C0D57AC74748561D054A9CEC14B4C4EA23D1BEFD6F2E69E3A388F90C68';
}
/* QR tributario: nif, numserie, fecha (DD-MM-AAAA), importe con punto */
const vfQrUrl=(f,ent='prod')=>VF.urlQR[ent]+'?nif='+encodeURIComponent(vfNif(f.emisor?.cif||DB.cfg.empresa.cif))+'&numserie='+encodeURIComponent(f.num)+'&fecha='+vfFecha(f.fecha)+'&importe='+vfImp(f.total);
/* Todas las facturas emitidas (taller y usados), en orden de emisión */
function vfFacturas(){const L=[];
  for(const i of DB.items)for(const f of i.facturas||[])if(f.num)L.push(f);
  if(typeof USD==='function')for(const u of USD())for(const f of u.facturas||[])if(f.num)L.push(f);
  return L.sort((a,b)=>String(a.emitida||a.fecha).localeCompare(String(b.emitida||b.fecha)));
}
/* Tipo de factura para la AEAT */
function vfTipo(f){if(f.tipo==='simplificada')return'F2';if(f.tipo!=='rectificativa')return'F1';
  const o=vfFacturas().find(x=>x.num===f.rect?.num);return o?.tipo==='simplificada'?'R5':'R1'}
/* Registro de alta a partir de una factura de la app (prev = registro anterior de la cadena, o null) */
async function vfRegistro(f,prev,fh){
  const r={nif:vfNif(f.emisor?.cif||DB.cfg.empresa.cif),num:f.num,fecha:vfFecha(f.fecha),tipo:vfTipo(f),cuota:vfImp(f.iva),total:vfImp(f.total),
    prev:prev?.huella||'',fh:fh||vfAhora(),f};
  r.prevId=prev?{nif:prev.nif,num:prev.num,fecha:prev.fecha}:null;r.huella=await vfHuella(r);return r;
}
const vfX=s=>String(s??'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
function vfDestXml(c){const n=vfNif(c?.nif);if(!n)return'';const nom=`<sf:NombreRazon>${vfX((c.nombre||'').slice(0,120))}</sf:NombreRazon>`;
  if(['nif','nie',''].includes(c.dtipo||'')||(typeof esCIF==='function'&&esCIF(n)))return `<sf:Destinatarios><sf:IDDestinatario>${nom}<sf:NIF>${n}</sf:NIF></sf:IDDestinatario></sf:Destinatarios>`;
  return `<sf:Destinatarios><sf:IDDestinatario>${nom}<sf:IDOtro><sf:CodigoPais>ES</sf:CodigoPais><sf:IDType>${c.dtipo==='pas'?'03':'06'}</sf:IDType><sf:ID>${vfX(n)}</sf:ID></sf:IDOtro></sf:IDDestinatario></sf:Destinatarios>`}
/* XML del registro de alta (esquema SuministroInformacion) */
function vfXmlAlta(r){const f=r.f,e=DB.cfg.empresa,rebu=!!(f.rebu||f.rebuInt),ri=f.rebuInt;
  const desg=rebu?`<sf:DetalleDesglose><sf:Impuesto>01</sf:Impuesto><sf:ClaveRegimen>03</sf:ClaveRegimen><sf:CalificacionOperacion>S1</sf:CalificacionOperacion><sf:TipoImpositivo>${vfImp(ri?.ivaPct??f.ivaPct)}</sf:TipoImpositivo><sf:BaseImponibleOimporteNoSujeto>${vfImp(ri?.base??f.base)}</sf:BaseImponibleOimporteNoSujeto><sf:CuotaRepercutida>${vfImp(ri?.cuota??f.iva)}</sf:CuotaRepercutida></sf:DetalleDesglose>`
    :`<sf:DetalleDesglose><sf:Impuesto>01</sf:Impuesto><sf:ClaveRegimen>01</sf:ClaveRegimen><sf:CalificacionOperacion>S1</sf:CalificacionOperacion><sf:TipoImpositivo>${vfImp(f.ivaPct)}</sf:TipoImpositivo><sf:BaseImponibleOimporteNoSujeto>${vfImp(f.base)}</sf:BaseImponibleOimporteNoSujeto><sf:CuotaRepercutida>${vfImp(f.iva)}</sf:CuotaRepercutida></sf:DetalleDesglose>`;
  const rect=r.tipo[0]==='R'?`<sf:TipoRectificativa>I</sf:TipoRectificativa><sf:FacturasRectificadas><sf:IDFacturaRectificada><sf:IDEmisorFactura>${r.nif}</sf:IDEmisorFactura><sf:NumSerieFactura>${vfX(f.rect?.num)}</sf:NumSerieFactura><sf:FechaExpedicionFactura>${vfFecha(f.rect?.fecha||f.fecha)}</sf:FechaExpedicionFactura></sf:IDFacturaRectificada></sf:FacturasRectificadas>`:'';
  const enc=r.prevId?`<sf:Encadenamiento><sf:RegistroAnterior><sf:IDEmisorFactura>${r.prevId.nif}</sf:IDEmisorFactura><sf:NumSerieFactura>${vfX(r.prevId.num)}</sf:NumSerieFactura><sf:FechaExpedicionFactura>${r.prevId.fecha}</sf:FechaExpedicionFactura><sf:Huella>${r.prev}</sf:Huella></sf:RegistroAnterior></sf:Encadenamiento>`
    :`<sf:Encadenamiento><sf:PrimerRegistro>S</sf:PrimerRegistro></sf:Encadenamiento>`;
  const desc=(f.rect?.motivo?'Rectificación: '+f.rect.motivo:(f.lineas||[]).map(l=>l.desc).join('; ')||'Servicio de asistencia técnica').slice(0,500);
  return `<sf:RegistroAlta><sf:IDVersion>${VF.ver}</sf:IDVersion><sf:IDFactura><sf:IDEmisorFactura>${r.nif}</sf:IDEmisorFactura><sf:NumSerieFactura>${vfX(r.num)}</sf:NumSerieFactura><sf:FechaExpedicionFactura>${r.fecha}</sf:FechaExpedicionFactura></sf:IDFactura>`+
    `<sf:NombreRazonEmisor>${vfX(e.nombre)}</sf:NombreRazonEmisor><sf:TipoFactura>${r.tipo}</sf:TipoFactura>${rect}<sf:DescripcionOperacion>${vfX(desc)}</sf:DescripcionOperacion>`+
    (r.tipo==='F2'||r.tipo==='R5'?'':vfDestXml(f.cliente))+
    `<sf:Desglose>${desg}</sf:Desglose><sf:CuotaTotal>${r.cuota}</sf:CuotaTotal><sf:ImporteTotal>${r.total}</sf:ImporteTotal>${enc}`+
    `<sf:SistemaInformatico><sf:NombreRazon>${vfX(e.nombre)}</sf:NombreRazon><sf:NIF>${r.nif}</sf:NIF><sf:NombreSistemaInformatico>ELDOMTECS SAT</sf:NombreSistemaInformatico><sf:IdSistemaInformatico>ES</sf:IdSistemaInformatico><sf:Version>${vfX(APP_VER)}</sf:Version><sf:NumeroInstalacion>${vfX(DB.cfg.vf?.inst||'1')}</sf:NumeroInstalacion><sf:TipoUsoPosibleSoloVerifactu>S</sf:TipoUsoPosibleSoloVerifactu><sf:TipoUsoPosibleMultiOT>N</sf:TipoUsoPosibleMultiOT><sf:IndicadorMultiplesOT>N</sf:IndicadorMultiplesOT></sf:SistemaInformatico>`+
    `<sf:FechaHoraHusoGenRegistro>${r.fh}</sf:FechaHoraHusoGenRegistro><sf:TipoHuella>01</sf:TipoHuella><sf:Huella>${r.huella}</sf:Huella></sf:RegistroAlta>`;
}
/* XML de un registro de anulación (solo para anular un registro enviado por error; en la app las facturas se corrigen con rectificativa) */
function vfXmlAnul(r){const e=DB.cfg.empresa;
  const enc=r.prevId?`<sf:Encadenamiento><sf:RegistroAnterior><sf:IDEmisorFactura>${r.prevId.nif}</sf:IDEmisorFactura><sf:NumSerieFactura>${vfX(r.prevId.num)}</sf:NumSerieFactura><sf:FechaExpedicionFactura>${r.prevId.fecha}</sf:FechaExpedicionFactura><sf:Huella>${r.prev}</sf:Huella></sf:RegistroAnterior></sf:Encadenamiento>`:`<sf:Encadenamiento><sf:PrimerRegistro>S</sf:PrimerRegistro></sf:Encadenamiento>`;
  return `<sf:RegistroAnulacion><sf:IDVersion>${VF.ver}</sf:IDVersion><sf:IDFactura><sf:IDEmisorFacturaAnulada>${r.nif}</sf:IDEmisorFacturaAnulada><sf:NumSerieFacturaAnulada>${vfX(r.num)}</sf:NumSerieFacturaAnulada><sf:FechaExpedicionFacturaAnulada>${r.fecha}</sf:FechaExpedicionFacturaAnulada></sf:IDFactura>${enc}`+
    `<sf:SistemaInformatico><sf:NombreRazon>${vfX(e.nombre)}</sf:NombreRazon><sf:NIF>${r.nif}</sf:NIF><sf:NombreSistemaInformatico>ELDOMTECS SAT</sf:NombreSistemaInformatico><sf:IdSistemaInformatico>ES</sf:IdSistemaInformatico><sf:Version>${vfX(APP_VER)}</sf:Version><sf:NumeroInstalacion>${vfX(DB.cfg.vf?.inst||'1')}</sf:NumeroInstalacion><sf:TipoUsoPosibleSoloVerifactu>S</sf:TipoUsoPosibleSoloVerifactu><sf:TipoUsoPosibleMultiOT>N</sf:TipoUsoPosibleMultiOT><sf:IndicadorMultiplesOT>N</sf:IndicadorMultiplesOT></sf:SistemaInformatico>`+
    `<sf:FechaHoraHusoGenRegistro>${r.fh}</sf:FechaHoraHusoGenRegistro><sf:TipoHuella>01</sf:TipoHuella><sf:Huella>${r.huella}</sf:Huella></sf:RegistroAnulacion>`;
}
/* Sobre SOAP con hasta 1000 registros */
function vfSoap(regs){const e=DB.cfg.empresa;
  return `<?xml version="1.0" encoding="UTF-8"?>\n<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:sum="${VF.nsLR}" xmlns:sf="${VF.nsSI}"><soapenv:Header/><soapenv:Body><sum:RegFactuSistemaFacturacion>`+
    `<sum:Cabecera><sf:ObligadoEmision><sf:NombreRazon>${vfX(e.nombre)}</sf:NombreRazon><sf:NIF>${vfNif(e.cif)}</sf:NIF></sf:ObligadoEmision></sum:Cabecera>`+
    regs.map(r=>`<sum:RegistroFactura>${r.anul?vfXmlAnul(r):vfXmlAlta(r)}</sum:RegistroFactura>`).join('')+
    `</sum:RegFactuSistemaFacturacion></soapenv:Body></soapenv:Envelope>`;
}
/* ---- Enganches con las facturas: NO hacen nada mientras esté desactivado ---- */
async function vfAlEmitir(f){
  if(!vfOn())return;
  const ult=DB.cfg.vf.ultimo||null,r=await vfRegistro(f,ult);
  f.vf={huella:r.huella,fh:r.fh,tipo:r.tipo,qr:vfQrUrl(f,DB.cfg.vf.ent||'prod'),estado:'pendiente'};
  DB.cfg.vf.ultimo={nif:r.nif,num:r.num,fecha:r.fecha,huella:r.huella};if(SB)st().cfgDirty=true;
}
function vfBloqueFactura(f){
  if(!vfOn()||!f?.vf?.qr)return'';
  return `<div style="display:flex;gap:3mm;align-items:center;margin-top:4mm"><div style="width:32mm;height:32mm">${qrSVG(f.vf.qr)}</div><div style="font-size:8.5pt"><b>QR tributario:</b><br><b>VERI*FACTU</b><br>Factura verificable en la sede electrónica de la AEAT</div></div>`;
}
/* ---- Tarjeta de prueba (Ajustes, Modo Dios) ---- */
let VF_SIM=null;
function vVfCard(){if(!diosOn())return'';
  const s=VF_SIM;
  return `<div class="card"><h3>🧾 Verifactu · preparado, sin usar</h3>
  <p><b>Estado: DESACTIVADO.</b> Las facturas no llevan QR ni se envía nada a Hacienda. Fecha anunciada de obligación: <b>octubre de 2028</b>.</p>
  <p class="note">Ya preparado: huella SHA-256 encadenada, QR tributario, registros de alta y anulación en XML y función de envío para el servidor (sin desplegar). Falta, cuando toque: certificado electrónico de la SL, declaración responsable y probar en el entorno de pruebas de la AEAT.</p>
  <div class="bar"><button class="btn" data-vf="sim">▶ Simular con las facturas emitidas</button>${s?.regs?.length?'<button class="btn" data-vf="xml">⬇ XML de la simulación</button>':''}</div>
  ${s?`<div style="margin-top:8px">${s.ok?'✅ La huella coincide con los 3 ejemplos oficiales de la AEAT.':'❌ La huella NO coincide con los ejemplos de la AEAT.'}
    <br>Facturas en la cadena: <b>${s.regs.length}</b>${s.regs.length?` · primera ${esc(s.regs[0].num)} · última ${esc(s.regs.at(-1).num)}`:''}</div>
    ${s.regs.length?`<table class="tbl" style="margin-top:6px;font-size:12px"><tr><th>Factura</th><th>Tipo</th><th>Total</th><th>Huella</th></tr>${s.regs.slice(-5).map(r=>`<tr><td>${esc(r.num)}</td><td>${r.tipo}</td><td>${r.total}</td><td style="font-family:monospace">${r.huella.slice(0,12)}…</td></tr>`).join('')}</table>
    <div style="display:flex;gap:10px;align-items:center;margin-top:8px"><div style="width:110px;height:110px">${qrSVG(vfQrUrl(s.regs.at(-1).f,'pru'))}</div><div class="note">QR de ejemplo de la última factura (apunta al entorno de PRUEBAS de la AEAT, no sirve para comprobarla).</div></div>`:''}`:''}
  </div>`;
}
document.addEventListener('click',async e=>{const b=e.target.closest('[data-vf]');if(!b)return;
  try{
    if(b.dataset.vf==='sim'){const ok=await vfAutoprueba(),regs=[];let prev=null;
      for(const f of vfFacturas()){const r=await vfRegistro(f,prev,vfAhora(new Date(f.emitida||f.fecha)));regs.push(r);prev=r}
      VF_SIM={ok,regs};render();return}
    if(b.dataset.vf==='xml'&&VF_SIM?.regs?.length){const x=vfSoap(VF_SIM.regs.slice(-50));
      const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([x],{type:'application/xml'}));a.download='verifactu-simulacion.xml';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),5000)}
  }catch(x){console.log(x);toast('Error: '+(x.message||x))}
});
