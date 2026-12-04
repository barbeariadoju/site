-- v29.396.0 — aviso único do barbeiro parceiro (pedido do Juliano, 04/12/2026).
-- Quem JÁ é cliente (atendimento concluído antes, ou visitas anteriores ao sistema em prior_visits) e tem
-- horário futuro com um profissional que não é o dono recebe UMA vez um aviso de que quem atende é o parceiro.
-- Uma vez por telefone, para sempre: conta o registro em partner_notices e também qualquer mensagem do robô
-- que já citou o nome do parceiro (a confirmação da JuIA já diz "quem te atende é o Dwight").
-- Cliente de primeira vez fica de fora (pedido dele). Cron a cada 15 min fora do silêncio da JuIA.

create table if not exists public.partner_notices (
  id bigint generated always as identity primary key,
  booking_id uuid references public.bookings(id) on delete set null,
  professional_id uuid references public.professionals(id) on delete set null,
  phone_key text not null,
  phone text,
  customer_name text,
  status text not null default 'sent' check (status in ('sent','failed')),
  error text,
  created_at timestamptz not null default now()
);
create index if not exists partner_notices_phone_key_idx on public.partner_notices (phone_key);
alter table public.partner_notices enable row level security;
drop policy if exists partner_notices_admin on public.partner_notices;
create policy partner_notices_admin on public.partner_notices for select to authenticated using (public.is_admin());
grant select, insert, update, delete on public.partner_notices to service_role;
grant select on public.partner_notices to authenticated;

create or replace function public.partner_notice_candidates()
returns table(booking_id uuid, professional_id uuid, parceiro text, phone_key text, phone text, customer_name text,
              booking_date date, start_time time)
language sql stable security definer set search_path = public as $$
  with agora as (select (now() at time zone 'America/Sao_Paulo') t),
  futuros as (
    select b.id, b.professional_id, p.display_name, b.customer_phone, b.customer_name, b.booking_date, b.start_time,
           right(regexp_replace(b.customer_phone,'\D','','g'),8) k
    from bookings b
    join professionals p on p.id = b.professional_id and not p.is_owner
    cross join agora a
    where b.status in ('confirmed','pending')
      and b.customer_phone is not null and length(regexp_replace(b.customer_phone,'\D','','g')) >= 10
      and (b.booking_date + b.start_time) > a.t + interval '20 minutes'
      and b.booking_date <= (a.t)::date + 60
  )
  select distinct on (f.k) f.id, f.professional_id, f.display_name, f.k, f.customer_phone, f.customer_name, f.booking_date, f.start_time
  from futuros f
  where (
      exists (select 1 from bookings c where right(regexp_replace(c.customer_phone,'\D','','g'),8) = f.k
              and c.status = 'completed' and c.id <> f.id and c.professional_id is distinct from f.professional_id)
      or exists (select 1 from customer_profiles cp where right(regexp_replace(coalesce(cp.phone,''),'\D','','g'),8) = f.k
              and coalesce(cp.prior_visits,0) > 0)
    )
    -- quem já foi atendido pelo próprio parceiro já o conhece
    and not exists (select 1 from bookings c where right(regexp_replace(c.customer_phone,'\D','','g'),8) = f.k
              and c.status = 'completed' and c.professional_id = f.professional_id)
    and not exists (select 1 from partner_notices n where n.phone_key = f.k and n.status = 'sent')
    and not exists (select 1 from whatsapp_messages m where m.direction = 'out' and right(m.phone,8) = f.k
              and m.body ilike '%' || f.display_name || '%')
    and not exists (select 1 from customer_profiles cp where right(regexp_replace(coalesce(cp.phone,''),'\D','','g'),8) = f.k
              and (cp.archived or cp.no_contact_at is not null))
  order by f.k, f.booking_date, f.start_time
$$;
revoke all on function public.partner_notice_candidates() from public, anon, authenticated;
grant execute on function public.partner_notice_candidates() to service_role;
