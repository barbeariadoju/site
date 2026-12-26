// v29.404.0 — quem atende em cada horário, e o que fazer quando o cliente pergunta ou pede o Juliano.
// Casos reais que motivaram (08 e 09/12/2026):
//  - Caue (08/12, 17h06 e 17h08): "Não tem com o Juliano?" e "Quem vai me atender?" foram ignoradas duas vezes (a
//    JuIA repetiu "Você prefere de manhã, à tarde ou no final do dia?"); ele cancelou e o Juliano teve de resgatar à mão.
//  - Douglas (09/12, 12h41): respondeu ao aviso do parceiro "Vamos tentar seguir com o Dwight então" e a JuIA abriu
//    uma remarcação; "Eu não quero remarcar, vou seguir da forma que está" ouviu "17:30 não está disponível" — o
//    horário era DELE. Quem aceita o Dwight tem o horário mantido, sem remarcação.
// Escala (professional_schedules, v29.397.0): Juliano ter-sex 08h30–16h30, sábado 08h30–12h; depois, o Dwight.
// Dia aberto fora da escala (dias_extras: segunda, feriado) é todo do Dwight (regra do Juliano, 05/12).

const min = (hhmm: string) => Number(String(hhmm).slice(0, 2)) * 60 + Number(String(hhmm).slice(3, 5))

// v29.405.0: troca de escala num dia comum (escala_excecoes; 10/12 o Juliano saiu ao meio-dia). A function carrega a
// lista pelo RPC escala_excecoes_futuras e passa aqui; a exceção manda sobre a escala semanal naquela faixa.
export type ExcecaoEscala = { dia: string; ini: string; fim: string; juliano: boolean }
let EXCECOES: ExcecaoEscala[] = []
export const setExcecoesEscala = (lista: ExcecaoEscala[]) => { EXCECOES = Array.isArray(lista) ? lista : [] }

/** O Juliano atende neste início de horário? (fora da escala dele = parceiro) */
export const julianoAtende = (iso: string, hhmm: string) => {
  const dia = String(iso).slice(0, 10)
  const ex = EXCECOES.find((e) => e.dia === dia && min(hhmm) >= min(e.ini) && min(hhmm) < min(e.fim))
  if (ex) return ex.juliano
  const wd = new Date(`${String(iso).slice(0, 10)}T12:00:00Z`).getUTCDay()
  if (wd < 2) return false
  const t = min(hhmm)
  if (t < 8 * 60 + 30) return false
  // v29.425.0 (Juliano 17/12/2026): a partir de 19/12 o sábado é todo do Dwight.
  if (wd === 6) return dia < '2026-12-19' && t < 12 * 60
  return t < 16 * 60 + 30
}

/** "Não tem com o Juliano?", "quero com o Ju", "prefiro o Juliano", "pode ser com o Juliano" (texto já normalizado). */
export const pedeJuliano = (q: string) => {
  const t = String(q || '')
  if (/\bfalar\s+com\b/.test(t)) return false // pedido de conversa com ele é handoff, não preferência de barbeiro
  // v29.434.0 — caso Frei (22/12/2026, 10h01), marcado às 19h30 com o Dwight: "Olá Ju, não o conheço, vc estará qual
  // horário?" é pedido de horário com o Juliano, sem a palavra "com".
  // v29.443.0 — caso Emerson (26/12/2026, 09h44): "Eu não conheço muito Bragança" ouviu a escala dos barbeiros e foi
  // embora. Só vale quando o "não conheço" é de uma pessoa: "não o conheço", "não conheço ele/o Dwight" ou solto.
  if (/\bnao\s+(o\s+conheco|conheco\s+(ele|o dwight|dwight|esse barbeiro|esse rapaz)|conheco(?=\s*([,.!?;]|$)))/.test(t)) return true
  if (/\b(voce|vc)\s+(vai\s+)?(estar|estara|esta|fica|ficara|atende|atendera)\s+(ate\s+)?(qual|que)\s+(horario|hora|horas)\b|\b(qual|que)\s+(horario|hora|horas)\s+(voce|vc)\s+(vai\s+)?(estar|estara|esta|fica|ficara|atende|atendera)\b/.test(t)) return true
  return /\b(com|pelo|c)\s+(o\s+)?(proprio\s+)?(ju|juliano)\b/.test(t) || /\bprefiro\s+(o\s+)?(ju|juliano)\b/.test(t)
}

/** "Quem vai me atender?", "quem corta?", "é você que vai cortar?" */
export const perguntaQuemAtende = (q: string) =>
  /\bquem\s+(e\s+que\s+)?(vai\s+)?(me\s+)?(atende|atender|corta|cortar|faz|fazer)\b/.test(String(q || ''))
  || /\b(e|sera)\s+(voce|vc|o juliano|o ju)\s+que\s+(vai\s+)?(atende|atender|corta|cortar)\b/.test(String(q || ''))

/** Resposta ao aviso do parceiro aceitando o Dwight / mantendo o horário. */
export const mantemComParceiro = (q: string) => {
  const t = String(q || '')
  if (/\b(prefiro|quero)\s+(com\s+)?(o\s+)?(voce|vc|ju|juliano)\b/.test(t)) return false
  return /\b(seguir|sigo|fica|fico|manter|mantem|mantenho|pode ser|tudo bem|sem problema|tranquilo)\b.{0,25}\b(com\s+)?(o\s+)?(dwight|ele|parceiro)\b/.test(t)
    || /\bnao\s+quero\s+(remarcar|mudar|trocar)\b/.test(t)
    || /\b(seguir|manter|deixar)\s+(da forma|do jeito|como)\s+(que\s+)?esta\b/.test(t)
}

export const REGRA_EQUIPE = 'De terça a sexta, até as 16h30, quem atende é o Juliano; depois disso, o Dwight, barbeiro parceiro da casa. No sábado quem atende é o Dwight.'
