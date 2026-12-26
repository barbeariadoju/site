-- v29.442.0 — cliente sem telefone (Juliano, 26/12/2026, caso Sr. Aurélio): o painel exigia WhatsApp e ele foi salvo com um
-- número inventado (11 99999-9999), que pode ser de outra pessoa e juntaria todos os "sem telefone" numa ficha só.
-- Cada um passa a ter um código interno único no lugar do número: 009 + 8 dígitos (o DDD 00 não existe). O histórico, a
-- contagem de visitas e o "Como foi feito" funcionam igual. Nenhuma mensagem sai: no_contact_at (trava de _shared/sem-contato.ts).
create sequence if not exists public.cliente_sem_telefone_seq;
revoke all on sequence public.cliente_sem_telefone_seq from public, anon, authenticated;

create or replace function public.telefone_interno(p_phone text)
returns boolean language sql immutable set search_path to 'public' as $function$
  select regexp_replace(coalesce(p_phone, ''), '\D', '', 'g') ~ '^(55)?0090\d{7}$'
$function$;

create or replace function public.admin_cliente_sem_telefone(p_name text, p_novo boolean default false)
returns table(phone text, name text, ja_existia boolean, ultima_visita date)
language plpgsql security definer set search_path to 'public' as $function$
declare v_nome text := btrim(regexp_replace(coalesce(p_name, ''), '\s+', ' ', 'g')); v_phone text;
begin
  if not public.is_admin() then raise exception 'Acesso não autorizado.'; end if;
  if char_length(v_nome) not between 2 and 100 then raise exception 'Informe o nome do cliente.'; end if;
  if not p_novo then
    return query
      select c.phone, c.name, true,
        (select max(b.booking_date) from public.bookings b where b.customer_phone = c.phone and b.status = 'completed')
      from public.customer_profiles c
      where public.telefone_interno(c.phone) and not c.archived
        and translate(lower(c.name), 'áàâãéêíóôõúç', 'aaaaeeiooouc') = translate(lower(v_nome), 'áàâãéêíóôõúç', 'aaaaeeiooouc')
      order by c.updated_at desc limit 1;
    if found then return; end if;
  end if;
  v_phone := '009' || lpad(nextval('public.cliente_sem_telefone_seq')::text, 8, '0');
  insert into public.customer_profiles(name, phone) values (v_nome, v_phone);
  return query select v_phone, v_nome, false, null::date;
end;
$function$;
revoke all on function public.admin_cliente_sem_telefone(text, boolean) from public, anon;
grant execute on function public.admin_cliente_sem_telefone(text, boolean) to authenticated;

-- Sem telefone = sem mensagem. Quando o número de verdade entra na ficha, a trava sai sozinha.
create or replace function public.customer_profiles_sem_telefone()
returns trigger language plpgsql set search_path to 'public' as $function$
begin
  if public.telefone_interno(new.phone) then
    new.no_contact_at := coalesce(new.no_contact_at, now());
    new.marketing_opt_out_at := coalesce(new.marketing_opt_out_at, now());
    new.survey_opt_out := true;
  elsif tg_op = 'UPDATE' and public.telefone_interno(old.phone) then
    new.no_contact_at := null; new.marketing_opt_out_at := null; new.survey_opt_out := false;
  end if;
  return new;
end;
$function$;
revoke all on function public.customer_profiles_sem_telefone() from public, anon, authenticated;
drop trigger if exists trg_customer_profiles_sem_telefone on public.customer_profiles;
create trigger trg_customer_profiles_sem_telefone before insert or update of phone on public.customer_profiles
for each row execute function public.customer_profiles_sem_telefone();
