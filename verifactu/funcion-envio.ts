// VERI*FACTU · función de envío a la AEAT (Supabase Edge Function, Deno)
// PREPARADA, NO DESPLEGADA. No contiene ninguna clave ni certificado.
//
// Cuando se active:
//   1. Guardar el certificado electrónico de la SL como secretos del proyecto (nunca en el código ni en GitHub):
//        VF_CERT_PEM  (certificado en PEM)      VF_KEY_PEM (clave privada en PEM)
//        VF_ENTORNO   = "pru" para pruebas, "prod" para producción
//   2. Desplegar:  supabase functions deploy verifactu-envio
//   3. Programar que se ejecute cada minuto (pg_cron) o llamarla después de emitir cada factura.
//
// Qué hace: toma los registros "pendiente" de sat_verifactu en orden, los mete en un sobre SOAP,
// los envía a la AEAT con el certificado (TLS mutuo), guarda la respuesta de cada uno y respeta
// el tiempo de espera entre envíos que indica la AEAT.

import { createClient } from "npm:@supabase/supabase-js@2";

const URL_WS = {
  prod: "https://www1.agenciatributaria.gob.es/wlpl/TIKE-CONT/ws/SistemaFacturacion/VerifactuSOAP",
  pru: "https://prewww1.aeat.es/wlpl/TIKE-CONT/ws/SistemaFacturacion/VerifactuSOAP",
};
const NS_LR = "https://www2.agenciatributaria.gob.es/static_files/common/internet/dep/aplicaciones/es/aeat/tike/cont/ws/SuministroLR.xsd";
const NS_SI = "https://www2.agenciatributaria.gob.es/static_files/common/internet/dep/aplicaciones/es/aeat/tike/cont/ws/SuministroInformacion.xsd";
const EMISOR = { nombre: "ELDOMTECS, S.L.", nif: "B40500209" };
const MAX_REG = 1000;

const x = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const tag = (xml: string, t: string) => xml.match(new RegExp(`<(?:\\w+:)?${t}>([\\s\\S]*?)</(?:\\w+:)?${t}>`))?.[1] ?? "";
const tags = (xml: string, t: string) => [...xml.matchAll(new RegExp(`<(?:\\w+:)?${t}>([\\s\\S]*?)</(?:\\w+:)?${t}>`, "g"))].map((m) => m[1]);

Deno.serve(async () => {
  const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const ent = (Deno.env.get("VF_ENTORNO") ?? "pru") as "pru" | "prod";

  // Respetar el tiempo de espera que pidió la AEAT en el último envío
  const { data: ctl } = await sb.from("sat_verifactu_ctl").select("*").eq("id", 1).single();
  if (ctl && new Date(ctl.proximo_envio) > new Date()) return Response.json({ ok: true, espera: ctl.proximo_envio });

  const { data: pend, error } = await sb.from("sat_verifactu").select("*")
    .eq("estado", "pendiente").order("created_at").limit(MAX_REG);
  if (error) return Response.json({ ok: false, error: error.message }, { status: 500 });
  if (!pend?.length) return Response.json({ ok: true, enviados: 0 });

  const soap = `<?xml version="1.0" encoding="UTF-8"?>
<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:sum="${NS_LR}" xmlns:sf="${NS_SI}"><soapenv:Header/><soapenv:Body><sum:RegFactuSistemaFacturacion><sum:Cabecera><sf:ObligadoEmision><sf:NombreRazon>${x(EMISOR.nombre)}</sf:NombreRazon><sf:NIF>${EMISOR.nif}</sf:NIF></sf:ObligadoEmision></sum:Cabecera>${pend.map((r) => `<sum:RegistroFactura>${r.xml}</sum:RegistroFactura>`).join("")}</sum:RegFactuSistemaFacturacion></soapenv:Body></soapenv:Envelope>`;

  // TLS mutuo con el certificado de la SL
  const client = Deno.createHttpClient({ cert: Deno.env.get("VF_CERT_PEM")!, key: Deno.env.get("VF_KEY_PEM")! });
  let txt = "";
  try {
    const res = await fetch(URL_WS[ent], { method: "POST", client, headers: { "Content-Type": "text/xml; charset=UTF-8", SOAPAction: "" }, body: soap });
    txt = await res.text();
  } catch (e) {
    await sb.from("sat_verifactu").update({ intentos: pend[0].intentos + 1, error_txt: String(e) }).in("id", pend.map((r) => r.id));
    return Response.json({ ok: false, error: String(e) }, { status: 502 });
  }

  // Respuesta: estado del envío, CSV, tiempo de espera y una línea por registro
  const espera = parseInt(tag(txt, "TiempoEsperaEnvio") || "60", 10);
  const csv = tag(txt, "CSV");
  const ahora = new Date().toISOString();
  for (const linea of tags(txt, "RespuestaLinea")) {
    const num = tag(linea, "NumSerieFactura");
    const est = tag(linea, "EstadoRegistro"); // Correcto | AceptadoConErrores | Incorrecto
    const r = pend.find((p) => p.id === num || p.id === "ANUL-" + num);
    if (!r) continue;
    await sb.from("sat_verifactu").update({
      estado: est === "Correcto" ? "correcto" : est === "AceptadoConErrores" ? "aceptado_con_errores" : "incorrecto",
      csv, error_cod: tag(linea, "CodigoErrorRegistro") || null, error_txt: tag(linea, "DescripcionErrorRegistro") || null,
      intentos: r.intentos + 1, enviado_at: ahora, updated_at: ahora,
    }).eq("id", r.id);
  }
  await sb.from("sat_verifactu_ctl").update({
    proximo_envio: new Date(Date.now() + espera * 1000).toISOString(),
    ultima_respuesta: `${tag(txt, "EstadoEnvio")} · CSV ${csv}`.slice(0, 500),
  }).eq("id", 1);

  return Response.json({ ok: true, enviados: pend.length, estado: tag(txt, "EstadoEnvio"), csv });
});
