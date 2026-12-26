-- v29.440.0 — caso Micael (26/12/2026): o parceiro via "R$ 50,00" e "Sinal pago antes", sem saber quanto cobrar.
-- partner_my_bookings passa a devolver o sinal confirmado e o que falta. Muda o retorno, por isso o drop + grant.
begin;
drop function if exists public.partner_my_bookings(date,date);
create function public.partner_my_bookings(p_from date, p_to date)
returns table(id uuid, booking_date date, start_time time, end_time time, status text, customer_first_name text,
              service_name text, service_price numeric, selected_products jsonb, payment_method text,
              style_preferences text, precisa_juliano text, sinal_pago numeric, falta_cobrar numeric)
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
         b.service_name, b.service_price, coalesce(b.selected_products,'[]'::jsonb), case when b.payment_split is not null then 'dividido' else b.payment_method end,
         (select string_agg(e.value, ', ' order by e.key) from (
            select cp.style_preferences sp from customer_profiles cp
             where cp.phone_key = right(regexp_replace(coalesce(b.customer_phone,''),'\D','','g'),8)
               and jsonb_typeof(cp.style_preferences) = 'object' and cp.style_preferences <> '{}'::jsonb
             order by coalesce(cp.archived,false), cp.updated_at desc nulls last limit 1) s,
            jsonb_each_text(s.sp) e),
         case when b.status in ('confirmed','pending') then public.partner_booking_blocker(b.id) end,
         case when s.pago then b.prepay_amount end,
         case when s.pago then greatest(0, s.total - b.prepay_amount) end
  from bookings b
  cross join lateral (select b.prepay_confirmed_at is not null and coalesce(b.prepay_amount,0) > 0 and not coalesce(b.courtesy,false) as pago,
         greatest(0, coalesce(b.service_price,0) - coalesce(b.loyalty_discount,0)) + coalesce(b.products_price,0) + coalesce(b.credit_amount,0) as total) s
  where b.professional_id = v_prof and b.booking_date between p_from and p_to
    and b.status in ('confirmed','pending','completed')
  order by b.booking_date, b.start_time;
end $$;
revoke all on function public.partner_my_bookings(date,date) from public, anon;
grant execute on function public.partner_my_bookings(date,date) to authenticated, service_role;
commit;
