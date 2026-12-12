/* ELDOMTECS SAT · módulo etiquetas (se carga después de core.js) */
SAT_MODS.etiquetas={n:'Etiquetas NIIMBOT',v:'1.0'};
/* ================= IMPRESORA DE ETIQUETAS NIIMBOT (Bluetooth) ================= */
/* Usa NiimBlueLib (MIT, github.com/MultiMote/niimblue). Funciona en Chrome/Edge del PC con Bluetooth y en Chrome de Android.
   La etiqueta se dibuja a 203 ppp (8 puntos por mm); el cabezal del D110_M imprime 12 mm de alto como máximo. */
let NIIM=null;            // cliente conectado
const NIIM_PPMM=8;
const niimOn=()=>DB.cfg.impEtq==='niimbot';
function niimEstado(){return NIIM&&NIIM.isConnected()?('Conectada'+(NIIM.getModelMetadata?.()?.model?' ('+NIIM.getModelMetadata().model+')':'')):'No conectada'}
async function niimConectar(){
  if(!('bluetooth'in navigator))throw new Error('Este navegador no tiene Bluetooth. Usa Chrome o Edge (en Windows o Android).');
  if(NIIM&&NIIM.isConnected())return NIIM;
  NIIM=new niimbluelib.NiimbotBluetoothClient();
  NIIM.on?.('disconnect',()=>{const e=$('#niimst');if(e)e.textContent='No conectada'});
  await NIIM.connect();
  return NIIM;
}
function niimCanvas(w,h){const c=document.createElement('canvas');c.width=Math.round(w*NIIM_PPMM);c.height=Math.round(Math.min(h,12)*NIIM_PPMM);const x=c.getContext('2d');x.fillStyle='#fff';x.fillRect(0,0,c.width,c.height);x.fillStyle='#000';return[c,x]}
function niimTexto(x,t,cx,y,maxW,maxH,bold=true){
  let fs=maxH;x.font=`${bold?'bold ':''}${fs}px Arial, Helvetica, sans-serif`;
  while(fs>6&&x.measureText(t).width>maxW){fs--;x.font=`${bold?'bold ':''}${fs}px Arial, Helvetica, sans-serif`}
  x.textAlign='center';x.textBaseline='top';x.fillText(t,cx,y);return fs;
}
function niimEtiquetas(it,n){
  const w=num(DB.cfg.etq?.w)||40,h=num(DB.cfg.etq?.h)||12,code=it.code,cc=codeCorto(code);
  const sub=[fd(it.fRec),(it.cli.nombre||'').split(' ')[0]].filter(Boolean).join(' · ');
  const P=[];
  for(let i=0;i<n;i++){
    const[c,x]=niimCanvas(w,h),W=c.width,H=c.height;
    if(i===0&&DB.cfg.etqBC!==false){
      const m=c128Mods(bcVal(code)),mw=Math.max(1,Math.floor((W-8)/m.length)),bw=m.length*mw,x0=Math.floor((W-bw)/2),bh=Math.round(H*0.62);
      for(let k=0;k<m.length;k++)if(m[k]==='1')x.fillRect(x0+k*mw,2,mw,bh);
      niimTexto(x,cc,W/2,bh+4,W-6,H-bh-5);
    }else if(DB.cfg.etqQR!==false){
      const q=qrcode(0,'M');q.addData(urlFicha(it));q.make();const nm=q.getModuleCount(),ms=Math.max(1,Math.floor((H-4)/nm)),qs=nm*ms,qy=Math.floor((H-qs)/2);
      for(let r=0;r<nm;r++)for(let k=0;k<nm;k++)if(q.isDark(r,k))x.fillRect(4+k*ms,qy+r*ms,ms,ms);
      const tx=qs+8,tw=W-tx-4,cx=tx+tw/2;
      const fs=niimTexto(x,code,cx,Math.round(H*0.18),tw,Math.round(H*0.38));
      niimTexto(x,sub+(n>1?' · '+(i+1)+'/'+n:''),cx,Math.round(H*0.18)+fs+4,tw,Math.round(H*0.24),false);
    }else{
      const fs=niimTexto(x,code,W/2,Math.round(H*0.12),W-8,Math.round(H*0.46));
      niimTexto(x,sub+(n>1?' · '+(i+1)+'/'+n:''),W/2,Math.round(H*0.12)+fs+4,W-8,Math.round(H*0.26),false);
    }
    P.push(c);
  }
  return P;
}
async function niimImprimir(it,n){
  const P=niimEtiquetas(it,n);
  let cli;
  try{cli=await niimConectar()}catch(e){if(e?.name==='NotFoundError')return;toast('No se pudo conectar con la impresora: '+(e.message||e));return}
  const tipo=cli.getPrintTaskType()??'D110';
  const task=cli.protocol.newPrintTask(tipo,{totalPages:P.length,density:+DB.cfg.niimDens||3,labelType:niimbluelib.LabelType.WithGaps});
  toast('Imprimiendo '+P.length+' etiqueta'+(P.length>1?'s':'')+'…');
  try{
    await task.printInit();
    for(const c of P){await task.printPage(niimbluelib.ImageEncoder.encodeCanvas(c,0,cli.getModelMetadata()?.printDirection||'left'),1);await task.waitForPageFinished()}
    await task.waitForFinished();
    toast('Etiquetas impresas');
  }catch(e){toast('Error al imprimir: '+(e.message||e))}
  finally{try{await cli.protocol.printEnd()}catch(e){}}
}
function niimVista(it,n){
  const P=niimEtiquetas(it,Math.min(n,3)),d=$('#dlg');
  d.innerHTML=`<p style="margin-top:0"><b>Vista previa de las etiquetas</b> · ${esc(String(DB.cfg.etq?.w||40))}×${esc(String(Math.min(DB.cfg.etq?.h||12,12)))} mm imprimibles</p>
  <div id="niimpv" style="display:flex;flex-direction:column;gap:8px;align-items:flex-start"></div>
  <div class="bar" style="justify-content:flex-end;margin-top:10px"><button class="btn" value="">Cerrar</button><button class="btn p" value="ok">🖨 Imprimir ${n}</button></div>`;
  P.forEach(c=>{c.style.cssText='border:1px dashed #999;width:'+(c.width*1.5)+'px;max-width:100%;height:auto;image-rendering:pixelated';$('#niimpv').append(c)});
  d.onclose=null;d.onclick=async e=>{const b=e.target.closest('button');if(!b)return;d.close();if(b.value==='ok')await niimImprimir(it,n)};d.showModal();
}
