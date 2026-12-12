import { primeiroNome as primeiroNomeBase } from './primeiro-nome.ts'
// v29.121.0 — Cupom não fiscal do atendimento (pedido do Juliano, 03/09/2026).
//
// Origem: o Wellington questionou os valores DEPOIS de sair da cadeira (02/09/2026). O
// comprovante que existia desde a v29.30.0 já listava serviço, produtos e total, mas em
// linha corrida e sem nada que se parecesse com um documento — e, num atendimento de fim de
// dia, a mensagem nem tinha saído ainda (guarda de silêncio das 20h). O cliente ficou sem
// papel nenhum na mão justo na hora em que a dúvida nasceu.
//
// A resposta do Juliano à dúvida não é discutir preço, é entregar a conta aberta: cada item
// com seu valor, o que foi descontado, o total e como foi pago. Transparência como método.
//
// Por que módulo separado, e não texto solto dentro da function: o formato deste documento é
// o que o cliente guarda como prova do que pagou. Isolado, ele tem teste unitário de verdade
// (tests/unit/comprovante.spec.js) e um erro de conta aparece no `npm test`, não no WhatsApp
// de um cliente.
//
// SEM EMOJI de propósito (regra de 01/09/2026): as versões anteriores escreviam ✂️/🛍️/💳 que
// o semEmoji() removia na saída, deixando cada linha começando com um espaço órfão. Aqui o
// texto já nasce limpo.

export type ItemComprovante = { nome: string; valor: number }

export type DadosComprovante = {
  bookingId: string
  clienteNome: string
  /** booking_date, 'YYYY-MM-DD' */
  data: string
  /** hoje em America/Sao_Paulo, 'YYYY-MM-DD' — decide "hoje" / "ontem" / "02/09" */
  hoje: string
  /** start_time 'HH:MM' */
  hora: string
  servicoNome: string
  servicoValor: number
  produtos: ItemComprovante[]
  descontoFidelidade: number
  /**
   * v29.138.0 — nome do serviço que o prêmio da fidelidade cobriu (caso Joao, 05/09/2026).
   * Opcional: quando vem, a linha do prêmio diz QUAL serviço foi de graça — importa no combo
   * ("Corte + Barba Express" com só o corte no prêmio). Vazio = "prêmio do cartão fidelidade".
   */
  fidelidadeServico?: string
  /**
   * v29.162.0 — desconto manual dado no Concluir (caso Jessica, 09/09/2026: corte rápido pela
   * metade, manutenção semanal combinada). Em R$, já limitado ao que sobrou do serviço depois
   * do prêmio da fidelidade. Aqui `servicoValor` é o preço CHEIO (o chamador reconstrói
   * service_price + discount_amount), e esta linha mostra o abatimento — conta aberta.
   */
  desconto?: number
  /**
   * v29.209.0 — motivo do desconto manual. Só dois motivos saem no cupom, porque são
   * benefícios que o cliente conhece (regras públicas em /beneficios.html): "Presente de
   * aniversário" e "Indicação…". Qualquer outro motivo continua anotação interna.
   */
  descontoMotivo?: string
  caixinha: number
  cortesia: boolean
  cortesiaMotivo: string
  /** chave crua do banco: pix | debito | credito | dinheiro | fidelidade */
  pagamentoServico: string
  pagamentoProdutos: string
  /** prepay_confirmed_at preenchido: vale como forma de pagamento por si só */
  pagamentoAntecipado: boolean
  /** v29.199.1 — sinal por Pix confirmado (parte do total, prepay_amount). 0/ausente = não houve sinal. */
  sinalPago?: number
  /** channel === 'balcao' */
  balcao: boolean
  /**
   * v29.335.0 — valor recebido A MAIS como crédito de um atendimento futuro (caso Marcelo, 03/11/2026: a mãe
   * deixou pago o corte do outro filho, Davi). Soma no total pago do documento, numa linha própria.
   */
  credito?: number
  /** v29.335.0 — observação PARA O CLIENTE, escrita no Concluir. Sai no fim do cupom. */
  observacao?: string
  /** v29.383.0 — pagamento 'prazo': data combinada (YYYY-MM-DD) para o cliente pagar. */
  pagamentoPrazoAte?: string
  /** v29.411.0 — pagamento dividido entre formas/pessoas. Vazio = uma forma só (pagamentoServico). */
  pagamentoDividido?: { metodo: string; valor: number }[]
}

/** v29.383.0 — chave Pix da casa, a mesma que a JuIA passa (ju-ia-site) e a do vale-presente. */
export const CHAVE_PIX = 'contato@barbeariadoju.com.br'
const dataBR = (iso?: string) => /^\d{4}-\d{2}-\d{2}$/.test(String(iso || '')) ? `${iso!.slice(8, 10)}/${iso!.slice(5, 7)}` : ''

/**
 * Primeiro nome, com a inicial maiúscula.
 *
 * v29.125.0 — caso Kelvin (03/09/2026): o cadastro dele tem "kelvin" em minúscula (foi digitado
 * assim), e tanto o cupom quanto a resposta da JuIA saíram "Olá, kelvin" e "Nós que agradecemos,
 * kelvin". Numa mensagem que se apresenta como documento, nome em caixa baixa passa desleixo —
 * e quem assina o WhatsApp é o Juliano. Corrigido na EXIBIÇÃO, não no cadastro: o que o cliente
 * digitou continua guardado como veio.
 */
export const primeiroNome = (nome: unknown, padrao = 'Cliente') => primeiroNomeBase(nome, padrao)

export const money = (v: unknown) =>
  Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })

const metodoLabel = (m: unknown) => {
  const k = String(m || '').toLowerCase()
  return k === 'pix' ? 'no Pix'
    : k === 'debito' ? 'no débito'
    : k === 'credito' ? 'no crédito'
    : k === 'dinheiro' ? 'em dinheiro'
    // v29.121.0 — 'fidelidade' é forma de pagamento aceita pelo admin-booking-status desde a
    // v29.10.0 e não tinha rótulo aqui: o comprovante de quem trocou pontos por corte saía
    // com a linha de pagamento em branco, que é exatamente o tipo de lacuna que gera dúvida.
    : k === 'fidelidade' ? 'com prêmio do cartão fidelidade'
    : k === 'cortesia' ? 'por cortesia'
    : ''
}

/**
 * Número do comprovante: data do atendimento + 6 dígitos do id do agendamento.
 * Derivado, não sequencial de propósito — não depende de coluna nova nem de contador no
 * banco, nunca colide, e o Juliano localiza o atendimento pelo prefixo do id.
 */
export const numeroComprovante = (bookingId: string, data: string) => {
  const d = String(data || '').replace(/-/g, '')
  const dia = d.length === 8 ? `${d.slice(6, 8)}${d.slice(4, 6)}${d.slice(2, 4)}` : '000000'
  const seq = String(bookingId || '').replace(/-/g, '').slice(0, 6).toUpperCase() || '------'
  return `${dia}-${seq}`
}

const rotuloDia = (data: string, hoje: string) => {
  if (!data) return ''
  if (data === hoje) return 'hoje'
  const ontem = new Date(`${hoje}T12:00:00Z`)
  ontem.setUTCDate(ontem.getUTCDate() - 1)
  if (data === ontem.toISOString().slice(0, 10)) return 'ontem'
  return `${data.slice(8, 10)}/${data.slice(5, 7)}`
}

/**
 * Agrupa produtos repetidos numa linha só (2 águas viram "Água (2 x R$ 4,00)"), preservando
 * a ordem de lançamento. Duas linhas idênticas no cupom parecem cobrança dobrada.
 */
const agruparProdutos = (produtos: ItemComprovante[]) => {
  const linhas: { nome: string; valor: number; qtd: number }[] = []
  for (const p of produtos) {
    const nome = String(p?.nome || 'Produto')
    const valor = Number(p?.valor || 0)
    const existente = linhas.find(l => l.nome === nome && l.valor === valor)
    if (existente) existente.qtd++
    else linhas.push({ nome, valor, qtd: 1 })
  }
  return linhas
}

// v29.126.0 — o rodapé ("Documento sem valor fiscal…" + endereço) e a linha "Se algum valor não
// bater…" saíram, a pedido do Juliano em 03/09/2026: "mensagem gigante cansa o cliente".
//
// Ele tem razão, e o custo era medível: a pesquisa 1/2 fica no FIM da mensagem, então cada linha
// a mais reduz quem chega até ela. O cliente já sabe que não é nota fiscal, já sabe o endereço da
// barbearia onde acabou de ser atendido, e já pode responder no mesmo fio se algo não bater —
// era texto que só o documento queria, não o leitor.
//
// O que continua: número do documento, item por item, subtotal/desconto quando existem, total,
// forma de pagamento e caixinha. É o que responde à pergunta que originou o cupom (caso
// Wellington, 02/09) — quanto foi cada coisa.

export const ehVendaSoDeProduto = (d: Pick<DadosComprovante, 'servicoValor' | 'produtos'>) =>
  Number(d.servicoValor || 0) <= 0 && Array.isArray(d.produtos) && d.produtos.length > 0

/** O cupom em si, sem saudação e sem a pesquisa — é o que o teste unitário verifica. */
// "20% · Presente de aniversário" → o % do atalho do Concluir vem na frente e não entra na conta.
export const rotuloDesconto = (motivo?: string) => {
  const m = String(motivo || '').replace(/^\s*\d+%\s*·\s*/, '').trim()
  if (/^presente de anivers/i.test(m)) return 'Presente de aniversário'
  if (/^indica/i.test(m)) return 'Desconto de indicação'
  // v29.233.0 — visita coberta pelo Clube do Ju: o cliente reconhece o próprio plano no cupom.
  if (/^clube do ju/i.test(m)) return 'Coberto pelo Clube do Ju'
  return 'Desconto'
}

export const montarCupom = (d: DadosComprovante) => {
  const produtos = agruparProdutos(Array.isArray(d.produtos) ? d.produtos : [])
  const servicoValor = Number(d.servicoValor || 0)
  const caixinha = Number(d.caixinha || 0)
  // v29.138.0 — caso Joao (05/09/2026, 08h00): corte pago com o prêmio da fidelidade, o
  // Juliano marcou "Bônus de fidelidade" no Concluir e o cupom saiu "Corte de cabelo — R$ 40,00
  // / Total: R$ 40,00 / Pago com prêmio do cartão fidelidade". O cliente que NÃO pagou recebeu
  // um documento dizendo que pagou 40. A forma de pagamento "fidelidade" sem desconto
  // registrado significa que o serviço INTEIRO foi o prêmio: o desconto é o valor do serviço.
  const pagoComFidelidade = String(d.pagamentoServico || '').toLowerCase() === 'fidelidade'
  const desconto = Number(d.descontoFidelidade || 0) > 0
    ? Math.min(Number(d.descontoFidelidade), servicoValor)
    : (pagoComFidelidade ? servicoValor : 0)
  // Venda só de produto no balcão (serviço "Venda de produtos" R$ 0): sem linha de serviço.
  const soProduto = ehVendaSoDeProduto(d)

  const itens: string[] = []
  if (!soProduto) itens.push(`${d.servicoNome || 'Atendimento'} — ${money(servicoValor)}`)
  for (const p of produtos) {
    itens.push(p.qtd > 1
      ? `${p.nome} (${p.qtd} x ${money(p.valor)}) — ${money(p.valor * p.qtd)}`
      : `${p.nome} — ${money(p.valor)}`)
  }

  const produtosValor = produtos.reduce((a, p) => a + p.valor * p.qtd, 0)
  const bruto = servicoValor + produtosValor
  // Cortesia zera o total do documento. Antes da v29.121.0 o atendimento por conta da casa
  // saía com o valor cheio e sem nenhuma linha de pagamento — o cliente que NÃO pagou
  // recebia um comprovante com cara de cobrança.
  // v29.162.0 — desconto manual: só o que couber no serviço depois do prêmio, nunca negativo.
  const descontoManual = d.cortesia ? 0 : Math.min(Math.max(0, Number(d.desconto || 0)), Math.max(0, servicoValor - desconto))
  // v29.335.0 — crédito deixado pago: entra como item e soma no total (o cliente pagou), mesmo na cortesia.
  const credito = Math.max(0, Math.round(Number(d.credito || 0) * 100) / 100)
  if (credito > 0) itens.push(`Crédito pago antecipado — ${money(credito)}`)
  const total = (d.cortesia ? 0 : Math.max(0, bruto - desconto - descontoManual)) + credito
  // v29.199.1 — caso Murillo (17/09/2026): sinal de R$ 50 pago antes, por Pix; o resto no dia.
  // O total do documento continua o total; o sinal aparece como abatimento e o restante com a
  // forma dele. Sem isso o cupom dizia "Pago no Pix (pago antecipado)" pro serviço inteiro.
  const sinal = d.cortesia ? 0 : Math.min(Math.max(0, Number(d.sinalPago || 0)), total)

  const totais: string[] = []
  // v29.365.0 (Juliano, 18/11/2026: "enxuga o que der") — com um item só, o Subtotal repete a linha de cima.
  const variosItens = itens.length > 1
  if ((desconto > 0 || descontoManual > 0 || d.cortesia) && variosItens) totais.push(`Subtotal: ${money(bruto)}`)
  if (desconto > 0 && !d.cortesia) {
    // v29.138.0 — a linha diz qual serviço foi o prêmio quando isso importa (combo). "Prêmio"
    // e não "desconto": o cliente trocou 10 carimbos por aquilo, não ganhou abatimento.
    // v29.365.0 — o serviço só vai entre parênteses quando não é o próprio item (combo).
    const qual = String(d.fidelidadeServico || '').trim()
    const qualDiferente = qual && qual !== String(d.servicoNome || '').trim()
    totais.push(`Prêmio fidelidade${qualDiferente ? ` (${qual})` : ''}: -${money(desconto)}`)
  }
  // O motivo do desconto NÃO sai: é anotação interna, como o da cortesia. Exceção (v29.209.0):
  // presente de aniversário e indicação saem com o nome, porque são benefícios do cliente.
  if (descontoManual > 0) totais.push(`${rotuloDesconto(d.descontoMotivo)}: -${money(descontoManual)}`)
  if (d.cortesia) totais.push(`Cortesia (por conta da casa): -${money(bruto)}`)
  if (credito > 0 && totais[0]?.startsWith('Subtotal')) totais[0] = `Subtotal: ${money(bruto + credito)}`
  totais.push(`*Total: ${money(total)}*`)
  const idxTotal = totais.length - 1

  // Com o serviço no prêmio, "fidelidade" não é forma de pagamento do que sobrou: o que
  // ainda foi pago (produto, ou o resto do combo) tem a forma dele; o serviço premiado, nenhuma.
  const pagServico = (pagoComFidelidade ? '' : metodoLabel(d.pagamentoServico)) || (d.pagamentoAntecipado ? 'no Pix (pago antecipado)' : '')
  const pagProdutos = metodoLabel(d.pagamentoProdutos) || pagServico
  // v29.383.0 — caso Filipe (26/11/2026): corte feito hoje, pagamento combinado para o dia 30. O cupom diz
  // quanto falta, até quando, e traz a chave Pix — o cliente paga direto da conversa, sem precisar pedir.
  const aPrazo = !d.cortesia && String(d.pagamentoServico || '').toLowerCase() === 'prazo'
  const divisao = d.cortesia ? [] : (d.pagamentoDividido || []).filter((p) => Number(p?.valor) > 0)
  if (divisao.length > 1) {
    // v29.411.0 — caso Pedro (12/12/2026): três amigos, três formas. Uma linha por parte.
    if (sinal > 0) totais.push(`Sinal pago antes, no Pix: -${money(sinal)}`)
    totais.push(sinal > 0 ? 'Restante pago em partes:' : 'Pago em partes:')
    for (const p of divisao) totais.push(`${money(p.valor)} ${metodoLabel(p.metodo)}`.trim())
  } else if (aPrazo) {
    if (sinal > 0) totais.push(`Sinal pago antes, no Pix: -${money(sinal)}`)
    const prodOutro = produtos.length > 0 ? metodoLabel(d.pagamentoProdutos) : ''
    if (prodOutro) totais.push(`Produtos pagos ${prodOutro}`)
    const aPagar = Math.max(0, total - sinal - (prodOutro ? produtosValor : 0))
    const ate = dataBR(d.pagamentoPrazoAte)
    totais.push(`*A pagar${ate ? ` até ${ate}` : ''}: ${money(aPagar)}*`)
    totais.push('', `Chave Pix (e-mail): ${CHAVE_PIX}`, 'No aplicativo do banco aparece o nome Juliano Bruno Lopes Padilha, instituição PicPay.')
  } else if (sinal > 0) {
    totais.push(`Sinal pago antes, no Pix: -${money(sinal)}`)
    const resto = total - sinal
    const pagResto = pagoComFidelidade ? '' : metodoLabel(d.pagamentoServico)
    totais.push(resto > 0 ? `Restante de ${money(resto)}${pagResto ? ` pago ${pagResto}` : ''}` : 'Nada mais a pagar')
  } else if (d.cortesia) {
    // O motivo da cortesia NÃO sai no comprovante de propósito: o campo é anotação interna do
    // Juliano ("João, funcionário", "reclamou do corte passado") e o cliente não é o público
    // dela. O que ele precisa saber é que não há nada a pagar.
    totais.push(credito > 0 ? `Serviço por conta da casa; crédito de ${money(credito)} pago${metodoLabel(d.pagamentoServico) ? ` ${metodoLabel(d.pagamentoServico)}` : ''}` : 'Nada a pagar — cortesia da casa')
  } else if (total <= 0 && desconto > 0) {
    // v29.365.0 — "Nada a pagar — prêmio…" saiu: o Total R$ 0,00 e a linha do prêmio já dizem isso.
  } else if (total <= 0 && descontoManual > 0) {
    totais.push('Nada a pagar')
  } else if (pagoComFidelidade && produtos.length > 0) {
    // Serviço no prêmio, produto pago: só o produto tem forma de pagamento.
    totais.push(pagProdutos ? `Produtos pagos ${pagProdutos}` : 'Produtos pagos à parte')
  } else if (produtos.length > 0 && pagServico && pagProdutos && pagProdutos !== pagServico) {
    totais.push(`Pago: serviço ${pagServico}, produtos ${pagProdutos}`)
  } else if (pagServico) {
    // v29.365.0 — forma de pagamento na mesma linha do total: uma linha a menos.
    totais[idxTotal] = `${totais[idxTotal]}, pago ${pagServico}`
  }
  // A caixinha fica FORA do total (é do barbeiro, não é faturamento), mas SAI no documento:
  // o cliente entregou aquele dinheiro e a conta dele em casa tem que fechar.
  if (caixinha > 0) totais.push(`Caixinha, recebida à parte: ${money(caixinha)}`)

  const observacao = String(d.observacao || '').replace(/\s+/g, ' ').trim().slice(0, 300)
  const dia = rotuloDia(d.data, d.hoje)
  const quando = [dia, d.hora ? `às ${d.hora}` : ''].filter(Boolean).join(' ')

  return [
    `*COMPROVANTE* Nº ${numeroComprovante(d.bookingId, d.data)}${quando ? ` — ${quando}` : ''}`,
    ...itens,
    '',
    ...totais,
    ...(observacao ? ['', `Observação: ${observacao}`] : []),
  ].join('\n')
}

/** A mensagem completa que sai no WhatsApp: abertura + cupom + fechamento. */
export const montarMensagemComprovante = (d: DadosComprovante) => {
  const primeiro = primeiroNome(d.clienteNome)

  // Venda só de produto (caso Eduardo, 27/08) não sentou na cadeira: agradece a COMPRA e não
  // faz a pesquisa 1/2. Quem decide fechar o registro sem pesquisa é o chamador, pelo mesmo
  // ehVendaSoDeProduto().
  if (ehVendaSoDeProduto(d)) {
    return [
      `Olá, ${primeiro}. Obrigado pela compra na Barbearia do Ju.`,
      '',
      montarCupom(d),
      '',
      'Qualquer dúvida sobre como usar o produto, é só me chamar por aqui que eu te oriento.',
    ].join('\n')
  }

  // v29.159.0 (pedido do Juliano, 09/09/2026): quem deixou caixinha recebe um agradecimento
  // à parte, logo na abertura. Sem emoji — regra da casa, e o teste desta mensagem confere.
  const caixinha = Number(d.caixinha || 0)
  // v29.188.0 (pergunta do Juliano, 15/09/2026: "quando eu concluir a barba do Juliano em
  // fidelidade vamos disparar alguma mensagem de agradecimento?"): quem usou o prêmio do cartão
  // recebe o agradecimento na abertura do próprio comprovante — é a mensagem que já sai na hora,
  // com o cliente na porta. Diz QUAL serviço foi por nossa conta (no combo só um é o prêmio) e
  // que o cartão recomeçou: a visita de hoje já vale o primeiro ponto do próximo. Sem emoji.
  // v29.309.0 — o programa de pontos foi encerrado (Juliano, 27/10/2026): o cartão NÃO recomeça mais.
  // Quem usa o prêmio está usando o último; a frase "o que você fez hoje já conta pro próximo" saiu.
  const usouPremio = !d.cortesia && (Number(d.descontoFidelidade || 0) > 0 || String(d.pagamentoServico || '').toLowerCase() === 'fidelidade')
  const qualPremio = String(d.fidelidadeServico || '').trim()
  // v29.365.0 (Juliano, 18/11/2026) — mensagem enxugada. Sai "à Barbearia do Ju" (ele acabou de sair daí) e
  // sai a frase dos "10 primeiros atendimentos": longa, falava do programa encerrado e saiu ERRADA no caso
  // Henrique (18/11), que usou o prêmio do amigo Marcello. Fica só o fato: o serviço foi por nossa conta.
  const agradecePremio = usouPremio
    ? ` ${qualPremio || 'O atendimento'} de hoje foi por nossa conta.`
    : ''
  return [
    `Olá, ${primeiro}. Obrigado pela visita.${agradecePremio}`,
    ...(caixinha > 0 ? [`E obrigado pela caixinha, ${primeiro}. Recebo com muita gratidão.`] : []),
    '',
    montarCupom(d),
    '',
    // v29.365.0 (ideia do Juliano, 18/11/2026) — o link do próximo agendamento vai em TODO comprovante, sem
    // pergunta: "quer remarcar?" no Concluir não funciona (o cliente responde "eu entro em contato"), o link
    // fica na conversa e ele toca quando quiser. Abre com o serviço de hoje já escolhido e com UTM para medir.
    'Para agendar o próximo, é só tocar aqui:',
    linkProximoAgendamento(d.servicoNome),
    '',
    'Como foi seu atendimento?',
    '*1* Satisfeito · *2* Insatisfeito',
  ].join('\n')
}

/** Slug igual ao do site (service-cart-v22-5.js): sem acento, minúsculo, hífen. */
export const slugServico = (texto = '') => String(texto || '')
  .normalize('NFD').replace(/[̀-ͯ]/g, '')
  .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')

export const linkProximoAgendamento = (servicoNome?: string) => {
  const slug = slugServico(servicoNome || '')
  const servico = slug && slug !== 'venda-de-produtos' ? `servico=${slug}&` : ''
  return `https://www.barbeariadoju.com.br/agendar/?${servico}utm_source=whatsapp&utm_medium=comprovante&utm_campaign=proximo_horario`
}

/**
 * v29.337.0 (caso Bruno, 03/11/2026) — atendimento alterado depois do Concluir (serviço, valor ou
 * pagamento): sai o cupom de novo, com o estado final, e sem a pesquisa 1/2 (ela já foi feita).
 */
export const montarMensagemComprovanteCorrigido = (d: DadosComprovante) =>
  [
    `${primeiroNome(d.clienteNome)}, segue o comprovante corrigido do seu atendimento. Por favor, desconsidere o anterior.`,
    '',
    montarCupom(d),
  ].join('\n')
