-- v29.443.0 — "pode vir agora" (pedido do Juliano, 26/12/2026, caso Angelo). O agendamento online exige 15 min de
-- antecedência e anda de 15 em 15: às 11h56, com a agenda livre até 17:30, "consigo cortar agora?" ouviu 12:30.
-- horario_agora: o primeiro início entre 5 e 15 min a partir de agora, de 5 em 5, com a cadeira livre. Null = não dá.
-- Quem começou e ainda não foi concluído conta como na cadeira, mesmo que o horário dele já tenha passado.
create or replace function public.horario_agora(p_duracao integer)
returns time language plpgsql stable security definer set search_path to 'public' as $function$
declare
  v_agora timestamp := date_trunc('minute', timezone('America/Sao_Paulo', now()));
  v_hoje date := v_agora::date;
  v_base timestamp := v_agora + interval '5 minutes';
  v_dur interval := make_interval(mins => p_duracao);
  v_close time; v_latest time; v_slot time;
begin
  if p_duracao is null or p_duracao <= 0 or not public.dia_atende(v_hoje) or public.dia_lotado(v_hoje, null) then return null; end if;
  if exists (select 1 from public.bookings b where b.booking_date = v_hoje and b.status in ('pending', 'confirmed')
             and b.start_time <= v_agora::time and b.end_time > (v_agora - interval '60 minutes')::time and v_agora::time > '01:00') then return null; end if;
  v_base := v_base + make_interval(mins => (5 - extract(minute from v_base)::integer % 5) % 5);
  select nominal_close, latest_end into v_close, v_latest from public.closing_rule(v_hoje);
  select c.s::time into v_slot
    from (select v_base + make_interval(mins => g) as s from generate_series(0, 10, 5) g) c
   where c.s <= v_agora + interval '15 minutes'
     and c.s >= v_hoje + public.abertura_do_dia(v_hoje)
     and c.s <= v_hoje + v_close and c.s + v_dur <= v_hoje + v_latest
     and not exists (select 1 from public.schedule_blocks bl where bl.block_date = v_hoje
       and (bl.all_day or (c.s < v_hoje + bl.end_time and c.s + v_dur > v_hoje + bl.start_time)))
     and not exists (select 1 from public.bookings b where b.booking_date = v_hoje and b.status in ('pending', 'confirmed')
       and c.s < v_hoje + b.end_time and c.s + v_dur > v_hoje + b.start_time)
     and public.sabado_compacto_ok(v_hoje, c.s::time, p_duracao, null)
   order by c.s limit 1;
  return v_slot;
end; $function$;

-- Mesma reserva de sempre (bloqueio de faltoso, conflito, fechamento), sem os 15 min: só hoje e só na próxima hora.
create or replace function public.reservar_agora(p_customer_name text, p_customer_phone text, p_customer_email text, p_service_name text, p_service_price numeric, p_duration_minutes integer, p_booking_date date, p_start_time time, p_notes text default null, p_selected_products jsonb default '[]'::jsonb, p_extend_close_minutes integer default 0)
returns uuid language plpgsql security definer set search_path to 'public' as $function$
declare
  v_agora timestamp := timezone('America/Sao_Paulo', now());
  v_id uuid;
begin
  if p_booking_date = v_agora::date and p_booking_date + p_start_time <= v_agora + interval '70 minutes' then
    perform set_config('bdj.senha_porta', '1', true);
  end if;
  v_id := public.create_public_booking_v15(p_customer_name, p_customer_phone, p_customer_email, p_service_name, p_service_price,
    p_duration_minutes, p_booking_date, p_start_time, p_notes, p_selected_products, p_extend_close_minutes);
  perform set_config('bdj.senha_porta', '', true);
  return v_id;
end; $function$;

revoke all on function public.horario_agora(integer) from public, anon, authenticated;
revoke all on function public.reservar_agora(text, text, text, text, numeric, integer, date, time, text, jsonb, integer) from public, anon, authenticated;
grant execute on function public.horario_agora(integer) to service_role;
grant execute on function public.reservar_agora(text, text, text, text, numeric, integer, date, time, text, jsonb, integer) to service_role;

-- v29.443.0 — nota da pesquisa que chega tarde (caso Michel, 25/12/2026): o webhook só chama para "1" ou "2" secos e
-- quando a pesquisa foi a última mensagem nossa. A função de sempre continua com 96 h para o resto.
create or replace function public.find_late_experience_by_phone(p_phone text)
returns table(id uuid, token uuid, status text, customer_id uuid, booking_id uuid, customer_name text, request_google_review boolean, sent_at timestamptz)
language sql stable security definer set search_path to 'public' as $function$
  select e.id, e.token, e.status, e.customer_id, e.booking_id, b.customer_name, e.request_google_review, e.sent_at
  from public.experience_requests e join public.bookings b on b.id = e.booking_id
  where e.status in ('sent', 'opened') and e.created_at > now() - interval '15 days'
    and public.phone_match_key(b.customer_phone) = public.phone_match_key(p_phone)
  order by e.created_at desc limit 1
$function$;
revoke all on function public.find_late_experience_by_phone(text) from public, anon, authenticated;
grant execute on function public.find_late_experience_by_phone(text) to service_role;
