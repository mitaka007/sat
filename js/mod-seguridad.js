/* ELDOMTECS SAT · módulo seguridad (se carga después de core.js) */
SAT_MODS.seguridad={n:'Seguridad: dispositivos, borrado remoto, PIN y cifrado local',v:'1.0'};
/* ================= SEGURIDAD =================
   1) Cada aparato con la nube se registra en sat_dispositivos con un id aleatorio (solo vive en ese aparato).
   2) Desde otro aparato (Modo Dios → Ajustes) se puede ordenar su BORRADO. El aparato lo comprueba al abrir la app
      y cada minuto mediante la función sat_llave(dev), que funciona aunque su sesión de la nube ya esté cerrada.
   3) «Proteger este aparato»: los datos locales se guardan CIFRADOS (AES-GCM 256). La llave de datos se guarda
      envuelta dos veces: con una llave que da la nube (se abre sola si hay internet) y con el PIN (sin internet).
      Si se ordena el borrado, la nube olvida su llave: sin el PIN los datos del aparato son ilegibles.
   4) 5 PIN erróneos seguidos, o el PIN de pánico, borran el aparato. */
let SEG=null,SEG_DK=null,SEG_DEV='',segErr='',segLista=null;
const SEG_IT=310000;
const b64e=u=>{let s='';const a=new Uint8Array(u);for(let i=0;i<a.length;i+=8192)s+=String.fromCharCode(...a.subarray(i,i+8192));return btoa(s)};
const b64d=s=>Uint8Array.from(atob(s),c=>c.charCodeAt(0));
const rnd=n=>crypto.getRandomValues(new Uint8Array(n));
async function segKEK(pin,salt){const k=await crypto.subtle.importKey('raw',new TextEncoder().encode(pin),'PBKDF2',false,['deriveKey']);
  return crypto.subtle.deriveKey({name:'PBKDF2',hash:'SHA-256',salt,iterations:SEG_IT},k,{name:'AES-GCM',length:256},false,['encrypt','decrypt'])}
async function segAES(raw){return crypto.subtle.importKey('raw',raw,{name:'AES-GCM'},false,['encrypt','decrypt'])}
async function segEnc(key,bytes){const iv=rnd(12);return{iv:b64e(iv),ct:b64e(await crypto.subtle.encrypt({name:'AES-GCM',iv},key,bytes))}}
async function segDec(key,o){return new Uint8Array(await crypto.subtle.decrypt({name:'AES-GCM',iv:b64d(o.iv)},key,b64d(o.ct)))}

/* ---------- id del aparato ---------- */
async function segDevId(){if(SEG_DEV)return SEG_DEV;try{SEG_DEV=(await idbGet('devId'))||''}catch(e){}
  if(!SEG_DEV){SEG_DEV=b64e(rnd(18)).replace(/[+/=]/g,'x');try{await idbSet('devId',SEG_DEV)}catch(e){}}return SEG_DEV}

/* ---------- llamada a la nube sin sesión (funciones sat_llave / sat_borrado_hecho) ---------- */
async function segRPC(fn,dev){
  const c=CLOUD||(await idbGet('cloud').catch(()=>null));if(!c?.url||!c?.key)throw new Error('sin nube');
  const ctl=new AbortController(),t=setTimeout(()=>ctl.abort(),5000);
  try{const r=await fetch(c.url.replace(/\/$/,'')+'/rest/v1/rpc/'+fn,{method:'POST',signal:ctl.signal,headers:{'apikey':c.key,'Content-Type':'application/json'},body:JSON.stringify({dev})});
    if(!r.ok)throw new Error('rpc '+r.status);return r.status===204?null:r.json()}finally{clearTimeout(t)}}

/* ---------- guardar el DB (cifrado si el aparato está protegido) ---------- */
async function segCifrar(db){
  if(!SEG?.on||!SEG_DK)return db;
  return{enc:1,v:1,...(await segEnc(SEG_DK,new TextEncoder().encode(JSON.stringify(db))))};
}

/* ---------- abrir al arrancar ---------- */
async function segAbrir(blob){
  SEG=(await idbGet('seg').catch(()=>null))||null;await segDevId();
  // 0) ¿hay orden de borrado? (también en aparatos sin PIN) · 1) llave de la nube si está protegido
  let r=null;
  try{r=await segRPC('sat_llave',SEG_DEV)}catch(e){console.log('[seg] nube no disponible:',e.message)}
  if(r?.borrar){await borrarTodo('orden remota');throw new Error('borrado')}
  if(!blob?.enc)return blob;
  if(!SEG?.on){alert('Los datos de este aparato están cifrados pero falta su llave.');throw new Error('sin llave')}
  if(r?.llave){try{SEG_DK=await segAES(await segDec(await segAES(b64d(r.llave)),SEG.wS));return segLeer(blob)}catch(e){console.log('[seg] llave de la nube no válida')}}
  // 2) sin internet (o la nube no la da): PIN
  for(;;){
    const pin=await segPedirPIN();
    if(SEG.panic&&await segHashPIN(pin,b64d(SEG.panic.s))===SEG.panic.h){await borrarTodo('pin de pánico',true);throw new Error('borrado')}
    try{SEG_DK=await segAES(await segDec(await segKEK(pin,b64d(SEG.s)),SEG.wP));SEG.fallos=0;await idbSet('seg',SEG);return segLeer(blob)}
    catch(e){SEG.fallos=(SEG.fallos||0)+1;await idbSet('seg',SEG);
      if(SEG.fallos>=5){await borrarTodo('5 PIN erróneos');throw new Error('borrado')}
      segPantalla('PIN incorrecto. Quedan '+(5-SEG.fallos)+' intentos: al quinto fallo se borran los datos de este aparato.','error')}}
}
async function segLeer(blob){return JSON.parse(new TextDecoder().decode(await segDec(SEG_DK,blob)))}
async function segHashPIN(pin,salt){const k=await crypto.subtle.importKey('raw',new TextEncoder().encode(pin),'PBKDF2',false,['deriveBits']);
  return b64e(await crypto.subtle.deriveBits({name:'PBKDF2',hash:'SHA-256',salt,iterations:SEG_IT},k,256))}
let segMsg='';
function segPantalla(m,tipo){segMsg=m;const e=$('#segm');if(e){e.textContent=m;e.style.color=tipo==='error'?'#b42318':''}}
function segPedirPIN(){
  return new Promise(ok=>{
    let o=$('#segLock');if(!o){o=document.createElement('div');o.id='segLock';document.body.append(o)}
    o.style.cssText='position:fixed;inset:0;z-index:9999;background:#111;color:#eee;display:flex;align-items:center;justify-content:center;padding:20px';
    o.innerHTML=`<form style="max-width:340px;width:100%;text-align:center"><div style="font-size:40px">🔒</div><h2 style="margin:6px 0">Aparato protegido</h2>
      <p style="opacity:.8;font-size:14px">No hay conexión con la nube. Escribe el PIN de este aparato.</p>
      <input id="segpin" type="password" inputmode="text" autocomplete="off" style="width:100%;font-size:22px;padding:10px;text-align:center;border-radius:8px;border:0">
      <p id="segm" style="min-height:20px;font-size:14px;color:#ffb4a8">${esc(segMsg)}</p>
      <button class="btn p" style="width:100%;padding:12px;font-size:17px">Abrir</button></form>`;
    const f=o.querySelector('form');setTimeout(()=>$('#segpin')?.focus(),50);
    f.onsubmit=e=>{e.preventDefault();const v=$('#segpin').value;if(!v)return;f.querySelector('button').disabled=true;segPantalla('Comprobando…');setTimeout(()=>{o.remove();ok(v)},30)};
  });
}

/* ---------- BORRADO TOTAL de este aparato ---------- */
async function borrarTodo(motivo,silencio){
  console.log('[seg] BORRADO:',motivo);
  const dev=SEG_DEV||(await idbGet('devId').catch(()=>''));
  try{if(dev)await segRPC('sat_borrado_hecho',dev)}catch(e){}
  // copias automáticas en carpeta y archivo de datos (solo si el navegador conserva el permiso)
  try{const d=copiaDir||(await idbGet('copiaDir').catch(()=>null));if(d&&(await d.queryPermission({mode:'readwrite'}))==='granted'){const L=[];for await(const[n]of d.entries())if(/^eldomtecs-sat-copia-.*\.json$/i.test(n))L.push(n);for(const n of L)await d.removeEntry(n).catch(()=>{})}}catch(e){}
  try{const h=fileH||(await idbGet('fileH').catch(()=>null));if(h&&(await h.queryPermission({mode:'readwrite'}))==='granted'){const w=await h.createWritable();await w.write('{}');await w.close()}}catch(e){}
  try{await SB?.auth.signOut({scope:'local'})}catch(e){}
  try{idb?.close()}catch(e){}
  try{localStorage.clear();sessionStorage.clear()}catch(e){}
  try{const L=indexedDB.databases?await indexedDB.databases():[{name:'eldomtecs-sat'}];await Promise.all(L.map(x=>new Promise(ok=>{const r=indexedDB.deleteDatabase(x.name);r.onsuccess=r.onerror=r.onblocked=()=>ok()})))}catch(e){}
  try{for(const k of await caches.keys())await caches.delete(k)}catch(e){}
  try{for(const r of await navigator.serviceWorker.getRegistrations())await r.unregister()}catch(e){}
  DB=null;SEG=null;SEG_DK=null;
  document.title='Aplicación';
  document.body.innerHTML=`<div style="font:16px system-ui;padding:40px;text-align:center;color:#555">${silencio?'No hay datos en este aparato.':'Esta aplicación no tiene datos en este aparato.'}</div>`;
  history.replaceState(null,'',location.pathname);
}

/* ---------- latido: registrarse y mirar si hay orden de borrado ---------- */
async function segLatido(){
  if(!CLOUD?.url)return;
  const dev=await segDevId();
  try{const r=await segRPC('sat_llave',dev);if(r?.borrar){await borrarTodo('orden remota');return}}catch(e){}
  if(cloudOn()){try{await SB.from('sat_dispositivos').upsert({id:dev,nombre:quien(),ua:navigator.userAgent.slice(0,160),ultimo:new Date().toISOString()});segErr=''}
    catch(e){segErr=String(e?.message||e)}}
}
setInterval(()=>{if(DB)segLatido()},60000);

/* ---------- activar / cambiar / quitar la protección ---------- */
async function segActivar(pin,panic){
  if(!cloudOn())throw new Error('Hace falta la nube conectada');
  const dev=await segDevId(),dk=rnd(32),llaveS=rnd(32),s=rnd(16);
  const S={on:true,s:b64e(s),wP:await segEnc(await segKEK(pin,s),dk),wS:await segEnc(await segAES(llaveS),dk),fallos:0};
  if(panic){const ps=rnd(16);S.panic={s:b64e(ps),h:await segHashPIN(panic,ps)}}
  const{error}=await SB.from('sat_dispositivos').upsert({id:dev,nombre:quien(),ua:navigator.userAgent.slice(0,160),ultimo:new Date().toISOString(),llave:b64e(llaveS),borrar:false});
  if(error)throw error;
  SEG=S;SEG_DK=await segAES(dk);await idbSet('seg',SEG);await idbSet('db',await segCifrar(DB));
}
async function segQuitar(pin){
  try{await segDec(await segKEK(pin,b64d(SEG.s)),SEG.wP)}catch(e){throw new Error('PIN incorrecto')}
  SEG={on:false};SEG_DK=null;await idbSet('seg',SEG);await idbSet('db',DB);
  if(cloudOn())await SB.from('sat_dispositivos').update({llave:null}).eq('id',await segDevId());
}

/* ---------- tarjeta de Ajustes (solo Modo Dios) ---------- */
function vSegCard(){
  if(!diosOn())return'';
  const L=segLista,yo=SEG_DEV;
  const fila=d=>{const est=d.borrado_at?'<b style="color:#1a7f37">✔ borrado el '+fd(d.borrado_at.slice(0,10))+'</b>':d.borrar?'<b style="color:#b42318">⏳ borrado pendiente: se ejecuta al conectarse</b>':(d.llave?'🔒 protegido con PIN':'⚠ sin PIN');
    return`<div style="display:flex;gap:10px;align-items:center;justify-content:space-between;flex-wrap:wrap;border:1px solid var(--line);border-radius:10px;padding:10px 12px;margin-bottom:8px"><div style="flex:1 1 240px"><b>${esc(d.nombre||'(sin nombre)')}</b>${d.id===yo?' <span class="note">(este aparato)</span>':''}<br><span class="note">${esc(segTipo(d.ua))} · visto ${d.ultimo?new Date(d.ultimo).toLocaleString('es-ES',{dateStyle:'short',timeStyle:'short'}):'—'}</span><br><span class="note">${est}</span></div>
      <div class="bar" style="justify-content:flex-end">${d.borrar&&!d.borrado_at?`<button class="btn" data-sact="anular" data-sid="${esc(d.id)}">Anular</button>`:''}${!d.borrar&&d.id!==yo?`<button class="btn d" data-sact="borrar" data-sid="${esc(d.id)}">🧨 Borrar a distancia</button>`:''}${d.borrado_at||(!d.borrar&&d.id!==yo)?`<button class="btn" data-sact="quitarLista" data-sid="${esc(d.id)}" title="Quitar de la lista">✕</button>`:''}</div></div>`};
  return`<div class="card"><h3>Seguridad y dispositivos<button class="hl" data-help="seguridad" aria-label="Ayuda">?</button></h3>
    ${segErr?`<div class="warn">${esc(/sat_dispositivos|relation|schema|function/i.test(segErr)?'Falta la parte de seguridad en Supabase: ejecuta el supabase.sql nuevo.':segErr)}</div>`:''}
    <p class="note" style="margin-top:0"><b>Este aparato:</b> ${esc(quien())} · ${SEG?.on?'🔒 protegido con PIN (datos cifrados)':'⚠ sin proteger'}</p>
    ${SEG?.on?`<div class="grid"><label>PIN actual (para quitar la protección)<input id="sg_pq" type="password" autocomplete="off"></label></div>
      <div class="bar" style="margin-top:8px"><button class="btn" data-sact="quitar">Quitar la protección</button></div>`:
     `<p class="note">Cifra los datos guardados en este aparato. Con internet se abre solo; sin internet pide el PIN. 5 fallos o el PIN de pánico lo borran.</p>
      <div class="grid"><label>PIN (mínimo 6, mejor con letras)<input id="sg_p1" type="password" autocomplete="new-password"></label><label>Repetir PIN<input id="sg_p2" type="password" autocomplete="new-password"></label>
      <label>PIN de pánico (opcional: borra todo)<input id="sg_pp" type="password" autocomplete="new-password"></label></div>
      <div class="bar" style="margin-top:8px"><button class="btn p" data-sact="activar">🔒 Proteger este aparato</button></div>
      ${copiaDir?'<p class="note">Ojo: las copias automáticas en carpeta se guardan sin cifrar. En un aparato protegido, guárdalas en un disco cifrado (BitLocker) o desactívalas.</p>':''}`}
    <h3 style="margin-bottom:6px">Aparatos con la app</h3>
    ${L===null?(segCargando||setTimeout(segCargarLista,0),'<p class="note">Cargando…</p>'):L.length?L.map(fila).join(''):'<p class="note">Ningún aparato registrado todavía.</p>'}
    <div class="bar" style="margin-top:8px"><button class="btn" data-sact="refrescar">↻ Actualizar lista</button><button class="btn d" data-sact="borrarYo" style="margin-left:auto">Borrar ESTE aparato ahora</button></div></div>`;
}
let segCargando=false;
const segTipo=u=>{u=u||'';const so=/iPhone|iPad/.test(u)?'iPhone/iPad':/Android/.test(u)?'Android':/Windows/.test(u)?'Windows':/Mac OS/.test(u)?'Mac':/Linux/.test(u)?'Linux':'?';const nav=/Edg\//.test(u)?'Edge':/Chrome\//.test(u)?'Chrome':/Firefox\//.test(u)?'Firefox':/Safari\//.test(u)?'Safari':'';return so+(nav?' · '+nav:'')};
async function segCargarLista(){
  if(segCargando)return;segCargando=true;try{await segCargarLista2()}finally{segCargando=false}}
async function segCargarLista2(){
  if(!cloudOn()){segLista=[];if(view==='cfg')render();return}
  const{data,error}=await SB.from('sat_dispositivos').select('id,nombre,ua,ultimo,llave,borrar,borrado_at').order('ultimo',{ascending:false});
  if(error){segErr=error.message;segLista=[]}else{segLista=(data||[]).map(d=>({...d,llave:!!d.llave}));segErr=''}
  if(view==='cfg')render();
}
async function segPedirDios(texto){
  const d=$('#dlg');
  const pw=await new Promise(ok=>{d.innerHTML=`<p style="margin-top:0"><b>${texto}</b></p><p class="note">Confirma con la contraseña del Modo Dios.</p><label>Contraseña<input id="sgdp" type="password" autocomplete="current-password"></label><div class="bar" style="justify-content:flex-end;margin-top:8px"><button class="btn" value="">Cancelar</button><button class="btn d" value="ok">Confirmar</button></div>`;
    d.onclick=e=>{const b=e.target.closest('button');if(!b)return;const v=b.value?$('#sgdp').value:'';d.close();ok(v)};d.showModal();setTimeout(()=>$('#sgdp')?.focus(),50)});
  return pw&&await diosComprobar(pw);
}
document.addEventListener('click',async e=>{
  const b=e.target.closest('[data-sact]');if(!b||view!=='cfg')return;const a=b.dataset.sact,id=b.dataset.sid;
  try{
    if(a==='refrescar'){segLista=null;render();await segCargarLista();return}
    if(a==='activar'){const p1=V('sg_p1'),p2=V('sg_p2'),pp=V('sg_pp');
      if(p1.length<6){toast('El PIN debe tener al menos 6 caracteres');return}if(p1!==p2){toast('Los PIN no coinciden');return}
      if(pp&&pp===p1){toast('El PIN de pánico tiene que ser distinto');return}
      if(!(await confirmar('¿Proteger este aparato? Apunta el PIN en un sitio seguro: sin internet y sin PIN no se pueden abrir los datos de este aparato (siguen a salvo en la nube).')))return;
      toast('Cifrando…');await segActivar(p1,pp);render();toast('🔒 Aparato protegido');await segCargarLista();return}
    if(a==='quitar'){await segQuitar(V('sg_pq'));render();toast('Protección quitada en este aparato');await segCargarLista();return}
    if(a==='borrar'){const d=(segLista||[]).find(x=>x.id===id);
      if(!(await confirmar(`¿BORRAR A DISTANCIA «${d?.nombre||id}»? Se borrarán la app y sus datos en ese aparato en cuanto se conecte. Su llave se anula ya: si estaba protegido, sin el PIN sus datos quedan ilegibles.`)))return;
      if(!(await segPedirDios('Borrar a distancia «'+esc(d?.nombre||'')+'»'))){toast('Contraseña incorrecta: no se ha ordenado nada');return}
      const{error}=await SB.from('sat_dispositivos').update({borrar:true,llave:null,pedido_por:quien(),pedido_at:new Date().toISOString()}).eq('id',id);if(error)throw error;
      if(await confirmar('¿Cerrar también la sesión de la nube en TODOS los demás aparatos? Así el robado no puede descargar nada nuevo aunque no se conecte todavía. Los tuyos tendrán que volver a entrar en Ajustes → Nube.')){
        const{error:e2}=await SB.auth.signOut({scope:'others'});if(e2)toast('No se pudieron cerrar las otras sesiones: '+e2.message);else toast('Sesiones de los demás aparatos cerradas')}
      toast('🧨 Orden de borrado enviada');await segCargarLista();return}
    if(a==='anular'){const{error}=await SB.from('sat_dispositivos').update({borrar:false,pedido_por:null,pedido_at:null}).eq('id',id);if(error)throw error;toast('Orden anulada (si estaba protegido, tendrá que abrirse con el PIN y volver a protegerse)');await segCargarLista();return}
    if(a==='quitarLista'){if(!(await confirmar('¿Quitar este aparato de la lista? Si vuelve a abrir la app, aparecerá otra vez.')))return;const{error}=await SB.from('sat_dispositivos').delete().eq('id',id);if(error)throw error;await segCargarLista();return}
    if(a==='borrarYo'){if(!(await confirmar('¿Borrar AHORA la app y todos sus datos de ESTE aparato? Los datos siguen en la nube.')))return;
      if(!(await segPedirDios('Borrar este aparato'))){toast('Contraseña incorrecta');return}await borrarTodo('manual');return}
  }catch(x){console.log(x);toast('Error: '+(x.message||x))}
});
