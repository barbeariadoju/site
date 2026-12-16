-- v29.423.0 (16/12/2026) — Encaixe por ajuste fino: a agenda chega os vizinhos 5-10 min para caber mais um.
--
-- Pedido do Juliano (16/12): ele antecipou o Vytor 17h20 -> 17h10 e o Alexandre 5 min para abrir 45 min, e
-- vendeu a janela. Quer que a agenda faça isso sozinha. Decisões dele: AUTOMÁTICO e SEM AVISO ao cliente.
--
-- Como funciona:
--  * Num vão entre dois itens da agenda que fica de 1 a 20 min curto para o serviço pedido, a agenda oferece
--    o horário que preenche o vão exato, empurrando o PRÓXIMO até 10 min para depois (preferido: o cliente
--    chega na hora e espera um pouco) e, se ainda faltar, o ANTERIOR até 10 min para antes.
--  * Só é oferecido; nada muda até alguém marcar. O ajuste é aplicado dentro da própria gravação
--    (create_public_booking_v15, phone_reschedule_booking, customer_reschedule_booking_v25), com trava por dia.
--  * Travas de segurança do cliente que é movido (sem aviso, então tem que ser conservador):
--      - só agendamento pendente/confirmado, nunca bloqueio nem atendimento concluído;
--      - começa daqui a 45 min ou mais E o aviso de chegada (Maps, 30 min antes) ainda não saiu: quem for
--        movido recebe o Maps já com o horário novo;
--      - no máximo 10 min somados desde o horário marcado (coluna ajuste_auto_min), para não ir escorregando;
--      - continua com o mesmo profissional (não atravessa a troca Juliano/Dwight), sem bater em ninguém,
--        sem bloqueio, dentro da abertura (8h30) e do fechamento do dia.
--  * O movimento automático não mexe no pedido de confirmação nem no rescheduled_at (não é remarcação do
--    cliente) e não dispara a lista de espera.
--
-- Desligar: troque o corpo de encaixe_ajuste_ligado() para `select false`.

alter table public.bookings add column if not exists ajuste_auto_min integer not null default 0;
comment on column public.bookings.ajuste_auto_min is
  'v29.423.0: minutos somados que a agenda moveu sozinha este horário (negativo = antecipou). Limite |10|.';

create or replace function public.encaixe_ajuste_ligado()
 returns boolean language sql immutable as $$ select true $$;

-- Um vizinho pode ser movido delta minutos (negativo = antes)? Confere tudo menos o horário novo do encaixe.
create or replace function public.encaixe_ajuste_vizinho_ok(p_id uuid, p_delta integer, p_ignorar uuid, p_exclude uuid)
 returns boolean
 language plpgsql stable security definer set search_path to 'public'
as $function$
declare
  b public.bookings%rowtype;
  v_now_sp timestamp := timezone('America/Sao_Paulo', now());
  v_ini time; v_fim time; v_nominal time; v_latest time;
begin
  if p_delta = 0 then return true; end if;
  if abs(p_delta) > 10 then return false; end if;
  select * into b from public.bookings where id = p_id;
  if not found or b.status not in ('pending', 'confirmed') then return false; end if;
  if b.arrival_route_sent_at is not null then return false; end if;
  if abs(coalesce(b.ajuste_auto_min, 0) + p_delta) > 10 then return false; end if;
  v_ini := b.start_time + make_interval(mins => p_delta);
  v_fim := b.end_time + make_interval(mins => p_delta);
  -- 45 min de folga contando do mais cedo entre o horário atual e o novo
  if (b.booking_date + least(b.start_time, v_ini)) < v_now_sp + interval '45 minutes' then return false; end if;
  select nominal_close, latest_end into v_nominal, v_latest from public.closing_rule(b.booking_date);
  if v_ini < time '08:30' or v_ini > v_nominal or v_fim > v_latest then return false; end if;
  if v_fim < v_ini then return false; end if; -- virou a meia-noite
  if b.professional_id is not null
     and public.professional_for_slot(b.booking_date, v_ini) is distinct from b.professional_id then return false; end if;
  if exists (select 1 from public.schedule_blocks bl where bl.block_date = b.booking_date
             and (bl.all_day or (v_ini < bl.end_time and v_fim > bl.start_time))) then return false; end if;
  if exists (select 1 from public.bookings o where o.booking_date = b.booking_date and o.id <> b.id
             and o.status in ('pending', 'confirmed', 'completed')
             and (p_ignorar is null or o.id <> p_ignorar) and (p_exclude is null or o.id <> p_exclude)
             and v_ini < o.end_time and v_fim > o.start_time) then return false; end if;
  return true;
end; $function$;

-- Plano para encaixar [p_start, p_start+dur): null = não precisa ou não dá; senão {prev:{id,delta}, next:{id,delta}}.
create or replace function public.encaixe_ajuste_plano(p_date date, p_start time, p_dur integer, p_exclude uuid)
 returns jsonb
 language plpgsql stable security definer set search_path to 'public'
as $function$
declare
  v_end time := p_start + make_interval(mins => p_dur);
  v_prev public.bookings%rowtype; v_next public.bookings%rowtype;
  d1 integer := 0; d2 integer := 0; v_conf integer;
begin
  if not public.encaixe_ajuste_ligado() or p_dur is null or p_dur <= 0 then return null; end if;
  if exists (select 1 from public.schedule_blocks bl where bl.block_date = p_date
             and (bl.all_day or (p_start < bl.end_time and v_end > bl.start_time))) then return null; end if;
  select count(*) into v_conf from public.bookings b where b.booking_date = p_date
    and b.status in ('pending', 'confirmed', 'completed') and (p_exclude is null or b.id <> p_exclude)
    and p_start < b.end_time and v_end > b.start_time;
  if v_conf = 0 or v_conf > 2 then return null; end if;
  select * into v_prev from public.bookings b where b.booking_date = p_date
    and b.status in ('pending', 'confirmed', 'completed') and (p_exclude is null or b.id <> p_exclude)
    and b.start_time < p_start and b.end_time > p_start;
  select * into v_next from public.bookings b where b.booking_date = p_date
    and b.status in ('pending', 'confirmed', 'completed') and (p_exclude is null or b.id <> p_exclude)
    and b.start_time >= p_start and b.start_time < v_end;
  if (case when v_prev.id is null then 0 else 1 end) + (case when v_next.id is null then 0 else 1 end) <> v_conf then
    return null; -- algum conflito engolido inteiro pelo horário novo
  end if;
  if v_prev.id is not null then d1 := (extract(epoch from (v_prev.end_time - p_start)) / 60)::integer; end if;
  if v_next.id is not null then
    d2 := (extract(epoch from (v_end - v_next.start_time)) / 60)::integer;
    if v_next.end_time <= v_end then return null; end if; -- o próximo não pode caber dentro do novo
  end if;
  if d1 > 10 or d2 > 10 then return null; end if;
  if v_prev.id is not null and not public.encaixe_ajuste_vizinho_ok(v_prev.id, -d1, v_next.id, p_exclude) then return null; end if;
  if v_next.id is not null and not public.encaixe_ajuste_vizinho_ok(v_next.id, d2, v_prev.id, p_exclude) then return null; end if;
  -- os dois movidos não podem se cruzar com o horário novo nem entre si (garantido pelas contas: prev termina
  -- em p_start, next começa em v_end)
  return jsonb_strip_nulls(jsonb_build_object(
    'prev', case when v_prev.id is null then null else jsonb_build_object('id', v_prev.id, 'delta', -d1) end,
    'next', case when v_next.id is null then null else jsonb_build_object('id', v_next.id, 'delta', d2) end));
end; $function$;

-- Horários que só existem com o ajuste: um por vão, preenchendo o vão exato.
create or replace function public.encaixe_ajuste_slots(p_date date, p_dur integer, p_exclude uuid)
 returns table(slot_time time)
 language plpgsql stable security definer set search_path to 'public'
as $function$
declare
  r record;
  v_prev_end time := time '08:30';
  v_prev_id uuid := null;
  v_latest time; v_gap integer; v_falta integer; d1 integer; d2 integer; v_s time;
begin
  if not public.encaixe_ajuste_ligado() or p_dur is null or p_dur <= 0 then return; end if;
  select latest_end into v_latest from public.closing_rule(p_date);
  for r in
    select x.id, x.s, x.e, x.movel from (
      select b.id, b.start_time s, b.end_time e, b.status in ('pending', 'confirmed') movel
        from public.bookings b where b.booking_date = p_date and b.status in ('pending', 'confirmed', 'completed')
         and (p_exclude is null or b.id <> p_exclude)
      union all
      select null::uuid, bl.start_time, bl.end_time, false from public.schedule_blocks bl
       where bl.block_date = p_date and not bl.all_day and bl.start_time is not null and bl.end_time is not null
      union all
      select null::uuid, v_latest, v_latest, false) x
    order by x.s, x.e
  loop
    if r.s > v_prev_end then
      v_gap := (extract(epoch from (r.s - v_prev_end)) / 60)::integer;
      v_falta := p_dur - v_gap;
      if v_falta between 1 and 20 then
        -- prefere empurrar o próximo para depois; o anterior só antecipa o que faltar
        d2 := case when r.id is not null and r.movel then least(v_falta, 10) else 0 end;
        d1 := v_falta - d2;
        if d1 <= 10 and (d1 = 0 or v_prev_id is not null) then
          v_s := v_prev_end - make_interval(mins => d1);
          if public.encaixe_ajuste_plano(p_date, v_s, p_dur, p_exclude) is not null then
            slot_time := v_s; return next;
          end if;
        end if;
      end if;
    end if;
    if r.e >= v_prev_end then
      v_prev_end := r.e; v_prev_id := case when r.movel then r.id else null end;
    end if;
  end loop;
end; $function$;

-- Aplica o plano (chamado pela gravação antes das checagens de conflito). Sem plano, não faz nada.
create or replace function public.encaixe_ajuste_aplicar(p_date date, p_start time, p_dur integer, p_exclude uuid)
 returns jsonb
 language plpgsql volatile security definer set search_path to 'public'
as $function$
declare
  v_plano jsonb;
begin
  perform pg_advisory_xact_lock(hashtext('bdj-agenda-' || p_date::text));
  v_plano := public.encaixe_ajuste_plano(p_date, p_start, p_dur, p_exclude);
  if v_plano is null then return null; end if;
  perform set_config('bdj.ajuste_auto', '1', true);
  if v_plano ? 'prev' then
    update public.bookings set start_time = start_time + make_interval(mins => (v_plano->'prev'->>'delta')::int),
           ajuste_auto_min = ajuste_auto_min + (v_plano->'prev'->>'delta')::int, updated_at = now()
     where id = (v_plano->'prev'->>'id')::uuid;
  end if;
  if v_plano ? 'next' then
    update public.bookings set start_time = start_time + make_interval(mins => (v_plano->'next'->>'delta')::int),
           ajuste_auto_min = ajuste_auto_min + (v_plano->'next'->>'delta')::int, updated_at = now()
     where id = (v_plano->'next'->>'id')::uuid;
  end if;
  perform set_config('bdj.ajuste_auto', '0', true);
  return v_plano;
end; $function$;

revoke all on function public.encaixe_ajuste_aplicar(date, time, integer, uuid) from public, anon, authenticated;
grant execute on function public.encaixe_ajuste_aplicar(date, time, integer, uuid) to service_role;

-- Gatilho da remarcação: movimento automático não é remarcação do cliente.
create or replace function public.bookings_reset_confirmation_on_reschedule()
 returns trigger
 language plpgsql
 set search_path to 'public'
as $function$
declare
  v_start timestamp;
  v_now   timestamp := timezone('America/Sao_Paulo', now());
begin
  if (new.booking_date is distinct from old.booking_date or new.start_time is distinct from old.start_time)
     and new.status in ('pending', 'confirmed') then
    new.arrival_route_sent_at := null;
    if coalesce(current_setting('bdj.ajuste_auto', true), '') = '1' then return new; end if; -- v29.423.0
    new.rescheduled_at := now();
    new.confirmation_requested_at := null;
    new.confirmation_fallback_sent_at := null;
    v_start := new.booking_date::timestamp + new.start_time::time;
    new.confirmed_at := case when v_start <= v_now + interval '36 hours' then now() else null end;
  end if;
  return new;
end $function$;

create or replace function public.notify_waitlist_slot_reopened()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  v_candidate record;
begin
  if coalesce(current_setting('bdj.ajuste_auto', true), '') = '1' then return new; end if; -- v29.423.0
  if old.status in ('pending','confirmed') and (new.status = 'cancelled' or new.booking_date <> old.booking_date or new.start_time <> old.start_time) then
    for v_candidate in
      select * from public.waitlist_matches_for_slot(old.booking_date, old.start_time)
      order by created_at asc
    loop
      if exists (
        select 1 from public.get_available_slots(old.booking_date, coalesce(v_candidate.duration_minutes, 30)) s
        where s.slot_time = old.start_time
      ) then
        update public.waitlist
        set status = 'avisado',
            offered_date = old.booking_date,
            offered_start_time = old.start_time,
            notified_at = null,
            updated_at = now()
        where id = v_candidate.id;
        exit;
      end if;
    end loop;
  end if;
  return new;
end;
$function$;

-- Oferta: soma os horários do ajuste aos de sempre.
create or replace function public.get_available_slots_excluding(p_date date, p_duration_minutes integer, p_exclude_booking_id uuid)
 returns table(slot_time time without time zone)
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  v_now_sp timestamp := timezone('America/Sao_Paulo', now());
  v_today date := v_now_sp::date;
  v_min_start time := (v_now_sp + interval '15 minutes')::time;
  v_first time := time '08:30'; -- v29.276.0: era 08:00
  v_close time; v_latest time; v_dur interval; v_grid_span integer;
  v_sabado boolean := extract(dow from p_date) = 6; -- v29.372.0: piloto da agenda compacta
begin
  if p_duration_minutes is null or p_duration_minutes <= 0 then raise exception 'Duração do serviço inválida.'; end if;
  if p_date < v_today then return; end if;
  if not public.dia_atende(p_date) then return; end if;
  if exists (select 1 from public.schedule_blocks b where b.block_date = p_date and b.all_day) then return; end if;
  -- v29.278.0: dia com 12 atendimentos (limite físico do Juliano) não oferece mais horário.
  if public.dia_lotado(p_date, p_exclude_booking_id) then return; end if;
  select nominal_close, latest_end into v_close, v_latest from public.closing_rule(p_date);
  v_dur := make_interval(mins => p_duration_minutes);
  v_grid_span := (extract(epoch from (v_close - v_first)) / 60)::integer;
  return query
  with grade as (select (v_first + make_interval(mins => g))::time as s from generate_series(0, v_grid_span, 15) g),
  fins as (
    select b.end_time as s from public.bookings b where b.booking_date = p_date and b.status in ('pending', 'confirmed') and (p_exclude_booking_id is null or b.id <> p_exclude_booking_id)
    union select bl.end_time from public.schedule_blocks bl where bl.block_date = p_date and not bl.all_day and bl.end_time is not null),
  colados_no_proximo as (
    select (b.start_time - v_dur)::time as s from public.bookings b where v_sabado and b.booking_date = p_date and b.status in ('pending', 'confirmed', 'completed') and (p_exclude_booking_id is null or b.id <> p_exclude_booking_id) and b.start_time - v_dur >= v_first
    union select (bl.start_time - v_dur)::time from public.schedule_blocks bl where v_sabado and bl.block_date = p_date and not bl.all_day and bl.start_time is not null and bl.start_time - v_dur >= v_first
    union select (v_close - v_dur)::time where v_sabado and v_close - v_dur >= v_first),
  candidatos as (select s from grade union select s from fins union select s from colados_no_proximo),
  normais as (
    select c.s from candidatos c
    where c.s >= v_first and c.s <= v_close and c.s + v_dur <= v_latest
      and (p_date > v_today or c.s >= v_min_start)
      and not exists (select 1 from public.schedule_blocks bl where bl.block_date = p_date and (bl.all_day or (c.s < bl.end_time and c.s + v_dur > bl.start_time)))
      and not exists (select 1 from public.bookings b where b.booking_date = p_date and b.status in ('pending', 'confirmed') and (p_exclude_booking_id is null or b.id <> p_exclude_booking_id) and c.s < b.end_time and c.s + v_dur > b.start_time)
      -- v29.185.0: o horário que faria o 5º atendimento seguido não é oferecido.
      and public.descanso_ok(p_date, c.s, p_duration_minutes, p_exclude_booking_id)
      -- v29.372.0: sábado não deixa sobra de 1 a 39 min (ver sabado_compacto_ok).
      and public.sabado_compacto_ok(p_date, c.s, p_duration_minutes, p_exclude_booking_id)),
  -- v29.423.0: encaixe por ajuste fino (vizinhos 5-10 min). Preenche o vão exato, então o sábado compacto vale.
  ajuste as (
    select e.slot_time as s from public.encaixe_ajuste_slots(p_date, p_duration_minutes, p_exclude_booking_id) e
    where e.slot_time >= v_first and e.slot_time <= v_close and e.slot_time + v_dur <= v_latest
      and (p_date > v_today or e.slot_time >= v_min_start))
  select x.s from (select s from normais union select s from ajuste) x
  order by x.s;
end; $function$;

-- Gravação: aplica o ajuste antes das checagens de conflito (que então passam).
do $$
declare
  v_def text; v_novo text;
  v_alvo_site constant text := E'  if exists (\n    select 1 from public.schedule_blocks s\n    where s.block_date = p_booking_date';
  v_alvo_remarc constant text := E'  if exists (\n    select 1 from public.schedule_blocks s\n    where s.block_date=p_new_booking_date';
begin
  v_def := pg_get_functiondef('public.create_public_booking_v15(text,text,text,text,numeric,integer,date,time,text,jsonb,integer)'::regprocedure);
  if position(v_alvo_site in v_def) = 0 then raise exception 'create_public_booking_v15: ponto de inserção não encontrado'; end if;
  if position('encaixe_ajuste_aplicar' in v_def) = 0 then
    v_novo := replace(v_def, v_alvo_site,
      E'  -- v29.423.0: encaixe por ajuste fino (move vizinhos 5-10 min, se for o caso).\n  perform public.encaixe_ajuste_aplicar(p_booking_date, p_start_time, p_duration_minutes, null);\n\n' || v_alvo_site);
    execute v_novo;
  end if;

  v_def := pg_get_functiondef('public.phone_reschedule_booking(text,uuid,date,time,integer)'::regprocedure);
  if position(v_alvo_remarc in v_def) = 0 then raise exception 'phone_reschedule_booking: ponto de inserção não encontrado'; end if;
  if position('encaixe_ajuste_aplicar' in v_def) = 0 then
    v_novo := replace(v_def, v_alvo_remarc,
      E'  -- v29.423.0: encaixe por ajuste fino.\n  perform public.encaixe_ajuste_aplicar(p_new_booking_date, p_new_start_time, v_booking.duration_minutes, p_booking_id);\n\n' || v_alvo_remarc);
    execute v_novo;
  end if;

  v_def := pg_get_functiondef('public.customer_reschedule_booking_v25(uuid,date,time)'::regprocedure);
  if position(v_alvo_remarc in v_def) = 0 then raise exception 'customer_reschedule_booking_v25: ponto de inserção não encontrado'; end if;
  if position('encaixe_ajuste_aplicar' in v_def) = 0 then
    v_novo := replace(v_def, v_alvo_remarc,
      E'  -- v29.423.0: encaixe por ajuste fino.\n  perform public.encaixe_ajuste_aplicar(p_new_booking_date, p_new_start_time, v_booking.duration_minutes, p_booking_id);\n\n' || v_alvo_remarc);
    execute v_novo;
  end if;
end $$;
