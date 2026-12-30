/* ELDOMTECS SAT · núcleo */
/* ---------- utilidades ---------- */
const SAT_MODS={}; // versión de cada módulo (archivos aparte en la web)
const $=s=>document.querySelector(s);
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const pad=n=>String(n).padStart(2,'0');
const today=()=>{const d=new Date();return d.getFullYear()+'-'+pad(d.getMonth()+1)+'-'+pad(d.getDate())};
const pd=s=>{if(!s)return null;const[a,b,c]=s.split('-').map(Number);return new Date(a,b-1,c)};
const fd=s=>{const d=pd(s);return d?pad(d.getDate())+'/'+pad(d.getMonth()+1)+'/'+d.getFullYear():''};
const addD=(s,n)=>{const d=pd(s);d.setDate(d.getDate()+n);return d.getFullYear()+'-'+pad(d.getMonth()+1)+'-'+pad(d.getDate())};
const addM=(s,n)=>{const d=pd(s);const day=d.getDate();d.setMonth(d.getMonth()+n);if(d.getDate()<day)d.setDate(0);return d.getFullYear()+'-'+pad(d.getMonth()+1)+'-'+pad(d.getDate())};
const diffD=(a,b)=>Math.round((pd(b)-pd(a))/864e5);
const num=v=>{const n=parseFloat(String(v??'').replace(',','.'));return isFinite(n)?n:0};
const r2=n=>Math.round(n*100)/100;
const eur=n=>r2(n).toLocaleString('es-ES',{minimumFractionDigits:2,maximumFractionDigits:2})+'\u00a0€';
const uid=()=>Date.now().toString(36)+Math.random().toString(36).slice(2,7);
const toast=m=>{const t=$('#toast');t.textContent=m;t.classList.add('on');clearTimeout(t._h);t._h=setTimeout(()=>t.classList.remove('on'),2600)};

/* ---------- almacenamiento (IndexedDB + archivo) ---------- */
let idb=null;
const idbOpen=()=>new Promise((ok,ko)=>{const r=indexedDB.open('eldomtecs-sat',1);r.onupgradeneeded=()=>r.result.createObjectStore('kv');r.onsuccess=()=>ok(r.result);r.onerror=()=>ko(r.error)});
const idbGet=k=>new Promise((ok,ko)=>{const r=idb.transaction('kv').objectStore('kv').get(k);r.onsuccess=()=>ok(r.result);r.onerror=()=>ko(r.error)});
const idbSet=(k,v)=>new Promise((ok,ko)=>{const t=idb.transaction('kv','readwrite');t.objectStore('kv').put(v,k);t.oncomplete=()=>ok();t.onerror=()=>ko(t.error)});

const DEF={
  cfg:{empresa:{nombre:'ELDOMTECS, S.L.',cif:'B-40500209',dir:'C/ Almazora, 42 bajo',cp:'46010 València',tel:'96 336 95 49',tel2:'',email:'eldomtecs@gmail.com'},personal:[],
    iva:21,alm:1,almGrande:5,transp:{ida:'',vuelta:''},validez:30,plazoResp:5,etq:{w:54,h:17},
    ser:{TM:{nombre:'Thermomix, placas y cafeteras superautomáticas',tarifa:50,bonif:0,rev:20,min:60},G:{nombre:'General',tarifa:50,bonif:0,rev:0,min:30}},v:3},
  cont:{TM:{year:new Date().getFullYear(),n:0},G:{year:new Date().getFullYear(),n:0}},
  items:[]
};
let DB=null,fileH=null,dirty=false;

async function load(){
  try{idb=await idbOpen();DB=await idbGet('db');fileH=await idbGet('fileH')}catch(e){console.log(e)}
  if(typeof segAbrir==='function')DB=await segAbrir(DB);   // v44: descifrar / orden de borrado
  try{diosFallos=(await idbGet('diosF'))||diosFallos}catch(e){}
  if(!DB)DB=structuredClone(DEF);
  DB.cfg=Object.assign(structuredClone(DEF.cfg),DB.cfg);
  const migr=migrateCfg(DB.cfg);
  try{DEVN=(await idbGet('dev'))||'';YO=(await idbGet('yo'))||'';WAT=!!(await idbGet('waTaller'));WAPREF=(await idbGet('waPref'))||'preguntar';FIRPREF=(await idbGet('firPref'))||'preguntar';ULTOPC=(await idbGet('ultOpc'))||null}catch(e){}
  await cloudInit();
  if(typeof segLatido==='function')segLatido();
  if(migr&&SB){st().cfgDirty=true;sync()}
  fsStatus();
}
const guardarDB=async()=>idbSet('db',typeof segCifrar==='function'?await segCifrar(DB):DB);
async function save(){
  try{await guardarDB()}catch(e){toast('No se pudo guardar en el navegador');console.log(e)}
  if(SB)sync();
  await writeFile(false);
}
async function writeFile(ask){
  if(!fileH){dirty=true;fsStatus();return false}
  try{
    let p=await fileH.queryPermission({mode:'readwrite'});
    if(p!=='granted'&&ask)p=await fileH.requestPermission({mode:'readwrite'});
    if(p!=='granted'){dirty=true;fsStatus();return false}
    const w=await fileH.createWritable();await w.write(JSON.stringify(DB));await w.close();
    dirty=false;fsStatus();return true;
  }catch(e){console.log(e);dirty=true;fsStatus();return false}
}
function fsStatus(){
  const el=$('#fs');if(!el)return;
  if(SB){const p=pendientes();el.textContent=cloudMsg?'⚠ '+cloudMsg+(p?' · '+p+' cambios pendientes':''):'☁ Sincronizado'+(lastSyncT?' '+pad(lastSyncT.getHours())+':'+pad(lastSyncT.getMinutes()):'')+(p?' · subiendo '+p:'');return}
  if(!fileH){const lb=DB?.cfg?.ultimaCopia;el.textContent='Datos en este equipo · '+(lb?'última copia '+fd(lb):'sin copia: ve a Ajustes');return}
  else el.textContent=dirty?'⚠ Archivo '+fileH.name+' pendiente: pulsa Guardar en archivo':'Guardado en '+fileH.name;
}


/* ---------- nube (Supabase): datos compartidos entre móvil y PC ---------- */
let SB=null,CLOUD=null,cloudOk=false,cloudMsg='',syncing=false,syncAgain=false,lastSyncT=null,pendRender=false;
const FOTOS={};
const SBlib=()=>window.__SB||window.supabase;
const stable=v=>Array.isArray(v)?'['+v.map(stable).join(',')+']':v&&typeof v==='object'?'{'+Object.keys(v).sort().map(k=>JSON.stringify(k)+':'+stable(v[k])).join(',')+'}':JSON.stringify(v===undefined?null:v);
const hsh=s=>{let h=5381;for(let i=0;i<s.length;i++)h=((h*33)^s.charCodeAt(i))>>>0;return h.toString(36)+s.length};
const itemData=it=>{const{fotos,...d}=it;return d};
const ihash=it=>hsh(stable(itemData(it)));
const st=()=>{DB.sync=DB.sync||{last:'',h:{},cfgAt:'',del:[],cfgDirty:false};DB.sync.base=DB.sync.base||{};return DB.sync};
/* fusión a tres bandas por apartado: lo que este aparato cambió respecto a la última versión común se conserva; el resto viene de la nube */
function merge3(base,local,remote){
  const out={},keys=new Set([...Object.keys(local||{}),...Object.keys(remote||{})]);
  for(const k of keys){
    if(k==='hist'){const m=new Map();for(const h of[...(remote?.hist||[]),...(local?.hist||[])])m.set(h.id,h);out.hist=[...m.values()].sort((a,b)=>a.t<b.t?-1:a.t>b.t?1:0);continue}
    const v=stable(local?.[k])!==stable(base?.[k])?local?.[k]:remote?.[k];
    if(v!==undefined)out[k]=structuredClone(v);
  }
  return out;
}
let OPER='';
let DEVN='',YO='',WAT=false,WAPREF='preguntar',FIRPREF='preguntar',ULTOPC=null;
const quien=()=>DEVN||(/Android|iPhone|iPad|Mobile/i.test(navigator.userAgent)?'Móvil':'PC');
function log(it,a){(it.hist=it.hist||[]).push({id:uid(),t:new Date().toISOString(),u:quien()+(OPER&&persona(OPER)?' · 👤 '+persona(OPER).nombre:'')+(cloudOn()&&CLOUD?.email?' · '+CLOUD.email.split('@')[0]:''),a})}
const cloudOn=()=>!!(SB&&cloudOk);
const pendientes=()=>!SB?0:DB.items.filter(i=>st().h[i.id]!==ihash(i)).length+st().del.length+(st().cfgDirty?1:0);
function mkClient(url,key){return SBlib().createClient(url,key,{auth:{persistSession:true,autoRefreshToken:true,storageKey:'eldomtecs-sat-auth'}})}
async function cloudInit(){
  try{CLOUD=await idbGet('cloud')}catch(e){}
  if(!CLOUD?.url||!CLOUD?.key||!SBlib())return;
  SB=mkClient(CLOUD.url,CLOUD.key);
  try{const{data}=await SB.auth.getSession();cloudOk=!!data?.session}catch(e){cloudOk=false}
  if(!cloudOk)cloudMsg='Nube: sesión cerrada. Entra en Ajustes';
  else sync();
}
async function pushAll(){
  const S=st();
  const toPush=DB.items.filter(i=>S.h[i.id]!==ihash(i));
  if(toPush.length){
    const{data:rem,error:e1}=await SB.from('sat_items').select('id,data,deleted').in('id',toPush.map(i=>i.id));if(e1)throw e1;
    const rmap=new Map((rem||[]).map(r=>[r.id,r])),rows=[],gone=[];
    for(const it of toPush){
      const r=rmap.get(it.id);
      if(r?.deleted){gone.push(it.id);continue}
      rows.push({id:it.id,code:it.code,data:r?merge3(S.base[it.id],itemData(it),r.data):itemData(it),deleted:false});
    }
    if(rows.length){const{error}=await SB.from('sat_items').upsert(rows);if(error)throw error}
    for(const r of rows){
      S.base[r.id]=structuredClone(r.data);S.h[r.id]=hsh(stable(r.data));
      const i=DB.items.findIndex(x=>x.id===r.id);
      if(i>=0&&ihash(DB.items[i])!==S.h[r.id]){const f=DB.items[i].fotos;DB.items[i]=Object.assign(structuredClone(r.data),f?{fotos:f}:{});pendRender=true}
    }
    if(gone.length){DB.items=DB.items.filter(i=>!gone.includes(i.id));gone.forEach(id=>{delete S.h[id];delete S.base[id]});pendRender=true}
  }
  for(const it of DB.items){ // fotos guardadas antes en este equipo: se suben a la nube
    if(!it.fotos?.length)continue;
    const{error}=await SB.from('sat_fotos').insert(it.fotos.map(d=>({id:uid(),item_id:it.id,data:d})));if(error)throw error;
    delete it.fotos;delete FOTOS[it.id];
  }
  for(const id of[...S.del]){
    const{error}=await SB.from('sat_items').update({deleted:true,data:{}}).eq('id',id);if(error)throw error;
    await SB.from('sat_fotos').delete().eq('item_id',id);S.del=S.del.filter(x=>x!==id);delete S.h[id];delete S.base[id];
  }
  if(S.cfgDirty){const{error}=await SB.from('sat_config').upsert({id:1,data:DB.cfg});if(error)throw error;S.cfgDirty=false}
}
async function pullAll(){
  const S=st();let changed=false;
  let q=SB.from('sat_items').select('id,code,data,deleted,updated_at').order('updated_at',{ascending:true});
  if(S.last)q=q.gt('updated_at',S.last);
  const{data,error}=await q;if(error)throw error;
  for(const r of data||[]){
    const i=DB.items.findIndex(x=>x.id===r.id);
    if(r.deleted){if(i>=0){DB.items.splice(i,1);changed=true}delete S.h[r.id];delete S.base[r.id]}
    else{
      const rh=hsh(stable(r.data));
      if(S.h[r.id]!==rh){ // hay cambios hechos en otro aparato
        const loc=i>=0?DB.items[i]:null;
        const it=loc&&ihash(loc)!==S.h[r.id]?merge3(S.base[r.id],itemData(loc),r.data):structuredClone(r.data);
        if(loc?.fotos)it.fotos=loc.fotos;
        if(i>=0){if(cur===r.id&&view!=='list')toast('Entrada actualizada desde otro aparato');DB.items[i]=it}else DB.items.push(it);
        S.h[r.id]=rh;S.base[r.id]=structuredClone(r.data);changed=true;delete FOTOS[r.id];
      }
    }
    if(!S.last||r.updated_at>S.last)S.last=r.updated_at;
  }
  const c=await SB.from('sat_config').select('data,updated_at').eq('id',1);
  if(!c.error&&c.data?.[0]&&c.data[0].updated_at!==S.cfgAt&&!S.cfgDirty){DB.cfg=Object.assign(structuredClone(DEF.cfg),c.data[0].data);S.cfgAt=c.data[0].updated_at;if(migrateCfg(DB.cfg))S.cfgDirty=true;changed=true}
  const k=await SB.from('sat_counters').select('serie,year,n');
  if(!k.error)for(const r of k.data||[])if(r.year===new Date().getFullYear())DB.cont[r.serie]={year:r.year,n:r.n};
  return changed;
}
async function sync(){
  if(!cloudOn())return;
  if(syncing){syncAgain=true;return}
  syncing=true;
  try{
    await pushAll();let ch=await pullAll();
    try{if(await syncUsados())ch=true;usadosErr=''}catch(e){console.log(e);usadosErr=/sat_usados|relation|schema/i.test(String(e?.message||e))?'Falta la tabla de usados en Supabase: ejecuta el supabase.sql nuevo.':'Usados: no se pudo sincronizar ('+(e?.message||e)+')'}
    try{if(await syncHist())ch=true;histErr=''}catch(e){console.log(e);histErr=/sat_hist|relation|schema/i.test(String(e?.message||e))?'Falta la tabla del historial en Supabase: ejecuta el supabase.sql nuevo.':'Historial: no se pudo sincronizar ('+(e?.message||e)+')'}
    try{if(await syncGastos())ch=true;gastosErr=''}catch(e){console.log(e);gastosErr=/sat_gastos|relation|schema/i.test(String(e?.message||e))?'Falta la tabla de gastos en Supabase: ejecuta el supabase.sql nuevo.':'Gastos: no se pudo sincronizar ('+(e?.message||e)+')'}
    try{if(await syncRecogidas())ch=true;recogErr=''}catch(e){console.log(e);recogErr=/sat_recogidas|relation|schema/i.test(String(e?.message||e))?'Falta la tabla de recogidas en Supabase: ejecuta recogidas.sql.':'Recogidas: no se pudo sincronizar ('+(e?.message||e)+')'}
    await guardarDB();
    lastSyncT=new Date();cloudMsg='';if(ch||pendRender)softRender();
  }catch(e){
    console.log(e);const m=String(e?.message||e);
    if(/jwt|token|session|not authenticated|401/i.test(m)){cloudOk=false;cloudMsg='Nube: sesión caducada. Entra en Ajustes'}
    else cloudMsg=(navigator.onLine===false||/fetch|network|load failed|timeout/i.test(m))?'Sin conexión: los cambios se subirán al volver':'Nube: '+m;
  }finally{
    syncing=false;fsStatus();
    if(syncAgain){syncAgain=false;setTimeout(sync,300)}
  }
}
function softRender(){
  const a=document.activeElement;
  if(a&&a.closest('#main')&&a.matches('input,textarea,select')){pendRender=true;return}
  if($('#dlg').open||(view==='recog'&&rcSinGuardar())||view==='cartel'||view==='usadoNuevo'||view==='gasto'||view==='hist'||view==='datos'||(view==='usado'&&V('uc_precio'))){pendRender=true;return}
  pendRender=false;render();
}
async function cloudConnect(){
  const url=V('sb_url').replace(/\/+$/,''),key=V('sb_key'),email=V('sb_email'),pw=V('sb_pw');
  if(!url||!key||!email||!pw){toast('Rellena los cuatro campos');return}
  if(!SBlib()){toast('Falta la librería de Supabase');return}
  toast('Conectando…');
  const cli=mkClient(url,key);
  const{error}=await cli.auth.signInWithPassword({email,password:pw});
  if(error){toast('No se pudo entrar: '+error.message);return}
  const{data:ids,error:e2}=await cli.from('sat_items').select('id').eq('deleted',false);
  if(e2){toast('Conectado, pero falta la base de datos: ejecuta el script SQL ('+e2.message+')');await cli.auth.signOut();return}
  const cloudIds=new Set((ids||[]).map(r=>r.id)),localOnly=DB.items.filter(i=>!cloudIds.has(i.id));
  if(cloudIds.size&&localOnly.length){
    if(!(await confirmar(`La nube ya tiene ${cloudIds.size} entradas y este aparato tiene ${localOnly.length} que no están en ella. Para no duplicar números, se usarán solo los datos de la nube y se descartarán los de este aparato (haz antes una copia si los necesitas). ¿Continuar?`))){await cli.auth.signOut();toast('No se ha conectado');return}
    DB.items=DB.items.filter(i=>cloudIds.has(i.id));
  }
  SB=cli;cloudOk=true;CLOUD={url,key,email};await idbSet('cloud',CLOUD);
  DB.sync={last:'',h:{},base:{},cfgAt:'',del:[],cfgDirty:!cloudIds.size};
  if(!cloudIds.size){const y=new Date().getFullYear();for(const k of Object.keys(DB.cont))if(DB.cont[k].year===y&&DB.cont[k].n)await SB.from('sat_counters').upsert({serie:k,year:y,n:DB.cont[k].n})}
  await guardarDB();await sync();render();toast(cloudIds.size?'Conectado: datos descargados de la nube':'Conectado: datos de este aparato subidos a la nube');
}
async function cloudLogout(){
  if(!(await confirmar('¿Cerrar la sesión de la nube en este aparato? Los datos se quedan guardados aquí, pero dejarán de sincronizarse.')))return;
  try{await SB?.auth.signOut()}catch(e){}
  cloudOk=false;cloudMsg='Nube: sesión cerrada. Entra en Ajustes';fsStatus();render();
}
async function loadFotos(id){
  const box=$('#fotobox');if(!box)return;
  if(!FOTOS[id]){
    const{data,error}=await SB.from('sat_fotos').select('id,data').eq('item_id',id).order('created_at',{ascending:true});
    if(error){box.innerHTML='<span class="note">No se pudieron cargar las fotos (sin conexión).</span>';return}
    FOTOS[id]=data||[];
  }
  if(cur!==id||!$('#fotobox'))return;
  $('#fotobox').innerHTML=FOTOS[id].map((f,i)=>`<figure><input type="checkbox" class="fsel" data-fsel="${i}" title="Marcar para enviar" aria-label="Marcar foto ${i+1} para enviar"><img src="${f.data}" alt="Foto ${i+1}"><button data-fid="${esc(f.id)}" aria-label="Borrar foto">✕</button></figure>`).join('')||'<span class="note">Sin fotos. Haz 2 o 3 al recibir el aparato.</span>';
}
setInterval(()=>{if(document.visibilityState==='visible')sync()},15000);
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible')sync()});
addEventListener('online',()=>sync());
document.addEventListener('focusout',()=>setTimeout(()=>{if(pendRender)softRender()},50));

function migrateCfg(c){
  if(num(c.v)>=2)return migrateCfg3(c);
  if(c.ser?.TM?.nombre==='Thermomix y cafeteras')c.ser.TM.nombre='Thermomix, placas y cafeteras superautomáticas';
  if(num(c.ser?.G?.rev)===15)c.ser.G.rev=0;
  if(c.empresa?.tel2==='622 225 007')c.empresa.tel2='';
  c.v=2;migrateCfg3(c);return true;
}
function migrateCfg3(c){ // v3: sin bonificación, tarifa única 50 € + IVA, Thermomix/placas/superautomáticas como línea electrónica
  if(num(c.v)>=3)return false;
  for(const k of['TM','G'])if(c.ser?.[k]){c.ser[k].bonif=0;if(k==='TM'&&Math.abs(num(c.ser.TM.tarifa)-66.67)<0.01)c.ser.TM.tarifa=50;if(!c.ser[k].min)c.ser[k].min=k==='TM'?60:30}
  delete c.bonDias;c.v=3;return true;
}
/* ---------- lógica ---------- */
const lineaDe=tipo=>{const k=tipoKey(tipo);return(k==='tm'||k==='sa'||k==='pl')?'TM':'G'};
const ser=it=>DB.cfg.ser[it.linea||it.serie]||DB.cfg.ser.G; // precio/revisión: por línea (tipo de aparato) desde v36
const SERIE_TXT={TM:'TM · Thermomix',G:'G · General (todo lo demás)',M:'MS · Manual (número puesto por el operario)'};
const MS_PRE='MS-';
/* v45.6: las entradas MS (manual) son privadas: solo se ven en Modo Dios */
const msVer=i=>!i||i.serie!=='M'||(typeof diosOn==='function'&&diosOn());
const msCode=n=>MS_PRE+String(n).trim().replace(/^MS-?/i,'');
function manualSiguiente(){let mx=num(DB.cfg.manualIni)||0;for(const i of DB.items||[])if(i.serie==='M'&&!i.garantia){const d=parseInt(String(i.code).replace(/\D/g,''),10);if(d>mx)mx=d}return String(mx+1)}
const lineaForm=()=>V('a_tipo')?lineaDe(V('a_tipo')):(V('serie')==='G'?'G':'TM');
/* garantía de la reparación (v50): 3 meses lo traído al taller; 6 meses lo recogido con el formulario de la web (uso doméstico);
   3 meses en uso profesional o no doméstico. Ampliación opcional hasta 12 meses para todos menos profesionales.
   Lo entregado el 26 y 27/12/2026 (v48–v49) conservaría 6 meses (taller cerrado: no hay ninguno); desde el 28/12 se aplica lo nuevo; lo ya facturado conserva lo que dice su factura. */
const GAR_TALLER=3,GAR_WEB=6,GAR_PROF=3,GAR_6_DESDE='2026-12-26',GAR_V50='2026-12-28';
const usoProf=it=>!!it.cli?.prof||esCIF(it.cli?.dni)||it.web?.uso==='profesional';
const esWeb=it=>!!it.web?.pedido;
const garBase=it=>{if(usoProf(it))return GAR_PROF;if(esWeb(it))return GAR_WEB;
  const f=it.fEntrega;if(f&&f>=GAR_6_DESDE&&f<GAR_V50)return GAR_WEB;return GAR_TALLER};
const garMeses=it=>num(facActiva(it)?.garMeses)||(it.fEntrega&&it.fEntrega<GAR_6_DESDE?GAR_PROF:garBase(it));
const GX=it=>{const tot=num(DB.cfg.garExt?.total)||12,base=it?garMeses(it):GAR_TALLER;return{meses:Math.max(0,tot-base),total:tot,precio:num(DB.cfg.garExt?.precio)||60.5}};
const garHasta=it=>it.fEntrega?addM(it.fEntrega,garMeses(it)+(num(it.garExt?.meses)||0)):'';
const garCubre=it=>it.garantia?.cubre||'';
function siguienteR(orig){
  const n=DB.items.filter(i=>i.garantia?.de===orig.id).length;
  return orig.code+'R'+(n?n+1:'');
}
function estado(it){
  if(it.fEntrega&&it.salida?.fin&&it.salida.tipo==='renuncia')return'cedido';
  if(it.fEntrega&&it.salida?.fin&&it.salida.tipo==='venta')return'compradoPz';
  if(it.fEntrega)return'entregado';
  if(it.fAviso)return'listo';
  if(it.fRep&&it.acept?.estado!=='no')return'reparado';
  if(it.acept?.estado==='si'||garCubre(it)==='si')return'aceptado';
  if(it.acept?.estado==='no')return'rechazado';
  if((it.presu?.envios||[]).length)return'presupuestado';
  if(!it.op?.presu&&!it.garantia)return'pendrep';
  return'pendpre';
}
const ESTN={pendpre:'Pendiente de presupuesto',pendrep:'Pendiente de reparar',presupuestado:'Presupuestado',aceptado:'Aceptado',rechazado:'Rechazado',reparado:'Reparado',listo:'Avisado: listo',entregado:'Entregado',cedido:'Cedido al taller',compradoPz:'Comprado para piezas'};
/* retrasos: más de 5 días laborables en un estado que depende del taller */
const RET_DIAS=5;
function retraso(it){ // null | {pz:true,...} | {llamar:true,dias} | {estado,dias,nivel}
  const e=estado(it);
  if(['entregado','cedido','compradoPz','listo','pendpre'].includes(e))return null;
  if(it.piezas?.on&&['aceptado','pendrep'].includes(e))return{pz:true,desde:it.piezas.desde,nota:it.piezas.nota};
  if(e==='presupuestado'){const f=(it.presu.envios[it.presu.envios.length-1]||{}).f;if(!f)return null;const d=habilesEntre(f,today());return d>=RET_DIAS?{llamar:true,dias:d}:null}
  let desde={pendrep:it.fRec,aceptado:it.acept?.fecha||it.fRec,rechazado:it.acept?.fecha,reparado:it.fRep}[e];
  if(!desde)return null;
  if(it.piezas?.hasta&&it.piezas.hasta>desde&&['aceptado','pendrep'].includes(e))desde=it.piezas.hasta;
  const d=habilesEntre(desde,today());
  return{estado:e,dias:d,desde,nivel:d>=RET_DIAS?'vencido':d>=3?'pronto':'ok'};
}
function retEtq(r,corto){
  if(!r)return'';
  if(r.pz)return`<span class="pz pieza">📦 Esperando piezas${r.desde?' desde '+fd(r.desde):''}</span>`;
  if(r.llamar)return`<span class="pz pronto">📞 Llamar al cliente: presupuesto enviado hace ${r.dias} días</span>`;
  if(r.nivel==='ok')return'';
  return r.nivel==='vencido'?`<span class="pz vencido">⛔ Retraso injustificado: ${r.dias} días en ${ESTN[r.estado]}</span>`:`<span class="pz pronto">⏳ ${r.dias} de ${RET_DIAS} días en ${ESTN[r.estado]}</span>`;
}
/* v45: transporte (precios con IVA incluido) */
const transpL=it=>{const o=it.op||{},L=[];if(o.trIda&&num(o.trIdaImp)>0)L.push({k:'ida',t:'Transporte: recogida a domicilio',imp:r2(num(o.trIdaImp))});if(o.trVuelta&&num(o.trVueltaImp)>0)L.push({k:'vuelta',t:'Transporte: entrega a domicilio',imp:r2(num(o.trVueltaImp))});return L};
document.addEventListener('change',e=>{const m={o_trIda:['o_trIdaImp','ida'],o_trVuelta:['o_trVueltaImp','vuelta']}[e.target.id];if(!m)return;const i=$('#'+m[0]);if(e.target.checked&&i&&!i.value.trim()&&DB.cfg.transp?.[m[1]])i.value=DB.cfg.transp[m[1]];if(e.target.checked&&i&&!i.value.trim())i.focus()});
const transpTot=it=>r2(transpL(it).reduce((s,x)=>s+x.imp,0));
function almacenaje(it,hasta){
  if(!it.fAviso||it.fEntrega&&!hasta)return{dias:0,importe:0};
  const fin=hasta||it.fEntrega||today();
  const d=diffD(it.fAviso,fin)-30;
  const rate=it.op.grande?DB.cfg.almGrande:DB.cfg.alm;
  return d>0?{dias:d,importe:d*rate,rate}:{dias:0,importe:0,rate,faltan:-d};
}
/* v54: aparatos sin recoger: recordatorio (desde 15 días tras el aviso) y aviso final (desde 60 días) */
const REC_DIAS=15,FIN_DIAS=60,FIN_PLAZO=15;
function recSig(it){ // qué aviso toca hoy, o null
  if(!it.fAviso||it.fEntrega||it.salida)return null;const d=diffD(it.fAviso,today()),L=it.recAvisos||[],u=L.at(-1);
  if(L.some(x=>x.t==='recogFin'))return null;
  if(d>=FIN_DIAS&&(!u||diffD(u.f,today())>=7))return{k:'recogFin',txt:'aviso final'};
  if(d>=REC_DIAS&&!L.length)return{k:'recog',txt:'recordatorio'};
  return null;
}
function recogTexto(it,fin){
  const e=DB.cfg.empresa,np=nombrePila(it),a=almacenaje(it,today()),ap=[it.ap.tipo,it.ap.marca,it.ap.modelo].filter(Boolean).join(' ').replace(/\b(\w+) \1\b/i,'$1'),lim=fd(addD(today(),FIN_PLAZO)),rate=eur(it.op.grande?DB.cfg.almGrande:DB.cfg.alm);
  const alm=a.importe>0?`Desde el ${fd(addD(it.fAviso,31))} se cobra almacenaje (${rate}/día): ahora mismo son ${a.dias} días, ${eur(a.importe)}.`:`A partir del ${fd(addD(it.fAviso,31))} se empezará a cobrar almacenaje (${rate}/día).`;
  return fin
   ?`Hola${np?' '+np:''}, le escribe *${MARCA_SAT()}* (${e.dir}).\n\n⚠️ *AVISO FINAL DE RECOGIDA* · entrada nº ${it.code}\nSu ${ap} está listo para recoger desde el ${fd(it.fAviso)} (hace ${diffD(it.fAviso,today())} días)${(it.recAvisos||[]).some(x=>x.t==='recog')?' y ya le enviamos un recordatorio':''}.\n${alm}\n\nLe rogamos que pase a recogerlo *antes del ${lim}*, o que nos llame para acordar otra fecha. Si no lo recoge ni nos dice nada, el almacenaje seguirá sumándose y tomaremos sobre el aparato las medidas que permita la ley.\n\nSi ya no lo quiere, puede cedérnoslo: contéstenos «LO CEDO» y le preparamos un documento para firmar.\n\n${MARCA_SAT()} · Tel. ${e.tel}`
   :`Hola${np?' '+np:''}, le escribe *${MARCA_SAT()}* (${e.dir}).\n\nLe recordamos que su ${ap} (entrada nº ${it.code}) está listo para recoger desde el ${fd(it.fAviso)}.\n${alm}\n\nPuede pasar de lunes a viernes en nuestro horario. Si no puede venir, contéstenos y buscamos una solución.\n\n${MARCA_SAT()} · Tel. ${e.tel}`;
}
function nextCode(serie){
  const y=new Date().getFullYear();const c=DB.cont[serie]||(DB.cont[serie]={year:y,n:0});
  if(c.year!==y){c.year=y;c.n=0}
  c.n++;return serie+'-'+y+'-'+String(c.n).padStart(4,'0');
}
const bonPctOf=it=>0; // bonificación suprimida en v15
const bonLimite=it=>addD(it.presu?.fecha||today(),num(DB.cfg.bonDias)||3);
function bonAplica(it){ // true: se aplica · false: no · null: pendiente de que acepte
  if(!bonPctOf(it))return false;
  if(it.cli?.habitual)return true;
  const a=it.acept;
  if(a?.estado==='si'&&a.fecha)return a.fecha<=bonLimite(it);
  if(a?.estado==='no')return false;
  return null;
}
const calcA=it=>calc(it,bonAplica(it)===true);
function calc(it,conBon){
  if(garCubre(it)==='si')return{base:0,mo:0,bon:0,bonPct:0,neto:0,iva:0,total:0,cuenta:0,pend:0,ivaPct:DB.cfg.iva};
  const s=ser(it),iva=DB.cfg.iva/100,L=it.presu?.lineas||[];
  let base=0,mo=0;
  for(const l of L){const t=num(l.cant)*num(l.precio);base+=t;if(l.t==='mo')mo+=t}
  const bon=conBon?mo*num(s.bonif)/100:0;
  const neto=base-bon,ivaI=neto*iva,total=neto+ivaI;
  const cuenta=it.op.revPago?num(it.op.rev):0;
  return{base:r2(base),mo:r2(mo),bon:r2(bon),bonPct:num(s.bonif),neto:r2(neto),iva:r2(ivaI),total:r2(total),cuenta:r2(cuenta),pend:r2(total-cuenta),ivaPct:DB.cfg.iva};
}
const lineTotIVA=l=>num(l.cant)*num(l.precio)*(1+DB.cfg.iva/100);
const TIPO={mo:'Mano de obra',rep:'Repuesto',otro:'Otro'};
const personal=()=>DB.cfg.personal||[];
const persona=id=>personal().find(p=>p.id===id)||null;
const yoValido=()=>persona(YO)?YO:'';
const selPersona=(id,lab,val)=>`<label>${lab}<select id="${id}"><option value="">— Sin indicar (firma a mano) —</option>${personal().map(p=>`<option value="${esc(p.id)}"${p.id===val?' selected':''}>${esc(p.nombre||'Sin nombre')}${sigOk(p.firma)?'':' (sin firma)'}</option>`).join('')}</select></label>`;
function firmaEmpresaHTML(pid,txt){
  const p=persona(pid);
  return `${p&&sigOk(p.firma)?`<img class="sgi" src="${esc(p.firma.img)}" alt="Firma">`:''}<span class="l">${txt}${p?' · '+esc(p.nombre):' (nombre y firma)'}</span>`;
}
const nEtq=it=>(it.ap.etiq===undefined||it.ap.etiq===null||it.ap.etiq==='')?2:(parseInt(it.ap.etiq)||0);
const sigOk=f=>!!(f&&typeof f.img==='string'&&f.img.startsWith('data:image/png;base64,'));
const fdt=iso=>{const d=new Date(iso);return isNaN(d)?'':pad(d.getDate())+'/'+pad(d.getMonth()+1)+'/'+d.getFullYear()+' '+pad(d.getHours())+':'+pad(d.getMinutes())};

/* ---------- vistas ---------- */
let garDraft=null,view='list',cur=null,q='',fEst='abiertos',helpSec='',rEst='todos',rQ='',rMes='';
function go(v,id){if(v==='cartel'&&view!=='cartel'){CART=null;cartPub=null}view=v;cur=id||null;document.querySelectorAll('nav button').forEach(b=>b.classList.toggle('on',b.dataset.v===v||(v==='cartel'&&b.dataset.v==='control')||(v==='edit'&&b.dataset.v==='new'&&!id)));render();scrollTo(0,0)}
function render(){setTimeout(pendPintarN,0);{const vr=document.getElementById("ver");if(vr&&!vr.textContent)vr.textContent=APP_VER}
  const m=$('#main');
  if(view==='list')m.innerHTML=vList();
  else if(view==='new'||view==='edit')m.innerHTML=vForm(view==='edit'?DB.items.find(i=>i.id===cur):null);
  else if(view==='ficha'){m.innerHTML=vFicha(DB.items.find(i=>i.id===cur));if(cloudOn()&&cur)loadFotos(cur)}
  else if(view==='cfg')m.innerHTML=vCfg();
  else if(view==='caja')m.innerHTML=vCaja();
  else if(view==='reg')m.innerHTML=vReg();
  else if(view==='board')m.innerHTML=vBoard();
  else if(view==='cartel'){m.innerHTML='<div class="bar" style="margin-bottom:8px"><button class="btn" data-go="control">← Panel de control</button></div>'+vCartel();cartIniciar()}
  else if(view==='control')m.innerHTML=vControl();
  else if(view==='usados')m.innerHTML=vUsados();
  else if(view==='almacen')m.innerHTML=vAlmacen();
  else if(view==='tecnicos')m.innerHTML=vTecnicos();
  else if(view==='gastos')m.innerHTML=vGastos();
  else if(view==='recog')m.innerHTML=vRecogidas();
  else if(view==='hist')m.innerHTML=vHist();
  else if(view==='datos')m.innerHTML=typeof vDatos==='function'?vDatos():'';
  else if(view==='gasto'){m.innerHTML=vGasto();gAviso();gDocsPintar()}
  else if(view==='usadoNuevo')m.innerHTML=vUsadoNuevo();
  else if(view==='usado'){m.innerHTML=vUsado();uAvisoVenta(USD().find(x=>x.id===curU))}
  else if(view==='help'){m.innerHTML=vHelp();if(helpSec){const d=document.getElementById('h-'+helpSec);if(d){d.open=true;setTimeout(()=>d.scrollIntoView({block:'start'}),30)}}}
  if(view==='new'||view==='edit')revNote();
  m.style.maxWidth=view==='board'?'none':view==='reg'?'1500px':'';m.style.paddingBottom=view==='board'?'8px':'';
  setTimeout(pintarFlecha,60);
}

/* ---------- plazo legal del presupuesto (5 días hábiles) ---------- */
function pascua(y){const a=y%19,b=Math.floor(y/100),c=y%100,d=Math.floor(b/4),e=b%4,f=Math.floor((b+8)/25),g=Math.floor((b-f+1)/3),h=(19*a+b-d-g+15)%30,i=Math.floor(c/4),k=c%4,l=(32+2*e+2*i-h-k)%7,m=Math.floor((a+11*h+22*l)/451),mo=Math.floor((h+l-7*m+114)/31),da=((h+l-7*m+114)%31)+1;return new Date(y,mo-1,da)}
const festCache={},FEST_DEF='19/03, 24/06, 22/01',festLoc=()=>DB.cfg.festivos??FEST_DEF;
function festivos(y){if(festCache[y])return festCache[y];
  const f=new Set(['01-01','01-06','05-01','08-15','10-09','10-12','11-01','12-06','12-08','12-25'].map(x=>y+'-'+x));
  const ps=pascua(y),ds=d=>d.getFullYear()+'-'+pad(d.getMonth()+1)+'-'+pad(d.getDate());
  const vs=new Date(ps);vs.setDate(ps.getDate()-2);f.add(ds(vs));const lp=new Date(ps);lp.setDate(ps.getDate()+1);f.add(ds(lp));
  for(const x of festLoc().split(/[\s,;]+/)){const m=x.match(/^(\d{1,2})\/(\d{1,2})$/);if(m)f.add(y+'-'+pad(+m[2])+'-'+pad(+m[1]))}
  return festCache[y]=f}
const habil=s=>{const d=pd(s),w=d.getDay();return w>0&&w<6&&!festivos(d.getFullYear()).has(s)};
function addHab(s,n){let d=s;while(n>0){d=addD(d,1);if(habil(d))n--}return d}
const PRESU_VALIDEZ=30;
/* v53: plazo para contestar al presupuesto y llamada de seguimiento */
const MARCA_SAT=()=>DB.cfg.empresa.marca||'MASMASTERS Servicio Técnico';
function envio1(it){const e=(it.presu?.envios||[])[0];return e?.f?String(e.f).slice(0,10):''}
function envioUlt(it){const e=(it.presu?.envios||[]).at(-1);return e?.f?String(e.f).slice(0,10):''}
function respHasta(it){let d=addD(envio1(it)||today(),num(DB.cfg.plazoResp)||5);while(!habil(d))d=addD(d,1);return d}
function llamarSinResp(it){const u=envioUlt(it);return u?addHab(u,2):''}
function fotosDe(it){return (cloudOn()?(FOTOS[it.id]||[]).map(f=>f.data):(it.fotos||[])).filter(Boolean)}
function fotosMarcadas(it){const all=fotosDe(it),m=[...document.querySelectorAll('.fsel:checked')].map(x=>+x.dataset.fsel).filter(i=>all[i]);return m.length?m.map(i=>all[i]):all}
function nombrePila(it){const w=String(it.cli?.nombre||'').trim().split(/\s+/)[0]||'';return w?w.charAt(0).toUpperCase()+w.slice(1).toLowerCase():''}
const piensa=it=>it.acept?.estado==='piensa'&&!it.fRep&&!it.fEntrega;
function habilesEntre(a,b){let n=0,d=a;while(d<b){d=addD(d,1);if(habil(d))n++}return n}
function plazoPresu(it){ // null: no aplica · {usados, nivel:'ok'|'pronto'|'vencido'}
  if(!it.op?.presu||it.garantia||it.fEntrega||it.fAviso)return null;
  if((it.presu?.envios||[]).length||it.acept?.estado==='si'||it.acept?.estado==='no')return null;
  const u=habilesEntre(it.fRec||today(),today());
  return{usados:u,nivel:u>=5?'vencido':u>=3?'pronto':'ok'};
}
const plazoTxt=p=>p.nivel==='vencido'?'Presupuesto: plazo legal superado ('+p.usados+' días hábiles)':'Presupuesto: '+p.usados+' de 5 días hábiles';
/* ---------- copias de seguridad ---------- */
let copiaDir=null,copiando=false;
const copiaDias=()=>{const u=DB.cfg.ultimaCopia;return u?diffD(u,today()):null};
const copiaAqui=()=>!SB||('showDirectoryPicker' in window);
async function copiaFotos(){
  if(!SB)return null;
  const out=[];for(let i=0;;i+=40){const{data,error}=await SB.from('sat_fotos').select('item_id,data,created_at').order('created_at',{ascending:true}).range(i,i+39);if(error)throw error;out.push(...data);if(data.length<40)break}
  return out;
}
async function hacerCopia(manual){
  if(copiando)return;copiando=true;
  try{
    if(manual)toast('Preparando la copia…');
    const fotos=await copiaFotos();
    const d=structuredClone(DB);d.cfg.ultimaCopia=today();if(fotos)d.fotosNube=fotos;
    const txt=JSON.stringify(d),name='eldomtecs-sat-copia-'+today()+'.json';
    let ok=false;
    if(copiaDir){
      let pm=await copiaDir.queryPermission({mode:'readwrite'});
      if(pm!=='granted'&&manual)pm=await copiaDir.requestPermission({mode:'readwrite'});
      if(pm==='granted'){
        const fh=await copiaDir.getFileHandle(name,{create:true}),w=await fh.createWritable();await w.write(txt);await w.close();ok=true;
        const viejas=[];for await(const [n] of copiaDir.entries())if(/^eldomtecs-sat-copia-\d{4}-\d\d-\d\d\.json$/.test(n))viejas.push(n);
        viejas.sort();for(const n of viejas.slice(0,-(num(DB.cfg.copiasGuardar)||8)))try{await copiaDir.removeEntry(n)}catch(e){}
      }else if(!manual){copiando=false;return false}
    }
    if(!ok){const b=new Blob([txt],{type:'application/json'}),l=document.createElement('a');l.href=URL.createObjectURL(b);l.download=name;document.body.appendChild(l);l.click();l.remove()}
    DB.cfg.ultimaCopia=today();if(SB)st().cfgDirty=true;await save();
    toast(ok?'Copia guardada en la carpeta «'+copiaDir.name+'»'+(fotos?' ('+fotos.length+' fotos)':''):'Copia descargada'+(fotos?' ('+fotos.length+' fotos)':''));
    render();return true;
  }catch(e){console.log(e);toast('No se pudo hacer la copia: '+(e.message||e));return false}
  finally{copiando=false}
}
async function copiaAuto(){
  try{copiaDir=(await idbGet('copiaDir'))||null}catch(e){}
  if(!copiaDir)return;if(SB)try{await sync()}catch(e){}
  const d=copiaDias();
  if(d===null||d>=7)await hacerCopia(false);
}
function avisoCopia(){
  if(!copiaAqui())return'';const d=copiaDias();if(d!==null&&d<7)return'';
  return `<div class="card warnc"><b>⚠ ${d===null?'Aún no hay ninguna copia de seguridad completa.':'La última copia de seguridad es de hace '+d+' días.'}</b>
    <div class="note" style="margin:4px 0 8px">${copiaDir?'Pulsa el botón para guardarla en la carpeta «'+esc(copiaDir.name)+'».':'Se descargará un archivo con todas las entradas'+(SB?' y fotos':'')+'. En Ajustes puedes elegir una carpeta para que se haga sola cada semana.'}</div>
    <button class="btn p" data-act="copiaYa">💾 Hacer copia ahora</button></div>`;
}
function avisoRetrasos(){
  const L=DB.items.filter(msVer).map(i=>[i,retraso(i)]).filter(([,r])=>r&&!r.pz&&(r.llamar||r.nivel!=='ok'));if(!L.length)return'';
  const v=L.filter(([,r])=>r.nivel==='vencido'),pr=L.filter(([,r])=>r.nivel==='pronto'),ll=L.filter(([,r])=>r.llamar);
  const lk=A=>A.map(([i,r])=>`<a href="#" data-goto="${i.id}">${esc(i.code)}</a> (${r.dias} d.${r.estado?' · '+ESTN[r.estado].toLowerCase():''})`).join(' · ');
  return `<div class="card ${v.length?'warnc':'ambc'}">${v.length?`<b>⛔ ${v.length} aparato${v.length>1?'s':''} con retraso injustificado (más de ${RET_DIAS} días laborables)</b><div class="note" style="margin:2px 0 6px">${lk(v)}</div>`:''}
    ${pr.length?`<b>⏳ Se acercan a ${RET_DIAS} días</b><div class="note" style="margin:2px 0 6px">${lk(pr)}</div>`:''}
    ${ll.length?`<b>📞 Llamar al cliente (presupuesto sin respuesta)</b><div class="note" style="margin-top:2px">${lk(ll)}</div>`:''}
    <div class="note" style="margin-top:4px">Si un aparato espera piezas, márcalo en su ficha (Seguimiento → «Esperando piezas») y deja de contar.</div></div>`;
}
function avisoPlazos(){
  const L=DB.items.filter(msVer).map(i=>[i,plazoPresu(i)]).filter(([,p])=>p&&p.nivel!=='ok');if(!L.length)return'';
  const v=L.filter(([,p])=>p.nivel==='vencido').length;
  return `<div class="card ${v?'warnc':'ambc'}"><b>${v?'⛔ '+v+' presupuesto'+(v>1?'s':'')+' fuera del plazo legal de 5 días hábiles':'⏳ Presupuestos que vencen pronto'}</b>
    <div class="note" style="margin-top:4px">${L.map(([i,p])=>`<a href="#" data-goto="${i.id}">${esc(i.code)}</a> (${p.usados} d.)`).join(' · ')}</div></div>`;
}
const apTxt=a=>[a.tipo,nrm(a.marca)===nrm(a.tipo)?'':a.marca,a.modelo].filter(Boolean).join(' ');
/* ================= SIGUIENTE PASO ================= */
function pasoSiguiente(it){
  if(!it)return null;
  const p=it.presu||{lineas:[]},sent=(p.envios||[]).length,ac=it.acept?.estado,sinP=!it.op?.presu;
  if(it.op?.recPend&&!it.fEntrega)return{col:'tra',k:'recog',sel:'button[data-act=recogido]',txt:'Ve a recoger el aparato a casa del cliente y pulsa «Recogido ✔»'};
  if(it.salida&&!it.fEntrega)return salPaso(it);
  if(garCubre(it)==='si'&&!it.fRep&&!it.fAviso&&!it.fEntrega)return{col:'rep',k:'rep',sel:'button[data-act=repHoy]',txt:'Garantía cubierta: repara y pulsa «Reparado hoy»'};
  if(!sinP&&!sent&&ac!=='si'&&ac!=='no'){
    if(!(p.lineas||[]).length||!p.fecha)return{col:'pre',k:'pre1',sel:'button[data-add=mo]',txt:'Prepara el presupuesto: añade mano de obra y repuestos (o una plantilla) y pulsa «Guardar presupuesto»'};
    return{col:'pre',k:'pre2',sel:'button[data-act=pWa]',txt:'Envía el presupuesto al cliente'};
  }
  if(!sinP&&sent&&ac!=='si'&&ac!=='no')return{col:'esp',k:'esp',sel:'#ac_estado',txt:'Anota la respuesta del cliente (Aceptado o Rechazado) y pulsa «Guardar seguimiento»'};
  if((ac==='si'||sinP)&&!it.fRep&&!it.fAviso&&!it.fEntrega){
    if(it.piezas?.on)return{col:'rep',k:'pz',sel:'#pz_on',txt:'Esperando piezas: cuando lleguen, desmarca la casilla y repara'};
    return{col:'rep',k:'rep',sel:'button[data-act=repHoy]',txt:'Repara el aparato y pulsa «Reparado hoy»'};
  }
  if(!it.fEntrega&&it.op?.trVuelta&&(it.web||it.envio))return envPaso(it);
  if(!it.fAviso&&!it.fEntrega)return{col:'avi',k:'avi',sel:'button[data-act=avisoWa]',txt:'Avisa al cliente de que puede pasar a recogerlo'};
  if(!it.fEntrega&&it.op?.trVuelta&&it.fAviso)return{col:'tra',k:'entr',sel:'button[data-act=entregarFac]',txt:'Lleva el aparato a casa del cliente y pulsa «Entregar y facturar»'};
  if(!it.fEntrega)return{col:'rec',k:'rec',sel:'button[data-act=entregarFac]',txt:'Cuando venga el cliente: «Entregar y facturar»'};
  if(!facActiva(it)&&facLineas(it,true).length&&(today()>=facInicio()||diosOn()))return{col:'',k:'fac',sel:'button[data-act=facEmitir]',txt:'Falta la factura: revisa los datos y pulsa «Emitir factura»'};
  return{col:'',k:'fin',sel:null,txt:'Todo hecho con este aparato ✓'};
}
let NEXT=null;
function quitarFlecha(){document.querySelectorAll('.flecha').forEach(x=>x.remove());document.querySelectorAll('.objetivo').forEach(x=>x.classList.remove('objetivo'));$('#nextBtn')?.classList.remove('on')}
function pararPaso(msg){NEXT=null;quitarFlecha();if(msg)toast(msg)}
function pintarFlecha(){
  quitarFlecha();
  if(!NEXT)return;
  if(Date.now()>NEXT.until){pararPaso();return}
  if(view!=='ficha'||cur!==NEXT.id)return;
  const it=DB.items.find(i=>i.id===NEXT.id),st=pasoSiguiente(it);
  if(!st||st.k!==NEXT.k){pararPaso('✓ Paso hecho. Pulsa «Siguiente paso» para ver el próximo.');return}
  $('#nextBtn')?.classList.add('on');
  const el=st.sel&&document.querySelector(st.sel);
  if(!el){toast(st.txt);return}
  el.classList.add('objetivo');
  const r=el.getBoundingClientRect(),f=document.createElement('div');f.className='flecha';
  f.innerHTML=`<b>${esc(st.txt)}</b><span>⬇</span>`;document.body.appendChild(f);
  const top=r.top+scrollY-f.offsetHeight-4,left=Math.max(6,Math.min(r.left+scrollX,scrollX+innerWidth-f.offsetWidth-6));
  f.style.top=Math.max(scrollY+4,top)+'px';f.style.left=left+'px';
  if(NEXT.scroll){NEXT.scroll=false;el.scrollIntoView({block:'center',behavior:'smooth'});setTimeout(pintarFlecha,450)}
}
addEventListener('resize',()=>{if(NEXT)pintarFlecha()});
function urgentes(){
  const L=DB.items.filter(i=>!i.fEntrega&&!i.deleted&&msVer(i));
  const pr=i=>{const r=typeof retraso==='function'?retraso(i):null,pz=plazoPresu(i);return(r&&r.nivel==='vencido'?0:pz&&pz.nivel==='vencido'?1:r&&r.nivel==='pronto'?2:pz&&pz.nivel==='pronto'?3:4)};
  return L.map(i=>[i,pr(i),pasoSiguiente(i)]).filter(x=>x[2]&&x[2].k!=='fin'&&x[2].k!=='esp').sort((a,b)=>a[1]-b[1]||(a[0].fRec||'').localeCompare(b[0].fRec||''));
}
function siguientePaso(){
  if(NEXT){pararPaso('Siguiente paso desactivado');return}
  let id=view==='ficha'?cur:null;
  if(!id){const u=urgentes();if(!u.length){toast('No hay nada pendiente en el taller ✓');return}id=u[0][0].id;}
  const it=DB.items.find(i=>i.id===id),st=pasoSiguiente(it);
  if(!st){return}
  if(st.k==='fin'){toast(st.txt);return}
  NEXT={id,k:st.k,until:Date.now()+10*60000,scroll:true};
  if(view!=='ficha'||cur!==id)go('ficha',id);else pintarFlecha();
}

/* ================= TABLERO ================= */
const COLS=[['tra','🚚 Recogidas y entregas'],['pre','Por presupuestar'],['esp','Esperando respuesta'],['rep','Por reparar'],['avi','Por avisar'],['rec','Por recoger']];
function vBoard(){
  const G={};for(const[k]of COLS)G[k]=[];
  for(const it of DB.items){if(it.fEntrega||!msVer(it))continue;const st=pasoSiguiente(it);if(st&&G[st.col])G[st.col].push(it)}
  const card=it=>{const r=typeof retraso==='function'?retraso(it):null,pz=plazoPresu(it),a=almacenaje(it);
    const warn=r&&r.nivel!=='ok'?(r.nivel==='vencido'?'⛔ ':'⏳ ')+r.dias+' días':pz&&pz.nivel!=='ok'?(pz.nivel==='vencido'?'⛔ ':'⏳ ')+'presupuesto '+pz.usados+'/5':'';
    return `<div class="bc" data-open="${it.id}" style="border-left-color:${REGC[regEstado(it)]}"><b>${esc(it.code)}</b>${piensa(it)?` <span class="note" title="Se lo está pensando">🤔 ${fd(it.acept.llamar)}</span>`:''}${it.piezas?.on?' 📦':''}${it.firmaPend?' ✍':''}${it.op?.trIda||it.op?.trVuelta?' 🚚':''}${(it.op?.recPend||(it.op?.trVuelta&&it.fAviso&&!it.fEntrega))&&it.op?.trFecha?' <span class="note">'+fd(it.op.trFecha)+'</span>':''}<br>${it.op?.recPend||(it.op?.trVuelta&&it.fAviso&&!it.fEntrega)?'<span class="note">'+esc([it.cli.dom,it.cli.cp].filter(Boolean).join(', '))+(it.cli.tel?' · '+esc(it.cli.tel):'')+'</span><br>':''}${esc(it.cli.nombre||'—')}<br><span class="note">${esc(apTxt(it.ap))}${warn?' · <b style="color:var(--warn)">'+warn+'</b>':''}${a.importe>0?' · almacenaje '+eur(a.importe):''}</span></div>`};
  return `<h2>Tablero del taller<button class="hl" data-help="tablero" aria-label="Ayuda">?</button></h2>
  <div class="board">${COLS.map(([k,t])=>`<div class="col${G[k].length?'':' vacia'}"><h3><span>${t}</span><span class="note">${G[k].length}</span></h3><div class="cards">${G[k].sort((a,b)=>(a.fRec||'').localeCompare(b.fRec||'')).map(card).join('')||'<p class="note" style="margin:4px">—</p>'}</div></div>`).join('')}</div>`;
}

/* ================= v46: CAJA DEL DÍA ================= */
let cajaDia=null;
function cajaMovs(d){const M=[];
  for(const it of DB.items){if(it.deleted)continue;
    if((it.web?.fPago||it.fRec)===d&&num(it.op?.rev)>0&&it.op?.revPago&&it.op.revPago!=='no')M.push({t:(it.web?'Recogida web pagada · ':'Revisión a cuenta · ')+it.code,pago:/tarj/i.test(it.op.revPago)?'Tarjeta':/trans/i.test(it.op.revPago)?'Transferencia':'Efectivo',imp:r2(num(it.op.rev)+webIda(it)),id:it.id});
    for(const c of it.cobros||[])if(c.fecha===d)M.push({t:'Pago web antes del envío · '+it.code,pago:c.medio==='transferencia'?'Transferencia':'Tarjeta',imp:num(c.importe),id:it.id});
    if(it.envio?.transf?.fecha===d)M.push({t:'Transferencia antes del envío · '+it.code,pago:'Transferencia',imp:num(it.envio.transf.importe),id:it.id});
    for(const f of it.facturas||[])if(f.fecha===d&&f.num&&f.pago!==ENV_PAGO)M.push({t:'Factura '+f.num+' · '+(f.cliente?.nombre||it.cli?.nombre||''),pago:f.pago||'Efectivo',imp:f.pagar!=null&&f.pagar!==''?num(f.pagar):r2(num(f.total)-num(f.cuenta||0)),id:it.id})}
  for(const w of DB.recog||[])if(!w.itemId&&!w.anulada&&w.fPago===d)M.push({t:'Recogida web pagada · pedido '+w.pedido,pago:/trans/i.test(w.medio)?'Transferencia':'Tarjeta',imp:r2(num(w.rev)+num(w.ida))});
  if(typeof USD==='function')for(const u of USD()){
    for(const f of u.facturas||[])if(f.fecha===d&&f.num)M.push({t:'Venta usado '+f.num,pago:f.pago||'Efectivo',imp:num(f.total)});
    if(u.compra?.fecha===d&&num(u.compra.precio)>0)M.push({t:'Compra de usado',pago:u.compra.pago||'Efectivo',imp:-num(u.compra.precio)})}
  return M}
function vCaja(){const d=cajaDia||today(),M=cajaMovs(d),T={};for(const m of M)T[m.pago]=r2((T[m.pago]||0)+m.imp);
  const c=(DB.cfg.cierres||[]).find(x=>x.fecha===d),ef=T.Efectivo||0,fondo=c?c.fondo:num(DB.cfg.fondoCaja||0);
  return `<h2>Caja del día</h2><div class="card"><div class="grid">${F('cj_dia','Día',d,'type="date"')}</div>
  <p class="note">Suma de lo cobrado ese día: revisiones a cuenta, facturas del taller, ventas de usados y pagos de compras de usados. De cada factura cuenta lo que se cobra ese día: si ya se cobró la revisión a cuenta, se resta.</p>
  <table class="tbl" style="width:100%"><tr><th>Movimiento</th><th>Pago</th><th class="n">Importe</th></tr>${M.map(m=>`<tr><td>${m.id?`<a href="#" data-open="${m.id}">${esc(m.t)}</a>`:esc(m.t)}</td><td>${esc(m.pago)}</td><td class="n">${eur(m.imp)}</td></tr>`).join('')||'<tr><td colspan="3" class="note">Sin movimientos ese día.</td></tr>'}</table>
  <div style="display:flex;gap:16px;flex-wrap:wrap;margin-top:10px">${['Efectivo','Tarjeta','Transferencia'].map(k=>`<div><span class="note">${k}</span><br><b style="font-size:1.2em">${eur(T[k]||0)}</b></div>`).join('')}<div><span class="note">Total</span><br><b style="font-size:1.2em">${eur(Object.values(T).reduce((a,b)=>a+b,0))}</b></div></div></div>
  <div class="card"><h3>Cierre de caja</h3>${c?`<p>✔ Cerrada por ${esc(c.por||'—')} · contado ${eur(c.contado)} · diferencia <b style="color:${Math.abs(c.dif)<0.01?'#137333':'#b42318'}">${eur(c.dif)}</b>${c.nota?' · '+esc(c.nota):''}</p>`:''}
  <div class="grid">${F('cj_fondo','Fondo de caja al empezar (€)',fondo,'inputmode="decimal"')}${F('cj_cont','Efectivo contado al cerrar (€)',c?c.contado:'','inputmode="decimal"')}${F('cj_nota','Nota',c?.nota||'','w2')}</div>
  <p class="note">Debería haber: fondo + efectivo del día = <b id="cj_deb">${eur(r2(fondo+ef))}</b></p>
  <div class="bar"><button class="btn p" data-cj="cerrar">${c?'Volver a cerrar':'Cerrar caja'}</button><button class="btn" data-cj="pdf">🖨 Imprimir / PDF</button></div></div>`}
function cajaDoc(d){const M=cajaMovs(d),T={};for(const m of M)T[m.pago]=r2((T[m.pago]||0)+m.imp);const c=(DB.cfg.cierres||[]).find(x=>x.fecha===d),e=DB.cfg.empresa;
  return{css:'.doc{font:10pt Arial,sans-serif}.doc table{width:100%;border-collapse:collapse}.doc td,.doc th{border-bottom:1px solid #ccc;padding:3px;text-align:left}.doc .n{text-align:right}',
   pages:[`<div class="page" style="padding:15mm"><h2 style="margin:0">Caja del ${fd(d)}</h2><p>${esc(e.nombre)} · ${esc(e.cif)}</p><table><tr><th>Movimiento</th><th>Pago</th><th class="n">Importe</th></tr>${M.map(m=>`<tr><td>${esc(m.t)}</td><td>${esc(m.pago)}</td><td class="n">${eur(m.imp)}</td></tr>`).join('')}</table>
   <p>${['Efectivo','Tarjeta','Transferencia'].map(k=>k+': <b>'+eur(T[k]||0)+'</b>').join(' · ')}</p>${c?`<p>Fondo ${eur(c.fondo)} · contado ${eur(c.contado)} · diferencia <b>${eur(c.dif)}</b> · cerrada por ${esc(c.por||'—')}${c.nota?' · '+esc(c.nota):''}</p>`:'<p>Caja sin cerrar.</p>'}</div>`]}}
document.addEventListener('change',e=>{if(e.target.id==='cj_dia'&&view==='caja'){cajaDia=e.target.value||today();render()}});
document.addEventListener('input',e=>{if(view==='caja'&&['cj_fondo','cj_cont'].includes(e.target.id)){const d=cajaDia||today(),ef=cajaMovs(d).filter(m=>m.pago==='Efectivo').reduce((a,m)=>a+m.imp,0);const el=$('#cj_deb');if(el)el.textContent=eur(r2(num(V('cj_fondo'))+ef))}});
document.addEventListener('click',async e=>{const b=e.target.closest('[data-cj]');if(!b||view!=='caja')return;const d=cajaDia||today();
  if(b.dataset.cj==='pdf'){verDoc(cajaDoc(d),'Caja '+d+'.pdf','Caja del '+fd(d));return}
  if(V('cj_cont').trim()===''){toast('Escribe el efectivo contado');$('#cj_cont').focus();return}
  const ef=cajaMovs(d).filter(m=>m.pago==='Efectivo').reduce((a,m)=>a+m.imp,0),fondo=num(V('cj_fondo')),contado=num(V('cj_cont')),dif=r2(contado-fondo-ef);
  const L=(DB.cfg.cierres||(DB.cfg.cierres=[])).filter(x=>x.fecha!==d);L.push({fecha:d,fondo,contado,dif,nota:V('cj_nota').trim(),por:persona(yoValido?.())?.nombre||'',t:new Date().toISOString()});
  DB.cfg.cierres=L.slice(-400);DB.cfg.fondoCaja=fondo;if(SB)st().cfgDirty=true;await save();render();toast(Math.abs(dif)<0.01?'Caja cerrada: cuadra ✓':'Caja cerrada con diferencia de '+eur(dif))});

/* ================= v46: PANEL «PENDIENTE» ================= */
function pendGrupos(){
  const V2=DB.items.filter(i=>!i.deleted&&!i.fEntrega&&msVer(i)),G=[],add=(k,t,L)=>{if(L.length)G.push({k,t,L})};
  const ps=new Map(V2.map(i=>[i.id,pasoSiguiente(i)]));
  const cad=i=>i.presu?.fecha&&diffD(i.presu.fecha,today())>PRESU_VALIDEZ?' · ⚠ presupuesto caducado ('+PRESU_VALIDEZ+' días)':'';
  add('llam','📞 Llamar hoy',[...V2.filter(i=>piensa(i)&&i.acept.llamar&&i.acept.llamar<=today()).map(i=>[i.acept.llamar,i,'Se lo está pensando'+(i.acept.llamar<today()?' · tocaba el '+fd(i.acept.llamar):'')]),
    ...V2.filter(i=>!piensa(i)&&ps.get(i.id)?.col==='esp'&&llamarSinResp(i)&&llamarSinResp(i)<=today()).map(i=>[llamarSinResp(i),i,'Sin respuesta al presupuesto · enviado el '+fd(envioUlt(i))+(respHasta(i)<today()?' · ⛔ el plazo acabó el '+fd(respHasta(i)):' · plazo hasta el '+fd(respHasta(i)))])]
    .sort((a,b)=>a[0].localeCompare(b[0])).map(([,i,t])=>[i,t+(i.cli.tel?' · '+i.cli.tel:'')+cad(i)]));
  add('atr','🔴 Atrasadas',V2.map(i=>[i,typeof retraso==='function'?retraso(i):null]).filter(([,r])=>r&&!r.pz&&r.nivel&&r.nivel!=='ok').sort((a,b)=>b[1].dias-a[1].dias).map(([i,r])=>[i,(r.nivel==='vencido'?'⛔ ':'⏳ ')+r.dias+' días en el taller']));
  add('tra','🚚 Recogidas y entregas',V2.filter(i=>ps.get(i.id)?.col==='tra').sort((a,b)=>(a.op?.trFecha||'9').localeCompare(b.op?.trFecha||'9')).map(i=>[i,(ps.get(i.id).k==='recog'?'Recoger':'Entregar')+(i.op?.trFecha?' el '+fd(i.op.trFecha):'')+' · '+(i.cli.dom||'')]));
  {const w=rcAbiertas();if(w.length)G.push({k:'web',t:'🚚 Recogidas de la web',L:w.map(x=>[null,`${x.cli.nombre} · Thermomix ${x.modelo} · ${RC_EST[rcEstado(x)]}${x.fPrev&&!x.fRecog?' para el '+fd(x.fPrev):''}`])})}
  add('rep','🔧 Por reparar',V2.filter(i=>ps.get(i.id)?.k==='rep').map(i=>[i,'Aceptado'+(i.acept?.fecha?' el '+fd(i.acept.fecha):'')]));
  add('pz','📦 Esperando piezas',V2.filter(i=>ps.get(i.id)?.k==='pz').map(i=>[i,(i.piezas?.nota||'pieza')+' · desde '+fd(i.piezas?.desde)]));
  add('esp','💬 Presupuestos sin respuesta',V2.filter(i=>ps.get(i.id)?.col==='esp').map(i=>{const e=(i.presu?.envios||[]).at(-1);return[i,(piensa(i)?'🤔 Se lo piensa, llamar el '+fd(i.acept.llamar)+' · ':'')+'Enviado '+(e?.f?('hace '+diffD(String(e.f).slice(0,10),today())+' días'):'')+cad(i)]}));
  add('pre','📝 Por presupuestar',V2.filter(i=>ps.get(i.id)?.col==='pre').map(i=>{const pz=plazoPresu(i);return[i,pz&&pz.nivel!=='ok'?(pz.nivel==='vencido'?'⛔ ':'⏳ ')+'plazo '+pz.usados+'/5':'Recibido el '+fd(i.fRec)]}));
  add('avi','📣 Reparados sin avisar',V2.filter(i=>ps.get(i.id)?.col==='avi').map(i=>[i,'Reparado el '+fd(i.fRep)]));
  add('rec','🏠 Avisados sin recoger',V2.filter(i=>ps.get(i.id)?.col==='rec').map(i=>{const a=almacenaje(i),r=recSig(i),u=(i.recAvisos||[]).at(-1);return[i,(a.dias?'Almacenaje: '+a.dias+' días · '+eur(a.importe):'Avisado el '+fd(i.fAviso)+(a.faltan!=null&&a.faltan<=5?' · almacenaje en '+a.faltan+' días':''))+(u?' · '+(u.t==='recogFin'?'aviso final':'recordatorio')+' el '+fd(u.f):'')+(r?' · 👉 toca '+r.txt:'')]}));
  if(typeof gPlazo==='function'){const t=today(),y=+t.slice(0,4),m=+t.slice(5,7),q=Math.floor((m-1)/3),pq=q===0?3:q-1,py=q===0?y-1:y,pl=gPlazo(py,pq,'303'),d=diffD(t,pl);
    if(d>=0&&d<=15)G.push({k:'fis',t:'🧾 Impuestos',L:[[null,`${pq+1}.º trimestre ${py}: 303, 115 y 111 hasta el ${fd(pl)} (quedan ${d} días)`]]})}
  return G}
function pendTotal(G){return G.reduce((a,g)=>a+(g.k==='fis'?1:g.L.length),0)}
function pendPintarN(){const n=$('#pendN');if(!n||!DB)return;try{const t=pendTotal(pendGrupos().filter(g=>!['pre'].includes(g.k)));n.textContent=t}catch(e){}}
function pendAbrir(){const G=pendGrupos();document.querySelector('.pend-ov')?.remove();
  const ov=document.createElement('div');ov.className='pend-ov';
  ov.innerHTML=`<div class="pend-sh"><div style="display:flex;align-items:center;gap:8px"><h2 style="margin:0;flex:1">📋 Pendiente</h2><button class="btn" data-pend="hoy">No mostrar hoy</button><button class="btn p" data-pend="luego">Luego</button></div>
  ${G.length?G.map(g=>`<details${['llam','atr','tra','web','fis','rep'].includes(g.k)?' open':''}><summary>${g.t} · ${g.k==='fis'?1:g.L.length}</summary>${g.L.map(([i,txt])=>i?`<a href="#" class="pi" data-popen="${i.id}"><b>${esc(i.code)}</b> · ${esc(i.cli.nombre||'—')} · ${esc(apTxt(i.ap))}<br><span class="note">${esc(txt)}</span></a>`:`<a href="#" class="pi" data-pgo="${g.k==='web'?'recog':'gastos'}"><span>${esc(txt)}</span></a>`).join('')}</details>`).join(''):'<p>No hay nada pendiente ✓</p>'}</div>`;
  document.body.appendChild(ov);
  ov.addEventListener('click',e=>{const a=e.target.closest('[data-popen],[data-pgo],[data-pend]');
    if(e.target===ov){ov.remove();return}if(!a)return;e.preventDefault();
    if(a.dataset.pend==='hoy'){try{localStorage.setItem('pendNo',today())}catch(x){}ov.remove();return}
    if(a.dataset.pend==='luego'){ov.remove();return}
    ov.remove();if(a.dataset.popen)go('ficha',a.dataset.popen);else if(a.dataset.pgo){if(a.dataset.pgo==='gastos'&&typeof gastosAbrir==='function')gastosAbrir();else go(a.dataset.pgo)}})}
function pendAuto(){try{if(!matchMedia('(max-width:700px)').matches)return;if(localStorage.getItem('pendNo')===today())return;
  const u=+localStorage.getItem('pendUlt')||0;if(Date.now()-u<3*3600e3)return;localStorage.setItem('pendUlt',Date.now())}catch(e){return}
  if(pendTotal(pendGrupos())>0)pendAbrir()}
document.addEventListener('click',e=>{if(e.target.closest('#pendBtn'))pendAbrir()});
setInterval(pendPintarN,60000);

/* módulo recogidas → js/mod-recogidas.js */
/* ================= v55: ALMACÉN (cedidos, donados, abandonados, almacenaje) y TÉCNICOS ================= */
function elegirTec(sel){
  const P=personal().filter(x=>x.nombre);if(!P.length)return Promise.resolve(undefined); // sin operarios: no se pregunta
  const yo=sel||YO,ord=[...P].sort((a,b)=>(b.id===yo)-(a.id===yo));
  return elegir('¿Quién ha hecho la reparación?',ord.map(x=>[x.id,'🔧 '+x.nombre,x.id===yo?'p':''])).then(id=>{if(!id)return null;const x=P.find(z=>z.id===id);return x?{id:x.id,nombre:x.nombre}:null});
}
const DESTN={piezas:'🔩 Para piezas',venta:'💶 Reparar y vender (Usados)',reciclaje:'♻️ Reciclaje / punto limpio',devuelto:'↩️ Devuelto al cliente'};
const almCedido=i=>i.salida?.tipo==='renuncia'&&i.salida.fin;
const almAband=i=>i.fAviso&&!i.fEntrega&&!i.salida&&(()=>{const f=(i.recAvisos||[]).find(x=>x.t==='recogFin');return f&&diffD(f.f,today())>FIN_PLAZO})();
function vAlmacen(){
  const V=DB.items.filter(msVer),ced=V.filter(i=>almCedido(i)&&!i.destino),ab=V.filter(i=>almAband(i)&&!i.destino),
    alm=V.filter(i=>i.fAviso&&!i.fEntrega&&!i.salida&&!almAband(i)&&almacenaje(i).importe>0),don=USD().filter(u=>!u.deleted&&u.compra?.donacion&&['stock','piezas'].includes(u.estado)),
    hechos=V.filter(i=>i.destino).sort((a,b)=>b.destino.f.localeCompare(a.destino.f)).slice(0,30);
  const ap=i=>esc([i.ap.tipo,i.ap.marca,i.ap.modelo].filter(Boolean).join(' ').replace(/\b(\w+) \1\b/i,'$1'));
  const btns=(i,dev)=>`<div class="bar" style="margin-top:6px">${Object.entries(DESTN).filter(([k])=>dev||k!=='devuelto').map(([k,v])=>`<button class="btn" data-alm="${k}" data-id="${esc(i.id)}">${v}</button>`).join('')}</div>`;
  const fila=(i,extra,b)=>`<div class="it"><div class="c"><span data-open="${esc(i.id)}" style="cursor:pointer;text-decoration:underline"><b>${esc(i.code)}</b></span><br><span class="note">${fd(i.fRec)}</span></div><div><b>${ap(i)}</b> · ${esc(i.cli.nombre||'')}<br><span class="note">${extra}</span>${b||''}</div></div>`;
  const C=(t,n,body,vacio,nota)=>`<div class="card"><h3 style="margin-top:0">${t} (${n})</h3>${nota?`<p class="note" style="margin-top:0">${nota}</p>`:''}${body||`<p class="note">${vacio}</p>`}</div>`;
  return `<h2>📦 Almacén <span class="note" style="font-weight:400">aparatos que se quedan en el taller</span><button class="hl" data-help="almacen" aria-label="Ayuda">?</button></h2>
  ${C('♻️ Cedidos por clientes · falta decidir qué hacer',ced.length,ced.map(i=>fila(i,'Cedido el '+fd(i.salida.fin)+(i.salidaAcep?' · aceptado por escrito ('+(i.salidaAcep.medio==='web'?'web':'firma')+')':''),btns(i,true))).join(''),'No hay aparatos cedidos pendientes.')}
  ${C('⛔ Abandonados',ab.length,ab.map(i=>{const a=almacenaje(i),f=(i.recAvisos||[]).find(x=>x.t==='recogFin');return fila(i,'Avisado el '+fd(i.fAviso)+' · aviso final el '+fd(f.f)+' · almacenaje '+a.dias+' días = <b>'+eur(a.importe)+'</b>',btns(i,true))}).join(''),'Ninguno: un aparato pasa aquí cuando han pasado '+FIN_PLAZO+' días desde el aviso final sin recogerlo.','Antes de reciclar, desmontar o vender un aparato abandonado sin cesión firmada, consúltalo con tu asesor.')}
  ${C('⏳ En almacenaje (avisados sin recoger)',alm.length,alm.map(i=>{const a=almacenaje(i),r=recSig(i);return fila(i,'Avisado el '+fd(i.fAviso)+' · '+a.dias+' días × '+eur(a.rate)+' = <b>'+eur(a.importe)+'</b>'+(r?' · 👉 toca '+r.txt:''))}).join(''),'Ningún aparato está cobrando almacenaje.')}
  ${C('🎁 Donados (registrados en Usados)',don.length,don.map(u=>`<div class="it"><div class="c">${esc(u.compra.num||'')}<br><span class="note">${fd(u.compra.fecha)}</span></div><div><b>${esc(uAp(u))}</b><br><span class="note">Donado por ${esc(u.compra.vend.nombre)} · ${u.estado==='piezas'?'para piezas':'a la venta'}</span></div></div>`).join(''),'No hay aparatos donados en Usados.')}
  ${hechos.length?C('✅ Ya decidido (últimos)',hechos.length,hechos.map(i=>fila(i,DESTN[i.destino.t]+' · '+fd(i.destino.f)+(i.destino.por?' · '+esc(i.destino.por):'')+(i.destino.usado?' · '+esc(i.destino.usado):''),`<div class="bar" style="margin-top:6px"><button class="btn" data-alm="deshacer" data-id="${esc(i.id)}">Deshacer</button></div>`)).join(''),''):''}`;
}
document.addEventListener('click',async ev=>{
  const b=ev.target.closest('[data-alm]');if(!b||view!=='almacen')return;
  const it=DB.items.find(i=>i.id===b.dataset.id);if(!it)return;const k=b.dataset.alm;
  if(k==='deshacer'){if(await confirmar('¿Quitar el destino de '+it.code+'?')){delete it.destino;log(it,'Almacén: destino quitado');await save();render()}return}
  if(k==='devuelto'){if(!(await confirmar('¿El cliente se ha llevado el aparato? Se marcará como entregado hoy.')))return;
    if(it.salida){delete it.salida.fin;}it.fEntrega=today();it.destino={t:k,f:today(),por:quien()||''};log(it,'Almacén: devuelto al cliente');await save();render();return}
  if(k==='venta'){
    if(!diosOn()){toast('Para pasarlo a Usados entra en Modo Dios');return}
    SALCOMPRA=it.id;DONA=true;go('usadoNuevo');const c=it.cli,a=it.salidaAcep;
    const P={uv_nombre:a?.nombre||c.nombre,uv_dni:a?.doc||c.dni,uv_dom:c.dom,uv_cp:c.cp,uv_tel:c.tel,a_tipo:it.ap.tipo,a_marca:it.ap.marca,a_modelo:it.ap.modelo,a_nserie:it.ap.nserie,u_desc:'Cedido por el cliente (entrada '+it.code+')'};
    for(const x in P){const e=$('#'+x);if(e)e.value=P[x]||''}return}
  if(!(await confirmar('¿'+it.code+': '+DESTN[k].replace(/^\S+\s/,'')+'?')))return;
  if(!it.fEntrega)it.fEntrega=today();it.destino={t:k,f:today(),por:quien()||''};log(it,'Almacén: '+DESTN[k]);await save();render();
});
/* informe mensual de técnicos */
let TEC_MES='';
function tecMesDef(){const d=new Date();if(d.getDate()<=7)d.setMonth(d.getMonth()-1);return d.toISOString().slice(0,7)}
function tecDatos(mes){
  const P=personal().filter(x=>x.nombre),M={},k=t=>t?.id||'_';
  const add=(t,c)=>{const id=k(t);(M[id]=M[id]||{nombre:t?.nombre||'Sin apuntar',rep:0,gar:0})[c]++};
  for(const i of DB.items)if(i.fRep&&i.fRep.slice(0,7)===mes)add(i.tec,'rep');
  for(const i of DB.items)if(i.garantia?.code&&i.fRec?.slice(0,7)===mes){const o=DB.items.find(x=>x.code===i.garantia.code);if(o)add(o.tec,'gar')}
  for(const p of P)if(!M[p.id])M[p.id]={nombre:p.nombre,rep:0,gar:0};
  return Object.values(M).sort((a,b)=>b.rep-a.rep);
}
function vTecnicos(){
  const mes=TEC_MES||tecMesDef(),D=tecDatos(mes),mx=Math.max(1,...D.map(x=>x.rep)),mg=Math.max(1,...D.map(x=>x.gar)),nom=new Date(mes+'-01T12:00').toLocaleDateString('es-ES',{month:'long',year:'numeric'});
  const bar=(v,m,c)=>`<div style="display:flex;align-items:center;gap:8px"><div style="flex:1;background:#eef0f2;border-radius:6px;height:22px;overflow:hidden"><div style="width:${v/m*100}%;height:100%;background:${c}"></div></div><b style="min-width:2.5em;text-align:right">${v}</b></div>`;
  return `<div class="bar" style="margin-bottom:8px"><button class="btn" data-go="control">← Panel de control</button></div>
  <h2>📊 Técnicos · ${esc(nom)}<button class="hl" data-help="tecnicos" aria-label="Ayuda">?</button></h2>
  <div class="bar" style="margin-bottom:10px"><label>Mes<input type="month" id="tec_mes" value="${mes}"></label></div>
  <div class="card"><h3 style="margin-top:0">🔧 Reparaciones hechas</h3>${D.map(x=>`<div style="margin:8px 0"><div>${esc(x.nombre)}</div>${bar(x.rep,mx,'#1f6f4a')}</div>`).join('')}</div>
  <div class="card"><h3 style="margin-top:0">↩️ Garantías que vuelven</h3><p class="note" style="margin-top:0">Entradas en garantía de este mes, contadas para el técnico que hizo la reparación original.</p>${D.map(x=>`<div style="margin:8px 0"><div>${esc(x.nombre)}${x.rep?' <span class="note">('+Math.round(x.gar/x.rep*100)+' % de sus reparaciones del mes)</span>':''}</div>${bar(x.gar,mg,'#b4231a')}</div>`).join('')}</div>
  ${D.some(x=>x.nombre==='Sin apuntar'&&x.rep)?'<p class="note">«Sin apuntar»: reparaciones marcadas sin elegir técnico. Ábrelas y pulsa «Apuntar técnico».</p>':''}`;
}
document.addEventListener('change',e=>{if(e.target.id==='tec_mes'&&view==='tecnicos'){TEC_MES=e.target.value;render()}});
/* v55: operario al abrir la app en el ordenador (con contraseña opcional por persona) */
const esMovil=()=>/Android|iPhone|iPad|Mobile/i.test(navigator.userAgent);
function operPintar(){const b=$('#operBtn');if(!b)return;const p=persona(OPER);b.hidden=!p;if(p)$('#operN').textContent=p.nombre}
function pedirClave(msg){return new Promise(ok=>{const d=$('#dlg');d.onclose=null;d.innerHTML=`<p style="margin-top:0;white-space:pre-line">${esc(msg)}</p><input type="password" id="dlg_pw" autocomplete="current-password" style="width:100%;font-size:16px;padding:10px"><div class="bar" style="justify-content:flex-end;margin-top:10px"><button class="btn" value="">Cancelar</button><button class="btn p" value="ok">Aceptar</button></div>`;
  const fin=v=>{d.close();ok(v)};d.querySelectorAll('button').forEach(b=>b.onclick=()=>fin(b.value?$('#dlg_pw').value:null));$('#dlg_pw').onkeydown=e=>{if(e.key==='Enter')fin($('#dlg_pw').value)};d.showModal();setTimeout(()=>$('#dlg_pw').focus(),50)})}
async function claveOk(p,pw){if(!p.pin)return true;if(!pw)return false;try{return await diosDerivar(pw,p.pin.s,p.pin.it)===p.pin.h}catch(e){return false}}
async function operarioElegir(obligado){
  const P=personal().filter(x=>x.nombre);if(!P.length)return;
  for(;;){
    const id=await elegir('¿Quién está usando la app?',P.map(x=>[x.id,'👤 '+x.nombre+(x.pin?' 🔒':''),x.id===OPER?'p':'']));
    if(!id){if(obligado&&!OPER)continue;return}
    const p=P.find(x=>x.id===id);
    if(p.pin){let ok=false;for(let n=0;n<3&&!ok;n++){const pw=await pedirClave((n?'Contraseña incorrecta. ':'')+'Contraseña de '+p.nombre+':');if(pw===null)break;ok=await claveOk(p,pw)}if(!ok){toast('Contraseña no válida');continue}}
    OPER=p.id;if(!esMovil())YO=p.id;operPintar();toast('Hola, '+p.nombre);render();return;
  }
}
function operarioInicio(){if(esMovil()||DB.cfg.pedirOperario===false||!personal().some(x=>x.nombre))return;operarioElegir(true)}
document.addEventListener('click',e=>{if(e.target.closest('#operBtn'))operarioElegir(false)});
async function operClave(id){const p=persona(id);if(!p)return;
  if(p.pin){const r=await elegir('Contraseña de '+p.nombre,[['cambiar','Cambiar la contraseña','p'],['quitar','Quitar la contraseña']]);if(!r)return;
    const v=await pedirClave('Contraseña actual de '+p.nombre+':');if(v===null)return;if(!(await claveOk(p,v))){toast('Contraseña incorrecta');return}
    if(r==='quitar'){delete p.pin;if(SB)st().cfgDirty=true;await save();render();toast('Contraseña quitada');return}}
  const a=await pedirClave('Nueva contraseña para '+p.nombre+' (mínimo 4 caracteres):');if(a===null)return;if(a.length<4){toast('Mínimo 4 caracteres');return}
  const b=await pedirClave('Repite la contraseña:');if(b!==a){toast('No coinciden');return}
  p.pin=await diosNuevo(a);if(SB)st().cfgDirty=true;await save();render();toast('Contraseña guardada: se pedirá al elegir a '+p.nombre);
}
document.addEventListener('click',e=>{const b=e.target.closest('[data-pclave]');if(b)operClave(b.dataset.pclave)});
document.addEventListener('change',async e=>{if(e.target.id==='pedirOper'){DB.cfg.pedirOperario=e.target.checked;if(SB)st().cfgDirty=true;await save();toast(e.target.checked?'Se preguntará el operario al abrir':'Ya no se preguntará el operario')}});
/* ================= MODO DIOS ================= */
let DIOS_UNTIL=0;
const diosOn=()=>Date.now()<DIOS_UNTIL;
/* v44: contraseña del Modo Dios con PBKDF2 (310.000 vueltas, sal aleatoria). La antigua (SHA-256) se convierte sola al usarla. */
async function diosDerivar(pw,s,it){const k=await crypto.subtle.importKey('raw',new TextEncoder().encode(pw),'PBKDF2',false,['deriveBits']);
  const b=await crypto.subtle.deriveBits({name:'PBKDF2',hash:'SHA-256',salt:Uint8Array.from(atob(s),c=>c.charCodeAt(0)),iterations:it},k,256);return btoa(String.fromCharCode(...new Uint8Array(b)))}
async function diosNuevo(pw){const s=btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(16)))),it=310000;return{s,it,h:await diosDerivar(pw,s,it)}}
const diosPuesta=()=>!!(DB.cfg.dios2||(DB.cfg.diosHash&&DB.cfg.diosHash!=='migrado'));
let diosFallos={n:0,t:0};
async function diosComprobar(pw){
  const ahora=Date.now();if(diosFallos.n>=5&&ahora-diosFallos.t<5*60000){toast('Demasiados intentos: espera 5 minutos');return false}
  let ok=false;
  if(DB.cfg.dios2)ok=await diosDerivar(pw,DB.cfg.dios2.s,DB.cfg.dios2.it)===DB.cfg.dios2.h;
  else if(DB.cfg.diosHash&&DB.cfg.diosHash!=='migrado'){ok=await sha(pw)===DB.cfg.diosHash;if(ok){DB.cfg.dios2=await diosNuevo(pw);DB.cfg.diosHash='migrado';if(SB)st().cfgDirty=true;save()}}
  diosFallos=ok?{n:0,t:0}:{n:diosFallos.n+1,t:ahora};idbSet('diosF',diosFallos).catch(()=>{});
  return ok;
}
async function sha(t){const b=await crypto.subtle.digest('SHA-256',new TextEncoder().encode('eldomtecs-dios:'+t));return[...new Uint8Array(b)].map(x=>x.toString(16).padStart(2,'0')).join('')}
function diosPintar(){document.body.classList.toggle('diosOn',diosOn());const t=$('#diosT');if(t)t.textContent=diosOn()?'MODO DIOS · '+Math.ceil((DIOS_UNTIL-Date.now())/60000)+' min':''}
async function diosToggle(){
  if(diosOn()){DIOS_UNTIL=0;diosPintar();render();toast('Modo Dios desactivado');return}
  if(!diosPuesta()){toast('Primero pon una contraseña en Ajustes → Modo Dios');go('cfg');return}
  const d=$('#dlg');
  const pw=await new Promise(ok=>{d.innerHTML=`<p style="margin-top:0"><b>Modo Dios</b></p><p class="note">Quita algunos bloqueos durante 15 minutos. Cada vez que se salte uno, la app avisará de lo que falta y lo anotará en el historial.</p><label>Contraseña<input id="dpw" type="password" autocomplete="current-password"></label><div class="bar" style="justify-content:flex-end;margin-top:8px"><button class="btn" value="">Cancelar</button><button class="btn d" value="ok">Activar</button></div>`;
    d.onclick=e=>{const b=e.target.closest('button');if(!b)return;const v=b.value?$('#dpw').value:'';d.close();ok(v)};d.showModal();setTimeout(()=>$('#dpw')?.focus(),50);
    $('#dpw').onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();const v=$('#dpw').value;d.close();ok(v)}}});
  if(!pw)return;
  if(!(await diosComprobar(pw))){if(diosFallos.n<5)toast('Contraseña incorrecta');return}
  DIOS_UNTIL=Date.now()+15*60000;if(typeof datosLlave==='function')datosLlave(pw);diosPintar();render();toast('⚡ Modo Dios activado durante 15 minutos');
}
setInterval(()=>{if(DIOS_UNTIL&&!diosOn()){DIOS_UNTIL=0;diosPintar();render();toast('Modo Dios desactivado (15 min)')}else if(diosOn())diosPintar();if(NEXT&&Date.now()>NEXT.until)pararPaso('Siguiente paso desactivado (10 min)')},15000);

/* ================= QR EN LAS ETIQUETAS ================= */
const urlFicha=it=>location.origin+location.pathname+'#e='+encodeURIComponent(it.code);
function qrSVG(txt){try{const q=qrcode(0,'M');q.addData(txt);q.make();return q.createSvgTag({cellSize:2,margin:0,scalable:true})}catch(e){return''}}
function abrirPorHash(){
  const m=(location.hash||'').match(/^#e=(.+)$/);if(!m)return false;
  const code=decodeURIComponent(m[1]),it=DB.items.find(i=>i.code===code&&!i.deleted);
  if(!it)return false;
  history.replaceState(null,'',location.pathname+location.search);go('ficha',it.id);return true;
}
addEventListener('hashchange',abrirPorHash);

/* ================= CÓDIGOS DE BARRAS (Code 128) ================= */
const C128=[11011001100,11001101100,11001100110,10010011000,10010001100,10001001100,10011001000,10011000100,10001100100,11001001000,11001000100,11000100100,10110011100,10011011100,10011001110,10111001100,10011101100,10011100110,11001110010,11001011100,11001001110,11011100100,11001110100,11101101110,11101001100,11100101100,11100100110,11101100100,11100110100,11100110010,11011011000,11011000110,11000110110,10100011000,10001011000,10001000110,10110001000,10001101000,10001100010,11010001000,11000101000,11000100010,10110111000,10110001110,10001101110,10111011000,10111000110,10001110110,11101110110,11010001110,11000101110,11011101000,11011100010,11011101110,11101011000,11101000110,11100010110,11101101000,11101100010,11100011010,11101111010,11001000010,11110001010,10100110000,10100001100,10010110000,10010000110,10000101100,10000100110,10110010000,10110000100,10011010000,10011000010,10000110100,10000110010,11000010010,11001010000,11110111010,11000010100,10001111010,10100111100,10010111100,10010011110,10111100100,10011110100,10011110010,11110100100,11110010100,11110010010,11011011110,11011110110,11110110110,10101111000,10100011110,10001011110,10111101000,10111100010,11110101000,11110100010,10111011110,10111101110,11101011110,11110101110,11010000100,11010010000,11010011100,1100011101011].map(String);
/* El código se escribe sin guiones (TM-2026-0001 → TM20260001): así lo lee bien cualquier lector USB con teclado español */
const bcVal=c=>String(c||'').toUpperCase().replace(/[^A-Z0-9]/g,'');
const codeCorto=c=>String(c||'').replace(/-\d{4}-/,'-');
function c128Mods(s){
  const v=[];let set=null,i=0;
  const ens=x=>{if(set===x)return;v.push(set===null?(x==='C'?105:104):(x==='C'?99:100));set=x};
  while(i<s.length){
    let r=0;while(i+r<s.length&&/\d/.test(s[i+r]))r++;
    if(r>=4){if(r%2){ens('B');v.push(s.charCodeAt(i)-32);i++;r--}ens('C');for(;r>0;r-=2,i+=2)v.push(+s.substr(i,2))}
    else{ens('B');v.push(s.charCodeAt(i)-32);i++}
  }
  let ck=v[0];for(let k=1;k<v.length;k++)ck+=v[k]*k;v.push(ck%103,106);
  return'0'.repeat(10)+v.map(x=>C128[x]).join('')+'0'.repeat(10);
}
function bcSVG(code,st=''){
  const s=bcVal(code);if(!s)return'';const m=c128Mods(s);let r='',i=0;
  while(i<m.length){if(m[i]==='1'){let j=i;while(m[j]==='1')j++;r+=`<rect x="${i}" y="0" width="${j-i}" height="10"/>`;i=j}else i++}
  return `<svg class="bc" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${m.length} 10" preserveAspectRatio="none" shape-rendering="crispEdges" style="display:block;${st}" aria-label="${esc(s)}"><g fill="#000">${r}</g></svg>`;
}
const bcDocHTML=(code,w=42,h=7)=>`<div style="margin:1mm 0 0 auto;width:${w}mm">${bcSVG(code,`width:${w}mm;height:${h}mm`)}</div>`;

/* ================= ESCANEAR ================= */
function buscarEscaneado(txt){
  let s=String(txt||'').trim();const m=s.match(/#e=([^&\s]+)/);if(m)s=decodeURIComponent(m[1]);
  const n=bcVal(s);if(!n)return null;
  const vivos=DB.items.filter(i=>!i.deleted&&msVer(i));
  return vivos.find(i=>bcVal(i.code)===n)||vivos.find(i=>(i.facturas||[]).some(f=>bcVal(f.num)===n))||null;
}
function accion(data){const b=document.createElement('button');b.style.display='none';Object.assign(b.dataset,data);document.body.append(b);b.click();b.remove()}
let scanOcupado=false;
async function trasEscanear(txt){
  if(scanOcupado)return;const it=buscarEscaneado(txt);
  if(!it){const n=bcVal(String(txt).match(/#e=([^&\s]+)/)?.[1]||txt),uu=USD().find(u=>!u.deleted&&(bcVal(u.compra.num)===n||(u.facturas||[]).some(f=>bcVal(f.num)===n)));
    if(uu){if(document.querySelector('#dlg[open]'))$('#dlg').close();curU=uu.id;go('usado');return}
    toast('No encuentro ninguna entrada con el código «'+String(txt).trim().slice(0,40)+'»');return}
  scanOcupado=true;try{
  if(document.querySelector('#dlg[open]'))$('#dlg').close();
  go('ficha',it.id);
  const ap=apTxt(it.ap),f=facActiva(it);
  const vueltas=DB.items.filter(i=>!i.deleted&&i.garantia?.de===it.id).length;
  if(!it.fEntrega){
    const r=await elegir(`${it.code} · ${it.cli.nombre||''} · ${ap}\nEstado: ${ESTN[estado(it)]||'en el taller'}. ¿Qué quieres hacer?`,
      [['salida','📦 Dar salida (entregar al cliente)'+(f?'':' y facturar'),'p'],['ficha','📄 Solo abrir la ficha']]);
    if(r==='salida')accion({act:'entregarFac'});
    return}
  if(it.salida){toast(it.code+': '+SALN[it.salida.tipo]+'. No vuelve al cliente.');return}
  const hasta=garHasta(it),enGar=today()<=hasta;
  const msg=`${it.code} · ${it.cli.nombre||''} · ${ap}\nEntregado el ${fd(it.fEntrega)}${f?' · factura '+f.num:''}.\nGarantía hasta el ${fd(hasta)}: ${enGar?'✅ EN GARANTÍA':'❌ VENCIDA'}${vueltas?'\nYa ha vuelto '+vueltas+(vueltas>1?' veces':' vez')+' en garantía.':''}`;
  const ops=[['gar','🔁 Vuelve por reclamación: nueva entrada '+siguienteR(it),enGar?'p':'']];
  if(f){const k=(it.facturas||[]).indexOf(f);ops.push(['fprint:'+k,'🖨 Ver / imprimir la factura'],['fshare:'+k,'Factura por PDF / WhatsApp'],['fmail:'+k,'Factura por email'])}
  ops.push(['ficha','📄 Solo abrir la ficha']);
  const r=await elegir(msg,ops);if(!r||r==='ficha')return;
  if(r==='gar'){accion({act:'garNueva'});return}
  const[fa,k]=r.slice(1).split(':');accion({fac:k,fa});
  }finally{scanOcupado=false}
}
let camStream=null;
function camStop(){if(camStream){camStream.getTracks().forEach(t=>t.stop());camStream=null}}
async function abrirEscaner(){
  const d=$('#dlg'),bd='BarcodeDetector'in window;
  d.innerHTML=`<p style="margin-top:0"><b>Escanear etiqueta, resguardo o factura</b></p>
  ${bd?`<video id="scv" playsinline muted style="width:100%;max-height:50vh;background:#000;border-radius:8px"></video><p class="note" id="scm">Apunta la cámara al código de barras o al QR.</p>`:`<p class="note">Con un lector USB: dispara sobre el código (el cursor ya está en la casilla). En este navegador la cámara no lee códigos; en el móvil Android sí.</p>`}
  <label>O escribe el número<input id="sci" autocomplete="off" placeholder="TM-2026-0001"></label>
  <div class="bar" style="justify-content:flex-end;margin-top:8px"><button class="btn" value="">Cerrar</button><button class="btn p" value="ok">Buscar</button></div>`;
  let fin=false;const cerrar=v=>{if(fin)return;fin=true;camStop();if(d.open)d.close();if(v)trasEscanear(v)};
  d.onclick=e=>{const b=e.target.closest('button');if(!b)return;cerrar(b.value?V('sci'):'')};
  d.onclose=()=>{fin=true;camStop()};
  $('#sci').onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();cerrar(V('sci'))}};
  d.showModal();setTimeout(()=>$('#sci')?.focus(),50);
  if(!bd)return;
  try{
    const det=new BarcodeDetector({formats:['code_128','qr_code']});
    camStream=await navigator.mediaDevices.getUserMedia({video:{facingMode:'environment'},audio:false});
    if(fin){camStop();return}
    const v=$('#scv');v.srcObject=camStream;await v.play();
    const loop=async()=>{if(fin)return;try{const r=await det.detect(v);if(r.length){navigator.vibrate?.(80);cerrar(r[0].rawValue);return}}catch(e){}setTimeout(loop,250)};loop();
  }catch(e){const m=$('#scm');if(m)m.textContent='No se pudo abrir la cámara: escribe el número o usa el lector USB.'}
}
/* Lector USB (actúa como teclado): caracteres muy seguidos terminados en Intro */
(()=>{let buf='',last=0;
  document.addEventListener('keydown',e=>{
    if(e.ctrlKey||e.altKey||e.metaKey)return;
    const tg=e.target,enCampo=tg&&(tg.matches?.('input,textarea,select')||tg.isContentEditable);
    const now=Date.now();if(now-last>60)buf='';last=now;
    if(e.key==='Enter'){if(buf.length>=6&&!enCampo&&!document.querySelector('#dlg[open]')){e.preventDefault();const v=buf;buf='';trasEscanear(v)}buf='';return}
    if(e.key.length===1)buf+=e.key;
  },true);
})();

/* ================= */
/* módulo reconocedor → js/mod-reconocedor.js */
/* módulo etiquetas → js/mod-etiquetas.js */
/* ================= NIF: comprobar la letra y rellenar clientes conocidos ================= */
const UE_PAISES={AT:'Austria',BE:'Bélgica',BG:'Bulgaria',CY:'Chipre',CZ:'Chequia',DE:'Alemania',DK:'Dinamarca',EE:'Estonia',EL:'Grecia',FI:'Finlandia',FR:'Francia',HR:'Croacia',HU:'Hungría',IE:'Irlanda',IT:'Italia',LT:'Lituania',LU:'Luxemburgo',LV:'Letonia',MT:'Malta',NL:'Países Bajos',PL:'Polonia',PT:'Portugal',RO:'Rumanía',SE:'Suecia',SI:'Eslovenia',SK:'Eslovaquia',XI:'Irlanda del Norte'};
const euVat=v=>{const s=String(v||'').toUpperCase().replace(/[^A-Z0-9]/g,'');const p=s.slice(0,2);return UE_PAISES[p]&&/^[A-Z]{2}[0-9A-Z]{2,13}$/.test(s)&&/\d/.test(s.slice(2))?p:''};
const DTIPOS=[['nif','DNI / NIE / CIF'],['pas','Pasaporte'],['ext','Documento extranjero']];
const docLbl=(n,t)=>t==='pas'?'Pasaporte nº':t==='ext'?'Doc. identidad nº':euVat(n)?'NIF-IVA':'NIF';
function nifCheck(v,dt){
  const s0=String(v||'').toUpperCase().replace(/[\s.\-\/]/g,'');if(!s0)return null;
  if(dt==='pas')return{ok:true,tipo:'Pasaporte',sinComp:true};
  if(dt==='ext')return{ok:true,tipo:'Documento extranjero',sinComp:true};
  const ue=euVat(s0);if(ue)return{ok:true,tipo:'NIF-IVA europeo ('+UE_PAISES[ue]+')',ue:true};
  const s=s0.startsWith('ES')&&s0.length===11?s0.slice(2):s0;
  const L='TRWAGMYFPDXBNJZSQVHLCKE';
  let m=s.match(/^(\d{8})([A-Z])$/);
  if(m){const ok=L[+m[1]%23];return m[2]===ok?{ok:true,tipo:'DNI'}:{ok:false,tipo:'DNI',msg:'La letra no cuadra: con esos números debería ser '+ok}}
  if(/^\d{7,8}$/.test(s)){const n=s.padStart(8,'0');return{ok:false,tipo:'DNI',msg:'Falta la letra (debería ser '+L[+n%23]+')'}}
  m=s.match(/^([XYZ])(\d{7})([A-Z])$/);
  if(m){const ok=L[+('XYZ'.indexOf(m[1])+m[2])%23];return m[3]===ok?{ok:true,tipo:'NIE'}:{ok:false,tipo:'NIE',msg:'La letra no cuadra: debería ser '+ok}}
  m=s.match(/^([KLM])(\d{7})([A-Z])$/);
  if(m){const ok=L[+m[2]%23];return m[3]===ok?{ok:true,tipo:'NIF'}:{ok:false,tipo:'NIF',msg:'La letra no cuadra: debería ser '+ok}}
  m=s.match(/^([ABCDEFGHJNPQRSUVW])(\d{7})([0-9A-J])$/);
  if(m){let a=0,b=0;const d=m[2];for(let i=0;i<7;i++){const x=+d[i];if(i%2){a+=x}else{const y=x*2;b+=Math.floor(y/10)+y%10}}
    const c=(10-(a+b)%10)%10,cl='JABCDEFGHI'[c],k=m[3];
    const soloLetra='PQRSNW'.includes(m[1])||d.startsWith('00'),soloNum='ABEH'.includes(m[1]);
    const ok=soloLetra?k===cl:soloNum?k===String(c):(k===String(c)||k===cl);
    return ok?{ok:true,tipo:'CIF'}:{ok:false,tipo:'CIF',msg:'El dígito de control no cuadra: debería ser '+(soloLetra?cl:soloNum?c:c+' o '+cl)}}
  return{ok:false,tipo:'',msg:'Formato no reconocido. Si es un pasaporte o un documento extranjero, elige «Pasaporte» o «Documento extranjero» en Tipo de documento'};
}
const nifN=v=>String(v||'').toUpperCase().replace(/[^A-Z0-9]/g,'');
function nifConocido(nif){
  const n=nifN(nif);if(n.length<8)return null;const R=[];
  for(const i of DB.items)if(!i.deleted&&msVer(i)&&nifN(i.cli?.dni)===n)R.push({f:i.fRec||'',d:{dt:i.cli.dtipo,nombre:i.cli.nombre,dom:i.cli.dom,cp:i.cli.cp,tel:i.cli.tel,email:i.cli.email},de:'entrada '+i.code});
  for(const u of USD()){if(u.deleted)continue;const v=u.compra?.vend;if(v&&nifN(v.dni)===n)R.push({f:u.compra.fecha||'',d:{dt:v.dtipo,nombre:v.nombre,dom:v.dom,cp:v.cp,tel:v.tel},de:'compra '+u.compra.num});
    for(const f of u.facturas||[])if(nifN(f.cliente?.nif)===n)R.push({f:f.fecha||'',d:{nombre:f.cliente.nombre,dom:f.cliente.dom,cp:f.cliente.cp},de:'factura '+f.num})}
  for(const i of DB.items)for(const f of i.facturas||[])if(nifN(f.cliente?.nif)===n)R.push({f:f.fecha||'',d:{nombre:f.cliente.nombre,dom:f.cliente.dom,cp:f.cliente.cp},de:'factura '+f.num});
  if(typeof HIST==='function')for(const f of HIST())if(nifN(f.cli?.nif)===n&&!HIST_GEN.test(f.cli?.nombre||''))R.push({f:f.fecha||'',d:{nombre:f.cli.nombre,dom:[f.cli.dom,f.cli.pob].filter(Boolean).join(', '),cp:f.cli.cp,tel:f.cli.tel},de:'factura antigua '+f.num});
  return R.sort((a,b)=>b.f.localeCompare(a.f))[0]||null;
}
const NIF_DT={c_dni:'c_dtipo',uv_dni:'uv_dtipo',uc_nif:'uc_dtipo'};
const NIF_CAMPOS={c_dni:{nombre:'c_nombre',dom:'c_dom',cp:'c_cp',tel:'c_tel',email:'c_email'},uv_dni:{nombre:'uv_nombre',dom:'uv_dom',cp:'uv_cp',tel:'uv_tel'},uc_nif:{nombre:'uc_nombre',dom:'uc_dom',cp:'uc_cp'}};
function nifPintar(inp,rellenar){
  let h=inp.parentElement.querySelector('.nifh');
  if(!h){h=document.createElement('span');h.className='nifh';h.style.cssText='display:block;font-size:12px;margin-top:3px;font-weight:600';inp.insertAdjacentElement('afterend',h)}
  const r=nifCheck(inp.value,V(NIF_DT[inp.id]||''));
  if(!r){h.textContent='';return}
  if(!r.ok){if(nifLetra(inp.value,V(NIF_DT[inp.id]||''))){h.style.color='#9a6700';h.textContent='Falta la letra';return}h.style.color='#b42318';h.textContent='✗ '+r.msg;return}
  h.style.color='#1a7f37';let t=r.sinComp?'✓ '+r.tipo+' (sin comprobación de letra)':'✓ '+r.tipo+' válido';
  if(r.ue){h.innerHTML='';h.append('✓ '+r.tipo+' · ');const a=document.createElement('a');a.href='https://ec.europa.eu/taxation_customs/vies/';a.target='_blank';a.rel='noopener';a.textContent='comprobar en VIES';h.append(a);return}
  if(rellenar){const k=nifConocido(inp.value),map=NIF_CAMPOS[inp.id];
    if(k&&map){let n=0;const ds=$('#'+NIF_DT[inp.id]);if(ds&&k.d.dt&&ds.value==='nif'&&k.d.dt!=='nif')ds.value=k.d.dt;for(const[c,id]of Object.entries(map)){const el=$('#'+id);if(el&&!el.value.trim()&&k.d[c]){el.value=k.d[c];n++}}
      if(n){t+=' · datos rellenados de '+k.de;if(inp.id==='uc_nif')uAvisoVenta(USD().find(x=>x.id===curU))}
      else if(k.d.nombre)t+=' · cliente conocido ('+k.de+')'}}
  h.textContent=t;
  if(typeof histPorNIF==='function'){const L=histPorNIF(inp.value);if(L.length){const b=document.createElement('button');b.type='button';b.className='lnk';b.dataset.hnif=inp.value;b.textContent=' · 📜 '+L.length+' factura'+(L.length>1?'s':'')+' antigua'+(L.length>1?'s':'');h.append(b)}}
}
document.addEventListener('input',e=>{if(NIF_CAMPOS[e.target.id])nifPintar(e.target,nifCheck(e.target.value,V(NIF_DT[e.target.id]))?.ok)});
document.addEventListener('change',e=>{if(NIF_CAMPOS[e.target.id])nifPintar(e.target,true);const k=Object.keys(NIF_DT).find(k=>NIF_DT[k]===e.target.id);if(k&&$('#'+k))nifPintar($('#'+k),false)});
/* v45: propone la letra del DNI/NIE; Intro o tocar la propuesta la pone */
const NIF_SUG=['c_dni','uv_dni','uc_nif','g_pnif','ga_nif'];
function nifLetra(v,dt){if(dt==='pas'||dt==='ext')return'';const s=String(v||'').toUpperCase().replace(/[\s.\-\/]/g,''),L='TRWAGMYFPDXBNJZSQVHLCKE';let m;
  if(/^\d{7,8}$/.test(s))return s+L[+s%23];
  if(m=s.match(/^([XYZ])(\d{7})$/))return s+L[+('XYZ'.indexOf(m[1])+m[2])%23];
  if(m=s.match(/^([KLM])(\d{7})$/))return s+L[+m[2]%23];return''}
function nifSug(inp){let b=inp.parentElement.querySelector('.nifsug');const p=nifLetra(inp.value,V(NIF_DT[inp.id]||''));
  if(!p||document.activeElement!==inp){b?.remove();return}
  if(!b){b=document.createElement('button');b.type='button';b.className='btn nifsug';b.style.cssText='margin-top:4px;padding:3px 10px;font-size:13px;align-self:flex-start';inp.insertAdjacentElement('afterend',b)}
  b.dataset.nifsug=inp.id;b.innerHTML='↵ <b>'+esc(p)+'</b> · Intro o toca para ponerla'}
function nifPoner(inp){const p=nifLetra(inp.value,V(NIF_DT[inp.id]||''));if(!p)return false;inp.value=p;inp.parentElement.querySelector('.nifsug')?.remove();
  inp.dispatchEvent(new Event('input',{bubbles:true}));inp.dispatchEvent(new Event('change',{bubbles:true}));return true}
document.addEventListener('input',e=>{if(NIF_SUG.includes(e.target.id))nifSug(e.target)});
document.addEventListener('focusin',e=>{if(NIF_SUG.includes(e.target.id))nifSug(e.target)});
document.addEventListener('focusout',e=>{if(NIF_SUG.includes(e.target.id))setTimeout(()=>{if(document.activeElement!==e.target&&!document.activeElement?.dataset?.nifsug)nifSug(e.target)},200)});
document.addEventListener('keydown',e=>{if(e.key==='Enter'&&NIF_SUG.includes(e.target.id)&&nifPoner(e.target))e.preventDefault()});
document.addEventListener('pointerdown',e=>{if(e.target.closest('[data-nifsug]'))e.preventDefault()});
document.addEventListener('click',e=>{const b=e.target.closest('[data-nifsug]');if(!b)return;const i=$('#'+b.dataset.nifsug);if(i){nifPoner(i);i.focus()}});
async function nifConfirmar(v,quien,dt){const r=nifCheck(v,dt);if(!r||r.ok)return true;return confirmar('El '+(r.tipo||'NIF')+' de '+quien+' («'+v+'») no parece correcto: '+r.msg+'. ¿Seguir igualmente?')}

/* módulo usados → js/mod-usados.js */
/* módulo gastos → js/mod-gastos.js */
/* módulo historial → js/mod-historial.js */
/* módulo seguridad → js/mod-seguridad.js */
/* módulo datos → js/mod-datos.js */
/* módulo verifactu → js/mod-verifactu.js */
/* módulo control → js/mod-control.js */
/* módulo reconocedor → js/mod-reconocedor.js */
/* ================= CLIENTE CONOCIDO ================= */
const telN=t=>String(t||'').replace(/\D/g,'').replace(/^34(?=\d{9}$)/,'');
function clienteConocido(tel){const n=telN(tel);if(n.length<9)return null;return DB.items.filter(i=>!i.deleted&&msVer(i)&&(telN(i.cli?.tel)===n||telN(i.cli?.tel2)===n)).sort((a,b)=>(b.fRec||'').localeCompare(a.fRec||''))[0]||null}
function pintarCliHint(){
  const h=$('#cliHint');if(!h||view!=='new')return;const it=clienteConocido(V('c_tel'));
  h.innerHTML=it?`<div class="cliHint">👤 <span><b>Cliente conocido:</b> ${esc(it.cli.nombre||'')} · última entrada ${esc(it.code)} (${fd(it.fRec)})</span><button class="btn p" data-act="cliFill" data-from="${it.id}">Rellenar sus datos</button></div>`:'';
}

/* ================= PLANTILLAS DE PRESUPUESTO ================= */
const plantillas=()=>DB.cfg.plantillas||[];
function vList(){
  const qq=q.trim().toLowerCase();
  let L=DB.items.filter(msVer).sort((a,b)=>(b.fRec+b.code).localeCompare(a.fRec+a.code));
  if(fEst==='abiertos')L=L.filter(i=>!['entregado','cedido','compradoPz'].includes(estado(i)));
  else if(fEst!=='todos')L=L.filter(i=>estado(i)===fEst);
  if(qq)L=L.filter(i=>[i.code,i.cli.nombre,i.cli.tel,i.cli.tel2,i.cli.email,i.ap.tipo,i.ap.marca,i.ap.modelo,i.ap.nserie].join(' ').toLowerCase().includes(qq));
  const opts=[['abiertos','Pendientes (no entregados)'],['todos','Todos'],...Object.entries(ESTN)].map(([k,v])=>`<option value="${k}"${k===fEst?' selected':''}>${v}</option>`).join('');
  return `<h2>Entradas en taller<button class="hl" data-help="diario" aria-label="Ayuda">?</button></h2>
  <div class="bar card"><input id="q" placeholder="Buscar nº, cliente, teléfono, aparato…" value="${esc(q)}" style="flex:2 1 240px">
  <select id="fe" style="flex:1 1 180px">${opts}</select><button class="btn p" data-act="nueva">+ Nueva entrada</button></div>
  ${avisoFirmas()}${avisoCola()}${avisoCopia()}${avisoPlazos()}${avisoRetrasos()}
  <div class="list">${L.length?L.map(i=>{const e=estado(i),a=almacenaje(i);
    return `<div class="it" data-open="${i.id}" style="border-left-color:${REGC[regEstado(i)]}"><div class="c">${esc(i.code)}<small>${fd(i.fRec)}</small></div>
    <div class="m">${(r=>{const t=retEtq(r);return t?t+'<br>':''})(retraso(i))}${(p=>p&&p.nivel!=='ok'?`<span class="pz ${p.nivel}" style="margin:0 0 2px">${p.nivel==='vencido'?'⛔ Plazo presupuesto superado':'⏳ Presupuesto: '+p.usados+'/5 días'}</span><br>`:'')(plazoPresu(i))}<b>${esc(i.cli.nombre)||'—'}</b> · ${esc(i.cli.tel)}<small>${esc(apTxt(i.ap))}${i.presu?.fecha?' · '+eur(calcA(i).total):''}${i.hist?.length?' · últ.: '+esc(i.hist[i.hist.length-1].u.split(' · ')[0]):''}${a.importe?` · <span class="alm">Almacenaje ${a.dias} días: ${eur(a.importe)}</span>`:''}</small></div>
    <span class="st ${e}">${ESTN[e]}</span></div>`}).join(''):`<div class="empty">${DB.items.length?'Ninguna entrada coincide con la búsqueda.':'Aún no hay entradas. Pulsa «+ Nueva entrada» para registrar el primer aparato.'}</div>`}</div>`;
}

/* ---------- desplegables con texto libre (tipo → marca → modelo) ---------- */
const CAT_TIPOS=['Thermomix','Cafetera superautomática','Cafetera de brazo','Placa electrónica','Lavadora','Secadora','Frigorífico','Lavaplatos'];
const CAF_MARCAS=['Jura','Saeco','Philips',"De'Longhi"];
const GB_MARCAS=['Samsung','LG','Bosch','Siemens'];
const CAT_MARCAS={tm:['Thermomix'],sa:CAF_MARCAS,br:CAF_MARCAS,caf:CAF_MARCAS,pl:['Toshiba','Mitsubishi','General','Fujitsu','Carrier','Genérico'],lav:GB_MARCAS,sec:GB_MARCAS,fri:GB_MARCAS,lvp:GB_MARCAS};
const CAT_MOD={
  tm:{thermomix:['TM21','TM31','TM5','TM6','TM7']},
  sa:{
    saeco:['Xelsis','Xelsis Suprema','GranAroma','PicoBaristo','Incanto','Minuto','Moltio','Lirika','Royal','Aulika','GranBaristo','Magic','Odea'],
    philips:['Serie 1200','Serie 2200','Serie 2300','Serie 3200','Serie 4300','Serie 5400 LatteGo','Serie 8000'],
    jura:['E4','E6','E8','ENA 4','ENA 8','ENA Micro','S8','J8','Z6','Z10','Giga 6','Giga X8','WE8','Impressa'],
    delonghi:['Magnifica S','Magnifica Evo','Magnifica Plus','Magnifica Duo','Dinamica','Dinamica Plus','Eletta Explore','Eletta Ultra','PrimaDonna Soul','PrimaDonna Class','Maestosa','Rivelia']},
  br:{
    saeco:['Poemia','Via Venezia'],
    philips:['Barista Brew'],
    delonghi:['Dedica Style','Dedica Arte','Dedica Maestro Plus','Stilosa','La Specialista']}
};
const nrm=t=>String(t||'').normalize('NFD').replace(/[̀-ͯ]/g,'').toLowerCase().replace(/[^a-z0-9]/g,'');
const tipoKey=t=>{const n=nrm(t);if(!n)return'';if(n.includes('thermomix'))return'tm';if(n.includes('superauto'))return'sa';if(n.includes('cafetera')&&(n.includes('brazo')||n.includes('espresso')||n.includes('express')))return'br';if(n.includes('cafetera'))return'caf';if(n.includes('placa'))return'pl';if(n.includes('lavaplatos')||n.includes('lavavajillas'))return'lvp';if(n.includes('lavadora'))return'lav';if(n.includes('secadora'))return'sec';if(n.includes('frigo')||n.includes('nevera')||n.includes('congelador')||n.includes('combi'))return'fri';return'x'+n};
const uniq=a=>{const v=new Set,o=[];for(const x of a){const k=nrm(x);if(k&&!v.has(k)){v.add(k);o.push(String(x).trim())}}return o};
function cbOpts(id){
  const tk=tipoKey(V('a_tipo')),mk=nrm(V('a_marca')),its=(DB.items||[]).map(i=>i.ap||{});
  if(id==='a_tipo')return{base:CAT_TIPOS,usados:uniq(its.map(a=>a.tipo))};
  if(id==='a_marca')return{base:CAT_MARCAS[tk]||[],usados:uniq(its.filter(a=>tipoKey(a.tipo)===tk).map(a=>a.marca))};
  if(id==='a_modelo'){const cm=tk==='caf'?[...(CAT_MOD.sa[mk]||[]),...(CAT_MOD.br[mk]||[])]:((CAT_MOD[tk]||{})[mk]||[]);
    return{base:cm,usados:uniq(its.filter(a=>tipoKey(a.tipo)===tk&&nrm(a.marca)===mk).map(a=>a.modelo))}}
  return{base:[],usados:[]};
}
const CB=(id,lab,val,extra='')=>`<label${extra.includes('w2')?' class="w2"':''}>${lab}<span class="cbw"><input id="${id}" data-cb value="${esc(val)}" autocomplete="off" autocapitalize="sentences" spellcheck="false" ${extra.replace('w2','')}><button type="button" class="cbb" data-cbb="${id}" tabindex="-1" aria-label="Ver lista">▾</button><span class="cbl" id="${id}_l" role="listbox" hidden></span></span></label>`;
function cbShow(id,todo){
  const inp=$('#'+id),l=$('#'+id+'_l');if(!inp||!l)return;
  document.querySelectorAll('.cbl').forEach(x=>{if(x!==l)x.hidden=true});
  const {base,usados}=cbOpts(id),q=nrm(inp.value);
  const bk=new Set(base.map(nrm));
  let ops=[...base,...usados.filter(u=>!bk.has(nrm(u)))];
  if(!todo&&q&&!ops.some(o=>nrm(o)===q))ops=ops.filter(o=>nrm(o).includes(q));
  if(!ops.length){l.innerHTML=`<div class="cbx">${id==='a_tipo'?'':'Sin lista para este tipo/marca. '}Escriba lo que necesite.</div>`;l.hidden=!todo;return}
  l.innerHTML=ops.map(o=>`<div role="option" data-cbo="${esc(o)}"${nrm(o)===q?' class="on"':''}>${esc(o)}</div>`).join('');
  l.hidden=false;
}
function cbHide(){document.querySelectorAll('.cbl').forEach(x=>x.hidden=true)}
let tipoAnt='';
function cbCascada(id){
  const md=$('#a_modelo');
  if(md&&md.value&&(id==='a_tipo'||id==='a_marca')){const todos=Object.values(CAT_MOD).flatMap(o=>Object.values(o).flat()).map(nrm),k=nrm(md.value);
    if(todos.includes(k)&&!cbOpts('a_modelo').base.some(x=>nrm(x)===k))md.value=''}
  if(id==='a_tipo'){
    const tk=tipoKey(V('a_tipo')),m=$('#a_marca');if(!m)return;
    if(tk===tipoKey(tipoAnt))return;
    const mk=nrm(m.value),todas=Object.values(CAT_MARCAS).flat().map(nrm);
    if(tk==='tm'){if(!m.value||todas.includes(mk))m.value='Thermomix'}
    else if(todas.includes(mk)&&!(CAT_MARCAS[tk]||[]).some(x=>nrm(x)===mk))m.value='';
    tipoAnt=V('a_tipo');
    const sel=$('#serie');
    if(sel&&!sel.disabled&&sel.value!=='M'&&V('a_tipo')){const sr=tk==='tm'?'TM':'G';if(sel.value!==sr){sel.value=sr;manualVis()}}
    if(sel&&sel.value==='M')manualVis();
    if(V('a_tipo')&&$('#o_rev')){const ln=lineaForm();if(lineaAnt!==ln){lineaAnt=ln;$('#o_rev').value=DB.cfg.ser[ln].rev;revNote()}}
  }
}
let lineaAnt='';
function manualVis(){const w=$('#m_wrap');if(!w)return;const on=V('serie')==='M';w.style.display=on?'':'none';if(on&&!V('m_num'))$('#m_num').value=manualSiguiente();const a=$('#m_aviso');if(a)a.style.display=(on&&V('a_tipo')&&tipoKey(V('a_tipo'))==='tm')?'':'none'}
const F=(id,lab,val,extra='')=>`<label${extra.includes('w2')?' class="w2"':''}>${lab}<input id="${id}" value="${esc(val)}" ${extra.replace('w2','')}></label>`;
const C=(id,lab,on)=>`<label class="chk"><input type="checkbox" id="${id}"${on?' checked':''}>${lab}</label>`;
const S=(id,lab,val,opts)=>`<label>${lab}<select id="${id}">${opts.map(([k,v])=>`<option value="${k}"${k===val?' selected':''}>${v}</option>`).join('')}</select></label>`;

function vForm(it){tipoAnt='';lineaAnt='';
  const n=!it;
  it=it||garDraft||{serie:'TM',fRec:today(),cli:{},ap:{manip:'nc'},op:{presu:true,piezas:'no',avisos:['wa'],rev:DB.cfg.ser.TM.rev,revPago:'efectivo',fPrevPresu:addHab(today(),5),grande:false,...(ULTOPC||{})}};
  const o=it.op,c=it.cli,a=it.ap;
  return `<h2>${n?(garDraft?'Entrada en garantía '+esc(garDraft.code):'Nueva entrada'):'Editar '+esc(it.code)}</h2>
  ${it.garantia?`<div class="card" style="background:var(--acc2)"><b>Reclamación en garantía</b> de la reparación ${esc(it.garantia.code)}, recogida el ${fd(it.garantia.fRecogida)}${it.garantia.factura?' (factura nº '+esc(it.garantia.factura)+')':''}. Garantía hasta el ${fd(it.garantia.hasta)}. Sin cargo de revisión.</div>`:''}
  <div class="card"><h3>Entrada<button class="hl" data-help="entrada" aria-label="Ayuda">?</button></h3><div class="grid">
    ${n&&!garDraft?S('serie','Serie de numeración',it.serie,[['TM',SERIE_TXT.TM],['G',SERIE_TXT.G]].concat(diosOn()||it.serie==='M'?[['M',SERIE_TXT.M+' · privada']]:[]))+`<label id="m_wrap" style="${it.serie==='M'?'':'display:none'}">Nº de entrada (manual)<span style="display:flex;align-items:center;gap:6px"><b style="font-size:17px">MS-</b><input id="m_num" inputmode="numeric" style="flex:1" value="${it.serie==='M'?esc(manualSiguiente()):''}" placeholder="Escribe el número"></span></label><div id="m_aviso" class="warn" style="display:none;background:#fff3cd;border:1px solid #e0b300;color:#6b4e00;border-radius:8px;padding:8px 10px;margin:4px 0 8px;font-size:14px">⚠️ Es una <b>Thermomix</b> y la numeración está en <b>Manual</b>. Normalmente las Thermomix van en la serie <b>TM</b>.</div>`:`<label>Nº de entrada<input value="${esc(it.code)}" disabled></label>`}
    ${F('fRec','Fecha de recepción',it.fRec,'type="date"')}
    ${F('fPrevPresu','Fecha prevista del presupuesto (o de entrega, si renuncia al presupuesto)',o.fPrevPresu,'type="date"')}
    ${selPersona('recibe','Recibido por (ELDOMTECS)',n?yoValido():(it.recibe||''))}
  </div></div>
  <div class="card"><h3>Cliente<button class="hl" data-help="entrada" aria-label="Ayuda">?</button></h3><div class="grid">
    ${F('c_nombre','Nombre y apellidos / razón social *',c.nombre,'w2 autocomplete="name"')}${F('c_dni','DNI / NIE / CIF / pasaporte',c.dni)}${S('c_dtipo','Tipo de documento',c.dtipo||'nif',DTIPOS)}${C('c_prof','Empresa, profesional o uso no doméstico (factura completa y garantía de 3 meses)',c.prof)}
    ${F('c_dom','Domicilio',c.dom,'w2')}${F('c_cp','C.P. y población',c.cp)}
    ${F('c_tel','Teléfono (WhatsApp) *',c.tel,'type="tel"')}${F('c_tel2','Otro teléfono',c.tel2,'type="tel"')}${F('c_email','Email',c.email,'type="email"')}<div id="cliHint" class="w2"></div>
  </div></div>
  <div class="card"><h3>Aparato<button class="hl" data-help="manip" aria-label="Ayuda">?</button></h3><div class="grid">
    <div class="w2" style="display:flex;gap:8px;align-items:center;flex-wrap:wrap"><label class="btn" style="display:inline-flex;flex-direction:row;cursor:pointer">📷 Leer la placa (marca, modelo, nº de serie)<input type="file" id="placain" accept="image/*" capture="environment" hidden></label><label class="btn" style="display:inline-flex;flex-direction:row;cursor:pointer">📷 Reconocer Thermomix por foto<input type="file" id="recin" accept="image/*" capture="environment" hidden></label><span class="note">Opcional: lo que proponga lo confirmas tú.</span></div>${CB('a_tipo','Tipo de aparato *',a.tipo)}${CB('a_marca','Marca',a.marca)}${CB('a_modelo','Modelo',a.modelo)}${F('a_nserie','Nº de serie',a.nserie)}
    ${F('a_acc','Accesorios entregados',a.acc,'w2')}${F('a_etiq','Nº etiquetas / piezas marcadas',a.etiq)}
    ${S('a_manip','Abierto o manipulado antes',a.manip==='si'?'si':'nc',[['nc','No consta'],['si','Sí']])}
    <label class="w2">Estado visible: daños, golpes, faltas<textarea id="a_estado">${esc(a.estado)}</textarea></label>
    <label class="w2">Avería indicada por el cliente / servicio solicitado *<textarea id="a_averia">${esc(a.averia)}</textarea></label>
  </div></div>
  <div class="card"><h3>Opciones del cliente<button class="hl" data-help="opciones" aria-label="Ayuda">?</button></h3><div class="grid">
    ${C('o_presu','Solicita presupuesto previo por escrito',o.presu)}
    ${F('o_renuncia','Renuncia al presupuesto: autoriza hasta (€ IVA incl.)',o.renuncia||'','inputmode="decimal" placeholder="vacío = no renuncia"')}
    ${C('o_usadas','Autoriza piezas compatibles',o.usadas)}
    ${C('o_pruebas','Autoriza pruebas que puedan alterar el aparato o su avería',o.pruebas)}${C('o_digital','Acepta recibir resguardo, presupuesto y factura en PDF por WhatsApp o email',o.digital)}
    ${C('o_piezas','Quiere las piezas sustituidas',o.piezas==='si')}
    ${C('o_grande','Aparato grande (almacenaje '+DB.cfg.almGrande+' €/día)',o.grande)}
    ${C('o_trIda','🚚 Recogida a domicilio (ida)',o.trIda)}${F('o_trIdaImp','Importe recogida (€ IVA incl.)',o.trIdaImp??'','inputmode="decimal"')}
    ${C('o_trVuelta','🚚 Entrega a domicilio (vuelta)',o.trVuelta)}${F('o_trVueltaImp','Importe entrega (€ IVA incl.)',o.trVueltaImp??'','inputmode="decimal"')}
    ${n?C('o_recPend','🚚 El aparato aún NO está en el taller: hay que ir a recogerlo',o.recPend):''}${F('o_trFecha','Fecha prevista de la recogida o entrega',o.trFecha||'','type="date"')}
    <label>Avisos por<div class="bar">${[['tel','Llamada'],['wa','WhatsApp'],['email','Email']].map(([k,v])=>`<label class="chk"><input type="checkbox" name="av" value="${k}"${(o.avisos||[]).includes(k)?' checked':''}>${v}</label>`).join('')}</div></label>
    ${F('o_rev','Importe revisión (€ IVA incl.)',o.rev,'inputmode="decimal"')}
    ${S('o_revPago','Revisión pagada con',o.revPago||'',[['','No pagada'],['efectivo','Efectivo'],['tarjeta','Tarjeta'],['transferencia','Transferencia']])}
  </div><p class="note" id="revnote"></p></div>
  <div class="bar"><button class="btn p" data-act="guardar">${n?'Guardar y ver ficha':'Guardar cambios'}</button><button class="btn" data-act="${n?'lista':'ficha'}">Cancelar</button></div>`;
}

function vFicha(it){
  if(!it||!msVer(it))return'<p class="empty">Entrada no encontrada.</p>';
  const e=estado(it),s=ser(it),k=calc(it),a=almacenaje(it),p=it.presu||{lineas:[]};
  const dl=(t,v)=>v?`<dt>${t}</dt><dd>${esc(v)}</dd>`:'';
  const lineas=(p.lineas||[]).map((l,i)=>`<tr><td>${`<select data-l="${i}" data-f="t">${Object.entries(TIPO).map(([kk,v])=>`<option value="${kk}"${kk===l.t?' selected':''}>${v}</option>`).join('')}</select>`}</td>
    <td class="desc"><input data-l="${i}" data-f="desc" value="${esc(l.desc)}" placeholder="Descripción"></td>
    <td><input data-l="${i}" data-f="cant" value="${esc(l.cant)}" inputmode="decimal" aria-label="Cantidad u horas"></td>
    <td><input data-l="${i}" data-f="precio" value="${esc(l.precio)}" inputmode="decimal" aria-label="Precio sin IVA"></td>
    <td class="n" data-lt="${i}">${eur(lineTotIVA(l))}</td><td><button class="btn d" data-del="${i}" aria-label="Quitar línea">✕</button></td></tr>`).join('');
  return `<div class="bar"><h2 style="margin-right:auto">${esc(it.code)} <span class="st ${e}">${ESTN[e]}</span></h2>
    <button class="btn" data-act="lista">← Entradas</button><button class="btn" data-act="editar">Editar datos</button></div>
  ${it.garantia?`<div class="card" style="background:var(--acc2)"><b>Entrada en garantía</b> de la reparación <a href="#" data-goto="${esc(it.garantia.de)}">${esc(it.garantia.code)}</a>, recogida el ${fd(it.garantia.fRecogida)}${it.garantia.factura?' · factura nº '+esc(it.garantia.factura):''} · garantía hasta el ${fd(it.garantia.hasta)}. Sin cargo de revisión.
    <div class="grid" style="margin-top:10px">${S('g_cubre','Diagnóstico de garantía',garCubre(it),[['','Pendiente de diagnóstico'],['si','Cubierta: se repara gratis'],['no','No cubierta: presupuesto normal']])}
    <label class="w2">Motivo (obligatorio si no está cubierta: otra avería, golpe, mal uso, manipulado…)<textarea id="g_motivo">${esc(it.garantia.motivo)}</textarea></label></div>
    <div class="bar" style="margin-top:8px"><button class="btn p" data-act="garGuardar">Guardar diagnóstico</button>${garCubre(it)==='no'?'<button class="btn wa" data-act="garAvisoWa">Avisar por WhatsApp de que no está cubierta</button>':''}</div></div>`:''}
  ${!it.garantia&&it.fEntrega&&!it.salida?`<div class="bar card"><span>Recogido el <b>${fd(it.fEntrega)}</b> · garantía hasta el <b>${fd(garHasta(it))}</b>${today()>garHasta(it)?' <span class="alm">(vencida)</span>':''}</span><span class="sp"></span><button class="btn" data-act="garNueva">↩ Vuelve en garantía (${esc(siguienteR(it))})</button></div>`:''}
  ${a.importe?`<div class="warn">Almacenaje: ${a.dias} días × ${eur(a.rate)} = <b>${eur(a.importe)}</b> (aviso del ${fd(it.fAviso)}).</div>`:''}
  <div class="card"><dl class="kv">
    ${dl('Recibido',fd(it.fRec)+(persona(it.recibe)?' · por '+persona(it.recibe).nombre:''))}${(p=>p?dl('Plazo',(p.nivel==='vencido'?'⛔ ':p.nivel==='pronto'?'⏳ ':'')+plazoTxt(p)):'')(plazoPresu(it))}${(r=>{const t=retEtq(r);return t?'<dt>Atención</dt><dd>'+t+'</dd>':''})(retraso(it))}${dl('Cliente',it.cli.nombre)}${dl('Teléfono',[it.cli.tel,it.cli.tel2].filter(Boolean).join(' · '))}${dl('Email',it.cli.email)}
    ${dl('Aparato',apTxt(it.ap))}${dl('Nº de serie',it.ap.nserie)}${dl('Accesorios',it.ap.acc)}
    ${dl('Estado visible',it.ap.estado)}${it.ap.manip==='si'?'<dt>Manipulado</dt><dd><b>Sí, abierto o manipulado antes</b></dd>':''}${dl('Avería indicada',it.ap.averia)}
    ${dl('Revisión',it.op.revPago?eur(num(it.op.rev))+' pagada ('+it.op.revPago+')':'No pagada')}${dl('Renuncia presupuesto',it.op.renuncia?'Autoriza hasta '+eur(num(it.op.renuncia)):'')}${dl('Transporte',transpL(it).map(x=>(x.k==='ida'?'recogida':'entrega')+' '+eur(x.imp)+(x.k==='ida'&&webIda(it)?' (ya pagada en la web)':'')).join(' · '))}${it.web?dl('Recogida web','Pedido '+it.web.pedido+[it.web.transp,it.web.seg].filter(Boolean).map(x=>' · '+x).join('')):''}
  </dl>
  ${it.firmaPend?`<div class="warn" style="margin-top:10px">⏳ Esperando la firma de ${FIRN[it.firmaPend.tipo]} en el móvil del taller… <button class="btn" data-act="firmaCancel">Anular</button></div>`:''}
  <div class="sigrow">${sigOk(it.firma)?`<img class="sigimg" src="${esc(it.firma.img)}" alt="Firma del cliente"><span class="note">Firmado el ${fdt(it.firma.t)}</span><button class="btn" data-act="firmaR">Volver a firmar</button><button class="btn d" data-act="firmaRdel">Borrar firma</button>`
    :`<button class="btn p" data-act="firmaR">✍ Firma del cliente</button><span class="note">Opcional: el cliente firma con el dedo y la firma sale impresa. Si no, el resguardo sale con el hueco para firmar con bolígrafo.</span>`}<button class="hl" data-help="firma" aria-label="Ayuda">?</button></div>
  <div class="bar" style="margin-top:12px"><button class="btn p" data-act="pResg">🖨 Imprimir resguardo</button><button class="btn wa" data-act="pdfResg">PDF / WhatsApp</button><button class="btn" data-act="mailResg">Email</button>
    <span class="sp"></span><label style="flex-direction:row;align-items:center;gap:6px">Etiquetas<select id="netq" style="width:120px">${[0,1,2,3,4].map(n=>`<option value="${n}"${n===nEtq(it)?' selected':''}>${n===0?'0 (ninguna)':n}</option>`).join('')}</select></label>
    <button class="btn" data-act="etq">🏷 Imprimir etiquetas</button><button class="hl" data-help="etiquetas" aria-label="Ayuda">?</button></div></div>

  <div class="card"><h3>Fotos de entrada<button class="hl" data-help="fotos" aria-label="Ayuda">?</button></h3>
    ${cloudOn()?'<div class="fotos" id="fotobox"><span class="note">Cargando fotos…</span></div>':`<div class="fotos">${(it.fotos||[]).map((f,i)=>`<figure><input type="checkbox" class="fsel" data-fsel="${i}" title="Marcar para enviar" aria-label="Marcar foto ${i+1} para enviar"><img src="${f}" alt="Foto ${i+1}"><button data-fdel="${i}" aria-label="Borrar foto">✕</button></figure>`).join('')||'<span class="note">Sin fotos. Haz 2 o 3 al recibir el aparato.</span>'}</div>`}
    <div class="bar" style="margin-top:10px"><label class="btn" style="display:inline-flex">📷 Añadir fotos<input type="file" id="fotoin" accept="image/*" capture="environment" multiple hidden></label><button class="btn wa" data-act="fotosWa">📤 Enviar fotos por WhatsApp</button></div>
    <div class="note">Marca ☑ las fotos que quieres enviar; si no marcas ninguna, se envían todas.</div></div>

  <div class="card"><h3>${it.op?.presu?'Presupuesto':'Importe de la reparación (sin presupuesto previo)'} · tarifa ${esc(s.nombre)}: ${eur(s.tarifa)}/h + IVA<button class="hl" data-help="presupuesto" aria-label="Ayuda">?</button></h3>
    <label>Diagnóstico de la avería<textarea id="p_diag">${esc(p.diag)}</textarea></label>
    <label>ℹ️ No incluido en el presupuesto (opcional) <span class="note">· p. ej. «La báscula no pesa bien porque la carcasa inferior está rota. Si quiere, se lo presupuestamos aparte.» Sale separado, para que no se confunda con lo que se cobra.</span><textarea id="p_noinc" rows="2">${esc(p.noinc||'')}</textarea></label>
    <label class="chk"><input type="checkbox" id="p_sinav"${p.sinAveria?' checked':''}> 🔍 No se encuentra avería: solo se cobra la revisión (la factura dirá «Revisión y diagnóstico: no se encuentra avería», sin garantía de reparación)</label>
    <label class="chk"><input type="checkbox" id="p_fotos"${p.fotosPdf?' checked':''}> 📷 Añadir las fotos al PDF del presupuesto (las marcadas ☑, o todas)</label>
    <table class="ln"><thead><tr><th>Tipo</th><th>Descripción</th><th>Cant. / horas</th><th>Precio sin IVA</th><th>Con IVA</th><th></th></tr></thead><tbody>${lineas}</tbody></table>
    <div class="bar" style="margin:10px 0"><button class="btn" data-add="mo">+ Mano de obra</button><button class="btn" data-add="rep">+ Repuesto</button><button class="btn" data-add="otro">+ Otro</button>
      <select id="plt" style="flex:0 1 220px"><option value="">${plantillas().length?'📋 Plantilla…':'📋 (sin plantillas)'}</option>${plantillas().map((x,i)=>`<option value="${i}">${esc(x.n)}</option>`).join('')}</select><button class="btn" data-act="pltAdd">Añadir</button><button class="btn" data-act="pltSave" title="Guarda estas líneas como plantilla">💾 Guardar como plantilla</button></div>
    <div class="grid">${F('p_fEnt','Fecha prevista de entrega reparado',p.fEnt||'','type="date"')}${F('p_fecha','Fecha del presupuesto',p.fecha||today(),'type="date"')}${selPersona('p_resp','Firma el presupuesto (ELDOMTECS)',p.resp!==undefined?p.resp:(yoValido()||it.recibe||''))}</div>
    <div id="totbox" style="margin-top:12px">${totHTML(it)}</div>
    <div class="bar" style="margin-top:12px"><button class="btn p" data-act="pGuardar">Guardar presupuesto</button><button class="btn" data-act="pPrint">🖨 Imprimir</button>
      <button class="btn wa" data-act="pWa">WhatsApp</button><button class="btn" data-act="pMail">Email</button><button class="btn" data-act="pShare">Compartir PDF</button><button class="btn" data-act="pDado">Dado en mano / por teléfono</button></div>
    <div class="sigrow">${sigOk(it.firmaPresu)?`<img class="sigimg" src="${esc(it.firmaPresu.img)}" alt="Firma de aceptación"><span class="note">Presupuesto aceptado y firmado el ${fdt(it.firmaPresu.t)}</span><button class="btn d" data-act="firmaPdel">Borrar firma</button>`
      :`<button class="btn" data-act="firmaP">✍ Firma de aceptación del cliente</button><span class="note">Si el cliente acepta en el taller, firma aquí: queda aceptado y la firma sale en el presupuesto impreso.</span>`}</div>
    ${(p.envios||[]).length?`<p class="note">Enviado: ${p.envios.map(x=>fd(x.f)+' por '+x.m).join(' · ')}</p>`:''}
  </div>

  <div class="card"><h3>Seguimiento<button class="hl" data-help="seguimiento" aria-label="Ayuda">?</button></h3>
    <div class="grid">
      ${S('ac_estado','Respuesta del cliente',it.acept?.estado||'pend',[['pend','Pendiente'],['piensa','Se lo está pensando'],['si','Aceptado'],['no','Rechazado']])}
      ${F('ac_llamar','📞 Volver a llamar el',it.acept?.llamar||'','type="date" title="Si se lo está pensando: la app te lo recuerda ese día en 📋 Pendiente (por defecto, 3 días hábiles)"')}
      ${F('ac_fecha','Fecha de la respuesta',it.acept?.fecha||'','type="date"')}
      ${S('ac_medio','Medio de la aceptación',it.acept?.medio||'',[['','—'],['WhatsApp','Respuesta por WhatsApp'],['Email','Respuesta por email'],['Firma','Firma en el taller'],['Teléfono','Por teléfono (confirmar por escrito)']])}
      ${F('fRep','Fecha de reparación',it.fRep||'','type="date"')}
      ${F('fAviso','Aviso de «aparato listo»',it.fAviso||'','type="date"')}
      ${F('fEntrega','Fecha de entrega al cliente',it.fEntrega||'','type="date"')}
      ${(it.facturas||[]).length?`<label>Nº de factura<input id="factura" value="${esc(it.factura||'')}" readonly></label>`:F('factura','Nº de factura (si se hizo fuera de la app)',it.factura||'')}
    </div>
    ${it.op?.recPend?`<div class="warn" style="margin-top:8px">🚚 Recogida pendiente${it.op.trFecha?' para el '+fd(it.op.trFecha):''}: ${esc([it.cli.dom,it.cli.cp].filter(Boolean).join(', ')||'sin dirección')}${it.cli.tel?' · '+esc(it.cli.tel):''} <button class="btn p" data-act="recogido">✔ Recogido</button></div>`:''}
    <div class="bar" style="margin-top:8px">${!it.fRep&&it.acept?.estado!=='no'?'<button class="btn" data-act="repHoy">✔ Reparado hoy</button>':''}${it.fRep?`<span>🔧 Reparado por <b>${esc(it.tec?.nombre||'— sin apuntar')}</b></span><button class="btn" data-act="tecCambiar">${it.tec?'Cambiar técnico':'Apuntar técnico'}</button>`:''}</div>
    <div class="grid" style="margin-top:6px;align-items:end">${C('pz_on','📦 Esperando piezas (justifica el retraso)',it.piezas?.on)}${F('pz_nota','Pieza / proveedor',it.piezas?.nota||'')}</div>
    ${it.piezas?.on?`<p class="note">Esperando piezas desde el ${fd(it.piezas.desde)}. Al desmarcar la casilla, el plazo de ${RET_DIAS} días vuelve a empezar.</p>`:it.piezas?.hasta?`<p class="note">Piezas recibidas el ${fd(it.piezas.hasta)}.</p>`:''}
    <label style="margin-top:10px">Notas internas<textarea id="notas">${esc(it.notas)}</textarea></label>
    <div class="bar" style="margin-top:12px"><button class="btn p" data-act="segGuardar">Guardar seguimiento</button>
      <button class="btn wa" data-act="avisoWa">Avisar «listo» por WhatsApp</button><button class="btn" data-act="avisoMail">Avisar por email</button>
      <span class="sp"></span><button class="btn d" data-act="borrar">Borrar entrada</button></div>
    ${it.fAviso&&!it.fEntrega&&a.faltan!==undefined?`<p class="note">Almacenaje a partir del ${fd(addD(it.fAviso,31))} (${a.faltan} días).</p>`:''}
    ${it.fAviso&&!it.fEntrega&&!it.salida?(()=>{const r=recSig(it),L=it.recAvisos||[],d=diffD(it.fAviso,today());return`<div class="${r?.k==='recogFin'?'warn':'note'}" style="margin-top:8px"><b>📦 Sin recoger:</b> ${d} días desde el aviso.${L.length?' Enviado: '+L.map(x=>(x.t==='recogFin'?'aviso final':'recordatorio')+' el '+fd(x.f)).join(', ')+'.':''}${r?' Toca enviar el <b>'+r.txt+'</b>.':d<REC_DIAS?' El recordatorio se puede enviar a partir de '+REC_DIAS+' días.':''}
      <div class="bar" style="margin-top:6px"><button class="btn wa" data-act="recogWa">📩 Recordatorio de recogida</button>${d>=FIN_DIAS||L.length?'<button class="btn wa" data-act="recogFinWa">⚠️ Aviso final</button>':''}</div></div>`})():''}
  </div>
  ${respCard(it)}
  ${it.serie==='M'?msCard(it):facCard(it)+salCard(it)+envCard(it)}
  <div class="card"><h3>Historial<button class="hl" data-help="historial" aria-label="Ayuda">?</button></h3>
    ${(it.hist||[]).length?`<ol class="hist">${(it.hist||[]).slice().reverse().map(h=>{const d=new Date(h.t);return `<li><span>${pad(d.getDate())}/${pad(d.getMonth()+1)} ${pad(d.getHours())}:${pad(d.getMinutes())}</span><b>${esc(h.a)}</b><small>${esc(h.u)}</small></li>`}).join('')}</ol>`:'<p class="note">Sin cambios registrados.</p>'}
  </div>`;
}

function totHTML(it){
  if(garCubre(it)==='si')return `<div class="tot"><div class="big">Reparación en garantía</div><div class="big">0,00\u00a0€</div></div><p class="note">Las líneas quedan como registro de las piezas y el trabajo; no se cobran.</p>`;
  const pct=bonPctOf(it),b=bonAplica(it),S=calc(it,false),Cn=calc(it,true);
  const rows=k=>`<div>Base imponible</div><div>${eur(k.base)}</div>
    ${k.bon?`<div>Bonificación ${k.bonPct} % mano de obra</div><div>−${eur(k.bon)}</div>`:''}
    <div>IVA ${k.ivaPct} %</div><div>${eur(k.iva)}</div>`;
  const pend=k=>k.cuenta?`<div>Revisión ya abonada</div><div>−${eur(k.cuenta)}</div><div><b>Pendiente</b></div><div><b>${eur(k.pend)}</b></div>`:'';
  let h;
  if(!pct)h=`<div class="tot">${rows(S)}<div class="big">Total IVA incluido</div><div class="big">${eur(S.total)}</div>${pend(S)}</div>`;
  else if(b===true)h=`<div class="tot">${rows(Cn)}<div class="big">Total IVA incluido</div><div class="big">${eur(Cn.total)}</div>${pend(Cn)}</div><p class="note">Bonificación aplicada: ${it.cli.habitual?'cliente habitual':'aceptado dentro de plazo'}.</p>`;
  else if(b===false)h=`<div class="tot">${rows(S)}<div class="big">Total IVA incluido</div><div class="big">${eur(S.total)}</div>${pend(S)}</div><p class="note">Sin bonificación: ${it.acept?.estado==='no'?'presupuesto rechazado':'aceptado después del '+fd(bonLimite(it))}.</p>`;
  else h=`<div class="tot">${rows(S)}<div class="big">Total tarifa general</div><div class="big">${eur(S.total)}</div>
    <div class="big" style="color:var(--acc)">Si acepta hasta el ${fd(bonLimite(it))} (−${pct} % m. obra)</div><div class="big" style="color:var(--acc)">${eur(Cn.total)}</div>
    ${S.cuenta?`<div>Revisión ya abonada</div><div>−${eur(S.cuenta)}</div><div><b>Pendiente</b></div><div><b>${eur(S.pend)} / ${eur(Cn.pend)}</b></div>`:''}</div>`;
  const tot=calcA(it).total;
  return h+(it.op.renuncia&&tot>num(it.op.renuncia)?`<p class="warn">El total supera el máximo autorizado (${eur(num(it.op.renuncia))}). Hay que pedir conformidad al cliente.</p>`:'');
}
/* módulo control → js/mod-control.js */
const APP_VER='v57',APP_FECHA='30/12/2026';
const NOVEDADES=[
 ['v57','30/12/2026',['🧾 Desde el 01/01/2027, la revisión cobrada al dejar el aparato se factura en ese momento (factura de anticipo), como pide la norma. No se imprime otra hoja: el número de factura, la base, el IVA y el total salen en el propio resguardo.','Al entregar: si solo se cobra la revisión (sin avería o presupuesto rechazado), ya no hace falta otra factura. Si se repara, la factura final descuenta «Anticipo ya facturado en FS-…».','Si al crear la entrada no se pudo numerar (sin conexión), en la ficha sale «🧾 Facturar el anticipo».']],
 ['v56','30/12/2026',['🔍 Presupuesto → casilla «No se encuentra avería»: la factura pone «Revisión y diagnóstico: no se encuentra avería» y descuenta lo pagado a cuenta (a pagar 0 €).','🧾 Las facturas que solo llevan revisión, almacenaje o transporte ya no imprimen la «Garantía de la reparación», porque no hay reparación.']],
 ['v55','30/12/2026',['📦 Nuevo apartado ALMACÉN (en el menú): aparatos cedidos por clientes, abandonados (15 días después del aviso final), en almacenaje y donados. Para cada uno eliges el destino: 🔩 para piezas, 💶 reparar y vender (pasa a Usados con documento de cesión, reutilizando la aceptación del cliente), ♻️ reciclaje o ↩️ devuelto al cliente.','🏷 Las entradas cedidas ya no salen como «Entregado»: salen como «Cedido al taller» (y las vendidas para piezas, «Comprado para piezas»). Hay filtro para buscarlas.','🔧 Al pulsar «Reparado hoy» se elige quién ha hecho la reparación (por defecto, quien usa la app). Se ve en la ficha y se puede cambiar.','📊 Panel de control → Técnicos: informe del mes con gráfico comparativo de reparaciones hechas y garantías que vuelven por técnico. Los primeros 7 días del mes muestra el mes anterior.','💬 El mensaje y la página web de «no lo quiero de vuelta» ya no hablan de portes: dicen que el aparato se queda con nosotros.','👤 Al abrir la app en el ordenador pregunta qué operario la usa. Su nombre sale arriba (👤) y en el historial; pulsando ahí se cambia. Cada operario puede tener contraseña opcional: Ajustes → Personal → «🔓 Poner contraseña». Se puede desactivar la pregunta en Ajustes.']],
 ['v54','29/12/2026',['🎁 Aparatos donados: en Usados, botón «Registrar aparato donado». Documento de CESIÓN GRATUITA firmado por quien lo dona (es suyo, lícito, libre de cargas y lo cede gratis). Queda a la venta (REBU con coste 0 €) o, si marcas «Solo para piezas», en Para piezas.','📦 Aparatos sin recoger: en la ficha, cuadro «Sin recoger» con los días desde el aviso, el almacenaje acumulado y los avisos enviados. Botones «📩 Recordatorio de recogida» (desde 15 días) y «⚠️ Aviso final» (desde 60 días, con 15 días para recoger y la opción de contestar «LO CEDO»).','📋 Pendiente → «Avisados sin recoger» dice qué aviso toca a cada uno.']],
 ['v53','29/12/2026',['💬 Presupuesto más claro por WhatsApp: empieza por el nombre del cliente y «Le escribe MASMASTERS Servicio Técnico», con el aparato y el día que lo dejó, para que sepa quién le escribe.','👉 El cliente contesta con una palabra: SÍ (lo reparamos), NO (lo montamos y puede recogerlo) o LLAMADME.','⏱ Plazo para contestar (5 días desde el primer envío, se cambia en Ajustes), separado de la validez del precio (30 días): el mensaje y el PDF dicen «su aparato está abierto esperando su respuesta, contéstenos antes del…».','ℹ️ Nuevo cuadro «No incluido en el presupuesto» para avisos como «la báscula no pesa porque la carcasa está rota»: sale aparte en el mensaje y en el PDF.','📞 Si el cliente no contesta, a los 2 días hábiles el presupuesto sale en 📋 Pendiente → «Llamar hoy», con su teléfono y si ya acabó el plazo.','📌 El resguardo por WhatsApp pide al cliente que guarde el número como MASMASTERS: por ahí le llegará el presupuesto.','📅 Resguardo: la fecha prevista del presupuesto se pone a 5 días hábiles (sin fines de semana ni festivos), el máximo legal; antes eran 5 días naturales y podía caer en domingo. Si el cliente renuncia al presupuesto, el resguardo imprime «Entrega prevista del aparato reparado».','📷 Fotos al cliente: en la ficha, botón «📤 Enviar fotos por WhatsApp». Marca ☑ las que quieras (o ninguna para enviar todas). En el ordenador se descargan y se abre su chat; en el móvil se abre el menú de compartir.','📄 En el presupuesto, casilla «Añadir las fotos al PDF»: el PDF lleva una página más con hasta 6 fotos.']],
 ['v52','28/12/2026',['🗂 Tablero en el ordenador: todas las columnas en una sola fila a lo ancho de la pantalla, sin huecos a los lados; cada columna tiene su propia barra de desplazamiento y las vacías ocupan menos.','🛡 Corregido: lo traído al taller y entregado desde el 28/12/2026 lleva 3 meses de garantía (antes salía con 6 ese día).','🔴 Los botones de borrar y anular (como «Borrar entrada») llevan un contorno rojo más marcado.']],
 ['v51','28/12/2026',['🔎 Ayuda con buscador «¿Cómo…?»: escribe lo que quieres hacer (por ejemplo «borrar una entrada» o «enviar el resguardo por WhatsApp») o pulsa una de las preguntas frecuentes, y te lleva al punto exacto de la ayuda.','🤔 Nueva respuesta del cliente «Se lo está pensando», con fecha para volver a llamar (por defecto 3 días hábiles). Ese día sale arriba en 📋 Pendiente («📞 Llamar hoy») y la tarjeta del Tablero lleva 🤔. Aviso cuando el presupuesto pasa de 30 días (caducado).','💬 WhatsApp: el recuadro explica cómo adjuntar el PDF (arrastrarlo desde ⬇ / Ctrl+J o 📎 → Documento) y se quita el botón de arrastrar, que WhatsApp no aceptaba. Si pulsas otra vez, el PDF no se descarga de nuevo: ya no salen copias (1), (2)…']],
 ['v50','28/12/2026',['🛡 Garantía según cómo llega el aparato: 3 meses lo traído al taller, 6 meses lo recogido con el formulario de la web (uso doméstico) y 3 meses en uso profesional. Ampliación opcional hasta 12 meses por 60,50 € para todos menos uso profesional (+9 meses en taller, +6 en web). Lo entregado antes del 28/12/2026 conserva lo que se le dio y lo ya facturado conserva lo que pone su factura. El resguardo, la factura y las condiciones salen con el plazo que toca.']],
 ['v49','28/12/2026',['💬 «PDF / WhatsApp» abre ahora directamente el chat del cliente con su número y el mensaje ya escrito (resguardo, presupuesto y factura). El PDF se guarda en Descargas y sale un recuadro para arrastrarlo al chat; en el móvil se adjunta con 📎 → Documento. Si el cliente no tiene teléfono, sale el menú de compartir de siempre.']],
 ['v48','26/12/2026',['🚚 Recogidas de la web: cuando un cliente paga la recogida en masmasters.es aparece sola en la pestaña «Recogidas», con sus datos, la avería y la foto. Se apuntan el transportista, el nº de seguimiento y las fechas, y se puede avisar al cliente por WhatsApp.','Al llegar la máquina, «✔ Recibido en el taller» crea la entrada TM con todos los datos. Lo pagado en la web (revisión y recogida) sale descontado en el presupuesto y en la factura, y cuenta en la Caja el día del pago.','📦 Envío de vuelta, se repare o no: tarjeta «Envío al cliente» en la ficha con el cobro previo (enlace de pago con tarjeta o transferencia), etiqueta de envío de 100 × 150 mm, aviso al transportista, seguimiento y confirmación del cliente al recibirlo.','♻️ Presupuesto rechazado y el cliente no quiere el aparato de vuelta, o lo vende al taller para piezas: se elige en la ficha, el cliente lo acepta por escrito (enlace o firma en pantalla) y la entrada se cierra sin envío. Si lo vende, el documento de compra sale ya relleno en «Usados».','🛡 Garantía de la reparación: 6 meses para particulares, ampliable a 12 por 60,50 €; 3 meses en uso profesional o no doméstico, sin ampliación. Cambia en resguardos, presupuestos, facturas y respuestas. Lo entregado antes del 26/12/2026 conserva sus 3 meses.']],
 ['v47','23/12/2026',['📅 Resúmenes anuales en Gastos (abajo del todo): modelo 390 (IVA del año por tipos, deducible y resultado de cada trimestre), 180 (retenciones del alquiler por arrendador), 190 (retenciones de profesionales) y 347 (clientes y proveedores de más de 3.005,06 € con el reparto por trimestres). Se descarga en Excel / CSV para presentar o enviar al asesor.']],
 ['v46','23/12/2026',['📋 Panel «Pendiente»: en el móvil aparece solo al abrir la app (como mucho cada 3 horas) con lo que hay por hacer: atrasadas, recogidas y entregas, por reparar, esperando piezas, presupuestos sin respuesta, por presupuestar, reparados sin avisar, avisados sin recoger e impuestos que vencen en 15 días o menos. Toca una línea para abrir la ficha. Arriba, el botón 📋 con el número lo abre en cualquier aparato.','🚚 Recogidas y entregas: nueva columna en el Tablero. En la entrada, marca «El aparato aún NO está en el taller» y pon la fecha prevista; en la ficha, «✔ Recogido» lo pasa a «Por presupuestar». Los reparados con entrega a domicilio aparecen ahí para llevarlos. Las tarjetas con transporte llevan 🚚.','💶 Caja: nueva pestaña con lo cobrado cada día por efectivo, tarjeta y transferencia (revisiones a cuenta, facturas, ventas y compras de usados) y cierre de caja con el efectivo contado y la diferencia. Se puede imprimir.','«Entregar y facturar» pregunta ahora cómo ha pagado el cliente (efectivo, tarjeta o transferencia) antes de emitir la factura.']],
 ['v45.6','22/12/2026',['Entradas MS (manual) privadas: solo se ven en Modo Dios (no salen en Entradas, Tablero, avisos, escáner ni búsquedas de clientes sin él). Tienen un cuadro de notas privadas cifradas y un botón para borrarlas del todo, también de la nube. Las MS no se facturan.','Al borrar cualquier entrada, su contenido se elimina también de la nube (antes solo se marcaba como borrada).']],
 ['v45.5','18/12/2026',['Facturas de venta de usados: llevan al dorso las condiciones generales de venta (garantía pactada, qué cubre y qué no, devoluciones, transporte e instalación, REBU, protección de datos) con casilla de firma del comprador. Imprimir a doble cara.']],
 ['v45.4','18/12/2026',['Tablero en el móvil: las columnas vacías se quedan en una franja fina con el nombre en vertical, y las demás ya no ocupan toda la altura de la pantalla.']],
 ['v45.3','18/12/2026',['Verifactu preparado pero DESACTIVADO: huella encadenada, QR tributario y registros para Hacienda listos para cuando sea obligatorio (anunciado: octubre de 2028). De momento no cambia nada en las facturas. En Ajustes (Modo Dios) hay una simulación con las facturas ya emitidas.']],
 ['v45.2','17/12/2026',['Presupuesto y facturas (también las de usados): la cabecera lleva ahora «MASMASTERS · SERVICIO TÉCNICO», igual que el resguardo.']],
 ['v45.1','17/12/2026',['Resguardo: la cabecera lleva ahora «MASMASTERS · SERVICIO TÉCNICO» en el hueco central, también en el PDF del cliente.']],
 ['v45','17/12/2026',['🚚 Transporte en la entrada: casillas «Recogida a domicilio (ida)» y «Entrega a domicilio (vuelta)», cada una con su importe (IVA incluido). Los precios habituales se ponen en Ajustes → General y se rellenan solos al marcar la casilla. Sale en el resguardo, en la ficha, en el presupuesto (total con transporte) y pasa sola a la factura.','DNI y NIE: al escribir los números, la app propone la letra. Pulsa Intro (o toca la propuesta) y se pone. Funciona en clientes, usados y gastos.','📇 Datos importantes (solo en Modo Dios): teléfonos, cuentas, proveedores, contratos, números de cliente… Cifrados con la contraseña del Modo Dios: la nube solo guarda texto ilegible. Tocar un teléfono llama; 📋 copia el dato.']],
 ['v44','15/12/2026',['Seguridad (Modo Dios → Ajustes): lista de aparatos con la app y «🧨 Borrar a distancia» un aparato perdido o robado, aunque esté sin conexión en ese momento: se borra en cuanto se conecta.','«Proteger este aparato»: datos locales cifrados; sin internet piden PIN. 5 fallos o el PIN de pánico borran el aparato.','Contraseña del Modo Dios más segura (PBKDF2 con sal aleatoria, mínimo 8 caracteres, espera de 5 minutos tras 5 fallos). La antigua se convierte sola al usarla.','Ayuda de seguridad visible solo en Modo Dios.']],
 ['v43','14/12/2026',['Cartel exterior: imagen opcional (logo, pictograma o foto) que se reduce a 80 × 40 y alterna con el texto.','Cartel: cuando está cerrado muestra «Abrimos mañana a las 9:30» (o el día que toque), igual que el firmware v0.5.','La vista previa del cartel se comporta igual que el panel real.']],
 ['v42.1','14/12/2026',['Resguardo en PDF para el cliente (WhatsApp o email): una sola hoja A4, arriba su ejemplar y abajo las condiciones generales. El resguardo impreso no cambia (ejemplar del taller y del cliente, y las condiciones detrás).']],
 ['v42','14/12/2026',['Historial de facturas antiguas: se importa el Excel de Contasimple (Exportación avanzada) y queda para consultar. Registro → «📜 Historial de facturas antiguas».','Búsqueda por nombre, NIF, teléfono, nº de factura o reparación, con detalle de cada factura, cobros y garantía orientativa.','Al escribir el NIF de un cliente antiguo, la app rellena sus datos y enseña sus facturas anteriores.','Nuevo módulo mod-historial.js y tabla sat_hist en Supabase.']],
 ['v41.1','13/12/2026',['La pestaña «Gastos» se ve siempre. Al entrar pide la contraseña del Modo Dios una sola vez, hasta que cierres la app.']],
 ['v41','13/12/2026',['Nueva pestaña «Gastos»: apunta facturas, tickets y recibos con su foto o PDF (justificante). La app puede leer los datos de la foto del ticket.','Trimestre: borradores de los modelos 303 (IVA), 115 (retención del alquiler) y 111 (retenciones a profesionales) con sus casillas y plazos, juntando las facturas emitidas en la app y los gastos.','Alquiler del local: se configura una vez y cada mes se crea el recibo con su IVA y su retención. La app avisa si falta algún mes.','Exportación del trimestre: libro de facturas recibidas (Excel), zip con todos los justificantes y resumen en PDF.','Nuevo módulo mod-gastos.js. Hay que ejecutar el supabase.sql nuevo (tablas de gastos).']],
 ['v40','12/12/2026',['La app se divide en archivos: núcleo (core.js) y módulos aparte (facturas, usados, etiquetas, reconocedor y panel del local). Cada módulo tiene su versión, que se ve en Ayuda → Acerca de. Para un cambio en un módulo basta con subir ese archivo y sw.js.','Las librerías grandes (PDF, nube, QR, NIIMBOT) van en archivos propios: el navegador las guarda y la app carga más rápido.','Sin cambios en el funcionamiento.']],
 ['v39','12/12/2026',['Icono nuevo de la app: fondo rojo vino, anillo verde, pulso blanco grande y «SAT». Para verlo en el móvil puede hacer falta quitar el acceso directo y volver a instalar la app.']],
 ['v38','12/12/2026',['Resguardo: las condiciones del dorso se imprimen solo detrás del ejemplar del cliente; la mitad del taller queda en blanco para ahorrar tinta. Se puede volver a imprimir en las dos mitades desde Ajustes.']],
 ['v37','12/12/2026',['La numeración manual lleva el prefijo MS- (por ejemplo MS-154).','Aviso si el aparato es una Thermomix y la numeración está en Manual: se muestra al momento y se pide confirmación al guardar.']],
 ['v36','11/12/2026',['Serie TM solo para Thermomix y serie G para todo lo demás: la app la elige sola según el tipo de aparato.','Nuevo modo de numeración «Manual»: el operario escribe el número (se propone el último manual + 1), sale en el resguardo y en la etiqueta, y no se puede repetir.','La tarifa y el máximo legal de la revisión dependen del tipo de aparato: placas y cafeteras superautomáticas siguen como línea electrónica aunque se numeren en la serie G.']],
 ['v35','10/12/2026',['Nueva pestaña «🎛 Control»: panel tipo cuadro de máquina con el cartel exterior, la persiana, la ventilación, la luz exterior, el estado de la alarma y la calidad del aire. De momento solo funciona el cartel; los demás mandos se activarán al instalar cada módulo.','Vista sencilla para el día a día: Usados, Registro y Ajustes solo aparecen con el Modo Dios activado (mando plateado).']],
 ['v34','09/12/2026',['Impresora de etiquetas NIIMBOT D110_M por Bluetooth: vista previa e impresión directa desde la app (Ajustes → Etiquetas → Probar la impresora).','Marcas en la lista: Samsung, LG, Bosch y Siemens para lavadoras, secadoras, frigoríficos y lavaplatos; Jura, Saeco, Philips y De\'Longhi para cafeteras.','Vista previa del cartel con los textos centrados como en el panel.']],
 ['v33','09/12/2026',['Clientes y vendedores extranjeros: nuevo «Tipo de documento» (DNI/NIE/CIF, Pasaporte, Documento extranjero). Con pasaporte no se comprueba la letra y en los documentos sale «Pasaporte nº».','Números de IVA de empresas de la UE (DE…, FR…, IT…) reconocidos como NIF-IVA europeo, con enlace para comprobarlos en VIES.']],
 ['v32','09/12/2026',['Al escribir un DNI, NIE o CIF la app comprueba la letra o el dígito de control y avisa si no cuadra (también antes de emitir facturas y documentos de compra).','Si ese NIF ya está en una entrada, compra o factura anterior, rellena solo los datos vacíos: nombre, domicilio, CP, teléfono y email.','Documento de compra: corregido el cuadro de la firma.']],
 ['v31','09/12/2026',['Nueva pestaña «Usados»: compra de aparatos usados a particulares con documento de compra firmado (serie C) y venta con factura del régimen especial de bienes usados (REBU, serie FU) sin IVA desglosado. Garantía de 6 o 12 meses a elegir. Libro REBU con margen y cuota para el 303.']],
 ['v30','07/12/2026',['Nueva pestaña «Cartel»: controla desde la app el cartel LED exterior MASMASTERS. Automático ABIERTO/CERRADO según el horario, o mensajes con plantillas (vacaciones, festivo, vuelvo en X min…) y fecha de fin. Vista previa animada y botón «Publicar».']],
 ['v29','07/12/2026',['«Reconocer Thermomix por foto»: con una foto del aparato propone el modelo (TM21, TM31, TM5/TM6). Aprende de cada confirmación. Todo se hace en el propio aparato: la foto no se envía a ningún sitio.']],
 ['v28','07/12/2026',['Código de barras en la primera etiqueta (número sin el año, p. ej. TM-0001), en el resguardo, en el presupuesto y en la factura.','Botón «Escanear» (cámara del móvil Android o lector USB en el PC): al leer el código pregunta si das salida al aparato (con la factura: imprimir, WhatsApp o email) o, si ya se entregó, si vuelve por reclamación: muestra si está en garantía y abre la entrada con R.','«Leer la placa»: con una foto de la placa de características propone marca, modelo y nº de serie. Siempre opcional y revisado por ti.']],
 ['v27','07/12/2026',['Botón «Siguiente paso» con flecha roja y Tablero del taller por columnas.','Cliente conocido por teléfono, opciones habituales recordadas y plantillas de presupuesto.','«Entregar y facturar» en un paso y QR en las etiquetas para abrir la ficha con el móvil.','Modo Dios con contraseña (mando plateado de la cabecera).']],
 ['v26','07/12/2026',['Factura sin presupuesto previo: si el cliente renunció al presupuesto, se factura el importe de la reparación, con aviso si supera lo autorizado.']],
 ['v25','07/12/2026',['Aceptación del presupuesto «Por teléfono», con envío de una confirmación por WhatsApp para que quede por escrito.']],
 ['v24','07/12/2026',['Ampliación de garantía: +3 meses por 60,50 € (configurable), en la factura y tenida en cuenta en las vueltas en garantía.','El resguardo imprime solo las opciones elegidas.']],
 ['v23','07/12/2026',['Responder al cliente: respuestas preparadas a las preguntas habituales (presupuesto, plazo, garantía, horario, ubicación, aparcar…) con los datos de cada entrada, por WhatsApp o desde el móvil del taller.','Anotar en el historial lo que dice el cliente.','Respuestas propias, horario y texto de aparcar editables en Ajustes.']],
 ['v22','07/12/2026',['Fondo más visible.','Ajustes → «Empezar de cero»: borra todas las entradas de prueba en todos los aparatos y reinicia la numeración.']],
 ['v21.1','07/12/2026',['Condiciones del resguardo: la revisión se descuenta «si se efectúa la reparación».']],
 ['v21','07/12/2026',['Resguardo, presupuesto y factura por email con el PDF: en el móvil por «Compartir» (Gmail) con el email del cliente copiado; en el ordenador, PDF descargado y correo abierto. También se pueden mandar al móvil del taller.']],
 ['v20','07/12/2026',['El móvil del taller hace también de pad de firmas: el ordenador pide la firma y en el móvil se abre solo el panel para que firme el cliente.']],
 ['v19','07/12/2026',['Resguardo, presupuesto y factura en PDF por WhatsApp, con casilla de consentimiento del cliente (sale en el resguardo).','Móvil de WhatsApp del taller: desde el ordenador se mandan los envíos al móvil dedicado, que los envía con un toque.','Cláusula 10 del resguardo y página de privacidad actualizadas.']],
 ['v18','06/12/2026',['Estados nuevos: Pendiente de presupuesto / Pendiente de reparar (en lugar de Recibido) y Reparado. Presupuestado solo cuando se ha dado al cliente.','Casilla «Esperando piezas» que justifica el retraso.','Aviso de retrasos injustificados de más de 5 días laborables en cada estado, y recordatorio para llamar al cliente si no responde al presupuesto.']],
 ['v17.1','06/12/2026',['El borrador y las facturas se ven dentro de la app, con botones para imprimir o descargar el PDF.']],
 ['v17','06/12/2026',['Facturas: simplificada o completa según los datos del cliente, el importe (más de 400 €) y si es empresa o profesional. Numeración de la nube sin huecos, rectificativas, PDF y WhatsApp.','Libro de facturas emitidas en Excel y PDF de todas las facturas del periodo para la gestoría (en Registro).','Casilla «Empresa o profesional» en los datos del cliente.']],
 ['v16','06/12/2026',['Fondo de la app con fotos del taller muy difuminadas: la estantería de Thermomix, una TM5 y una TM31.']],
 ['v15','06/12/2026',['Mano de obra única: 60,50 €/h IVA incluido (50 € + IVA) en todos los aparatos. Se suprime la bonificación y el cliente habitual.','Thermomix, placas y cafeteras superautomáticas pasan a línea electrónica (RD 58/1988, art. 3.5): la revisión de 20 € queda dentro del máximo legal. En Ajustes, cada serie tiene su tipo de aparato.','«Piezas no originales» pasa a llamarse «piezas compatibles».']],
 ['v14','06/12/2026',['Copias de seguridad completas, con fotos: en el ordenador se guardan solas cada semana en la carpeta que elijas; aviso rojo si la última tiene más de 7 días.','Aviso del plazo legal del presupuesto: naranja desde el 3.er día hábil, rojo desde el 5.º, en la lista y en la ficha.','Resumen del mes en Registro: entradas, presupuestos, % aceptados, importe, bonificaciones y aparatos sin recoger.']],
 ['v13','06/12/2026',['Tipo, marca y modelo con listas desplegables que funcionan en el móvil y dejan escribir cualquier cosa.','Thermomix pone la marca sola y ofrece los modelos TM21 a TM7; las cafeteras ofrecen Saeco, Philips, Jura y De\'Longhi con sus modelos; las placas, sus marcas.','El tipo de aparato elige la serie TM o G en las entradas nuevas.','Número de versión en la cabecera, Novedades y Acerca de en la Ayuda.']],
 ['v12','05/12/2026',['Arreglado el pad de firma en el móvil: ya no se desplaza ni bloquea la app; el botón Atrás lo cierra.']],
 ['v1–v11','dic. 2026',['Resguardo, presupuestos por WhatsApp y email, etiquetas, sincronización entre 2 móviles y 2 ordenadores, firmas del personal, registro por colores y vuelta en garantía con R.']]
];
/* v51: buscador «¿Cómo…?» de la ayuda */
const COMO=[['hago una entrada nueva','nueva entrada'],['envío el resguardo por WhatsApp','pdf whatsapp'],['apunto que se lo piensa','se lo esta pensando'],['borro una entrada','borrar entrada'],
  ['hago la factura','entregar y facturar'],['registro una garantía','garantia'],['amplío la garantía','ampliacion de garantia'],['cierro la caja','cierre de caja'],['preparo el trimestre','trimestre 303'],
  ['apunto una recogida','recogida a domicilio'],['vendo un usado','venta usado'],['imprimo etiquetas','etiquetas'],['cobro el almacenaje','almacenaje']];
const SINON=[['elimin','borr'],['quit','borr'],['borr','borr'],['suprim','borr'],['wasa','whatsapp'],['wats','whatsapp'],['whats','whatsapp'],['wsp','whatsapp'],['guasa','whatsapp'],
  ['factur','factur'],['piens','pens'],['pens','pens'],['cerr','(cierr|cerr)'],['cierr','(cierr|cerr)'],['recib','(recib|resguardo)'],['ticket','simplificada'],['cobr','cobr'],['pag','(pag|cobr)'],
  ['garant','garant'],['arregl','repar'],['repar','repar'],['envi','(envi|whatsapp|email)'],['mand','(envi|whatsapp|email)'],['imprim','imprim'],['etiquet','etiquet'],['usad','usad'],['segunda','usad'],
  ['recog','recog'],['client','client'],['presup','presupuest'],['trimest','trimestr'],['impuest','(303|111|115|trimestr)'],['almacen','almacen'],['firm','firm'],['foto','foto']];
const hNorm=t=>String(t).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'');
const hStop=new Set('como hago hacer puedo se el la los las un una uno de del en al a y o que para por con mi me lo le es su sus esto este esta'.split(' '));
const hRaiz=w=>{for(const[p,r]of SINON)if(w.startsWith(p))return r;return w.length>5?w.slice(0,w.length-2):w};
function helpBuscar(q){
  const res=$('#h_res');if(!res)return;const ws=[...new Set(hNorm(q).split(/[^a-z0-9ñ]+/).filter(w=>w.length>1&&!hStop.has(w)).map(hRaiz))];
  if(!ws.length){res.innerHTML='';return}
  const res2=ws.map(w=>new RegExp(w)),need=Math.max(1,Math.ceil(ws.length*0.6)),out=[];
  document.querySelectorAll('.help details').forEach(d=>{const tit=d.querySelector('summary')?.textContent||'',tt=hNorm(tit);
    d.querySelectorAll('.b li, .b p').forEach(el=>{const t=hNorm(el.textContent);let m=0,sc=0;
      res2.forEach(re=>{const enT=re.test(tt);if(re.test(t)){m++;sc+=2}else if(enT)m++;if(enT)sc+=3});
      if(m>=need){const b=hNorm(el.querySelector('b')?.textContent||'');res2.forEach(re=>{if(re.test(b))sc+=3});out.push({sc:sc+m*2,d,el,tit})}})});
  out.sort((a,b)=>b.sc-a.sc);
  const mark=t=>{let h=esc(t.length>260?t.slice(0,260)+'…':t);return h};
  window.__hres=out.slice(0,8);
  res.innerHTML=out.length?out.slice(0,8).map((o,i)=>`<a href="#" class="hq-r" data-hr="${i}"><span class="note">${esc(o.tit)}</span><br>${mark(o.el.textContent.trim())}</a>`).join('')+(out.length>8?`<p class="note">y ${out.length-8} más: escribe algo más concreto.</p>`:'')
    :`<p class="note">No encuentro nada con esas palabras. Prueba con otras (por ejemplo «borrar», «factura», «garantía»).</p>`}
document.addEventListener('input',e=>{if(e.target.id==='h_q')helpBuscar(e.target.value)});
document.addEventListener('click',e=>{const c=e.target.closest('[data-hq]');if(c){const q=$('#h_q');const k=COMO.find(x=>x[0]===c.dataset.hq);q.value='¿Cómo '+c.dataset.hq+'?';helpBuscar(k?k[1]:c.dataset.hq);return}
  const r=e.target.closest('[data-hr]');if(!r)return;e.preventDefault();const o=(window.__hres||[])[+r.dataset.hr];if(!o)return;
  o.d.open=true;o.el.scrollIntoView({block:'center',behavior:'smooth'});o.el.classList.add('hq-flash');setTimeout(()=>o.el.classList.remove('hq-flash'),2500)});
function vHelp(){
  const c=DB.cfg,tm=c.ser.TM,g=c.ser.G,mx=s=>eur(revMax(s));
  const sec=(id,t,b)=>`<details id="h-${id}"><summary>${t}</summary><div class="b">${b}</div></details>`;
  return `<div class="help"><h2>Ayuda</h2>
  <div class="card hq"><label style="margin:0"><b>🔎 ¿Cómo…?</b><input id="h_q" type="search" placeholder="Escribe lo que quieres hacer: borrar una entrada, enviar el resguardo, cerrar la caja…" autocomplete="off"></label>
  <div class="hq-chips">${COMO.map(([q])=>`<button class="chip" data-hq="${esc(q)}">¿Cómo ${esc(q)}?</button>`).join('')}</div><div id="h_res"></div></div>
  <p class="note">O pulsa un tema para abrirlo. En cada bloque de la app, el botón <b>?</b> te trae directamente aquí.</p>
  ${sec('pendiente','📋 Pendiente, recogidas y caja',`<p><b>Pendiente:</b> el botón 📋 de arriba muestra cuántas cosas hay por hacer. Al pulsarlo sale la lista por grupos: atrasadas, recogidas y entregas, por reparar, esperando piezas, presupuestos sin respuesta, por presupuestar, reparados sin avisar, avisados sin recoger e impuestos que vencen pronto. Toca una línea para ir a su ficha. En el móvil la lista aparece sola al abrir la app, como mucho una vez cada 3 horas; «No mostrar hoy» la calla hasta mañana.</p>
  <p><b>Recogidas a domicilio:</b> al crear la entrada, marca «🚚 Recogida a domicilio (ida)» y «El aparato aún NO está en el taller», y pon la fecha prevista. La entrada sale en la primera columna del Tablero con la dirección y el teléfono. Cuando lo traigas, pulsa «✔ Recogido» en la ficha. Si marcaste la entrega a domicilio (vuelta), cuando avises de que está listo vuelve a esa columna para que lo lleves; al entregarlo, «Entregar y facturar».</p>
  <p><b>Caja:</b> la pestaña Caja suma lo cobrado cada día por forma de pago: revisiones a cuenta, facturas del taller y ventas de usados (las compras de usados restan). Al cerrar, escribe el fondo de caja y el efectivo contado: la app calcula la diferencia y la guarda. «Entregar y facturar» pregunta cómo ha pagado el cliente para que la caja salga bien.</p>`)}
  ${sec('diario','El día a día, paso a paso',`<ol>
    <li><b>Llega el cliente:</b> «+ Nueva entrada». Rellena cliente, aparato, avería y opciones, y comprueba «Recibido por». Guarda: se asigna el número (TM-… o G-…).</li>
    <li><b>Firma (opcional):</b> en la ficha, «✍ Firma del cliente» para que firme con el dedo. Si no, firmará con bolígrafo en el papel.</li>
    <li><b>Imprime el resguardo</b> a doble cara. Tu nombre y firma salen solos si están configurados (Ajustes → Personal). El cliente se lleva su mitad.</li>
    <li><b>Etiquetas:</b> elige cuántas (0 a 4) e imprímelas. Pega una en el aparato y otra en cada pieza separable.</li>
    <li><b>Haz 2 o 3 fotos</b> del aparato desde su ficha.</li>
    <li><b>Diagnostica y haz el presupuesto</b> en la ficha. Envíalo por WhatsApp, email o PDF.</li>
    <li><b>Cuando el cliente responda</b>, apunta en «Seguimiento» si acepta o rechaza, la fecha y el medio. Si acepta en el taller, puede firmar en pantalla con «✍ Firma de aceptación».</li>
    <li><b>Reparado:</b> pulsa «Avisar “listo” por WhatsApp». La fecha del aviso queda guardada y desde ahí cuenta el mes de almacenaje.</li>
    <li><b>Recoge:</b> pide el resguardo, pon la fecha de entrega y el nº de factura. La entrada pasa a «Entregado».</li></ol>
    <p>En «Entradas» ves por defecto lo que sigue en el taller. Usa el buscador (nº, nombre, teléfono, modelo) y el filtro de estado.</p>`)}
  ${sec('entrada','Nueva entrada y numeración',`<ul>
    <li><b>Serie TM</b> solo para <b>Thermomix</b>; <b>serie G</b> para todo lo demás (placas, cafeteras, lavadoras, frigoríficos…). La app elige la serie sola al poner el <b>tipo de aparato</b>. Cada serie lleva su propio contador y empieza de nuevo cada año.</li>
    <li><b>Manual (MS-), privada:</b> solo aparece con el Modo Dios activo. Las entradas MS solo se ven en Modo Dios, no se facturan, tienen notas privadas cifradas y se pueden borrar del todo. Para crearla, elige «MS · Manual» en Serie de numeración y escribe el número (la app propone el último manual + 1); el código queda como <b>MS-número</b>. Si el aparato es una Thermomix, la app avisa antes de guardar. Ese número sale en el resguardo y en la etiqueta. No toca los contadores TM y G y no deja repetir un número que ya exista.</li>
    <li>La <b>tarifa y el máximo de la revisión</b> van por tipo de aparato, no por la serie: Thermomix, placas y cafeteras superautomáticas siguen como línea electrónica (60 min) aunque se numeren en G.</li>
    <li><b>Tipo, marca y modelo:</b> pulsa la flecha ▾ para ver la lista o empieza a escribir para filtrarla. Si no está en la lista, escríbelo tal cual: se guarda igual y la próxima vez aparece como sugerencia. Al elegir <i>Thermomix</i> la marca se pone sola y el modelo ofrece TM21…TM7; con una cafetera salen Saeco, Philips, Jura y De'Longhi con sus modelos más comunes; con una placa electrónica, las marcas de aire acondicionado. El tipo también elige la serie (TM o G) en las entradas nuevas; puedes cambiarla a mano.</li>
    <li><b>Recibido por:</b> en los móviles se rellena solo con su dueño; en los ordenadores elige la persona. Su nombre y firma salen en el resguardo.</li>
    <li>Son obligatorios el nombre, el teléfono, el tipo de aparato y la avería.</li>
    <li><b>DNI / NIE:</b> escribe los números y la app propone la letra («↵ 12345678Z»). Pulsa <b>Intro</b> o toca la propuesta y se pone sola.</li>
    <li><b>🚚 Transporte:</b> en «Opciones del cliente» marca <b>Recogida a domicilio (ida)</b> y/o <b>Entrega a domicilio (vuelta)</b>. El importe (IVA incluido) se rellena con el precio de Ajustes → General y se puede cambiar. Sale en el resguardo, en el presupuesto y pasa sola a la factura. Si la entrega se decide después, márcala con «Editar datos». En una reparación en garantía cubierta no se cobra.</li>
    <li>El teléfono se usa para WhatsApp: vale con o sin espacios; si no lleva prefijo se añade el +34.</li>
    <li><b>Fecha prevista del presupuesto:</b> pon una fecha realista. Si se va a retrasar, avisa al cliente antes de esa fecha y anótalo en «Notas internas».</li>
    <li>Si te equivocas, «Editar datos» en la ficha. El número no cambia.</li></ul>
    <div class="ojo">El número de un año no se reutiliza. Para corregir el contador, ve a Ajustes → «Último número usado».</div>`)}
  ${sec('opciones','Opciones del cliente: presupuesto, renuncia, revisión',`<ul>
    <li><b>Presupuesto previo:</b> es un derecho del cliente. Márcalo si lo pide.</li>
    <li><b>Renuncia con importe máximo:</b> el cliente te autoriza a reparar sin presupuesto hasta esa cantidad (IVA incluido). Si el presupuesto la supera, la app te avisa y tienes que pedir conformidad.</li>
    <li><b>Piezas compatibles:</b> solo con su autorización escrita (esta casilla en el resguardo firmado).</li>
    <li><b>Pruebas que puedan alterar el aparato o su avería:</b> márcalo solo si el cliente lo autoriza. Sin esa autorización, si no acepta el presupuesto hay que devolver el aparato tal como llegó.</li>
    <li><b>Quiere las piezas sustituidas:</b> márcalo si las pide al dejar el aparato; se le entregan al recogerlo.</li>
    <li><b>Revisión:</b> se cobra a cuenta al dejar el aparato (efectivo, tarjeta o transferencia) y se descuenta si se repara. Ahora: ${esc(tm.nombre)} ${eur(tm.rev)} (máximo legal ${mx(tm)}); resto de aparatos ${eur(g.rev)}.</li>
    <li><b>Aparato grande:</b> lavadoras, frigoríficos… cambia el almacenaje a ${eur(c.almGrande)}/día.</li></ul>`)}
  ${sec('manip','Aparatos abiertos o manipulados',`<ul>
    <li>Revisa tornillos, precintos y marcas de herramienta <b>delante del cliente</b>.</li>
    <li>Si hay señales, marca «Sí» y descríbelo en «Estado visible» (p. ej. «faltan 2 tornillos de la base, precinto roto»). Haz fotos. Si no se aprecia nada, queda «No consta».</li>
    <li>La revisión no puede subir por estar manipulado: sigue el máximo legal. El tiempo extra sí puede ir en el presupuesto como horas de mano de obra si el cliente acepta.</li>
    <li>Si la manipulación compromete la seguridad, puedes no repararlo, explicando el motivo por escrito.</li></ul>`)}
  ${sec('fotos','Fotos',`<p>En la ficha, «Añadir fotos». En el móvil abre la cámara; en el PC deja elegir archivos. Se guardan reducidas para no ocupar mucho. Son tu prueba de cómo llegó el aparato.</p></p><p><b>Enviar fotos al cliente:</b> marca ☑ las fotos que quieras (si no marcas ninguna, van todas) y pulsa «📤 Enviar fotos por WhatsApp». En el ordenador se descargan y se abre su chat: arrástralas desde ⬇ (o Ctrl+J). En el móvil se abre el menú de compartir: elige WhatsApp y el cliente.</p><p><b>Fotos en el presupuesto:</b> marca la casilla «📷 Añadir las fotos al PDF del presupuesto» y el PDF lleva una página más con hasta 6 fotos.`)}
  ${sec('presupuesto','Presupuesto: cómo hacerlo y enviarlo',`<h4>Hacerlo</h4><ol>
    <li>Escribe el <b>diagnóstico</b>.</li>
    <li>Añade líneas: <b>+ Mano de obra</b> (se rellena la tarifa; pon las horas, p. ej. 1,5), <b>+ Repuesto</b> (descripción y precio <b>sin IVA</b>), <b>+ Otro</b>.</li>
    <li>Pon la <b>fecha prevista de entrega</b> y pulsa «Guardar presupuesto».</li></ol>
    <div class="ojo"><b>Plazo legal:</b> si el cliente pide presupuesto, la ley da 5 días hábiles desde la entrada. La app los cuenta (lunes a viernes, sin festivos): a partir del 3.º la entrada sale en naranja ⏳ y desde el 5.º en rojo ⛔, en la lista y en la ficha. El aviso desaparece al enviar el presupuesto, marcarlo «Dado en mano / por teléfono» o anotar la respuesta del cliente. Los festivos locales se ponen en Ajustes → Copias de seguridad.</div>
    <p>La app calcula la base, el IVA, el total y lo que queda por pagar descontando la revisión.</p>
    <h4>Enviarlo</h4><ul>
    <li><b>WhatsApp:</b> abre el chat del cliente con el presupuesto escrito. Revísalo y pulsa enviar en WhatsApp.</li>
    <li><b>Email:</b> abre tu programa de correo con el presupuesto escrito.</li>
    <li><b>Compartir PDF:</b> en el móvil abre el menú de compartir (WhatsApp, Gmail…) con el PDF adjunto; en el PC lo guarda en Descargas para que lo adjuntes.</li>
    <li><b>Imprimir:</b> en papel, con espacio para la firma de aceptación.</li></ul>
    <div class="tip">El mensaje empieza por el nombre del cliente y «Le escribe ${esc(DB.cfg.empresa.marca||'MASMASTERS Servicio Técnico')}», para que sepa quién es. Le pide que conteste con una palabra: <b>SÍ</b> (lo reparamos), <b>NO</b> (lo montamos y puede recogerlo) o <b>LLAMADME</b>. Ese «SÍ» escrito en el chat es su aceptación: anótala en «Respuesta del cliente».</div>
    <div class="tip"><b>Plazo para contestar</b> (${c.plazoResp??5} días desde el primer envío) y <b>validez del precio</b> (${c.validez} días) son cosas distintas: el plazo es para que no tengas el aparato abierto un mes esperando. Los dos se cambian en Ajustes.</div>
    <div class="tip"><b>ℹ️ No incluido:</b> lo que has visto pero no entra en el presupuesto (por ejemplo, una carcasa rota) va en su propio cuadro y sale aparte en el mensaje y en el PDF.</div>
    <div class="tip"><b>Si no contesta:</b> a los 2 días hábiles del envío, el presupuesto sale en 📋 Pendiente → «📞 Llamar hoy», con el teléfono y si ya ha acabado el plazo.</div>
    <div class="ojo">Si aparece otra avería después, haz un presupuesto nuevo y vuelve a pedir conformidad.</div>`)}
  ${sec('almacen','📦 Almacén',`<p>Aquí están los aparatos que se quedan en el taller:</p><ul>
    <li><b>♻️ Cedidos por clientes:</b> el cliente dijo «no lo quiero de vuelta» y lo aceptó por escrito (web o firma). Elige el destino.</li>
    <li><b>⛔ Abandonados:</b> han pasado ${FIN_PLAZO} días desde el «Aviso final» sin recogerlo. Antes de reciclarlo, desmontarlo o venderlo sin cesión firmada, consúltalo con tu asesor.</li>
    <li><b>⏳ En almacenaje:</b> avisados hace más de un mes; muestra los días y el importe.</li>
    <li><b>🎁 Donados:</b> los registrados en Usados con «Registrar aparato donado».</li></ul>
    <p><b>Destinos:</b> 🔩 para piezas · 💶 reparar y vender (abre Usados en Modo Dios con los datos ya puestos; si el cliente aceptó por escrito, no hace falta otra firma) · ♻️ reciclaje / punto limpio · ↩️ devuelto al cliente (se marca entregado). Todo queda en «Ya decidido» y se puede deshacer.</p>`)}
  ${sec('operario','👤 Operario al abrir la app',`<p>En el ordenador, cada vez que se abre la app pregunta <b>quién la está usando</b> (la lista son los operarios de Ajustes → Personal). Su nombre sale arriba (👤 Nombre) y en el historial de cada entrada, y es quien sale por defecto al marcar «Reparado». Para cambiar de operario, pulsa en 👤.</p><p><b>Contraseña opcional:</b> en Ajustes → Personal, botón «🔓 Poner contraseña» de cada persona (mínimo 4 caracteres). Si la tiene, se pide al elegirla. Se guarda cifrada (no se puede leer, solo comprobar). Para quitarla o cambiarla hay que saber la actual.</p><p>En los móviles no se pregunta: cada móvil tiene su dueño. Se puede desactivar con la casilla «Al abrir la app en el ordenador, preguntar qué operario la usa».</p>`)}
  ${sec('tecnicos','🔧 Técnicos e informe mensual',`<p>Al pulsar «✔ Reparado hoy» la app pregunta quién lo ha reparado (la lista son los operarios de Ajustes; sale primero quien usa la app). En la ficha pone «Reparado por…» y se puede cambiar.</p><p>En 🎛 Control → <b>📊 Técnicos</b> está el informe del mes: barras con las reparaciones de cada técnico y las garantías que vuelven (entradas en garantía del mes, contadas para quien hizo la reparación original). Los primeros 7 días del mes enseña el mes anterior, para el cierre.</p>`)}
  ${sec('seguimiento','Seguimiento, aviso y almacenaje',`<ul>
    <li><b>Borrar una entrada:</b> en la ficha, tarjeta «Seguimiento», botón rojo «Borrar entrada» (abajo a la derecha). Pide confirmación, se borra en todos los aparatos y no se puede deshacer. Si ya tiene factura no se puede borrar (hay que conservarla): se anula con una factura rectificativa. Su número no se reutiliza.</li>
    <li><b>Si el cliente se lo piensa:</b> en «Respuesta del cliente» elige «Se lo está pensando» y la fecha de «📞 Volver a llamar el» (si la dejas vacía, 3 días hábiles). Ese día sale arriba en 📋 Pendiente, en «📞 Llamar hoy», y la tarjeta del Tablero lleva 🤔. Al llamar: Aceptado, Rechazado u otra vez «se lo piensa» con nueva fecha; cada llamada queda en el historial. El presupuesto vale ${PRESU_VALIDEZ} días: pasado ese plazo la app lo marca como caducado.</li>
    <li><b>Estados:</b> Pendiente de presupuesto (o Pendiente de reparar si no pidió presupuesto) → Presupuestado (solo cuando se ha dado al cliente: WhatsApp, email, PDF o «Dado en mano / por teléfono») → Aceptado o Rechazado → Reparado → Avisado: listo → Entregado. Cambian solos según lo que rellenas.</li>
    <li><b>Respuesta del cliente:</b> Aceptado o Rechazado, con fecha y medio (WhatsApp, email, firma o teléfono). Si acepta <b>por teléfono</b>, al guardar la app ofrece enviarle por WhatsApp una confirmación con el importe: así la aceptación queda por escrito.</li>
    <li><b>Reparado:</b> pulsa «✔ Reparado hoy» o pon la fecha de reparación.</li>
    <li><b>Esperando piezas:</b> marca la casilla (y anota la pieza o el proveedor). Mientras está marcada, el aparato no cuenta como retrasado; al desmarcarla, el plazo vuelve a empezar.</li>
    <li><b>Retrasos:</b> la app vigila que ningún aparato pase más de ${RET_DIAS} días laborables en Pendiente de reparar, Aceptado, Rechazado (sin avisar) o Reparado (sin avisar). Naranja ⏳ desde el 3.er día, rojo ⛔ desde el 5.º, en la lista, en la ficha y en el aviso de arriba. Con el presupuesto enviado y sin respuesta 5 días, sale «📞 Llamar al cliente». El plazo del presupuesto tiene su propio aviso legal.</li>
    <li><b>Avisar «listo»:</b> envía el aviso por WhatsApp o email y apunta la fecha de hoy. Si avisas por teléfono, escribe la fecha a mano y pulsa «Guardar seguimiento».</li>
    <li><b>Almacenaje:</b> empieza 1 mes después del aviso: ${eur(c.alm)}/día (${eur(c.almGrande)}/día en aparatos grandes). La app lo calcula y lo muestra en rojo en la lista y en la ficha.</li>
    <li><b>Entrega:</b> fecha de entrega y nº de factura. Guarda los resguardos y presupuestos al menos 6 meses.</li>
    <li><b>Sin recoger (v54):</b> desde 15 días después del aviso, la ficha ofrece «📩 Recordatorio de recogida»; desde 60 días, «⚠️ Aviso final», que da 15 días más y ofrece al cliente cedértelo contestando «LO CEDO». Los avisos quedan guardados con fecha. Si lo cede, regístralo en Usados → «🎁 Registrar aparato donado». Antes de deshacerte de un aparato abandonado, consúltalo con tu asesor.</li></ul>`)}
  ${sec('etiquetas','Etiquetas con el número de entrada',`<ul>
    <li>En la ficha del aparato elige cuántas etiquetas (0 a 4) y pulsa «Imprimir etiquetas». Con <b>0 (ninguna)</b> no se imprime nada y queda anotado en el resguardo que no lleva etiquetas. Cada etiqueta lleva el número en grande y, debajo, la fecha, el nombre del cliente y «1/3, 2/3…».</li>
    <li>Pega una en el cuerpo del aparato y otra en cada pieza que se separe (vaso, depósito, tapa…). El número queda anotado en el resguardo.</li>
    <li><b>NIIMBOT D110_M (Bluetooth):</b> enciéndela con el rollo puesto. En Ajustes → Etiquetas elige «NIIMBOT D110_M», pon el tamaño del rollo (por ejemplo 40 × 12) y pulsa «Probar la impresora». La primera vez el navegador muestra la lista de impresoras Bluetooth: elige la que empieza por <b>D110</b>. Después, «Imprimir etiquetas» enseña la vista previa y el botón «Imprimir». Si se apaga, vuelve a conectar al imprimir. Funciona en Chrome o Edge del PC con Bluetooth y en Chrome de Android (no en iPhone).</li>
    <li>Si las etiquetas salen claras o muy negras, cambia la <b>intensidad</b> (1 a 5) en Ajustes → Etiquetas.</li>
    <li><b>Otra impresora (por ejemplo Brother QL-800):</b> instala el controlador de Brother. En la ventana de impresión elige la impresora QL-800, en «Más configuraciones» pon el tamaño de papel <b>17 mm × 54 mm</b> (o el de tu rollo), márgenes <b>Ninguno</b> y escala <b>100 %</b>. El navegador lo recuerda para la próxima vez.</li>
    <li>Si usas otro rollo, cambia el tamaño en Ajustes → Etiquetas.</li>
    <li><b>Código de barras:</b> la <b>primera</b> etiqueta lleva un código de barras y el número corto, sin el año (TM-0001), para que quepa. Pégala en el cuerpo del aparato. Las demás llevan el número completo (y el QR, si está activado). Se puede quitar en Ajustes → Etiquetas.</li></ul>
    <div class="ojo">Las etiquetas térmicas se oscurecen con el calor. No las pegues en zonas que se calienten durante las pruebas (resistencias, calderas).</div>`)}
  ${sec('imprimir','Imprimir el resguardo a doble cara',`<ul>
    <li>«Imprimir resguardo» → en la ventana de impresión elige <b>doble cara, volteo por el borde largo</b> y tamaño <b>100 %</b>.</li>
    <li>Si tu impresora no hace doble cara: imprime la página 1, vuelve a meter la hoja sin girarla de arriba abajo e imprime la página 2. Prueba antes con una hoja.</li>
    <li>«PDF del resguardo» te da el mismo documento en PDF.</li></ul>`)}
  ${sec('personal','Nombre y firma de ELDOMTECS',`<ol>
    <li>En <b>Ajustes → Personal de ELDOMTECS</b>, pulsa <b>+ Añadir persona</b>, escribe el nombre y pulsa <b>✍ Firmar</b>: cada persona firma una vez con el dedo.</li>
    <li>En <b>cada móvil</b>, en «Este aparato es de», elige a su dueño y pulsa <b>Guardar</b>. Las entradas y presupuestos hechos desde ese móvil salen con su nombre y su firma.</li>
    <li>En los <b>ordenadores</b>, deja «Elegir la persona en cada entrada». Al crear la entrada eliges en «Recibido por», y en el presupuesto, en «Firma el presupuesto».</li></ol>
    <p>Si se deja «Sin indicar», el resguardo y el presupuesto salen con el hueco para firmar a mano. Las firmas del personal se guardan en los ajustes y se sincronizan con todos los aparatos.</p>`)}
  ${sec('firma','Firma del cliente en pantalla',`<ul>
    <li><b>Es opcional.</b> Si no se usa, el resguardo sale con el hueco en blanco para firmar con bolígrafo.</li>
    <li><b>Resguardo:</b> al crear la entrada, pulsa <b>✍ Firma del cliente</b> en la ficha. Se abre un recuadro con el texto de conformidad; el cliente firma con el dedo (o con un lápiz táctil) y pulsa <b>Guardar firma</b>. Al imprimir, la firma sale en las dos copias del resguardo con la fecha y la hora.</li>
    <li><b>Aceptación del presupuesto:</b> si el cliente acepta en el taller, pulsa <b>✍ Firma de aceptación del cliente</b>. El texto indica el total que acepta. Al guardar, la entrada queda como «Aceptado» con medio «Firma» y la firma sale en el presupuesto impreso.</li>
    <li>Si la firma sale mal, <b>Borrar</b> dentro del recuadro, o <b>Volver a firmar</b> desde la ficha.</li>
    <li>En el móvil, firma con el teléfono en <b>horizontal</b>: el recuadro es más grande.</li>
    <li>La firma se guarda con la entrada, se sincroniza con los demás aparatos y queda en el historial.</li></ul>
    <div class="tip">Firma primero y después imprime: así el resguardo sale ya firmado y no hace falta firmar en papel.</div>`)}
  ${sec('nube','Sincronizar el móvil y el PC (nube)',`<p>Con la nube, el PC y el móvil trabajan sobre los mismos datos: haces las fotos y envías el WhatsApp desde el móvil e imprimes desde el PC. Los números de entrada los da el servidor, así que nunca se repiten.</p>
    <h4>Configuración (una sola vez)</h4><ol>
    <li>Crea una cuenta gratuita en <b>supabase.com</b> y un proyecto nuevo. En <b>Region</b> elige <b>Central EU (Frankfurt)</b>. Apunta la contraseña de la base de datos.</li>
    <li>En el proyecto: <b>SQL Editor → New query</b>, pega el contenido de <b>supabase.sql</b> y pulsa <b>Run</b>.</li>
    <li><b>Authentication → Users → Add user → Create new user</b>: pon el email y la contraseña del taller y marca <b>Auto Confirm User</b>.</li>
    <li><b>Authentication → Sign In / Providers</b>: desactiva <b>Allow new users to sign up</b>, para que nadie más pueda crearse una cuenta.</li>
    <li><b>Project Settings → API</b> (o «API Keys»): copia la <b>Project URL</b> y la clave <b>anon / publishable</b>. Nunca uses la clave <i>service_role</i> ni la <i>secret</i>.</li>
    <li>En la app del <b>PC</b>: Ajustes → Sincronización, rellena los cuatro campos y pulsa <b>Conectar</b>. Si la nube está vacía, se suben los datos del PC.</li>
    <li>Después, en el <b>móvil</b>, lo mismo. Si el móvil tenía entradas de prueba, se descartan y se usan las de la nube.</li></ol>
    <h4>En el día a día</h4><ul>
    <li>Se sincroniza sola cada 15 segundos, al volver a la app y al guardar. En la cabecera ves «☁ Sincronizado» y la hora.</li>
    <li>Sin internet puedes consultar y editar; los cambios se suben al volver la conexión. Para <b>crear una entrada nueva</b> y <b>subir fotos</b> hace falta conexión.</li>
    <li>Si dos personas cambian la misma entrada a la vez, la app <b>combina los cambios por apartados</b>: si en el móvil se añade el presupuesto y en el PC se guarda el seguimiento, se conservan los dos. Solo si dos personas cambian <b>el mismo apartado</b> a la vez (por ejemplo, el presupuesto), se queda el último que guarda.</li>
    <li>Pon un nombre a cada aparato (Ajustes → Sincronización) para saber en el historial desde dónde se hizo cada cosa.</li></ul>
    <div class="ojo">Los datos de clientes quedan en tu proyecto de Supabase. Acepta el acuerdo de tratamiento de datos (DPA) de Supabase y sigue haciendo una copia de vez en cuando.</div>`)}
  ${sec('registro','Registro interno por colores',`<p>La pestaña <b>Registro</b> muestra todas las entradas en una tabla, cada fila con el color de su estado:</p>
    <ul><li><span style="background:var(--r-pend);padding:1px 8px;border-radius:6px">Gris</span> Pendiente de presupuesto: el aparato está en el taller y aún no se ha dado el presupuesto.</li>
    <li><span style="background:var(--r-dado);padding:1px 8px;border-radius:6px">Amarillo</span> Presupuesto dado: enviado por WhatsApp, email o PDF, o marcado con «Dado en mano / por teléfono».</li>
    <li><span style="background:var(--r-si);padding:1px 8px;border-radius:6px">Verde</span> Aceptado.</li>
    <li><span style="background:var(--r-no);padding:1px 8px;border-radius:6px">Rojo</span> No aceptado.</li>
    <li><span style="background:var(--r-rec);padding:1px 8px;border-radius:6px">Azul</span> Recogido: tiene fecha de entrega.</li></ul>
    <p>Pulsa un color para ver solo esas entradas; filtra por mes o busca por nº, cliente, teléfono o factura. Pulsando una fila se abre su ficha. <b>Imprimir registro</b> saca la tabla en A4 apaisado con los mismos colores (activa «Gráficos de fondo» en la ventana de impresión).</p>
    <p>En la lista de «Entradas», el borde izquierdo de cada aparato lleva el mismo color.</p>
    <h4>Resumen del mes</h4><p>Encima de la tabla: entradas del mes (por serie), presupuestos hechos, % de aceptados, importe aceptado con IVA, aparatos recogidos y avisados sin recoger. Sin mes elegido muestra el mes actual; elige otro en el desplegable de meses.</p>`)}
  ${sec('escanear','Escanear un código',`<ul>
    <li>El código de barras sale en la primera etiqueta, en el resguardo (las dos partes), en el presupuesto y en la factura. El QR de las etiquetas también vale.</li>
    <li><b>En el móvil Android:</b> pulsa <b>▮▯▮ Escanear</b> arriba y apunta la cámara al código.</li>
    <li><b>En el ordenador:</b> con un <b>lector de códigos USB</b> basta con disparar sobre el código con la app abierta (sin estar escribiendo en una casilla). Sin lector, pulsa «Escanear» y escribe el número. La cámara del PC no lee códigos en Windows.</li>
    <li>Al leerlo se abre la ficha y la app pregunta qué hacer:<br>· <b>Aparato en el taller:</b> «Dar salida»: se entrega y, si hay importe, se emite la factura y eliges imprimirla, enviarla por WhatsApp o por email. Si la factura ya estaba hecha, te pregunta igualmente qué hacer con ella.<br>· <b>Aparato ya entregado</b> (el cliente vuelve con él): muestra la fecha de entrega, la factura y si <b>está en garantía o vencida</b>. «Vuelve por reclamación» abre la entrada nueva con <b>R</b> (TM-2026-0001R), igual que «↩ Vuelve en garantía». También puedes ver, imprimir o reenviar la factura.</li></ul>
    <div class="tip">Si el cliente trae solo la factura o el resguardo, escanea el código del papel: lleva el número de la entrada.</div>`)}
  ${sec('placa','Leer la placa del aparato con una foto',`<ul>
    <li>En «Nueva entrada», en la tarjeta Aparato, pulsa <b>📷 Leer la placa</b> y haz una foto nítida y de frente de la placa de características (la pegatina con modelo y nº de serie).</li>
    <li>La app lee el texto y propone <b>marca, modelo y nº de serie</b> (reconoce Thermomix TM21, TM31, TM5, TM6, TM7 y los modelos del catálogo de cafeteras). Marca lo que quieras aplicar y corrige lo que haga falta. Nunca se rellena nada sin que tú lo confirmes.</li>
    <li>La primera vez descarga el lector de texto (necesita internet). Con poca luz o la placa rayada puede fallar: entonces escríbelo a mano.</li></ul>
    <h4>Reconocer Thermomix por foto</h4><ul>
    <li>Pulsa <b>📷 Reconocer Thermomix por foto</b> y fotografía el aparato <b>de frente</b>, centrado, con la pantalla o el panel a la vista.</li>
    <li>Distingue muy bien la <b>TM21</b>, la <b>TM31</b> y las modernas. Entre <b>TM5 y TM6</b> te pedirá que mires el frente: la TM5 tiene <b>4 iconos impresos</b> bajo una pantalla pequeña; la TM6, una pantalla grande con el marco liso.</li>
    <li>Pulsa el modelo correcto: se rellenan tipo, marca y modelo, y la app <b>aprende de cada confirmación</b> (se comparte entre los aparatos sincronizados). Con unas 8 confirmaciones de TM5 y otras 8 de TM6 empezará a separarlas sola.</li>
    <li>La primera vez descarga el reconocedor (unos 4 MB). La foto se analiza en el propio móvil u ordenador y no se envía a ningún sitio.</li></ul>`)}
  ${sec('usados','Usados: compra y venta (REBU)',`<ul>
    <li><b>Comprar:</b> Usados → «Comprar un aparato usado». Datos del vendedor (nombre, DNI, domicilio, CP), aparato, precio y forma de pago. El vendedor <b>firma</b> en el pad que el aparato es suyo, de procedencia lícita y que recibe el precio. Se emite el <b>documento de compra</b> (serie C) con código de barras.</li>
    <li>Solo para <b>particulares</b>. Si vende una empresa o un autónomo, te tiene que dar su factura.</li>
    <li><b>Vender:</b> en la ficha del aparato, pon el precio (IVA incluido), la forma de pago y la garantía. Sin datos del comprador sale factura simplificada (hasta 400 €). Con NIF, domicilio y CP, completa.</li>
    <li>La factura va en <b>régimen especial de los bienes usados</b> (serie FU): lleva esa mención y el IVA no se desglosa. La app calcula por dentro el margen (venta − compra) y el IVA del margen para el libro.</li>
    <li>Si el comprador es una empresa y quiere deducirse el IVA, marca «Renunciar al REBU»: sale factura normal con IVA.</li>
    <li><b>Garantía:</b> eliges 6 o 12 meses. A un particular la ley exige mínimo 12 meses en segunda mano: la app avisa si pones 6.</li>
    <li><b>Libro REBU</b> (abajo en Usados): compras, ventas, margen, base y cuota por trimestre para la asesoría. Las ventas salen también en el libro de facturas emitidas.</li>
    <li>Escanear el código del documento de compra o de la factura abre la ficha del usado.</li>
    <li>Extranjeros: elige el <b>tipo de documento</b> (pasaporte o documento extranjero) junto a la casilla; así no se comprueba la letra y el papel pone «Pasaporte nº». El NIE (X, Y, Z) sí se comprueba. Los números de IVA de empresas de la UE se reconocen y se pueden comprobar en VIES.</li>
    <li>Al escribir un DNI o NIF ya conocido (de otra entrada, compra o factura), la app rellena los datos vacíos. Si la letra no cuadra, avisa en rojo.</li></ul>
    <div class="tip">Antes de empezar: marca el REBU en el modelo 036 con tu asesoría y ejecuta el supabase.sql nuevo (tabla de usados).</div><p><b>Aparatos donados:</b> botón «🎁 Registrar aparato donado». Datos de quien lo dona (nombre, DNI, domicilio), el aparato y si es solo para piezas. Firma un documento de cesión gratuita (sale con el mismo número de serie C de las compras). Si lo vendes, la factura REBU toma como coste 0 €.</p>`)}
  ${sec('gastos','Gastos, justificantes y trimestre (303, 115, 111)',`<ul>
    <li><b>Resúmenes anuales (390, 180, 190 y 347):</b> abajo del todo en Gastos, elige el año. La app suma los cuatro trimestres y lista los arrendadores, profesionales y clientes o proveedores de más de 3.005,06 €. Descárgalo en Excel / CSV para presentarlo en enero (347: hasta el 1 de marzo) o enviarlo al asesor.</li>
    <li><b>Entrar:</b> la pestaña «Gastos» se ve siempre; la primera vez pide la contraseña del Modo Dios y queda abierta hasta cerrar la app.</li>
    <li><b>Apuntar un gasto:</b> Gastos → «+ Nuevo gasto». Haz una <b>foto</b> del ticket o la factura (o sube el PDF) y pulsa «Leer los datos de la foto»: la app rellena proveedor, NIF, fecha, base, IVA y total. <b>Revísalos siempre</b> antes de guardar.</li>
    <li>Pide siempre <b>factura con el NIF de la SL</b>. Con un ticket normal el IVA no se puede deducir: la app lo marca como no deducible.</li>
    <li>Si la factura lleva varios tipos de IVA, usa una línea para cada uno. Vehículo de uso mixto: IVA deducible al 50 %.</li>
    <li><b>Alquiler:</b> configúralo una vez (abajo en Gastos). Cada mes, «+ Recibo del alquiler» prepara el gasto con su IVA y su retención; solo añades el justificante. Si falta un mes, la app avisa.</li>
    <li><b>Trimestre:</b> elige año y trimestre arriba. Salen los borradores del <b>303</b> (IVA de las facturas emitidas en la app menos el IVA deducible de los gastos), del <b>115</b> (retención del alquiler) y del <b>111</b> (solo si algún profesional te retiene), con sus casillas y el plazo.</li>
    <li>Plazos: hasta el 20 de abril, julio y octubre; el 4.º trimestre, hasta el 20 de enero (115 y 111) y el 30 de enero (303). En enero van también los resúmenes anuales (180, 190 si aplica, 390).</li>
    <li><b>Exportar:</b> libro de facturas recibidas (Excel), zip con todos los justificantes del trimestre y resumen en PDF.</li>
    <li>Los justificantes se guardan reducidos en la nube privada (solo usuarios con sesión). No se pierden aunque cambies de móvil. Consérvalos al menos 6 años.</li></ul>
    <div class="tip">Son borradores para ayudarte: compara siempre las casillas con el formulario de Hacienda antes de presentar. La contabilidad anual, el Impuesto de Sociedades (200) y las cuentas anuales van aparte.</div>`)}
  ${sec('historial','Historial de facturas antiguas (Contasimple)',`<ul>
    <li>Registro → «📜 Historial de facturas antiguas». Busca por nombre, NIF, teléfono, nº de factura o reparación, y filtra por año. Toca una factura para verla entera, con sus cobros y una <b>garantía orientativa</b> (3 meses reparación, 12 meses usado).</li>
    <li>Al escribir el NIF de un cliente en una entrada, si tiene facturas antiguas, la app rellena sus datos y muestra «📜 N facturas antiguas».</li>
    <li><b>Importar:</b> en Contasimple, Ventas → Exportar → Exportación avanzada. Elige el año, marca «Listado Facturas», «Incluir el detalle de las facturas» y «de los Pagos/Cobros», formato Excel. En la app, abre el historial → «Importar de Contasimple» (pide el Modo Dios). Importa un año detrás de otro; si repites uno, se actualiza sin duplicar.</li>
    <li>Es solo consulta: estas facturas <b>no cuentan</b> para el 303 ni para los demás modelos de la app. Se sincroniza con vuestra nube privada. No se guardan números de cuenta ni de tarjeta.</li></ul>`)}
  ${sec('control','Panel de control y vista sencilla',`<ul>
    <li>La pestaña <b>🎛 Control</b> reúne los mandos del local: cartel exterior, persiana, ventilación, luz exterior, estado de la alarma y calidad del aire.</li>
    <li>Por ahora solo funciona el <b>cartel</b> (botón ABRIR). Los demás módulos aparecen como «Sin instalar» hasta que se monte su aparato.</li>
    <li>Para el día a día la app muestra solo Entradas, Nueva entrada, Tablero, Control y Ayuda. <b>Usados, Registro y Ajustes</b> aparecen al activar el <b>Modo Dios</b> (mando plateado de la cabecera, 15 minutos).</li></ul>`)}
  ${sec('cartel','Cartel exterior',`<ul>
    <li>El cartel se abre desde <b>🎛 Control → Cartel exterior → ABRIR</b>. Controla el panel LED de la fachada (MASMASTERS). Hace falta la nube conectada.</li>
    <li><b>Automático:</b> pone ABIERTO (verde) o CERRADO (rojo) solo, según el horario de la pestaña. Abajo alterna la hora y «MASMASTERS».</li>
    <li><b>Mensaje:</b> elige una plantilla (vacaciones, festivo, motivos personales, vuelvo en X minutos, inventario, apertura especial o aviso libre), cambia el texto si quieres y pon hasta cuándo. Al pasar esa fecha el cartel vuelve solo al horario.</li>
    <li>Pulsa <b>📡 Publicar en el cartel</b>. El cartel lo recoge en menos de 2 minutos. «Quitar el mensaje» vuelve al horario al momento.</li>
    <li>El panel muestra tildes, ñ, ¡ y ¿ (las mayúsculas Á, Í, Ó, Ú salen sin tilde, y € se escribe EUR). El título cabe en 13 letras.</li>
    <li>Los festivos no los sabe el cartel: ese día publica la plantilla «Festivo».</li>
    <li><b>Imagen:</b> «🖼 Elegir imagen» la reduce a 80 × 40 y la manda con el próximo «Publicar». Alterna con el texto los segundos que elijas. «Quitar imagen» + Publicar la borra del cartel.</li>
    <li>Cuando está cerrado, el cartel muestra cuándo abre: «Abrimos mañana a las 9:30».</li></ul>
    <div class="tip">Puesta en marcha (una vez): ejecuta el <b>supabase.sql</b> nuevo en Supabase (crea la tabla «cartel», de solo lectura para el cartel) y pon en el firmware la URL de Supabase y la clave publicable (nunca la secreta).</div>`)}
  ${sec('garantia','Aparato que vuelve en garantía',`<ol>
    <li>Busca la entrada original (por nº, nombre o teléfono) y ábrela. Si está recogida, verás «Recogido el … · garantía hasta el …» (3 meses lo traído al taller, 6 meses lo recogido con el formulario de la web y 3 en uso profesional, más la ampliación si se contrató; lo entregado antes del 28/12/2026 conserva lo que se le dio).</li>
    <li>Pulsa <b>↩ Vuelve en garantía</b>. Se abre una entrada nueva con el <b>mismo número y una R</b> (p. ej. TM-2026-0001R; si vuelve otra vez, R2). Se copian cliente y aparato; rellena la avería, los accesorios y el estado. <b>No se cobra revisión.</b> Si la garantía ya ha vencido, la app avisa antes.</li>
    <li>Imprime el resguardo: sale como «RESGUARDO DE DEPÓSITO · GARANTÍA», con el número original y la fecha de recogida. La firma del cliente es opcional, como siempre.</li>
    <li>Tras revisarlo, en la ficha elige el <b>diagnóstico de garantía</b>:<br>· <b>Cubierta</b>: se repara gratis; las líneas del presupuesto quedan como registro y el total es 0 €. Sale en verde en el registro.<br>· <b>No cubierta</b>: escribe el motivo (otra avería, golpe, mal uso, manipulado…), avisa al cliente por WhatsApp y haz un presupuesto normal, que llevará el motivo por escrito.</li>
    <li>Al entregar, pon la fecha de recogida y el nº de factura como siempre.</li></ol>
    <div class="tip">La factura con la fecha de recogida es la prueba de la garantía: la app calcula el vencimiento con la «Fecha de entrega» de Seguimiento.</div>`)}
  ${sec('historial','Historial de cada entrada',`<p>Al final de la ficha verás qué se hizo, cuándo y desde qué aparato: creación, presupuesto guardado y enviado, aceptación o rechazo, avisos, entrega, fotos, impresiones y cambios de datos. Los más recientes salen arriba.</p>
    <p>En la lista de entradas, «últ.» indica el aparato que hizo el último cambio. El nombre de cada aparato se pone en Ajustes → Sincronización.</p>
    <div class="tip">El historial también sirve como prueba ante una reclamación: por ejemplo, cuándo se envió el presupuesto y cuándo se avisó de que el aparato estaba listo.</div>`)}
  ${sec('siguiente','Siguiente paso, tablero y atajos',`<ul>
    <li><b>➡ Siguiente paso</b> (botón rojo de arriba): en una ficha, marca con una flecha roja lo próximo que hay que hacer (preparar o enviar el presupuesto, anotar la respuesta, reparar, avisar, entregar y facturar). Desde la lista te lleva al aparato más urgente. Se apaga solo al hacer ese paso o a los 10 minutos.</li>
    <li><b>Tablero:</b> todos los aparatos del taller por columnas: por presupuestar, esperando respuesta, por reparar, por avisar y por recoger, con los retrasos marcados.</li>
    <li><b>Cliente conocido:</b> en una entrada nueva, al escribir el teléfono de alguien que ya vino, la app ofrece rellenar sus datos.</li>
    <li><b>Opciones habituales:</b> la entrada nueva viene con los avisos, la forma de pago de la revisión y las autorizaciones de la última que hiciste en este aparato.</li>
    <li><b>Plantillas de presupuesto:</b> en el presupuesto, «💾 Guardar como plantilla»; la próxima vez, elige «📋 Plantilla…» y «Añadir». La mano de obra toma la tarifa actual. Se borran en Ajustes.</li>
    <li><b>📦 Entregar y facturar:</b> en la tarjeta «Factura», pone la fecha de recogida, emite la factura y te deja imprimirla o enviarla, todo seguido.</li>
    <li><b>QR en la etiqueta:</b> al escanearlo con la cámara del móvil se abre la ficha del aparato. Se puede quitar en Ajustes → Etiquetas.</li></ul>`)}
  ${diosOn()?sec('verifactu','🧾 Verifactu (preparado, sin usar)',`<ul>
    <li><b>Qué es:</b> el sistema de Hacienda para que cada factura lleve una huella encadenada y un QR, y se envíe a la AEAT al emitirla. Fecha anunciada de obligación para sociedades: octubre de 2028.</li>
    <li><b>Estado:</b> la app lo tiene preparado pero <b>desactivado</b>. Las facturas salen como siempre y no se envía nada.</li>
    <li><b>Probar:</b> Ajustes → «Verifactu · preparado» → «Simular con las facturas emitidas». Comprueba la huella con los ejemplos oficiales de la AEAT y enseña cómo quedaría la cadena y el QR. «XML de la simulación» descarga los registros tal como se enviarían.</li>
    <li><b>Para activarlo (cuando toque):</b> certificado electrónico de la SL, desplegar la función de envío en el servidor, firmar la declaración responsable y probar en el entorno de pruebas de la AEAT. Se encarga Claude con una versión nueva.</li></ul>`):''}
  ${diosOn()?sec('datos','📇 Datos importantes (solo se ve en Modo Dios)',`<ul>
    <li><b>Dónde:</b> con el Modo Dios activo, botón <b>📇 Datos</b> del menú. Al apagarse el Modo Dios se cierran solos.</li>
    <li><b>Qué guardar:</b> teléfonos (gestoría, proveedores, técnicos), cuentas y forma de pago, números de cliente, pólizas y contratos, con una nota (horario, contacto, vencimiento).</li>
    <li><b>Usar:</b> busca arriba; toca un teléfono para llamar; 📋 copia el dato; ✏️ edita o borra.</li>
    <li><b>Seguridad:</b> se cifran (AES-256) con una llave que sale de la contraseña del Modo Dios. La nube y las copias solo guardan texto ilegible. Al cambiar la contraseña se vuelven a cifrar solos con la nueva.</li>
    <li><b>Cuidado:</b> si se olvida la contraseña del Modo Dios, estos datos no se pueden recuperar. No guardes contraseñas ni números completos de tarjeta.</li></ul>`):''}
  ${diosOn()?sec('seguridad','🔒 Seguridad: aparato perdido o robado (solo se ve en Modo Dios)',`<ul>
    <li><b>Dónde:</b> Modo Dios → Ajustes → «Seguridad y dispositivos». Ahí salen todos los aparatos que han abierto la app con la nube, con su último contacto.</li>
    <li><b>Proteger un aparato:</b> en ese aparato, pon un PIN (mínimo 6, mejor con letras) y, si quieres, un <b>PIN de pánico</b>. Sus datos se guardan cifrados. Con internet se abre solo; sin internet pide el PIN. <b>5 PIN erróneos</b> o el PIN de pánico borran el aparato.</li>
    <li><b>Si te roban o pierdes un aparato:</b> desde otro móvil, Modo Dios → Ajustes → «🧨 Borrar a distancia» en ese aparato y confirma con la contraseña del Modo Dios.
      <ul><li>Al momento: la nube olvida su llave. Si estaba protegido, sin el PIN sus datos quedan ilegibles aunque nunca se conecte.</li>
      <li>Te ofrece cerrar la sesión de la nube en <b>todos los demás aparatos</b>: el robado ya no puede descargar nada. Los tuyos vuelven a entrar en Ajustes → Nube.</li>
      <li>En cuanto el robado abra la app con internet (o en el minuto siguiente si ya la tiene abierta), se borran la app y sus datos y la lista lo marca «✔ borrado».</li></ul></li>
    <li><b>Qué borra:</b> los datos de la app, su caché, la sesión de la nube y, si el navegador conserva el permiso, las copias automáticas de la carpeta. <b>No puede borrar</b> los PDF o copias que se descargaron a mano en «Descargas», ni el historial del navegador: para eso usa el borrado del propio aparato.</li>
    <li><b>Borrado del aparato entero (recomendado además):</b> Windows con BitLocker y «Buscar mi dispositivo»; Android «Encontrar mi dispositivo» → Borrar; iPhone «Buscar» → Borrar.</li>
    <li>Los datos <b>no se pierden</b>: están en la nube. En un aparato nuevo, conecta la nube y se descargan.</li>
    <li><b>Contraseña del Modo Dios:</b> no está escrita en el código de la app. Se guarda solo una huella (PBKDF2 con 310.000 vueltas y sal aleatoria) que no se puede volver atrás. Tras 5 intentos fallidos hay que esperar 5 minutos. Usa al menos 8 caracteres con letras y números.</li>
    <li>Importante: el Modo Dios protege la app de un uso descuidado. La protección real de los datos es la contraseña de la nube, el PIN con cifrado y el bloqueo del propio aparato.</li></ul>`):''}
  ${sec('diosmodo','Modo Dios',`<ul>
    <li>El mando plateado de la cabecera. Pide la contraseña (se pone en Ajustes → Modo Dios) y dura 15 minutos; la cabecera se pone roja. Se apaga tocándolo otra vez.</li>
    <li>Permite: facturar antes de la fecha de inicio de la facturación, y hacer factura simplificada a un cliente empresa o profesional sin todos sus datos (hasta 400 €). Siempre avisa de lo que falta y lo anota en el historial con quién lo hizo.</li>
    <li>No permite, porque lo prohíbe la ley: cambiar o borrar facturas emitidas (se corrigen con rectificativa), borrar entradas con facturas, simplificadas de más de 400 € ni numerar sin conexión.</li></ul>`)}
  ${sec('respuestas','Responder al cliente',`<ul>
    <li>En la ficha, tarjeta «Conversación con el cliente» → <b>«💬 Responder al cliente»</b>.</li>
    <li>Marca una o varias preguntas: qué incluye el presupuesto, cuánto tarda, garantía, piezas originales, qué pasa si no acepta, validez, cómo pagar, horario, dónde estáis y si se puede aparcar. El mensaje se escribe solo con los datos de esa entrada (importes, fechas, pieza que se espera…). Retócalo si quieres y pulsa «Enviar por WhatsApp» (desde el ordenador puedes mandarlo al móvil del taller) o «Copiar».</li>
    <li><b>«📝 Anotar lo que dice el cliente»</b> guarda en el historial lo que pregunta o responde por WhatsApp o por teléfono.</li>
    <li>El horario, el texto de aparcar y tus propias respuestas se cambian en Ajustes → «Respuestas al cliente».</li></ul>
    <div class="ojo">En el móvil del taller, usa <b>WhatsApp Business</b>: tiene respuestas rápidas («/horario»), etiquetas por cliente y mensaje de ausencia fuera de horario.</div>`)}
  ${sec('whatsapp','WhatsApp y documentos en PDF',`<ul>
    <li><b>Consentimiento:</b> en la entrada, marca «Acepta recibir resguardo, presupuesto y factura en PDF por WhatsApp o email». Sale marcado en el resguardo que firma el cliente. Si no está marcado, la app pregunta antes de enviar.</li>
    <li><b>Qué se envía:</b> resguardo («PDF / WhatsApp» en la ficha), presupuesto (en PDF o en texto), factura («PDF / WhatsApp») y el aviso de «listo».</li>
    <li><b>Por email, con el PDF:</b> botones «Email» del resguardo, presupuesto y factura. En el móvil se abre «Compartir»: elige Gmail; el email del cliente queda copiado para pegarlo en «Para». En el ordenador se descarga el PDF y se abre el correo: arrastra el PDF al mensaje. Desde el ordenador también puedes mandarlo al móvil del taller, como con WhatsApp.</li>
    <li><b>Móvil del taller:</b> en el móvil dedicado, Ajustes → «WhatsApp del taller» → marca «Este aparato es el móvil de WhatsApp del taller». Desde el ordenador, al enviar, elige «Desde el móvil del taller» (o déjalo fijo en Ajustes): el envío aparece arriba en «Entradas» del móvil y se manda con un toque en «Enviar». Así no hace falta WhatsApp en el ordenador.</li>
    <li>En el ordenador verás cuántos envíos esperan en el móvil. Cada envío queda en el historial de la entrada.</li>
    <li>El plazo del presupuesto se da por cumplido cuando el móvil lo envía de verdad, no al mandarlo a la cola.</li></ul>
    <h4>Firmas en el móvil del taller</h4><ul>
    <li>En el ordenador, pulsa «✍ Firma del cliente» (resguardo) o «✍ Firma de aceptación» (presupuesto) y elige «En el móvil del taller».</li>
    <li>En unos segundos, el móvil abre solo el panel de firma con el texto que firma el cliente. Al terminar, la firma llega al ordenador y ya puedes imprimir.</li>
    <li>Mientras tanto la ficha muestra «Esperando la firma…» con un botón para anular. Si en el móvil se cierra el panel sin firmar, queda arriba en «Entradas» con el botón «Firmar».</li>
    <li>Deja el móvil del taller con la app abierta y la pantalla encendida en el mostrador.</li></ul>`)}
  ${sec('facturas','Facturas',`<ul>
    <li><b>Dónde:</b> en la ficha de cada entrada, tarjeta «Factura», debajo de Seguimiento. Normalmente al recoger el aparato.</li>
    <li><b>Qué factura:</b> si el presupuesto está aceptado, sus líneas. Si el cliente <b>no pidió presupuesto</b> (renuncia y autoriza hasta X €), las líneas de «Importe de la reparación»; la app avisa si se supera el importe autorizado; si no se aceptó, la revisión. Si hay almacenaje, se puede incluir. Los 20 € de la revisión salen como «pagado a cuenta» y se restan de lo que paga al recoger. Las reparaciones en garantía cubierta no se facturan.</li>
    <li><b>Simplificada o completa:</b> la app lo decide sola. Completa si el cliente tiene nombre, NIF, domicilio y código postal. Es <b>obligatoria</b> si el cliente es empresa o profesional (márcalo en sus datos o lo detecta por el CIF) o si el total pasa de 400 € con IVA; si faltan datos, no deja emitir hasta completarlos con «Editar datos».</li>
    <li><b>Numeración:</b> la da la nube, sin huecos ni repetidos aunque facturéis desde varios aparatos: F-2027-0001 (completas), FS-2027-0001 (simplificadas), FR-2027-0001 (rectificativas). Hace falta conexión.</li>
    <li><b>Una factura emitida no se puede cambiar ni borrar.</b> Si hay un error: «Rectificar…», escribe el motivo y se emite una rectificativa que la anula; después haces la correcta. Las entradas con facturas tampoco se pueden borrar.</li>
    <li><b>Enviar:</b> «PDF / WhatsApp» abre el chat del cliente con su número y el mensaje escrito, y guarda el PDF en Descargas: arrástralo al chat desde las descargas de Chrome (⬇ arriba a la derecha o Ctrl+J) o adjúntalo con 📎 → Documento; si vuelves a pulsar, no se descarga otra copia. Sin teléfono del cliente se abre el menú de compartir. «Email» manda los datos.</li>
    <li><b>Gestoría:</b> Registro → «Libro de facturas emitidas»: elige fechas (por defecto, el trimestre) y descarga el libro (se abre con Excel) y un PDF con todas las facturas.</li>
    <li><b>Ampliación de garantía:</b> en la tarjeta «Factura», «➕ Ampliar garantía a 12 meses (60,50 €)» antes de emitirla: +9 meses si vino al taller y +6 si vino por la web. Solo para particulares, no para uso profesional. Se añade como línea de la factura, que incluye las condiciones obligatorias de la garantía comercial (garante, duración, cómo usarla y que no afecta a la garantía legal). La app la tiene en cuenta al hacer una entrada en garantía (R). Precio y total de meses, en Ajustes → General.</li>
    <li><b>Desde cuándo:</b> Ajustes → «Facturación con la app desde» (1 de enero de 2027). Antes solo se ve el borrador.</li></ul>
    <div class="ojo">La app factura según el reglamento de facturación. Verifactu (envío a Hacienda) se exigirá más adelante; antes de esa fecha habrá que adaptar la app o pasar a un programa homologado.</div>`)}
  ${sec('copias','Copias de seguridad',`<ul>
    <li>Con la nube activa, los datos están en la nube y en cada aparato. Aun así, haz <b>copias completas</b>: si se borra algo por error o la nube falla, la copia lo recupera todo, fotos incluidas.</li>
    <li><b>En el ordenador del taller:</b> Ajustes → <b>Copias de seguridad</b> → «📁 Elegir carpeta de copias». Mejor una carpeta de OneDrive o Google Drive, o un pendrive. Desde entonces, al abrir la app se guarda sola una copia cada 7 días y se conservan las 8 últimas.</li>
    <li>Si el navegador pide permiso para la carpeta, sale un aviso rojo en «Entradas»: pulsa «💾 Hacer copia ahora» y acepta.</li>
    <li>El aviso rojo también sale cuando la última copia tiene más de 7 días. La fecha de la última copia se ve en Ajustes y en todos los aparatos.</li>
    <li>En el móvil, «Hacer copia ahora» descarga el archivo. No hace falta si ya la hace el ordenador.</li>
    <li><b>Recuperar una copia:</b> sin la nube, Ajustes → «Restaurar copia». Con la nube, llámame: hay que subirla con cuidado para no pisar datos buenos.</li></ul>
    <div class="ojo">Las copias llevan datos de clientes: guárdalas solo en sitios vuestros y nunca las subas a GitHub.</div>`)}
  ${sec('ajustes','Ajustes: tarifas y empresa',`<ul>
    <li>Datos de la empresa: salen en resguardos, presupuestos y mensajes.</li>
    <li><b>Personal de ELDOMTECS:</b> nombre y firma de cada persona, y de quién es cada aparato (ver «Nombre y firma de ELDOMTECS»).</li>
    <li><b>Sincronización:</b> nombre del aparato y conexión a la nube.</li>
    <li>Por serie: tarifa por hora sin IVA, tipo de aparato según el RD 58/1988, importe de la revisión y último número usado. El tipo fija el máximo que se puede cobrar si el cliente rechaza el presupuesto: 15 min de tarifa (pequeño aparato), 30 min (línea blanca) o 60 min (línea marrón y electrónica). Si la revisión lo supera, se marca en rojo.</li>
    <li>General: IVA, almacenaje por día y validez del presupuesto.</li>
    <li>Etiquetas: tamaño del rollo de la impresora de etiquetas.</li>
    <li>Si cambias tarifas, actualiza también el cartel de precios expuesto en el taller.</li></ul>`)}
  ${sec('legal','Recordatorio legal rápido',`<ul>
    <li>Presupuesto previo por escrito si el cliente lo pide; válido al menos 30 días. La ley fija un máximo de 5 días hábiles para tenerlo listo.</li>
    <li>Si no acepta: solo se cobra la revisión, dentro del máximo legal, y el aparato se devuelve como llegó. Las pruebas que puedan alterarlo, solo con autorización escrita.</li>
    <li>Garantía de la reparación desde la recogida del aparato: 3 meses lo traído al taller y 6 meses lo recogido con el formulario de la web; 3 meses en uso profesional o no doméstico. Ampliable a 12 meses (salvo uso profesional).</li>
    <li>Almacenaje: solo desde 1 mes después del aviso y con la tarifa expuesta.</li>
    <li>Precios al público siempre con IVA incluido. Hojas de reclamaciones y su cartel, obligatorios.</li>
    <li>Protección de datos: la información para clientes está en <a href="privacidad.html" target="_blank" rel="noopener">esta página</a>. Si un cliente la pide, enséñasela o imprímela.</li></ul>
    <p class="note">Real Decreto 58/1988 y normativa de consumo. No sustituye al consejo de un abogado.</p>`)}
  ${sec('novedades','Novedades · versión '+APP_VER,NOVEDADES.map(([v,f,l])=>`<p style="margin:10px 0 4px"><b>${v}</b> · ${f}</p><ul style="margin-top:0">${l.map(x=>`<li>${esc(x)}</li>`).join('')}</ul>`).join('')+`<p class="note">Si un móvil o un ordenador muestra una versión más antigua en la cabecera, cierra la app del todo y vuelve a abrirla.</p>`)}
  ${sec('acerca','Acerca de',`<p><b>ELDOMTECS SAT</b> · versión ${APP_VER} (${APP_FECHA})</p>
    <p><b>Módulos</b> (archivos aparte; cada uno tiene su versión):<br>${Object.entries(SAT_MODS).map(([k,m])=>`· ${esc(m.n)} <b>v${esc(m.v)}</b> <span style="color:var(--mut)">(mod-${k}.js)</span>`).join('<br>')}</p>
    <p>Idea, diseño y pruebas: <b>Mitko</b> (ELDOMTECS, S.L.).<br>Desarrollo con la ayuda de Claude (Anthropic).</p>
    <p class="note">Aplicación de uso interno del taller de ELDOMTECS, S.L.</p>`)}
  </div>`;
}
/* registro interno por colores */
const REGN={pend:'Pendiente de presupuesto',dado:'Presupuesto dado',si:'Aceptado',no:'No aceptado',rec:'Recogido'};
const REGC={pend:'var(--r-pend)',dado:'var(--r-dado)',si:'var(--r-si)',no:'var(--r-no)',rec:'var(--r-rec)'};
const REGP={pend:'#e6e8e6',dado:'#fde68a',si:'#bbf7d0',no:'#fecaca',rec:'#bfdbfe'};
function regEstado(it){
  if(it.fEntrega)return'rec';
  if(it.acept?.estado==='no')return'no';
  if(it.acept?.estado==='si'||garCubre(it)==='si')return'si';
  if((it.presu?.envios||[]).length)return'dado';
  return'pend';
}
const fDado=it=>(it.presu?.envios||[])[0]?.f||'';
function regFilas(){
  const qq=rQ.trim().toLowerCase();
  let L=DB.items.filter(msVer).sort((a,b)=>(b.fRec+b.code).localeCompare(a.fRec+a.code));
  if(rMes)L=L.filter(i=>(i.fRec||'').slice(0,7)===rMes);
  if(qq)L=L.filter(i=>[i.code,i.cli.nombre,i.cli.tel,i.ap.tipo,i.ap.marca,i.ap.modelo,i.factura].join(' ').toLowerCase().includes(qq));
  return L;
}
function regCols(i,print){
  const e=regEstado(i),k=i.presu?.fecha?calcA(i):null,ac=i.acept||{};
  const resp=ac.estado==='si'?'Sí '+fd(ac.fecha):ac.estado==='no'?'No '+fd(ac.fecha):'';
  return [i.code,fd(i.fRec),i.cli.nombre||'',i.cli.tel||'',apTxt(i.ap),k?eur(k.total):'',fd(fDado(i)),resp,fd(i.fAviso),fd(i.fEntrega),i.factura||'',REGN[e]];
}
const REGH=['Nº','Entrada','Cliente','Teléfono','Aparato','Presupuesto','Dado','Respuesta','Avisado','Recogido','Factura','Estado'];
function vReg(){
  const all=regFilas(),cnt={};for(const i of all){const e=regEstado(i);cnt[e]=(cnt[e]||0)+1}
  const L=rEst==='todos'?all:all.filter(i=>regEstado(i)===rEst);
  const meses=[...new Set(DB.items.map(i=>(i.fRec||'').slice(0,7)).filter(Boolean))].sort().reverse();
  const mn=m=>{const[y,mo]=m.split('-');return['enero','febrero','marzo','abril','mayo','junio','julio','agosto','septiembre','octubre','noviembre','diciembre'][+mo-1]+' '+y};
  return `<h2>Registro interno<button class="hl" data-help="registro" aria-label="Ayuda">?</button></h2>
  <div class="bar" style="margin-bottom:8px"><button class="btn" onclick="go('hist')">📜 Historial de facturas antiguas (Contasimple)</button></div>
  <div class="rleg"><button data-rest="todos" class="${rEst==='todos'?'on':''}" style="background:#fff;border-color:${rEst==='todos'?'#16181a':'var(--line)'}">Todos<b>${all.length}</b></button>
    ${Object.keys(REGN).map(k=>`<button data-rest="${k}" class="${rEst===k?'on':''}" style="background:${REGC[k]}">${REGN[k]}<b>${cnt[k]||0}</b></button>`).join('')}</div>
  <div class="bar card"><input id="rq" placeholder="Buscar nº, cliente, teléfono, aparato, factura…" value="${esc(rQ)}" style="flex:2 1 220px">
    <select id="rmes" style="flex:1 1 160px"><option value="">Todos los meses</option>${meses.map(m=>`<option value="${m}"${m===rMes?' selected':''}>${mn(m)}</option>`).join('')}</select>
    <button class="btn" data-act="regPrint">🖨 Imprimir registro</button></div>
  ${resumenMes()}
  ${facLibroCard()}
  ${L.length?`<div class="scroll"><table class="reg"><thead><tr>${REGH.slice(0,11).map(h=>`<th>${h}</th>`).join('')}</tr></thead><tbody>
    ${L.map(i=>{const c=regCols(i),bg=REGC[regEstado(i)];return `<tr data-open="${i.id}" title="${esc(c[11])}">${c.slice(0,11).map((v,j)=>`<td style="background:${bg}"${j===5?' class="n"':''}>${esc(v)}</td>`).join('')}</tr>`}).join('')}
  </tbody></table></div>`:'<p class="empty">No hay entradas con ese filtro.</p>'}`;
}
function resumenMes(){
  const m=rMes||today().slice(0,7),[y,mo]=m.split('-');
  const nom=['enero','febrero','marzo','abril','mayo','junio','julio','agosto','septiembre','octubre','noviembre','diciembre'][+mo-1]+' '+y;
  const ent=DB.items.filter(i=>(i.fRec||'').slice(0,7)===m);
  const dados=DB.items.filter(i=>{const f=(i.presu?.envios||[])[0]?.f||(i.presu?.envios||[])[0]?.fecha||i.presu?.fecha;return f&&String(f).slice(0,7)===m&&garCubre(i)!=='si'});
  const decid=DB.items.filter(i=>(i.acept?.fecha||'').slice(0,7)===m&&(i.acept.estado==='si'||i.acept.estado==='no')&&garCubre(i)!=='si');
  const si=decid.filter(i=>i.acept.estado==='si'),no=decid.length-si.length;
  const sum=a=>a.reduce((t,i)=>t+calcA(i).total,0);
  const rec=DB.items.filter(i=>(i.fEntrega||'').slice(0,7)===m&&!i.salida);
  const pendRec=DB.items.filter(i=>i.fAviso&&!i.fEntrega),alm=pendRec.filter(i=>almacenaje(i).importe>0);
  const gar=ent.filter(i=>i.garantia).length,porSerie=k=>ent.filter(i=>i.serie===k).length;
  const pct=decid.length?Math.round(si.length*100/decid.length)+' %':'—';
  const t=(v,l)=>`<div><b>${v}</b><span>${l}</span></div>`;
  return `<details class="card" open><summary><b>Resumen de ${nom}</b>${rMes?'':' <span class="note">(elige otro mes arriba)</span>'}</summary>
  <div class="res" style="margin-top:10px">
    ${t(ent.length,'entradas · TM '+porSerie('TM')+' · G '+porSerie('G')+(porSerie('M')?' · manual '+porSerie('M'):'')+(gar?' · '+gar+' en garantía':''))}
    ${t(dados.length,'presupuestos hechos')}
    ${t(pct,'aceptados ('+si.length+' sí · '+no+' no)')}
    ${t(eur(sum(si)),'importe aceptado (IVA incl.)')}
    ${t(rec.length,'aparatos recogidos')}
    ${t(pendRec.length,'avisados sin recoger'+(alm.length?' · '+alm.length+' ya con almacenaje':''))}
  </div>
  <p class="note" style="margin-bottom:0">Entradas por fecha de recepción; aceptados y no aceptados por la fecha en que el cliente decidió. «Avisados sin recoger» es el total de hoy.</p></details>`;
}
function regDoc(){
  const all=regFilas(),L=rEst==='todos'?all:all.filter(i=>regEstado(i)===rEst),e=DB.cfg.empresa;
  const css=`.doc{font:8.5pt/1.3 Arial,Helvetica,sans-serif;color:#111;-webkit-print-color-adjust:exact;print-color-adjust:exact}
  .doc h1{font-size:14pt;margin:0 0 1mm}.doc .sub{font-size:8.5pt;color:#444;margin-bottom:3mm}
  .doc .leg{display:flex;gap:3mm;flex-wrap:wrap;margin-bottom:3mm}.doc .leg span{padding:.6mm 2.5mm;border-radius:2mm}
  .doc table{width:100%;border-collapse:collapse}.doc th{font-size:7.5pt;text-align:left;border-bottom:.4mm solid #111;padding:1mm 1.2mm}
  .doc td{padding:1.1mm 1.2mm;border-bottom:.2mm solid #fff;vertical-align:top}.doc td.n{text-align:right;white-space:nowrap}.doc tr{break-inside:avoid}`;
  const filtro=[rEst==='todos'?'Todos los estados':REGN[rEst],rMes?rMes.split('-').reverse().join('/'):'Todos los meses',rQ?'«'+rQ+'»':''].filter(Boolean).join(' · ');
  const page=`<h1>Registro interno de entradas · ${esc(e.nombre)}</h1><div class="sub">${esc(filtro)} · ${L.length} entradas · impreso el ${fd(today())}</div>
  <div class="leg">${Object.keys(REGN).map(k=>`<span style="background:${REGP[k]}">${REGN[k]}</span>`).join('')}</div>
  <table><thead><tr>${REGH.slice(0,11).map(h=>`<th>${h}</th>`).join('')}</tr></thead><tbody>${L.map(i=>{const c=regCols(i,true);return `<tr>${c.slice(0,11).map((v,j)=>`<td style="background:${REGP[regEstado(i)]}"${j===5?' class="n"':''}>${esc(v)}</td>`).join('')}</tr>`}).join('')}</tbody></table>`;
  return{css,pages:[page],page:'A4 landscape',margin:'10mm',title:'Registro interno'};
}
function vCfg(){
  const c=DB.cfg,e=c.empresa;
  const serB=k=>{const s=c.ser[k],max=revMax(s);return `<div class="card"><h3>Serie ${k} · ${esc(s.nombre)}</h3><div class="grid">
    ${F('s_'+k+'_nombre','Nombre de la serie',s.nombre)}${F('s_'+k+'_tarifa','Tarifa hora sin IVA (€)',s.tarifa,'inputmode="decimal"')}
    <label>Tipo de aparato (RD 58/1988)<select id="s_${k}_min">${[15,30,60].map(m=>`<option value="${m}"${(num(s.min)||15)===m?' selected':''}>${CATMIN[m]}</option>`).join('')}</select></label>${F('s_'+k+'_rev','Revisión (€ IVA incl.)',s.rev,'inputmode="decimal"')}
    ${F('s_'+k+'_n','Último número usado en '+DB.cont[k].year,DB.cont[k].n,'inputmode="numeric"')}</div>
    <p class="${num(s.rev)>max?'warn':'note'}">Máximo legal de la revisión si no se acepta (${CATMIN[num(s.min)||15]} de la tarifa con IVA): <b>${eur(max)}</b>.</p></div>`};
  const cl=CLOUD||{};
  const nube=`<div class="card"><h3>Sincronización móvil ↔ PC<button class="hl" data-help="nube" aria-label="Ayuda">?</button></h3>
    <div class="bar" style="margin-bottom:10px"><label style="flex:1 1 220px">Nombre de este aparato (sale en el historial)<input id="dev_name" value="${esc(DEVN)}" placeholder="${esc(quien())}: p. ej. PC mostrador, Móvil Mitko"></label><button class="btn" data-act="devSave" style="align-self:flex-end">Guardar nombre</button></div>
    ${cloudOn()?`<p>Conectado a la nube como <b>${esc(cl.email)}</b>. ${lastSyncT?'Última sincronización: '+pad(lastSyncT.getHours())+':'+pad(lastSyncT.getMinutes())+'.':''} ${pendientes()?`<b>${pendientes()} cambios pendientes de subir.</b>`:''}</p>
      <div class="bar"><button class="btn p" data-act="sbSync">Sincronizar ahora</button><button class="btn d" data-act="sbOut">Cerrar sesión en este aparato</button></div>`
    :`<p class="note">Con la nube, el móvil y el PC comparten las mismas entradas, fotos y ajustes. Los datos se guardan en tu proyecto de Supabase (servidor en la UE). Configúralo primero siguiendo la ayuda.</p>
      <div class="grid">${F('sb_url','URL del proyecto',cl.url||'','placeholder="https://xxxx.supabase.co" autocomplete="off"')}${F('sb_key','Clave pública (anon / publishable)',cl.key||'','autocomplete="off"')}
      ${F('sb_email','Email del usuario',cl.email||'','type="email" autocomplete="username"')}${F('sb_pw','Contraseña','','type="password" autocomplete="current-password"')}</div>
      <div class="bar" style="margin-top:10px"><button class="btn p" data-act="sbConn">Conectar</button></div>`}</div>`;
  const pers=`<div class="card"><h3>Personal de ELDOMTECS<button class="hl" data-help="personal" aria-label="Ayuda">?</button></h3>
    <p class="note">Nombre y firma de quien recibe los aparatos y firma los presupuestos. Salen impresos automáticamente en el resguardo y en el presupuesto.</p>
    ${personal().map(p=>`<div class="sigrow" style="border-top:1px solid var(--line);padding-top:10px">
      <label style="flex:1 1 200px">Nombre<input data-pn="${esc(p.id)}" value="${esc(p.nombre)}"></label>
      ${sigOk(p.firma)?`<img class="sigimg" src="${esc(p.firma.img)}" alt="Firma de ${esc(p.nombre)}">`:'<span class="note">Sin firma</span>'}
      <button class="btn" data-pfirma="${esc(p.id)}">✍ ${sigOk(p.firma)?'Volver a firmar':'Firmar'}</button><button class="btn" data-pclave="${esc(p.id)}">${p.pin?'🔒 Contraseña puesta':'🔓 Poner contraseña'}</button><button class="btn d" data-pdel="${esc(p.id)}">Quitar</button></div>`).join('')}
    <div class="bar" style="margin-top:10px"><button class="btn" data-act="pAdd">+ Añadir persona</button></div>
    <div class="bar" style="margin-top:14px;border-top:1px solid var(--line);padding-top:12px"><label style="flex:1 1 240px">Este aparato es de
      <select id="yo"><option value="">— Elegir la persona en cada entrada (ordenador) —</option>${personal().map(p=>`<option value="${esc(p.id)}"${p.id===YO?' selected':''}>${esc(p.nombre||'Sin nombre')}</option>`).join('')}</select></label>
      <button class="btn" data-act="yoSave" style="align-self:flex-end">Guardar</button></div>
    <p class="note">En cada móvil, elige su dueño: sus entradas y presupuestos saldrán con su nombre y firma. En los ordenadores deja «Elegir en cada entrada».</p>
    <label class="chk" style="margin-top:8px"><input type="checkbox" id="pedirOper"${DB.cfg.pedirOperario!==false?' checked':''}> 👤 Al abrir la app en el ordenador, preguntar qué operario la usa (y su contraseña, si tiene)</label></div>`;
  const waCard=`<div class="card"><h3>Móvil del taller: WhatsApp y firmas<button class="hl" data-help="whatsapp" aria-label="Ayuda">?</button></h3>
    ${C('wa_soy','📱 Este aparato es el móvil de WhatsApp del taller',WAT)}
    <p class="note">${DB.cfg.waMovil?'Móvil del taller: <b>'+esc(DB.cfg.waMovil)+'</b>.':'Aún no hay ningún móvil marcado como móvil del taller.'} Desde los demás aparatos se le pueden mandar los PDF y mensajes de WhatsApp (aparecen arriba en «Entradas» para enviarlos con un toque) y las firmas del cliente (se abre solo el panel de firma). Necesita la nube.</p>
    ${!WAT?`<div class="grid">${S('wa_pref','Al enviar por WhatsApp desde este aparato',WAPREF,[['preguntar','Preguntar cada vez'],['movil','Mandarlo siempre al móvil del taller'],['aqui','Enviarlo desde este aparato']])}${S('fir_pref','Firmas del cliente pedidas desde este aparato',FIRPREF,[['preguntar','Preguntar cada vez'],['movil','Siempre en el móvil del taller'],['aqui','Siempre aquí']])}</div>`:'<p class="note">En este móvil se abre solo el panel de firma cuando el ordenador pide una firma. Déjalo con la app abierta en el mostrador.</p>'}
    <div class="bar" style="margin-top:8px"><button class="btn" data-act="waSave">Guardar</button></div></div>`;
  const diosCard=`<div class="card"><h3>Modo Dios y plantillas<button class="hl" data-help="diosmodo" aria-label="Ayuda">?</button></h3>
    <p class="note">Contraseña del Modo Dios (mando plateado de la cabecera): ${diosPuesta()?'<b>puesta</b>':'<b>sin poner</b>'}. Vale para todos los aparatos.</p>
    <div class="grid"><label>Nueva contraseña<input id="d_pw1" type="password" autocomplete="new-password"></label><label>Repetir<input id="d_pw2" type="password" autocomplete="new-password"></label></div>
    <div class="bar" style="margin-top:8px"><button class="btn" data-act="diosPw">Guardar contraseña</button></div>
    <p class="note" style="margin-top:12px">Plantillas de presupuesto (se crean desde un presupuesto con «💾 Guardar como plantilla»):</p>
    ${plantillas().length?`<ul style="margin:4px 0;padding-left:18px">${plantillas().map((x,i)=>`<li>${esc(x.n)} · ${x.lineas.length} línea${x.lineas.length>1?'s':''} <button class="btn" data-pltdel="${i}" style="padding:2px 8px">✕</button></li>`).join('')}</ul>`:'<p class="note">Aún no hay plantillas.</p>'}</div>`;
  return `<h2>Ajustes</h2>${pers}${nube}${waCard}${diosCard}${typeof vSegCard==='function'?vSegCard():''}${typeof vVfCard==='function'?vVfCard():''}
  <div class="card"><h3>Archivo de datos<button class="hl" data-help="copias" aria-label="Ayuda">?</button></h3>
    <p class="note">Los datos se guardan en este navegador. Para no perderlos, vincula un archivo en tu disco: en Windows con Edge o Chrome se guarda solo tras cada cambio. Haz también una copia de vez en cuando en un pendrive o en la nube.</p>
    <div class="bar">${'showSaveFilePicker' in window?`<button class="btn p" data-act="fNew">Crear archivo de datos…</button><button class="btn" data-act="fOpen">Abrir archivo existente…</button><button class="btn" data-act="fSave">Guardar en archivo ahora</button>`:'<span class="note">Este navegador no permite vincular archivos: usa la copia.</span>'}
    <button class="btn" data-act="exp">Descargar copia (.json)</button>${SB?'':'<label class="btn">Restaurar copia…<input type="file" id="impin" accept=".json,application/json" hidden></label>'}</div>${SB?'<p class="note">Con la nube activa, «Restaurar copia» está desactivado para no pisar los datos compartidos.</p>':''}</div>
  <details class="card"><summary><b>🧪 Empezar de cero (borrar las pruebas)</b></summary>
    <p class="note">Borra <b>todas</b> las entradas, con sus fotos y facturas, en todos los aparatos, y reinicia la numeración (la siguiente entrada será TM-${new Date().getFullYear()}-0001). Los ajustes, el personal y las firmas del personal se conservan. Úsalo solo antes de empezar a trabajar de verdad. Antes se descarga una copia por si acaso.</p>
    <button class="btn d" data-act="resetTodo">Borrar todas las entradas y reiniciar numeración…</button></details>
  <div class="card"><h3>Copias de seguridad<button class="hl" data-help="copias" aria-label="Ayuda">?</button></h3>
    <p class="note">Última copia completa: <b>${DB.cfg.ultimaCopia?fd(DB.cfg.ultimaCopia)+' (hace '+copiaDias()+' días)':'ninguna'}</b>. La copia incluye todas las entradas, ajustes${SB?' y fotos de la nube':''}.</p>
    ${'showDirectoryPicker' in window?`<p class="note">Carpeta de copias de este ordenador: <b>${copiaDir?esc(copiaDir.name):'sin elegir'}</b>. Con una carpeta elegida, la app guarda una copia cada 7 días al abrirse y conserva las ${num(DB.cfg.copiasGuardar)||8} últimas. Elige una carpeta sincronizada (OneDrive, Google Drive) o un pendrive.</p>`:'<p class="note">En este aparato la copia se descarga como archivo. Lo mejor es hacerla desde el ordenador del taller.</p>'}
    <div class="bar"><button class="btn p" data-act="copiaYa">💾 Hacer copia ahora</button>${'showDirectoryPicker' in window?`<button class="btn" data-act="copiaDir">📁 ${copiaDir?'Cambiar carpeta':'Elegir carpeta de copias'}…</button>`:''}</div>
    <div class="grid" style="margin-top:8px">${F('g_festivos','Festivos locales para el plazo del presupuesto (dd/mm, separados por comas)',festLoc(),'w2')}</div>
    <p class="note">Ya se cuentan los festivos nacionales fijos, el 9 de octubre, Viernes Santo y Lunes de Pascua. Aquí van los que cambian cada año (San José, San Juan…), los locales de Valencia y vuestros cierres. Revísalos cada enero.</p></div>
  <div class="card"><h3>Empresa</h3><div class="grid">
    ${F('e_nombre','Razón social',e.nombre)}${F('e_cif','CIF',e.cif)}${F('e_dir','Dirección',e.dir)}${F('e_cp','C.P. y población',e.cp)}
    ${F('e_tel','Teléfono',e.tel)}${F('e_tel2','Móvil',e.tel2)}${F('e_email','Email',e.email)}</div></div>
  ${serB('TM')}${serB('G')}
  <div class="card"><h3>Respuestas al cliente<button class="hl" data-help="respuestas" aria-label="Ayuda">?</button></h3><div class="grid">
    <label class="w2">Horario<textarea id="r_hor">${esc(c.horario||HORARIO_DEF)}</textarea></label>
    <label class="w2">¿Se puede aparcar?<textarea id="r_apa">${esc(c.aparcar||APARCAR_DEF)}</textarea></label>
    <label class="w2">Respuestas propias (una por línea: Pregunta | Respuesta). Puedes usar {nombre}, {codigo} y {aparato}.<textarea id="r_pro" style="min-height:90px" placeholder="¿Recogéis a domicilio? | De momento no hacemos recogida a domicilio, lo sentimos.">${esc(c.respuestas||'')}</textarea></label></div>
    <p class="note">La dirección y el enlace de Google Maps salen de los datos de la empresa.</p></div>
  <div class="card"><h3>General</h3><div class="grid">
    ${F('g_iva','IVA (%)',c.iva,'inputmode="decimal"')}${F('g_alm','Almacenaje €/día',c.alm,'inputmode="decimal"')}${F('g_almG','Almacenaje aparato grande €/día',c.almGrande,'inputmode="decimal"')}${F('g_trIda','🚚 Transporte recogida (ida), € IVA incl.',c.transp?.ida??'','inputmode="decimal"')}${F('g_trVuelta','🚚 Transporte entrega (vuelta), € IVA incl.',c.transp?.vuelta??'','inputmode="decimal"')}${F('g_val','Validez del precio del presupuesto (días)',c.validez,'inputmode="numeric"')}${F('g_plz','Plazo para que el cliente conteste al presupuesto (días)',c.plazoResp??5,'inputmode="numeric"')}${C('g_condT','Resguardo: imprimir las condiciones también detrás del ejemplar del taller (si no, solo detrás del ejemplar del cliente, para ahorrar tinta)',c.condTaller===true)}${F('g_facIni','Facturación con la app desde',c.facInicio||'2027-01-01','type="date"')}${F('g_gxM','Ampliación de garantía: total de meses',c.garExt?.total||12,'inputmode="numeric"')}${F('g_gxP','Ampliación de garantía: precio (€ IVA incl.)',c.garExt?.precio??60.5,'inputmode="decimal"')}</div></div>
  <div class="card"><h3>Etiquetas<button class="hl" data-help="etiquetas" aria-label="Ayuda">?</button></h3><div class="grid">
    ${F('t_w','Largo de la etiqueta (mm)',c.etq?.w??54,'inputmode="decimal"')}${F('t_h','Alto de la etiqueta (mm)',c.etq?.h??17,'inputmode="decimal"')}${C('t_bc','Código de barras en la primera etiqueta (número sin el año)',c.etqBC!==false)}${C('t_qr','Imprimir QR en las demás etiquetas (al escanearlo con el móvil se abre la ficha)',c.etqQR!==false)}
    ${S('t_imp','Impresora de etiquetas',c.impEtq||'niimbot',[['niimbot','NIIMBOT D110_M (Bluetooth)'],['sistema','Otra impresora (ventana de impresión)']])}${S('t_dens','Intensidad NIIMBOT (1 claro – 5 oscuro)',String(c.niimDens||3),[['1','1'],['2','2'],['3','3 (normal)'],['4','4'],['5','5']])}</div>
    <p class="note">NIIMBOT D110_M: pon el tamaño del rollo (largo × alto), por ejemplo 40 × 12, 30 × 15 o 50 × 15 mm. El cabezal imprime como máximo 12 mm de alto. Funciona por Bluetooth desde Chrome o Edge en el PC (Windows 10/11 con Bluetooth) y desde Chrome en Android.</p>
    <div class="bar"><button class="btn" data-act="niimTest">🖨 Probar la impresora NIIMBOT</button><span class="note" id="niimst" style="align-self:center">${niimEstado()}</span></div></div>
  <button class="btn p" data-act="cfgGuardar">Guardar ajustes</button>
  <p class="note" style="margin-top:14px">ELDOMTECS SAT · versión ${APP_VER} (${APP_FECHA}) · <button type="button" class="lnk" data-help="novedades">Novedades</button> · <button type="button" class="lnk" data-help="acerca">Acerca de</button></p>
  <p class="note" style="margin-top:18px">📄 <a href="privacidad.html" target="_blank" rel="noopener">Información de protección de datos para clientes</a>: se puede enseñar al cliente o imprimir para el mostrador.</p>`;
}

/* ---------- lectura de formularios ---------- */
const V=id=>{const e=document.getElementById(id);return e?(e.type==='checkbox'?e.checked:e.value.trim()):''};
async function guardarEntrada(){
  const edit=view==='edit'?DB.items.find(i=>i.id===cur):null;
  const req=[['c_nombre','el nombre'],['c_tel','el teléfono'],['a_tipo','el tipo de aparato'],['a_averia','la avería']];
  for(const[id,t]of req)if(!V(id)){toast('Falta '+t);document.getElementById(id).focus();return}
  const it=edit||{id:uid(),serie:garDraft?garDraft.serie:(V('serie')||'TM'),fotos:[],presu:{lineas:[]},acept:{estado:'pend'}};
  if(!edit&&garDraft){it.code=garDraft.code;it.garantia=structuredClone(garDraft.garantia)}
  else if(!edit&&it.serie==='M'){
    const raw=V('m_num').trim().replace(/^MS-?/i,'');if(!raw){toast('Falta el número de entrada manual');$('#m_num')?.focus();return}
    const mn=msCode(raw);
    if(DB.items.some(i=>!i.deleted&&bcVal(i.code)===bcVal(mn))){toast('El número '+mn+' ya existe. Pon otro.');$('#m_num')?.focus();return}
    if(tipoKey(V('a_tipo'))==='tm'&&!(await confirmar('Es una Thermomix y la numeración está en Manual ('+mn+'). Normalmente las Thermomix van en la serie TM. ¿Guardar igualmente con '+mn+'?'))){$('#serie')?.focus();return}
    it.code=mn;
  }
  else if(!edit){
    if(SB){
      if(!cloudOn()){toast('Inicia sesión en la nube (Ajustes) para dar número a la entrada');return}
      const{data,error}=await SB.rpc('sat_next_code',{p_serie:it.serie});
      if(error||!data){toast('Sin conexión con la nube: no se puede asignar número. Inténtalo de nuevo.');return}
      it.code=data;
    }else it.code=nextCode(it.serie);
  }
  it.fRec=V('fRec')||today();
  it.cli={nombre:V('c_nombre'),dni:V('c_dni'),dtipo:V('c_dtipo'),dom:V('c_dom'),cp:V('c_cp'),tel:V('c_tel'),tel2:V('c_tel2'),email:V('c_email'),prof:V('c_prof'),habitual:false};
  if(!edit||!it.linea)it.linea=lineaDe(V('a_tipo'));
  it.ap={tipo:V('a_tipo'),marca:V('a_marca'),modelo:V('a_modelo'),nserie:V('a_nserie'),acc:V('a_acc'),etiq:V('a_etiq'),manip:V('a_manip'),estado:V('a_estado'),averia:V('a_averia')};
  it.op={presu:V('o_presu'),renuncia:V('o_renuncia'),usadas:V('o_usadas'),pruebas:V('o_pruebas'),digital:V('o_digital'),piezas:V('o_piezas')?'si':'no',grande:V('o_grande'),
    avisos:[...document.querySelectorAll('input[name=av]:checked')].map(x=>x.value),rev:V('o_rev'),revPago:V('o_revPago'),fPrevPresu:V('fPrevPresu'),
    trIda:V('o_trIda'),trIdaImp:V('o_trIdaImp').trim(),trVuelta:V('o_trVuelta'),trVueltaImp:V('o_trVueltaImp').trim(),trFecha:V('o_trFecha'),recPend:edit?!!edit.op?.recPend:!!($('#o_recPend')&&V('o_recPend'))};
  it.recibe=V('recibe');
  if(!edit&&it.garantia){const o=DB.items.find(i=>i.id===it.garantia.de);if(o)log(o,'Vuelve en garantía: entrada '+it.code)}
  garDraft=null;
  if(!edit&&!it.garantia){ULTOPC={avisos:it.op.avisos,revPago:it.op.revPago,digital:!!it.op.digital,usadas:!!it.op.usadas};idbSet('ultOpc',ULTOPC).catch(()=>{})}
  if(!edit){log(it,(it.garantia?'Entrada en garantía de '+it.garantia.code+' creada':'Entrada creada')+(persona(it.recibe)?' · recibe '+persona(it.recibe).nombre:''));DB.items.push(it)}else log(it,'Datos de cliente o aparato modificados');
  if(antToca(it)&&!(await facAnticipo(it,true)))toast('No se pudo numerar la factura del anticipo: hazla desde la ficha («Facturar el anticipo»)');
  await save();toast(edit?'Cambios guardados':'Entrada '+it.code+' creada');go('ficha',it.id);
}
function leerPresu(it){
  it.presu=it.presu||{lineas:[]};
  document.querySelectorAll('[data-l]').forEach(e=>{it.presu.lineas[+e.dataset.l][e.dataset.f]=e.value});
  it.presu.diag=V('p_diag');if(document.getElementById('p_noinc'))it.presu.noinc=V('p_noinc').trim();if(document.getElementById('p_fotos'))it.presu.fotosPdf=document.getElementById('p_fotos').checked;if(document.getElementById('p_sinav'))it.presu.sinAveria=document.getElementById('p_sinav').checked;it.presu.fEnt=V('p_fEnt');if(document.getElementById('p_resp'))it.presu.resp=V('p_resp');
}

/* ---------- documentos imprimibles ---------- */
const RESG_CSS=`.doc *{box-sizing:border-box}
.doc{margin:0;font-family:"Liberation Sans",Arial,Helvetica,sans-serif;color:#111;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.doc .page{width:210mm;height:297mm;position:relative;page-break-after:always;overflow:hidden}
.doc .half{height:148.5mm;padding:5mm 9mm 4.5mm 9mm;position:relative;display:flex;flex-direction:column}
.doc .half+.half{border-top:0.3mm dashed #777}
.doc .cut{position:absolute;top:-2.2mm;left:2mm;background:#fff;font-size:6.5pt;color:#777;padding:0 2mm}
.doc .hd{display:flex;align-items:center;gap:3mm;border-bottom:0.5mm solid #111;padding-bottom:2mm}
.doc .logo{width:13mm;height:13mm;flex:none}
.doc .co{flex:1;font-size:7.5pt;line-height:1.3}
.doc .co b{font-size:12pt;letter-spacing:.3pt;display:block}
.doc .tt{text-align:right}
.doc .tt h1{margin:0;font-size:12pt}
.doc .tt .cp{font-size:7.5pt;font-weight:bold;background:#111;color:#fff;padding:.5mm 2mm;display:inline-block;margin-top:.8mm}
.doc .num{display:flex;gap:2mm;justify-content:flex-end;margin-top:1mm;font-size:8pt;align-items:flex-end}
.doc .num span{border:0.4mm solid #111;min-width:28mm;height:7mm;display:inline-block}
.doc .num i{font-style:normal;border-bottom:0.25mm solid #111;min-width:20mm;display:inline-block;height:5mm}
.doc .sec{margin-top:1.6mm}
.doc .sec h2{font-size:7.5pt;margin:0 0 .6mm;text-transform:uppercase;letter-spacing:.4pt;background:#e9e9e9;padding:.5mm 1.5mm}
.doc .row{display:flex;gap:2mm}
.doc .f{flex:1;border-bottom:0.25mm solid #666;height:6.7mm;font-size:6.5pt;color:#444;padding-top:.3mm}
.doc .f.w2{flex:2}
.doc .f.w3{flex:3}
.doc .f.tall{height:9.5mm}
.doc .ck{font-size:8pt;line-height:1.55}
.doc .ck span{white-space:nowrap;margin-right:3mm}
.doc .bx{display:inline-block;width:3mm;height:3mm;border:0.3mm solid #111;vertical-align:-0.4mm;margin-right:1mm}
.doc .ln{display:inline-block;border-bottom:0.25mm solid #111;width:16mm;height:3mm}
.doc .opts{display:grid;grid-template-columns:1.1fr 1fr;gap:0 3mm}
.doc .ft{margin-top:auto;display:grid;grid-template-columns:1.45fr 1fr 1fr;gap:4mm;align-items:stretch}
.doc .note{font-size:7.6pt;line-height:1.3;border:0.3mm solid #111;padding:1.2mm 1.6mm}
.doc .note b{font-size:7.6pt}
.doc .sig{display:flex;flex-direction:column;justify-content:space-between;font-size:7pt}
.doc .sig .d{font-size:7.2pt;line-height:1.25}
.doc .sig .l{border-top:0.25mm solid #111;padding-top:.6mm}
.doc .ctl{font-size:7.4pt;line-height:1.6;border:0.3mm solid #111;padding:1mm 1.6mm}
.doc .ctl .ln{width:11mm}
.doc .cg{columns:2;column-gap:5mm;font-size:8.8pt;line-height:1.135;text-align:justify;hyphens:auto}
.doc .cg h3{column-span:all;font-size:9.5pt;margin:0 0 1.2mm;border-bottom:0.4mm solid #111;padding-bottom:.8mm;display:flex;justify-content:space-between}
.doc .cg h3 small{font-weight:normal;font-size:7pt}
.doc .cg p{margin:0 0 .6mm}
.doc .cg b{font-weight:bold}
.doc .f{padding-top:0;line-height:1.15}
.doc .f .v{display:block;font-size:9pt;line-height:1.25;color:#000;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.doc .f.tall .v{white-space:normal}
.doc .bx.on{background:#111}
.doc .ln{text-align:center;font-style:normal;font-size:8.5pt;line-height:1;height:auto;min-height:3mm}
.doc .nv{font-size:11pt;font-weight:bold;text-align:center;line-height:7mm}
.doc .dv{font-style:normal;text-align:center}
.doc .note{color:#111}
.doc .sgi{display:block;height:9mm;max-width:58mm;object-fit:contain;object-position:left bottom;margin:.3mm 0}
.doc{font-size:10pt;color:#111;width:210mm}`;
const PRESU_CSS=`.doc *{box-sizing:border-box}
.doc{margin:0;font:10pt/1.35 "Liberation Sans",Arial,sans-serif;color:#111;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.doc .page{width:210mm;height:296mm;padding:14mm 15mm;display:flex;flex-direction:column}
.doc .hd{display:flex;gap:4mm;align-items:center;border-bottom:.6mm solid #111;padding-bottom:3mm}
.doc .logo{width:15mm;height:15mm}
.doc .co{flex:1;font-size:8.5pt}
.doc .co b{display:block;font-size:13pt}
.doc .tt{text-align:right}
.doc .tt h1{margin:0;font-size:16pt}
.doc .tt div{font-size:10pt}
.doc .two{display:grid;grid-template-columns:1fr 1fr;gap:6mm;margin-top:5mm}
.doc .box{border:.3mm solid #999;padding:2.5mm 3mm}
.doc .box h2{margin:0 0 1.5mm;font-size:8pt;text-transform:uppercase;letter-spacing:.4pt;color:#555}
.doc .sec{margin-top:4mm}
.doc .sec h2{font-size:8pt;text-transform:uppercase;letter-spacing:.4pt;background:#e9e9e9;padding:1mm 2mm;margin:0 0 1.5mm}
.doc table{width:100%;border-collapse:collapse}
.doc th,.doc td{border-bottom:.25mm solid #bbb;padding:1.6mm 1.5mm;text-align:left;vertical-align:top}
.doc th{font-size:8pt;color:#444}
.doc .n{text-align:right;white-space:nowrap}
.doc .totp{margin-left:auto;width:85mm;margin-top:3mm}
.doc .totp td{border:0;padding:.8mm 1.5mm}
.doc .totp .b td{font-weight:bold;font-size:12pt;border-top:.5mm solid #111}
.doc .cond{font-size:9pt;margin-top:4mm;line-height:1.35}
.doc .sig{display:grid;grid-template-columns:1fr 1fr;gap:10mm;margin-top:auto}
.doc .sig .sgi{display:block;height:16mm;max-width:75mm;object-fit:contain;margin-bottom:1mm}
.doc .sig div{border-top:.3mm solid #111;padding-top:1mm;font-size:8.5pt;height:26mm;display:flex;flex-direction:column;justify-content:flex-end}
.doc{width:210mm}`;
const COND=`<h3>CONDICIONES GENERALES DEL SERVICIO DE ASISTENCIA TÉCNICA <small>ELDOMTECS, S.L. · RD 58/1988</small></h3>
<p><b>1. Depósito.</b> Al recibir el aparato se entrega este resguardo con número de entrada correlativo, que también se marca en el aparato y en sus piezas separables. Es necesario presentarlo para recoger el presupuesto o el aparato; si se pierde, el titular deberá identificarse. El aparato debe entregarse con los accesorios necesarios para revisarlo; solo respondemos de los accesorios anotados en el anverso.</p>
<p><b>1 bis. Aparatos manipulados.</b> Si el aparato llega abierto, manipulado o reparado por terceros, se hará constar en el anverso. No respondemos de piezas que falten, tornillería, precintos ni daños anteriores a su entrega. El tiempo adicional de diagnóstico se incluirá en el presupuesto según la tarifa expuesta. Si la manipulación afecta a la seguridad del aparato, podremos no repararlo, informándole por escrito de los motivos.</p>
<p><b>2. Presupuesto.</b> El cliente tiene derecho a presupuesto previo por escrito, que se elaborará en el menor plazo posible, en la fecha prevista indicada en el anverso, y será válido durante 30 días. Se lo comunicaremos por teléfono y se lo enviaremos por escrito (WhatsApp, email o en mano). La aceptación debe constar por escrito: firma o respuesta escrita al mensaje. Si el plazo de entrega de un repuesto depende del proveedor, el presupuesto indicará la fecha prevista de entrega del aparato reparado y le avisaremos de cualquier retraso.</p>
<p><b>3. Revisión y tarifas.</b> La mano de obra es de <b>60,50 €/hora (IVA incluido)</b> en todos los aparatos. Thermomix, placas electrónicas y cafeteras superautomáticas son aparatos de línea electrónica (art. 3.5 del RD 58/1988): su revisión y presupuesto cuesta <b>20 € (IVA incluido)</b>; en otros aparatos no se cobra revisión. Se abona a cuenta al dejar el aparato y se descuenta del total si se efectúa la reparación; si el presupuesto no se acepta, corresponde a su elaboración y no se devuelve. Si la reparación no es posible (repuestos no disponibles o descatalogados, o desgaste que no permita garantizar el funcionamiento), se le informará por escrito de los motivos y la revisión corresponderá al diagnóstico realizado.</p>
<p><b>4. Renuncia y averías ocultas.</b> El cliente puede renunciar por escrito al presupuesto, fijando un importe máximo. Si durante la revisión o la reparación aparece una avería oculta, se le comunicará lo antes posible y no se continuará sin su conformidad.</p>
<p><b>5. Repuestos.</b> Se utilizan piezas nuevas, salvo autorización escrita del cliente para piezas compatibles en perfecto estado y a menor precio. Las piezas sustituidas se le entregan si las pide al dejar el aparato o antes de la reparación (salvo reparaciones en garantía del fabricante). No se sustituirán piezas innecesariamente.</p>
<p><b>6. Recogida.</b> Le avisaremos cuando el aparato esté reparado o cuando deba retirarse sin reparar. Si no se acepta el presupuesto, el aparato se devuelve en las mismas condiciones en que se entregó. Si para hacer el presupuesto es necesaria una prueba que pueda alterar el aparato o su avería, se le explicará antes y solo se hará con su autorización por escrito. Se entregará factura detallada de piezas, mano de obra y otros conceptos.</p>
<p><b>7. Almacenaje.</b> Si el aparato no se recoge en el plazo de <b>1 mes</b> desde nuestro aviso, se cobrarán gastos de almacenaje de <b>1 € por día natural</b>, y de <b>5 € por día natural</b> en aparatos grandes (lavadoras, frigoríficos y similares), según la tarifa expuesta en el establecimiento.</p>
<p><b>8. Garantía: 3 meses</b> en los aparatos entregados en el taller <b>y 6 meses</b> en los recogidos a domicilio con el formulario de masmasters.es (uso doméstico); <b>3 meses</b> en uso profesional o no doméstico. Se cuenta desde la recogida del aparato reparado y cubre la reparación efectuada: piezas sustituidas y trabajos realizados, incluidos los gastos que genere. Si se reproduce la avería reparada o surge un defecto causado por la reparación, se repara sin coste. No cubre otras averías distintas, el uso inadecuado, golpes, líquidos, cal, fuerza mayor ni el aparato manipulado o reparado por terceros. Para hacerla valer, presente la factura, que indica la fecha de recogida. En garantía no se cobra revisión; si la avería no está cubierta, se le informará por escrito del motivo antes de darle presupuesto.</p>
<p><b>9. Reclamaciones.</b> Hay hojas de reclamaciones a su disposición. También puede acudir a los servicios de consumo de la Generalitat o de su ayuntamiento, o a una asociación de consumidores.</p>
<p><b>10. Protección de datos.</b> Responsable: ELDOMTECS, S.L. Finalidad: gestionar la reparación, los avisos, la facturación y la garantía. Base: ejecución del contrato y obligaciones legales. No se ceden datos salvo obligación legal. Si marca «Documentos en PDF», le enviaremos resguardo, presupuesto y factura por WhatsApp o email. Puede ejercer sus derechos de acceso, rectificación, supresión y demás en eldomtecs@gmail.com, y reclamar ante la AEPD. Información completa a su disposición en el taller.</p>`;
const MM_HTML='<div class="mm" style="flex:1 1 0;min-width:0;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;white-space:nowrap"><div style="font:900 17pt Arial,Helvetica,sans-serif;letter-spacing:1.2pt;line-height:1">MASMASTERS</div><div style="font:600 8.5pt Arial,Helvetica,sans-serif;letter-spacing:3pt;margin-top:1mm">SERVICIO TÉCNICO</div></div>';
const MM_HTML_S='<div class="mm" style="flex:1 1 0;min-width:0;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;white-space:nowrap"><div style="font:900 14pt Arial,Helvetica,sans-serif;letter-spacing:.8pt;line-height:1">MASMASTERS</div><div style="font:600 7pt Arial,Helvetica,sans-serif;letter-spacing:2.2pt;margin-top:1mm">SERVICIO TÉCNICO</div></div>';
const empresaHTML=()=>{const e=DB.cfg.empresa;return `<b>${esc(e.nombre)}</b>CIF ${esc(e.cif)} · Servicio de asistencia técnica<br>${esc(e.dir)} · ${esc(e.cp)}<br>Tel. ${esc([e.tel,e.tel2].filter(Boolean).join(' · '))} · ${esc(e.email)}`};
const LOGO=`<svg class="logo" width="50" height="50" viewBox="0 0 100 100"><circle cx="50" cy="50" r="46" fill="none" stroke="#111" stroke-width="6"/><polyline points="12,52 32,52 40,30 50,74 60,40 66,52 88,52" fill="none" stroke="#111" stroke-width="6" stroke-linejoin="round" stroke-linecap="round"/></svg>`;
const fv=(lab,v,cls='')=>`<div class="f ${cls}">${lab}<span class="v">${esc(v)}</span></div>`;
const bx=on=>`<i class="bx${on?' on':''}"></i>`;
function resgHalf(it,copia,empresa){
  const o=it.op,c=it.cli,a=it.ap;
  return `<div class="half">${empresa?'':'<span class="cut">✂ cortar por aquí</span>'}
  <div class="hd">${LOGO}<div class="co" style="flex:none">${empresaHTML()}</div>${MM_HTML}
    <div class="tt"><h1>RESGUARDO DE DEPÓSITO${it.garantia?' · GARANTÍA':''}</h1><div class="cp">${copia}</div>
    ${it.garantia?`<div style="font-size:7.5pt;margin-top:1mm">Garantía de <b>${esc(it.garantia.code)}</b> · recogido ${fd(it.garantia.fRecogida)}${it.garantia.factura?' · fra. '+esc(it.garantia.factura):''}</div>`:`<div style="font-size:7.5pt;margin-top:1mm">Serie: ${it.serie==='TM'?'TM (Thermomix)':it.serie==='M'?'manual':'G (general)'}</div>`}
    <div class="num">Nº entrada <span class="nv">${esc(it.code)}</span></div><div class="num">Fecha recepción <i class="dv">${fd(it.fRec)}</i></div>${bcDocHTML(it.code,38,5.5)}</div></div>
  <div class="sec"><h2>Cliente</h2>
    <div class="row">${fv('Nombre y apellidos / Razón social',c.nombre,'w3')}${fv('DNI / NIE / CIF',c.dni)}</div>
    <div class="row">${fv('Domicilio',c.dom,'w3')}${fv('C.P. y población',c.cp)}</div>
    <div class="row">${fv('Teléfono',c.tel)}${fv('Otro teléfono',c.tel2)}${fv('Email',c.email,'w2')}</div></div>
  <div class="sec"><h2>Aparato</h2>
    <div class="row">${fv('Tipo de aparato',a.tipo)}${fv('Marca',a.marca)}${fv('Modelo',a.modelo)}${fv('Nº de serie',a.nserie)}</div>
    <div class="row">${fv('Accesorios entregados',a.acc,'w2')}${fv('Nº etiquetas / piezas marcadas',a.etiq)}</div>
    <div class="row">${fv('Estado visible: daños, golpes, rayas, faltas',a.estado)}</div>
    <div class="row">${fv('Avería o defecto indicado por el cliente / servicio solicitado',a.averia,'tall')}</div></div>
  <div class="sec"><h2>Opciones del cliente</h2>
    <div class="opts ck">${(()=>{const L=[];
      if(o.presu)L.push('Solicito presupuesto previo por escrito'+(o.fPrevPresu?' (previsto: '+fd(o.fPrevPresu)+')':''));
      if(o.renuncia)L.push('Renuncio al presupuesto y autorizo la reparación hasta <b>'+esc(String(o.renuncia).replace('.',','))+' €</b> IVA incl.');
      if(!o.presu&&o.fPrevPresu)L.push('Entrega prevista del aparato reparado: <b>'+fd(o.fPrevPresu)+'</b>');
      if(o.usadas)L.push('Autorizo piezas compatibles');
      if(o.pruebas)L.push('Autorizo pruebas que puedan alterar el aparato o su avería');
      if(o.piezas==='si')L.push('Quiero las piezas sustituidas');
      if(o.digital)L.push('Documentos en PDF por WhatsApp/email');
      const av=[['tel','llamada'],['wa','WhatsApp'],['email','email']].filter(([k])=>o.avisos?.includes(k)).map(x=>x[1]);
      if(av.length)L.push('Avisos por '+av.join(', '));
      const an=facAnt(it);
      if(an)L.push(`<b>${an.tipo==='completa'?'Factura':'Factura simplificada'} nº ${esc(an.num)}</b> (${fd(an.fecha)}): revisión pagada a cuenta · base ${eur(an.base)} + IVA ${an.ivaPct} % ${eur(an.iva)} = <b>${eur(an.total)}</b> · ${esc(an.pago)}`);
      else if(num(o.rev))L.push('Revisión '+eur(num(o.rev))+(o.revPago?' pagada: '+({efectivo:'efectivo',tarjeta:'tarjeta',transferencia:'transferencia'}[o.revPago]||esc(o.revPago)):' (pendiente de pago)'));
      if(o.grande)L.push('Gran aparato');
      if(typeof transpL==='function'){const T=transpL(it);if(T.length)L.push(T.map(x=>(x.k==='ida'?'Recogida':'Entrega')+' a domicilio '+eur(x.imp)).join(' · ')+' (IVA incl.)')}
      if(a.manip==='si')L.push('<b>Abierto o manipulado antes</b>');
      return L.map(t=>`<span>${bx(true)}${t}</span>`).join('');})()}</div></div>
  <div class="ft">${empresa?`<div class="ctl"><b>CONTROL INTERNO</b><br>Presupuesto <i class="ln"></i> € · comunicado el <i class="ln"></i><br>Aceptado <i class="bx"></i>sí <i class="bx"></i>no · el <i class="ln"></i> por <i class="ln"></i><br>Aviso “listo” <i class="ln"></i> · Entregado <i class="ln"></i><br>Factura nº <i class="ln" style="width:22mm"></i></div>`
    :`<div class="note"><b>Guarde este resguardo:</b> es necesario para recoger el aparato o el presupuesto. Revisión a cuenta, descontada si se repara. Garantía de la reparación: ${garMeses(it)} meses. Almacenaje desde 1 mes después del aviso. Hojas de reclamaciones a su disposición.</div>`}
    <div class="sig"><span class="d">Conforme con los datos y con las condiciones generales del dorso, que he leído.</span>${sigOk(it.firma)?`<img class="sgi" src="${esc(it.firma.img)}" alt="Firma">`:''}<span class="l">Firma del cliente${sigOk(it.firma)?' · '+fdt(it.firma.t):''}</span></div>
    <div class="sig"><span class="d">&nbsp;</span>${firmaEmpresaHTML(it.recibe,'Recibido por '+esc(DB.cfg.empresa.nombre.replace(/,? ?S\.L\.?$/,'')))}</div></div></div>`;
}
function resgDoc(it){
  const back=`<div class="half"><div class="cg">${COND}</div></div>`;
  // v38: por defecto las condiciones solo se imprimen detrás del ejemplar del cliente (la mitad del taller queda en blanco para ahorrar tinta)
  const backTaller=DB.cfg.condTaller===true?back:`<div class="half"></div>`;
  return{css:RESG_CSS,pages:[`<div class="page">${resgHalf(it,'EJEMPLAR PARA '+esc(DB.cfg.empresa.nombre.replace(/,? ?S\.L\.?$/,'').toUpperCase()),true)}${resgHalf(it,'EJEMPLAR PARA EL CLIENTE',false)}</div>`,
  `<div class="page">${backTaller}${back.replace('<div class="half">','<div class="half"><span class="cut">✂ cortar por aquí</span>')}</div>`]};
}
/* v42.1: PDF para el cliente (WhatsApp / email): una sola hoja A4 — arriba su ejemplar, abajo las condiciones generales */
function resgDocCliente(it){
  const h=resgHalf(it,'EJEMPLAR PARA EL CLIENTE',false).replace(/<span class="cut">[^<]*<\/span>/g,'').replace(/generales del dorso/g,'generales de abajo');
  return{css:RESG_CSS,pages:[`<div class="page">${h}<div class="half"><div class="cg">${COND}</div></div></div>`]};
}
function presuDoc(it){
  const p=it.presu||{lineas:[]},e=DB.cfg.empresa,s=ser(it),val=addD(p.fecha||today(),DB.cfg.validez),b=bonAplica(it);
  const k=calc(it,b===true),Cn=calc(it,true),oferta=b===null&&bonPctOf(it)>0,bonTxt=it.cli.habitual?'cliente habitual':'aceptado dentro de plazo';
  const rows=(p.lineas||[]).map(l=>`<tr><td>${TIPO[l.t]}</td><td>${esc(l.desc)}</td><td class="n">${esc(String(l.cant).replace('.',','))}${l.t==='mo'?' h':''}</td><td class="n">${eur(num(l.precio))}</td><td class="n">${eur(num(l.cant)*num(l.precio))}</td></tr>`).join('');
  return{css:PRESU_CSS,pages:[`<div class="page">
  <div class="hd">${LOGO}<div class="co" style="flex:none">${empresaHTML()}</div>${typeof MM_HTML==='string'?MM_HTML:''}<div class="tt"><h1>PRESUPUESTO</h1><div>Nº <b>${esc(it.code)}</b></div><div>Fecha: ${fd(p.fecha||today())}</div>${bcDocHTML(it.code)}</div></div>
  <div class="two"><div class="box"><h2>Cliente</h2><b>${esc(it.cli.nombre)}</b><br>${esc(it.cli.dom)}${it.cli.cp?', '+esc(it.cli.cp):''}<br>${esc(it.cli.tel)}${it.cli.email?' · '+esc(it.cli.email):''}</div>
  <div class="box"><h2>Aparato</h2><b>${esc([it.ap.tipo,it.ap.marca].filter(Boolean).join(' '))}</b><br>Modelo: ${esc(it.ap.modelo)||'—'} · Nº serie: ${esc(it.ap.nserie)||'—'}<br>Recibido el ${fd(it.fRec)}</div></div>
  ${it.garantia&&garCubre(it)==='no'?`<div class="sec"><h2>Garantía de la reparación ${esc(it.garantia.code)}: no cubierta</h2>${esc(it.garantia.motivo||'—')}</div>`:''}
  <div class="sec"><h2>Motivo de la reparación</h2>${esc(it.ap.averia)}</div>
  <div class="sec"><h2>Diagnóstico de la avería</h2>${esc(p.diag)||'—'}</div>${p.noinc?`<div class="sec"><h2>No incluido en este presupuesto</h2>${esc(p.noinc)}</div>`:''}
  <div class="sec"><h2>Importe · tarifa de mano de obra ${eur(s.tarifa)}/h + IVA</h2>
  <table><tr><th>Concepto</th><th>Descripción</th><th class="n">Cant.</th><th class="n">Precio</th><th class="n">Importe</th></tr>${rows}</table>
  <table class="totp"><tr><td>Base</td><td class="n">${eur(k.base)}</td></tr>${k.bon?`<tr><td>Bonificación ${k.bonPct} % en mano de obra (${esc(bonTxt)})</td><td class="n">−${eur(k.bon)}</td></tr>`:''}
  <tr><td>IVA ${k.ivaPct} %</td><td class="n">${eur(k.iva)}</td></tr><tr class="b"><td>TOTAL IVA incluido</td><td class="n">${eur(k.total)}</td></tr>
  ${transpTot(it)&&garCubre(it)!=='si'?transpL(it).map(x=>`<tr><td>${x.t} (IVA incl.)</td><td class="n">${eur(x.imp)}</td></tr>`).join('')+`<tr class="b"><td>TOTAL con transporte</td><td class="n">${eur(r2(k.total+transpTot(it)))}</td></tr>`:''}
  ${k.cuenta?`<tr><td>${webIda(it)?'Revisión y recogida ya abonadas':'Revisión ya abonada'}</td><td class="n">−${eur(r2(k.cuenta+webIda(it)))}</td></tr><tr><td><b>Pendiente de pago</b></td><td class="n"><b>${eur(r2(k.pend+(garCubre(it)!=='si'?transpTot(it)-webIda(it):0)))}</b></td></tr>`:''}
  ${oferta?`<tr class="b"><td>Si acepta hasta el ${fd(bonLimite(it))}: bonificación ${Cn.bonPct} % en mano de obra (−${eur(Cn.bon)} + IVA)</td><td class="n">${eur(Cn.total)}</td></tr>${Cn.cuenta?`<tr><td>Pendiente de pago con bonificación</td><td class="n">${eur(Cn.pend)}</td></tr>`:''}`:''}</table></div>
  <div class="cond"><b>Fecha prevista de entrega del aparato reparado:</b> ${fd(p.fEnt)||'a confirmar'}.<br>
  <b>Por favor, comuníquenos su decisión antes del ${fd(respHasta(it))}</b>: su aparato está abierto esperando su respuesta. Responda SÍ (lo reparamos), NO (lo montamos y puede recogerlo) o LLAMADME.<br>
  <b>Validez del precio:</b> ${DB.cfg.validez} días, hasta el ${fd(val)}.<br>
  Si no acepta el presupuesto, el importe de la revisión (${eur(num(it.op.rev))}) corresponde a su elaboración y el aparato se devuelve en las mismas condiciones en que se entregó. Repuestos nuevos salvo autorización escrita. Garantía de la reparación: ${garMeses(it)} meses. Condiciones generales en el resguardo de depósito.</div>
  <div class="sig"><div>${(()=>{const pr=persona(p.resp!==undefined?p.resp:it.recibe);return `${pr&&sigOk(pr.firma)?`<img class="sgi" src="${esc(pr.firma.img)}" alt="Firma">`:''}Fecha y firma del responsable de ${esc(e.nombre)}${pr?' · '+esc(pr.nombre)+' · '+fd(p.fecha||today()):''}`})()}</div><div>${sigOk(it.firmaPresu)?`<img class="sgi" src="${esc(it.firmaPresu.img)}" alt="Firma">`:''}Acepto el presupuesto · Fecha y firma del cliente${sigOk(it.firmaPresu)?' · '+fdt(it.firmaPresu.t):''}</div></div>
  </div>`,...(()=>{if(!p.fotosPdf)return[];const F=(cur===it.id&&document.querySelector('.fsel')?fotosMarcadas(it):fotosDe(it)).slice(0,6);return F.length?[`<div class="page"><div class="sec"><h2>Fotos del aparato · presupuesto Nº ${esc(it.code)}</h2><div style="display:grid;grid-template-columns:1fr 1fr;gap:4mm;margin-top:3mm">${F.map((f,n)=>`<figure style="margin:0"><img src="${esc(f)}" alt="Foto ${n+1}" style="width:100%;height:80mm;object-fit:cover;border:1px solid #ccc;border-radius:2mm"></figure>`).join('')}</div></div></div>`]:[]})()]};
}
/* módulo facturas → js/mod-facturas.js */
function verDoc(d,nombre,titulo){
  const dl=$('#dlg');dl.className='prev';
  const html=`<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><style>body{margin:0;background:#e9ebe8}${d.css}.doc{width:210mm;transform-origin:top left;background:#fff}.doc .page{box-shadow:0 2px 10px rgba(0,0,0,.15);margin-bottom:6mm}</style></head><body><div class="doc">${d.pages.join('')}</div><script>function f(){var s=Math.min(1,innerWidth/document.querySelector('.doc').offsetWidth);document.querySelector('.doc').style.transform='scale('+s+')';document.body.style.height=(document.querySelector('.doc').offsetHeight*s)+'px'}addEventListener('resize',f);f()<\/script></body></html>`;
  dl.innerHTML=`<div class="bar" style="margin-bottom:8px"><b style="margin-right:auto">${esc(titulo||'Vista previa')}</b><button class="btn" value="x">Cerrar</button></div><iframe title="Vista previa"></iframe><div class="bar" style="margin-top:8px;justify-content:flex-end"><button class="btn" value="print">🖨 Imprimir</button><button class="btn p" value="pdf">Descargar PDF</button></div>`;
  dl.querySelector('iframe').srcdoc=html;
  dl.onclick=async ev=>{const b=ev.target.closest('button');if(!b)return;
    if(b.value==='print')imprimir(d);
    if(b.value==='pdf'){toast('Generando PDF…');try{bajar(await pdfBlob(d),nombre)}catch(e){toast('No se pudo generar el PDF')}}
    if(b.value==='x'){dl.close()}};
  dl.onclose=()=>{dl.className='';dl.onclose=null};
  dl.showModal();
}
/* ---------- envíos por WhatsApp (en este aparato o en el móvil del taller) ---------- */
const ENVN={resp:'respuesta por WhatsApp',resgMail:'resguardo por email',presuMail:'presupuesto por email',facMail:'factura por email',resg:'resguardo en PDF',presu:'presupuesto en PDF',presuTxt:'presupuesto por WhatsApp',fac:'factura en PDF',aviso:'aviso «listo» por WhatsApp',recog:'recordatorio de recogida',recogFin:'aviso final de recogida'};
const colaPosible=()=>!!(SB&&cloudOn()&&DB.cfg.waMovil&&!WAT);
async function okDigital(it){if(it.op?.digital)return true;return confirmar('El cliente no marcó en el resguardo que acepta recibir documentos por WhatsApp o email. ¿Enviar igualmente?')}
function elegir(msg,opts){return new Promise(ok=>{const d=$('#dlg');d.onclose=null;d.innerHTML=`<p style="margin-top:0;white-space:pre-line">${esc(msg)}</p><div class="bar" style="flex-direction:column;align-items:stretch">${opts.map(([v,t,c])=>`<button class="btn ${c||''}" value="${v}">${t}</button>`).join('')}<button class="btn" value="">Cancelar</button></div>`;d.onclick=e=>{const b=e.target.closest('button');if(b){d.close();ok(b.value||null)}};d.showModal()})}
async function dondeEnviar(){
  if(!colaPosible())return'aqui';
  if(WAPREF==='aqui'||WAPREF==='movil')return WAPREF;
  return elegir('¿Desde dónde lo envías?',[['movil','📱 Desde el móvil del taller ('+DB.cfg.waMovil+')','p'],['aqui','💻 Desde este aparato']]);
}
async function enviarMailPDF(it,d,nombre,asunto,cuerpo){
  const m=(it.cli.email||'').trim();if(!m){toast('El cliente no tiene email: añádelo con «Editar datos»');return false}
  let copiado=false;try{await navigator.clipboard.writeText(m);copiado=true}catch(e){}
  const movil=navigator.canShare&&/Android|iPhone|iPad/i.test(navigator.userAgent);
  if(movil){toast(copiado?'Email del cliente copiado: elige Gmail y pégalo en «Para»':'Elige Gmail y escribe: '+m);await new Promise(r=>setTimeout(r,600));return compartirPDF(d,nombre,cuerpo)}
  toast('Generando PDF…');let b;try{b=await pdfBlob(d)}catch(e){toast('No se pudo generar el PDF');return false}
  bajar(b,nombre);abrirMail(m,asunto,cuerpo+'\n\n(Adjunto: '+nombre+')');toast('PDF descargado: adjúntalo al correo («'+nombre+'»)');return true;
}
async function ejecutarEnvio(it,k,x={}){
  let ok=false;const emp=DB.cfg.empresa.nombre;
  if(k==='resgMail')ok=await enviarMailPDF(it,resgDocCliente(it),'Resguardo '+it.code+'.pdf','Resguardo de depósito '+it.code+' · '+emp,'Le adjuntamos el resguardo de depósito '+it.code+' de su aparato.\n'+emp);
  if(k==='presuMail'){ok=await enviarMailPDF(it,presuDoc(it),'Presupuesto '+it.code+'.pdf','Presupuesto '+it.code+' · '+emp,presuTexto(it));if(ok)(it.presu.envios=it.presu.envios||[]).push({f:today(),m:'email'})}
  if(k==='facMail'){const f=(it.facturas||[]).find(z=>z.num===x.fac);if(!f){toast('Factura no encontrada');return false}ok=await enviarMailPDF(it,facDoc(f),'Factura '+f.num+'.pdf','Factura '+f.num+' · '+emp,facTexto(f,true))}
  const hola='Hola'+(it.cli?.nombre?' '+(w=>w.charAt(0).toUpperCase()+w.slice(1).toLowerCase())(String(it.cli.nombre).trim().split(/\s+/)[0]):'')+',';
  if(k==='resg')ok=await compartirPDF(resgDocCliente(it),'Resguardo '+it.code+'.pdf','Le escribe '+MARCA_SAT()+'. Le enviamos el resguardo de depósito '+it.code+' de su aparato. Guárdelo para recogerlo.\n📌 Guarde este número en sus contactos como «'+MARCA_SAT()+'»: por aquí le enviaremos el presupuesto y le avisaremos cuando esté listo.\n'+DB.cfg.empresa.nombre,it.cli.tel,hola);
  if(k==='presu'){ok=await compartirPDF(presuDoc(it),'Presupuesto '+it.code+'.pdf','Le escribe '+MARCA_SAT()+'. Le enviamos el presupuesto de su '+[it.ap.tipo,it.ap.modelo].filter(Boolean).join(' ')+' (nº '+it.code+').\nSu aparato está abierto esperando su respuesta: por favor, contéstenos antes del '+fd(respHasta(it))+' con SÍ (lo reparamos), NO (lo montamos y puede recogerlo) o LLAMADME.',it.cli.tel,hola);if(ok){(it.presu.envios=it.presu.envios||[]).push({f:today(),m:'PDF'})}}
  if(k==='presuTxt'){ok=abrirWa(it.cli.tel,presuTexto(it));if(ok){(it.presu.envios=it.presu.envios||[]).push({f:today(),m:'WhatsApp'})}}
  if(k==='fac'){const f=(it.facturas||[]).find(z=>z.num===x.fac);if(!f){toast('Factura no encontrada');return false}ok=await compartirPDF(facDoc(f),'Factura '+f.num+'.pdf',facTexto(f,true),it.cli.tel,hola)}
  if(k==='resp'){ok=abrirWa(it.cli.tel,x.txt||'')}
  if(k==='recog'||k==='recogFin'){ok=abrirWa(it.cli.tel,recogTexto(it,k==='recogFin'));if(ok)(it.recAvisos=it.recAvisos||[]).push({f:today(),t:k})}
  if(k==='aviso'){ok=abrirWa(it.cli.tel,avisoTexto(it));if(ok&&!it.fAviso){it.fAviso=today();toast('Aviso registrado con fecha de hoy')}}
  if(ok)log(it,'Enviado: '+ENVN[k]+(x.fac?' '+x.fac:'')+(x.qs?' ('+x.qs+')':'')+(WAT?' (móvil del taller)':''));
  return ok;
}
async function enviarWa(it,k,x={}){
  if(['resg','presu','presuTxt','fac','resgMail','presuMail','facMail'].includes(k)&&!(await okDigital(it)))return false;
  if(k.endsWith('Mail')&&!(it.cli.email||'').trim()){toast('El cliente no tiene email: añádelo con «Editar datos»');return false}
  const r=await dondeEnviar();if(!r)return false;
  if(r==='movil'){(it.envPend=it.envPend||[]).push({id:uid(),k,...x,t:new Date().toISOString(),de:quien()});log(it,'Pendiente en el móvil del taller: '+ENVN[k]+(x.fac?' '+x.fac:''));await save();render();toast('Enviado al móvil del taller: lo mandará por WhatsApp');return'cola'}
  const ok=await ejecutarEnvio(it,k,x);await save();render();return ok;
}
/* ---------- firmas en el móvil del taller ---------- */
const FIRN={R:'resguardo',P:'aceptación del presupuesto'};
async function firmaEnMovil(it,tipo,txt,extra={}){ // true = gestionado (enviado al móvil o cancelado)
  if(!colaPosible())return false;
  let r=FIRPREF;
  if(r==='preguntar')r=await elegir('¿Dónde firma el cliente?',[['movil','📱 En el móvil del taller ('+DB.cfg.waMovil+')','p'],['aqui','💻 Aquí (ratón, lápiz o pantalla táctil)']]);
  if(!r)return true;if(r==='aqui')return false;
  it.firmaPend={id:uid(),tipo,txt,...extra,t:new Date().toISOString(),de:quien()};
  log(it,'Firma de '+FIRN[tipo]+' pedida en el móvil del taller');await save();render();toast('Pide al cliente que firme en el móvil del taller');return true;
}
function firmaTxtR(it){return it.garantia?`${it.cli.nombre||'El cliente'} entrega en garantía el aparato ${apTxt(it.ap)} reparado con la entrada ${it.garantia.code} (entrada ${it.code}). Si la avería no está cubierta por la garantía, se le informará por escrito antes de darle presupuesto, sin cargo de revisión.`:`${it.cli.nombre||'El cliente'} entrega el aparato ${apTxt(it.ap)} (entrada ${it.code}) y está conforme con los datos del resguardo y con las condiciones generales, que ha leído.`}
function aplicarFirma(it,tipo,img,x={}){
  if(tipo==='R'){it.firma={img,t:new Date().toISOString()};log(it,'Firma del cliente en el resguardo'+(WAT?' (móvil del taller)':''))}
  if(tipo==='P'){it.firmaPresu={img,t:new Date().toISOString()};it.acept={estado:'si',fecha:today(),medio:'Firma'};log(it,'Cliente ACEPTA el presupuesto firmando en pantalla'+(x.total?': '+eur(x.total):'')+(WAT?' (móvil del taller)':''))}
}
const firmaSaltada=new Set();let firmando=false;
async function firmarPendiente(it,auto){
  const q=it.firmaPend;if(!q||firmando)return;firmando=true;
  try{
    const img=await abrirPad((q.tipo==='R'?'Firma del cliente · Resguardo ':'Aceptación del presupuesto ')+it.code,q.txt||firmaTxtR(it));
    if(!img){firmaSaltada.add(q.id);render();return}
    const cur=DB.items.find(i=>i.id===it.id)||it;if(!cur.firmaPend||cur.firmaPend.id!==q.id)return;
    aplicarFirma(cur,q.tipo,img,q);delete cur.firmaPend;await save();render();toast('Firma guardada. ¡Gracias!');
  }finally{firmando=false}
}
function avisoFirmas(){
  const L=DB.items.filter(i=>i.firmaPend&&msVer(i));if(!L.length)return'';
  if(!WAT)return `<div class="card ambc"><b>✍ ${L.length} firma${L.length>1?'s':''} esperando en el móvil del taller</b><div class="note" style="margin-top:4px">${L.map(i=>`<a href="#" data-goto="${i.id}">${esc(i.code)}</a> (${FIRN[i.firmaPend.tipo]})`).join(' · ')}</div></div>`;
  return `<div class="card ambc"><b>✍ Firmas pendientes en este móvil (${L.length})</b>${L.map(i=>`<div class="bar" style="margin-top:8px;align-items:center"><span style="flex:1 1 200px"><b>${esc(i.code)}</b> · ${esc(i.cli.nombre)} · ${FIRN[i.firmaPend.tipo]}</span><button class="btn p" data-firq="${esc(i.id)}">Firmar</button><button class="btn" data-firx="${esc(i.id)}" aria-label="Quitar">✕</button></div>`).join('')}</div>`;
}
/* el móvil del taller abre solo el panel de firma; los demás sincronizan más a menudo mientras esperan */
setInterval(()=>{
  if(document.visibilityState!=='visible'||!SB)return;
  const pend=DB.items?.some(i=>i.firmaPend);
  if(WAT||pend)sync();
  if(WAT&&pend&&!firmando&&!document.body.classList.contains('padopen')&&!$('#dlg')?.open){
    const it=DB.items.find(i=>i.firmaPend&&!firmaSaltada.has(i.firmaPend.id));if(it)firmarPendiente(it,true);
  }
},4000);
function avisoCola(){
  const L=[];for(const it of DB.items.filter(msVer))for(const q of(it.envPend||[]))L.push([it,q]);
  if(!L.length)return'';
  if(!WAT)return `<div class="card ambc"><b>📱 ${L.length} envío${L.length>1?'s':''} esperando en el móvil del taller</b><div class="note" style="margin-top:4px">${L.map(([it,q])=>`<a href="#" data-goto="${it.id}">${esc(it.code)}</a> (${esc(ENVN[q.k])})`).join(' · ')}</div></div>`;
  return `<div class="card ambc"><b>📱 Para enviar por WhatsApp desde este móvil (${L.length})</b>
    ${L.map(([it,q])=>`<div class="bar" style="margin-top:8px;align-items:center"><span style="flex:1 1 200px"><b>${esc(it.code)}</b> · ${esc(it.cli.nombre)} · ${esc(ENVN[q.k])}${q.fac?' '+esc(q.fac):''}${q.qs?' · '+esc(q.qs):''}<br><span class="note">pedido desde ${esc(q.de||'otro aparato')}, ${fdt(q.t)}</span></span><button class="btn wa" data-envq="${esc(it.id)}|${esc(q.id)}">Enviar</button><button class="btn" data-envx="${esc(it.id)}|${esc(q.id)}" aria-label="Quitar">✕</button></div>`).join('')}</div>`;
}
/* ---------- responder preguntas del cliente ---------- */
const HORARIO_DEF='De lunes a viernes, de 9:30 a 14:00 y de 17:00 a 19:00. Sábados, domingos y festivos, cerrado.';
const APARCAR_DEF='Aparcar en la zona es difícil, así que le recomendamos venir con un poco de tiempo.';
const mapaURL=()=>{const e=DB.cfg.empresa;return'https://www.google.com/maps/search/?api=1&query='+encodeURIComponent([e.nombre,e.dir,e.cp].filter(Boolean).join(', '))};
function respBase(it){
  const k=calc(it,false),p=it.presu||{},env=(p.envios||[])[0],val=addD(env?.f||p.fecha||today(),DB.cfg.validez),e=DB.cfg.empresa,rev=num(it.op.rev);
  const lin=(p.lineas||[]).filter(l=>num(l.cant)&&num(l.precio)).map(l=>'• '+(TIPO[l.t]||'')+(l.desc&&l.desc.trim().toLowerCase()!==(TIPO[l.t]||'').toLowerCase()?': '+l.desc.trim():'')+(l.t==='mo'?' ('+String(l.cant).replace('.',',')+' h)':'')+': '+eur(r2(num(l.cant)*num(l.precio)*(1+DB.cfg.iva/100)))).join('\n');
  return[
    ['incluye','¿Qué incluye el presupuesto?',lin?`El presupuesto ${it.code} incluye:\n${lin}\nTotal: ${eur(k.total)} con IVA incluido${it.op.revPago&&rev?`. Los ${eur(rev)} de la revisión que ya pagó se descuentan, así que al recoger pagaría ${eur(r2(k.total-rev))}`:''}.`:'Aún estamos preparando el presupuesto; se lo enviamos en cuanto lo tengamos.'],
    ['plazo','¿Cuánto tarda la reparación?',it.piezas?.on?`Estamos esperando una pieza${it.piezas.nota?' ('+it.piezas.nota+')':''}, pedida el ${fd(it.piezas.desde)}. En cuanto llegue lo reparamos y le avisamos.`:it.fRep?`Ya está reparado desde el ${fd(it.fRep)}. Le avisamos para que pueda pasar a recogerlo.`:`Una vez aceptado el presupuesto, lo reparamos en el menor tiempo posible y le avisamos en cuanto esté listo. Si hiciera falta pedir alguna pieza, se lo diríamos.`],
    ['garantia','¿Qué garantía tiene?',`La reparación tiene ${garMeses(it)} meses de garantía desde el día que recoge el aparato, sobre las piezas cambiadas y el trabajo realizado. Guarde la factura: indica la fecha de recogida.${it.garExt?' Además ha contratado la ampliación de '+it.garExt.meses+' meses.':usoProf(it)?'':' Si lo desea, puede ampliarla '+GX().meses+' meses más por '+eur(GX().precio)+'.'}`],
    ['piezas','¿Son piezas originales?',it.op.usadas?'Nos autorizó a usar piezas compatibles: son de calidad equivalente y más económicas, y tienen la misma garantía de '+garMeses(it)+' meses.':'Usamos piezas originales. Si prefiere piezas compatibles, más económicas y con la misma garantía, díganoslo y le pasamos el presupuesto con ellas.'],
    ['noacepto','¿Y si no acepto el presupuesto?',rev?`Solo se cobra la revisión de ${eur(rev)}${it.op.revPago?', que ya pagó':''}. Puede pasar a recoger el aparato tal como lo dejó.`:'No tiene ningún coste. Puede pasar a recoger el aparato tal como lo dejó.'],
    ['validez','¿Hasta cuándo vale el presupuesto?',`El presupuesto es válido hasta el ${fd(val)} (${DB.cfg.validez} días).`],
    ['pago','¿Cómo puedo pagar?','Puede pagar en efectivo, con tarjeta o por transferencia.'],
    ['horario','¿Qué horario tenéis?',DB.cfg.horario||HORARIO_DEF],
    ['donde','¿Dónde estáis?',`Estamos en ${[e.dir,e.cp].filter(Boolean).join(', ')}. Ubicación: ${mapaURL()}`],
    ['aparcar','¿Se puede aparcar?',DB.cfg.aparcar||APARCAR_DEF],
  ];
}
function respPropias(){return String(DB.cfg.respuestas||'').split('\n').map(l=>l.split('|')).filter(x=>x.length>1&&x[0].trim()&&x[1].trim()).map((x,i)=>['p'+i,x[0].trim(),x.slice(1).join('|').trim()])}
function respTodas(it){const r=[...respBase(it),...respPropias()];const sus=t=>t.replace(/\{nombre\}/g,(it.cli.nombre||'').split(' ')[0]).replace(/\{codigo\}/g,it.code).replace(/\{aparato\}/g,apTxt(it.ap));return r.map(([k,q,t])=>[k,q,sus(t)])}
function respMensaje(it,keys){
  const R=respTodas(it).filter(r=>keys.includes(r[0]));if(!R.length)return'';
  const nom=(it.cli.nombre||'').split(' ')[0];
  return `Hola${nom?' '+nom:''}:\n\n`+R.map(([,q,t])=>R.length>1?`*${q}*\n${t}`:t).join('\n\n')+`\n\nUn saludo,\n${DB.cfg.empresa.nombre}`;
}
async function abrirRespuesta(it){
  const R=respTodas(it),d=$('#dlg');d.className='prev';
  d.innerHTML=`<div class="bar" style="margin-bottom:6px"><b style="margin-right:auto">💬 Responder a ${esc(it.cli.nombre||'')}</b><button class="btn" value="x">Cerrar</button></div>
    <p class="note" style="margin:0 0 6px">Marca una o varias preguntas; el mensaje se prepara solo y lo puedes retocar.</p>
    <div class="rq" style="display:flex;flex-wrap:wrap;gap:6px">${R.map(([k,q])=>`<label class="chk" style="border:1px solid var(--line);border-radius:18px;padding:4px 10px;margin:0"><input type="checkbox" value="${k}"> ${esc(q)}</label>`).join('')}</div>
    <textarea id="rtxt" style="width:100%;min-height:220px;margin-top:10px" placeholder="Elige arriba una pregunta…"></textarea>
    <div class="bar" style="justify-content:flex-end;margin-top:8px"><button class="btn" value="copy">Copiar</button><button class="btn wa" value="wa">Enviar por WhatsApp</button></div>`;
  const upd=()=>{$('#rtxt').value=respMensaje(it,[...d.querySelectorAll('.rq input:checked')].map(x=>x.value))};
  d.querySelectorAll('.rq input').forEach(x=>x.onchange=upd);
  d.onclick=async ev=>{const b=ev.target.closest('button');if(!b)return;const txt=($('#rtxt')?.value||'').trim(),qs=[...d.querySelectorAll('.rq input:checked')].map(x=>R.find(r=>r[0]===x.value)?.[1]).filter(Boolean);
    if(b.value==='x'){d.close();return}
    if(!txt){toast('Elige una pregunta o escribe el mensaje');return}
    if(b.value==='copy'){try{await navigator.clipboard.writeText(txt);toast('Mensaje copiado')}catch(e){toast('No se pudo copiar')}return}
    if(b.value==='wa'){if(!it.cli.tel){toast('El cliente no tiene teléfono');return}d.close();await enviarWa(it,'resp',{txt,qs:qs.join(' · ')})}};
  d.onclose=()=>{d.className='';d.onclose=null};d.showModal();
}
async function anotarCliente(it){
  const d=$('#dlg');
  const t=await new Promise(ok=>{d.innerHTML=`<p style="margin-top:0"><b>📝 Lo que ha dicho o preguntado el cliente</b></p><textarea id="ntxt" style="width:100%;min-height:120px" placeholder="Ej.: pregunta si puede pagar a plazos; dice que pasará el jueves…"></textarea><div class="bar" style="justify-content:flex-end;margin-top:8px"><button class="btn" value="">Cancelar</button><button class="btn p" value="ok">Guardar en el historial</button></div>`;d.onclick=e=>{const b=e.target.closest('button');if(!b)return;const v=b.value?($('#ntxt').value||'').trim():'';d.close();ok(v)};d.showModal()});
  if(!t)return;log(it,'Cliente: '+t);await save();render();toast('Anotado en el historial');
}
function respCard(it){return `<div class="card"><h3>Conversación con el cliente<button class="hl" data-help="respuestas" aria-label="Ayuda">?</button></h3>
  <p class="note" style="margin-top:0">Respuestas preparadas a las preguntas habituales (presupuesto, plazo, garantía, horario, ubicación…), con los datos de esta entrada.</p>
  <div class="bar"><button class="btn wa" data-act="responder">💬 Responder al cliente</button><button class="btn" data-act="anotar">📝 Anotar lo que dice el cliente</button></div></div>`}
function bajar(blob,nombre){const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=nombre;document.body.appendChild(a);a.click();a.remove()}
function etqDoc(it,n){
  const w=num(DB.cfg.etq?.w)||54,h=num(DB.cfg.etq?.h)||17,code=it.code;
  const fs=Math.min(h*0.42,w*0.9/(code.length*0.6)).toFixed(2);
  const sub=[fd(it.fRec),(it.cli.nombre||'').split(' ')[0]].filter(Boolean).join(' · ');
  const css=`.doc .lab{width:${w}mm;height:${h}mm;display:flex;flex-direction:column;align-items:center;justify-content:center;overflow:hidden;page-break-after:always;break-after:page;font-family:Arial,Helvetica,sans-serif;color:#000;line-height:1.05}
  .doc .lab b{font-size:${fs}mm;letter-spacing:.1mm;white-space:nowrap}.doc .lab span{font-size:${Math.max(1.8,h*0.15).toFixed(2)}mm;white-space:nowrap;margin-top:.4mm}`;
  const qr=DB.cfg.etqQR!==false&&h>=12?qrSVG(urlFicha(it)):'',qs=(h-2).toFixed(2);
  const bc=DB.cfg.etqBC!==false,cc=codeCorto(code),bh=Math.max(4,h-(h>=15?7.2:5.4)).toFixed(2),fs1=Math.min(h>=15?4.2:3.6,(w-3)*0.9/(cc.length*0.6)).toFixed(2);
  const pages=Array.from({length:n},(_,i)=>bc&&i===0?`<div class="lab" style="padding:.6mm 1.5mm 0">${bcSVG(code,`width:${(w-3).toFixed(2)}mm;height:${bh}mm`)}<b style="font-size:${fs1}mm;margin-top:.5mm">${esc(cc)}</b>${h>=15?`<span>${esc(sub)}${n>1?' · 1/'+n:''}</span>`:''}</div>`:qr?`<div class="lab" style="flex-direction:row;justify-content:flex-start;gap:1.5mm;padding:0 1.5mm"><div style="width:${qs}mm;height:${qs}mm;flex:0 0 ${qs}mm">${qr.replace('<svg','<svg style="width:100%;height:100%"')}</div><div style="display:flex;flex-direction:column;align-items:flex-start;overflow:hidden"><b style="font-size:${Math.min(+fs,(w-h-4)*0.9/(code.length*0.6)).toFixed(2)}mm">${esc(code)}</b><span>${esc(sub)}${n>1?' · '+(i+1)+'/'+n:''}</span></div></div>`:`<div class="lab"><b>${esc(code)}</b><span>${esc(sub)}${n>1?' · '+(i+1)+'/'+n:''}</span></div>`);
  return{css,pages,page:`${w}mm ${h}mm`,title:'Etiquetas '+code};
}
function presuTexto(it){
  const p=it.presu||{lineas:[]},e=DB.cfg.empresa,val=addD(p.fecha||today(),DB.cfg.validez),b=bonAplica(it),k=calc(it,b===true),Cn=calc(it,true),pct=bonPctOf(it);
  const L=(p.lineas||[]).map(l=>`· ${TIPO[l.t]}${l.desc&&l.desc.trim().toLowerCase()!==TIPO[l.t].toLowerCase()?': '+l.desc:''}${l.t==='mo'?' ('+String(l.cant).replace('.',',')+' h)':num(l.cant)!==1?' (x'+l.cant+')':''}: ${eur(lineTotIVA(l))}`).join('\n');
  const gtxt=it.garantia&&garCubre(it)==='no'?`Su aparato, en garantía de la reparación ${it.garantia.code}, NO está cubierto por la garantía.\nMotivo: ${it.garantia.motivo||'—'}\n\n`:'';
  const ap=[it.ap.tipo,it.ap.marca,it.ap.modelo].filter(Boolean).join(' ').replace(/\b(\w+) \1\b/i,'$1'),np=nombrePila(it);
  return `Hola${np?' '+np:''} 👋\nLe escribe *${MARCA_SAT()}* (${e.dir}, ${String(e.cp).replace(/^\d{5}\s*/,'')}), donde dejó su *${ap}*${it.fRec?' el '+fd(it.fRec):''}.\n\n${gtxt}Ya lo hemos revisado.\nAvería: ${it.ap.averia}\nDiagnóstico: ${p.diag||'—'}\n\n*PRESUPUESTO Nº ${it.code}*\n${L}\n${k.bon?`· Bonificación ${k.bonPct} % en mano de obra (${it.cli.habitual?'cliente habitual':'aceptado en plazo'}): −${eur(k.bon*(1+k.ivaPct/100))}\n`:''}*Total: ${eur(k.total)}* (IVA incluido)${k.cuenta?`\nRevisión ya pagada: −${eur(k.cuenta)}\n*Pendiente: ${eur(k.pend)}*`:''}${b===null&&pct?`\n\n★ Si acepta hasta el ${fd(bonLimite(it))}, bonificación del ${pct} % en mano de obra: total ${eur(Cn.total)}${Cn.cuenta?` (pendiente ${eur(Cn.pend)})`:''}`:''}${p.noinc?`\n\nℹ️ No incluido: ${p.noinc}`:''}\n\n👉 Su aparato está abierto esperando su respuesta. Por favor, contéstenos *antes del ${fd(respHasta(it))}* con una palabra:\n*SÍ* → lo reparamos${p.fEnt?' (entrega prevista el '+fd(p.fEnt)+')':''}\n*NO* → lo montamos y puede recogerlo (la revisión de ${eur(num(it.op.rev))} corresponde a este presupuesto)\n*LLAMADME* → le llamamos y se lo explicamos\n\nEl precio se mantiene ${DB.cfg.validez} días, hasta el ${fd(val)}.\n\n${MARCA_SAT()} · ${e.nombre}\nTel. ${e.tel}`;
}
function avisoTexto(it){
  const e=DB.cfg.empresa,rate=it.op.grande?DB.cfg.almGrande:DB.cfg.alm;
  return `${e.nombre}\nHola, ${it.cli.nombre}. Su aparato (${[it.ap.tipo,it.ap.marca,it.ap.modelo].filter(Boolean).join(' ')}), entrada nº ${it.code}, ya está ${it.acept?.estado==='no'?'listo para recoger':'reparado y listo para recoger'}.\nTraiga el resguardo de depósito.\n\nLe recordamos que, pasado 1 mes desde este aviso, se aplican gastos de almacenaje de ${eur(rate)} por día natural.\n\n${e.dir}, ${e.cp} · Tel. ${e.tel}`;
}

/* impresión (iframe aislado) y PDF (contenedor con CSS acotado a .doc) */
function loadFrame(html){return new Promise(ok=>{const f=$('#pf');f.onload=()=>setTimeout(()=>ok(f),200);f.srcdoc=html})}
async function imprimir(d){
  const html=`<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><title>${esc(d.title||'Documento')}</title><style>@page{size:${d.page||'A4'};margin:${d.margin||0}}body{margin:0}${d.css}</style></head><body><div class="doc">${d.pages.join('')}</div></body></html>`;
  const f=await loadFrame(html);try{f.contentWindow.focus();f.contentWindow.print()}catch(e){toast('No se pudo abrir la impresión')}
}
async function pdfBlob(d){
  if(!window.html2pdf)throw new Error('sin html2pdf');
  const box=document.createElement('div');box.style.cssText='position:absolute;left:0;top:0;width:210mm;z-index:-1;opacity:0;pointer-events:none';const sy=scrollY;scrollTo(0,0);
  box.innerHTML=`<style>${d.css}.doc.pdf .page{height:296mm;page-break-after:auto}.doc.pdf .half{height:148mm}.doc.pdf .cg{text-align:left;hyphens:manual;-webkit-hyphens:manual;font-size:8.6pt;line-height:1.14}</style>`+d.pages.map(p=>`<div class="doc pdf">${p}</div>`).join('');
  document.body.appendChild(box);
  try{
    const els=[...box.querySelectorAll('.doc')];
    const opt={margin:0,image:{type:'jpeg',quality:.92},html2canvas:{scale:2,backgroundColor:'#fff',scrollX:0,scrollY:0},jsPDF:{unit:'mm',format:'a4',orientation:'portrait'}};
    let w=html2pdf().set(opt).from(els[0]).toPdf();
    for(const el of els.slice(1))w=w.get('pdf').then(pdf=>{pdf.addPage()}).from(el).toContainer().toCanvas().toPdf();
    return await w.outputPdf('blob');
  }finally{box.remove();scrollTo(0,sy)}
}
async function compartirPDF(d,nombre,texto,tel,saludo){
  toast('Generando PDF…');
  let b;try{b=await pdfBlob(d)}catch(e){console.log(e);toast('No se pudo generar el PDF; usa Imprimir → Guardar como PDF');return false}
  if(waNum(tel).length>=11)return waConPdf(b,nombre,(saludo?saludo+'\n':'')+texto+'\n(Le adjuntamos el PDF)',tel);
  const file=new File([b],nombre,{type:'application/pdf'});
  if(navigator.canShare&&navigator.canShare({files:[file]})){try{await navigator.share({files:[file],title:nombre,text:texto});return true}catch(e){if(e.name==='AbortError')return false}}
  const a=document.createElement('a');a.href=URL.createObjectURL(b);a.download=nombre;document.body.appendChild(a);a.click();a.remove();
  toast('PDF guardado en Descargas: '+nombre);return true;
}
/* v51: abre el chat del cliente con el mensaje escrito; el PDF se descarga una sola vez y se arrastra desde las descargas */
const WA_DESC={};
function waConPdf(b,nombre,texto,tel){return waConArchivos([{b,nombre}],texto,tel)}
function waConArchivos(L,texto,tel){
  const n=waNum(tel),nombre=L.length>1?L.length+' archivos ('+L[0].nombre+'…)':L[0].nombre,foto=/\.jpe?g$/i.test(L[0].nombre);let ya=true;
  for(const{b,nombre:nm}of L){const clave=nm+'|'+b.size;if(WA_DESC[clave]&&Date.now()-WA_DESC[clave]<4*3600e3)continue;ya=false;
    const u=URL.createObjectURL(b),a=document.createElement('a');a.href=u;a.download=nm;document.body.appendChild(a);a.click();a.remove();
    setTimeout(()=>URL.revokeObjectURL(u),60000);WA_DESC[clave]=Date.now()}
  document.querySelector('.wapdf')?.remove();
  const movil=/Android|iPhone|iPad/i.test(navigator.userAgent);
  const box=document.createElement('div');box.className='wapdf';
  box.innerHTML=`<b>${foto?'📷':'📄'} ${esc(nombre)}</b><span>${ya?'Ya estaba en Descargas (no se ha vuelto a descargar).':'Guardado en Descargas.'} ${movil?'En el chat pulsa 📎 → '+(foto?'Galería':'Documento')+' y elige '+(L.length>1?'los archivos':'el archivo')+'.':'Arrástra'+(L.length>1?'los':'lo')+' al chat desde <b>⬇</b> (arriba a la derecha) o con <b>Ctrl+J</b>, o en el chat pulsa 📎 → '+(foto?'Fotos y vídeos':'Documento')+' → Descargas.'} Luego pulsa enviar.</span>
    <div class="bar" style="margin:0"><button class="btn" data-wa="web">Abrir WhatsApp Web</button><button class="btn p" data-wa="x">Hecho</button></div>`;
  document.body.appendChild(box);
  box.addEventListener('click',e=>{const k=e.target.closest('[data-wa]')?.dataset.wa;if(!k)return;
    if(k==='web')window.open('https://web.whatsapp.com/send?phone='+n+'&text='+encodeURIComponent(texto),'_blank');
    if(k==='x')box.remove()});
  setTimeout(()=>box.remove(),10*60*1000);
  location.href='whatsapp://send?phone='+n+'&text='+encodeURIComponent(texto);
  return true;
}
/* v53: enviar fotos de la ficha al cliente */
async function enviarFotos(it){
  const F=fotosMarcadas(it);if(!F.length){toast('Esta entrada no tiene fotos');return false}
  const files=[];for(let k=0;k<F.length;k++){try{const b=await (await fetch(F[k])).blob();files.push({b,nombre:`${it.code} foto ${k+1}.jpg`})}catch(e){console.log(e)}}
  if(!files.length){toast('No se pudieron preparar las fotos');return false}
  const np=nombrePila(it),ap=[it.ap.tipo,it.ap.modelo].filter(Boolean).join(' ');
  const texto=`Hola${np?' '+np:''}, le escribe ${MARCA_SAT()}. Le enviamos ${files.length===1?'una foto':files.length+' fotos'} de su ${ap||'aparato'} (nº ${it.code}).`;
  const movil=/Android|iPhone|iPad/i.test(navigator.userAgent),FL=files.map(f=>new File([f.b],f.nombre,{type:f.b.type||'image/jpeg'}));
  let ok=false;
  if(movil&&navigator.canShare&&navigator.canShare({files:FL})){try{await navigator.share({files:FL,text:texto});ok=true}catch(e){if(e.name==='AbortError')return false}}
  else if(waNum(it.cli.tel).length>=11)ok=waConArchivos(files,texto,it.cli.tel);
  else{for(const f of files){const a=document.createElement('a');a.href=URL.createObjectURL(f.b);a.download=f.nombre;document.body.appendChild(a);a.click();a.remove()}toast('Fotos guardadas en Descargas');ok=true}
  if(ok){log(it,'Enviado: '+files.length+' foto(s) por WhatsApp');await save()}
  return ok;
}
const waNum=t=>{let d=String(t||'').replace(/\D/g,'');if(d.startsWith('00'))d=d.slice(2);if(d.length===9)d='34'+d;return d};
function abrirWa(tel,txt){const n=waNum(tel);if(!n){toast('El cliente no tiene teléfono');return false}window.open('https://wa.me/'+n+'?text='+encodeURIComponent(txt),'_blank');return true}
function abrirMail(mail,asunto,txt){if(!mail){toast('El cliente no tiene email');return false}location.href='mailto:'+encodeURIComponent(mail)+'?subject='+encodeURIComponent(asunto)+'&body='+encodeURIComponent(txt);return true}

/* firma con el dedo */
function abrirPad(titulo,texto){return new Promise(ok=>{
  const o=document.createElement('div');o.className='pad';
  o.innerHTML=`<div class="padbox" role="dialog" aria-modal="true" aria-label="${esc(titulo)}"><h3>${esc(titulo)}</h3><p>${esc(texto)}</p>
    <div class="padwrap"><canvas aria-label="Zona de firma"></canvas><span class="padline">Firme aquí</span></div>
    <div class="bar"><button class="btn" data-p="clr">Borrar</button><span class="sp"></span><button class="btn" data-p="no">Cancelar</button><button class="btn p" data-p="ok">Guardar firma</button></div></div>`;
  document.body.appendChild(o);document.body.classList.add('padopen');
  const cv=o.querySelector('canvas'),wrap=o.querySelector('.padwrap');
  let W=0,H=0,dpr=1,ctx=null,strokes=[],cur=null,pid=null;
  // los trazos se guardan en coordenadas 0..1 del recuadro: así se redibujan bien si cambia el tamaño
  const setup=()=>{
    const r=wrap.getBoundingClientRect();W=Math.max(1,r.width);H=Math.max(1,r.height);dpr=Math.min(3,Math.max(1,window.devicePixelRatio||1));
    cv.width=Math.round(W*dpr);cv.height=Math.round(H*dpr);
    ctx=cv.getContext('2d');ctx.setTransform(dpr,0,0,dpr,0,0);ctx.lineCap='round';ctx.lineJoin='round';ctx.strokeStyle='#111';ctx.fillStyle='#111';ctx.lineWidth=2.6;
    redraw();
  };
  const seg=(a,b)=>{ctx.beginPath();ctx.moveTo(a.x*W,a.y*H);ctx.lineTo(b.x*W,b.y*H);ctx.stroke()};
  const dot=a=>{ctx.beginPath();ctx.arc(a.x*W,a.y*H,1.3,0,7);ctx.fill()};
  const redraw=()=>{ctx.clearRect(0,0,W,H);for(const st of strokes){dot(st[0]);for(let k=1;k<st.length;k++)seg(st[k-1],st[k])}};
  const pt=e=>{const r=cv.getBoundingClientRect();return{x:Math.min(1,Math.max(0,(e.clientX-r.left)/r.width)),y:Math.min(1,Math.max(0,(e.clientY-r.top)/r.height))}};
  cv.addEventListener('pointerdown',e=>{if(pid!==null)return;e.preventDefault();pid=e.pointerId;try{cv.setPointerCapture(pid)}catch(x){}cur=[pt(e)];strokes.push(cur);dot(cur[0])});
  cv.addEventListener('pointermove',e=>{if(e.pointerId!==pid||!cur)return;e.preventDefault();
    const evs=(e.getCoalescedEvents&&e.getCoalescedEvents())||[];for(const ev of(evs.length?evs:[e])){const p=pt(ev);seg(cur[cur.length-1],p);cur.push(p)}});
  const up=e=>{if(e.pointerId!==pid)return;pid=null;cur=null};
  cv.addEventListener('pointerup',up);cv.addEventListener('pointercancel',up);cv.addEventListener('lostpointercapture',up);
  const ro=new ResizeObserver(()=>setup());ro.observe(wrap);
  const key=e=>{if(e.key==='Escape')done(null)};document.addEventListener('keydown',key);
  history.pushState({pad:1},'');const back=()=>done(null,true);addEventListener('popstate',back);
  let fin=false;
  function done(v,fromBack){if(fin)return;fin=true;ro.disconnect();document.removeEventListener('keydown',key);removeEventListener('popstate',back);
    if(!fromBack&&history.state&&history.state.pad)history.back();
    document.body.classList.remove('padopen');o.remove();ok(v)}
  o.addEventListener('click',e=>{const b=e.target.closest('[data-p]');if(!b)return;
    if(b.dataset.p==='clr'){strokes=[];cur=null;pid=null;redraw();return}
    if(b.dataset.p==='no'){done(null);return}
    const pts=strokes.flat();
    if(pts.length<3){toast('Falta la firma');return}
    // recorte a la zona firmada y exportación a PNG de como máximo 600×220
    let x0=1,y0=1,x1=0,y1=0;for(const p of pts){x0=Math.min(x0,p.x);y0=Math.min(y0,p.y);x1=Math.max(x1,p.x);y1=Math.max(y1,p.y)}
    const m=10,bx=Math.max(0,x0*W-m),by=Math.max(0,y0*H-m),bw=Math.min(W,x1*W+m)-bx,bh=Math.min(H,y1*H+m)-by;
    const sc=Math.min(2,600/bw,220/bh),out=document.createElement('canvas');out.width=Math.max(1,Math.round(bw*sc));out.height=Math.max(1,Math.round(bh*sc));
    const c=out.getContext('2d');c.lineCap='round';c.lineJoin='round';c.strokeStyle='#111';c.fillStyle='#111';c.lineWidth=2.6*sc;
    const X=p=>(p.x*W-bx)*sc,Y=p=>(p.y*H-by)*sc;
    for(const st of strokes){c.beginPath();c.arc(X(st[0]),Y(st[0]),1.3*sc,0,7);c.fill();c.beginPath();c.moveTo(X(st[0]),Y(st[0]));for(let k=1;k<st.length;k++)c.lineTo(X(st[k]),Y(st[k]));c.stroke()}
    done(out.toDataURL('image/png'));
  });
  setup();
})}

/* fotos */
const comprimir=f=>new Promise(ok=>{const r=new FileReader();r.onload=()=>{const im=new Image();im.onload=()=>{const m=1280,s=Math.min(1,m/Math.max(im.width,im.height)),c=document.createElement('canvas');c.width=im.width*s;c.height=im.height*s;c.getContext('2d').drawImage(im,0,0,c.width,c.height);ok(c.toDataURL('image/jpeg',.72))};im.onerror=()=>ok(null);im.src=r.result};r.readAsDataURL(f)});

/* ---------- eventos ---------- */
$('#nextBtn').addEventListener('click',()=>siguientePaso());
$('#scanBtn').addEventListener('click',()=>abrirEscaner());
$('#diosBtn').addEventListener('click',()=>diosToggle());
document.querySelector('nav').addEventListener('click',e=>{const b=e.target.closest('button');if(b){helpSec='';garDraft=null;go(b.dataset.v)}});
/* desplegables */
document.addEventListener('focusin',e=>{if(e.target.matches?.('input[data-cb]')){if(e.target.id==='a_tipo'&&!tipoAnt)tipoAnt=e.target.value;cbShow(e.target.id,true)}});
document.addEventListener('focusout',e=>{if(e.target.matches?.('input[data-cb]'))setTimeout(()=>{const a=document.activeElement;if(!a||!a.closest?.('.cbw'))cbHide()},200)});
document.addEventListener('input',e=>{if(e.target.id==='c_tel')pintarCliHint();if(e.target.matches?.('input[data-cb]')){cbShow(e.target.id,false);cbCascada(e.target.id)}});
document.addEventListener('keydown',e=>{if(e.key==='Escape')cbHide();if(e.key==='Enter'&&e.target.matches?.('input[data-cb]')){e.preventDefault();cbHide()}});
document.addEventListener('mousedown',e=>{if(e.target.closest('.cbl,.cbb'))e.preventDefault()});
document.addEventListener('click',e=>{
  const b=e.target.closest('[data-cbb]');
  if(b){e.preventDefault();const id=b.dataset.cbb,l=$('#'+id+'_l');if(id==='a_tipo'&&!tipoAnt)tipoAnt=V('a_tipo');if(l&&!l.hidden)cbHide();else cbShow(id,true);return}
  const o=e.target.closest('[data-cbo]');
  if(o){e.preventDefault();const l=o.closest('.cbl'),id=l.id.slice(0,-2),inp=$('#'+id);if(id==='a_tipo'&&!tipoAnt)tipoAnt=inp.value;inp.value=o.dataset.cbo;cbHide();cbCascada(id);
    const sig={a_tipo:'a_marca',a_marca:'a_modelo'}[id];
    if(sig){const nx=$('#'+sig);if(nx&&!nx.value&&cbOpts(sig).base.length)setTimeout(()=>cbShow(sig,true),30)}
    return}
  if(e.target.closest('.cbx'))e.preventDefault();else if(!e.target.closest('.cbw'))cbHide();
});
document.addEventListener('input',e=>{
  if(e.target.id==='rq'){rQ=e.target.value;const p=e.target.selectionStart;render();const n=$('#rq');n.focus();n.setSelectionRange(p,p)}
  if(e.target.id==='q'){q=e.target.value;const p=e.target.selectionStart;render();const n=$('#q');n.focus();n.setSelectionRange(p,p)}
  if(e.target.id==='serie'){manualVis();if(!V('a_tipo')&&e.target.value!=='M'){$('#o_rev').value=DB.cfg.ser[e.target.value].rev}revNote()}
  if(e.target.id==='o_rev'||e.target.id==='serie')revNote();
});
const CATMIN={15:'pequeño aparato, 15 min',30:'línea blanca, 30 min',60:'línea marrón y electrónica, 60 min'};
const revMax=s=>r2(num(s.tarifa)*(1+DB.cfg.iva/100)*(num(s.min)||15)/60);
function revNote(){const n=$('#revnote');if(!n)return;const s=DB.cfg.ser[lineaForm()],max=revMax(s);n.className=num(V('o_rev'))>max?'warn':'note';n.textContent='Máximo legal de la revisión si no se acepta: '+eur(max)+' ('+(CATMIN[num(s.min)||15])+' de la tarifa con IVA, art. 3.5 RD 58/1988).'}
document.addEventListener('change',async e=>{
  const t=e.target;
  if(t.id==='fe'){fEst=t.value;render()}
  if(t.id==='rmes'){rMes=t.value;render()}
  if(t.id==='netq'){const it=DB.items.find(i=>i.id===cur);if(it){it.ap.etiq=t.value;await save()}}
  if(t.id==='recin'){const f=t.files?.[0];t.value='';await reconocerFoto(f);return}
  if(t.id==='placain'){const f=t.files?.[0];t.value='';await leerPlaca(f);return}
  if(t.id==='fotoin'){const it=DB.items.find(i=>i.id===cur);
    if(cloudOn()){
      toast('Subiendo fotos…');await sync();
      if(st().h[it.id]!==ihash(it)){toast('Sin conexión: no se pueden subir las fotos ahora');return}
      const rows=[];for(const f of t.files){const d=await comprimir(f);if(d)rows.push({id:uid(),item_id:it.id,data:d})}
      const{error}=await SB.from('sat_fotos').insert(rows);
      if(error){toast('No se pudieron subir las fotos: '+error.message);return}
      FOTOS[it.id]=(FOTOS[it.id]||[]).concat(rows.map(r=>({id:r.id,data:r.data})));
      it.nfotos=(FOTOS[it.id]||[]).length;log(it,rows.length+(rows.length>1?' fotos añadidas':' foto añadida'));await save();render();toast('Fotos guardadas en la nube');return}
    let nf=0;for(const f of t.files){const d=await comprimir(f);if(d){(it.fotos=it.fotos||[]).push(d);nf++}}if(nf)log(it,nf+(nf>1?' fotos añadidas':' foto añadida'));await save();render();toast('Fotos guardadas')}
  if(t.id==='impin'){const f=t.files[0];if(!f)return;try{const d=JSON.parse(await f.text());if(!d.items||!d.cfg)throw 0;if(!(await confirmar('¿Sustituir los datos de este equipo por la copia «'+f.name+'» ('+d.items.length+' entradas)?')))return;if(d.fotosNube){for(const it of d.items)it.fotos=d.fotosNube.filter(x=>x.item_id===it.id).map(x=>x.data);delete d.fotosNube}DB=d;await save();go('list');toast('Copia restaurada')}catch(x){toast('El archivo no es una copia válida')}}
  if(t.dataset.l!==undefined&&t.dataset.f==='t'){const it=DB.items.find(i=>i.id===cur);leerPresu(it);render()}
});
document.addEventListener('input',e=>{
  const t=e.target;if(t.dataset?.l===undefined)return;
  const it=DB.items.find(i=>i.id===cur);if(!it)return;leerPresu(it);
  const c=document.querySelector(`[data-lt="${t.dataset.l}"]`);if(c)c.textContent=eur(lineTotIVA(it.presu.lineas[+t.dataset.l]));
  $('#totbox').innerHTML=totHTML(it);
});
function confirmar(msg){return new Promise(ok=>{const d=$('#dlg');d.innerHTML=`<p style="margin-top:0">${esc(msg)}</p><div class="bar" style="justify-content:flex-end"><button class="btn" value="no">Cancelar</button><button class="btn p" value="si">Aceptar</button></div>`;d.onclick=e=>{const b=e.target.closest('button');if(b){d.close();ok(b.value==='si')}};d.showModal()})}
document.addEventListener('keydown',e=>{if(e.key==='Enter'&&e.target.closest('#main')&&e.target.matches('input[data-l]')){e.target.blur()}});

document.addEventListener('click',async e=>{
  const t=e.target.closest('button,[data-open],[data-goto]');if(!t)return;
  if(t.dataset.goto){e.preventDefault();go('ficha',t.dataset.goto);return}
  if(t.dataset.rest){rEst=t.dataset.rest;render();return}
  if(t.dataset.help){helpSec=t.dataset.help;go('help');return}
  if(t.dataset.open){go('ficha',t.dataset.open);return}
  const it=cur?DB.items.find(i=>i.id===cur):null;
  if(t.dataset.add){leerPresu(it);const s=ser(it);it.presu.lineas.push({t:t.dataset.add,desc:t.dataset.add==='mo'?'Mano de obra':'',cant:t.dataset.add==='mo'?'1':'1',precio:t.dataset.add==='mo'?String(s.tarifa):''});render();return}
  if(t.dataset.fac!==undefined&&it){const f=(it.facturas||[])[+t.dataset.fac],fa=t.dataset.fa;if(!f)return;
    if(fa==='print')verDoc(facDoc(f),'Factura '+f.num+'.pdf','Factura '+f.num);
    if(fa==='share')await enviarWa(it,'fac',{fac:f.num});
    if(fa==='mail')await enviarWa(it,'facMail',{fac:f.num});
    if(fa==='rect')await facRectificar(it,+t.dataset.fac);
    await save();return}
  if(t.dataset.firq||t.dataset.firx){e.preventDefault();const xi=DB.items.find(i=>i.id===(t.dataset.firq||t.dataset.firx));if(!xi?.firmaPend)return;
    if(t.dataset.firq){firmaSaltada.delete(xi.firmaPend.id);await firmarPendiente(xi,false);return}
    if(await confirmar('¿Anular la petición de firma de '+xi.code+'?')){log(xi,'Petición de firma anulada');delete xi.firmaPend;await save();render()}return}
  if(t.dataset.pltdel!==undefined){const x=plantillas()[+t.dataset.pltdel];if(x&&await confirmar('¿Borrar la plantilla «'+x.n+'»?')){DB.cfg.plantillas.splice(+t.dataset.pltdel,1);if(SB)st().cfgDirty=true;await save();render()}return}
  if(t.dataset.envq||t.dataset.envx){e.preventDefault();const[iid,qid]=(t.dataset.envq||t.dataset.envx).split('|'),xi=DB.items.find(i=>i.id===iid);if(!xi)return;const q=(xi.envPend||[]).find(z=>z.id===qid);if(!q)return;
    if(t.dataset.envx){if(!(await confirmar('¿Quitar este envío pendiente sin enviarlo?')))return;log(xi,'Envío pendiente anulado: '+ENVN[q.k])}
    else if(!(await ejecutarEnvio(xi,q.k,q)))return;
    xi.envPend=xi.envPend.filter(z=>z.id!==qid);await save();render();return}
  if(t.dataset.del!==undefined){leerPresu(it);it.presu.lineas.splice(+t.dataset.del,1);render();return}
  if(t.dataset.pfirma){const p=persona(t.dataset.pfirma);if(!p)return;
    const inp=document.querySelector(`[data-pn="${CSS.escape(p.id)}"]`);if(inp)p.nombre=inp.value.trim();
    if(!p.nombre){toast('Escribe primero el nombre');inp?.focus();return}
    const img=await abrirPad('Firma de '+p.nombre,`Firma de ${p.nombre} para los resguardos y presupuestos de ${DB.cfg.empresa.nombre}.`);if(!img)return;
    p.firma={img,t:new Date().toISOString()};if(SB)st().cfgDirty=true;await save();render();toast('Firma guardada');return}
  if(t.dataset.pdel){const p=persona(t.dataset.pdel);if(p&&await confirmar('¿Quitar a '+(p.nombre||'esta persona')+' y su firma?')){DB.cfg.personal=personal().filter(x=>x.id!==p.id);if(YO===p.id){YO='';await idbSet('yo','')}if(SB)st().cfgDirty=true;await save();render()}return}
  if(t.dataset.fid){if(await confirmar('¿Borrar esta foto?')){const{error}=await SB.from('sat_fotos').delete().eq('id',t.dataset.fid);if(error){toast('No se pudo borrar: '+error.message);return}FOTOS[cur]=(FOTOS[cur]||[]).filter(f=>f.id!==t.dataset.fid);it.nfotos=FOTOS[cur].length;log(it,'Foto borrada');await save();render()}return}
  if(t.dataset.fdel!==undefined){if(await confirmar('¿Borrar esta foto?')){it.fotos.splice(+t.dataset.fdel,1);log(it,'Foto borrada');await save();render()}return}
  const a=t.dataset.act;if(!a)return;
  switch(a){
    case'nueva':garDraft=null;go('new');break;
    case'lista':go('list');break;
    case'ficha':go('ficha',cur);break;
    case'editar':go('edit',cur);break;
    case'guardar':await guardarEntrada();break;
    case'garNueva':{
      const hasta=garHasta(it);
      if(today()>hasta&&!(await confirmar(`La garantía venció el ${fd(hasta)} (${garMeses(it)+(num(it.garExt?.meses)||0)} meses desde la recogida del ${fd(it.fEntrega)}). ¿Registrarla igualmente como entrada en garantía?`)))break;
      garDraft={serie:it.serie,code:siguienteR(it),fRec:today(),recibe:yoValido(),
        garantia:{de:it.id,code:it.code,fRecogida:it.fEntrega,factura:it.factura||'',hasta,cubre:'',motivo:''},
        cli:structuredClone(it.cli),ap:{tipo:it.ap.tipo,marca:it.ap.marca,modelo:it.ap.modelo,nserie:it.ap.nserie,manip:'nc',averia:'',estado:'',acc:''},
        op:{presu:false,piezas:'no',avisos:structuredClone(it.op.avisos||['wa']),rev:0,revPago:'',fPrevPresu:addHab(today(),5),grande:!!it.op.grande}};
      view='new';cur=null;render();scrollTo(0,0);break}
    case'garGuardar':{
      const c=V('g_cubre'),m=V('g_motivo');
      if(c==='no'&&!m){toast('Escribe el motivo por el que no está cubierta');$('#g_motivo').focus();break}
      const antes=garCubre(it);it.garantia.cubre=c;it.garantia.motivo=m;
      if(c!==antes)log(it,c==='si'?'Garantía: CUBIERTA, se repara sin cargo':c==='no'?'Garantía: NO cubierta · '+m:'Garantía: pendiente de diagnóstico');
      await save();render();toast('Diagnóstico guardado');break}
    case'garAvisoWa':{
      const e=DB.cfg.empresa,txt=`${e.nombre}\nHola, ${it.cli.nombre}. Hemos revisado su aparato (${[it.ap.tipo,it.ap.marca,it.ap.modelo].filter(Boolean).join(' ')}), entrada ${it.code}, en garantía de la reparación ${it.garantia.code}.\n\nLa avería NO está cubierta por la garantía.\nMotivo: ${it.garantia.motivo}\n\nEn breve le enviamos el presupuesto. No se cobra revisión.\n\n${e.dir}, ${e.cp} · Tel. ${e.tel}`;
      if(abrirWa(it.cli.tel,txt)){log(it,'Aviso de garantía no cubierta enviado por WhatsApp');await save();render()}break}
    case'regPrint':imprimir(regDoc());break;
    case'pDado':{leerPresu(it);if(!(it.presu.lineas||[]).length){toast('Añade al menos una línea al presupuesto');break}it.presu.fecha=it.presu.fecha||V('p_fecha')||today();(it.presu.envios=it.presu.envios||[]).push({f:today(),m:'en mano o por teléfono'});log(it,'Presupuesto dado en mano o por teléfono');await save();render();toast('Presupuesto marcado como dado');break}
    case'pResg':log(it,'Resguardo impreso');await save();imprimir(resgDoc(it));break;
    case'firmaCancel':if(it.firmaPend&&await confirmar('¿Anular la petición de firma en el móvil?')){log(it,'Petición de firma anulada');delete it.firmaPend;await save();render()}break;
    case'firmaR':{
      if(await firmaEnMovil(it,'R',firmaTxtR(it)))break;
      const txt=it.garantia?`${it.cli.nombre||'El cliente'} entrega en garantía el aparato ${[it.ap.tipo,it.ap.marca,it.ap.modelo].filter(Boolean).join(' ')} reparado con la entrada ${it.garantia.code} (entrada ${it.code}). Si la avería no está cubierta por la garantía, se le informará por escrito antes de darle presupuesto, sin cargo de revisión.`:`${it.cli.nombre||'El cliente'} entrega el aparato ${[it.ap.tipo,it.ap.marca,it.ap.modelo].filter(Boolean).join(' ')} (entrada ${it.code}) y está conforme con los datos del resguardo y con las condiciones generales, que ha leído.`;
      const img=await abrirPad('Firma del cliente · Resguardo '+it.code,txt);if(!img)break;
      aplicarFirma(it,'R',img);await save();render();toast('Firma guardada: ya puede imprimir el resguardo');break}
    case'firmaRdel':if(await confirmar('¿Borrar la firma del resguardo?')){delete it.firma;log(it,'Firma del resguardo borrada');await save();render()}break;
    case'firmaP':{
      leerPresu(it);if(!(it.presu.lineas||[]).length){toast('Primero haz el presupuesto');break}
      if(!it.presu.fecha)it.presu.fecha=V('p_fecha')||today();
      const conB=bonPctOf(it)>0&&(it.cli.habitual||today()<=bonLimite(it)),k=calc(it,conB);
      const txt=`Acepto el presupuesto nº ${it.code} por un total de ${eur(k.total)} IVA incluido${k.bon?' (con bonificación del '+k.bonPct+' % en mano de obra)':''}${k.cuenta?', del que ya he abonado '+eur(k.cuenta)+' de revisión':''}.`;
      await save();if(await firmaEnMovil(it,'P',txt,{total:k.total}))break;
      const img=await abrirPad('Aceptación del presupuesto '+it.code,txt);if(!img)break;
      aplicarFirma(it,'P',img,{total:k.total});await save();render();toast('Presupuesto aceptado con firma');break}
    case'firmaPdel':if(await confirmar('¿Borrar la firma de aceptación? La aceptación queda registrada; cámbiala en Seguimiento si hace falta.')){delete it.firmaPresu;log(it,'Firma de aceptación borrada');await save();render()}break;
    case'etq':{const n=parseInt(V('netq'))||0;
      if(!n){it.ap.etiq='0';await save();toast('0 etiquetas: no se imprime ninguna');break}it.ap.etiq=String(n);log(it,n+(n>1?' etiquetas impresas':' etiqueta impresa'));await save();if(niimOn())niimVista(it,n);else imprimir(etqDoc(it,n));break}
    case'pdfResg':await enviarWa(it,'resg');break;
    case'fotosWa':await enviarFotos(it);break;
    case'niimTest':niimVista({code:'TM-2026-0000',fRec:today(),cli:{nombre:'Prueba'},ap:{}},1);break;
    case'mailResg':await enviarWa(it,'resgMail');break;
    case'pGuardar':leerPresu(it);it.presu.fecha=V('p_fecha')||today();log(it,'Presupuesto guardado: '+eur(calc(it,false).total));await save();render();toast('Presupuesto guardado');break;
    case'pPrint':case'pWa':case'pMail':case'pShare':{
      leerPresu(it);it.presu.fecha=V('p_fecha')||today();
      if(!(it.presu.lineas||[]).length){toast('Añade al menos una línea al presupuesto');break}
      const reg=m=>{(it.presu.envios=it.presu.envios||[]).push({f:today(),m});log(it,'Presupuesto enviado por '+m)};
      if(a==='pPrint'){log(it,'Presupuesto impreso');imprimir(presuDoc(it))}
      if(a==='pWa'){await save();await enviarWa(it,'presuTxt');break}
      if(a==='pMail'){await save();await enviarWa(it,'presuMail');break}
      if(a==='pShare'){await save();await enviarWa(it,'presu');break}
      await save();render();break}
    case'segGuardar':{
      let ev0='';const prevMedio=it.acept?.medio||'';const prev={ac:it.acept?.estado||'pend',fa:it.fAviso||'',fe:it.fEntrega||'',fac:it.factura||'',no:it.notas||''};
      const prevLl=it.acept?.llamar||'',ll=V('ac_llamar');
      it.acept={estado:V('ac_estado'),fecha:V('ac_fecha')||(!['pend','piensa'].includes(V('ac_estado'))?today():''),medio:V('ac_medio')};
      if(it.acept.estado==='piensa'){it.acept.llamar=ll&&ll>today()?ll:addHab(today(),3);
        if(prev.ac==='piensa'&&prevLl!==it.acept.llamar)ev0='📞 Llamado: se lo sigue pensando. Volver a llamar el '+fd(it.acept.llamar)}
      const prevRep=it.fRep||'',prevPz=!!it.piezas?.on;
      it.fRep=V('fRep');it.fAviso=V('fAviso');it.fEntrega=V('fEntrega');it.factura=V('factura');it.notas=V('notas');
      const pzOn=V('pz_on');it.piezas=it.piezas||{};it.piezas.nota=V('pz_nota');
      const ev=[];if(ev0)ev.push(ev0);
      if(pzOn&&!prevPz){it.piezas.on=true;it.piezas.desde=today();delete it.piezas.hasta;ev.push('Esperando piezas'+(it.piezas.nota?': '+it.piezas.nota:''))}
      if(!pzOn&&prevPz){it.piezas.on=false;it.piezas.hasta=today();ev.push('Piezas recibidas')}
      if(prevRep!==it.fRep&&it.fRep){ev.push('Reparado: '+fd(it.fRep));if(it.piezas.on){it.piezas.on=false;it.piezas.hasta=it.fRep}}
      if(prev.ac!==it.acept.estado)ev.push(it.acept.estado==='si'?'Cliente ACEPTA el presupuesto'+(it.acept.medio?' ('+it.acept.medio+')':''):it.acept.estado==='no'?'Cliente RECHAZA el presupuesto':it.acept.estado==='piensa'?'🤔 El cliente se lo está pensando. Volver a llamar el '+fd(it.acept.llamar):'Respuesta del cliente: pendiente');
      if(prev.fa!==it.fAviso&&it.fAviso)ev.push('Aviso de aparato listo: '+fd(it.fAviso));
      if(prev.fe!==it.fEntrega&&it.fEntrega)ev.push('Entregado al cliente: '+fd(it.fEntrega));
      if(prev.fac!==it.factura&&it.factura)ev.push('Factura nº '+it.factura);
      if(prev.no!==it.notas)ev.push('Notas modificadas');
      ev.forEach(x=>log(it,x));
      await save();render();toast('Seguimiento guardado');
      if(it.acept.estado==='si'&&it.acept.medio==='Teléfono'&&(prev.ac!=='si'||prevMedio!=='Teléfono')){
        if(!it.cli.tel){toast('Aceptado por teléfono: confírmalo por escrito (el cliente no tiene teléfono móvil guardado)');break}
        if(await confirmar('Aceptado por teléfono. ¿Enviar ahora la confirmación por WhatsApp para que quede por escrito?')){
          const k=calc(it,false),nom=(it.cli.nombre||'').split(' ')[0];
          const txt=`Hola${nom?' '+nom:''}:\n\nConfirmamos que nos ha aceptado por teléfono el presupuesto ${it.code} (${apTxt(it.ap)}) de ${eur(k.total)} con IVA incluido${it.op.revPago&&num(it.op.rev)?' (se descuentan los '+eur(num(it.op.rev))+' de la revisión ya pagada)':''}. Procedemos a la reparación y le avisaremos cuando esté listo.\n\nSi no es correcto, por favor, respóndanos a este mensaje.\n\nUn saludo,\n${DB.cfg.empresa.nombre}`;
          await enviarWa(it,'resp',{txt,qs:'confirmación de aceptación telefónica'});
        }else log(it,'Aceptación telefónica sin confirmación escrita');
      }
      break}
    case'recogido':{it.op.recPend=false;it.op.fRecogido=today();log(it,'Recogido en domicilio: '+fd(today()));await save();render();toast('Aparato recogido: ya está en el taller');break}
    case'repHoy':{const t=await elegirTec();if(t===null)break;const x=DB.items.find(i=>i.id===cur)||it;x.fRep=today();if(t)x.tec=t;if(x.piezas?.on){x.piezas.on=false;x.piezas.hasta=today()}log(x,'Reparado: '+fd(x.fRep)+(t?' · por '+t.nombre:''));await save();render();toast('Marcado como reparado');break}
    case'tecCambiar':{const t=await elegirTec(it.tec?.id);if(!t)break;const x=DB.items.find(i=>i.id===cur)||it;x.tec=t;log(x,'Técnico de la reparación: '+t.nombre);await save();render();break}
    case'avisoWa':if(!it.cli.tel){toast('El cliente no tiene teléfono');break}await enviarWa(it,'aviso');break;
    case'recogWa':case'recogFinWa':if(!it.cli.tel){toast('El cliente no tiene teléfono');break}await enviarWa(it,a==='recogWa'?'recog':'recogFin');break;
    case'avisoMail':{
      const ok=a==='avisoWa'?false:abrirMail(it.cli.email,'Su aparato '+it.code+' está listo',avisoTexto(it));
      if(ok){log(it,'Aviso «listo» enviado por '+(a==='avisoWa'?'WhatsApp':'email'));if(!it.fAviso){it.fAviso=today();toast('Aviso registrado con fecha de hoy')}await save();render()}break}
    case'responder':await abrirRespuesta(it);break;
    case'anotar':await anotarCliente(it);break;
    case'garExt':{if(usoProf(it)){toast('La ampliación es solo para uso doméstico');break}const gx=GX(it);if(gx.meses<=0){toast('Ya tiene la garantía máxima');break}if(!(await confirmar(`¿El cliente contrata la ampliación de garantía de ${gx.meses} meses por ${eur(gx.precio)} (IVA incluido)? Se añadirá a la factura.`)))break;
      it.garExt={meses:gx.meses,precio:gx.precio,f:today()};log(it,'Contrata ampliación de garantía +'+gx.meses+' meses: '+eur(gx.precio));await save();render();break}
    case'garExtQuitar':if(facActiva(it)){toast('Ya está facturada');break}delete it.garExt;log(it,'Ampliación de garantía anulada');await save();render();break;
    case'cliFill':{const o=DB.items.find(i=>i.id===t.dataset.from);if(!o)break;
      for(const[k,id]of[['nombre','c_nombre'],['dni','c_dni'],['dtipo','c_dtipo'],['dom','c_dom'],['cp','c_cp'],['email','c_email'],['tel2','c_tel2']]){const el=$('#'+id);if(el&&!el.value&&o.cli[k])el.value=o.cli[k]}
      if($('#c_prof')&&o.cli.prof)$('#c_prof').checked=true;$('#cliHint').innerHTML='<div class="cliHint">✓ Datos de '+esc(o.cli.nombre||'')+' rellenados. Revísalos.</div>';break}
    case'pltAdd':{const i=V('plt');if(i===''){toast('Elige una plantilla');break}const x=plantillas()[+i];leerPresu(it);const sr=ser(it);
      for(const l of x.lineas)it.presu.lineas.push({...l,precio:l.t==='mo'?String(sr.tarifa):l.precio});render();toast('Plantilla «'+x.n+'» añadida: revisa y guarda el presupuesto');break}
    case'pltSave':{leerPresu(it);const L=(it.presu.lineas||[]).filter(l=>num(l.cant));if(!L.length){toast('El presupuesto no tiene líneas');break}
      const d=$('#dlg');const n=await new Promise(ok=>{d.innerHTML=`<p style="margin-top:0"><b>Guardar como plantilla</b></p><label>Nombre<input id="pltn" placeholder="Ej.: TM31 · resistencia" value="${esc([it.ap.modelo||it.ap.tipo,(L.find(l=>l.t==='rep')||{}).desc].filter(Boolean).join(' · '))}"></label><div class="bar" style="justify-content:flex-end;margin-top:8px"><button class="btn" value="">Cancelar</button><button class="btn p" value="ok">Guardar</button></div>`;d.onclick=e=>{const b=e.target.closest('button');if(!b)return;const v=b.value?($('#pltn').value||'').trim():'';d.close();ok(v)};d.showModal()});
      if(!n)break;(DB.cfg.plantillas=DB.cfg.plantillas||[]).push({n,lineas:L.map(l=>({t:l.t,desc:l.desc||'',cant:l.cant,precio:l.precio}))});if(SB)st().cfgDirty=true;await save();render();toast('Plantilla «'+n+'» guardada');break}
    case'diosPw':{const a1=V('d_pw1'),a2=V('d_pw2');if(a1.length<8){toast('Mínimo 8 caracteres (mejor con letras y números)');break}if(a1!==a2){toast('Las contraseñas no coinciden');break}
      if(diosPuesta()&&!diosOn()){toast('Para cambiarla, activa antes el Modo Dios');break}
      if(typeof datosRecifrar==='function'&&!(await datosRecifrar(a1)))break;
      DB.cfg.dios2=await diosNuevo(a1);DB.cfg.diosHash='migrado';if(SB)st().cfgDirty=true;await save();render();toast('Contraseña del Modo Dios guardada');break}
    case'entregarFac':{
      if(!(await confirmar('¿Entregar hoy el aparato '+it.code+' a '+(it.cli.nombre||'el cliente')+'?')))break;
      it.fEntrega=today();log(it,'Entregado al cliente: '+fd(it.fEntrega));await save();render();
      const yaFac=!!facActiva(it);
      if(!yaFac){if(!facLineas(it,true).length){toast('Entregado');break}
        if(today()<facInicio()&&!diosOn()){toast('Entregado. La facturación con la app empieza el '+fd(facInicio()));break}
        const fp=await elegir('¿Cómo ha pagado el cliente?',[['Efectivo','💶 Efectivo','p'],['Tarjeta','💳 Tarjeta'],['Transferencia','🏦 Transferencia']]);
        if(fp&&$('#fa_pago'))$('#fa_pago').value=fp;
        await facEmitir(it)}
      const f=facActiva(it);if(!f)break;
      const r=await elegir('Factura '+f.num+(yaFac?' (ya emitida)':' emitida')+'. ¿Qué hacemos con ella?',[['print','🖨 Ver / imprimir','p'],['wa','PDF / WhatsApp'],['mail','Email']]);
      if(r==='print')verDoc(facDoc(f),'Factura '+f.num+'.pdf','Factura '+f.num);
      if(r==='wa')await enviarWa(it,'fac',{fac:f.num});
      if(r==='mail')await enviarWa(it,'facMail',{fac:f.num});
      break}
    case'facAnt':{const f=await facAnticipo(it);if(f){await save();render();toast('Factura de anticipo '+f.num+' emitida. Reimprime el resguardo para que el cliente tenga sus datos.')}break}
    case'facVer':verDoc(facDoc(facBorrador(it,facLeerOpt()),true),'Borrador factura '+it.code+'.pdf','Borrador de factura · sin validez');break;
    case'facEmitir':await facEmitir(it);break;
    case'libroCSV':case'libroPDF':{
      const d=V('lb_d'),h=V('lb_h');if(!d||!h||d>h){toast('Revisa las fechas');break}
      const L=facTodas(d,h);if(!L.length){toast('No hay facturas en ese periodo');break}
      if(a==='libroCSV')bajar(new Blob([facCSV(L)],{type:'text/csv;charset=utf-8'}),'Libro facturas '+d+' a '+h+'.csv');
      else{toast('Generando PDF de '+L.length+' facturas…');try{bajar(await pdfBlob({css:facDoc(L[0]).css,pages:L.map(f=>facDoc(f).pages[0])}),'Facturas '+d+' a '+h+'.pdf')}catch(e){toast('No se pudo generar el PDF')}}
      break}
    case'borrar':if((it.facturas||[]).length){toast('Esta entrada tiene facturas: no se puede borrar (hay que conservarlas)');break}
      if(await confirmar('¿Borrar la entrada '+it.code+'? No se puede deshacer.')){if(SB)st().del.push(it.id);DB.items=DB.items.filter(i=>i.id!==it.id);await save();go('list')}break;
    case'resetTodo':{
      const d=$('#dlg');
      const ok=await new Promise(r=>{d.innerHTML=`<p style="margin-top:0"><b>Se borrarán ${DB.items.length} entradas en todos los aparatos y se reiniciará la numeración.</b></p><p class="note">No se puede deshacer. Para confirmar, escribe BORRAR.</p><input id="rconf" autocomplete="off"><div class="bar" style="justify-content:flex-end;margin-top:10px"><button class="btn" value="">Cancelar</button><button class="btn d" value="ok">Borrar todo</button></div>`;d.onclick=e=>{const b=e.target.closest('button');if(!b)return;d.close();r(b.value==='ok'&&($('#rconf').value||'').trim().toUpperCase()==='BORRAR')};d.showModal()});
      if(!ok){toast('No se ha borrado nada');break}
      try{await hacerCopia(true)}catch(e){}
      if(SB){if(!cloudOn()){toast('Conéctate a la nube para borrar en todos los aparatos');break}
        try{const{error:e1}=await SB.from('sat_items').update({deleted:true}).eq('deleted',false);if(e1)throw e1;
          await SB.from('sat_fotos').delete().neq('item_id','');const{error:e3}=await SB.from('sat_counters').delete().neq('serie','');if(e3)throw e3}
        catch(e){toast('Error al borrar en la nube: '+(e.message||e));break}
        const S=st();for(const it of DB.items){delete S.h[it.id];delete S.base[it.id]}S.del=[];}
      DB.items=[];DB.cont={};await save();go('list');toast('Entradas borradas y numeración reiniciada');break}
    case'cfgGuardar':{
      const c=DB.cfg;if($('#g_festivos')){c.festivos=V('g_festivos');for(const k in festCache)delete festCache[k]}c.empresa={nombre:V('e_nombre'),cif:V('e_cif'),dir:V('e_dir'),cp:V('e_cp'),tel:V('e_tel'),tel2:V('e_tel2'),email:V('e_email')};
      for(const k of['TM','G']){const s=c.ser[k];s.nombre=V('s_'+k+'_nombre');s.tarifa=num(V('s_'+k+'_tarifa'));s.bonif=0;s.min=num(V('s_'+k+'_min'))||s.min||15;s.rev=num(V('s_'+k+'_rev'));DB.cont[k].n=Math.max(0,parseInt(V('s_'+k+'_n'))||0)}
      document.querySelectorAll('[data-pn]').forEach(e=>{const p=persona(e.dataset.pn);if(p)p.nombre=e.value.trim()});
      c.etq={w:num(V('t_w'))||40,h:num(V('t_h'))||12};if($('#t_imp'))c.impEtq=V('t_imp');if($('#t_dens'))c.niimDens=+V('t_dens')||3;if($('#t_qr'))c.etqQR=V('t_qr');if($('#t_bc'))c.etqBC=V('t_bc');c.iva=num(V('g_iva'));c.alm=num(V('g_alm'));c.almGrande=num(V('g_almG'));if($('#g_trIda'))c.transp={ida:V('g_trIda').trim(),vuelta:V('g_trVuelta').trim()};c.validez=parseInt(V('g_val'))||30;if($('#g_plz'))c.plazoResp=parseInt(V('g_plz'))||5;if($('#g_condT'))c.condTaller=V('g_condT');if($('#r_hor')){c.horario=V('r_hor').trim();c.aparcar=V('r_apa').trim();c.respuestas=V('r_pro')}if($('#g_facIni'))c.facInicio=V('g_facIni')||'2027-01-01';if($('#g_gxM'))c.garExt={total:parseInt(V('g_gxM'))||12,precio:num(V('g_gxP'))||60.5};
      if(SB){st().cfgDirty=true;if(cloudOn()){const y=new Date().getFullYear();for(const k of['TM','G'])if(DB.cont[k].year===y)await SB.from('sat_counters').upsert({serie:k,year:y,n:DB.cont[k].n})}}
      await save();render();toast('Ajustes guardados');break}
    case'copiaYa':await hacerCopia(true);break;
    case'copiaDir':try{const h=await showDirectoryPicker({id:'sat-copias',mode:'readwrite'});copiaDir=h;try{await idbSet('copiaDir',h)}catch(e){console.log(e)}render();await hacerCopia(true)}catch(x){if(x&&x.name!=='AbortError')toast('No se pudo usar esa carpeta')}break;
    case'exp':{DB.cfg.ultimaCopia=today();await guardarDB();fsStatus();const b=new Blob([JSON.stringify(DB)],{type:'application/json'});const l=document.createElement('a');l.href=URL.createObjectURL(b);l.download='eldomtecs-sat-copia-'+today()+'.json';document.body.appendChild(l);l.click();l.remove();toast('Copia descargada');break}
    case'fNew':try{fileH=await showSaveFilePicker({suggestedName:'eldomtecs-sat-datos.json',types:[{description:'Datos SAT',accept:{'application/json':['.json']}}]});await idbSet('fileH',fileH);await writeFile(true);toast('Archivo de datos creado')}catch(x){}break;
    case'fOpen':try{const[h]=await showOpenFilePicker({types:[{description:'Datos SAT',accept:{'application/json':['.json']}}]});const d=JSON.parse(await(await h.getFile()).text());if(!d.items||!d.cfg)throw 0;
      if(!(await confirmar('¿Cargar «'+h.name+'» ('+d.items.length+' entradas) y guardar ahí a partir de ahora?')))break;DB=d;fileH=h;await idbSet('fileH',h);await guardarDB();await writeFile(true);go('list');toast('Archivo cargado')}catch(x){if(x&&x.name!=='AbortError')toast('No se pudo abrir el archivo')}break;
    case'pAdd':{document.querySelectorAll('[data-pn]').forEach(e=>{const p=persona(e.dataset.pn);if(p)p.nombre=e.value.trim()});
      (DB.cfg.personal=personal()).push({id:uid(),nombre:'',firma:null});if(SB)st().cfgDirty=true;await save();render();
      const ins=document.querySelectorAll('[data-pn]');if(ins.length)ins[ins.length-1].focus();break}
    case'yoSave':YO=V('yo');await idbSet('yo',YO);if($('#pedirOper')){DB.cfg.pedirOperario=$('#pedirOper').checked;if(SB)st().cfgDirty=true;await save()}toast(persona(YO)?'Este aparato es de '+persona(YO).nombre:'En este aparato se elige la persona en cada entrada');render();break;
    case'waSave':{const soy=V('wa_soy');WAT=soy;await idbSet('waTaller',soy);if($('#wa_pref')){WAPREF=V('wa_pref');await idbSet('waPref',WAPREF)}if($('#fir_pref')){FIRPREF=V('fir_pref');await idbSet('firPref',FIRPREF)}
      if(soy){if(!DEVN){toast('Pon antes un nombre a este aparato (arriba)');WAT=false;await idbSet('waTaller',false);render();break}DB.cfg.waMovil=DEVN}else if(DB.cfg.waMovil===DEVN)DB.cfg.waMovil='';
      if(SB)st().cfgDirty=true;await save();render();toast('Guardado');break}
    case'devSave':DEVN=V('dev_name');await idbSet('dev',DEVN);toast('Nombre guardado: '+quien());render();break;
    case'sbConn':await cloudConnect();break;
    case'sbOut':await cloudLogout();break;
    case'sbSync':await sync();toast(cloudMsg||'Sincronizado');render();break;
    case'fSave':if(await writeFile(true))toast('Guardado en '+fileH.name);else toast('Primero crea o abre un archivo de datos');break;
  }
});
$('#fs').addEventListener('click',()=>{if(dirty&&fileH)writeFile(true)});

const ponerT=()=>{window.__t={reg:()=>regDoc(),etq:(id,n)=>etqDoc(DB.items.find(i=>i.id===id),n),resgDoc:id=>resgDoc(DB.items.find(i=>i.id===id)),resgCli:id=>resgDocCliente(DB.items.find(i=>i.id===id)),presuDoc:id=>presuDoc(DB.items.find(i=>i.id===id)),cur:()=>cur,db:()=>DB,render:()=>render(),bcSVG,placaSugerir,view:()=>view,garDraft:()=>garDraft,save:()=>save(),today,addD};};
const arrancar=()=>{ponerT();return load().then(()=>{render();setTimeout(operarioInicio,300);setTimeout(pendAuto,800);abrirPorHash()||setTimeout(abrirPorHash,3000);setTimeout(copiaAuto,1500);diosPintar()}).catch(e=>{if(!/borrado|sin llave/.test(e?.message||''))throw e})};
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',arrancar);else arrancar();
if(navigator.storage&&navigator.storage.persist)navigator.storage.persist().catch(()=>{});
if('serviceWorker' in navigator&&location.protocol.startsWith('http'))navigator.serviceWorker.register('sw.js').catch(e=>console.log(e));
