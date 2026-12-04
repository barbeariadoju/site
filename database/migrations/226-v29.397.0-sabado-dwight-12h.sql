-- v29.397.0: sábado das 12h às 17h quem atende é o Dwight (Juliano, 04/12/2026). Juliano no sábado: 08:30–12:00.
update public.professional_schedules s set end_time = '12:00'
  from public.professionals p where p.id = s.professional_id and p.is_owner and s.weekday = 6;
-- reservas futuras de sábado a partir das 12h que estavam com o dono passam para o profissional da faixa
update public.bookings b set professional_id = public.professional_for_slot(b.booking_date, b.start_time)
  from public.professionals p
 where p.id = b.professional_id and p.is_owner
   and b.booking_date >= current_date and extract(isodow from b.booking_date) = 6 and b.start_time >= '12:00'
   and b.status in ('confirmed','pending');
