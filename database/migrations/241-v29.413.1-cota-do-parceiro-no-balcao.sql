-- v29.413.1 — a cota do parceiro só nascia no admin-booking-status (Concluir). O Balcão grava a reserva já concluída
-- direto por RPC e nunca gerava a cota (2 lançamentos em 07 e 09/12/2026). Gatilho adiado para o fim da transação:
-- pega a reserva com tudo gravado. record_booking_shares é idempotente. Erro aqui não derruba o registro da venda.
create or replace function public.trg_cota_parceiro_no_insert()
returns trigger language plpgsql security definer set search_path = public as $fn$
begin
  perform public.record_booking_shares(new.id);
  return null;
exception when others then
  raise warning 'cota do parceiro nao gravada (reserva %): %', new.id, sqlerrm;
  return null;
end $fn$;
revoke all on function public.trg_cota_parceiro_no_insert() from public, anon, authenticated;
drop trigger if exists trg_bookings_cota_parceiro_insert on public.bookings;
create constraint trigger trg_bookings_cota_parceiro_insert
  after insert on public.bookings deferrable initially deferred
  for each row when (new.status = 'completed' and new.professional_id is not null)
  execute function public.trg_cota_parceiro_no_insert();
