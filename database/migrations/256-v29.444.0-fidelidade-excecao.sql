-- v29.444.0 — exceção na fidelidade (Juliano, 26/12/2026): o programa segue encerrado para todos (migration 244), menos para
-- quem estiver em loyalty_excecoes. Quem entra na lista é decidido por ele, um a um, direto no banco.
create table if not exists public.loyalty_excecoes (
  customer_id uuid primary key references public.customer_profiles(id) on delete cascade,
  motivo text,
  created_at timestamptz not null default now()
);
alter table public.loyalty_excecoes enable row level security;
revoke all on public.loyalty_excecoes from anon, authenticated;
grant select, insert, update, delete on public.loyalty_excecoes to service_role;

create or replace function public.loyalty_excecao(p_customer_id uuid)
returns boolean language sql stable security definer set search_path to 'public'
as $$ select exists (select 1 from public.loyalty_excecoes e where e.customer_id = p_customer_id) $$;
revoke all on function public.loyalty_excecao(uuid) from public, anon, authenticated;
grant execute on function public.loyalty_excecao(uuid) to service_role;

do $m$
declare d text; n text;
begin
  d := pg_get_functiondef('public.v21_sync_loyalty_on_completed_booking()'::regprocedure);
  if position('loyalty_excecao' in d) = 0 then
    n := replace(d, 'and now() < public.loyalty_fim_do_acumulo()',
      'and (now() < public.loyalty_fim_do_acumulo() or public.loyalty_excecao(public.v27_customer_for_booking(new)))');
    if n = d then raise exception 'trecho do gatilho não encontrado'; end if;
    execute n;
  end if;
  d := pg_get_functiondef('public.get_customer_commercial_context(text)'::regprocedure);
  if position('loyalty_excecao' in d) = 0 then
    n := replace(d, '''points'',coalesce(l.points,0),', '''points'',coalesce(l.points,0),''fidelidade_excecao'',public.loyalty_excecao(c.id),');
    if n = d then raise exception 'trecho do contexto não encontrado'; end if;
    execute n;
  end if;
end $m$;
