-- v29.442.0 — pedido do Juliano (26/12/2026, caso Angelo das 10:40): toda ausência registrada manda uma mensagem ao
-- cliente convidando a remarcar. Das 11 faltas desde 20/10/2026, só 1 cliente voltou; quase nenhum recebeu mensagem.
-- no_show_at: quando virou falta. absence_msg_at: quando a mensagem saiu (uma por atendimento, nunca repete).
alter table public.bookings add column if not exists no_show_at timestamptz;
alter table public.bookings add column if not exists absence_msg_at timestamptz;

create or replace function public.bookings_marca_falta()
returns trigger language plpgsql set search_path to 'public' as $function$
begin
  if new.status = 'no_show' then
    if tg_op = 'INSERT' or old.status is distinct from 'no_show' then new.no_show_at := now(); end if;
  else
    new.no_show_at := null; -- falta desfeita: a mensagem que ainda não saiu não sai mais
  end if;
  return new;
end;
$function$;
revoke all on function public.bookings_marca_falta() from public, anon, authenticated;
drop trigger if exists trg_bookings_marca_falta on public.bookings;
create trigger trg_bookings_marca_falta before insert or update of status on public.bookings
for each row execute function public.bookings_marca_falta();

-- Quem recebe agora. 10 min de folga para o Juliano desfazer um toque errado.
create or replace function public.absence_message_candidates(p_limit integer default 2)
returns table(id uuid, customer_name text, customer_phone text, booking_date date, start_time time, service_name text, so_com_pix boolean)
language sql stable security definer set search_path to 'public' as $function$
  select b.id, b.customer_name, b.customer_phone, b.booking_date, b.start_time, b.service_name,
         public.is_customer_blocked_v2(b.customer_phone, null)
  from public.bookings b
  cross join lateral (select (b.booking_date + b.start_time) at time zone 'America/Sao_Paulo' as inicio,
                             public.phone_match_key(b.customer_phone) as k) x
  where b.status = 'no_show'
    and b.absence_msg_at is null
    and b.no_show_at between now() - interval '72 hours' and now() - interval '10 minutes'
    and x.inicio > now() - interval '96 hours'
    and coalesce(b.channel, 'site') not in ('porta', 'balcao')
    and b.whatsapp_unreachable_at is null
    and length(regexp_replace(coalesce(b.customer_phone, ''), '\D', '', 'g')) >= 10
    and not public.is_agenda_cheia(b.customer_phone, null)
    -- já tem outro horário, ou veio depois
    and not exists (select 1 from public.bookings o
      where o.id <> b.id and public.phone_match_key(o.customer_phone) = x.k
        and ((o.status in ('pending', 'confirmed') and (o.booking_date + o.start_time) at time zone 'America/Sao_Paulo' > now())
          or (o.status in ('pending', 'confirmed', 'completed') and (o.booking_date + o.start_time) at time zone 'America/Sao_Paulo' >= x.inicio)))
    -- a conversa já andou: o cliente escreveu depois do horário, ou o Juliano falou com ele depois da falta;
    -- "você está a caminho?" do Juliano nos últimos 30 min só adia
    and not exists (select 1 from public.whatsapp_messages m
      where public.phone_match_key(m.phone) = x.k
        and ((m.direction = 'in' and m.created_at >= x.inicio)
          or (m.direction = 'out' and m.sent_by = 'human' and (m.created_at > b.no_show_at + interval '15 minutes' or m.created_at > now() - interval '30 minutes'))))
  order by b.no_show_at
  limit greatest(1, least(p_limit, 5))
$function$;
revoke all on function public.absence_message_candidates(integer) from public, anon, authenticated;
grant execute on function public.absence_message_candidates(integer) to service_role;

-- A JuIA passa a saber que a mensagem saiu. Com mensagem, a falta fica visível por 3 dias a contar do envio.
drop function if exists public.phone_missed_bookings(text);
create function public.phone_missed_bookings(p_phone text)
returns table(id uuid, booking_date date, start_time time, service_name text, absence_msg_at timestamptz)
language sql security definer set search_path to 'public' as $function$
  select b.id, b.booking_date, b.start_time, b.service_name, b.absence_msg_at
  from public.bookings b
  where b.status = 'no_show'
    and public.phone_match_key(b.customer_phone) = public.phone_match_key(p_phone)
    and (b.booking_date between (timezone('America/Sao_Paulo', now()))::date - 2 and (timezone('America/Sao_Paulo', now()))::date
      or b.absence_msg_at > now() - interval '3 days')
  order by b.booking_date desc, b.start_time desc
$function$;
revoke all on function public.phone_missed_bookings(text) from public, anon, authenticated;
grant execute on function public.phone_missed_bookings(text) to service_role;

-- Cron (aplicado à parte, com o segredo do vault): bdj-falta-remarcar, a cada 5 min, só quando há candidato.
select cron.schedule('bdj-falta-remarcar','*/5 * * * *',$c$
  -- v29.442.0: convite para remarcar a quem faltou, fora do silêncio da JuIA
  select case when not public.juia_quiet_now() and exists (select 1 from public.absence_message_candidates(1)) then (net.http_post(
    url := 'https://rpkqluaxhqsxnewunhfm.supabase.co/functions/v1/falta-remarcar',
    headers := jsonb_build_object('Content-Type','application/json',
      'x-webhook-secret',(select decrypted_secret from vault.decrypted_secrets where name='whatsapp_webhook_secret' limit 1)),
    body := '{}'::jsonb, timeout_milliseconds := 90000)) end;
$c$);
