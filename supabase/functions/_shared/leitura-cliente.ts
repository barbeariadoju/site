// v29.212.0 — leituras da mensagem do cliente que a JuIA (ju-ia-site) usa pra decidir o fluxo.
//
// Nasceu da análise de erros de 19/09/2026 (121 conversas reais de 05 a 19/09): os erros que
// ainda estavam abertos eram quase todos de LEITURA — a frase do cliente dizia uma coisa e o
// código entendia outra. Até aqui cada leitura era uma regex solta dentro do index.ts de 4 mil
// linhas, sem teste. As novas moram aqui, testadas em tests/unit/leitura-cliente.spec.js.
//
// Todas recebem o texto JÁ NORMALIZADO (sem acento, minúsculo), como o resto do ju-ia-site.

const pad = (n: number) => String(n).padStart(2, '0')

// ---------------------------------------------------------------------------------------------
// TETO DE INÍCIO — "antes das 11h", "até as 17h30", "no máximo 16h".
// Caso Rossano (18/09/2026, 08h39): "hoje ou amanhã cedo, antes das 11:00 h" virou pedido DAS
// 11h ("11:00 já está ocupado, o mais próximo é 11:50") — o contrário do que ele pediu. E o caso
// de 10/09 ("até 17h30" → ofereceu 18:00). Devolve o horário-limite de INÍCIO e se o limite
// vale ("até as 17h30" aceita 17:30; "antes das 11" não aceita 11:00).
// Pergunta de funcionamento ("vocês vão até que horas?", "atende até as 19h?") não é teto.
// ---------------------------------------------------------------------------------------------
export type TetoDeInicio = { hora: string; inclusivo: boolean } | null
export const tetoDeInicio = (q: string): TetoDeInicio => {
  const t = String(q || '')
  if (/\b(abre|abrem|fecha|fecham|funciona|funcionam|atende|atendem|aberto|abertos|expediente|trabalha|trabalham|voces vao|vcs vao|vai ate|vao ate)\b[^.!?]{0,12}\bate\b/.test(t)) return null
  const m = t.match(/\b(antes d[ae]s?|antes|ate (?:as |a )?|no maximo (?:ate )?(?:as )?|o mais tardar (?:as )?)\s*(\d{1,2})(?:\s*[:h.,;]\s*(\d{2}))?\s*(?:h|hs|hrs?|horas?)?(?![\d/])/)
  if (!m) return null
  const h = Number(m[2]), mi = m[3] ? Number(m[3]) : 0
  if (h < 7 || h > 21 || mi > 59) return null
  return { hora: `${pad(h)}:${pad(mi)}`, inclusivo: !/^antes/.test(m[1]) }
}

// ---------------------------------------------------------------------------------------------
// PISO — "depois das 18h", "tem que ser depois das 18:00", "a partir das 17", "após as 19h".
// Caso Rodrigo (17/09/2026, 16h09): pediu depois das 18h pro filho sair da escola; o dia não
// tinha nada depois das 18 e a JuIA repetiu a oferta de 17:15 — que ele tinha acabado de recusar.
// ---------------------------------------------------------------------------------------------
export const pisoDeHorario = (q: string): string => {
  const m = String(q || '').match(/\b(depois d[ae]s?|a partir d[ae]s?|apos (?:as |a )?|pos (?:as )?|so (?:depois|a partir) d[ae]s?)\s*(\d{1,2})(?:\s*[:h.,;]\s*(\d{2}))?\s*(?:h|hs|hrs?|horas?)?(?![\d/])/)
  if (!m) return ''
  const h = Number(m[2]), mi = m[3] ? Number(m[3]) : 0
  if (h < 7 || h > 21 || mi > 59) return ''
  return `${pad(h)}:${pad(mi)}`
}

// ---------------------------------------------------------------------------------------------
// PEDIDO DE GENTE — "falo direto com o Juliano?", "queria falar com ele".
// Caso Rafael (17/09/2026, 14h00): a pergunta era sobre falar com o Juliano, e a JuIA respondeu
// "aqui é a Juia, assistente virtual, não o Juliano" — e seguiu tentando atender. O pedido de
// gente já era determinístico (v29.138.0), só não conhecia "falo direto" nem "falar com ele".
// `juLianoNaUltimaFala` = a última fala nossa citou o Juliano (aí "ele" é o Juliano).
// ---------------------------------------------------------------------------------------------
export const pedeFalarComJuliano = (q: string, julianoNaUltimaFala = false): boolean => {
  const t = String(q || '')
  if (/\b(falo|falar|fala|converso|conversar|conversa|trato|tratar)\s+(direto\s+|diretamente\s+|pessoalmente\s+)?com\s+(o\s+)?(juliano|ju|barbeiro|dono|proprio juliano|voce mesmo|vc mesmo|humano|uma pessoa|pessoa|atendente|alguem)\b/.test(t)) return true
  // v29.389.0 — caso Augusto (01/12/2026, 21h50): "Falar com um atendente" (sugestão do próprio WhatsApp) não casava
  // por causa do "um" e recebeu a mesma oferta de horário de novo.
  if (/\b(falar|conversar|falo|converso)\s+com\s+(um|uma|o|a)\s+(atendente|pessoa|humano|barbeiro|responsavel)\b/.test(t)) return true
  if (/\b(e|eh)\s+(o\s+)?(juliano|ju)\s+(mesmo|que (esta|ta) (falando|respondendo))\s*\?/.test(t)) return true
  if (julianoNaUltimaFala && /\b(falar|conversar|falo|converso)\s+(direto\s+)?com\s+ele\b/.test(t)) return true
  return false
}

// ---------------------------------------------------------------------------------------------
// PEDIDO DE REMÉDIO — caso Fernando (28/10/2026, 13h40): cliente conhecido escreveu "Consegue me
// mandar 2 caixas de depacote 500 er com 60 comprimidos" e recebeu "Não trabalhamos com
// medicamentos"; depois "Fernando filho do Edeno" virou "Certo, Fernando Filho do Edeno. Como
// posso ajudar?". O Juliano é farmacêutico e tem drogaria: quem pede remédio nesse número está
// falando com ELE, e a resposta é dele. A JuIA não recusa nem vende: passa para o Juliano.
// Referência de lugar ("perto da farmácia") não conta.
// ---------------------------------------------------------------------------------------------
export const pedeRemedio = (q: string): boolean => {
  const t = String(q || '')
  if (/\b(perto|do lado|ao lado|em frente|frente|esquina|depois|antes|vizinh[oa])\b.{0,20}\b(farmacia|drogaria)\b/.test(t)) return false
  // v29.358.0 — caso Maiko (11/11/2026, 16h11): "Precisava ver se vc tem uma medicação.." não casava (só
  // "medicamento") e ouviu duas vezes que a barbearia não trabalha com isso; o Juliano assumiu 40 min depois.
  // v29.374.0 — caso Thiago (24/11/2026, 07h33): "estou com remédios e mesmo assim tendo cólicas" é relato de quem
  // está doente, não encomenda — virou "Claro. Vou avisar o Juliano" em vez de solidariedade e cancelamento.
  if (/\b(estou|to|tou|tomando|tomei|mesmo com|medicad[oa])\b[^.!?]{0,20}\b(remedios?|medicamentos?|medicacao|medicacoes|tramal|dipirona|buscopan|vonal|antibioticos?)\b/.test(t)
    && !/\b(tem|teria|vende|manda|mandar|consegue|precis\w*|quero|queria|separa|reserva)\b/.test(t)) return false
  return /\b(remedios?|medicamentos?|medicacao|medicacoes|comprimidos?|capsulas?|genericos?|antibioticos?|drogaria|farmacia|receita medica)\b|\b\d+\s*mg\b/.test(t)
}

// v29.358.0 — caso Fernando (12/11/2026, 16h27): mandou a foto das caixas e "2 de cada"; a JuIA perguntou
// "2 de cada o quê?" e leu "Se quiser vou buscar" como oferta dela ("O que você gostaria que eu buscasse?").
// Só passou ao Juliano 11 min depois, quando veio o nome com "mg". Quantidade solta logo depois de uma foto
// que não é de corte/barba/cor é encomenda: vai para o Juliano. Sem a foto não conta ("um de cada" pode ser
// resposta a "corte ou barba?").
export const encomendaPorFoto = (q: string, falasRecentesDoCliente: string[] = []): boolean => {
  const t = String(q || '')
  if (!/\b(\d+|um|uma|dois|duas|tres)\s+(de cada|caixas?|cx|unidades?)\b/.test(t)) return false
  const fotoSemRelacao = (s: string) => /foto recebida,? sem rela/i.test(String(s || ''))
  return fotoSemRelacao(t) || falasRecentesDoCliente.slice(-3).some(fotoSemRelacao)
}

// ---------------------------------------------------------------------------------------------
// CHEGADA — "estou na rua de baixo", "tô chegando", "cheguei".
// Caso Moisés (18/09/2026, 18h25): com o horário das 19h marcado, avisou que estava na rua de
// baixo e recebeu "você já tem um agendamento para hoje às 19:00, quer que eu cancele esse já
// que vai escolher outro dia?" — a conversa da tarde (terça oferecida) ainda estava no estado.
// Quem avisa que está chegando não está pedindo nada: é "te espero".
// Caso Américo (24/09/2026, 09h16): "estou em trânsito...chego em instantes" não casava e a
// conversa caiu no fluxo de agenda. Entram trânsito, "a caminho" solto, "to indo" e o "chego"
// sem número ("em instantes", "já", "logo", "rapidinho", "em breve").
// ---------------------------------------------------------------------------------------------
export const avisoDeChegada = (q: string): boolean => {
  const t = String(q || '')
  if (/\?/.test(t) && /\b(remarc|cancel|mudar|trocar|outro (dia|horario))\b/.test(t)) return false
  return /\b(to|tou|tô|estou|ja estou|ja to|so|sou)\s+(chegando|a caminho|indo ai|indo la|indo|saindo( de casa| daqui| agora)?|na rua|aqui (na|em) frente|na porta|aqui fora|estacionando|procurando vaga|subindo|quase ai|quase chegando|perto|(em|no) transito)\b|\brua de baixo\b|\bchego (em|daqui a?)\s*\d{1,2}\s*(min|minutos?)\b|\b(ja )?chego (em (instantes|breve|seguida|minutos|poucos minutos)|ja|logo|rapidinho|ja ja)\b|\bja chego\b|\b(no|em) transito\b|^(ja )?(a|to a|estou a) caminho\b|\bja cheguei\b|^cheguei\b|\bestou aqui (na|em) frente\b|\bto aqui (na|em) frente\b|\bem \d{1,2}\s*(min|minutos?) (to|estou|chego)\b/.test(t)
}

// ---------------------------------------------------------------------------------------------
// ACEITE DO AVISO DE VAGA — resposta seca à oferta "te aviso se abrir vaga hoje".
// Caso Moisés (18/09/2026, 13h05): respondeu "Avisar" e recebeu "me embolei aqui". O aceite por
// frase já existia (v29.186.0); faltava a palavra solta, que é como se responde a uma escolha.
// Só vale com a oferta de lista de espera pendente — sem ela, "avisar" não significa nada.
// ---------------------------------------------------------------------------------------------
export const aceitaAvisoDeVaga = (q: string): boolean =>
  /^(sim|ok|isso|pode|claro|quero|por favor|pfv|pf)?[\s,!.]*(pode\s+)?(me\s+)?(avisar?|avise|avisa|aviso|o aviso|me avisa|me avise|me coloca na (lista|espera)|coloca na (lista|espera)|lista( de espera)?|espera|quero (ser avisado|o aviso|que (me )?avise)|pode avisar|avisa sim|aviso sim)[\s,!.]*(sim|por favor|pfv|pf|obrigad[oa])?[\s!.]*$/.test(String(q || '').trim())

// v29.234.0 (caso Paulo, 25/09/2026, 09h07): à oferta "ou já reservo amanhã, ou te aviso se abrir
// vaga hoje", respondeu "Se abrir pra hj" + "Prefiro" — e recebeu a mesma oferta de novo, sem entrar
// na lista. Com a oferta pendente, "se abrir/vagar/surgir…" já é a escolha do aviso (a condição é a
// própria oferta), e "prefiro" seco / "prefiro hoje" / "prefiro esperar" também.
export const escolheAvisoDaOferta = (q: string): boolean => {
  const t = String(q || '').trim()
  if (/\b(nao|n)\b/.test(t) && !/\bamanha\b/.test(t)) return false
  return /\b(se|caso|quando) (abrir|vagar|surgir|aparecer|liberar|desmarcar|sobrar|cancelar|desistir)\b/.test(t)
    || /(^|\n)\s*(eu )?prefiro( (hoje|hj|pra hoje|pra hj|o aviso|esperar|aguardar|a lista|que avise|que me avise))?[\s!.]*($|\n)/.test(t)
    // v29.289.0 (10/10/2026, 10h17): "Ok fico no aguardo obg" recebeu a mesma oferta de novo, sem entrar na lista.
    || /\b(fico|to|estou|tou)? ?(no aguardo|aguardando|esperando)\b|\b(vou|irei) (aguardar|esperar)\b|\baguardo (o |seu )?(aviso|retorno|contato)\b/.test(t)
}

// ---------------------------------------------------------------------------------------------
// O CLIENTE FALANDO DO PRÓPRIO EXPEDIENTE — "trabalho 12 hrs", "06 às 06", "trabalho das 6 da manhã
// às 6 da tarde". Caso Paulo (25/09/2026, 09h08-09h10): "Amanhã não posso trabalhar 12 hrs / 06 as
// 06" virou "amanhã às 12:00 já está ocupado, o mais próximo é 12:45", e a explicação seguinte virou
// "Sim! amanhã às 15:00 está livre" com a oferta de adicionais — reserva no dia que ele tinha acabado
// de recusar. Número dentro de frase sobre o trabalho dele não é horário pedido.
// Não conta quando a frase também pede horário ("trabalho até as 18h, tem depois?") — aí o piso/teto
// já lê o que importa.
// ---------------------------------------------------------------------------------------------
export const falaDoProprioExpediente = (q: string): boolean => {
  // v29.405.1 — caso João (09/12/2026): "não precisa mais nenhum trabalho adicional" é serviço a mais, não o emprego dele.
  const t = String(q || '').replace(/\b(trabalhos?|servicos?)\s+(adiciona(l|is)|extras?|a mais)\b/g, ' ')
  if (!/\b(trabalh\w*|expediente|plantao|plantoes|turno|escala|to de servico|estou de servico)\b/.test(t)) return false
  if (/\?/.test(t) || /\b(tem|teria|consegue|conseguiria|da pra|pode|poderia|encaixa)\b[^.!\n]{0,30}\b(horario|vaga|encaix|depois|antes|atender)\b/.test(t)) return false
  return true
}

// DIA RECUSADO — "amanhã não posso", "hoje não consigo", "não dá amanhã". Devolve 'hoje' | 'amanha' | null.
// Mesmo caso Paulo: a recusa de amanhã vinha colada na explicação do trabalho.
export const diaRecusado = (q: string): 'hoje' | 'amanha' | null => {
  const t = String(q || '')
  const neg = '(nao|n)\\s+(posso|consigo|da|dá|vou poder|vou conseguir|rola|tenho como|vai dar)'
  const m = t.match(new RegExp(`\\b(hoje|amanha)\\b[^.!?\\n]{0,15}\\b${neg}\\b|\\b${neg}\\b[^.!?\\n]{0,10}\\b(hoje|amanha)\\b`))
  if (!m) return null
  // "amanhã não posso de manhã, só à tarde" é restrição de período, não o dia inteiro recusado.
  const depois = t.slice((m.index || 0) + m[0].length, (m.index || 0) + m[0].length + 25)
  if (/^\s*,?\s*(de manha|pela manha|a tarde|de tarde|a noite|cedo|antes|depois|ate|as \d|a partir|no horario|nesse horario|esse horario|\d)/.test(depois)) return null
  return (m[1] || m[m.length - 1]) === 'hoje' ? 'hoje' : 'amanha'
}

// ---------------------------------------------------------------------------------------------
// "JÁ TENHO HORÁRIO MARCADO?" — o cliente quer saber da PRÓPRIA reserva, não ver vagas.
// Caso Juca (25/09/2026, 07h54): "não lembra se a gente marcou o horário de hoje? … Hoje nós estamos
// com o horário marcado?" levou "Hoje, estes são os horários disponíveis: 11:30, 11:45" — a pergunta
// ficou sem resposta. Devolve o dia perguntado ('hoje' | 'amanha' | 'qualquer') ou null.
// ---------------------------------------------------------------------------------------------
export const perguntaSeTemReserva = (q: string): 'hoje' | 'amanha' | 'qualquer' | null => {
  const t = String(q || '')
  const pergunta = /\b(a gente|nos|eu|voce|vc)\s+(ja\s+)?(marc|agend)(ou|amos|ei|ou pra mim)\b[^?]{0,40}(\?|horario|hoje|amanha)/.test(t)
    || /\b(estou|estamos|to|tou|tenho|temos|tem|ta|esta|ficou|ja tem|ja tenho)\s+(com\s+)?(o\s+|um\s+|meu\s+|algum\s+)?(horario|agendamento|hora|reserva)\s+(marcad|agendad|reservad|confirmad)/.test(t)
    || /\b(meu|o meu)\s+(horario|agendamento)\s+(e|eh|ficou|ta|esta)\s+(que horas|pra quando|quando|confirmado|marcado)/.test(t)
    || /\b(nao )?lembr\w*\s+(se|que horas|quando)\b[^?]{0,40}\b(marc|agend|horario)/.test(t)
  if (!pergunta) return null
  if (/\bhoje\b/.test(t)) return 'hoje'
  if (/\bamanha\b/.test(t)) return 'amanha'
  return 'qualquer'
}

// ---------------------------------------------------------------------------------------------
// "SÓ PRA CONFIRMAR, HOJE TENHO CORTE ÀS 14:30" — o cliente AFIRMA que já tem reserva.
// Caso Marcio (12/12/2026, 13h32): reservou e pagou no site com um dígito errado no telefone; pelo número dele não havia
// reserva, e a afirmação foi lida como pedido novo ("hoje a agenda já está cheia… na segunda tenho 14:00"). Devolve o dia
// afirmado ('hoje' | 'amanha' | 'qualquer') ou null. Estreita de propósito: pedido de vaga, troca, inclusão e
// cancelamento ficam de fora.
// ---------------------------------------------------------------------------------------------
export const afirmaReserva = (q: string): 'hoje' | 'amanha' | 'qualquer' | null => {
  const t = String(q || '')
  if (/\b(cancel|desmarc|remarc|reagend|mudar|trocar|incluir|adicionar|antecip|adiant|atras|errad|erro|livre|dispon|vaga|encaix|consegue|conseguiria)/.test(t)) return null
  if (/\b(nao|n|nem)\s+(tenho|marquei|agendei|lembro)\b|\b(quero|queria|gostaria|posso|consigo|da pra|pode|vou|preciso)\s+(de\s+)?(marcar|agendar|reservar)\b|\btenho que\b/.test(t)) return null
  const coisa = '(horario|hora marcada|agendamento|reserva|corte|cortar|cabelo|barba|barboterapia|sobrancelha|sombrancelha|pezinho|luzes|selagem|alisamento)'
  const tenho = new RegExp(`\\b(tenho|temos|estou com|to com|ta|esta|ficou)\\s+(um\\s+|uma\\s+|o\\s+|a\\s+|meu\\s+|minha\\s+)?(${coisa}|marcad[oa]|agendad[oa]|reservad[oa])\\b`).test(t)
  const confirmar = /\b(so|pra|para|queria|quero|gostaria de|vim|estou|to|passando)\s+(pra\s+|para\s+)?(confirmar|confirmando)\b/.test(t)
  const meu = new RegExp(`\\b(meu|minha)\\s+${coisa}\\b`).test(t)
  const hora = /\b\d{1,2}\s*(:|h)\s*\d{0,2}\b|\b(as|das)\s+\d{1,2}\b/.test(t)
  const marquei = /\b(marquei|agendei|reservei)\b/.test(t)
  const dia = /\bhoje\b/.test(t) ? 'hoje' : /\bamanha\b/.test(t) ? 'amanha' : 'qualquer'
  // v29.434.0 — caso Emerson (22/12/2026, 09h53-09h56), marcado para terça 29/12: "O meu pra pra terça feira que vem" e
  // "Já marquei" ouviram duas listas de horários de HOJE. "Já marquei/agendei" e "o meu é pra <dia>" afirmam a reserva.
  if (/\b(ja|eu ja)\s+(marquei|agendei|reservei|fiz (o |a )?(agendamento|reserva))\b/.test(t)) return dia
  // v29.435.0 — caso Lucas (21/12/2026, 14h02): reservou pelo site e escreveu "Marquei pelo link"; ouviu de novo "prefere
  // de manhã, à tarde ou no final do dia?".
  if (/\b(marquei|agendei|reservei|fiz (o |a )?(agendamento|reserva))\s+(pelo|no|pela|na|direto no|direto pelo)\s+(link|site|agenda|aplicativo|app)\b/.test(t)) return dia
  // "Queria já deixar marcado o meu para o dia 12" (caso Matheus, 166) é pedido, não afirmação.
  if (!/\b(marcad[oa]|marcar|agendar|deixar|reservar|quero|queria|gostaria)\b/.test(t) && /\bo meu\s+(e\s+|eh\s+|ta\s+|esta\s+|ficou\s+)?(pra|para)\s+(pra\s+|para\s+)?(a\s+|o\s+)?(proxima\s+|proximo\s+)?(segunda|terca|quarta|quinta|sexta|sabado|semana|dia\s+\d)/.test(t)) return dia
  if (confirmar && (tenho || meu || marquei)) return dia
  if (hora && (marquei || (tenho && dia !== 'qualquer'))) return dia
  return null
}

// ---------------------------------------------------------------------------------------------
// HORÁRIO PRA OUTRA PESSOA — "corte pro meu namorado", "é pro meu filho", "pra ele".
// Caso Amanda (11/09/2026): marcou o corte do namorado e a reserva saiu no nome dela, porque o
// telefone tinha cadastro e o nome do cadastro foi assumido sem perguntar. "Eu e meu filho" /
// "pra mim e pro meu filho" é grupo (a reserva é de quem chama) — não conta.
// ---------------------------------------------------------------------------------------------
// v29.347.0 — caso Bia (05/11/2026): "o cabelo da minha mãe" não era reconhecido — mae, avo, tio/tia e os femininos que faltavam.
const PARENTE = '(namorad[oa]|marido|espos[oa]|companheir[oa]|noiv[oa]|filh[oa]|enteado|enteada|pai|mae|irmao|irma|sobrinh[oa]|amig[oa]|colega|primo|prima|cunhad[oa]|genro|nora|sogr[oa]|net[oa]|avo|ti[oa]|afilhad[oa]|patrao|patroa|chefe|vizinh[oa])'
export const horarioParaOutraPessoa = (q: string): boolean => {
  const t = String(q || '')
  if (/\b(eu e (o |a )?(meu|minha)|pra mim e|para mim e|nos dois|nos tres|eu tambem|e pra mim|e para mim|a gente)\b/.test(t)) return false
  return new RegExp(`\\b(pro|pra|para o|para a|para|do|da|e o|e a|e pro|e pra)\\s+(meu|minha)\\s+${PARENTE}\\b|\\b(pro|pra|para)\\s+(ele|ela)\\b|\\b(pra|para)\\s+(uma\\s+)?outra pessoa\\b|\\bnao (e|eh) (pra|para) mim\\b|\\b(o corte|o horario|a reserva) (e|eh) (do|da|pro|pra) (meu|minha)\\s+${PARENTE}\\b`).test(t)
}

// ---------------------------------------------------------------------------------------------
// REMARCAR (não cancelar) — sinais de quem quer OUTRO horário.
// Caso de 10/09/2026, 09h48: "tenho exame de sangue 8:30" + "conseguimos marcar mais tarde?"
// virou "quer mesmo cancelar?" duas vezes. Quem pede "mais tarde"/"outro horário"/"passar pra"
// está remarcando. Só é lido quando o cliente TEM agendamento futuro (o chamador confere).
// ---------------------------------------------------------------------------------------------
export const querRemarcar = (q: string): boolean =>
  /\b(mais tarde|mais cedo|outro horario|outra hora|outro dia|outra data|adiar|adia|empurrar|empurra|passar (pra|para)|passa (pra|para)|jogar (pra|para)|marcar (pra |para )?(mais tarde|outro|outra|depois)|conseguimos marcar|consegue marcar|da (pra|para) (marcar|mudar|passar)|trocar (pra|para) (as|a|o|outro|outra|amanha|hoje|segunda|terca|quarta|quinta|sexta|sabado)|mudar (pra|para) (as|a|o|outro|outra|amanha|hoje|segunda|terca|quarta|quinta|sexta|sabado))\b/.test(String(q || ''))

// ---------------------------------------------------------------------------------------------
// PERGUNTA DE EXISTÊNCIA DENTRO DA MENSAGEM — "você faz pintura?", "vocês trabalham com luzes?".
// Caso Sr. Magno (16/09/2026, 15h16): "limpeza de pelos das orelhas e nas narinas. Pergunto: você
// faz pintura nos cabelos?" — a JuIA somou a Pigmentação à reserva (R$ 140, 145 min) só porque o
// nome do serviço apareceu na PERGUNTA. Devolve os trechos da mensagem que são pergunta sobre o
// que a casa faz; o chamador tira dali os serviços que não foram pedidos em outro trecho.
// ---------------------------------------------------------------------------------------------
export const trechosDePerguntaDeExistencia = (q: string): string[] => {
  const partes = String(q || '').split(/(?<=[?!.\n])|(?=\bpergunto\b)|(?=\b(?:voce|vc|voces|vcs)\s+(?:faz|fazem|trabalha|trabalham|atende|atendem|corta|cortam|pinta|pintam|mexe|mexem|aplica|aplicam)\b)/)
  return partes.map((p) => p.trim()).filter((p) =>
    p && /\b(voce|vc|voces|vcs)\s+(faz|fazem|trabalha|trabalham|atende|atendem|corta|cortam|pinta|pintam|mexe|mexem|aplica|aplicam)\b|\b(fazem|atendem|trabalham com)\s+\w+|\btem\s+(servico|como fazer)\b/.test(p)
      && !/\b(quero|queria|gostaria|preciso|marca|marcar|agendar|incluir|coloca|coloque|reserva|reservar)\b/.test(p))
}

// Palavras que o cliente usa pra cada serviço — o nome do catálogo ("Pigmentação Capilar
// (Tintura)") quase nunca é o que ele escreve ("pintura", "pintar o cabelo").
const SINONIMOS: [RegExp, string[]][] = [
  [/tintura|pigmentacao capilar/, ['pint', 'tint', 'pigment', 'colora', 'cabelo branco', 'grisalh', 'cor no cabelo']],
  [/pigmentacao de barba/, ['pigment', 'pintar a barba', 'barba branca']],
  [/pigmentacao de sobrancelha/, ['pigment']],
  [/luzes/, ['luzes', 'mecha', 'reflexo']],
  [/platinado|nevou/, ['platin', 'nevou', 'nevad', 'descolor']],
  [/alisamento|progressiva/, ['alis', 'progressiva', 'escova']],
  [/hidratacao|reconstrucao/, ['hidrat', 'reconstru']],
  [/orelha/, ['orelha']],
  [/nasal/, ['nasal', 'narina', 'nariz']],
  [/sobrancelha masculina/, ['sobrancelha']],
  [/lavagem/, ['lavagem', 'lavar']],
  [/raspar/, ['raspar', 'careca', 'zerar', 'maquina zero']],
]
export const palavrasDoServico = (nomeServico: string): string[] => {
  const n = String(nomeServico || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
  return SINONIMOS.filter(([re]) => re.test(n)).flatMap(([, ps]) => ps)
}
// ---------------------------------------------------------------------------------------------
// PINTAR É TINTURA — caso Samuel (07/10/2026, 06h22): "vocês vão ter que pintar o cabelo preto também"
// e "para pintar de preto". A JuIA chegou a oferecer Corte + Tintura, ele disse "Sim" e a reserva saiu
// só com o corte: a trava "não presume serviço" (v29.274.0) só reconhecia o nome do catálogo
// ("pigmentação", "tintura") e achou que ele nunca tinha pedido a tintura. Devolve o serviço de pintura
// que a frase pede (cabelo, barba ou sobrancelha), ou null. Passado ("já pintei", "cabelo pintado") e
// negação ("sem pintar") não são pedido.
// ---------------------------------------------------------------------------------------------
export const pinturaPedida = (q: string): string | null => {
  const t = String(q || '')
  // v29.276.1 (Juliano): pigmentação é o mesmo serviço que pintar/tintura.
  const m = /\b(pint(?!ei\b|ou\b|ado\b|ada\b|ados\b|adas\b)\w*|tintura\w*|tingi\w*|colorir|coloracao|pigment\w*)\b/.exec(t)
  if (!m) return null
  const antes = t.slice(Math.max(0, m.index - 16), m.index)
  if (/\b(sem|nao|nem|nunca)\s+(\w+\s+)?$/.test(antes)) return null
  const trecho = t.slice(m.index, m.index + 40)
  if (/\b(barba|bigode|cavanhaque)\b/.test(trecho)) return 'Pigmentação de Barba'
  if (/\bsobrancelha/.test(trecho)) return 'Pigmentação de Sobrancelha'
  return 'Pigmentação Capilar (Tintura)'
}
// "pintar o cabelo" fala do CABELO, mas não é pedido de corte — tira o trecho antes de procurar a
// palavra da família ("cabelo" → corte).
export const semTrechoDePintura = (q: string): string =>
  String(q || '').replace(/\b(pint|tint|tingi|colori)\w*\s+(?:(?:o|os|a|as|meu|minha|meus|minhas|do|da|de|no|na)\s+)*(cabelo|barba|bigode|sobrancelha)s?\b/g, ' ')

// ---------------------------------------------------------------------------------------------
// SÓ O BIGODE — regra do Juliano (07/10/2026), caso Samuel: "Eu tou só bigode para fazer" ouviu que não
// existe bigode avulso e recebeu a oferta da Barba Express (R$ 35). Alinhar só o bigode o Juliano faz como
// CORTESIA DA CASA; a barba inteira segue as opções do catálogo. Fala de bigode sem falar de barba (nem de
// pigmentação do bigode, que é a Pigmentação de Barba) é "só o bigode".
// ---------------------------------------------------------------------------------------------
export const soBigode = (q: string): boolean => {
  const t = String(q || '')
  return /\bbigode/.test(t) && !/\b(barba|barboterapia|navalha|cavanhaque|pigment\w*|pint\w*|tint\w*)\b/.test(t)
}
export const TEXTO_BIGODE_CORTESIA = 'O bigode o Juliano alinha como cortesia da casa, junto com o seu atendimento, sem custo.' // v29.334.0: sem "aí seguem as opções de barba" — não vinha opção nenhuma (caso Raul)

// O serviço apareceu só na pergunta ("você faz pintura?") e não no pedido? Então não entra.
export const servicoSoPerguntado = (nomeServico: string, trechosPergunta: string[], restoDaMensagem: string): boolean => {
  const ps = palavrasDoServico(nomeServico)
  if (!ps.length || !trechosPergunta.length) return false
  const naPergunta = ps.some((p) => trechosPergunta.some((t) => t.includes(p)))
  const noPedido = ps.some((p) => String(restoDaMensagem || '').includes(p))
  return naPergunta && !noPedido
}

// ---------------------------------------------------------------------------------------------
// FALA NO MASCULINO — quem assina o WhatsApp é o Juliano.
// Caso Nuno (17/09/2026): "Obrigada pelo carinho!". O cliente não sabe que é a IA, e o
// remetente é um homem. Só as palavras que mudam o gênero de quem fala.
// ---------------------------------------------------------------------------------------------
export const falarNoMasculino = (texto: string): string => String(texto || '')
  .replace(/\b([Oo])brigada\b/g, '$1brigado')
  .replace(/\b([Gg])rata\b/g, '$1rato')
  .replace(/\b([Mm]uito )?([Oo])brigadinha\b/g, (_m, a, o) => `${a || ''}${o}brigado`)

// ---------------------------------------------------------------------------------------------
// VOCATIVO DEVOLVIDO NO COMEÇO DA RESPOSTA — "meu amigo! Que bom falar com você".
// Caso Julião (17/09/2026, 14h19): "Boa tarde meu amigo / Ju". O modelo abriu com "Boa tarde,
// meu amigo!", a saudação dele é tirada (a do código entra no lugar) e sobrava "meu amigo!" em
// minúscula, lido como se fosse o nome do cliente. Tira o vocativo que sobra na cabeça da frase.
// ---------------------------------------------------------------------------------------------
export const tirarVocativoInicial = (texto: string): string => {
  const s = String(texto || '')
  const semVoc = s.replace(/^\s*(?:,\s*)?(?:(?:meu|minha)\s+)?(?:amigo|amiga|amigao|irmao|parceiro|chefe|mestre|campeao|brother|mano|querido|querida|caro|cara|nobre|patrao)\b\s*[,!.]*\s*/i, '')
  if (semVoc === s || !semVoc) return s
  return semVoc.charAt(0).toUpperCase() + semVoc.slice(1)
}

// ---------------------------------------------------------------------------------------------
// PROMESSA DE RECADO — a resposta diz que vai repassar/registrar algo pro Juliano.
// Caso Nuno (17/09/2026): deu uma sugestão sobre o convite da agenda e ouviu "vou registrar para
// avaliação do Juliano" — e nada foi registrado em lugar nenhum. Quando a resposta promete o
// recado, o código manda o push de verdade (o chamador cuida do envio).
// ---------------------------------------------------------------------------------------------
export const prometeRecado = (texto: string): boolean =>
  /\b(vou|irei|vamos)\s+(registrar|anotar|repassar|encaminhar|passar|levar|mostrar|considerar|avaliar)\b[^.!?]{0,60}\b(juliano|ju\b|equipe|ele)\b|\bvou considerar\b|\bvou (registrar|anotar) (sua|essa|a) (sugestao|dica|ideia|observacao)\b/i
    .test(String(texto || '').normalize('NFD').replace(/[̀-ͯ]/g, ''))

// ---------------------------------------------------------------------------------------------
// AVISO DE AUSÊNCIA — "estou saindo de viagem amanhã cedo", "vou ficar uma semana fora",
// "viajo amanhã", "volto de férias em 1 mês e marcamos".
// Casos de 19 a 21/09/2026: Newton (sábado, 17h45) avisou DUAS vezes que ia viajar e ouviu a
// mesma lista de horários da terça nas duas; Rafael (segunda, 10h51) escreveu "EU VIAJO AMANHA
// CEDO" e recebeu os horários da manhã de amanhã; Maurício (16/09, 20h51) disse "volto de viagem
// de férias em 1 mês e marcamos" e levou "Consigo te atender na quarta sim!" — e o convite de
// retorno ainda saiu cinco dias depois, com ele viajando. A v29.197.0 só tirava o lead da
// cobrança; a RESPOSTA continuava oferecendo agenda. Quem avisa que vai estar fora não está
// pedindo horário: a resposta é boa viagem, e o próximo contato fica pra quando ele voltar.
// Devolve o prazo em dias quando o cliente disse ("uma semana", "1 mês"), ou null.
// Não é ausência: quem já VOLTOU ("voltei de viagem"), quem pede horário na mesma frase
// ("viajo sexta, tem horário quinta?") e quem só conta que viajou ("fiz a barba na viagem").
// ---------------------------------------------------------------------------------------------
export type AvisoDeAusencia = { dias: number | null; ferias: boolean }
export const avisoDeAusencia = (q: string): AvisoDeAusencia | null => {
  const t = String(q || '').replace(/\.{2,}/g, ' ')
  if (/\b(voltei|cheguei|de volta|retornei|ja estou aqui|fiz|cortei|aparei)\b/.test(t)) return null
  if (/\b(tem|teria|consegue|conseguiria|da pra|pode|poderia|quero|queria|preciso|gostaria|encaixa)\b[^.!?]{0,60}\b(hoje|agora|ainda hoje|antes d[aeo]|horario|encaix|atender|marcar|agendar|reservar)\b/.test(t)) return null
  if (/\b(hoje|agora|antes de viajar|antes da viagem)\b[^.!?]{0,40}\?/.test(t)) return null
  const ferias = /\bferias\b/.test(t)
  const viagem = /\b(viaj(o|ar|ando|arei|a|amos|aremos)|viagem|viajem)\b/.test(t) && !/\bboa viagem\b/.test(t)
  const fora = /\b(ficar|estou|to|tou|estarei|vou estar|vou ficar|fico|ficarei)\s+(uma?\s+\w+\s+|\d+\s+\w+\s+)?fora\b|\bfora (da cidade|de braganca|de bp|daqui|do pais|do brasil|do estado)\b|\bso volto\b|\bvolto (so|apenas|daqui|dia|em \d|semana que vem|mes que vem)\b/.test(t)
  if (!ferias && !viagem && !fora) return null
  return { dias: diasPedidosAusencia(t), ferias }
}
// Mesma leitura de prazo do adiar-convite ("uma semana", "1 mes", "15 dias"), sem importar o
// módulo inteiro aqui (este arquivo não depende de nada, e o teste unitário também não).
const NUM_AUS: Record<string, number> = { um: 1, uma: 1, dois: 2, duas: 2, tres: 3, quatro: 4, cinco: 5, seis: 6, sete: 7, oito: 8, dez: 10, quinze: 15, vinte: 20, trinta: 30 }
const diasPedidosAusencia = (t: string): number | null => {
  const m = t.match(/\b(\d{1,3}|um|uma|dois|duas|tres|quatro|cinco|seis|sete|oito|dez|quinze|vinte|trinta)\s*(dias?|semanas?|mes(?:es)?|quinzenas?)\b/)
  if (m) {
    const n = /^\d+$/.test(m[1]) ? Number(m[1]) : NUM_AUS[m[1]] || 0
    const u = m[2]
    const d = u.startsWith('semana') ? n * 7 : u.startsWith('mes') ? n * 30 : u.startsWith('quinzena') ? n * 15 : n
    return d > 0 ? d : null
  }
  if (/\b(semana que vem|proxima semana)\b/.test(t)) return 7
  if (/\b(mes que vem|proximo mes)\b/.test(t)) return 30
  if (/\b(uma quinzena|quinze dias)\b/.test(t)) return 15
  return null
}

// ---------------------------------------------------------------------------------------------
// NOTÍCIA DIFÍCIL — doença, internação, luto. Caso Adriana (23/10/2026, 10h06): o convite de
// retorno saiu às 10h01, ela respondeu "Ola" / "Meu pai está internado" e ouviu "Consigo te
// atender na terça (27/10) sim! … Você prefere de manhã, à tarde ou no final do dia?". O
// Juliano teve que pedir desculpas na mão. Quem conta um momento difícil não pediu horário:
// a resposta é solidariedade, sem agenda, sem cobrança, e o Juliano fica sabendo.
// Não é notícia difícil quando a mesma mensagem pede horário ("ele saiu do hospital, tem
// horário sábado?") — aí segue o atendimento normal.
// ---------------------------------------------------------------------------------------------
export const noticiaDificil = (q: string): boolean => {
  const t = String(q || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
  if (/\b(tem|teria|consegue|conseguiria|da pra|pode|poderia|quero|queria|preciso|gostaria|encaixa)\b[^.!?]{0,60}\b(hoje|amanha|horario|encaix|atender|marcar|agendar|reservar|sabado|terca|quarta|quinta|sexta)\b/.test(t)) return false
  return /\b(internad[oa]s?|internaram|hospitalizad[oa]|na uti|no hospital|no pronto.?socorro|cirurgia|operad[oa] as pressas|faleceu|falecid[oa]|falecimento|morreu|morte d[oa]|luto|velorio|enterro|sepultamento|sofreu um acidente|sofri um acidente|esta doente|estou doente|to doente|tou doente|cancer|quimioterapia|quimio\b|momento dificil|nao estou bem)\b/.test(t)
    || LESAO.test(t)
}
// v29.304.0 — caso Anderson (24/10/2026, 06h31): respondeu o lembrete com "acabei machucando no trabalho
// ontem, não estou nem andando, peço desculpas, deixa para a próxima" e ouviu "Tudo bem, obrigado por
// avisar! Já liberei seu horário. Quer já deixar outro horário marcado? Na terça…". Machucado, acidente,
// doença do dia a dia (febre, gripe, dengue) também são notícia difícil. "Machucou" sozinho fica de fora
// de propósito: "a navalha machucou" é reclamação do serviço, não acidente.
const LESAO = /\b((me |acabei (me )?)?machuquei|acabei (me )?machucando|(estou|to|tou|fiquei|ando) machucad[oa]|me acidentei|(sofri|tive|sofreu|teve) (um |uma )?(acidente|queda|fratura|lesao|torcao|entorse)|quebrei (o|a|meu|minha) \w+|fraturei|torci (o|a|meu|minha) (pe|tornozelo|joelho|braco|pulso|mao|costas)|engessad[oa]|(nao (estou|to|tou) (nem )?|nem (estou|to|tou) )(andando|conseguindo andar|conseguindo levantar)|nao consigo (nem )?andar|de repouso|de atestado|com atestado|com febre|to com febre|estou com febre|gripad[oa]|com (gripe|dengue|covid|virose|pneumonia|catapora|caxumba)|passando mal|passei mal|pronto atendimento|colicas?( (renal|renais|forte|fortes))?|calculo renal|pedra nos? rins?|nausead[oa]|enjoad[oa]|vomitando|intoxicacao alimentar|(estou|to|tou) (muito )?(ruim|mal) (com|de|da|do))\b/
// v29.374.0 — caso Thiago (24/11/2026, 07h33): "Estou muito ruim com cólicas renais a noite toda… muito nauseado"
// não casava nada acima; cólica, enjoo e "estou muito ruim com" também são doença do próprio cliente.

// Resposta a quem contou notícia difícil. Uma fonte só para o webhook (atalho da confirmação de
// presença) e a JuIA. Luto pede sentimentos; doença de outra pessoa pede "força para vocês"; o próprio
// cliente machucado ou doente pede "boa recuperação". Pediu desculpas: "não precisa pedir desculpas".
// Sem emoji (regra de 01/09): o 🙏 é de agradecimento, não de pêsames.
export const respostaSolidaria = (q: string, primeiroNome = '', cancelado = false): string => {
  const t = String(q || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
  const nome = primeiroNome ? `, ${primeiroNome}` : ''
  const luto = /\b(faleceu|falecid[oa]|falecimento|morreu|morte|luto|velorio|enterro|sepultamento)\b/.test(t)
  const outraPessoa = /\b(meu|minha|meus|minhas) (pai|mae|filh[oa]s?|esposa|marido|mulher|irmao|irma|avo|avos|sogr[oa]|tia|tio|familia|namorad[oa]|noiv[oa]|primo|prima|enteado|enteada)\b/.test(t)
  const desculpa = /\b(desculp\w*|perdao|foi mal|me perdoe?)\b/.test(t)
  const partes = [`Sinto muito${nome}.`]
  if (luto) partes.push('Meus sentimentos a você e à sua família.')
  if (desculpa) partes.push('Não precisa pedir desculpas.')
  if (cancelado) partes.push('Já liberei seu horário, não se preocupe com isso.')
  if (!luto) partes.push(outraPessoa ? 'Desejo força para vocês e uma boa recuperação.' : 'Desejo uma boa recuperação.')
  partes.push(luto || outraPessoa ? 'Quando for o momento, é só me chamar por aqui.' : 'Quando estiver melhor, é só me chamar por aqui que eu vejo um horário para você.')
  return partes.join(' ')
}

// ---------------------------------------------------------------------------------------------
// v29.333.0 — caso Thiago (31/10/2026, 13h59): Corte + Lavagem às 14:00, áudio "vou atrasar uns 10 minutos,
// mas aí não precisa nem fazer a lavagem no meu cabelo, aí eu só faço o corte mesmo, pra não atrapalhar você
// também". O "também" do fim virou pedido de INCLUIR, a lavagem já estava na reserva e a resposta foi "Seu
// agendamento já inclui Corte + Lavagem. Está tudo certo!" — o contrário do pedido, e o atraso nem foi ouvido.
// servicoDispensado devolve o trecho que nomeia o que o cliente quer tirar ("não precisa (nem) fazer a lavagem",
// "sem a lavagem", "tira a barba", "pode tirar a sobrancelha"), ou '' se ele não está tirando nada.
// avisaAtraso: a pessoa conta que vai atrasar ou está presa no trânsito (sem dizer que vai faltar).
// Recebe texto já normalizado (minúsculo, sem acento).
// ---------------------------------------------------------------------------------------------
export const servicoDispensado = (q: string): string => {
  const t = String(q || '')
  const m = t.match(/\b(?:nao precisa(?: mais)?(?: nem)?(?: de)?(?: fazer)?|nao (?:vou|quero) (?:mais )?(?:fazer|querer)|nem precisa(?: fazer)?|sem|(?:pode )?tira(?:r)?)\s+(?:[oa]s?\s+)?(?:\w+\s+)?(lavagem|barba\w*|sobrancelha|pezinho|hidrata\w*|pigmenta\w*|selagem|luzes|platinad\w*|depila\w*)/)
  return m ? m[1] : ''
}
export const avisaAtraso = (q: string): boolean => /\b(atras(ar|ando|ei|o|adinho)|vou demorar|demorar um pouco|transito|engarrafad|preso no|chego (uns|em|daqui)|uns \d+ min)/.test(String(q || ''))

// ---------------------------------------------------------------------------------------------
// "VOCÊS FAZEM X OU É SÓ CORTE E BARBA?" — v29.366.0, caso Fábio (18/11/2026, 18h42, áudio): "vocês fazem
// desondulação, botox, esses tratamentos aí, ou é somente corte tradicional e barba?". O "corte e barba"
// é a alternativa da pergunta sobre o que a casa faz, não pedido; a palavra "barba" entrou como Barba
// Express e o follow-up das 8h cobrou "Corte de cabelo + Barba Express", que ele nunca pediu. Sem verbo
// de pedido na mensagem, os serviços dessa pergunta não são anotados.
// ---------------------------------------------------------------------------------------------
export const perguntaDeCatalogoComAlternativa = (q: string): boolean => {
  const t = String(q || '')
  return /\bou\s+(e\s+|eh\s+|sao\s+|seria\s+|faz(em)?\s+)?(somente|so|soh|apenas|soment)\b/.test(t)
    && trechosDePerguntaDeExistencia(t).length > 0
    && !/\b(quero|queria|gostaria|preciso|marca|marcar|agendar|reserva|reservar)\b/.test(t)
}

// ---------------------------------------------------------------------------------------------
// RETORNO DEPOIS DO ATENDIMENTO — v29.389.0, caso Augusto (01/12/2026, 21h47-21h50). Fez platinado à tarde e, à
// noite, mandou a foto do cabelo com matizador ruivo e um áudio contando que gostou do resultado. A JuIA leu a foto
// como "foto de referência", abriu a agenda de amanhã e, no áudio, respondeu "Sim! amanhã às 13:45 está livre para
// Sobrancelha + Barba Express + Corte" (o orçamento que ele pediu de manhã, ainda no estado). "Não agendei nada, só
// mandei um feedback" recebeu a MESMA oferta, e "Falar com um atendente" também. O Juliano respondeu às 5h42.
// `retornoDoAtendimento`: fala de quem acabou de ser atendido contando como ficou, sem pedido de horário.
// `negaPedidoDeHorario`: o cliente diz que não pediu horário nenhum.
// ---------------------------------------------------------------------------------------------
const RE_PEDIDO_AGENDA = /\b(marc\w*|agend\w*|reserv\w*|horario|horarios|encaix\w*|vaga|remarc\w*|desmarc\w*|cancel\w*|quanto (custa|fica|e|sai)|qual (o )?(valor|preco)|tem como (fazer|cortar)|consegue me atender|da pra (fazer|cortar))\b/
export const retornoDoAtendimento = (q: string): boolean => {
  const t = String(q || '')
  if (RE_PEDIDO_AGENDA.test(t)) return false
  return /\b(gostei|amei|curti|adorei|gostaram|elogi\w*|feedback|resultado|ficou (muito |mt |super |bem )?(bom|boa|top|show|lindo|linda|otimo|massa|legal|daora|da hora|perfeito|incrivel|demais|bonito)|ficou (do jeito|como eu)|matizador|tonalizante|obrigad\w* pelo (corte|trabalho|atendimento|capricho)|passando (so )?pra (agradecer|contar|falar))\b/.test(t)
}
export const negaPedidoDeHorario = (q: string): boolean =>
  /\b(nao|n)\s+(agendei|marquei|pedi|quero|to querendo|estou querendo)\s+(nada|horario|agendar|marcar|nenhum)\b|\bso (mandei|enviei|queria mandar|queria contar|passei pra)\b[^?]{0,25}\b(feedback|foto|retorno|mostrar|contar|agradecer)\b|\bnao (e|eh) (pra|para) (agendar|marcar)\b/.test(String(q || ''))

// ---------------------------------------------------------------------------------------------
// v29.438.0 — caso Andre (23/12/2026, 17h08): horário das 17:00, "To procurando vaga / Desculpe o atrasado" e ouviu "hoje
// a agenda já está cheia. Deixei seu nome na lista de espera". A "vaga" era de carro. Só valem para quem tem horário hoje
// (quem chama confere). Recebem texto já normalizado (minúsculo, sem acento).
// ---------------------------------------------------------------------------------------------
const pedeOutraCoisa = (t: string): boolean =>
  /\b(cancel\w*|desmarc\w*|remarc\w*|reagend\w*|amanha|outro (dia|horario)|nao (vou|consigo|posso|da pra|da para) (mais )?(ir|chegar|vir|comparecer)|nao vou mais)\b/.test(t)
export const estacionandoCarro = (q: string): boolean => {
  const t = String(q || '')
  if (pedeOutraCoisa(t) || /\bonde\b|\bvaga (de|pra|para|as|no|na) (horario|cort\w*|barb\w*|hoje|\d)|\b(horario|encaixe)\b/.test(t)) return false
  return /\b(procurando|procurar|buscando|cacando|achando|achar|encontrar|esperando|sem|nao (acho|achei|tem|encontro))\s+(por\s+)?(uma\s+)?vagas?\b(?![^.!?\n]*\?)|\bestacion(ando|ei)\b|\b(vou|to|estou|tentando|so) (so )?estacionar\b/.test(t)
}
export const clienteAtrasado = (q: string): boolean => {
  const t = String(q || '')
  if (pedeOutraCoisa(t) || /\bquanto\b|\bdemora (em|pra|para|de|a) (te |lhe |vos )?(respo\w+|retorn\w+|resposta)/.test(t)) return false
  // v29.439.0 — caso Angelo (23/12/2026, 13h26), pela esposa: "O Angelo vai atrasar um pouco tudo bem?" foi lido como
  // pergunta sobre atraso da barbearia. "O/A fulano vai atrasar" é o cliente, menos quando o fulano é quem atende.
  if (/\b(ele|ela|(o|a|meu|minha) (?!ju\b|juliano|dwight|barbeiro|barbearia|senhor|sr\b|horario|corte|atendimento|agenda|cliente)[a-z]+) (vai|ta|esta) (se )?atras\w+/.test(t)) return true
  return /\b(desculp\w*|perdao|foi mal)\b[^.!?\n]{0,25}\b(atras\w+|demora)\b|\b(vou|to|tou|estou|irei|me|vamos|estamos)\s+(\w+\s+){0,2}(atras\w+|demorar)\b|\bmin\w*\s+(de\s+)?atras\w+|^(um pouco |pouco )?atrasad(o|inho)\b/.test(t)
}
// Minutos de atraso anunciados ("vou atrasar uns 20 min"); 0 se não disse.
export const minutosDeAtraso = (q: string): number => {
  const t = String(q || '')
  if (/\bmeia hora\b/.test(t)) return 30
  if (/\b(uma|1) hora\b/.test(t)) return 60
  const m = t.match(/\b(\d{1,3})\s*(?:a \d{1,3}\s*)?min/)
  return m ? Number(m[1]) : 0
}

// ---------------------------------------------------------------------------------------------
// v29.439.0 — caso Rogério (23/12/2026, 11h33, áudio): "sobrancelha não tem interesse, o que que é barba express, não sei
// o que é". `adicionaisRecusados` devolve as palavras dos adicionais que o cliente recusou; `pedeExplicacaoDe` diz se ele
// perguntou o que é aquele serviço (trecho em regex). Recebem texto já normalizado.
// ---------------------------------------------------------------------------------------------
const ADICIONAIS = ['sobrancelha', 'pezinho', 'nasal', 'orelha', 'hidrata', 'pigmenta']
export const adicionaisRecusados = (q: string): string[] => {
  const t = String(q || '')
  return ADICIONAIS.filter((k) =>
    new RegExp(`\\b(sem|dispenso|(nao|n) (vou )?(preciso|quero|querer|precisa|tenho interesse|faco|fazer)( mais)?)( de| em| na| no)?( fazer)?( a| o| as)? ${k}`).test(t)
    || new RegExp(`\\b${k}\\w*,? (eu )?(nao|n) (tem|tenho|ha|precisa|preciso|quero|vou querer)\\b(?! (como|horario|vaga|problema))(?! (so|somente|apenas)\\b)`).test(t))
}
export const pedeExplicacaoDe = (q: string, servico: string): boolean =>
  new RegExp(`\\b(o que (que )?(e|eh|seria)|que que e|o que significa|como (e|funciona))( a| o| essa| esse)? ${servico}`).test(String(q || ''))

// ---------------------------------------------------------------------------------------------
// v29.439.1 — caso Gabriel (24/12/2026, 11h09): oferecemos sábado e ele: "Olá tudo bem? / Obrigado pelo retorno, não precisa
// por hora". Ouviu "Consigo te atender no sábado sim!". `recusaEducada` lê o "não preciso" com cumprimento e agradecimento em
// volta; se sobrar pedido (hora, dia, "outro horário", pergunta), não é recusa. Recebe texto normalizado.
// ---------------------------------------------------------------------------------------------
export const recusaEducada = (q: string): boolean => {
  const t = String(q || '').replace(/[^\x00-\x7f]/g, ' ')
    .replace(/\b(tudo (bem|bom|certo|joia|tranquilo)|td (bem|bom)|como (vai|esta|voce esta)|e (voce|vc|ai))\s*[?!.,]*/g, ' ')
  if (t.trim().length > 160 || /\?/.test(t)) return false
  const FIM = '(?=\\s*(?:[,.!;\\n]|$|(?:mas|obrigad\\w*|valeu|ele|ela|pois|porque|pq|ta|viu|agradeco|ja)\\b))'
  const nucleo = new RegExp(`\\b(?:(?:por (?:hora|ora|enquanto|agora)|no momento|agora|hoje) )?(?:(?:nao|n) (?:vai |vou |vamos )?(?:precisa|preciso|precisar|precisamos|quero|querer)(?: mais)?(?: nao)?(?: por (?:hora|ora|enquanto|agora)| no momento| agora| hoje)?|(?:por (?:hora|ora|enquanto|agora)|no momento) nao)${FIM}`, 'g')
  if (!nucleo.test(t)) return false
  const resto = t.replace(nucleo, ' ')
  return !/\d|\b(quero|queria|gostaria|prefiro|pode ser|marca\w*|agend\w*|remarc\w*|cancel\w*|consegue|tem|teria|outr[oa]|manha|tarde|noite|segunda|terca|quarta|quinta|sexta|sabado|amanha|semana|so|somente|apenas|troca\w*|muda\w*)\b/.test(resto)
}
// "11:15 não dá, tem outro horário?" reservava 11:15. Tira da frase a hora que o cliente está recusando; "11:15 não dá?"
// (pergunta se dá) continua sendo pedido. Recebe o texto como ele escreveu.
export const semHoraRecusada = (texto: string): string =>
  String(texto || '').replace(/(?:[aà]s?\s+)?\b([01]?\d|2[0-3])(?:\s*[:;hH]\s*[0-5]\d|\s*[hH](?:rs?|s|oras?)?)\s*,?\s*(?:eu |já |ja |infelizmente |pra mim |para mim )*(?:n[aã]o|n|nn)\s+(?:d[aá]|consigo|posso|rola|serve|vou conseguir|vou poder|vai dar|fica bom|tenho como)(?![a-zà-ú])(?:(?![^,.!\n]*\?)|(?=[^?\n]*\b(?:tem|teria|outro|mais)\b))/gi, ' ')

// ---------------------------------------------------------------------------------------------
// v29.445.0 — revisão das conversas de 26 a 29/12/2026. Recebem texto já normalizado, menos `semFalaCortada`.
// ---------------------------------------------------------------------------------------------
// Caso Fabio (29/12, 11h29): "Prefiro na navalha / Pode ser?" e "Quero tudo isto com a barba na navalha" ouviram "Combinado:
// fica … Barba Express". Diz qual barba ele quer no lugar da Express, ou null (pergunta do que é, recusa da navalha).
export const barbaNoLugarDaExpress = (q: string): 'navalha' | 'ozonio' | null => {
  const t = String(q || '')
  if (/\b(nao|n|sem|nem)\b[^.!?\n]{0,18}\b(navalha|toalha|ozonio|vaporizador|barboterapia)\b/.test(t)) return null
  if (/\b(o que (e|eh|seria)|que que e|qual (a |e a )?diferenca|como (e|funciona))\b/.test(t)) return null
  if (/\b(ozonio|vaporizador)\b/.test(t)) return 'ozonio'
  return /\b(navalha|toalha quente|barboterapia)\b/.test(t) ? 'navalha' : null
}
// Caso Alves (28/12, 16h34): "Pra fazer barba, viu?" corrigia o combo Corte + Barba, e a JuIA manteve o corte.
export const soBarbaDita = (q: string): boolean => {
  const t = String(q || '').replace(/[^\x00-\x7f]/g, ' ').trim()
  if (/\b(cort\w*|cabelo|raspa\w*|navalha|maquina|express|ozonio|toalha|tambem|mais|sobrancelha)\b/.test(t)) return false
  return /(^|[.!?,\n]\s*|\b(e|eh) )((pra|para) fazer|(so|somente|apenas)( fazer| vou fazer| quero| quero fazer)?)( a| minha| a minha)? barba\b/.test(t)
}
// Áudio com a frase corrigida no meio: "quero cortar minha... fazer minha barba" é só barba.
export const semFalaCortada = (texto: string): string =>
  String(texto || '').replace(/\bcortar (?:a )?minha\s*(?:\.{2,}|…|,|-)\s*(?=(?:fazer|aparar|tirar) (?:a )?(?:minha )?barba\b)/gi, '')
// Caso Alves (28/12, 16h35): com o horário oferecido, "Não fecha não, viu? … aí eu vou aí, tá bom?" ficou sem resposta.
export const aceitaIndoAi = (q: string): boolean => {
  const t = String(q || '')
  if (/\bnao (vou|consigo|posso|da|vai dar)\b|\b(amanha|outro dia|outro horario|semana que vem|vou ver|talvez|se der)\b/.test(t)) return false
  return /\b(eu )?(vou|passo|chego|to indo|estou indo) (ai|la|sim)\b/.test(t)
}
// Caso Guilherme (28/12, 09h55): reserva de duas crianças e "vai ser somente o meu filho, a outra criança não vai poder ir".
export const umaPessoaDesistiu = (q: string): boolean => {
  const t = String(q || '')
  return /\b(o |a )?(outr[oa]( \w+)?|amig[oa]|irma[o]?|colega|prim[oa])\b[^.!?\n]{0,40}\bnao (vai|vem|pode|consegue|podera)\b/.test(t)
    || /\b(so|somente|apenas)\b[^.!?\n]{0,12}\b(uma|1) (pessoa|crianca)\b|\bser(a|ao)? (so|somente|apenas) (uma?|1)\b(?! (hora|minuto))/.test(t)
    || /\b(so|somente|apenas) (o |a )?(meu filho|minha filha|eu)( mesmo)?\b[^\n]{0,60}\bnao (vai|vem|pode|consegue)\b/.test(t)
}
// "Corte + Corte + Risquinho + Risquinho" → "Corte + Risquinho". Só quando TODOS os serviços aparecem em dobro.
export const metadeDoGrupo = (nomes: string[]): string[] | null => {
  const lista = (nomes || []).filter(Boolean)
  const unicos = [...new Set(lista)]
  return unicos.length && unicos.every((n) => lista.filter((x) => x === n).length === 2) ? unicos : null
}
// Caso Alessio (domingo 27/12): "quando a barbearia vai abrir após o natal?" ouviu só os horários de terça, com a segunda aberta.
export const perguntaQuandoAbre = (q: string): boolean => {
  const t = String(q || '')
  if (/\b(vaga|agenda|horario|encaixe|avis\w*)\b/.test(t)) return false
  return /\b(quando|que dia|qual dia)\b[^.!?\n]{0,30}\b(abre|abrem|abrir|abrira|reabre\w*|abert[oa]s?|volta|voltam|funciona)\b/.test(t)
}
// Mensagem que é só cumprimento ("BOM DIA").
export const soCumprimento = (q: string): boolean =>
  /^\s*((oi+e?|ola|opa|e ai|bom di+a+|boa tarde|boa noite|tudo (bem|bom|certo))[\s!.,?]*)+$/.test(String(q || '').replace(/[^\x00-\x7f]/g, ' '))
