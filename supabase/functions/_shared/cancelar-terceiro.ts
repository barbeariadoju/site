// v29.448.0 — caso Kelvin (31/12/2026, 09h18): "você consegue cancelar o do Nicolas hoje?" ouviu duas vezes "não há horário
// reservado neste número, então não precisa cancelar nada". O horário era de outra pessoa, marcado em outro telefone.
// Pedido do Juliano: pedir o número em que está o agendamento. Teste em tests/unit/cancelar-terceiro.spec.js.
// As funções recebem texto normalizado (minúsculo, sem acento).

export type Terceiro = { nome: string; de: 'do' | 'da' | 'de' }

// Palavras que vêm depois de "do/da" e não são nome de gente.
const NAO_E_NOME = new Set(('dia hoje amanha ontem manha tarde noite semana mes ano proximo proxima outro outra mesmo mesma meu minha nosso nossa seu sua ' +
  'segunda terca quarta quinta sexta sabado domingo horario hora horas agendamento agenda reserva atendimento servico marcacao ' +
  'corte cabelo barba sobrancelha pezinho lavagem platinado luzes pigmentacao relaxamento alisamento combo barbearia salao ' +
  'juliano dwight senhor senhora gente pessoa pessoal cliente numero telefone whatsapp whats site link lembrete lista espera ' +
  'primeiro segundo ultimo ultima uma um dois duas inicio fim final meio que qual feriado natal viagem trabalho').split(' '))
const PARENTE = 'filho|filha|irmao|irma|pai|mae|marido|esposo|esposa|mulher|namorado|namorada|noivo|noiva|amigo|amiga|primo|prima|sobrinho|sobrinha|neto|neta|avo|tio|tia|cunhado|cunhada|enteado|enteada|sogro|sogra|colega|menino|menina'
const nomeValido = (n?: string): n is string => Boolean(n && n.length >= 3 && !NAO_E_NOME.has(n) && !new RegExp(`^(${PARENTE})$`).test(n))

// Quem pede para cancelar o horário de OUTRA pessoa. null = não é isso. nome '' = outra pessoa, sem o nome.
export const terceiroDoCancelamento = (q: string): Terceiro | null => {
  const t = String(q || '')
  if (!/\b(cancel(a|ar|e|ei|amos|em)|desmarc(a|ar|ou|amos)|desmarque)\b/.test(t)) return null
  if (/\bnao\b[^.!?]{0,20}\b(cancel|desmarc)|\bse\b[^.!?]{0,20}\bcancelar\b/.test(t)) return null
  // "cancelar o do Nicolas", "desmarcar o corte do meu irmão Nicolas"
  const re = new RegExp(`\\b(?:cancel|desmarc|desmarqu)\\w*\\b[^.!?\\n]{0,45}?\\b(do|da)\\s+(?:(?:meu|minha)\\s+(?:${PARENTE})\\s+|(?:o|a)\\s+)?([a-z]+)`, 'g')
  for (const m of t.matchAll(re)) if (nomeValido(m[2])) return { nome: m[2], de: m[1] as 'do' | 'da' }
  // "o Nicolas pediu pra mim cancelar", "o Nicolas não vai conseguir"
  const p = t.match(/\b(o|a)\s+([a-z]+)\s+(?:me\s+)?(?:pediu|mandou|falou|disse|nao (?:vai|pode|consegue|conseguiu|vem))\b/)
  if (p && nomeValido(p[2])) return { nome: p[2], de: p[1] === 'a' ? 'da' : 'do' }
  if (new RegExp(`\\b(do meu|da minha) (${PARENTE})\\b|\\b(horario|corte|cabelo|barba|agendamento|reserva|o|a) (dele|dela)\\b`).test(t)) return { nome: '', de: 'de' }
  return null
}

const chaveDoNome = (s: string) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  .replace(/[^a-z]/g, '').replace(/ph/g, 'f').replace(/h/g, '').replace(/y/g, 'i').replace(/k/g, 'c').replace(/w/g, 'v').replace(/z/g, 's').replace(/(.)\1+/g, '$1')
const umaLetra = (a: string, b: string): boolean => {
  if (Math.abs(a.length - b.length) > 1) return false
  let i = 0
  while (i < a.length && i < b.length && a[i] === b[i]) i++
  const ra = a.slice(i), rb = b.slice(i)
  if (/^[ao]$/.test(ra) && /^[ao]$/.test(rb)) return false // Roberta não é Roberto
  return ra.slice(1) === rb.slice(1) || ra.slice(1) === rb || ra === rb.slice(1)
}
// "Nicolas" (áudio transcrito) é o "Nícholas Moreira" da reserva; "Maria" não é "Mario".
export const mesmoNome = (dito: string, daReserva: string): boolean => {
  const d = chaveDoNome(dito)
  if (d.length < 3) return false
  return String(daReserva || '').split(/\s+/).map(chaveDoNome).some((n) => n.length >= 3 && (n === d || (d.length >= 6 && n.length >= 6 && umaLetra(d, n))))
}

// Telefone escrito na resposta: com DDD, com 55, ou só o número (vale o DDD 11, de Bragança).
export const telefoneInformado = (texto: string): string => {
  const m = String(texto || '').match(/(?:\+?\d[\d\s().-]{6,}\d)/g) || []
  for (const x of m) {
    const d = x.replace(/\D/g, '').replace(/^0+/, '')
    if ((d.length === 12 || d.length === 13) && d.startsWith('55')) return d
    if (d.length === 10 || d.length === 11) return `55${d}`
    if (d.length === 8 || (d.length === 9 && d.startsWith('9'))) return `5511${d}`
  }
  return ''
}

export const naoSabeONumero = (q: string): boolean =>
  /\bnao (sei|tenho|lembro|estou com|to com|consigo|acho)\b|\bsem o numero\b|\b(nao )?faco ideia\b/.test(String(q || ''))

// Contato compartilhado pelo WhatsApp vira texto: "[contato] Nicolas 5511999999999".
export const contatoParaTexto = (msg: any): string => {
  const c = msg?.contactMessage || msg?.contactsArrayMessage?.contacts?.[0]
  if (!c) return ''
  const v = String(c.vcard || '')
  const fone = (v.match(/waid=(\d{10,15})/i)?.[1] || v.match(/^(?:item\d+\.)?TEL[^:\n]*:(.+)$/im)?.[1] || '').replace(/\D/g, '')
  return fone ? `[contato] ${String(c.displayName || '').replace(/\d/g, '').trim()} ${fone}`.replace(/\s+/g, ' ') : ''
}
