import { MAPS_URL } from './aviso-chegada.ts'
// v29.275.1 — caso Renan (06/10/2026, 12h02). Ele mandou "18:10 pode ser" e, logo depois, "Pode me
// mandar a localização por favor". A JuIA respondeu só a lista "Qual serviço vai ser? 1-5": o pedido
// de localização sumiu, e nada dizia que o horário ainda não estava reservado. O Juliano assumiu.
//
// Regra: pedido de localização SEMPRE leva a localização na resposta, qualquer que seja o resto
// (pergunta do serviço, oferta de horário, preço...). Se a resposta ainda pede o serviço com um
// horário guardado, avisa com todas as letras que o agendamento não está concluído.
// Teste em tests/unit/localizacao.spec.js. Entrada normalizada (sem acento, minúsculo).

export const ENDERECO_COMPLETO = 'Rua Dr. Antônio da Cruz, 482, Centro, Bragança Paulista. Há vagas de Zona Azul nas proximidades.'

export const pediuLocalizacao = (t: string) =>
  /\blocaliza(cao|coes)?\b|\bendereco\b|\bonde (fica|ficam|voces ficam|e a barbearia|e o salao)\b|\bcomo (chego|chegar|faco pra chegar|faco para chegar)\b|\b(manda|mande|me manda|passa|me passa|envia|me envia)\s+(a\s+)?loc\b|\bmaps\b/.test(t)

// v29.443.0 — caso Emerson (26/12/2026, 09h44), cliente novo: "A barbearia fk próximo do lago" ouviu "Você se refere a
// algum lago específico?" e "Eu não conheço muito Bragança" ouviu a escala dos barbeiros. Quem não sabe chegar recebe o
// mapa. A distância não é inventada: o link mostra.
export const precisaDoCaminho = (t: string) =>
  /\b(fica|fk|e|eh|esta|barbearia|salao|voces|vcs)\b[^.!?\n]{0,25}\b(perto|proxim[oa]|pertinho|ao lado|do lado|em frente|longe)\s+(d[aeo]s?|ao|a)\b(?! (\d|semana|natal|ano|mes|fim|final|feriado))/.test(t)
  || /\b(nao|n|nunca)\s+(conheco|sei andar|ando|fui)\b[^.!?\n]{0,20}\b(braganca|a cidade|na cidade|a regiao|ai|por ai)\b|\bnao sou (de|da) (braganca|cidade|regiao|ai)\b/.test(t)

export const respostaCaminho = (jaMandouMapa: boolean) => jaMandouMapa
  ? 'Sem problema. Abrindo o link do mapa que te mandei, ele te leva direto até a porta. Se quiser marcar, me diga o dia e se prefere de manhã ou à tarde.'
  : `A barbearia fica no Centro de Bragança Paulista. Este link mostra o caminho e a distância de onde você estiver:\n${MAPS_URL}\n${ENDERECO_COMPLETO}\n\nSe quiser marcar, me diga o dia e se prefere de manhã ou à tarde.`

export const jaTemLocalizacao = (reply: string) =>
  /maps\.app\.goo\.gl|ant[oô]nio da cruz/i.test(reply)

export const blocoLocalizacao = () =>
  ['Segue a localização da barbearia no Google Maps:', MAPS_URL, ENDERECO_COMPLETO].join('\n')

// v29.359.0 — cliente novo (12/11/2026, 11h32): pediu desconto, o Juliano respondeu "Não" pelo celular e a
// pergunta seguinte, "E qual o endereço daí?", ficou sem resposta porque a JuIA fica calada o resto do dia
// depois que ele fala (v29.339.0). Ele não agendou. Decisão do Juliano (13/11): pergunta de endereço fura
// esse silêncio. Exceção estreita: só o bloco da localização, uma vez por dia por conversa, e a JuIA
// continua calada para todo o resto. Cliente passando o PRÓPRIO endereço (entrega da drogaria) não conta.
export const localizacaoNoSilencio = (normalizedMessage: string, jaEnviadaHoje = false): string | null => {
  const t = String(normalizedMessage || '')
  if (jaEnviadaHoje || !pediuLocalizacao(t)) return null
  if (/\b(meu|minha|nosso|nossa)\s+(novo\s+|nova\s+)?(endereco|localizacao|loc)\b|\bentreg/.test(t)) return null
  return blocoLocalizacao()
}

// reply: resposta já montada. aguardandoServico: a JuIA está pedindo o serviço e há horário guardado.
export const comLocalizacao = (normalizedMessage: string, reply: string, aguardandoServico = false) => {
  if (!pediuLocalizacao(normalizedMessage) || jaTemLocalizacao(reply)) return reply
  // v29.290.0: a pergunta do serviço virou "É corte ou corte + barba?" (as duas formas valem)
  const aviso = aguardandoServico && /qual servi[cç]o vai ser|[eé] corte ou corte \+ barba/i.test(reply)
    ? 'Seu agendamento ainda não está concluído: falta escolher o serviço. '
    : ''
  // A saudação ("Boa tarde, Renan!") continua abrindo a mensagem.
  const m = reply.match(/^\s*((?:bom dia|boa tarde|boa noite|ol[aá]|oi)\b[^!.\n]{0,40}[!.])\s*/i)
  const saudacao = m ? `${m[1]}\n\n` : ''
  const resto = m ? reply.slice(m[0].length) : reply
  return `${saudacao}${blocoLocalizacao()}\n\n${aviso}${resto}`.trim()
}
