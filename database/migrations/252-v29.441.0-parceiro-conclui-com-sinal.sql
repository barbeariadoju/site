-- v29.441.0 — pedido do Juliano (26/12/2026, caso Micael): o parceiro conclui atendimento com sinal.
-- Só com o Pix do sinal CONFIRMADO e valor a cobrar. Sinal a conferir ou tudo pago adiantado continua com o Juliano.
begin;
create or replace function public.partner_booking_blocker(p_booking_id uuid)
returns text
language sql stable security definer set search_path = public as $$
  select case
    when b.club_subscription_id is not null then 'Assinante do Clube'
    when b.prepay_confirmed_at is null and coalesce(b.prepay_amount,0) > 0 then 'Sinal ainda não conferido'
    when b.prepay_confirmed_at is not null and (coalesce(b.prepay_amount,0) <= 0 or b.prepay_amount >=
         greatest(0, coalesce(b.service_price,0) - coalesce(b.loyalty_discount,0)) + coalesce(b.products_price,0) + coalesce(b.credit_amount,0))
      then 'Já pagou tudo adiantado'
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

-- Dinheiro a entregar: o sinal caiu no Pix do Juliano, então não está na mão do parceiro. Sem isto, corte de R$ 50
-- com sinal de R$ 25 e o resto em dinheiro cobrava dele R$ 50.
do $mig$
declare d text; n text;
begin
  select pg_get_functiondef('public.refresh_cash_due'::regproc) into d;
  if position('prepay_confirmed_at' in d) > 0 then return; end if;
  n := replace(d, 'then coalesce(b.service_price, 0) - coalesce(b.loyalty_discount, 0) else 0 end',
    'then greatest(0, coalesce(b.service_price, 0) - coalesce(b.loyalty_discount, 0) - case when b.prepay_confirmed_at is not null then coalesce(b.prepay_amount, 0) else 0 end) else 0 end');
  if n = d then raise exception 'trecho não encontrado em refresh_cash_due'; end if;
  execute n;
end $mig$;
commit;
