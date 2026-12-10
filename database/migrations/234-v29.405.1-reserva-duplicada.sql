-- v29.405.1 — Reserva gravada duas vezes (achado na revisão da JuIA de 10/12/2026): o cliente de sexta 11/12 às 9h
-- tinha DUAS reservas idênticas, criadas a 20 milésimos uma da outra em 08/12 (toque duplo; nenhuma veio do WhatsApp),
-- e recebeu o lembrete em dobro. A checagem de horário livre roda antes de gravar, então duas chamadas simultâneas
-- passam juntas. Agora o banco recusa a segunda: mesmo telefone (8 últimos dígitos), mesmo dia e mesmo início, com a
-- reserva ativa. Encaixe de outra pessoa no mesmo horário continua possível (telefone diferente).

-- A cópia (a gravada por último) sai. Reserva confirmada apagada não vai para cancelamentos_arquivados (só falta e
-- cancelamento em cima da hora vão), então não conta contra o cliente.
delete from public.bookings
 where id = 'b915441a-c73c-4776-847d-b932f12c6e1b'
   and exists (select 1 from public.bookings o where o.id = '6eb56e4d-709b-49ce-a488-5ac7ffcadbbd' and o.status = 'confirmed');

create unique index if not exists bookings_sem_duplicata_ativa
  on public.bookings (booking_date, start_time, right(regexp_replace(customer_phone, '\D', '', 'g'), 8))
  where status in ('pending', 'confirmed') and customer_phone is not null;
