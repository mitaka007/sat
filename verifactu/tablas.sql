-- VERI*FACTU · tabla de registros pendientes de envío a la AEAT
-- PREPARADO, NO APLICADO. Se aplicará cuando se active Verifactu (anunciado: octubre de 2028).

create table if not exists sat_verifactu (
  id            text primary key,              -- número de factura (o "ANUL-" + número)
  tipo          text not null default 'alta', -- alta | anulacion
  xml           text not null,                 -- <sf:RegistroAlta> o <sf:RegistroAnulacion> generado por la app
  huella        text not null,
  huella_prev   text,
  fh_registro   text not null,                 -- FechaHoraHusoGenRegistro
  estado        text not null default 'pendiente', -- pendiente | correcto | aceptado_con_errores | incorrecto
  csv           text,                          -- código seguro de verificación devuelto por la AEAT
  error_cod     text,
  error_txt     text,
  intentos      int  not null default 0,
  enviado_at    timestamptz,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index if not exists sat_verifactu_pend on sat_verifactu (estado, created_at);

alter table sat_verifactu enable row level security;
-- La app (usuarios con sesión) solo puede AÑADIR registros y leerlos: nunca cambiarlos ni borrarlos.
create policy "vf leer"   on sat_verifactu for select to authenticated using (true);
create policy "vf anadir" on sat_verifactu for insert to authenticated with check (estado = 'pendiente');
-- Las actualizaciones de estado las hace solo la función de envío (con su propia clave de servidor).

-- Control del ritmo de envío que exige la AEAT (TiempoEsperaEnvio)
create table if not exists sat_verifactu_ctl (
  id int primary key default 1,
  proximo_envio timestamptz not null default now(),
  ultima_respuesta text
);
insert into sat_verifactu_ctl (id) values (1) on conflict do nothing;
alter table sat_verifactu_ctl enable row level security;
create policy "vf ctl leer" on sat_verifactu_ctl for select to authenticated using (true);
