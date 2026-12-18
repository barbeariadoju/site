-- v29.429.0 (Juliano, 18/12/2026): "para sabado amanhã permita agendamento a partir das 8hs".
-- A abertura 08:30 era fixa em cinco funções. Agora abertura_do_dia(data) responde: 08:30, ou a hora da tabela no dia marcado.
create table if not exists public.aberturas_especiais (
  dia date primary key,
  abre time not null check (abre between time '08:00' and time '12:00'),
  motivo text,
  created_at timestamptz not null default now()
);
alter table public.aberturas_especiais enable row level security;
revoke all on public.aberturas_especiais from anon, authenticated;
grant select, insert, update, delete on public.aberturas_especiais to service_role;

create or replace function public.abertura_do_dia(p_date date) returns time
language sql stable security definer set search_path to 'public' as $$
  select coalesce((select a.abre from public.aberturas_especiais a where a.dia = p_date), time '08:30')
$$;

create or replace function public.aberturas_especiais_futuras() returns table(dia date, abre time)
language sql stable security definer set search_path to 'public' as $$
  select a.dia, a.abre from public.aberturas_especiais a
   where a.dia >= timezone('America/Sao_Paulo', now())::date order by a.dia
$$;
revoke all on function public.aberturas_especiais_futuras() from public, anon, authenticated;
grant execute on function public.aberturas_especiais_futuras() to service_role;

-- Troca só o literal dentro das funções vigentes; para tudo se alguma não tiver exatamente uma ocorrência.
do $do$
declare r record; v_def text; v_data text; n integer;
begin
  for r in select * from (values ('encaixes_possiveis','p_date'),('sabado_compacto_ok','p_date'),('get_available_slots_excluding','p_date'),
                                 ('encaixe_ajuste_slots','p_date'),('encaixe_ajuste_vizinho_ok','b.booking_date')) t(nome, arg) loop
    select pg_get_functiondef(p.oid) into strict v_def from pg_proc p where p.pronamespace='public'::regnamespace and p.proname=r.nome;
    n := (length(v_def) - length(replace(v_def, 'time ''08:30''', ''))) / length('time ''08:30''');
    if n <> 1 then raise exception '% tem % ocorrências', r.nome, n; end if;
    execute replace(v_def, 'time ''08:30''', 'public.abertura_do_dia(' || r.arg || ')');
  end loop;
end $do$;

-- Escala do Dwight no sábado começa às 08:00 (quem decide o que se oferece continua sendo abertura_do_dia).
update public.professional_schedules set start_time = '08:00' where weekday = 6 and start_time = '08:30';

insert into public.aberturas_especiais(dia, abre, motivo) values ('2026-12-19', '08:00', 'Sábado com o Dwight a partir das 8h (pedido do Juliano, 18/12)')
on conflict (dia) do update set abre = excluded.abre, motivo = excluded.motivo;
