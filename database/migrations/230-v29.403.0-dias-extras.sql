-- v29.403.0 — Dia aberto fora da escala (pedido do Juliano, 05/12/2026): "libera agendamento pro Dwight na próxima
-- segunda e terça... segunda das 8:30 até no máximo que termine às 20h e terça das 8:30 até no máximo que termine às
-- 17h, porque é feriado na nossa cidade". Até aqui domingo/segunda estavam fechados no código (extract(dow) in (0,1))
-- em ~15 funções, sem tabela. Agora `dias_extras` abre um dia avulso, com fechamento próprio e o profissional do dia
-- inteiro. Dia comum continua exatamente como era: a tabela vazia não muda nada.
create table if not exists public.dias_extras (
  dia date primary key,
  professional_id uuid references public.professionals(id),
  nominal_close time not null,
  latest_end time not null,
  motivo text,
  created_at timestamptz not null default now()
);
alter table public.dias_extras enable row level security;
revoke all on public.dias_extras from anon, authenticated;
grant select, insert, update, delete on public.dias_extras to service_role;
grant select on public.dias_extras to authenticated;
drop policy if exists dias_extras_admin_read on public.dias_extras;
create policy dias_extras_admin_read on public.dias_extras for select to authenticated using (public.is_admin());

-- O dia atende? Terça a sábado sempre; domingo/segunda só se estiver em dias_extras.
create or replace function public.dia_atende(p_date date)
returns boolean language sql stable security definer set search_path to 'public' as $$
  select extract(dow from p_date) not in (0, 1) or exists (select 1 from public.dias_extras e where e.dia = p_date)
$$;
grant execute on function public.dia_atende(date) to anon, authenticated, service_role;

-- Lista pública (site, reagendamento, painel, JuIA): só as datas de hoje em diante.
create or replace function public.dias_abertos_extra()
returns table(dia date, nominal_close time, latest_end time) language sql stable security definer set search_path to 'public' as $$
  select e.dia, e.nominal_close, e.latest_end from public.dias_extras e
   where e.dia >= timezone('America/Sao_Paulo', now())::date order by e.dia
$$;
grant execute on function public.dias_abertos_extra() to anon, authenticated, service_role;

-- Fechamento: o dia extra manda; o resto segue a regra de sempre. Deixa de ser IMMUTABLE porque lê tabela.
create or replace function public.closing_rule(p_date date, out nominal_close time, out latest_end time)
returns record language sql stable set search_path to 'public' as $$
  select coalesce(e.nominal_close, case when extract(dow from p_date) = 6 then time '17:00' else time '19:40' end),
         coalesce(e.latest_end,    case when extract(dow from p_date) = 6 then time '17:00' else time '20:00' end)
    from (select 1) x left join public.dias_extras e on e.dia = p_date;
$$;

-- Profissional: no dia extra com profissional definido, é ele o dia inteiro.
create or replace function public.professional_for_slot(p_date date, p_time time)
returns uuid language sql stable security definer set search_path to 'public' as $$
  select coalesce(
    (select e.professional_id from public.dias_extras e join public.professionals p on p.id = e.professional_id and p.status = 'ativo'
      where e.dia = p_date),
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

-- Troca o "domingo/segunda fechado" fixo por dia_atende() em todas as funções que o usam. Mesmo texto, só a guarda.
do $$
declare f record; d text; n text;
begin
  for f in
    select p.oid, p.proname from pg_proc p join pg_namespace s on s.oid = p.pronamespace
     where s.nspname = 'public' and p.prokind = 'f'
       and p.proname in ('get_available_slots_excluding','encaixes_possiveis','create_public_booking_v15',
         'customer_reschedule_booking_v25','phone_reschedule_booking','admin_create_booking','admin_reschedule_booking',
         'extended_close_slot_ok','camera_walkin_guard','expediente_lembrete_abrir','expediente_fechar_automatico',
         'expediente_abrir_pela_camera','senha_digital_criar')
  loop
    d := pg_get_functiondef(f.oid);
    n := regexp_replace(d, 'extract\(dow from ([a-z_]+)\) in \(0, ?1\)', 'not public.dia_atende(\1)', 'g');
    if n = d then raise notice 'sem guarda de domingo/segunda: %', f.proname; else execute n; end if;
  end loop;
end $$;

-- Segunda 07/12 (até 20h) e terça 08/12, feriado da padroeira (até 17h): os dois com o Dwight.
insert into public.dias_extras (dia, professional_id, nominal_close, latest_end, motivo)
select v.dia, p.id, v.nc, v.le, v.motivo
  from (values ('2026-12-07'::date, time '19:40', time '20:00', 'Segunda aberta com o Dwight (pedido do Juliano, 05/12)'),
               ('2026-12-08'::date, time '17:00', time '17:00', 'Feriado da padroeira aberto com o Dwight até 17h (pedido do Juliano, 05/12)')) v(dia, nc, le, motivo)
  join public.professionals p on p.name = 'Dwight'
on conflict (dia) do update set professional_id = excluded.professional_id, nominal_close = excluded.nominal_close,
  latest_end = excluded.latest_end, motivo = excluded.motivo;
