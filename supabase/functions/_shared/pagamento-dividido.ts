// v29.411.0 — pagamento dividido (caso Pedro, 12/12/2026: 3 luzes, um pagou no Pix, um no crédito, um em dinheiro).
// Regra única do servidor: as partes têm que fechar, ao centavo, com o que se cobrou no dia. Uma divisão que não
// fecha viraria diferença na auditoria da semana, e sem ninguém saber de onde veio.

export type Parte = { method: string; amount: number }

const FORMAS = new Set(['pix', 'debito', 'credito', 'dinheiro'])
const cent = (v: unknown) => Math.round(Number(v || 0) * 100)
const reais = (c: number) => `R$ ${(c / 100).toFixed(2).replace('.', ',')}`

export const lerPartes = (raw: unknown): { partes: Parte[]; erro: string } => {
  if (!Array.isArray(raw) || raw.length < 2 || raw.length > 10) return { partes: [], erro: 'A divisão precisa de 2 a 10 partes.' }
  const partes: Parte[] = []
  for (const p of raw) {
    const method = String(p?.method || '').trim()
    const c = cent(p?.amount)
    if (!FORMAS.has(method)) return { partes: [], erro: 'Escolha Pix, débito, crédito ou dinheiro em cada parte.' }
    if (!Number.isFinite(c) || c <= 0) return { partes: [], erro: 'Cada parte da divisão precisa ter um valor.' }
    partes.push({ method, amount: c / 100 })
  }
  return { partes, erro: '' }
}

/** A forma com a maior soma: vai em payment_method, para quem lê só aquela coluna. */
export const formaPrincipal = (partes: Parte[]) => {
  const soma = new Map<string, number>()
  for (const p of partes) soma.set(p.method, (soma.get(p.method) || 0) + cent(p.amount))
  return [...soma].sort((a, b) => b[1] - a[1])[0]?.[0] || ''
}

/** O que se cobrou no dia: serviço líquido − prêmio + produtos + crédito − sinal já pago. */
// deno-lint-ignore no-explicit-any
export const totalCobrado = (b: any) => {
  const servico = Math.max(0, cent(b?.service_price) - cent(b?.loyalty_discount))
  const sinal = b?.prepay_confirmed_at ? cent(b?.prepay_amount) : 0
  return Math.max(0, servico + cent(b?.products_price) + cent(b?.credit_amount) - sinal) / 100
}

/** '' quando a divisão fecha com o atendimento; senão, o motivo em português. */
// deno-lint-ignore no-explicit-any
export const erroDaDivisao = (partes: Parte[], b: any) => {
  if (b?.courtesy) return 'Cortesia não tem pagamento para dividir.'
  if (b?.gift_card_id) return 'Atendimento com vale-presente não aceita pagamento dividido.'
  if (b?.prepay_confirmed_at && cent(b?.prepay_amount) <= 0) return 'Este atendimento já foi pago antecipado no Pix.'
  const soma = partes.reduce((a, p) => a + cent(p.amount), 0)
  const total = cent(totalCobrado(b))
  return soma === total ? '' : `A divisão soma ${reais(soma)}, mas o total a cobrar é ${reais(total)}.`
}

/**
 * Duração gravada quando o grupo passa de 240 min (3 luzes = 300). Concluído: nunca além do tempo que passou de
 * verdade, senão três amigos atendidos juntos ao meio-dia "ocupariam" a agenda até as 17h. Nunca vira o dia.
 */
export const duracaoDoGrupo = (soma: number, atual: number, inicio: string, concluido: boolean, decorridos: number) => {
  if (soma <= 240) return soma
  const [h, m] = String(inicio || '00:00').split(':').map(Number)
  const ateMeiaNoite = 24 * 60 - 1 - (h * 60 + (m || 0))
  const real = concluido && Number.isFinite(decorridos) ? Math.max(atual, Math.min(soma, Math.floor(decorridos))) : soma
  return Math.max(10, Math.min(real, 600, ateMeiaNoite))
}
