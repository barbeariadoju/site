// v29.195.1 (16/09/2026) — Leitura da resposta ao pedido de confirmação de presença
// ("1 confirmo / 2 remarcar / 3 cancelar") — caso Sr. Magno, 16/09 15h09.
//
// Ele respondeu: "1.  Mas qto o cabelo so  vou cortar nao vou pintar  depilacao nas orelhas e
// depilacao nasal  ok podemos fazer". Isto é: CONFIRMO, e tirem a Pigmentação. O webhook lia
// "cancelar" antes de "confirmar", e o regex de cancelamento casava o "nao vou" de "nao vou
// pintar" — resultado: horário de amanhã cancelado, oferta de outro horário com a Pigmentação
// dentro, e "não encontrei nenhum agendamento" quando ele reclamou. O Juliano assumiu na mão.
//
// Regras, em ordem:
//   1. Número na frente decide ("1.", "1 -", "2 por favor", "3"): 1 confirma, 2 remarca, 3 cancela.
//   2. Sem número: remarcar antes de cancelar (regra da v28.59.0), cancelar só quando a negação
//      é sobre VIR ("não vou poder", "não posso") — negação sobre um SERVIÇO ("não vou pintar",
//      "sem barba", "só vou cortar") nunca cancela.
//   3. `servicosNegados` diz quais partes do serviço reservado o cliente tirou na mesma frase:
//      cada negação (não/sem/nem) vale para o PRIMEIRO serviço citado depois dela — "não vou
//      pintar depilação nas orelhas e nasal ok" tira só a Pigmentação. "Só vou cortar" / "só o
//      corte" tira tudo que não é corte.
// Texto de entrada sempre normalizado (sem acento, minúsculo), como o webhook entrega.

export type AcaoConfirmacao = 'confirm' | 'reschedule' | 'decline' | null

const normalize = (s = '') => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()

export const numeroNaFrente = (t: string): '1' | '2' | '3' | null => {
  const m = t.trim().match(/^([123])\1*(?:[\s!.,)\-:;]|$)/)
  return m ? (m[1] as '1' | '2' | '3') : null
}

// Palavras que identificam cada família de serviço dentro da frase do cliente.
const CHAVES: Array<[RegExp, RegExp]> = [
  [/pigmenta.*capilar|tintura/, /\bpint|\btint|\bpigment|\btingir/],
  [/pigmenta.*barba/, /pigment[a-z]* (de |da )?barba/],
  [/pigmenta.*sobrancelha/, /pigment[a-z]* (de |da )?sobrancelha/],
  [/barba|barboterapia/, /\bbarb/],
  [/sobrancelha/, /\bsobrancelh/],
  [/nasal|nariz/, /\bnasal|\bnariz/],
  [/orelha/, /\borelha/],
  [/lavagem/, /\blavag/],
  [/hidrata|reconstru/, /\bhidrat|\breconstru/],
  [/alisamento|relaxamento/, /\balis|\brelax/],
  [/luzes|platinado|nevou/, /\bluzes|\bplatin|\bnevou/],
  [/pezinho/, /\bpezinho/],
  [/corte|cabelo/, /\bcort|\bcabelo/],
]

const chaveDe = (parteNormalizada: string): RegExp | null => {
  const par = CHAVES.find(([re]) => re.test(parteNormalizada))
  return par ? par[1] : null
}

// v29.234.0 (caso Luiz, 24/09/2026, 10h04): "1 - mas só vou fazer a barba", com Corte + Barboterapia
// reservados, levou "Confirmado!" sem ajuste — o "só" só era lido para o corte. Agora "só / somente /
// apenas (vou) (fazer) (a/o) X" vale para qualquer família: devolve a chave do X ou null.
const chaveDoSo = (t: string): RegExp | null => {
  const m = t.match(/\b(?:so|somente|apenas)\s+(?:vou\s+|quero\s+|vai\s+ser\s+)?(?:fazer\s+|cortar\s+)?(?:a\s+|o\s+|as\s+|os\s+)?([a-z]+(?:\s+[a-z]+)?)/)
  if (!m) return null
  const alvo = m[1]
  if (/^(cortar|corte|cabelo)\b/.test(alvo) || /^(cortar)$/.test(alvo)) return CHAVES.find(([re]) => re.test('corte'))![1]
  const par = CHAVES.find(([, kw]) => kw.test(alvo))
  return par ? par[1] : null
}

// Negação sobre serviço (não sobre vir): "nao vou pintar", "sem barba", "so vou cortar".
export const negacaoDeServico = (normalizedReply: string): boolean => {
  const t = normalizedReply
  if (chaveDoSo(t)) return true
  const re = /\b(nao|sem|nem)\b/g
  let m: RegExpExecArray | null
  while ((m = re.exec(t))) {
    const depois = t.slice(m.index + m[0].length, m.index + m[0].length + 45)
    if (/\b(vou|posso|consigo|vai dar|da|poderei|pode) (poder |conseguir |ir |vir |comparecer |chegar |estar |dar )?\b(ir|vir|comparecer|chegar|estar|dar)?\b/.test(depois) && !/\b(vou|quero|precisa|precisar|vai|faz|fazer)\s+(fazer\s+|a\s+|o\s+|as\s+|os\s+)?[a-z]{0,12}(pint|tint|pigment|tingir|barb|sobrancelh|depila|nasal|nariz|orelha|lavag|hidrat|alis|relax|luzes|platin|nevou|pezinho|cort|cabelo)/.test(depois)) {
      // "nao vou (poder vir)" — é sobre vir; segue procurando outra negação
      if (/\b(poder|conseguir|ir|vir|comparecer|chegar|estar)\b|\bposso\b|\bconsigo\b|\bvai dar\b|\bda\b/.test(depois.slice(0, 22))) continue
    }
    if (CHAVES.some(([, kw]) => kw.test(depois.slice(0, 45)))) return true
  }
  return false
}

// v29.274.11 — caso Tony (05/10/2026, 14h58). Áudio transcrito: "amanhã eu vou aí viu, que não caiu
// ainda o pagamento, amanhã eu vou pagar as contas ainda, aí eu passo aí cortar aí, falou? É nóis".
// Era CONFIRMAÇÃO (o horário era amanhã), mas qualquer "não" na frase cancelava: o "não caiu o
// pagamento" liberou o horário e a JuIA ofereceu outro dia. O Juliano refez na mão.
// Agora: (a) "vou aí / passo aí / estarei aí / tô indo / pode contar" sem negação na frente confirma,
// a não ser que a frase peça cancelamento com todas as letras; (b) "não" solto só cancela em resposta
// curta — em frase longa, cancelar exige negação sobre VIR ("não vou poder", "não consigo ir"...).
// Na dúvida devolve null e a mensagem desce pra JuIA, que pergunta em vez de cancelar.
const PRESENCA = /\b(?:vou\s+(?:sim|ai|la|estar\s+ai|passar\s+ai|aparecer|comparecer)|irei|estarei\s+(?:ai|la)|passo\s+(?:ai|la)|apareco\s+(?:ai|la)|(?:to|tou|estou)\s+indo|pode\s+(?:contar|me\s+esperar))\b/g
const CANCELA = /cancel|desmarc|infelizmente|nao\s+vou\s+(?:mais|poder|conseguir|dar|ir|vir|ai|la|comparecer)|nao\s+posso|nao\s+consigo|nao\s+vai\s+(?:dar|rolar)|nao\s+da\s+(?:pra|para)|nao\s+estarei|nao\s+irei/

export const presencaPositiva = (t: string): boolean => {
  for (const m of t.matchAll(PRESENCA)) {
    const antes = t.slice(Math.max(0, (m.index ?? 0) - 12), m.index)
    if (!/\b(nao|nem)\b/.test(antes)) return true
  }
  return false
}

// v29.437.0 — caso do áudio de 22/12/2026 (12h33): "Fiquei na dúvida, porque a gente ia colocar dia 24 e agora tá
// confirmando pra amanhã. Eu não sei se deu certo a mudança" levou "Confirmado! Te esperamos amanhã às 08:30" — o
// "certo" de "deu certo" contava como aceite. Quem duvida se a mudança foi feita não confirma presença: devolve null e a
// JuIA responde qual horário está na agenda.
export const duvidaDeMudanca = (t: string): boolean =>
  /\b(nao sei|sera que|fiquei na duvida|estou na duvida|to na duvida|tou na duvida)\b.{0,160}\b(mudanca|mudou|mudaram|trocou|troca|deu certo)\b/.test(t) ||
  /\bdeu certo (a|essa|aquela) (mudanca|troca|remarcacao)\b/.test(t) ||
  /\ba gente (ia|tinha) (colocar|colocado|marcar|marcado|passar|passado|mudar|mudado|deixar|deixado)\b/.test(t) ||
  /\bnao (era|tinha ficado|ficou|ia ser) (pra |para |no )?(dia \d|segunda|terca|quarta|quinta|sexta|sabado|amanha|hoje)/.test(t)

// `dia` = quando é o horário reservado. "Vou amanhã" sobre horário de HOJE não é confirmação.
export const lerRespostaConfirmacao = (normalizedReply: string, dia?: 'hoje' | 'amanha'): AcaoConfirmacao => {
  // v29.445.0 — caso Tadeu (28/12/2026, 10h08): "BOM DIA" e "1" na sequência chegam juntos; o cumprimento na frente
  // escondia o número e ele recebeu o 1/2/3 de novo, sem ficar confirmado.
  const t = normalizedReply.trim().replace(/^(?:(?:oi+|ola|opa|bom di+a+|boa tarde|boa noite|tudo bem)[\s!.,?]+)+(?=\S)/, '')
  const n = numeroNaFrente(t)
  if (n === '1') return 'confirm'
  if (n === '2') return 'reschedule'
  if (n === '3') return 'decline'
  if (duvidaDeMudanca(t)) return null
  // v29.336.0 — caso Vanessa (03/11/2026): "O cabelo está curto ainda" respondendo ao lembrete levou o 1/2/3 de novo.
  // Cabelo curto / esperar crescer é não vir no horário marcado: segue como remarcar (e o "vou ver" seguinte libera).
  if (/\b(cabelo|barba)\b.{0,25}\b(esta|ta)\b.{0,10}\bcurt[oa]\b|\b(ainda )?(esta|ta) curt[oa]\b|esperar (um pouco )?(mais )?(o cabelo |a barba )?crescer/.test(t)) return 'reschedule'
  if (/remarc|reagend|\bmudar\b|\btrocar\b|\btransferir\b|\badiantar\b|\bpassar (pra|para)\b|outro\s+horari|outro\s+dia/.test(t)) return 'reschedule'
  const cancelaExplicito = CANCELA.test(t)
  if (!cancelaExplicito && presencaPositiva(t)) {
    const outroDia = (dia === 'hoje' && /\bamanha\b/.test(t)) || (dia === 'amanha' && /\bhoje\b/.test(t) && !/\bamanha\b/.test(t))
    return outroDia ? null : 'confirm'
  }
  if (!negacaoDeServico(t) && (cancelaExplicito || (/\bnao\b/.test(t) && t.length <= 30))) return 'decline'
  if (/\bsim\b|confirmo|confirmado|\bpode ser\b|\bcerto\b|^ok$/.test(t)) return 'confirm'
  // v29.294.0 — caso Juliano (cliente, 20/10/2026, 08h28): ao "seu horário é hoje às 09:00, até já" ele
  // respondeu "Ate" e levou de volta o 1/2/3 ("só pra eu não te perder na agenda"). Despedida curta e
  // acordo seco ("até já", "combinado", "beleza", "fechado") respondendo ao lembrete é presença.
  if (/^(ate( ja| mais| logo| daqui a pouco| mais tarde| amanha)?|combinado|beleza|blz|fechado|perfeito|joia|show|ta bom|ta certo|tranquilo|ok obrigad[oa]|obrigad[oa],? ate( ja| mais| logo)?)[\s.!]*$/.test(t)) return 'confirm'
  return null
}

// Partes do serviço reservado ("A + B + C") que o cliente tirou na frase.
export const servicosNegados = (serviceName: string, normalizedReply: string): string[] => {
  const partes = String(serviceName || '').split(/\s*\+\s*/).map((s) => s.trim()).filter(Boolean)
  if (partes.length < 2) return []
  const t = normalizedReply
  const negadas = new Set<string>()
  // "só vou cortar" / "só o corte" / "só vou fazer a barba": tudo que não é o X sai — menos o que
  // o cliente citou na mesma frase (Sr. Magno: "o cabelo só vou cortar … depilação nas orelhas e
  // nasal ok" — o "só" era sobre o cabelo, as depilações ficam).
  const so = chaveDoSo(t)
  if (so) {
    partes.forEach((p) => {
      const kw = chaveDe(normalize(p))
      if (kw && (kw.source === so.source || kw.test(t))) return
      negadas.add(p)
    })
  }
  const re = /\b(nao|sem|nem)\b/g
  let m: RegExpExecArray | null
  while ((m = re.exec(t))) {
    const depois = t.slice(m.index + m[0].length, m.index + m[0].length + 45)
    // "nao vou (poder) vir" é sobre presença, não sobre serviço
    if (/^\s*(vou|posso|consigo|da|vai dar)?\s*(poder |conseguir )?(ir|vir|comparecer|chegar|estar|dar)\b/.test(depois)) continue
    let melhor: { parte: string; idx: number } | null = null
    for (const p of partes) {
      const kw = chaveDe(normalize(p)); if (!kw) continue
      const hit = kw.exec(depois); if (!hit) continue
      if (!melhor || hit.index < melhor.idx) melhor = { parte: p, idx: hit.index }
    }
    if (melhor) negadas.add(melhor.parte)
  }
  const lista = partes.filter((p) => negadas.has(p))
  return lista.length === partes.length ? [] : lista // tirar tudo não é ajuste, é outra conversa
}
