-- ELDOMTECS SAT · recogidas pagadas en masmasters.es
-- Pégalo entero en Supabase → SQL Editor → New query → Run. Se puede ejecutar más de una vez.
-- No cambia ni borra ninguna entrada existente.
--
-- 1. La web avisa (sat_web_recogida) cuando un cliente paga: se crea una recogida PENDIENTE, sin número de entrada.
-- 2. En la app se apuntan transportista, seguimiento y fechas.
-- 3. Al pulsar «Recibido en el taller» (sat_recogida_recibir) se crea la entrada TM con todos los datos.

create table if not exists sat_recogidas (
  id         text primary key,               -- 'web-<nº de pedido>'
  data       jsonb not null,
  foto       text,                           -- foto del cliente; pasa a sat_fotos al recibir la máquina
  deleted    boolean not null default false,
  updated_at timestamptz not null default now()
);
create index if not exists sat_recogidas_updated on sat_recogidas (updated_at);
drop trigger if exists sat_recogidas_touch on sat_recogidas;
create trigger sat_recogidas_touch before insert or update on sat_recogidas for each row execute function sat_touch();

alter table sat_recogidas enable row level security;
drop policy if exists sat_recogidas_leer on sat_recogidas;
drop policy if exists sat_recogidas_cambiar on sat_recogidas;
create policy sat_recogidas_leer    on sat_recogidas for select to authenticated using (true);
create policy sat_recogidas_cambiar on sat_recogidas for update to authenticated using (true) with check (true);
revoke all on sat_recogidas from anon, authenticated;
grant select, update on sat_recogidas to authenticated;

-- Clave compartida con la web. Se guarda cifrada (Vault). Solo se puede poner desde el SQL Editor.
create or replace function sat_web_clave(p_clave text) returns text
language plpgsql security definer set search_path = '' as $$
declare v uuid;
begin
  if length(coalesce(p_clave,'')) < 32 then raise exception 'La clave es demasiado corta'; end if;
  select s.id into v from vault.secrets s where s.name = 'sat_web_clave';
  if v is null then perform vault.create_secret(p_clave, 'sat_web_clave', 'Firma de los avisos de masmasters.es');
  else perform vault.update_secret(v, p_clave); end if;
  return 'Clave guardada';
end $$;
revoke all on function sat_web_clave(text) from public, anon, authenticated;

-- Aviso de la web. Quien no tenga la clave no puede crear ni cambiar nada.
create or replace function sat_web_recogida(p_cuerpo text, p_ts bigint, p_firma text) returns json
language plpgsql security definer set search_path = '' as $$
declare
  k text; b jsonb; ev text; ped text; rid text; r public.sat_recogidas; f text; ahora text;
  hoy text := to_char(now() at time zone 'Europe/Madrid', 'YYYY-MM-DD');
begin
  select s.decrypted_secret into k from vault.decrypted_secrets s where s.name = 'sat_web_clave';
  if k is null then raise sqlstate 'PT503' using message = 'Falta la clave de la web en la nube'; end if;
  if length(p_cuerpo) > 3000000 then raise sqlstate 'PT413' using message = 'Aviso demasiado grande'; end if;
  if p_ts is null or p_firma is null or p_cuerpo is null
     or abs(extract(epoch from now()) - p_ts) > 600
     or extensions.digest(p_firma, 'sha256')
        <> extensions.digest(encode(extensions.hmac(p_ts::text || '.' || p_cuerpo, k, 'sha256'), 'hex'), 'sha256')
  then raise sqlstate 'PT401' using message = 'Firma no válida'; end if;

  b := p_cuerpo::jsonb; ev := b->>'evento';
  if ev = 'prueba' then return json_build_object('ok', true, 'prueba', true); end if;

  -- Cobro antes del envío de vuelta, su anulación y confirmación de entrega: solo tocan su propia entrada.
  if ev in ('cobro', 'cobroAnulado', 'recibido', 'salida') then
    declare i public.sat_items; txt text; nd jsonb;
    begin
      ahora := to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
      select * into i from public.sat_items x where x.id = b->>'item' and not x.deleted for update;
      if i.id is null then raise sqlstate 'PT422' using message = 'Entrada no encontrada'; end if;
      nd := i.data; ped := b->>'pedido';
      if ev = 'recibido' then
        if nd ? 'recibidoWeb' then return json_build_object('ok', true, 'nuevo', false); end if;
        nd := nd || jsonb_build_object('recibidoWeb', ahora);
        if coalesce(nd->>'fEntrega','') = '' then nd := nd || jsonb_build_object('fEntrega', hoy); end if;
        txt := 'El cliente confirma en la web que ha recibido el aparato';
      elsif ev = 'salida' then -- el cliente renuncia al aparato o lo vende para piezas; solo vale si sigue así en la app
        if coalesce(nd->'salida'->>'tipo','') is distinct from b->>'tipo' or (b->>'tipo' = 'venta' and coalesce((nd->'salida'->>'precio')::numeric, 0) <> coalesce((b->>'importe')::numeric, 0)) then
          raise sqlstate 'PT422' using message = 'La propuesta ha cambiado'; end if;
        if nd ? 'salidaAcep' then return json_build_object('ok', true, 'nuevo', false); end if;
        if coalesce(b->>'nombre','') = '' or coalesce(b->>'doc','') = '' then raise sqlstate 'PT422' using message = 'Faltan nombre o documento'; end if;
        nd := nd || jsonb_build_object('salidaAcep', jsonb_strip_nulls(jsonb_build_object('t', ahora, 'medio', 'web', 'nombre', left(b->>'nombre',120), 'doc', left(b->>'doc',30), 'iban', nullif(left(b->>'iban',40),''))));
        txt := 'El cliente acepta por escrito en la web: ' || case when b->>'tipo' = 'venta' then 'vende el aparato para piezas por ' || replace(b->>'importe','.',',') || ' €' else 'renuncia al aparato' end;
      elsif ev = 'cobro' then
        if ped is null or jsonb_typeof(b->'importe') is distinct from 'number' then raise sqlstate 'PT422' using message = 'Faltan datos del cobro'; end if;
        if exists (select 1 from jsonb_array_elements(coalesce(nd->'cobros','[]')) c where c->>'pedido' = ped) then return json_build_object('ok', true, 'nuevo', false); end if;
        nd := nd || jsonb_build_object('cobros', coalesce(nd->'cobros','[]') || jsonb_build_object('pedido', ped, 'importe', b->'importe', 'fecha', hoy,
                'medio', case when b->>'medio' = 'transferencia' then 'transferencia' else 'tarjeta' end));
        txt := 'Pagado en la web: ' || replace(b->>'importe','.',',') || ' € (pedido ' || ped || ')';
      else
        if not exists (select 1 from jsonb_array_elements(coalesce(nd->'cobros','[]')) c where c->>'pedido' = ped) then return json_build_object('ok', true, 'nuevo', false); end if;
        nd := nd || jsonb_build_object('cobros', (select coalesce(jsonb_agg(c),'[]') from jsonb_array_elements(nd->'cobros') c where c->>'pedido' <> ped));
        txt := '⚠ Pago de la web anulado o devuelto (pedido ' || ped || ')';
      end if;
      nd := nd || jsonb_build_object('hist', coalesce(nd->'hist','[]') || jsonb_build_object('id', gen_random_uuid()::text, 't', ahora, 'u', 'Web', 'a', txt));
      update public.sat_items set data = nd where id = i.id;
      return json_build_object('ok', true, 'nuevo', true);
    end;
  end if;

  ped := b->>'pedido';
  if ped is null or ped !~ '^[0-9]{1,12}$' then raise sqlstate 'PT422' using message = 'Falta el número de pedido'; end if;
  rid := 'web-' || ped;
  ahora := to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');

  if ev = 'anulada' then
    select * into r from public.sat_recogidas where id = rid for update;
    if r.id is null or r.deleted or r.data ? 'anulada' then return json_build_object('ok', true, 'id', rid, 'nuevo', false); end if;
    update public.sat_recogidas set data = r.data || jsonb_build_object('anulada', hoy, 'hist',
      coalesce(r.data->'hist', '[]') || jsonb_build_object('t', ahora, 'u', 'Web', 'a', 'Pedido anulado o devuelto en la web')) where id = rid;
    if r.data ? 'itemId' then
      -- lo devuelto en la web deja de descontarse en la factura
      update public.sat_items i set data = i.data || jsonb_build_object(
          'op', (i.data->'op') || '{"revPago":""}', 'web', (i.data->'web') || '{"ida":0}',
          'notas', concat_ws(E'\n', '⚠ Pedido web ' || ped || ' anulado o devuelto el ' || to_char(now() at time zone 'Europe/Madrid', 'DD/MM/YYYY') || '.', nullif(i.data->>'notas', '')))
       where i.id = r.data->>'itemId' and not i.deleted;
    end if;
    return json_build_object('ok', true, 'id', rid, 'nuevo', false);
  end if;

  if ev is distinct from 'pagada' then raise sqlstate 'PT422' using message = 'Aviso desconocido'; end if;
  if coalesce(b->>'nombre','') = '' or coalesce(b->>'tel','') = '' or coalesce(b->>'dom','') = '' or coalesce(b->>'averia','') = ''
     or coalesce(b->>'modelo','') not in ('TM21','TM31','TM5','TM6')
     or jsonb_typeof(b->'rev') is distinct from 'number' or jsonb_typeof(b->'ida') is distinct from 'number'
  then raise sqlstate 'PT422' using message = 'Faltan datos de la recogida'; end if;
  f := b->>'foto';
  if f is not null and f !~ '^data:image/jpeg;base64,[A-Za-z0-9+/]+=*$' then f := null; end if;

  insert into public.sat_recogidas (id, foto, data) values (rid, f, jsonb_build_object(
    'id', rid, 'pedido', ped, 'fPago', coalesce(substring(b->>'fPago' from '^\d{4}-\d\d-\d\d$'), hoy),
    'rev', b->'rev', 'ida', b->'ida', 'medio', case when b->>'medio' = 'transferencia' then 'transferencia' else 'tarjeta' end,
    'cli', jsonb_build_object('nombre', left(b->>'nombre',120), 'tel', left(b->>'tel',30), 'email', left(coalesce(b->>'email',''),120),
                              'dom', left(b->>'dom',200), 'cp', left(coalesce(b->>'cp',''),100), 'prof', b->>'uso' = 'profesional'),
    'modelo', b->>'modelo', 'averia', left(b->>'averia',1500), 'uso', case when b->>'uso' = 'profesional' then 'profesional' else 'domestico' end,
    'horario', left(coalesce(b->>'horario',''),300), 'digital', coalesce(b->>'digital','') = 'true', 'conFoto', f is not null,
    'cond', left(coalesce(b->>'cond',''),40),
    'transp', '', 'seg', '', 'fPrev', '', 'fRecog', '', 'fLleg', '', 'notas', '',
    'hist', jsonb_build_array(jsonb_build_object('t', ahora, 'u', 'Web', 'a', 'Pedido web ' || ped || ' pagado'))))
  on conflict (id) do nothing;
  return json_build_object('ok', true, 'id', rid, 'nuevo', found);
end $$;
revoke all on function sat_web_recogida(text, bigint, text) from public;
grant execute on function sat_web_recogida(text, bigint, text) to anon;

-- «Recibido en el taller»: crea la entrada una sola vez, aunque se pulse desde dos aparatos.
create or replace function sat_recogida_recibir(p_id text, p_quien text default '', p_recibe text default '') returns json
language plpgsql security invoker set search_path = public as $$
declare
  r sat_recogidas; d jsonb; cod text; ahora text; notas text;
  hoy date := (now() at time zone 'Europe/Madrid')::date;
begin
  select * into r from sat_recogidas where id = p_id for update;
  if r.id is null or r.deleted then raise exception 'Recogida no encontrada'; end if;
  d := r.data;
  if d ? 'itemId' then return json_build_object('id', d->>'itemId', 'code', d->>'code', 'nuevo', false); end if;
  cod := sat_next_code('TM');
  ahora := to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
  notas := concat_ws(E'\n',
    'Recogida web: pedido ' || (d->>'pedido') || ', pagado el ' || to_char((d->>'fPago')::date, 'DD/MM/YYYY') || '.',
    case when d->>'transp' <> '' or d->>'seg' <> '' then 'Envío: ' || concat_ws(' · ', nullif(d->>'transp',''), nullif(d->>'seg','')) || '.' end,
    case when d->>'fRecog' <> '' then 'Recogida en casa del cliente el ' || to_char((d->>'fRecog')::date, 'DD/MM/YYYY') || '.' end,
    case when d->>'uso' = 'profesional' then 'USO PROFESIONAL: garantía de 3 meses, sin ampliación.' end,
    case when d ? 'anulada' then '⚠ Pedido anulado o devuelto en la web el ' || to_char((d->>'anulada')::date, 'DD/MM/YYYY') || '.' end,
    nullif(d->>'notas',''));
  insert into sat_items (id, code, data) values (r.id, cod, jsonb_build_object(
    'id', r.id, 'serie', 'TM', 'linea', 'TM', 'code', cod, 'fRec', hoy::text, 'recibe', coalesce(p_recibe,''),
    'cli', jsonb_build_object('nombre', d->'cli'->>'nombre', 'dni', '', 'dtipo', 'nif', 'dom', d->'cli'->>'dom', 'cp', d->'cli'->>'cp',
                              'tel', d->'cli'->>'tel', 'tel2', '', 'email', d->'cli'->>'email', 'prof', d->'cli'->'prof', 'habitual', false),
    'ap', jsonb_build_object('tipo', 'Thermomix', 'marca', 'Thermomix', 'modelo', d->>'modelo', 'nserie', '', 'acc', '', 'etiq', '',
                             'manip', 'nc', 'estado', '', 'averia', d->>'averia'),
    'op', jsonb_build_object('presu', true, 'renuncia', '', 'usadas', false, 'pruebas', false, 'digital', d->'digital', 'piezas', 'no', 'grande', false,
                             'avisos', jsonb_build_array('wa'), 'rev', d->>'rev', 'revPago', case when d ? 'anulada' then '' else d->>'medio' end, 'fPrevPresu', (hoy + 5)::text,
                             'trIda', (d->>'ida')::numeric > 0, 'trIdaImp', d->>'ida', 'trVuelta', false, 'trVueltaImp', '10', 'trFecha', '', 'recPend', false),
    'web', jsonb_build_object('pedido', d->>'pedido', 'fPago', d->>'fPago', 'ida', case when d ? 'anulada' then to_jsonb(0) else d->'ida' end, 'medio', d->>'medio', 'transp', d->>'transp',
                              'seg', d->>'seg', 'fRecog', d->>'fRecog', 'uso', d->>'uso', 'cond', d->>'cond'),
    'presu', jsonb_build_object('lineas', '[]'::jsonb), 'acept', jsonb_build_object('estado', 'pend'), 'notas', notas,
    'hist', jsonb_build_array(jsonb_build_object('id', r.id || '-1', 't', ahora, 'u', coalesce(nullif(p_quien,''),'App'),
                                                 'a', 'Entrada creada desde la recogida web ' || (d->>'pedido')))));
  if r.foto is not null then insert into sat_fotos (id, item_id, data) values (r.id || '-foto', r.id, r.foto); end if;
  update sat_recogidas set foto = null, data = d || jsonb_build_object('itemId', r.id, 'code', cod, 'fLleg', hoy::text,
    'hist', coalesce(d->'hist','[]') || jsonb_build_object('t', ahora, 'u', coalesce(nullif(p_quien,''),'App'), 'a', 'Recibida en el taller: entrada ' || cod)) where id = r.id;
  return json_build_object('id', r.id, 'code', cod, 'nuevo', true);
end $$;
revoke all on function sat_recogida_recibir(text, text, text) from public, anon;
grant execute on function sat_recogida_recibir(text, text, text) to authenticated;

-- Enlaces firmados para el cliente: 'pago' (importe pendiente), 'recibido' (confirmar la entrega),
-- 'renuncia' (no quiere el aparato de vuelta) y 'venta' (lo vende para piezas por ese importe). Caducan a los 60 días.
-- Devuelve la parte final de la dirección; la app pone delante la web.
create or replace function sat_web_enlace(p_item text, p_tipo text, p_importe numeric default 0) returns text
language plpgsql security definer set search_path = '' as $$
declare k text; i public.sat_items; p text;
begin
  select s.decrypted_secret into k from vault.decrypted_secrets s where s.name = 'sat_web_clave';
  if k is null then raise exception 'Falta la clave de la web en la nube'; end if;
  if p_tipo is null or p_tipo not in ('pago','recibido','renuncia','venta') or (p_tipo in ('pago','venta') and not coalesce(p_importe between 0.5 and 5000, false)) then raise exception 'Enlace no válido'; end if;
  select * into i from public.sat_items x where x.id = p_item and not x.deleted;
  if i.id is null then raise exception 'Entrada no encontrada'; end if;
  p := translate(encode(convert_to(jsonb_build_object('t', p_tipo, 'i', i.id, 'n', i.code,
         'a', left(concat_ws(' ', i.data->'ap'->>'tipo', i.data->'ap'->>'modelo'), 80),
         'c', round(p_importe * 100)::int, 'x', extract(epoch from now())::bigint + 60*86400)::text, 'utf8'), 'base64'), E'+/=\n', '-_');
  return '?mm_sat=' || p || '&f=' || encode(extensions.hmac('enlace.' || p, k, 'sha256'), 'hex');
end $$;
revoke all on function sat_web_enlace(text, text, numeric) from public, anon;
grant execute on function sat_web_enlace(text, text, numeric) to authenticated;
