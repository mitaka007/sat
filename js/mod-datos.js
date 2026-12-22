/* ELDOMTECS SAT · módulo datos (se carga después de core.js) */
SAT_MODS.datos={n:'Datos importantes (cifrados, solo Modo Dios)',v:'1.0'};
/* ================= DATOS IMPORTANTES =================
   Teléfonos, cuentas, proveedores, contratos… Solo se ven en Modo Dios.
   Se guardan en DB.cfg.datos CIFRADOS con AES-GCM 256 y una llave que sale de la contraseña del Modo Dios
   (PBKDF2 310.000 vueltas, sal propia). La nube solo recibe el texto cifrado. Sin la contraseña no se pueden leer. */
const DAT_CATS=[['tel','📞 Teléfonos'],['cta','🏦 Cuentas y pagos'],['prov','🧰 Proveedores'],['cont','📄 Contratos y seguros'],['acc','🔑 Accesos y números de cliente'],['otro','📌 Otros']];
let DAT_KEY=null,DAT_KP=null,DAT_CACHE=null,datEdit=null,datBusca='';
/* b64e y b64d vienen del módulo seguridad */
async function datDerivar(pw,s){const k=await crypto.subtle.importKey('raw',new TextEncoder().encode(pw),'PBKDF2',false,['deriveKey']);
  return crypto.subtle.deriveKey({name:'PBKDF2',hash:'SHA-256',salt:b64d(s),iterations:310000},k,{name:'AES-GCM',length:256},false,['encrypt','decrypt'])}
/* Se llama al activar el Modo Dios con la contraseña correcta */
function datosLlave(pw){
  let s=DB.cfg.datos?.s||DB.cfg.datSal;if(!s){s=b64e(crypto.getRandomValues(new Uint8Array(16)));DB.cfg.datSal=s;if(SB)st().cfgDirty=true;save()}
  DAT_KP=datDerivar(pw,s).then(k=>{DAT_KEY={k,s};DAT_KP=null;if(view==='datos')render();return DAT_KEY}).catch(e=>{DAT_KP=null;console.log(e)});
}
async function datDescifrar(){
  const c=DB.cfg.datos;if(!c?.ct)return[];
  if(DAT_CACHE&&DAT_CACHE.ct===c.ct)return DAT_CACHE.L;
  if(!DAT_KEY||DAT_KEY.s!==c.s)throw new Error('llave');
  const p=await crypto.subtle.decrypt({name:'AES-GCM',iv:b64d(c.iv)},DAT_KEY.k,b64d(c.ct));
  const L=JSON.parse(new TextDecoder().decode(p));DAT_CACHE={ct:c.ct,L};return L;
}
async function datCifrar(L,llave){
  const K=llave||DAT_KEY,iv=crypto.getRandomValues(new Uint8Array(12));
  const ct=await crypto.subtle.encrypt({name:'AES-GCM',iv},K.k,new TextEncoder().encode(JSON.stringify(L)));
  DB.cfg.datos={v:1,s:K.s,iv:b64e(iv),ct:b64e(ct),n:L.length,t:new Date().toISOString()};DAT_CACHE={ct:DB.cfg.datos.ct,L};
  if(SB)st().cfgDirty=true;await save();
}
/* Al cambiar la contraseña del Modo Dios: se vuelve a cifrar con la nueva */
async function datosRecifrar(pwNueva){
  const notas=DB.items.filter(i=>i.privN?.ct);
  if(!DB.cfg.datos?.ct&&!notas.length){DB.cfg.datSal=null;return true}
  if(!DAT_KEY){toast('Activa el Modo Dios otra vez y repite el cambio de contraseña.');return false}
  let L=null,N=[];
  try{if(DB.cfg.datos?.ct)L=await datDescifrar();for(const i of notas)N.push([i,await privDescifrar(i.privN)])}catch(e){toast('No se pudieron abrir los datos cifrados con la contraseña actual. Activa el Modo Dios otra vez y repite.');return false}
  const s=b64e(crypto.getRandomValues(new Uint8Array(16))),K={k:await datDerivar(pwNueva,s),s};
  if(L)await datCifrar(L,K);
  for(const[i,t]of N){i.privN=await privCifrar(t,K)}
  DB.cfg.datSal=s;DAT_KEY=K;if(SB)st().cfgDirty=true;await save();return true;
}
/* Notas privadas de las entradas MS (cifradas con la llave del Modo Dios) */
async function privCifrar(t,K=DAT_KEY){const iv=crypto.getRandomValues(new Uint8Array(12));
  return{s:K.s,iv:b64e(iv),ct:b64e(await crypto.subtle.encrypt({name:'AES-GCM',iv},K.k,new TextEncoder().encode(t)))}}
async function privDescifrar(p){if(!p?.ct)return'';if(!DAT_KEY||DAT_KEY.s!==p.s)throw new Error('llave');
  return new TextDecoder().decode(await crypto.subtle.decrypt({name:'AES-GCM',iv:b64d(p.iv)},DAT_KEY.k,b64d(p.ct)))}
let PRIV_CACHE={};
function msCard(it){
  const k=it.id,c=PRIV_CACHE[k];
  if(c===undefined&&it.privN?.ct&&DAT_KEY){privDescifrar(it.privN).then(t=>{PRIV_CACHE[k]=t;if(view==='ficha'&&cur===k)render()}).catch(()=>{PRIV_CACHE[k]=null;if(view==='ficha'&&cur===k)render()})}
  const txt=c??'',bloq=!DAT_KEY||(it.privN?.ct&&c===undefined),mal=c===null;
  return `<div class="card" style="border:2px dashed #8a6d3b"><h3 style="margin-top:0">🔒 Entrada privada (MS)</h3>
  <p class="note">Solo se ve en Modo Dios. Las entradas MS no se facturan ni se cobran. Si hubiera que cobrar algo, haz una entrada normal (TM o G).</p>
  <label>Notas privadas (solo para ti, cifradas)
  ${mal?'<div class="warn">No se pueden abrir: se cifraron con otra contraseña del Modo Dios.</div>':bloq?'<p class="note">⏳ Abriendo… Si no se abre, apaga y enciende el Modo Dios.</p>':`<textarea id="ms_priv" rows="6" style="width:100%">${esc(txt)}</textarea>`}</label>
  <div class="bar" style="margin-top:8px">${bloq||mal?'':'<button class="btn p" data-msact="guardar">Guardar notas</button>'}<span class="sp"></span><button class="btn d" data-msact="borrar">🗑 Borrar esta entrada del todo</button></div></div>`}
document.addEventListener('click',async e=>{const b=e.target.closest('[data-msact]');if(!b||view!=='ficha')return;
  const it=DB.items.find(i=>i.id===cur);if(!it||it.serie!=='M'||!diosOn()){render();return}
  try{
    if(b.dataset.msact==='guardar'){const t=V('ms_priv');it.privN=t.trim()?await privCifrar(t):null;PRIV_CACHE[it.id]=t;await save();toast('Notas guardadas (cifradas)');return}
    if(b.dataset.msact==='borrar'){
      if(!(await confirmar('¿Borrar la entrada '+it.code+' con todos sus datos, fotos y notas? Se borra en todos los aparatos y en la nube. No se puede deshacer.')))return;
      if(!(await confirmar('Segunda confirmación: ¿borrar '+it.code+' definitivamente?')))return;
      if(SB)st().del.push(it.id);DB.items=DB.items.filter(i=>i.id!==it.id);delete PRIV_CACHE[it.id];await save();go('list');toast('Entrada '+it.code+' borrada')}
  }catch(x){toast('Error: '+(x.message||x))}
});
/* Al acabar el Modo Dios se olvida la llave y lo descifrado */
setInterval(()=>{if(!diosOn()&&(DAT_KEY||DAT_CACHE)){DAT_KEY=null;DAT_CACHE=null;datEdit=null;if(view==='datos')render()}},5000);

function vDatos(){
  if(!diosOn())return `<h2>📇 Datos importantes</h2><div class="card"><p>🔒 Solo se ven en <b>Modo Dios</b>. Actívalo con el mando de arriba.</p></div>`;
  const c=DB.cfg.datos;
  if(c?.ct&&!(DAT_CACHE&&DAT_CACHE.ct===c.ct)){
    if(!DAT_KEY){return `<h2>📇 Datos importantes</h2><div class="card"><p>${DAT_KP?'⏳ Abriendo…':'🔒 Para abrirlos, apaga y vuelve a encender el Modo Dios (la llave sale de su contraseña).'}</p></div>`}
    datDescifrar().then(()=>{if(view==='datos')render()}).catch(()=>{const m=$('#datmsg');if(m)m.innerHTML='<div class="warn">No se pueden abrir: se cifraron con otra contraseña del Modo Dios. Si la cambiaste en otro aparato, apaga y enciende aquí el Modo Dios con la nueva.</div>'});
    return `<h2>📇 Datos importantes</h2><div class="card" id="datmsg"><p>⏳ Descifrando…</p></div>`;
  }
  if(!c?.ct&&!DAT_KEY)return `<h2>📇 Datos importantes</h2><div class="card"><p>${DAT_KP?'⏳ Preparando el cifrado…':'Apaga y vuelve a encender el Modo Dios para preparar el cifrado.'}</p></div>`;
  const L=(DAT_CACHE?.L||[]),q=datBusca.trim().toLowerCase();
  const F2=L.filter(d=>!q||[d.t,d.v,d.n].join(' ').toLowerCase().includes(q));
  const val=d=>{const v=String(d.v||'');
    if(d.cat==='tel'&&/^[+\d][\d\s.\-]{5,}$/.test(v.trim()))return `<a href="tel:${esc(v.replace(/[^\d+]/g,''))}">${esc(v)}</a>`;
    if(/^\S+@\S+\.\S+$/.test(v.trim()))return `<a href="mailto:${esc(v.trim())}">${esc(v)}</a>`;
    if(/^https?:\/\//i.test(v.trim()))return `<a href="${esc(v.trim())}" target="_blank" rel="noopener">${esc(v)}</a>`;
    return esc(v).replace(/\n/g,'<br>')};
  const grupos=DAT_CATS.map(([k,t])=>{const G=F2.filter(d=>(d.cat||'otro')===k).sort((a,b)=>a.t.localeCompare(b.t,'es'));if(!G.length)return'';
    return `<div class="card"><h3>${t}</h3>${G.map(d=>`<div style="display:flex;gap:8px;align-items:flex-start;padding:8px 0;border-top:1px solid var(--line,#ddd)">
      <div style="flex:1;min-width:0"><b>${esc(d.t)}</b><div style="word-break:break-word">${val(d)}</div>${d.n?`<div class="note">${esc(d.n).replace(/\n/g,'<br>')}</div>`:''}</div>
      <button class="btn" data-dact="copiar" data-did="${d.id}" title="Copiar">📋</button><button class="btn" data-dact="editar" data-did="${d.id}" title="Editar">✏️</button></div>`).join('')}</div>`}).join('');
  const e=datEdit?(L.find(d=>d.id===datEdit)||{id:datEdit,cat:'tel',t:'',v:'',n:'',nuevo:true}):null;
  const form=e?`<div class="card" style="border:2px solid var(--acc,#2a7)"><h3>${e.nuevo?'Nuevo dato':'Editar dato'}</h3><div class="grid">
    <label>Tipo<select id="dt_cat">${DAT_CATS.map(([k,t])=>`<option value="${k}"${k===(e.cat||'otro')?' selected':''}>${t}</option>`).join('')}</select></label>
    <label>Nombre<input id="dt_t" value="${esc(e.t)}" placeholder="Ej.: Gestoría, Banco Sabadell, Iberdrola…"></label>
    <label class="w2">Dato<textarea id="dt_v" placeholder="Teléfono, IBAN, nº de cliente, nº de póliza…">${esc(e.v)}</textarea></label>
    <label class="w2">Nota<textarea id="dt_n" placeholder="Horario, persona de contacto, vencimiento…">${esc(e.n)}</textarea></label></div>
    <div class="bar" style="margin-top:8px"><button class="btn p" data-dact="guardar">Guardar</button><button class="btn" data-dact="cancelar">Cancelar</button>${e.nuevo?'':'<button class="btn d" data-dact="borrar" style="margin-left:auto">Borrar</button>'}</div></div>`:'';
  return `<h2>📇 Datos importantes<button class="hl" data-help="datos" aria-label="Ayuda">?</button></h2>
  <div class="bar" style="margin-bottom:8px"><input id="dt_q" placeholder="🔍 Buscar…" value="${esc(datBusca)}" style="flex:1;min-width:160px">${e?'':'<button class="btn p" data-dact="nuevo">+ Añadir</button>'}</div>
  ${form}${grupos||(L.length?'<p class="empty">Nada coincide con la búsqueda.</p>':'<p class="empty">Todavía no hay datos. Pulsa «+ Añadir».</p>')}
  <p class="note">🔒 Cifrado con la contraseña del Modo Dios: la nube solo guarda texto ilegible. Si olvidas esa contraseña, estos datos no se pueden recuperar. No guardes aquí contraseñas ni números completos de tarjeta: para eso, un gestor de contraseñas.</p>`;
}
document.addEventListener('input',e=>{if(view==='datos'&&e.target.id==='dt_q'){datBusca=e.target.value;const p=e.target.selectionStart;render();const i=$('#dt_q');if(i){i.focus();try{i.setSelectionRange(p,p)}catch(x){}}}});
document.addEventListener('click',async e=>{
  const b=e.target.closest('[data-dact]');if(!b||view!=='datos')return;const a=b.dataset.dact,id=b.dataset.did;
  if(!diosOn()){render();return}
  try{
    const L=[...(DAT_CACHE?.L||[])];
    if(a==='nuevo'){datEdit=uid();render();setTimeout(()=>$('#dt_t')?.focus(),50);return}
    if(a==='cancelar'){datEdit=null;render();return}
    if(a==='editar'){datEdit=id;render();setTimeout(()=>$('#dt_t')?.scrollIntoView({block:'center'}),50);return}
    if(a==='copiar'){const d=L.find(x=>x.id===id);if(d){try{await navigator.clipboard.writeText(d.v||'');toast('Copiado')}catch(x){toast('No se pudo copiar')}}return}
    if(a==='guardar'){const t=V('dt_t').trim(),v=V('dt_v').trim();if(!t&&!v){toast('Escribe al menos el nombre o el dato');return}
      if(!DAT_KEY){toast('Apaga y enciende el Modo Dios para preparar el cifrado');return}
      const d={id:datEdit,cat:V('dt_cat'),t:t||'(sin nombre)',v,n:V('dt_n').trim(),u:new Date().toISOString()};
      const i=L.findIndex(x=>x.id===datEdit);if(i>=0)L[i]=d;else L.push(d);
      await datCifrar(L);datEdit=null;render();toast('Guardado (cifrado)');return}
    if(a==='borrar'){if(!(await confirmar('¿Borrar este dato?')))return;await datCifrar(L.filter(x=>x.id!==datEdit));datEdit=null;render();toast('Borrado');return}
  }catch(x){console.log(x);toast('Error: '+(x.message||x))}
});
