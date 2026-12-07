-- 07/12/2026 — SMS de campanha (segunda aberta com o Dwight, 289 clientes).
-- A fila de SMS só aceitava eventos de agendamento; o disparo em massa precisa do tipo 'campaign'.
-- JÁ APLICADO em produção em 07/12/2026 (via SQL direto). Rodar de novo é seguro.
-- No mesmo dia os telefones de customer_profiles foram padronizados para 55+DDD+número;
-- a cópia anterior está em public.bkp_customer_phones_20261207 (sem acesso pela API).

alter table public.sms_queue drop constraint if exists sms_queue_event_type_check;
alter table public.sms_queue add constraint sms_queue_event_type_check check (
  event_type = any (array['booking_confirmed','booking_rescheduled','booking_cancelled','booking_reminder_24h','test','campaign'])
);
