/* ELDOMTECS SAT · módulo reconocedor (se carga después de core.js) */
SAT_MODS.reconocedor={n:'Reconocer Thermomix y leer la placa (fotos)',v:'1.0'};
/* ================= RECONOCER THERMOMIX POR FOTO (opcional) ================= */
/* MobileNetV2 (ImageNet, ONNX Model Zoo, Apache-2.0) cuantizado a 8 bits y ejecutado con TensorFlow.js.
   Se carga solo al usarlo, desde la carpeta modelo/ de la propia web. Las fotos no salen del aparato. */
const REC_BASE='modelo/';
const REC_MOD=[['tm21','TM21'],['tm31','TM31'],['tm5','TM5'],['tm6','TM6'],['tm7','TM7']];
let REC=null;
function recScript(src){return new Promise((ok,ko)=>{const s=document.createElement('script');s.src=src;s.onload=ok;s.onerror=()=>ko(new Error('no se pudo cargar '+src));document.head.append(s)})}
function recCargar(){
  if(REC)return REC;
  REC=(async()=>{
    if(!window.tf)await recScript(REC_BASE+'tf.min.js');
    const[g,bin,ref]=await Promise.all([fetch(REC_BASE+'mbv2.json').then(r=>r.json()),fetch(REC_BASE+'mbv2.bin').then(r=>r.arrayBuffer()),fetch(REC_BASE+'ref.json').then(r=>r.json())]);
    const W=t=>{
      if(!t.q)return new Float32Array(bin,t.o,t.n);
      const u=new Uint8Array(bin,t.o,t.n),O=t.shape[0],k=t.n/O,mn=new Float32Array(bin,t.mo,O),sc=new Float32Array(bin,t.so,O),f=new Float32Array(t.n);
      for(let o=0;o<O;o++)for(let j=0;j<k;j++)f[o*k+j]=u[o*k+j]*sc[o]+mn[o];return f};
    const ops=g.ops.map(op=>{if(op.t!=='conv')return op;
      const[O,I,kh,kw]=op.w.shape,w=W(op.w),dw=op.g>1,t=new Float32Array(O*I*kh*kw);
      // ONNX [O,I,kh,kw] → tf [kh,kw,I,O] (o dw: [kh,kw,O,1])
      for(let o=0;o<O;o++)for(let i=0;i<I;i++)for(let y=0;y<kh;y++)for(let x=0;x<kw;x++){
        const src=((o*I+i)*kh+y)*kw+x,dst=dw?((y*kw+x)*O+o):(((y*kw+x)*I+i)*O+o);t[dst]=w[src]}
      return{...op,wt:tf.tensor4d(t,dw?[kh,kw,O,1]:[kh,kw,I,O]),bt:tf.tensor1d(W(op.b))}});
    const dec=s=>{const b=atob(s),a=new Int8Array(b.length);for(let i=0;i<b.length;i++)a[i]=b.charCodeAt(i);return Float32Array.from(a,v=>v/127)};
    return{ops,out:g.output,ref:ref.map(r=>({m:r.m,e:dec(r.e)}))};
  })().catch(e=>{REC=null;throw e});
  return REC;
}
function recEmbed(R,canvas){
  return tf.tidy(()=>{
    let x=tf.browser.fromPixels(canvas).toFloat().div(255).sub([0.485,0.456,0.406]).div([0.229,0.224,0.225]).expandDims();
    const V={input:x};
    for(const op of R.ops){
      const a=V[op.i];
      if(op.t==='conv'){const p=[[0,0],[op.p,op.p],[op.p,op.p],[0,0]];
        V[op.y]=(op.g>1?tf.depthwiseConv2d(a,op.wt,op.s,p):tf.conv2d(a,op.wt,op.s,p)).add(op.bt)}
      else if(op.t==='relu6')V[op.y]=tf.clipByValue(a,0,6);
      else if(op.t==='add')V[op.y]=a.add(V[op.j]);
      else if(op.t==='gap')V[op.y]=a.mean([1,2]);
    }
    const e=V[R.out].flatten();return e.div(e.norm()).dataSync();
  });
}
function recRecortes(img){const w=img.naturalWidth||img.width,h=img.naturalHeight||img.height,s=Math.min(w,h);
  return[[1,.5],[1,.6],[.8,.55],[.65,.55]].map(([z,cy])=>{const ss=s*z,c=document.createElement('canvas');c.width=c.height=224;
    c.getContext('2d').drawImage(img,(w-ss)/2,Math.min(Math.max(h*cy-ss/2,0),h-ss),ss,ss,0,0,224,224);return c})}
const recEnc=e=>{let s='';for(const v of e){const q=Math.max(-127,Math.min(127,Math.round(v*127)));s+=String.fromCharCode(q&255)}return btoa(s)};
function recClasificar(R,embs,aprendidas){
  const dec=s=>{const b=atob(s),a=new Float32Array(b.length);for(let i=0;i<b.length;i++){const v=b.charCodeAt(i);a[i]=(v>127?v-256:v)/127}return a};
  const refs=[...R.ref,...(aprendidas||[]).map(r=>({m:r.m,e:dec(r.e)}))];
  const por={};
  for(const r of refs){let best=-1;for(const q of embs){let d=0;for(let i=0;i<q.length;i++)d+=q[i]*r.e[i];if(d>best)best=d}(por[r.m]=por[r.m]||[]).push(best)}
  const sc=Object.entries(por).map(([m,L])=>{L.sort((a,b)=>b-a);return[m,(L[0]+(L[1]??L[0]))/2]}).sort((a,b)=>b[1]-a[1]);
  return sc;
}
async function reconocerFoto(file){
  if(!file)return;const d=$('#dlg');
  d.innerHTML=`<p style="margin-top:0"><b>Reconociendo el aparato…</b></p><p class="note" id="recm">La primera vez descarga el reconocedor (unos 4 MB). Después funciona sin esperar.</p>`;d.onclose=null;d.showModal();
  let sc,emb;
  try{
    const R=await recCargar();const img=new Image();img.src=URL.createObjectURL(file);await img.decode();
    const cs=recRecortes(img);emb=cs.slice(0,2).map(c=>recEmbed(R,c));URL.revokeObjectURL(img.src);
    sc=recClasificar(R,emb,DB.cfg.recEmb);
  }catch(e){const m=$('#recm');if(m)m.textContent='No se pudo usar el reconocedor ('+(e.message||e)+'). Comprueba la conexión la primera vez.';return}
  const nom=Object.fromEntries(REC_MOD),[m1,s1]=sc[0],s2=(sc.find(x=>x[0]!==m1)||[,0])[1],otro=(sc.find(x=>x[0]!==m1)||[''])[0];
  let txt,sug=m1;
  const nuevas=k=>(DB.cfg.recEmb||[]).filter(r=>r.m===k).length,par=m1==='tm5'||m1==='tm6';
  if(s1<0.70){txt='No lo reconozco con seguridad. ¿Es una Thermomix? Elige el modelo o cancela.';sug=''}
  else if(par&&(nuevas('tm5')<8||nuevas('tm6')<8||!['tm5','tm6'].includes(otro)||s1-s2<0.05)){txt='Es una <b>TM5 o TM6</b>. Mira el frente: si debajo de la pantalla hay <b>4 iconos impresos</b> (casa, báscula…), es TM5; si la pantalla es grande y el marco liso, TM6.';sug=''}
  else txt=`Parece una <b>${nom[m1]}</b>${s1-s2<0.04?' (no del todo seguro; la siguiente opción es '+nom[otro]+')':''}.`;
  d.innerHTML=`<p style="margin-top:0">${txt}</p><p class="note">Confirma el modelo correcto: la app aprende de cada confirmación.</p>
  <div class="bar" style="flex-wrap:wrap">${REC_MOD.map(([k,n])=>`<button class="btn ${k===sug?'p':''}" value="${k}">${n}</button>`).join('')}</div>
  <div class="bar" style="justify-content:flex-end;margin-top:8px"><button class="btn" value="">Cancelar</button></div>`;
  d.onclick=async e=>{const b=e.target.closest('button');if(!b)return;d.close();const k=b.value;if(!k)return;
    const set=(id,v)=>{const i=$('#'+id);if(i)i.value=v};set('a_tipo','Thermomix');set('a_marca','Thermomix');set('a_modelo',nom[k]);
    const L=DB.cfg.recEmb=(DB.cfg.recEmb||[]);L.push({m:k,e:recEnc(emb[0]),f:today()});if(L.length>120)L.splice(0,L.length-120);
    if(SB)st().cfgDirty=true;await save();toast('Modelo '+nom[k]+' aplicado'+(k!==sug&&sug?' · gracias, la app lo tendrá en cuenta':''))};
}

/* ================= LEER LA PLACA DEL APARATO (foto, opcional) ================= */
let TESS=null;
function cargarTesseract(){
  if(window.Tesseract)return Promise.resolve();
  if(TESS)return TESS;
  TESS=new Promise((ok,ko)=>{const s=document.createElement('script');s.src='https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js';s.onload=ok;s.onerror=()=>{TESS=null;ko(new Error('sin conexión'))};document.head.append(s)});
  return TESS;
}
function placaSugerir(txt,codigos){
  const T=String(txt||'').replace(/[|]/g,'I'),U=T.toUpperCase(),N=nrm(T),out={marca:'',modelo:'',nserie:'',tipo:''};
  const marcas=[['vorwerk','Thermomix'],['thermomix','Thermomix'],...[...new Set(Object.values(CAT_MARCAS).flat())].map(m=>[nrm(m),m])];
  for(const[k,m]of marcas)if(k&&k!=='generico'&&N.includes(k)){out.marca=m;break}
  if(out.marca==='Thermomix')out.tipo='Thermomix';
  const tm=U.match(/\bTM\s?-?(21|31|5|6|7)(?:-\d+[A-Z]?)?\b/);if(tm)out.modelo='TM'+tm[1];
  if(!out.modelo){const mk=nrm(out.marca);const lista=Object.values(CAT_MOD).flatMap(o=>mk?(o[mk]||[]):Object.values(o).flat());
    const hit=lista.filter(x=>nrm(x).length>=3&&N.includes(nrm(x))).sort((a,b)=>nrm(b).length-nrm(a).length)[0];if(hit)out.modelo=hit}
  if(!out.modelo){const m=T.match(/(?:TYPE|TYP|TIPO|MOD(?:EL|ELO)?\.?|REF\.?)\s*[:.]?\s*([A-Z0-9][A-Z0-9.\-\/]{2,20})/i);if(m)out.modelo=m[1]}
  const sn=T.match(/(?:S\s?\/\s?N|SN|SER(?:IAL|IE)?\.?\s*(?:N[OºO°.]*|NUM\.?|NR\.?)?|N[º°O]\s*(?:DE\s*)?SERIE|FD)\s*[:.#]?\s*([A-Z0-9][A-Z0-9\-\/]{4,24})/i);
  if(sn)out.nserie=sn[1];
  if(!out.nserie&&codigos?.length)out.nserie=codigos.find(c=>/^[A-Z0-9\-\/]{5,30}$/i.test(c))||'';
  return out;
}
async function leerPlaca(file){
  if(!file)return;const d=$('#dlg');
  d.innerHTML=`<p style="margin-top:0"><b>Leyendo la placa…</b></p><p class="note" id="ocrm">La primera vez descarga el lector de texto (unos segundos). Después funciona más rápido.</p>`;d.showModal();
  const msg=t=>{const m=$('#ocrm');if(m)m.textContent=t};
  let texto='',codigos=[];
  try{if('BarcodeDetector'in window){const bmp=await createImageBitmap(file);codigos=(await new BarcodeDetector().detect(bmp)).map(x=>x.rawValue).filter(Boolean)}}catch(e){}
  try{await cargarTesseract();msg('Reconociendo el texto…');
    const r=await Tesseract.recognize(file,'eng',{logger:x=>{if(x.status==='recognizing text')msg('Reconociendo el texto… '+Math.round(x.progress*100)+' %')}});
    texto=r?.data?.text||'';
  }catch(e){if(!codigos.length){msg('No se pudo leer la foto ('+(e.message||e)+'). Comprueba la conexión o escribe los datos a mano.');setTimeout(()=>d.open&&d.close(),3500);return}}
  const s=placaSugerir(texto,codigos);
  const fila=(k,lab,val,act)=>`<label class="w2" style="display:flex;gap:8px;align-items:center;flex-direction:row"><input type="checkbox" data-ocr="${k}"${val&&!act?' checked':''} style="width:auto"><span style="min-width:90px">${lab}</span><input id="ocr_${k}" value="${esc(val)}" style="flex:1"></label>${act?`<div class="note" style="margin:-4px 0 6px 98px">Ahora: ${esc(act)} (marca la casilla para cambiarlo)</div>`:''}`;
  d.innerHTML=`<p style="margin-top:0"><b>Datos leídos de la placa</b> · revísalos antes de aplicarlos</p>
  ${fila('marca','Marca',s.marca,V('a_marca'))}${fila('modelo','Modelo',s.modelo,V('a_modelo'))}${fila('nserie','Nº de serie',s.nserie,V('a_nserie'))}
  <details style="margin-top:6px"><summary class="note">Texto leído${codigos.length?' y códigos':''}</summary><pre style="white-space:pre-wrap;font-size:12px;max-height:30vh;overflow:auto">${esc(texto.trim())}${codigos.length?'\n\nCódigos: '+esc(codigos.join(' · ')):''}</pre></details>
  <div class="bar" style="justify-content:flex-end;margin-top:8px"><button class="btn" value="">Cancelar</button><button class="btn p" value="ok">Aplicar lo marcado</button></div>`;
  d.onclick=e=>{const b=e.target.closest('button');if(!b)return;
    if(b.value==='ok'){let n=0;
      d.querySelectorAll('[data-ocr]:checked').forEach(c=>{const k=c.dataset.ocr,v=V('ocr_'+k).trim(),inp=$('#a_'+k);if(inp&&v){inp.value=v;n++}});
      if(n&&s.tipo&&$('#a_tipo')&&!V('a_tipo'))$('#a_tipo').value=s.tipo;
      toast(n?'Datos de la placa aplicados: revísalos':'No se ha cambiado nada')}
    d.close()};
}
