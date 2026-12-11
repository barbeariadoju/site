-- v29.406.1 — Auditoria dos recebimentos cruzada com a câmera (pedido do Juliano, 11/12/2026: "tente cruzar os dados com
-- a hora da câmera também pra gente ser assertivo").
-- A câmera nova (camera_state_log, desde 09/12/2026) lê a cadeira a cada ~30 s: occupied + quantas pessoas. A leitura
-- isolada pisca muito; em blocos de 15 min ela é confiável (10/12: o Carlos gravado às 08:00 aparece como movimento às
-- 12h30, o Gustavo gravado às 17:00 aparece entre 13h15 e 14h30).
-- O que este cruzamento entrega:
--   * a HORA REAL de cada atendimento = a hora do Concluir (completed_at). É ela que casa com a hora da venda no extrato
--     da maquininha e do Pix; a hora da agenda não serve (atendimento de balcão às vezes cai num horário qualquer).
--   * blocos de cadeira ocupada SEM atendimento registrado perto → possível atendimento não lançado (o furo que o
--     dinheiro esconde).
--   * atendimentos concluídos sem movimento na câmera → lançamento suspeito (ou câmera desligada).

-- 1) auditoria_recebimentos passa a trazer a hora do Concluir em cada item.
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
  select t.id, t.booking_date, t.start_time, t.completed_at, t.customer_name, t.service_name, t.profissional,
         lower(coalesce(nullif(t.payment_method,''),'sem_meio')) as meio,
         greatest(0, t.total - least(t.sinal_bruto, t.total)
                  - case when t.products_payment_method is not null and t.products_payment_method <> t.payment_method then least(t.pv, t.total) else 0 end) as valor,
         coalesce(t.tip_amount,0) as caixinha
    from t
  union all
  select t.id, t.booking_date, t.start_time, t.completed_at, t.customer_name, 'Produtos', t.profissional,
         lower(t.products_payment_method), least(t.pv, t.total), 0
    from t
   where t.products_payment_method is not null and t.products_payment_method <> t.payment_method and t.pv > 0
),
sinais as (
  select bk.id, (bk.prepay_confirmed_at at time zone 'America/Sao_Paulo')::date as dia,
         to_char(bk.prepay_confirmed_at at time zone 'America/Sao_Paulo','HH24:MI') as hora,
         bk.customer_name, bk.prepay_amount as valor, bk.booking_date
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
  'itens', coalesce((select jsonb_agg(jsonb_build_object('dia', booking_date, 'hora_agenda', to_char(start_time,'HH24:MI'),
                     'hora_concluir', to_char(completed_at at time zone 'America/Sao_Paulo','HH24:MI'), 'cliente', customer_name,
                     'servico', service_name, 'profissional', profissional, 'meio', meio, 'valor', round(valor,2), 'caixinha', caixinha)
                     order by booking_date, coalesce(completed_at, booking_date + start_time)) from linhas where valor > 0 or caixinha > 0), '[]'::jsonb)
);
$$;

revoke all on function public.auditoria_recebimentos(date, date) from public, anon, authenticated;
grant execute on function public.auditoria_recebimentos(date, date) to service_role;

-- 2) auditoria_camera: blocos de 15 min com a cadeira em uso × atendimentos concluídos.
--    Bloco "em uso" = 25%+ das leituras com occupied e alguém além do barbeiro (max people >= 2).
--    Um atendimento "cobre" os blocos entre (Concluir − duração − 15 min) e o Concluir; sem Concluir, o horário da agenda.
create or replace function public.auditoria_camera(p_inicio date, p_fim date)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
with leit as (
  select date_bin('15 min', at at time zone 'America/Sao_Paulo', timestamp '2026-01-01') as bloco, occupied, people
    from camera_state_log
   where (at at time zone 'America/Sao_Paulo')::date between p_inicio and p_fim
),
blocos as (
  select bloco, round(100.0*avg(case when occupied then 1 else 0 end)) as pct, max(people) as max_pess, count(*) as n
    from leit group by bloco
),
dias_com_camera as (select distinct bloco::date as dia from blocos),
atend as (
  select bk.id, bk.booking_date, bk.start_time, bk.customer_name, bk.service_name, bk.payment_method,
         (select name from professionals p where p.id = bk.professional_id) as profissional,
         to_char(bk.completed_at at time zone 'America/Sao_Paulo','HH24:MI') as hora_concluir,
         coalesce((bk.completed_at at time zone 'America/Sao_Paulo') - make_interval(mins => coalesce(bk.duration_minutes,40) + 15),
                  bk.booking_date + bk.start_time) as ini,
         coalesce((bk.completed_at at time zone 'America/Sao_Paulo'), bk.booking_date + coalesce(bk.end_time, bk.start_time + interval '40 min')) as fim
    from bookings bk
   where bk.status = 'completed' and bk.booking_date in (select dia from dias_com_camera)
),
uso as (
  select b.*, exists (select 1 from atend a where b.bloco + interval '15 min' > a.ini and b.bloco <= a.fim) as coberto
    from blocos b where b.pct >= 25 and b.max_pess >= 2
),
-- blocos em uso sem atendimento, juntando os vizinhos numa janela só
sem_reg as (
  select bloco, pct, max_pess,
         bloco - make_interval(mins => 15 * (row_number() over (order by bloco))::int) as grp
    from uso where not coberto
),
janelas as (
  select min(bloco) as de, max(bloco) + interval '15 min' as ate, round(avg(pct)) as pct_medio, max(max_pess) as max_pess, count(*) as blocos
    from sem_reg group by grp
)
select jsonb_build_object(
  'periodo', jsonb_build_object('inicio', p_inicio, 'fim', p_fim),
  'dias_com_camera', coalesce((select jsonb_agg(dia order by dia) from dias_com_camera), '[]'::jsonb),
  'cadeira_em_uso_sem_atendimento', coalesce((select jsonb_agg(jsonb_build_object(
        'dia', de::date, 'de', to_char(de,'HH24:MI'), 'ate', to_char(ate,'HH24:MI'), 'pct_medio', pct_medio, 'max_pessoas', max_pess)
        order by de) from janelas), '[]'::jsonb),
  'atendimentos_sem_movimento', coalesce((select jsonb_agg(jsonb_build_object(
        'dia', a.booking_date, 'hora_agenda', to_char(a.start_time,'HH24:MI'), 'hora_concluir', a.hora_concluir,
        'cliente', a.customer_name, 'servico', a.service_name, 'meio', a.payment_method, 'profissional', a.profissional)
        order by a.ini) from atend a
        where not exists (select 1 from blocos b where b.bloco + interval '15 min' > a.ini and b.bloco <= a.fim and b.pct >= 20)), '[]'::jsonb),
  'linha_do_tempo', coalesce((select jsonb_agg(jsonb_build_object('bloco', to_char(bloco,'DD HH24:MI'), 'pct', pct, 'max_pessoas', max_pess)
        order by bloco) from blocos where pct >= 25 and max_pess >= 2), '[]'::jsonb)
);
$$;

revoke all on function public.auditoria_camera(date, date) from public, anon, authenticated;
grant execute on function public.auditoria_camera(date, date) to service_role;

-- 3) ajustes de caixa informados pelo Juliano (o que entrou na agenda como dinheiro e não está no caixa, retiradas…)
alter table public.auditoria_semanal add column if not exists ajustes_caixa jsonb;
alter table public.auditoria_semanal add column if not exists camera jsonb;
