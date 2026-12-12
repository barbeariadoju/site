-- v29.412.1 — o dinheiro a entregar do parceiro soma só atendimento CONCLUÍDO. A função não olhava o status: um
-- atendimento concluído em dinheiro e depois cancelado continuava cobrado dele (visto em 12/12/2026: 240 em vez de 120).
do $mig$
declare d text; n text;
begin
  select pg_get_functiondef('public.refresh_cash_due'::regproc) into d;
  if position('b.status = ''completed''' in d) > 0 then return; end if;
  n := replace(d, 'and coalesce(b.courtesy, false) = false', 'and b.status = ''completed'' and coalesce(b.courtesy, false) = false');
  if n = d then raise exception 'trecho não encontrado em refresh_cash_due'; end if;
  execute n;
end $mig$;
