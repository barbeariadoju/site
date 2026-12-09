-- v29.404.0 (09/12/2026) — caso Felipe (08/12, 08h19): cliente da casa (3 atendimentos concluídos) marcou pela JuIA e
-- recebeu a cobrança de sinal de 50% porque os dois últimos horários dele (26 e 27/11) foram desmarcados com 15-17 h de
-- antecedência. O Juliano devolveu o sinal e explicou ao cliente: "isto é pra quem não é cliente, marca e desmarca".
-- Regra que fica: o sinal automático por DOIS CANCELAMENTOS não vale para quem já foi atendido aqui pelo menos uma vez.
-- Falta (no_show) continua contando para todos, e o sinal fixo (lista manual do Juliano) continua valendo sempre.

create or replace function public.sinal_cancelamentos_ativo(p_phone text)
 returns boolean
 language sql
 stable security definer
 set search_path to 'public'
as $function$
  select public.sinal_fixo_ativo(p_phone)
      or coalesce((
        select count(*) = 2
           and bool_and(e.tipo <> 'atendido')
           and (
             bool_or(e.tipo = 'falta')
             or not exists (
               select 1 from public.bookings b
               where public.phone_match_key(b.customer_phone) = public.phone_match_key(p_phone)
                 and b.status = 'completed'
             )
           )
        from public.sinal_cancelamentos_eventos(p_phone) e
      ), false)
$function$;
