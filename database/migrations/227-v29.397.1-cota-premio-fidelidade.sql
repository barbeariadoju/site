-- v29.397.1: prêmio de fidelidade em atendimento do parceiro (Juliano, 04/12/2026, caso John): a cota é 50% do
-- valor CHEIO (service_price bruto); o prêmio é pago pela casa. O extrato agora diz isso na descrição.
create or replace function public.record_booking_shares(p_booking_id uuid)
 returns integer
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  v_booking record;
  v_prof record;
  v_fee_percent numeric;
  v_gross numeric;
  v_fee numeric;
  v_base numeric;
  v_amount numeric;
  v_produto jsonb;
  v_prod record;
  v_prod_fee_percent numeric;
  v_prod_gross numeric;
  v_prod_fee numeric;
  v_prod_cost numeric;
  v_prod_base numeric;
  v_refacao boolean;
  v_count integer := 0;
begin
  select * into v_booking from public.bookings where id = p_booking_id;
  if not found or v_booking.professional_id is null then
    return 0;
  end if;

  select * into v_prof from public.professionals where id = v_booking.professional_id;
  if not found or v_prof.is_owner then
    return 0;
  end if;

  v_refacao := coalesce(v_booking.courtesy, false)
    and coalesce(v_booking.courtesy_reason, '') ~* '(refa[cc]ao|refa..ao|corre[cc]ao|erro tecnico|refazer)';

  if not v_refacao then
    v_gross := coalesce(v_booking.service_price, 0);

    select rate_percent into v_fee_percent
      from public.finance_fee_rates
     where method = coalesce(v_booking.payment_method, 'dinheiro');
    v_fee_percent := coalesce(v_fee_percent, 0);

    -- v29.395.0: acordo do Dwight = 50% do valor cheio; a taxa fica com a casa.
    v_fee := case when v_prof.service_fee_shared then round(v_gross * v_fee_percent / 100.0, 2) else 0 end;
    v_base := v_gross - v_fee;
    v_amount := round(v_base * v_prof.share_percent / 100.0, 2);

    insert into public.professional_ledger (
      professional_id, entry_date, kind, booking_id, description, amount,
      gross_amount, fee_amount, base_amount, share_percent, payment_method
    ) values (
      v_prof.id, coalesce(v_booking.booking_date, current_date), 'cota_servico', p_booking_id,
      coalesce(v_booking.service_name, 'Atendimento')
        || case when coalesce(v_booking.loyalty_discount, 0) > 0
             then ' (prêmio fidelidade de R$ ' || replace(to_char(v_booking.loyalty_discount, 'FM999990.00'), '.', ',') || ' por conta da casa; cota sobre o valor cheio)'
             else '' end, v_amount,
      v_gross, v_fee, v_base, v_prof.share_percent, v_booking.payment_method
    )
    on conflict do nothing;
    v_count := v_count + 1;
  end if;

  if jsonb_typeof(coalesce(v_booking.selected_products, '[]'::jsonb)) = 'array' then
    for v_produto in select * from jsonb_array_elements(v_booking.selected_products)
    loop
      select * into v_prod from public.products where name = (v_produto->>'name') limit 1;

      v_prod_gross := coalesce((v_produto->>'price')::numeric, 0);

      select rate_percent into v_prod_fee_percent
        from public.finance_fee_rates
       where method = coalesce(v_booking.products_payment_method, v_booking.payment_method, 'dinheiro');
      v_prod_fee_percent := coalesce(v_prod_fee_percent, 0);
      v_prod_fee := round(v_prod_gross * v_prod_fee_percent / 100.0, 2);

      if v_prod.id is null or v_prod.cost_price is null then
        insert into public.professional_ledger (
          professional_id, entry_date, kind, booking_id, product_id, description, amount,
          gross_amount, fee_amount, share_percent, payment_method, pending_reason
        ) values (
          v_prof.id, coalesce(v_booking.booking_date, current_date), 'cota_produto', p_booking_id,
          v_prod.id, coalesce(v_produto->>'name', 'Produto'), 0,
          v_prod_gross, v_prod_fee, v_prof.share_percent,
          coalesce(v_booking.products_payment_method, v_booking.payment_method),
          case when v_prod.id is null then 'Produto nao encontrado no catalogo'
               else 'Custo do produto ainda nao cadastrado' end
        )
        on conflict do nothing;
      else
        v_prod_cost := v_prod.cost_price;
        v_prod_base := greatest(v_prod_gross - v_prod_fee - v_prod_cost, 0);

        insert into public.professional_ledger (
          professional_id, entry_date, kind, booking_id, product_id, description, amount,
          gross_amount, fee_amount, cost_amount, base_amount, share_percent, payment_method
        ) values (
          v_prof.id, coalesce(v_booking.booking_date, current_date), 'cota_produto', p_booking_id,
          v_prod.id, v_prod.name, round(v_prod_base * v_prof.share_percent / 100.0, 2),
          v_prod_gross, v_prod_fee, v_prod_cost, v_prod_base, v_prof.share_percent,
          coalesce(v_booking.products_payment_method, v_booking.payment_method)
        )
        on conflict do nothing;
      end if;

      v_count := v_count + 1;
    end loop;
  end if;

  perform public.refresh_cash_due(v_prof.id, coalesce(v_booking.booking_date, current_date));

  return v_count;
end;
$function$;
