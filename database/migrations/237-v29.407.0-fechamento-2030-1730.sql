-- v29.407.0 (11/12/2026) — pedido do Juliano: o último serviço do Dwight pode terminar às 20h30 de terça a sexta
-- e às 17h30 no sábado ("assim cabe mais alguns agendamentos, melhora pra todo mundo").
--
-- closing_rule é a fonte única do fechamento: agenda do site, JuIA, remarcação, encaixe, câmera e senha digital
-- leem daqui. Mantém o desenho de sempre:
--   ter-sex: nominal_close (último INÍCIO) = 20h10, latest_end (último TÉRMINO) = 20h30 — os mesmos 20 min de
--            folga de antes (19h40 / 20h00);
--   sábado:  os dois iguais (17h30), como já era (17h00 / 17h00), porque o sábado compacto usa o nominal como borda.
-- Dia extra (dias_extras) continua mandando no próprio fechamento.

create or replace function public.closing_rule(p_date date, out nominal_close time, out latest_end time)
 returns record
 language sql
 stable
 set search_path to 'public'
as $function$
  select coalesce(e.nominal_close, case when extract(dow from p_date) = 6 then time '17:30' else time '20:10' end),
         coalesce(e.latest_end,    case when extract(dow from p_date) = 6 then time '17:30' else time '20:30' end)
    from (select 1) x left join public.dias_extras e on e.dia = p_date;
$function$;

-- A escala do Dwight decide quem atende pelo horário de início (p_time < end_time): estende junto.
update public.professional_schedules s
   set end_time = case when s.weekday = 6 then time '17:30' else time '20:30' end
  from public.professionals p
 where p.id = s.professional_id and p.name = 'Dwight'
   and ((s.weekday = 6 and s.end_time = time '17:00') or (s.weekday between 2 and 5 and s.end_time = time '20:00'));
