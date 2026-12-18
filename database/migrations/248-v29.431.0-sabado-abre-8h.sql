-- v29.431.0 (Juliano, 18/12/2026): todos os sábados abrem às 8h. Terça a sexta segue 8h30.
create or replace function public.abertura_do_dia(p_date date) returns time
language sql stable security definer set search_path to 'public' as $$
  select coalesce((select a.abre from public.aberturas_especiais a where a.dia = p_date),
                  case when extract(dow from p_date) = 6 then time '08:00' else time '08:30' end)
$$;
delete from public.aberturas_especiais where dia = '2026-12-19' and abre = '08:00'; -- virou a regra
