-- v29.400.0 — acesso próprio e limitado do barbeiro parceiro (Dwight), pedido do Juliano (03-04/12/2026).
-- O painel inteiro é is_admin() (admin_users). O parceiro NÃO entra em admin_users: ganha uma tela só dele
-- (/admin-parceiro.html) que lê por estas RPCs os atendimentos DELE e conclui pelo admin-booking-status, que
-- aceita o parceiro só para concluir o próprio atendimento do dia com forma de pagamento simples.
-- Atendimento com prêmio de fidelidade, Clube, sinal pago, vale-presente, indicação ou benefício fica para o
-- Juliano concluir (precisa_juliano), porque mexe em desconto e regra da casa.

create table if not exists public.professional_users (
  user_id uuid primary key references auth.users(id) on delete cascade,
  professional_id uuid not null references public.professionals(id) on delete cascade,
  created_at timestamptz not null default now()
);
alter table public.professional_users enable row level security;
drop policy if exists professional_users_admin on public.professional_users;
create policy professional_users_admin on public.professional_users for select to authenticated using (public.is_admin());
grant select, insert, update, delete on public.professional_users to service_role;
grant select on public.professional_users to authenticated;

-- Quem é o parceiro logado (null = não é parceiro).
create or replace function public.partner_me()
returns table(professional_id uuid, display_name text, is_owner boolean)
language sql stable security definer set search_path = public as $$
  select p.id, p.display_name, p.is_owner
  from professional_users u join professionals p on p.id = u.professional_id
  where u.user_id = auth.uid() and p.status = 'ativo'
$$;
revoke all on function public.partner_me() from public, anon;
grant execute on function public.partner_me() to authenticated, service_role;

-- Por que um atendimento precisa do Juliano para ser concluído (null = o parceiro pode concluir).
create or replace function public.partner_booking_blocker(p_booking_id uuid)
returns text
language sql stable security definer set search_path = public as $$
  select case
    when b.club_subscription_id is not null then 'Assinante do Clube'
    when coalesce(b.prepay_amount,0) > 0 or b.prepay_confirmed_at is not null then 'Sinal pago antes'
    when b.gift_card_id is not null then 'Vale-presente'
    when b.referral_code is not null or b.referred_by_customer_id is not null then 'Indicação'
    when exists (select 1 from loyalty_rewards r join customer_profiles cp on cp.id = r.customer_id
                 where r.status = 'available' and (r.expires_at is null or r.expires_at > now())
                   and right(regexp_replace(coalesce(cp.phone,''),'\D','','g'),8) = right(regexp_replace(coalesce(b.customer_phone,''),'\D','','g'),8))
      then 'Prêmio de fidelidade'
    when exists (select 1 from customer_benefits cb
                 where cb.status = 'available' and (cb.valid_until is null or cb.valid_until >= current_date)
                   and right(regexp_replace(coalesce(cb.phone,''),'\D','','g'),8) = right(regexp_replace(coalesce(b.customer_phone,''),'\D','','g'),8))
      then 'Benefício (indicação/presente)'
    else null end
  from bookings b where b.id = p_booking_id
$$;
revoke all on function public.partner_booking_blocker(uuid) from public, anon, authenticated;
grant execute on function public.partner_booking_blocker(uuid) to service_role;

-- Atendimentos do parceiro logado num intervalo (máx. 14 dias). Só o necessário para atender: primeiro nome,
-- serviço, valor, horário, situação e o "como foi feito" do cadastro. Sem telefone, e-mail nem histórico.
create or replace function public.partner_my_bookings(p_from date, p_to date)
returns table(id uuid, booking_date date, start_time time, end_time time, status text, customer_first_name text,
              service_name text, service_price numeric, selected_products jsonb, payment_method text,
              style_preferences text, precisa_juliano text)
language plpgsql stable security definer set search_path = public as $$
declare v_prof uuid;
begin
  select u.professional_id into v_prof from professional_users u join professionals p on p.id = u.professional_id
   where u.user_id = auth.uid() and p.status = 'ativo';
  if v_prof is null then raise exception 'Acesso não autorizado.' using errcode = '42501'; end if;
  if p_to < p_from or p_to - p_from > 14 then raise exception 'Intervalo inválido.'; end if;
  return query
  select b.id, b.booking_date, b.start_time, b.end_time, b.status,
         split_part(trim(coalesce(b.customer_name,'Cliente')),' ',1),
         b.service_name, b.service_price, coalesce(b.selected_products,'[]'::jsonb), b.payment_method,
         (select string_agg(e.value, ', ' order by e.key) from (
            select cp.style_preferences sp from customer_profiles cp
             where cp.phone_key = right(regexp_replace(coalesce(b.customer_phone,''),'\D','','g'),8)
               and jsonb_typeof(cp.style_preferences) = 'object' and cp.style_preferences <> '{}'::jsonb
             order by coalesce(cp.archived,false), cp.updated_at desc nulls last limit 1) s,
            jsonb_each_text(s.sp) e),
         case when b.status in ('confirmed','pending') then public.partner_booking_blocker(b.id) end
  from bookings b
  where b.professional_id = v_prof and b.booking_date between p_from and p_to
    and b.status in ('confirmed','pending','completed')
  order by b.booking_date, b.start_time;
end $$;
revoke all on function public.partner_my_bookings(date, date) from public, anon;
grant execute on function public.partner_my_bookings(date, date) to authenticated, service_role;
