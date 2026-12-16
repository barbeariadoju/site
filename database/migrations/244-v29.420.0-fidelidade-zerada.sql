-- v29.420.0 — Fidelidade zerada para todos (Juliano, 16/12/2026: "exclua os pontos de todos os clientes,
-- a promoção acabou agora em dezembro, daqui pra frente sem pontos de fidelidade").
-- Substitui a regra de 27/10 (v29.309.0: quem tinha pontos completava até 31/03/2027).
-- Nada é apagado: cópia de saldos e prêmios abertos em tabelas de backup, e cada conta zerada ganha um
-- evento 'adjustment' com o saldo que tinha. Para desfazer, as tabelas _bkp_20261216 têm tudo.

create table if not exists public.loyalty_accounts_bkp_20261216 as
  select a.*, now() as backup_at from public.loyalty_accounts a;
create table if not exists public.loyalty_rewards_bkp_20261216 as
  select r.*, now() as backup_at from public.loyalty_rewards r where r.status in ('available','reserved');
alter table public.loyalty_accounts_bkp_20261216 enable row level security;
alter table public.loyalty_rewards_bkp_20261216 enable row level security;
revoke all on public.loyalty_accounts_bkp_20261216 from anon, authenticated;
revoke all on public.loyalty_rewards_bkp_20261216 from anon, authenticated;
grant select on public.loyalty_accounts_bkp_20261216 to service_role;
grant select on public.loyalty_rewards_bkp_20261216 to service_role;

-- fim do acúmulo passa a ser hoje: o gatilho de conclusão não credita mais nada
create or replace function public.loyalty_fim_do_acumulo()
 returns timestamp with time zone language sql immutable
as $$ select timestamptz '2026-12-16 00:00:00-03' $$;

insert into public.loyalty_events (customer_id, event_type, points_delta, description)
select customer_id, 'adjustment', -points,
       'Fidelidade encerrada em 16/12/2026 (pedido do Juliano): saldo de '||points||' ponto(s) zerado'
  from public.loyalty_accounts where points > 0;

update public.loyalty_rewards set status = 'expired', updated_at = now()
 where status in ('available','reserved');

update public.loyalty_accounts set points = 0, rewards_available = 0, updated_at = now()
 where points <> 0 or rewards_available <> 0;

-- aviso de prêmio e expiração não têm mais o que fazer
select cron.unschedule('bdj-loyalty-rewards-notify') where exists (select 1 from cron.job where jobname='bdj-loyalty-rewards-notify');
select cron.unschedule('bdj-loyalty-rewards-expire') where exists (select 1 from cron.job where jobname='bdj-loyalty-rewards-expire');
