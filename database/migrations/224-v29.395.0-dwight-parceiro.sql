-- v29.395.0 — Dwight, barbeiro parceiro (04/12/2026, pedido do Juliano)
--
-- Juliano atende até 16h30 de terça a sexta; o Dwight cobre das 16h30 às 20h (começou em 03/12) e, no
-- sábado, das 12h às 17h. Acordo: 50% de tudo o que ele fizer.
--
-- Decisões do Juliano (04/12, perguntadas uma a uma):
--   * serviço: 50% do VALOR CHEIO do serviço — a taxa da maquininha é da casa. Isso contraria o padrão do
--     módulo (v29.32.0, contrato v2.0 cl. 3.1.1: base = pago menos a taxa), por isso virou opção por pessoa
--     (professionals.service_fee_shared) e não mudança geral;
--   * produto: 50% do lucro (preço − taxa − custo), como o módulo já fazia;
--   * login próprio, limitado (fase seguinte);
--   * agenda aberta até 20h (ter-sex) e 12h–17h no sábado.
--
-- Quem atendeu: cada reserva nasce com o profissional da faixa de horário (professional_schedules). Na
-- sobreposição (sábado 12h–15h, os dois na casa) fica o dono, e o Concluir permite trocar.

alter table public.professionals
  add column if not exists service_fee_shared boolean not null default true;
comment on column public.professionals.service_fee_shared is
  'true = cota do serviço sobre o valor menos a taxa da maquininha (contrato v2.0 cl. 3.1.1); false = sobre o valor cheio (acordo do Dwight, 04/12/2026).';

insert into public.professionals (name, display_name, is_owner, status, share_percent, started_at, service_fee_shared, agenda_color)
select 'Dwight', 'Dwight', false, 'ativo', 50, '2026-12-03', false, '#2f7d6d'
where not exists (select 1 from public.professionals where display_name = 'Dwight');

create table if not exists public.professional_schedules (
  id uuid primary key default gen_random_uuid(),
  professional_id uuid not null references public.professionals(id) on delete cascade,
  weekday smallint not null check (weekday between 0 and 6), -- 0 = domingo (extract(dow))
  start_time time not null,
  end_time time not null check (end_time > start_time),
  created_at timestamptz not null default now()
);
create index if not exists professional_schedules_dia_idx on public.professional_schedules (weekday, start_time);
alter table public.professional_schedules enable row level security;
drop policy if exists professional_schedules_admin on public.professional_schedules;
create policy professional_schedules_admin on public.professional_schedules
  for all to authenticated using (public.is_admin()) with check (public.is_admin());
-- Aviso da Supabase (a partir de 30/10/2026): tabela nova precisa de GRANT explícito.
grant select, insert, update, delete on public.professional_schedules to service_role;
grant select, insert, update, delete on public.professional_schedules to authenticated;

insert into public.professional_schedules (professional_id, weekday, start_time, end_time)
select p.id, d.w, d.ini, d.fim
from public.professionals p
cross join (values
  (2, time '08:30', time '16:30'), (3, time '08:30', time '16:30'), (4, time '08:30', time '16:30'),
  (5, time '08:30', time '16:30'), (6, time '08:30', time '15:00')
) as d(w, ini, fim)
where p.is_owner and p.status = 'ativo'
  and not exists (select 1 from public.professional_schedules s where s.professional_id = p.id);

insert into public.professional_schedules (professional_id, weekday, start_time, end_time)
select p.id, d.w, d.ini, d.fim
from public.professionals p
cross join (values
  (2, time '16:30', time '20:00'), (3, time '16:30', time '20:00'), (4, time '16:30', time '20:00'),
  (5, time '16:30', time '20:00'), (6, time '12:00', time '17:00')
) as d(w, ini, fim)
where p.display_name = 'Dwight'
  and not exists (select 1 from public.professional_schedules s where s.professional_id = p.id);

-- Profissional da faixa: quem tem o horário de início dentro da escala. Dono primeiro (na sobreposição,
-- a reserva é dele até o Concluir dizer outra coisa). Fora de qualquer escala, o dono.
create or replace function public.professional_for_slot(p_date date, p_time time)
returns uuid
language sql
stable
security definer
set search_path to 'public'
as $$
  select coalesce(
    (select p.id
       from public.professional_schedules s
       join public.professionals p on p.id = s.professional_id and p.status = 'ativo'
      where s.weekday = extract(dow from p_date)::int
        and p_time >= s.start_time and p_time < s.end_time
      order by p.is_owner desc, s.start_time
      limit 1),
    (select id from public.professionals where is_owner and status = 'ativo' order by created_at limit 1)
  )
$$;
revoke all on function public.professional_for_slot(date, time) from public;
grant execute on function public.professional_for_slot(date, time) to service_role, authenticated;

-- Reserva nova sem profissional ganha o da faixa. Remarcação: se o profissional era o da faixa antiga
-- (escolha automática), acompanha o horário novo; se alguém escolheu à mão, fica.
create or replace function public.trg_bookings_professional_default()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
begin
  if new.booking_date is null or new.start_time is null then
    return new;
  end if;
  if tg_op = 'INSERT' then
    if new.professional_id is null then
      new.professional_id := public.professional_for_slot(new.booking_date, new.start_time::time);
    end if;
  elsif (new.booking_date is distinct from old.booking_date or new.start_time is distinct from old.start_time)
    and new.professional_id is not distinct from old.professional_id
    and (old.professional_id is null
         or old.professional_id = public.professional_for_slot(old.booking_date, old.start_time::time)) then
    new.professional_id := public.professional_for_slot(new.booking_date, new.start_time::time);
  end if;
  return new;
end;
$$;

drop trigger if exists trg_bookings_professional_default on public.bookings;
create trigger trg_bookings_professional_default
  before insert or update of booking_date, start_time on public.bookings
  for each row execute function public.trg_bookings_professional_default();

-- Cota do serviço: valor cheio quando service_fee_shared = false. Resto idêntico à 117.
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
      coalesce(v_booking.service_name, 'Atendimento'), v_amount,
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

-- Lista enxuta pro "Quem atendeu" do Concluir (a tabela professionals fica fechada: guarda CPF, CNPJ e Pix).
create or replace function public.admin_professionals_light()
returns table(id uuid, display_name text, is_owner boolean)
language plpgsql stable security definer set search_path to 'public' as $$
begin
  if not public.is_admin() then raise exception 'Nao autorizado.' using errcode = '42501'; end if;
  return query select p.id, coalesce(p.display_name, p.name), p.is_owner from public.professionals p
   where p.status = 'ativo' order by p.is_owner desc, p.created_at;
end; $$;
revoke all on function public.admin_professionals_light() from public;
grant execute on function public.admin_professionals_light() to authenticated, service_role;

-- Expediente com o Dwight: até 20h de terça a sexta e até 17h no sábado. Substitui a exceção pontual de 03-05/12
-- (v29.392.0); os valores de terça a sexta são os mesmos dos dias esticados (último início 19h40, término 20h00).
create or replace function public.closing_rule(p_date date, out nominal_close time, out latest_end time)
returns record language sql immutable set search_path to 'public' as $function$
  select
    (case when extract(dow from p_date) = 6 then time '17:00' else time '19:40' end),
    (case when extract(dow from p_date) = 6 then time '17:00' else time '20:00' end);
$function$;

-- Os bloqueios "Sem atendimento depois das 17h" (02/12, até 31/03) eram do Juliano sozinho; o horário agora é do Dwight.
delete from public.schedule_blocks
 where reason = 'Sem atendimento depois das 17h (pedido do Juliano, 02/12/2026)' and block_date >= current_date;

-- Feito à mão em 04/12 (fora da migration, registrado aqui): bookings sem professional_id antes de 03/12 → dono;
-- de 03/12 em diante → professional_for_slot. Os dois últimos de 03/12 (17h30 e 18h30) ficaram com o Dwight e
-- tiveram a cota lançada (record_booking_shares): R$ 25 + R$ 25.
