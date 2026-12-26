import { primeiroNome } from './primeiro-nome.ts'
// v29.442.0 — mensagem para quem faltou, convidando a remarcar (pedido do Juliano, 26/12/2026, caso Angelo das 10:40).
// Fonte única do texto e da leitura da resposta; teste em tests/unit/falta-remarcar.spec.js.
// Sem emoji, sem cobrança e sem pergunta numerada. Nunca diz que há vaga sobrando.

const DIAS = ['domingo', 'segunda-feira', 'terça-feira', 'quarta-feira', 'quinta-feira', 'sexta-feira', 'sábado']

// "de hoje", "de ontem" ou "de sábado (26/12)": falta de sábado à tarde só pode ser avisada na segunda.
export const quandoFoi = (dataIso: string, hojeIso: string): string => {
  const d = String(dataIso).slice(0, 10)
  const dias = Math.round((Date.parse(`${hojeIso}T12:00:00Z`) - Date.parse(`${d}T12:00:00Z`)) / 86400000)
  if (dias === 0) return 'de hoje'
  if (dias === 1) return 'de ontem'
  return `de ${DIAS[new Date(`${d}T12:00:00Z`).getUTCDay()]} (${d.slice(8, 10)}/${d.slice(5, 7)})`
}

export const textoFaltaRemarcar = (p: { nome?: string | null; data: string; horario: string; hoje: string; soComPix?: boolean }): string => {
  const nome = primeiroNome(p.nome, '')
  return [
    `Oi${nome ? `, ${nome}` : ''}. Registramos a sua ausência no horário ${quandoFoi(p.data, p.hoje)}, às ${String(p.horario).slice(0, 5)}. Espero que esteja tudo bem com você.`,
    '',
    'Quer remarcar para outro horário? É só me dizer o dia e se prefere de manhã ou à tarde, que eu vejo para você.',
    // 2ª falta em diante, ou cliente que o Juliano colocou no Pix antecipado: a regra já vale, então é dita aqui.
    ...(p.soComPix ? ['', 'Só um detalhe: a sua próxima reserva é confirmada com pagamento antecipado pelo Pix.'] : []),
  ].join('\n')
}

export const ehTextoFaltaRemarcar = (t: string): boolean => /registramos a sua ausência no horário/i.test(String(t || ''))

// Resposta do cliente a essa mensagem. Recebe texto normalizado (minúsculo, sem acento).
//   'nao'  — não quer agora: agradece e encerra
//   'sim'  — quer, mas não disse quando: pergunta o dia
//   'quando' — já disse dia, período ou hora: segue no agendamento com o serviço da falta
//   null   — outra coisa (justificativa, pergunta): fluxo normal
export const respostaFaltaRemarcar = (q: string): 'nao' | 'sim' | 'quando' | null => {
  const t = String(q || '').replace(/[^\x00-\x7f]/g, ' ').replace(/\s+/g, ' ').trim()
  if (!t) return null
  // Caso Angelo (26/12): "consegui cortar agora, não consegui aquela hora". Pode vir já; o "não" é do horário perdido.
  if (/(?<!\b(?:nao|n) )\b(consigo|consegui|posso|da|daria|livre|liberei|liberou)\b[^,.!?;\n]{0,25}\b(agora|daqui a pouco|ja ja|mais tarde)\b(?! (nao|n)[.! ]*$)/.test(t)) return 'quando'
  const quando = /\b(hoje|amanha|segunda|terca|quarta|quinta|sexta|sabado|semana|manha|tarde|noite|dia \d{1,2}|\d{1,2}\/\d{1,2}|\d{1,2}\s*(:\s*\d{2}|h\b|hs\b|hrs?\b|h\d{2}|horas?))/.test(t.replace(/\b(bom dia|boa (tarde|noite))\b/g, ' '))
  const nega = /\b(nao|n|nn) (vou |vai )?(quero|querer|precisa|preciso|precisar)\b|\b(agora|hoje|por enquanto|por hora|no momento) (nao|n)\b|\bdeixa (pra|para) (la|depois|outro dia|proxima)\b|\b(depois|mais (pra|para) frente) (eu |te |a gente )?(vejo|marco|remarco|aviso|falo|chamo|ve|marca)\b/.test(t)
    || /^(oi |ola |bom dia |boa tarde |boa noite )?[,.! ]*(nao|n|nn)[,.! ]*(muito )?(obrigad[oa]|valeu|vlw|obg)?[,.! ]*$/.test(t)
  // "não quero à tarde, prefiro de manhã" e "hoje não, pode ser amanhã?" são pedido, não recusa.
  const pede = /\b(pode ser|prefiro|tem|teria|consegue|quero|queria|gostaria|bora|remarca|remarcar|marca|marcar)\b/.test(t.replace(/\b(nao|n|nn) (vou |vai )?(quero|querer)( remarcar| marcar)?\b/g, ' '))
  if (nega && !(pede && quando)) return 'nao'
  const quer = pede || /\b(sim|claro|aceito|vamos|por favor|pfv|com certeza|podemos|pode)\b/.test(t) || /^(s|ss|ok|1)[.! ]*$/.test(t)
  // "Não consegui ir hoje, desculpa" cita o dia mas não pede nada.
  const soJustifica = /\b(desculp|perdao|foi mal|imprevist|esqueci|(nao|n) (consegui|deu|pude)|passei mal|perdi|dormi)/.test(t) && !quer
  if (soJustifica) return null
  if (quando) {
    // "Esqueci hoje, quero remarcar sim": o "hoje" é da falta. Só conta como dia se sobrar fora da justificativa.
    const semMotivo = t.replace(/\b(desculp\w*|perdao|foi mal|esqueci|(nao|n) (consegui|deu|pude)|passei mal|perdi|dormi|imprevisto)\b[^,.!?;\n]*?\b(hoje|ontem|de manha)\b/g, ' ')
    if (semMotivo === t || respostaTemQuando(semMotivo)) return 'quando'
    return 'sim'
  }
  return quer ? 'sim' : null
}
const respostaTemQuando = (t: string) => /\b(hoje|amanha|segunda|terca|quarta|quinta|sexta|sabado|semana|manha|tarde|noite|dia \d{1,2}|\d{1,2}\/\d{1,2}|\d{1,2}\s*(:|h))/.test(t)
