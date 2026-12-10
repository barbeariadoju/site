-- v29.405.0 — Troca de escala num dia comum (pedido do Juliano, 10/12/2026): "todos os atendimentos que surgirem a
-- partir de 12:00 é de hoje excepcionalmente é do Dwight". O dias_extras (v29.403.0) só cobre dia fechado aberto
-- inteiro; aqui é parte de um dia que já abre. `escala_excecoes` diz quem atende numa faixa de um dia específico e
-- tem prioridade sobre a escala semanal. Tabela vazia = nada muda.
create table if not exists public.escala_excecoes (
  id bigint generated always as identity primary key,
  dia date not null,
  professional_id uuid not null references public.professionals(id),
  start_time time not null,
  end_time time not null check (end_time > start_time),
  motivo text,
  created_at timestamptz not null default now()
);
create index if not exists escala_excecoes_dia_idx on public.escala_excecoes (dia);
alter table public.escala_excecoes enable row level security;
revoke all on public.escala_excecoes from anon, authenticated;
grant select, insert, update, delete on public.escala_excecoes to service_role;
grant select on public.escala_excecoes to authenticated;
drop policy if exists escala_excecoes_admin_read on public.escala_excecoes;
create policy escala_excecoes_admin_read on public.escala_excecoes for select to authenticated using (public.is_admin());

-- Para a JuIA: exceções de hoje em diante, com o dono marcado (o Juliano atende ou não naquela faixa).
create or replace function public.escala_excecoes_futuras()
returns table(dia date, start_time time, end_time time, is_owner boolean, nome text)
language sql stable security definer set search_path to 'public' as $$
  select e.dia, e.start_time, e.end_time, p.is_owner, coalesce(p.display_name, p.name)
    from public.escala_excecoes e join public.professionals p on p.id = e.professional_id
   where e.dia >= timezone('America/Sao_Paulo', now())::date
   order by e.dia, e.start_time
$$;
revoke all on function public.escala_excecoes_futuras() from public;
grant execute on function public.escala_excecoes_futuras() to service_role, authenticated;

-- Ordem: dia extra inteiro > exceção do dia > escala semanal > dono.
create or replace function public.professional_for_slot(p_date date, p_time time)
returns uuid language sql stable security definer set search_path to 'public' as $$
  select coalesce(
    (select e.professional_id from public.dias_extras e join public.professionals p on p.id = e.professional_id and p.status = 'ativo'
      where e.dia = p_date),
    (select x.professional_id from public.escala_excecoes x join public.professionals p on p.id = x.professional_id and p.status = 'ativo'
      where x.dia = p_date and p_time >= x.start_time and p_time < x.end_time
      order by x.created_at desc limit 1),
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

-- Quinta 10/12: o Juliano sai ao meio-dia; das 12h em diante é o Dwight.
insert into public.escala_excecoes (dia, professional_id, start_time, end_time, motivo)
select '2026-12-10', p.id, '12:00', '20:00', 'Juliano sai ao meio-dia; tarde com o Dwight (pedido do Juliano, 10/12)'
  from public.professionals p where p.name = 'Dwight'
   and not exists (select 1 from public.escala_excecoes x where x.dia = '2026-12-10' and x.start_time = '12:00');

-- Horário de hoje que já existia das 12h em diante e estava com o Juliano passa para o Dwight.
update public.bookings b set professional_id = p.id
  from public.professionals p, public.professionals o
 where p.name = 'Dwight' and o.is_owner and b.professional_id = o.id
   and b.booking_date = '2026-12-10' and b.start_time >= '12:00' and b.status in ('confirmed','pending');
