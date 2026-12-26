// v29.443.0 — "consigo cortar agora?" (caso Angelo, 26/12/2026). Texto do convite e leitura da resposta.
// Teste em tests/unit/vem-agora.spec.js. As funções de leitura recebem texto normalizado (minúsculo, sem acento).

// Nunca diz que a agenda está vazia: só que dá para vir.
export const textoVemAgora = (nome: string, hora: string, servico: string): string =>
  `Consigo sim${nome ? `, ${nome}` : ''}. Pode vir agora: deixo reservado às ${hora} para ${servico}. Posso confirmar?\n\nSe precisar de mais alguns minutos, me diga em quanto tempo você chega.`

const min = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5))
const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`

// Resposta ao convite: a hora a reservar, ou null quando não foi um aceite. `agora` em minutos do dia.
export const horaDoAceiteAgora = (q: string, oferecida: string, agora: number): string | null => {
  const t = String(q || '').replace(/[^\x00-\x7f]/g, ' ').replace(/\s+/g, ' ').trim()
  const proximo5 = (m: number) => Math.ceil(m / 5) * 5
  const base = Math.max(min(oferecida), proximo5(agora))
  if (!t) return /👍|🤝|👌/u.test(q) ? hhmm(base) : null
  if (/\b(nao|n|nn|amanha|segunda|terca|quarta|quinta|sexta|sabado|domingo|outro (dia|horario)|mais tarde|depois|a tarde|a noite)\b/.test(t)) return null
  const demora = t.match(/\b(\d{1,2})\s*(min|mins|minutos?|minutinhos?|m)\b/)
  const falada = demora ? Number(demora[1]) : /\bmeia hora\b/.test(t) ? 30 : /\b(uns|em|daqui) dez minut/.test(t) ? 10 : /\b(uns|em|daqui) quinze minut/.test(t) ? 15 : /\b(uns|em|daqui) vinte minut/.test(t) ? 20 : null
  if (falada !== null) return falada <= 60 ? hhmm(Math.max(base, proximo5(agora + falada))) : null
  const hora = t.match(/\b(\d{1,2})\s*(?::|h)\s*(\d{2})?\b/)
  if (hora) return hhmm(Number(hora[1]) * 60 + Number(hora[2] || 0)) === oferecida.slice(0, 5) ? hhmm(base) : null
  if (/\?\s*$/.test(t)) return null
  return /\b(sim|s|ss|pode|podemos|ok|okay|blz|beleza|fechado|fechou|combinado|confirm\w*|bora|isso|quero|claro|certo|perfeito|show|top|vou|indo|a caminho|saindo|chego|chegando)\b/.test(t) ? hhmm(base) : null
}
