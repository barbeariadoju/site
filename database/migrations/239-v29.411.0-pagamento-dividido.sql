-- v29.411.0 — pagamento dividido entre várias formas no mesmo atendimento.
-- Caso Pedro (12/12/2026): ele e 2 amigos, 3 luzes; um pagou no Pix, um no crédito, um em dinheiro. O Concluir só
-- aceitava uma forma. E o Editar com "Luzes" x3 nem gravava: 300 min batiam no limite de 240 de duration_minutes.
--
-- payment_split = [{"method":"pix","amount":120}, ...], null quando é uma forma só. A soma é o que se cobrou no dia
-- (serviço líquido + produtos + crédito − sinal); quem confere é o admin-booking-status. payment_method continua
-- preenchido com a forma de maior valor, para quem lê só aquela coluna.

alter table public.bookings add column if not exists payment_split jsonb;
alter table public.bookings drop constraint if exists bookings_payment_split_check;
alter table public.bookings add constraint bookings_payment_split_check
  check (payment_split is null or (jsonb_typeof(payment_split) = 'array' and jsonb_array_length(payment_split) between 2 and 10));
comment on column public.bookings.payment_split is
  'Pagamento dividido: [{method, amount}]. Null = uma forma só (payment_method). v29.411.0';

alter table public.bookings drop constraint if exists bookings_duration_minutes_check;
alter table public.bookings add constraint bookings_duration_minutes_check
  check (duration_minutes = 0 or duration_minutes between 10 and 600);

-- Taxa média da divisão, pesada pelo valor de cada parte. Null quando não há divisão.
create or replace function public.payment_split_rate(p_split jsonb)
returns numeric language sql stable set search_path to 'public' as $$
  select sum((x->>'amount')::numeric * coalesce(r.rate_percent, 0)) / nullif(sum((x->>'amount')::numeric), 0)
    from jsonb_array_elements(p_split) x
    left join finance_fee_rates r on r.method = x->>'method'
$$;
revoke all on function public.payment_split_rate(jsonb) from public, anon, authenticated;
grant execute on function public.payment_split_rate(jsonb) to service_role;

-- As funções abaixo são grandes e mudam em um ponto só: troca o trecho na definição viva e PARA se não achar.
do $mig$
declare
  r record; d text; n text;
begin
  for r in select * from (values
    ('auditoria_recebimentos',
     E'as caixinha\n    from t\n  union all',
     E'as caixinha\n    from t\n   where t.payment_split is null\n  union all\n  select t.id, t.booking_date, t.start_time, t.completed_at, t.customer_name, t.service_name || '' (pagamento dividido)'', t.profissional,\n         lower(s.x->>''method''), (s.x->>''amount'')::numeric,\n         case when s.ord = 1 then coalesce(t.tip_amount,0) else 0 end\n    from t cross join lateral jsonb_array_elements(t.payment_split) with ordinality s(x, ord)\n   where t.payment_split is not null and not coalesce(t.courtesy,false)\n  union all'),
    ('refresh_cash_due',
     'case when b.payment_method = ''dinheiro'' then',
     'case when b.payment_split is not null then (select coalesce(sum((x->>''amount'')::numeric), 0) from jsonb_array_elements(b.payment_split) x where x->>''method'' = ''dinheiro'')
                when b.payment_method = ''dinheiro'' then'),
    ('refresh_cash_due',
     'case when coalesce(b.products_payment_method, b.payment_method) = ''dinheiro''',
     'case when b.payment_split is null and coalesce(b.products_payment_method, b.payment_method) = ''dinheiro'''),
    ('record_booking_shares',
     'v_fee_percent := coalesce(v_fee_percent, 0);',
     'v_fee_percent := coalesce(public.payment_split_rate(v_booking.payment_split), v_fee_percent, 0);'),
    ('record_booking_shares',
     'v_prod_fee_percent := coalesce(v_prod_fee_percent, 0);',
     'v_prod_fee_percent := coalesce(public.payment_split_rate(v_booking.payment_split), v_prod_fee_percent, 0);'),
    ('bookings_comprovante_corrigido', 'new.selected_products, new.payment_method,', 'new.selected_products, new.payment_method, new.payment_split,'),
    ('bookings_comprovante_corrigido', 'old.selected_products, old.payment_method,', 'old.selected_products, old.payment_method, old.payment_split,'),
    ('partner_my_bookings', '''[]''::jsonb), b.payment_method,', '''[]''::jsonb), case when b.payment_split is not null then ''dividido'' else b.payment_method end,')
  ) v(fn, de, para) loop
    select pg_get_functiondef(p.oid) into d from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = r.fn;
    if position(r.para in d) > 0 then continue; end if;
    n := replace(d, r.de, r.para);
    if n = d then raise exception 'trecho não encontrado em %', r.fn; end if;
    execute n;
  end loop;
end $mig$;
