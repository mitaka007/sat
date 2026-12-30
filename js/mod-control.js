/* ELDOMTECS SAT · módulo control (se carga después de core.js) */
SAT_MODS.control={n:'Panel del local: cartel, persiana, ventilación, alarma',v:'1.1'};
/* ================= CARTEL EXTERIOR (panel LED MASMASTERS) ================= */
/* La app guarda el estado en la tabla «cartel» de Supabase; el ESP32 del cartel lo lee cada 2 min. */
const CART_DIAS=[['lun','Lunes'],['mar','Martes'],['mie','Miércoles'],['jue','Jueves'],['vie','Viernes'],['sab','Sábado'],['dom','Domingo']];
const CART_COL={rojo:'#ff2a2a',verde:'#19d34a',amarillo:'#ffc400',azul:'#2a7bff'};
const CART_HOR_DEF={lun:'09:30-14:00,17:00-19:00',mar:'09:30-14:00,17:00-19:00',mie:'09:30-14:00,17:00-19:00',jue:'09:30-14:00,17:00-19:00',vie:'09:30-14:00,17:00-19:00',sab:'',dom:''};
const CART_PLANT=[
  ['vac','🏖 Vacaciones','CERRADO','rojo','Por vacaciones hasta el {fecha} - Disculpen las molestias','fecha'],
  ['fest','📅 Festivo','CERRADO','rojo','Hoy festivo - Abrimos el {fecha} - Disculpen las molestias','fecha'],
  ['pers','🙏 Motivos personales','CERRADO','rojo','Por motivos personales - Disculpen las molestias','fecha'],
  ['vuelvo','⏱ Vuelvo en…','VUELVO YA','amarillo','Vuelvo en {min} minutos - Disculpen las molestias','min'],
  ['inv','📦 Inventario','CERRADO','rojo','Por inventario hasta el {fecha} - Disculpen las molestias','fecha'],
  ['esp','✨ Apertura especial','ABIERTO','verde','Hoy abrimos en horario especial','fecha'],
  ['aviso','📢 Aviso libre','AVISO','azul','','']
];
let CART=null,cartAnim=0,cartPub=null,cartUltE=0;
/* El panel usa la fuente básica del ESP32 (juego CP437): tiene á é í ó ú ü ñ Ñ É Ü ¡ ¿, pero no Á Í Ó Ú ni € */
const cartAscii=s=>String(s||'').replace(/€/g,' EUR').replace(/[ÁÀÂ]/g,'A').replace(/[ÍÌÎ]/g,'I').replace(/[ÓÒÔ]/g,'O').replace(/[ÚÙÛ]/g,'U').replace(/[àâ]/g,'a').replace(/[èê]/g,'e').replace(/[ìî]/g,'i').replace(/[òô]/g,'o').replace(/[ùû]/g,'u').replace(/ç/g,'c').replace(/Ç/g,'C').replace(/[^\x20-\x7EáéíóúüñÑÉÜ¡¿ºª]/g,'').replace(/\s+/g,' ').trim();
const cartHorOk=s=>!s||/^\s*\d{1,2}:\d{2}-\d{1,2}:\d{2}(\s*,\s*\d{1,2}:\d{2}-\d{1,2}:\d{2})*\s*$/.test(s);
function cartBase(){const c=DB.cfg.cartel||{};return{modo:c.modo||'auto',titulo:c.titulo||'CERRADO',color:c.color||'rojo',texto:c.texto||'',hasta:c.hasta||'',pie:c.pie||'MASMASTERS',horario:Object.assign({},CART_HOR_DEF,c.horario||{}),img:c.img||'',imgSeg:c.imgSeg||5}}
function cartFin(d){/* fecha+hora local «2027-01-07T09:00» */const p=n=>String(n).padStart(2,'0');return`${d.getFullYear()}-${p(d.getMonth()+1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`}
function cartActivo(c){return c.modo==='mensaje'&&(!c.hasta||new Date(c.hasta)>new Date())}
function cartAbierto(c,d=new Date()){const k=['dom','lun','mar','mie','jue','vie','sab'][d.getDay()],m=d.getHours()*60+d.getMinutes();
  return(c.horario[k]||'').split(',').some(t=>{const r=t.trim().match(/^(\d{1,2}):(\d{2})-(\d{1,2}):(\d{2})$/);return r&&m>=r[1]*60+ +r[2]&&m<r[3]*60+ +r[4]})}
function cartJSON(c){const o={modo:c.modo,titulo:cartAscii(c.titulo).toUpperCase().slice(0,13),color:c.color,texto:cartAscii(c.texto).slice(0,200),hasta:c.modo==='mensaje'?c.hasta:'',pie:cartAscii(c.pie).slice(0,13)||'MASMASTERS',horario:{}};
  CART_DIAS.forEach(([k])=>o.horario[k]=(c.horario[k]||'').replace(/\s/g,''));if(c.img){o.img=c.img;o.imgSeg=+c.imgSeg||5}return o}
function vCartel(){
  if(!CART)CART=cartBase();const c=CART;
  const nube=cloudOn();
  return`<h2>Cartel exterior <span class="note" style="font-weight:400">MASMASTERS · panel LED 80×40</span></h2>
  ${nube?'':'<div class="ojo">Para publicar en el cartel hace falta la <b>nube conectada</b> (Ajustes → Sincronización). Puedes preparar el mensaje igualmente.</div>'}
  <div class="card"><h3 style="margin-top:0">Vista previa</h3>
    <div style="display:flex;gap:14px;flex-wrap:wrap;align-items:center">
      <canvas id="cartcv" width="80" height="40" style="width:320px;max-width:100%;image-rendering:pixelated;background:#000;border:6px solid #222;border-radius:6px"></canvas>
      <div class="note" id="cartest" style="flex:1;min-width:200px"></div></div>
    <p class="note" style="margin-bottom:0">Aproximada: el cartel usa su propia letra. Tildes y ñ sí salen; las mayúsculas Á Í Ó Ú salen sin tilde.</p></div>
  <div class="card"><h3 style="margin-top:0">¿Qué muestra?</h3>
    <div class="bar" style="flex-wrap:wrap">
      <button class="btn ${c.modo==='auto'?'p':''}" data-cact="auto">🕘 Automático: ABIERTO / CERRADO según el horario</button>
      <button class="btn ${c.modo==='mensaje'?'p':''}" data-cact="msg">💬 Mensaje</button></div>
    ${c.modo==='mensaje'?`
    <p class="note">Plantillas (luego puedes cambiar el texto):</p>
    <div class="bar" style="flex-wrap:wrap">${CART_PLANT.map(p=>`<button class="btn" data-cact="pl" data-k="${p[0]}">${p[1]}</button>`).join('')}</div>
    <div class="grid" style="margin-top:10px">
      <label>Título (arriba, máx. 13 letras)<input id="ct_tit" maxlength="13" value="${esc(c.titulo)}"></label>
      <label>Color de la franja<select id="ct_col">${Object.keys(CART_COL).map(k=>`<option ${k===c.color?'selected':''}>${k}</option>`).join('')}</select></label>
      <label class="w2">Mensaje (en movimiento)<input id="ct_txt" maxlength="200" value="${esc(c.texto)}"></label>
      <label>Mostrar hasta (vacío = hasta que lo quites)<input type="datetime-local" id="ct_hasta" value="${esc(c.hasta)}"></label>
      <label>Vuelve al horario a los…<span style="display:flex;gap:6px;flex-wrap:wrap">${[15,30,60].map(m=>`<button class="btn" data-cact="min" data-m="${m}">${m} min</button>`).join('')}<button class="btn" data-cact="manana">Mañana 9:30</button></span></label>
    </div>`:''}
  </div>
  <div class="card"><h3 style="margin-top:0">Imagen (opcional)</h3>
    <p class="note" style="margin-top:0">Logo, pictograma o foto. Se reduce a 80 × 40 puntos y alterna con el texto. Mejor imágenes sencillas, con mucho contraste y fondo negro.</p>
    <div class="bar" style="flex-wrap:wrap;align-items:center">
      <canvas id="cartimg" width="80" height="40" style="width:160px;image-rendering:pixelated;background:#000;border:3px solid #222;border-radius:4px"></canvas>
      <label class="btn" style="cursor:pointer">🖼 Elegir imagen<input id="ct_imgf" type="file" accept="image/*" style="display:none"></label>
      ${c.img?'<button class="btn" data-cact="imgx">Quitar imagen</button>':''}
      <label>Segundos en pantalla<select id="ct_imgs">${[3,5,8,10,15].map(v=>`<option ${v===+c.imgSeg?'selected':''}>${v}</option>`).join('')}</select></label>
    </div></div>
  <div class="card"><h3 style="margin-top:0">Horario del cartel</h3>
    <p class="note" style="margin-top:0">Formato 09:30-14:00,17:00-19:00. Vacío = cerrado ese día. Los festivos no los sabe el cartel: ese día pon un mensaje «Festivo».</p>
    <div class="grid">${CART_DIAS.map(([k,n])=>`<label>${n}<input id="ch_${k}" value="${esc(c.horario[k]||'')}" placeholder="cerrado"></label>`).join('')}</div>
    <label style="margin-top:8px">Pie (abajo, alterna con la hora)<input id="ct_pie" maxlength="13" value="${esc(c.pie)}"></label></div>
  <div class="bar" style="justify-content:flex-end;flex-wrap:wrap;gap:8px">
    ${c.modo==='mensaje'?'<button class="btn" data-cact="quitar">Quitar el mensaje y volver al horario</button>':''}
    <button class="btn p" data-cact="pub" ${nube?'':'disabled'}>📡 Publicar en el cartel</button></div>
  <p class="note" id="cartpub">${cartPub?esc(cartPub):'El cartel recoge los cambios en menos de 2 minutos.'}</p>`;
}
function cartLeerForm(){
  const c=CART;if(!c)return;const v=id=>{const e=$('#'+id);return e?e.value:null};
  if(v('ct_tit')!==null)c.titulo=v('ct_tit');if(v('ct_col')!==null)c.color=v('ct_col');if(v('ct_txt')!==null)c.texto=v('ct_txt');if(v('ct_hasta')!==null)c.hasta=v('ct_hasta');
  if(v('ct_pie')!==null)c.pie=v('ct_pie');if(v('ct_imgs')!==null)c.imgSeg=+v('ct_imgs');CART_DIAS.forEach(([k])=>{if(v('ch_'+k)!==null)c.horario[k]=v('ch_'+k)});
}
function cartEstado(){
  const c=CART,el=$('#cartest');if(!el)return;
  const bad=CART_DIAS.filter(([k])=>!cartHorOk(c.horario[k])).map(([,n])=>n);
  let t=cartActivo(c)?`Mostrando el mensaje${c.hasta?' hasta el '+fd(c.hasta.slice(0,10))+' a las '+c.hasta.slice(11,16):''}. Después, el horario.`
    :(c.modo==='mensaje'&&c.hasta?'⚠ La fecha «hasta» ya ha pasado: el cartel mostrará el horario. ':'')+(cartAbierto(c)?'Ahora mismo: ABIERTO (según el horario).':'Ahora mismo: CERRADO (según el horario).');
  if(bad.length)t+=`<br><b style="color:#c00">Horario mal escrito: ${bad.join(', ')}</b>`;
  el.innerHTML=t;
}
/* v43: imagen 80×40 en RGB565 (little-endian, base64), igual que la que decodifica el firmware */
const CART_IMGCACHE={k:'',d:null};
function cartImgData(b64){
  if(!b64)return null;if(CART_IMGCACHE.k===b64)return CART_IMGCACHE.d;
  const bin=atob(b64),id=new ImageData(80,40);
  for(let i=0;i<3200;i++){const v=bin.charCodeAt(2*i)|(bin.charCodeAt(2*i+1)<<8);
    id.data[4*i]=((v>>11)&31)*255/31;id.data[4*i+1]=((v>>5)&63)*255/63;id.data[4*i+2]=(v&31)*255/31;id.data[4*i+3]=255}
  CART_IMGCACHE.k=b64;CART_IMGCACHE.d=id;return id}
async function cartImgDesde(file){
  const bmp=await createImageBitmap(file),cv=document.createElement('canvas');cv.width=80;cv.height=40;const x=cv.getContext('2d');
  x.fillStyle='#000';x.fillRect(0,0,80,40);const s=Math.min(80/bmp.width,40/bmp.height),w=bmp.width*s,h=bmp.height*s;
  x.imageSmoothingQuality='high';x.drawImage(bmp,(80-w)/2,(40-h)/2,w,h);
  const d=x.getImageData(0,0,80,40).data;let bin='';
  for(let i=0;i<3200;i++){const v=((d[4*i]>>3)<<11)|((d[4*i+1]>>2)<<5)|(d[4*i+2]>>3);bin+=String.fromCharCode(v&255,v>>8)}
  return btoa(bin)}
function cartImgPintar(){const cv=$('#cartimg');if(!cv)return;const x=cv.getContext('2d'),id=cartImgData(CART&&CART.img);x.fillStyle='#000';x.fillRect(0,0,80,40);if(id)x.putImageData(id,0,0);else{x.fillStyle='#555';x.font='8px monospace';x.textAlign='center';x.fillText('sin imagen',40,23)}}
/* «Abrimos …» igual que el firmware */
function cartProxima(c,d=new Date()){
  const DK=['dom','lun','mar','mie','jue','vie','sab'],DT=['dom','lun','mar','mié','jue','vie','sáb'],m=d.getHours()*60+d.getMinutes();
  for(let k=0;k<8;k++){const dia=(d.getDay()+k)%7;let sig=1e9;
    (c.horario[DK[dia]]||'').split(',').forEach(t=>{const r=t.trim().match(/^(\d{1,2}):(\d{2})-/);if(r){const a=r[1]*60+ +r[2];if(a>(k?-1:m)&&a<sig)sig=a}});
    if(sig<1e9){const h=Math.floor(sig/60)+':'+String(sig%60).padStart(2,'0');return k===0?'Abrimos hoy a las '+h:k===1?'Abrimos mañana a las '+h:'Abrimos el '+DT[dia]+' a las '+h}}
  return''}
let cartFase={img:false,t:0,vueltas:0,txt:null,x0:0};
function cartDibujar(ts){
  const cv=$('#cartcv');if(!cv||view!=='cartel'){cartAnim=0;return}
  cartLeerForm();const c=CART,x=cv.getContext('2d'),W=80;
  let tit,txt,col;
  if(cartActivo(c)){tit=cartAscii(c.titulo).toUpperCase().slice(0,13);txt=cartAscii(c.texto);col=CART_COL[c.color]||CART_COL.rojo}
  else if(cartAbierto(c)){tit='ABIERTO';txt='';col=CART_COL.verde}else{tit='CERRADO';txt=cartProxima(c);col=CART_COL.rojo}
  const F=cartFase;if(F.txt!==txt){F.txt=txt;F.x0=ts;F.vueltas=0}
  const id=cartImgData(c.img);
  if(id){if(F.img&&ts-F.t>(+c.imgSeg||5)*1000){F.img=false;F.t=ts;F.x0=ts;F.vueltas=0}
    else if(!F.img&&((txt&&F.vueltas>=1)||(!txt&&ts-F.t>8000))){F.img=true;F.t=ts}}else F.img=false;
  x.fillStyle='#000';x.fillRect(0,0,80,40);
  if(F.img){x.putImageData(id,0,0)}
  else{
    x.fillStyle=col;x.fillRect(0,0,W,12);
    x.textBaseline='top';x.font='bold 8px monospace';x.fillStyle=c.color==='amarillo'&&cartActivo(c)?'#000':'#fff';
    x.textAlign='center';x.fillText(tit,W/2,2);
    const hora=new Date().toTimeString().slice(0,5);
    x.font='bold 15px monospace';
    if(txt){x.textAlign='left';const w=x.measureText(txt).width,dx=(ts-F.x0)/30,pos=W-(dx%(w+W));F.vueltas=Math.floor(dx/(w+W));x.fillStyle='#ffc800';x.fillText(txt,pos,13)}
    else{x.textAlign='center';x.fillStyle='#c8c8c8';x.fillText(hora,W/2,13)}
    const pie=(txt&&Math.floor(ts/4000)%2)?hora:(cartAscii(c.pie).slice(0,13)||'MASMASTERS');
    x.font='bold 8px monospace';x.fillStyle='#969696';x.textAlign='center';x.fillText(pie,W/2,31);x.textAlign='left';
  }
  if(ts-cartUltE>1000){cartUltE=ts;cartEstado()}
  cartAnim=requestAnimationFrame(cartDibujar);
}
function cartIniciar(){if(!cartAnim)cartAnim=requestAnimationFrame(cartDibujar);cartEstado();cartImgPintar();
  if(cloudOn()&&!cartPub)SB.from('cartel').select('data,updated_at').eq('id',1).then(({data,error})=>{
    if(error){cartPub='No encuentro la tabla «cartel» en Supabase: ejecuta el supabase.sql nuevo (Ayuda → Cartel exterior).';}
    else if(data&&data[0])cartPub='Publicado en el cartel por última vez: '+new Date(data[0].updated_at).toLocaleString('es-ES');
    else cartPub='Todavía no se ha publicado nada en el cartel.';
    const p=$('#cartpub');if(p)p.textContent=cartPub})}
document.addEventListener('click',async e=>{
  const b=e.target.closest('[data-cact]');if(!b||view!=='cartel')return;cartLeerForm();const c=CART,a=b.dataset.cact;
  if(a==='auto'){c.modo='auto';render();return}
  if(a==='msg'){c.modo='mensaje';render();return}
  if(a==='pl'){const p=CART_PLANT.find(x=>x[0]===b.dataset.k);c.modo='mensaje';c.titulo=p[2];c.color=p[3];
    let t=p[4];
    if(p[5]==='min'){const m=parseInt(prompt('¿En cuántos minutos vuelves?','15'))||15;t=t.replace('{min}',m);c.hasta=cartFin(new Date(Date.now()+m*60000))}
    else if(p[5]==='fecha'){const def=c.hasta?c.hasta.slice(0,10):today();const f=prompt('¿Hasta qué día? (dd/mm/aaaa)',fd(def))||'';
      const r=f.match(/(\d{1,2})\/(\d{1,2})\/(\d{4})/);const iso=r?`${r[3]}-${r[2].padStart(2,'0')}-${r[1].padStart(2,'0')}`:def;
      const dd=new Date(iso+'T12:00');t=t.replace('{fecha}',dd.getDate()+' de '+dd.toLocaleString('es-ES',{month:'long'}));
      c.hasta=iso+'T09:30'}
    c.texto=t;render();return}
  if(a==='min'){c.hasta=cartFin(new Date(Date.now()+b.dataset.m*60000));render();return}
  if(a==='manana'){const d=new Date();d.setDate(d.getDate()+1);d.setHours(9,30,0,0);c.hasta=cartFin(d);render();return}
  if(a==='quitar'){c.modo='auto';c.hasta='';render();await cartPublicar();return}
  if(a==='imgx'){c.img='';render();toast('Imagen quitada: pulsa «Publicar» para quitarla del cartel');return}
  if(a==='pub')await cartPublicar();
});
document.addEventListener('change',async e=>{if(view!=='cartel'||e.target.id!=='ct_imgf')return;const f=e.target.files[0];e.target.value='';if(!f||!CART)return;
  try{cartLeerForm();CART.img=await cartImgDesde(f);render();toast('Imagen preparada: pulsa «Publicar en el cartel»')}catch(x){toast('No se pudo leer la imagen')}});
async function cartPublicar(){
  cartLeerForm();const c=CART;
  const bad=CART_DIAS.filter(([k])=>!cartHorOk(c.horario[k]));if(bad.length){toast('Revisa el horario: hay días mal escritos');return}
  if(c.modo==='mensaje'&&!cartAscii(c.titulo)){toast('Pon un título');return}
  if(!cloudOn()){toast('Sin nube: no se puede publicar');return}
  const data=cartJSON(c);
  const{error}=await SB.from('cartel').upsert({id:1,data});
  if(error){toast('No se pudo publicar: '+(error.message||error));cartPub='Error al publicar: '+(error.message||error)+'. ¿Has ejecutado el supabase.sql nuevo?';const p=$('#cartpub');if(p)p.textContent=cartPub;return}
  DB.cfg.cartel=JSON.parse(JSON.stringify(c));if(SB)st().cfgDirty=true;await save();
  cartPub='✅ Publicado el '+new Date().toLocaleString('es-ES')+'. El cartel lo mostrará en menos de 2 minutos.';const p=$('#cartpub');if(p)p.textContent=cartPub;
  toast('Publicado en el cartel');
}

/* ---------- Panel de control del local (estilo cuadro de máquina) ----------
   De momento solo el cartel está conectado. Persiana, ventilación, luz, alarma y aire
   esperan su módulo (Shelly / ESP32): los mandos se activarán al instalarlos. */
const CTRL_MODS={persiana:'Shelly Plus 2PM (modo persiana)',vent:'contactor + Shelly Plus 1',luz:'Shelly Plus 1',alarma:'ESP32 al bus Keybus o Envisalink',aire:'sensor de calidad del aire'};
function vControl(){
  const c=(DB.cfg&&DB.cfg.cartel)||{},nube=cloudOn();
  let cartSt='Horario automático',cartLed='v';
  if(c.modo==='mensaje'){cartSt='Mensaje: '+esc(c.titulo||'');cartLed='a'}
  if(c.modo==='mensaje'&&c.hasta&&new Date(c.hasta)<new Date()){cartSt='Mensaje caducado → horario';cartLed='v'}
  const ni=k=>`<div class="ni">Sin instalar · ${CTRL_MODS[k]}</div>`;
  const st=(l,t)=>`<div class="st"><span class="led ${l}"></span>${t}</div>`;
  return `<div class="pc"><h2>🎛 Panel de control · Local</h2><div class="sub">C/ Almazora, 42 · ${nube?'Nube conectada':'⚠ Nube sin conectar'}</div><div class="pcg">
  <div class="pm"><div class="lab">Cartel exterior</div>${st(nube?cartLed:'off',cartSt)}
    <div class="pbs"><button class="pb g" data-go="cartel">ABRIR</button></div></div>
  <div class="pm"><div class="lab">📊 Técnicos</div><div class="st"><span class="led v"></span>Informe del mes</div>
    <div class="pbs"><button class="pb g" data-go="tecnicos">ABRIR</button></div></div>
  <div class="pm"><div class="lab">Persiana</div>${st('off','Posición: —')}
    <div class="pbs"><button class="pb" data-ctl="persiana:subir">▲<br>SUBIR</button><button class="pb r" data-ctl="persiana:parar">■<br>PARAR</button><button class="pb" data-ctl="persiana:bajar">▼<br>BAJAR</button></div>${ni('persiana')}</div>
  <div class="pm"><div class="lab">Ventilación</div>${st('off','Estado: —')}
    <div class="pbs"><button class="pb g" data-ctl="vent:marcha">I<br>MARCHA</button><button class="pb r" data-ctl="vent:paro">O<br>PARO</button><button class="pb y" data-ctl="vent:30">30<br>MIN</button></div>${ni('vent')}</div>
  <div class="pm"><div class="lab">Luz exterior</div>${st('off','Estado: —')}
    <div class="pbs"><button class="pb g" data-ctl="luz:on">I<br>ON</button><button class="pb r" data-ctl="luz:off">O<br>OFF</button></div>${ni('luz')}</div>
  <div class="pm"><div class="lab">Alarma</div><div class="lamps">${st('off','Desarmada')}${st('off','Armada')}${st('off','¡Alarma!')}${st('off','Fallo / batería')}</div>
    <div class="st" style="justify-content:center">Zona: —</div>${ni('alarma')}</div>
  <div class="pm"><div class="lab">Calidad del aire</div><div class="meter"><div>CO₂<b>—</b>ppm</div><div>PM2.5<b>—</b>µg/m³</div><div>COV<b>—</b>índ.</div><div>TEMP<b>—</b>°C</div></div>${ni('aire')}</div>
  </div></div>
  <p class="note">Los mandos grises se activarán cuando se instale cada módulo. Las órdenes pasarán por la nube (sin abrir puertos del router).</p>`;
}
document.addEventListener('click',e=>{
  const g=e.target.closest('[data-go]');if(g){go(g.dataset.go);return}
  const b=e.target.closest('[data-ctl]');if(!b||view!=='control')return;
  const k=b.dataset.ctl.split(':')[0];toast('Módulo sin instalar todavía ('+CTRL_MODS[k]+')');
});
