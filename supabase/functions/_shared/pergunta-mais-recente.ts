// v29.386.0 — caso Matheus (01/12/2026, 09h23). A pesquisa de satisfação do comprovante de 28/11
// estava sem resposta. Hoje ele pediu à JuIA o sábado 12/12 às 08:30; a JuIA perguntou "É corte ou
// corte + barba? 1 — Corte / 2 — Corte + barba / 3 — Só a barba" e ele respondeu "1". O webhook
// achou que a pesquisa era a pergunta mais recente — porque a regra da v29.90.0 só olhava se o
// cliente tinha escrito algo depois da pesquisa *há mais de 90 s*, e a conversa inteira de hoje
// durou 48 s — e mandou "Que ótimo saber disso!" + link de avaliação. O horário não foi reservado.
//
// A pergunta mais recente é a que saiu por último, de quem quer que seja. Se a JuIA perguntou
// alguma coisa DEPOIS que a pesquisa saiu, o número é dela — por mais rápida que tenha sido a
// conversa. A janela de 90 s continua valendo só para o caso da v29.90.0 (caso Walter: pergunta
// velha da JuIA, pesquisa nova, cliente responde a pesquisa).

/** A pesquisa leva a resposta só quando é mais nova que a pergunta aberta da JuIA. */
export function pesquisaEhMaisRecente(opts: {
  /** quando a pesquisa saiu (ISO) */
  pesquisaEnviadaEm: string | null | undefined
  /** quando a JuIA fez a última pergunta (ms) — NaN se não há registro */
  perguntaJuiaEmMs: number
  /** mensagens do cliente entre a pesquisa e 90 s atrás */
  mensagensClienteDepoisDaPesquisa: number
}): boolean {
  const enviadaMs = Date.parse(String(opts.pesquisaEnviadaEm || ''))
  if (!Number.isFinite(enviadaMs)) return false
  if (Number.isFinite(opts.perguntaJuiaEmMs) && opts.perguntaJuiaEmMs > enviadaMs) return false
  return opts.mensagensClienteDepoisDaPesquisa === 0
}
