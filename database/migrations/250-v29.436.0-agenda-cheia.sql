-- v29.436.0 (Juliano, 22/12/2026): cliente marcado como "agenda cheia" não marca mais sozinho (site, JuIA e
-- totem) e ouve só que a agenda está cheia, em vez da política do Pix antecipado. O Juliano segue podendo
-- agendar pelo painel. Quem está marcado fica só no banco: este repositório é público.
alter table public.blocked_customers add column if not exists agenda_cheia boolean not null default false;

create or replace function public.is_agenda_cheia(p_phone text, p_email text default null) returns boolean
language sql stable security definer set search_path to 'public' as $$
  select exists(
    select 1 from public.blocked_customers b
    where b.agenda_cheia
      and ((p_phone is not null and b.customer_phone is not null
            and public.phone_match_key(b.customer_phone) = public.phone_match_key(p_phone))
        or (nullif(trim(p_email), '') is not null and b.customer_email is not null
            and lower(trim(b.customer_email)) = lower(trim(p_email))))
  );
$$;
revoke all on function public.is_agenda_cheia(text, text) from public, anon, authenticated;
grant execute on function public.is_agenda_cheia(text, text) to service_role;

create or replace function public.bookings_block_guard() returns trigger
language plpgsql security definer set search_path to 'public' as $$
begin
  if coalesce(new.channel, 'site') in ('site', 'juia_whatsapp', 'porta')
     and not public.is_admin()
     and public.is_customer_blocked_v2(new.customer_phone, new.customer_email) then
    if public.is_agenda_cheia(new.customer_phone, new.customer_email) then
      raise exception 'agenda_cheia';
    end if;
    raise exception 'cliente_bloqueado';
  end if;
  return new;
end;
$$;
