-- v29.414.0 (12/12/2026) — pedido do Juliano: sábado até as 18h (antes 17h30 no banco e 17h no texto público).
-- closing_rule é a fonte única do fechamento. No sábado início e término seguem iguais (o sábado compacto usa o nominal como borda).
create or replace function public.closing_rule(p_date date, out nominal_close time, out latest_end time)
returns record language sql stable set search_path to 'public' as $function$
  select coalesce(e.nominal_close, case when extract(dow from p_date) = 6 then time '18:00' else time '20:10' end),
         coalesce(e.latest_end,    case when extract(dow from p_date) = 6 then time '18:00' else time '20:30' end)
    from (select 1) x left join public.dias_extras e on e.dia = p_date;
$function$;
update public.professional_schedules set end_time = time '18:00' where weekday = 6 and end_time = time '17:30';
