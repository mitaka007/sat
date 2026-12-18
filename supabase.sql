-- ELDOMTECS SAT · estructura de la base de datos en Supabase
-- Pégalo entero en Supabase → SQL Editor → New query → Run. Se puede ejecutar más de una vez.

-- Entradas (cada aparato). "data" guarda toda la ficha.
create table if not exists sat_items (
  id         text primary key,
  code       text,
  data       jsonb not null,
  deleted    boolean not null default false,
  updated_at timestamptz not null default now()
);
create index if not exists sat_items_updated on sat_items (updated_at);

-- Ajustes compartidos (tarifas, datos de la empresa…). Una sola fila.
create table if not exists sat_config (
  id         int primary key default 1,
  data       jsonb not null,
  updated_at timestamptz not null default now()
);

-- Contadores de numeración por serie y año.
create table if not exists sat_counters (
  serie text not null,
  year  int  not null,
  n     int  not null default 0,
  primary key (serie, year)
);

-- Fotos de entrada (reducidas), aparte para no cargar todas a la vez.
create table if not exists sat_fotos (
  id         text primary key,
  item_id    text not null references sat_items (id) on delete cascade,
  data       text not null,
  created_at timestamptz not null default now()
);
create index if not exists sat_fotos_item on sat_fotos (item_id);

-- La hora de modificación la pone siempre el servidor.
create or replace function sat_touch() returns trigger language plpgsql as $$
begin new.updated_at := now(); return new; end $$;
-- El nº de entrada no se puede repetir entre las entradas vivas (las borradas no cuentan).
alter table sat_items drop constraint if exists sat_items_code_key;
create unique index if not exists sat_items_code_vivos on sat_items (code) where not deleted;
drop trigger if exists sat_items_touch on sat_items;
create trigger sat_items_touch before insert or update on sat_items for each row execute function sat_touch();
drop trigger if exists sat_config_touch on sat_config;
create trigger sat_config_touch before insert or update on sat_config for each row execute function sat_touch();

-- Siguiente número de entrada, sin duplicados aunque lo pidan dos aparatos a la vez.
create or replace function sat_next_code(p_serie text) returns text
language plpgsql as $$
declare y int := extract(year from (now() at time zone 'Europe/Madrid'))::int; v int;
begin
  insert into sat_counters (serie, year, n) values (p_serie, y, 1)
  on conflict (serie, year) do update set n = sat_counters.n + 1
  returning n into v;
  return p_serie || '-' || y || '-' || lpad(v::text, 4, '0');
end $$;

-- Seguridad: solo los usuarios con sesión iniciada pueden leer o escribir.
alter table sat_items    enable row level security;
alter table sat_config   enable row level security;
alter table sat_counters enable row level security;
alter table sat_fotos    enable row level security;

drop policy if exists sat_items_auth    on sat_items;
drop policy if exists sat_config_auth   on sat_config;
drop policy if exists sat_counters_auth on sat_counters;
drop policy if exists sat_fotos_auth    on sat_fotos;
create policy sat_items_auth    on sat_items    for all to authenticated using (true) with check (true);
create policy sat_config_auth   on sat_config   for all to authenticated using (true) with check (true);
create policy sat_counters_auth on sat_counters for all to authenticated using (true) with check (true);
create policy sat_fotos_auth    on sat_fotos    for all to authenticated using (true) with check (true);

-- Permisos explícitos (necesarios si el proyecto se creó sin «Grant API access to new tables automatically»).
-- Solo los usuarios con sesión iniciada; los visitantes anónimos no tienen acceso.
grant usage on schema public to authenticated;
grant select, insert, update, delete on sat_items, sat_config, sat_counters, sat_fotos to authenticated;
revoke all on sat_items, sat_config, sat_counters, sat_fotos from anon;

revoke all on function sat_next_code(text) from anon, public;
grant execute on function sat_next_code(text) to authenticated;

-- ───────── Cartel exterior (panel LED MASMASTERS) ─────────
-- La app escribe aquí lo que debe mostrar el cartel; el cartel (ESP32) solo lo lee.
create table if not exists cartel (
  id         int primary key default 1,
  data       jsonb not null,
  updated_at timestamptz not null default now()
);
drop trigger if exists cartel_touch on cartel;
create trigger cartel_touch before insert or update on cartel for each row execute function sat_touch();
alter table cartel enable row level security;
drop policy if exists cartel_leer on cartel;
drop policy if exists cartel_escribir on cartel;
-- Cualquiera con la clave publicable puede LEER el cartel (lo que se ve en la calle); solo la app con sesión puede cambiarlo.
create policy cartel_leer     on cartel for select to anon, authenticated using (true);
create policy cartel_escribir on cartel for all    to authenticated using (true) with check (true);
grant select on cartel to anon;
grant select, insert, update, delete on cartel to authenticated;
revoke insert, update, delete on cartel from anon;

-- ───────── Usados: compra a particulares y venta en REBU ─────────
create table if not exists sat_usados (
  id         text primary key,
  data       jsonb not null,
  deleted    boolean not null default false,
  updated_at timestamptz not null default now()
);
drop trigger if exists sat_usados_touch on sat_usados;
create trigger sat_usados_touch before insert or update on sat_usados for each row execute function sat_touch();
create index if not exists sat_usados_upd on sat_usados (updated_at);
alter table sat_usados enable row level security;
drop policy if exists sat_usados_auth on sat_usados;
create policy sat_usados_auth on sat_usados for all to authenticated using (true) with check (true);

-- ===== v41: gastos y justificantes =====
create table if not exists sat_gastos (
  id         text primary key,
  data       jsonb not null,
  deleted    boolean not null default false,
  updated_at timestamptz not null default now()
);
drop trigger if exists sat_gastos_touch on sat_gastos;
create trigger sat_gastos_touch before insert or update on sat_gastos for each row execute function sat_touch();
create index if not exists sat_gastos_upd on sat_gastos (updated_at);
alter table sat_gastos enable row level security;
drop policy if exists sat_gastos_auth on sat_gastos;
create policy sat_gastos_auth on sat_gastos for all to authenticated using (true) with check (true);

create table if not exists sat_gastos_docs (
  id         text primary key,
  gasto_id   text not null,
  nombre     text,
  data       text not null,
  created_at timestamptz not null default now()
);
create index if not exists sat_gastos_docs_g on sat_gastos_docs (gasto_id);
alter table sat_gastos_docs enable row level security;
drop policy if exists sat_gastos_docs_auth on sat_gastos_docs;
create policy sat_gastos_docs_auth on sat_gastos_docs for all to authenticated using (true) with check (true);

-- ===== v42: historial de facturas antiguas (Contasimple) =====
create table if not exists sat_hist (
  id         text primary key,
  data       jsonb not null,
  updated_at timestamptz not null default now()
);
drop trigger if exists sat_hist_touch on sat_hist;
create trigger sat_hist_touch before insert or update on sat_hist for each row execute function sat_touch();
create index if not exists sat_hist_upd on sat_hist (updated_at);
alter table sat_hist enable row level security;
drop policy if exists sat_hist_auth on sat_hist;
create policy sat_hist_auth on sat_hist for all to authenticated using (true) with check (true);

-- ===== v44: dispositivos y borrado remoto =====
create table if not exists sat_dispositivos (
  id          text primary key,
  nombre      text,
  ua          text,
  ultimo      timestamptz not null default now(),
  creado      timestamptz not null default now(),
  llave       text,
  borrar      boolean not null default false,
  pedido_por  text,
  pedido_at   timestamptz,
  borrado_at  timestamptz
);
alter table sat_dispositivos enable row level security;
drop policy if exists sat_dispositivos_auth on sat_dispositivos;
create policy sat_dispositivos_auth on sat_dispositivos for all to authenticated using (true) with check (true);
-- Funciones que un aparato puede llamar AUNQUE su sesión esté cerrada (solo con su id secreto):
create or replace function sat_llave(dev text) returns json language sql security definer set search_path = public as $$
  select case when d.id is null then json_build_object('existe', false)
              when d.borrar then json_build_object('borrar', true)
              else json_build_object('borrar', false, 'llave', d.llave) end
  from (select 1) x left join sat_dispositivos d on d.id = dev;
$$;
create or replace function sat_borrado_hecho(dev text) returns void language sql security definer set search_path = public as $$
  update sat_dispositivos set borrado_at = now(), llave = null where id = dev and borrar;
$$;
revoke all on function sat_llave(text) from public;
revoke all on function sat_borrado_hecho(text) from public;
grant execute on function sat_llave(text) to anon, authenticated;
grant execute on function sat_borrado_hecho(text) to anon, authenticated;

-- v45.4: permisos de las tablas nuevas (sin esto la app da "permission denied")
grant select, insert, update, delete on table sat_dispositivos, sat_gastos, sat_gastos_docs, sat_hist to authenticated;
revoke all on table sat_dispositivos, sat_gastos, sat_gastos_docs, sat_hist from anon;
