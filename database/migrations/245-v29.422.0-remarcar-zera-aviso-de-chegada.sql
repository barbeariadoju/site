-- v29.422.0 (16/12/2026) — Remarcar zera também o aviso de chegada (rota do Maps).
--
-- Caso Vytor (16/12): horário de 15/12 às 16h30 (Dwight). O aviso de chegada saiu às 15h55 do dia 15
-- e marcou arrival_route_sent_at. O cliente atrasou, pediu para remarcar e o horário foi para 16/12
-- às 17h10. No dia 16 o aviso de chegada NÃO saiu: a whatsapp-arrival-route só pega agendamento com
-- arrival_route_sent_at nulo, e a marca era da data antiga.
--
-- O pedido de confirmação ("1 confirmo / 2 remarcar / 3 cancelar") também não saiu, e esse é de
-- propósito (v29.198.1): remarcado a menos de 36 h do horário já nasce confirmado, porque o horário
-- acabou de ser combinado com o cliente.
--
-- Correção no mesmo gatilho da v29.198.1: mudou data ou hora e o agendamento segue vivo, zera
-- arrival_route_sent_at junto com os campos de confirmação. A janela de 25-35 min e o piso/teto de
-- horaPermitida continuam decidindo se o aviso sai.

create or replace function public.bookings_reset_confirmation_on_reschedule()
 returns trigger
 language plpgsql
 set search_path to 'public'
as $function$
declare
  v_start timestamp;
  v_now   timestamp := timezone('America/Sao_Paulo', now());
begin
  if (new.booking_date is distinct from old.booking_date or new.start_time is distinct from old.start_time)
     and new.status in ('pending', 'confirmed') then
    new.rescheduled_at := now();
    new.confirmation_requested_at := null;
    new.confirmation_fallback_sent_at := null;
    new.arrival_route_sent_at := null;
    v_start := new.booking_date::timestamp + new.start_time::time;
    new.confirmed_at := case when v_start <= v_now + interval '36 hours' then now() else null end;
  end if;
  return new;
end $function$;

-- Reparo: agendamento futuro remarcado DEPOIS de ter recebido o aviso da data antiga.
update public.bookings
   set arrival_route_sent_at = null
 where status in ('pending', 'confirmed')
   and arrival_route_sent_at is not null
   and rescheduled_at is not null
   and arrival_route_sent_at < rescheduled_at
   and (booking_date::timestamp + start_time) > timezone('America/Sao_Paulo', now());
