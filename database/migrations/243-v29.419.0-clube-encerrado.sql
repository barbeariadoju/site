-- 243 — v29.419.0 — Clube do Ju ENCERRADO (decisão do Juliano, 15/12/2026).
-- Motivo: a MEI da barbearia vai ser encerrada e a conta do PagBank passa do CNPJ para o CPF. O Clube
-- cobrava pelo PagBank (cartão recorrente e link) e o contrato cita o CNPJ. Desde o lançamento (01/10)
-- houve 1 assinatura, desistida no prazo e estornada. 0 assinantes ativos e 0 na lista de espera.
-- Nada é apagado: assinaturas, cobranças, contratos e o log do PagBank ficam como histórico.
update public.club_settings
   set vendas_abertas = false, anuncio_ativo = false, vagas_geral = 0, vagas_cativa = 0, updated_at = now();
update public.club_plans set active = false where active;
-- O ciclo (renovação, cobrança e anúncio) rodava a cada 10 min. Sem assinante, não tem o que rodar.
select cron.unschedule('bdj-clube-ciclo') where exists (select 1 from cron.job where jobname = 'bdj-clube-ciclo');
