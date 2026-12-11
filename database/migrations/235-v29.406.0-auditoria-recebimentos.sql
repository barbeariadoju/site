-- v29.406.0 — Auditoria semanal dos recebimentos (pedido do Juliano, 11/12/2026).
-- Toda semana, de segunda a sábado, o que foi CONCLUÍDO na agenda é conferido contra o que entrou de fato:
--   débito e crédito → extrato da maquininha (PagBank);  Pix → extrato da conta do Pix (PicPay);
--   dinheiro → contagem do caixa feita pelo Juliano.
-- Ele sobe os PDFs dos extratos na conversa com o Claude, que confere linha a linha e dá o veredito.
-- Os extratos NUNCA entram neste repositório (ele é público): ficam só na pasta local da auditoria.
--
-- auditoria_recebimentos(início, fim) devolve o ESPERADO, com a mesma conta do cupom (_shared/comprovante.ts):
--   total = (cortesia ? 0 : max(0, serviço + produtos − prêmio de fidelidade − desconto manual)) + crédito pago antecipado
--   sinal confirmado por Pix sai do total do dia e entra no Pix do dia em que foi confirmado;
--   caixinha fica fora do faturamento, mas cai no extrato do meio em que foi paga — vem separada.
-- auditoria_semanal guarda cada semana conferida (memória da auditoria): esperado, extratos, caixa, diferenças, veredito.

create or replace function public.auditoria_recebimentos(p_inicio date, p_fim date)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
with b as (
  select bk.*,
         coalesce(bk.service_price,0) as sv,
         coalesce(bk.products_price,0) as pv,
         case when coalesce(bk.loyalty_discount,0) > 0 then least(bk.loyalty_discount, coalesce(bk.service_price,0))
              when lower(coalesce(bk.payment_method,'')) = 'fidelidade' then coalesce(bk.service_price,0)
              else 0 end as premio,
         coalesce((select sum(u.covered_value) from club_usage u where u.booking_id = bk.id and u.status <> 'cancelled'),0) as clube_coberto,
         p.name as profissional
    from bookings bk
    left join professionals p on p.id = bk.professional_id
   where bk.status = 'completed' and bk.booking_date between p_inicio and p_fim
),
c as (
  select b.*,
         least(greatest(coalesce(discount_amount,0),0), greatest(sv - premio,0)) as desc_manual,
         greatest(coalesce(credit_amount,0),0) as credito,
         case when prepay_confirmed_at is not null then greatest(coalesce(prepay_amount,0),0) else 0 end as sinal_bruto
    from b
),
t as (
  select c.*,
         case when coalesce(courtesy,false) then 0
              else greatest(0, sv + pv - premio - desc_manual - clube_coberto - case when gift_card_id is not null then sv else 0 end) end
         + credito as total
    from c
),
linhas as (
  -- uma linha por (atendimento, meio): produto pago em outro meio vira linha própria; o sinal já recebido sai do restante
  select t.id, t.booking_date, t.start_time, t.customer_name, t.service_name, t.profissional,
         lower(coalesce(nullif(t.payment_method,''),'sem_meio')) as meio,
         greatest(0, t.total - least(t.sinal_bruto, t.total)
                  - case when t.products_payment_method is not null and t.products_payment_method <> t.payment_method then least(t.pv, t.total) else 0 end) as valor,
         coalesce(t.tip_amount,0) as caixinha
    from t
  union all
  select t.id, t.booking_date, t.start_time, t.customer_name, 'Produtos', t.profissional,
         lower(t.products_payment_method), least(t.pv, t.total), 0
    from t
   where t.products_payment_method is not null and t.products_payment_method <> t.payment_method and t.pv > 0
),
sinais as (
  select bk.id, (bk.prepay_confirmed_at at time zone 'America/Sao_Paulo')::date as dia, bk.customer_name, bk.prepay_amount as valor, bk.booking_date
    from bookings bk
   where bk.prepay_confirmed_at is not null and coalesce(bk.prepay_amount,0) > 0
     and (bk.prepay_confirmed_at at time zone 'America/Sao_Paulo')::date between p_inicio and p_fim
),
clube as (
  select cc.id, (cc.paid_at at time zone 'America/Sao_Paulo')::date as dia, s.name, cc.amount as valor, cc.method
    from club_charges cc join club_subscriptions s on s.id = cc.subscription_id
   where cc.paid_at is not null and (cc.paid_at at time zone 'America/Sao_Paulo')::date between p_inicio and p_fim
),
vales as (
  select g.id, (g.paid_at at time zone 'America/Sao_Paulo')::date as dia, g.buyer_name, g.amount_cents/100.0 as valor
    from gift_cards g
   where g.paid_at is not null and (g.paid_at at time zone 'America/Sao_Paulo')::date between p_inicio and p_fim
),
caixa_parceiro as (
  select h.handover_date, h.expected_amount, h.received_amount, h.confirmed_at, p.name
    from cash_handovers h left join professionals p on p.id = h.professional_id
   where h.handover_date between p_inicio and p_fim
)
select jsonb_build_object(
  'periodo', jsonb_build_object('inicio', p_inicio, 'fim', p_fim),
  'atendimentos_concluidos', (select count(*) from t),
  'por_meio', coalesce((select jsonb_object_agg(meio, x) from (
      select meio, jsonb_build_object('esperado', round(sum(valor),2), 'caixinha', round(sum(caixinha),2),
                                      'no_extrato', round(sum(valor)+sum(caixinha),2), 'lancamentos', count(*) filter (where valor > 0 or caixinha > 0)) x
        from linhas group by meio) m), '{}'::jsonb),
  'sinais_pix', jsonb_build_object('total', coalesce((select round(sum(valor),2) from sinais),0),
                                   'itens', coalesce((select jsonb_agg(to_jsonb(s) order by s.dia) from sinais s),'[]'::jsonb)),
  'clube', jsonb_build_object('total', coalesce((select round(sum(valor),2) from clube),0),
                              'itens', coalesce((select jsonb_agg(to_jsonb(k) order by k.dia) from clube k),'[]'::jsonb)),
  'vales_presente', jsonb_build_object('total', coalesce((select round(sum(valor),2) from vales),0),
                                       'itens', coalesce((select jsonb_agg(to_jsonb(v) order by v.dia) from vales v),'[]'::jsonb)),
  'caixa_do_parceiro', coalesce((select jsonb_agg(to_jsonb(h) order by h.handover_date) from caixa_parceiro h),'[]'::jsonb),
  'por_dia', coalesce((select jsonb_agg(d order by d->>'dia') from (
      select jsonb_build_object('dia', booking_date, 'meios', jsonb_object_agg(meio, v)) d from (
        select booking_date, meio, round(sum(valor)+sum(caixinha),2) v from linhas group by 1,2) q group by booking_date) z), '[]'::jsonb),
  'itens', coalesce((select jsonb_agg(jsonb_build_object('dia', booking_date, 'hora', to_char(start_time,'HH24:MI'), 'cliente', customer_name,
                     'servico', service_name, 'profissional', profissional, 'meio', meio, 'valor', round(valor,2), 'caixinha', caixinha)
                     order by booking_date, start_time) from linhas where valor > 0 or caixinha > 0), '[]'::jsonb)
);
$$;

revoke all on function public.auditoria_recebimentos(date, date) from public, anon, authenticated;
grant execute on function public.auditoria_recebimentos(date, date) to service_role;

create table if not exists public.auditoria_semanal (
  semana_inicio date primary key,           -- sempre uma segunda-feira
  semana_fim date not null,                 -- o sábado da mesma semana
  esperado jsonb not null default '{}'::jsonb,       -- foto do auditoria_recebimentos no dia da conferência
  extrato_maquininha jsonb,                 -- débito/crédito lidos do PDF (bruto, por dia)
  extrato_pix jsonb,                        -- Pix recebidos lidos do PDF (por dia)
  dinheiro_contado numeric(10,2),           -- contagem do caixa feita pelo Juliano
  diferencas jsonb,                         -- o que não bateu, item por item
  veredito text check (veredito in ('bateu','diferenca','pendente')),
  notas text,
  conferida_em timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint auditoria_semana_segunda check (extract(isodow from semana_inicio) = 1)
);
alter table public.auditoria_semanal enable row level security;
create policy auditoria_semanal_admin_read on public.auditoria_semanal for select to authenticated using (public.is_admin());
grant select, insert, update, delete on public.auditoria_semanal to service_role;
grant select on public.auditoria_semanal to authenticated;
