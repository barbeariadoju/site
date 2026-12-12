-- v29.410.0 — Caso Marcio (12/12/2026): reservou e pagou no site com UM dígito errado no telefone. Confirmação e
-- pagamento foram para um número desconhecido, e no WhatsApp dele a JuIA não enxergou a reserva.

-- 1) O e-mail ligaria os dois números sozinho (v29.301.0), mas a ficha tinha "…@hotmail", sem o ".com". Final faltando ou
--    trocado nos provedores comuns conta como o mesmo e-mail. Yahoo sem final fica de fora (.com e .com.br existem).
create or replace function public.email_match_key(p_email text)
returns text language sql immutable set search_path to 'public', 'pg_temp' as $function$
  select case
    when e is null or position('@' in e) = 0 then null
    when dom in ('gmail.com', 'googlemail.com') then replace(split_part(usr, '+', 1), '.', '') || '@gmail.com'
    else usr || '@' || dom
  end
  from (
    select e, split_part(e, '@', 1) as usr,
      case
        when d ~ '^(gmail|gmai|gmial|gmal|gamil)(\.(com|con|vom|cm|co|com\.br))?$' then 'gmail.com'
        when d ~ '^(hotmail|hotmai|hotmal|hotmial)(\.(com|con|vom|cm|co))?$' then 'hotmail.com'
        when d ~ '^(outlook|outlok)(\.(com|con|vom|cm|co))?$' then 'outlook.com'
        when d ~ '^icloud(\.(com|con|vom|cm|co))?$' then 'icloud.com'
        else d
      end as dom
    from (select e, split_part(e, '@', 2) as d
            from (select nullif(lower(btrim(coalesce(p_email, ''))), '') as e) a) b
  ) s
$function$;

-- 2) Para quem escreve "só pra confirmar, hoje tenho corte às 14:30" e não tem reserva no próprio número: procura a
--    reserva ativa com o mesmo primeiro nome e telefone a um dígito (ou dois vizinhos trocados) de distância, ou o mesmo
--    e-mail. Só vale se achar UMA, e nunca mexe na de um número que já conversou com a gente ou já foi atendido.
--    Achando, grava na reserva o telefone de quem escreveu: rota, lembrete e comprovante passam a ir para ele.
create or replace function public.adotar_reserva_numero_parecido(p_phone text, p_nome text, p_date date default null, p_time time default null)
returns table(id uuid, booking_date date, start_time time, duration_minutes integer, service_name text, status text, customer_name text, telefone_antigo text)
language plpgsql security definer set search_path to 'public', 'extensions', 'pg_temp' as $function$
#variable_conflict use_column
declare v_key text := public.phone_match_key_raw(p_phone); v_nome text; v_agora timestamp := timezone('America/Sao_Paulo', now()); v_ids uuid[]; v_old text;
begin
  v_nome := split_part(translate(lower(btrim(coalesce(p_nome, ''))), 'áàâãéêíóôõúüç', 'aaaaeeiooouuc'), ' ', 1);
  if length(v_key) <> 10 or length(v_nome) < 3 then return; end if;

  select array_agg(b.id) into v_ids
    from public.bookings b
    cross join lateral (select public.phone_match_key_raw(b.customer_phone) as k) x
   where b.status in ('pending', 'confirmed')
     and b.booking_date + b.start_time > v_agora - interval '2 hours'
     and (p_date is null or b.booking_date = p_date)
     and (p_time is null or abs(extract(epoch from (b.start_time - p_time))) <= 3600)
     and length(x.k) = 10 and x.k <> v_key
     and split_part(translate(lower(btrim(b.customer_name)), 'áàâãéêíóôõúüç', 'aaaaeeiooouuc'), ' ', 1) = v_nome
     and (
       (select count(*) from generate_series(1, 10) i where substr(x.k, i, 1) <> substr(v_key, i, 1)) = 1
       or exists (select 1 from generate_series(1, 9) i
                   where x.k = overlay(v_key placing substr(v_key, i + 1, 1) || substr(v_key, i, 1) from i for 2))
       or public.email_match_key(b.customer_email) in (
            select public.email_match_key(c.email) from public.customer_profiles c
             where not c.archived and public.phone_match_key_raw(c.phone) = v_key)
     )
     and not exists (select 1 from public.bookings o
                      where o.status = 'completed' and public.phone_match_key_raw(o.customer_phone) = x.k)
     and not exists (select 1 from public.whatsapp_messages m
                      where m.direction = 'in' and m.phone like '%' || right(x.k, 8) and public.phone_match_key_raw(m.phone) = x.k);

  if coalesce(array_length(v_ids, 1), 0) <> 1 then return; end if;
  select b.customer_phone into v_old from public.bookings b where b.id = v_ids[1];
  update public.bookings b set customer_phone = p_phone, updated_at = now() where b.id = v_ids[1];
  return query select b.id, b.booking_date, b.start_time, b.duration_minutes, b.service_name, b.status::text, b.customer_name, v_old
                 from public.bookings b where b.id = v_ids[1];
end $function$;

revoke all on function public.adotar_reserva_numero_parecido(text, text, date, time) from public, anon, authenticated;
grant execute on function public.adotar_reserva_numero_parecido(text, text, date, time) to service_role;
