import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { duracaoDoGrupo, erroDaDivisao, formaPrincipal, lerPartes, totalCobrado } from '../_shared/pagamento-dividido.ts'

// Endpoint administrativo (exige Bearer token de sessão) — CORS restrito à mesma allowlist
// usada em contact-form/ju-ia-site, em vez de aceitar qualquer origem.
const ALLOWED_ORIGINS = new Set([
  'https://www.barbeariadoju.com.br',
  'https://barbeariadoju.com.br',
])

// Guardado por requisição (Deno.serve roda um handler por request, então uma variável de módulo
// reatribuída no início de cada chamada é segura aqui e evita ter que passar "origin" em toda
// chamada de json()/fail() já existente no arquivo).
let requestOrigin: string | null = null

const corsHeaders = (): Record<string, string> => ({
  'Access-Control-Allow-Origin': requestOrigin && ALLOWED_ORIGINS.has(requestOrigin) ? requestOrigin : 'https://www.barbeariadoju.com.br',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Content-Type': 'application/json; charset=utf-8',
  'Vary': 'Origin',
})

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: corsHeaders() })

const hash = async (value: string) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)))).map(b => b.toString(16).padStart(2, '0')).join('')
const newToken = () => Array.from(crypto.getRandomValues(new Uint8Array(24))).map(b => b.toString(16).padStart(2, '0')).join('')

const log = (stage: string, details: Record<string, unknown> = {}) =>
  console.log(`[admin-booking-status] ${stage}`, JSON.stringify(details))

const fail = (stage: string, message: string, status: number, details: Record<string, unknown> = {}) => {
  // Detalhes completos (incluindo stack traces e erros do Postgres) só vão para o log do servidor.
  // O cliente recebe apenas a mensagem genérica, o estágio e o request_id, para não vazar
  // informação interna que poderia ajudar um invasor a mapear o schema/lógica do banco.
  console.error(`[admin-booking-status] ${stage}`, JSON.stringify({ message, ...details }))
  return json({ error: message, stage, request_id: details.requestId ?? null }, status)
}

Deno.serve(async (request: Request) => {
  requestOrigin = request.headers.get('Origin')
  if (request.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders() })
  if (request.method !== 'POST') return fail('method', 'Método não permitido.', 405)

  const requestId = crypto.randomUUID()
  log('request_received', { requestId })

  try {
    const authorization = request.headers.get('Authorization') || ''
    if (!authorization.startsWith('Bearer ')) {
      return fail('authorization_header', 'Sessão administrativa ausente.', 401, { requestId })
    }

    const supabaseUrl = Deno.env.get('SUPABASE_URL') || ''
    const anonKey = Deno.env.get('SUPABASE_ANON_KEY') || ''
    const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || ''
    const emailSecret = Deno.env.get('EMAIL_WEBHOOK_SECRET') || ''
    const pushSecret = Deno.env.get('PUSH_WEBHOOK_SECRET') || ''

    if (!supabaseUrl || !anonKey || !serviceRoleKey) {
      return fail('environment', 'Configuração interna do Supabase incompleta.', 500, {
        requestId,
        hasSupabaseUrl: Boolean(supabaseUrl),
        hasAnonKey: Boolean(anonKey),
        hasServiceRoleKey: Boolean(serviceRoleKey),
      })
    }

    const authClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: authorization } },
      auth: { persistSession: false, autoRefreshToken: false },
    })

    const { data: authData, error: authError } = await authClient.auth.getUser()
    if (authError || !authData.user) {
      return fail('auth_get_user', 'Sessão administrativa inválida ou expirada.', 401, {
        requestId,
        authError: authError?.message || null,
      })
    }
    // v29.210.0 — sessão válida não basta: tem que ser admin (pendência da auditoria de 17/09).
    const { data: isAdmin } = await authClient.rpc('is_admin')
    // v29.400.0 — barbeiro parceiro (Dwight) com acesso próprio: NÃO é admin. Só pode concluir o atendimento
    // DELE, do dia, com forma de pagamento simples (e caixinha). O resto (desconto, prêmio, cortesia, produtos,
    // troca de serviço, cancelar) é do Juliano. Conferido de novo abaixo, depois de ler o agendamento.
    let partnerProfessionalId = ''
    if (isAdmin !== true) {
      const { data: me } = await authClient.rpc('partner_me')
      const p = Array.isArray(me) ? me[0] : null
      if (!p?.professional_id || p.is_owner) return fail('auth_not_admin', 'Acesso não autorizado.', 403, { requestId })
      partnerProfessionalId = String(p.professional_id)
    }

    let body: Record<string, unknown>
    try {
      body = await request.json()
    } catch (error) {
      return fail('request_json', 'Corpo da solicitação inválido.', 400, {
        requestId,
        cause: error instanceof Error ? error.message : String(error),
      })
    }

    const bookingId = String(body?.booking_id || '').trim()
    // status agora é opcional: a mesma function serve pra trocar status (fluxo original)
    // e/ou só atualizar os produtos vendidos de um agendamento já existente (site ou
    // balcão, em qualquer status) — pedido do Juliano pra registrar venda de produto
    // depois do fato, sem precisar que isso esteja amarrado a "concluir" o atendimento.
    const hasStatusChange = body?.status != null && String(body.status).trim() !== ''
    const status = hasStatusChange ? String(body.status).trim() : ''
    // v29.411.0 — pagamento dividido: [{method, amount}]. payment_method passa a ser a forma de maior valor.
    const divisao = body?.payment_split != null ? lerPartes(body.payment_split) : null
    if (divisao?.erro) return fail('validation_payment_split', divisao.erro, 400, { requestId })
    const paymentMethod = divisao ? formaPrincipal(divisao.partes) : body?.payment_method != null ? String(body.payment_method).trim() : ''
    // Forma de pagamento dos PRODUTOS, separada da do serviço (ex.: corte no Pix, água
    // comprada depois no Débito). Opcional — quando ausente, o produto é considerado
    // pago na mesma forma do serviço (nenhum registro antigo precisa ser migrado).
    const productsPaymentMethod = !divisao && body?.products_payment_method != null ? String(body.products_payment_method).trim() : ''
    // Controle manual (checkbox no "Concluir") de pedir avaliação no Google quando o
    // cliente responder satisfeito na pesquisa — o Juliano desmarca pra quem já sabe que
    // avaliou antes. Só um booleano puro, sem "trim" (não é string).
    const hasGoogleReviewChange = typeof body?.request_google_review === 'boolean'
    const requestGoogleReview = hasGoogleReviewChange ? Boolean(body.request_google_review) : true
    // v29.65.0 — clique "já avaliou no Google" no Concluir (pedido do Juliano, 22/08/2026):
    // grava no CADASTRO (customer_profiles) que o cliente já avaliou, pra nunca mais pedir —
    // customer_already_reviewed passou a ler esse flag (migration 128) — e desliga o pedido
    // deste atendimento. Booleano puro.
    const markGoogleReviewed = body?.mark_google_reviewed === true
    // v29.395.0 — "Quem atendeu" no Concluir (Dwight, parceiro desde 03/12/2026). A reserva já nasce com o
    // profissional da faixa de horário (trigger trg_bookings_professional_default); aqui só a troca manual.
    const professionalId = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(body?.professional_id || '')) ? String(body.professional_id) : ''
    // v29.20.0 — caixinha (gorjeta) e cortesia, vindas do modal "Concluir atendimento".
    // Caixinha fica FORA do faturamento (é do barbeiro), só registrada. Cortesia zera o
    // serviço na receita do Financeiro (tela trata) e o trigger de fidelidade pula o ponto.
    const tipAmountRaw = Number(body?.tip_amount)
    const hasTipAmount = Number.isFinite(tipAmountRaw) && tipAmountRaw > 0
    const tipAmount = hasTipAmount ? Math.round(tipAmountRaw * 100) / 100 : null
    const hasCourtesyChange = typeof body?.courtesy === 'boolean'
    const courtesy = hasCourtesyChange ? Boolean(body.courtesy) : false
    const courtesyReason = String(body?.courtesy_reason || '').trim().slice(0, 120)
    // v29.335.0 — crédito deixado pago (vai pra atendimento futuro, fora do faturamento de hoje) e observação que
    // sai no comprovante do cliente (caso Marcelo, 03/11/2026: R$ 50 a mais pelo corte do irmão, Davi).
    const creditRaw = Number(body?.credit_amount)
    const hasCredit = body?.credit_amount !== undefined && Number.isFinite(creditRaw) && creditRaw >= 0 && creditRaw <= 2000
    const creditAmount = hasCredit ? Math.round(creditRaw * 100) / 100 : 0
    const hasClientNote = typeof body?.client_note === 'string'
    const clientNote = hasClientNote ? body.client_note.replace(/\s+/g, ' ').trim().slice(0, 300) : ''
    // v29.138.0 — prêmio da fidelidade no Concluir (caso Joao, 05/09/2026). A tela manda
    // {name, price} do serviço que foi o prêmio. Convenção (migration 137): service_price
    // fica bruto, loyalty_discount = preço do serviço premiado, loyalty_free_service = qual.
    // Sem esse objeto, "fidelidade" como forma de pagamento = o serviço inteiro foi o prêmio.
    const rawFree = body?.loyalty_free_service && typeof body.loyalty_free_service === 'object' ? body.loyalty_free_service : null
    const loyaltyFreeService = rawFree && String(rawFree.name || '').trim()
      ? { name: String(rawFree.name).trim().slice(0, 120), price: Math.max(0, Number(rawFree.price || 0)) }
      : null
    if (rawFree && !loyaltyFreeService) return fail('validation_loyalty_free_service', 'Serviço do prêmio de fidelidade inválido.', 400, { requestId })
    // v29.162.0 — desconto manual no Concluir (caso Jessica, 09/09/2026: corte rápido fechado
    // pela metade, com manutenção semanal combinada). A tela manda {amount, reason} em R$.
    // Convenção (migration 147): service_price fica LÍQUIDO (o que foi pago), discount_amount
    // guarda o abatimento e discount_reason o motivo. Preço cheio = soma dos dois. A presença
    // do objeto é autoritativa: {amount:0} zera um desconto anterior.
    const rawDiscount = body?.discount && typeof body.discount === 'object' ? body.discount : null
    const hasDiscountChange = rawDiscount !== null
    const discountAmountRaw = Number(rawDiscount?.amount)
    const discountAmount = hasDiscountChange && Number.isFinite(discountAmountRaw) && discountAmountRaw > 0 ? Math.round(discountAmountRaw * 100) / 100 : 0
    const discountReason = String(rawDiscount?.reason || '').trim().slice(0, 120)
    const allowedStatuses = ['pending', 'confirmed', 'completed', 'no_show', 'cancelled']
    // v29.383.0 — 'prazo' (caso Filipe, 26/11/2026): corte feito hoje, pagamento combinado para outro dia.
    // Vem com payment_due_date (YYYY-MM-DD); o comprovante sai com a data e a chave Pix.
    const allowedPaymentMethods = ['pix', 'debito', 'credito', 'dinheiro', 'fidelidade', 'prazo']
    const paymentDueDate = /^\d{4}-\d{2}-\d{2}$/.test(String(body?.payment_due_date || '').trim()) ? String(body.payment_due_date).trim() : ''

    // selected_products (opcional): array de {name, price} — mesmo formato já usado em
    // create_public_booking_v15/phone_update_booking_products. products_price é sempre
    // recalculado aqui a partir da lista, nunca aceito pronto do cliente.
    const rawProducts = Array.isArray(body?.selected_products) ? body.selected_products : null
    const selectedProducts = rawProducts
      ? rawProducts
          .map((p: any) => ({ name: String(p?.name || '').trim(), price: Number(p?.price || 0) }))
          .filter((p: { name: string; price: number }) => p.name && Number.isFinite(p.price) && p.price >= 0)
      : null

    // Forma de pagamento agora também pode ser corrigida sozinha (sem trocar status) —
    // caso real: atendimento concluído às pressas sem escolher pagamento certo, ou um
    // atendimento que na hora não tinha forma de pagamento definida ainda.
    const hasPaymentMethodChange = paymentMethod !== ''
    const hasProductsPaymentMethodChange = productsPaymentMethod !== ''

    // Serviço realmente executado pode diferir do que foi agendado (ex.: cliente pediu
    // outro serviço na hora) — permite corrigir service_name/service_price/duration_minutes
    // do registro, tanto antes quanto depois de concluído. Vem como objeto {name,price,
    // duration_minutes} pra deixar explícito que os 3 andam juntos (não dá pra só mudar
    // o nome sem o preço/duração corretos).
    const rawService = body?.service && typeof body.service === 'object' ? body.service : null
    const serviceUpdate = rawService && String(rawService.name || '').trim()
      ? {
          name: String(rawService.name).trim(),
          price: Number(rawService.price || 0),
          duration_minutes: Number(rawService.duration_minutes || 0),
        }
      : null
    if (rawService && !serviceUpdate) return fail('validation_service', 'Serviço informado é inválido.', 400, { requestId })

    log('payload_validated', { requestId, bookingId, status, hasProducts: Boolean(selectedProducts), hasServiceUpdate: Boolean(serviceUpdate), userId: authData.user.id })

    if (!bookingId) return fail('validation_booking_id', 'Agendamento não informado.', 400, { requestId })
    const loyaltyDelta = Number(body?.loyalty_delta || 0)
    const markRecurring = Boolean(body?.mark_recurring)
    // v29.15.0: a tela manda o Nº TOTAL da visita (contando esta) digitado pelo Juliano;
    // a RPC converte pra prior_visits usando esta reserva como referência (migration 104).
    // mark_recurring segue aceito pra JS antigo em cache (?v= atrasado no PWA dele).
    const visitNumberRaw = Number(body?.visit_number)
    const visitNumber = Number.isFinite(visitNumberRaw) && visitNumberRaw >= 1 ? Math.floor(visitNumberRaw) : null
    // v29.98.0 — os extras agora podem vir SOZINHOS, sem troca de status: o botao
    // "ja e cliente" da tela de Atendimento (prior_visits) grava na hora, antes e
    // independente de concluir o atendimento.
    const wantsExtras = Boolean(loyaltyDelta || markRecurring || visitNumber !== null)
    if (!hasStatusChange && !selectedProducts && !hasPaymentMethodChange && !hasProductsPaymentMethodChange && !hasGoogleReviewChange && !serviceUpdate && !wantsExtras && !loyaltyFreeService && !hasDiscountChange) {
      return fail('validation_nothing_to_update', 'Informe um status, o serviço, os produtos ou a forma de pagamento a atualizar.', 400, { requestId })
    }
    if (hasStatusChange && !allowedStatuses.includes(status)) return fail('validation_status', 'Status inválido.', 400, { requestId, status })
    if (hasPaymentMethodChange && !allowedPaymentMethods.includes(paymentMethod)) {
      return fail('validation_payment_method', 'Forma de pagamento inválida.', 400, { requestId, paymentMethod })
    }
    if (hasProductsPaymentMethodChange && !allowedPaymentMethods.includes(productsPaymentMethod)) {
      return fail('validation_products_payment_method', 'Forma de pagamento dos produtos inválida.', 400, { requestId, productsPaymentMethod })
    }
    // Concluir um atendimento sempre exige a forma de pagamento — é o que alimenta o
    // relatório financeiro. Validado aqui também (não só na tela) porque o admin-booking-status
    // é chamado com a sessão do dono, mas nada impede outra chamada direta à function.
    // v29.20.0: cortesia é a exceção — atendimento por conta da casa não tem pagamento.
    // v29.233.0: atendimento 100% coberto pelo Clube do Ju também não tem pagamento — conferido
    // logo abaixo, depois de ler o agendamento (a tela manda club_coverage:true).
    const pedeClube = body?.club_coverage === true
    if (hasPaymentMethodChange && paymentMethod === 'prazo') {
      const hojeSP = new Date(Date.now() - 3 * 3600 * 1000).toISOString().slice(0, 10)
      const limite = new Date(Date.now() - 3 * 3600 * 1000 + 90 * 86400 * 1000).toISOString().slice(0, 10)
      if (!paymentDueDate) return fail('validation_payment_due_date', 'Informe até que dia o cliente vai pagar.', 400, { requestId })
      if (paymentDueDate < hojeSP || paymentDueDate > limite) return fail('validation_payment_due_date', 'A data de pagamento precisa ser de hoje até 90 dias.', 400, { requestId, paymentDueDate })
    }
    if (hasStatusChange && status === 'completed' && !hasPaymentMethodChange && !courtesy && !pedeClube) {
      return fail('validation_payment_method', 'Informe a forma de pagamento para concluir o atendimento.', 400, { requestId, paymentMethod })
    }

    const admin = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    })

    const { data: current, error: currentError } = await admin
      .from('bookings')
      .select('*')
      .eq('id', bookingId)
      .maybeSingle()

    if (currentError) {
      return fail('booking_lookup', 'Erro ao consultar o agendamento.', 400, {
        requestId,
        dbCode: currentError.code,
        dbMessage: currentError.message,
        dbDetails: currentError.details,
        dbHint: currentError.hint,
      })
    }

    if (!current) return fail('booking_not_found', 'Agendamento não encontrado.', 404, { requestId, bookingId })

    if (partnerProfessionalId) {
      const permitidas = new Set(['booking_id', 'status', 'payment_method', 'tip_amount'])
      const extras = Object.keys(body || {}).filter((k) => !permitidas.has(k))
      if (extras.length) return fail('partner_fields', 'Esta alteração é feita pelo Juliano.', 403, { requestId, extras })
      if (status !== 'completed') return fail('partner_status', 'Pelo seu acesso dá só para concluir o atendimento.', 403, { requestId })
      if (!['pix', 'debito', 'credito', 'dinheiro'].includes(paymentMethod)) return fail('partner_payment', 'Escolha Pix, débito, crédito ou dinheiro.', 400, { requestId })
      if (String(current.professional_id || '') !== partnerProfessionalId) return fail('partner_not_yours', 'Este atendimento não está no seu nome.', 403, { requestId })
      const hojeSP = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
      if (String(current.booking_date) !== hojeSP) return fail('partner_not_today', 'Só dá para concluir atendimento de hoje.', 403, { requestId })
      if (!['pending', 'confirmed'].includes(String(current.status))) return fail('partner_state', 'Este atendimento já foi concluído ou cancelado.', 400, { requestId })
      const { data: bloqueio } = await admin.rpc('partner_booking_blocker', { p_booking_id: bookingId })
      if (bloqueio) return fail('partner_blocked', `${bloqueio}: este atendimento o Juliano conclui.`, 403, { requestId })
    }

    log('booking_loaded', { requestId, bookingId, currentStatus: current.status, customerEmail: Boolean(current.customer_email) })

    if (hasStatusChange && status === 'cancelled' && !['pending', 'confirmed'].includes(current.status)) {
      return fail('cancellation_state', 'Este agendamento não pode mais ser cancelado.', 400, {
        requestId,
        currentStatus: current.status,
      })
    }

    let rebookingToken = ''
    const updatePayload: Record<string, unknown> = { updated_at: new Date().toISOString() }
    if (hasStatusChange) updatePayload.status = status
    if (hasPaymentMethodChange) updatePayload.payment_method = paymentMethod
    if (hasPaymentMethodChange && paymentMethod === 'prazo') updatePayload.payment_due_date = paymentDueDate
    if (hasProductsPaymentMethodChange) updatePayload.products_payment_method = productsPaymentMethod
    if (professionalId && professionalId !== current.professional_id) {
      const { data: prof } = await admin.from('professionals').select('id').eq('id', professionalId).eq('status', 'ativo').maybeSingle()
      if (!prof) return fail('validation_professional', 'Profissional não encontrado ou inativo.', 400, { requestId, professionalId })
      updatePayload.professional_id = professionalId
    }
    if (hasGoogleReviewChange) updatePayload.request_google_review = requestGoogleReview
    if (markGoogleReviewed) {
      updatePayload.request_google_review = false
      const d = String(current.customer_phone || '').replace(/\D/g, '')
      // v29.94.0 — chave canonica (ultimos 8 digitos, regra da funcao phone_key() do banco)
      // no lugar do OR de tres formatos: se o telefone tivesse sido salvo em qualquer outra
      // variacao, a marca de 'ja avaliou' nao colava na ficha e o cliente era convidado de novo.
      const chave = (d.length >= 11 && d.length <= 13) ? d.slice(-8) : null
      const agora = new Date().toISOString()
      const { error: reviewedError } = await admin
        .from('customer_profiles')
        .update({ google_reviewed: true, google_reviewed_at: agora, google_review_declared_at: agora, updated_at: agora })
        .eq('phone_key', chave)
      if (reviewedError) console.error('[admin-booking-status] mark_google_reviewed', reviewedError)
    }
    if (hasTipAmount) updatePayload.tip_amount = tipAmount
    if (hasCredit) updatePayload.credit_amount = creditAmount
    if (hasClientNote) updatePayload.client_note = clientNote || null
    if (hasCourtesyChange) {
      updatePayload.courtesy = courtesy
      updatePayload.courtesy_reason = courtesy ? (courtesyReason || null) : null
    }
    if (hasStatusChange && status === 'cancelled') {
      rebookingToken = newToken()
      updatePayload.rebooking_token_hash = await hash(rebookingToken)
      updatePayload.rebooking_expires_at = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString()
    }
    if (selectedProducts) {
      updatePayload.selected_products = selectedProducts
      updatePayload.products_price = selectedProducts.reduce((a, p) => a + p.price, 0)
    }
    // v29.162.0 — preço do serviço em três tempos: cheio (tabela), desconto manual, líquido.
    //   cheio    = o que a tela mandou no `service` (soma dos serviços de tabela) ou, sem
    //              troca de serviço, o gravado reconstruído (líquido + desconto guardado);
    //   desconto = o do pedido, se veio; senão o que já estava — e é PRESERVADO quando só o
    //              serviço muda (o "✎ Editar" corrige o serviço e não conhece o desconto;
    //              sem isso, editar Corte→Corte+Sobrancelha devolvia o preço cheio calado);
    //   líquido  = cheio − desconto, nunca negativo. É o que vai em service_price.
    // v29.233.0 — Clube do Ju: o abatimento do Clube foi calculado pelo banco na hora do agendamento
    // (club_quote) e não é mexido pelo Concluir. A tela sempre manda o objeto de desconto (mesmo
    // com 0), e sem esta guarda o Concluir apagaria a cobertura e cobraria o serviço inteiro.
    const clubeCobre = Boolean(current.club_subscription_id)
    const aplicaDesconto = hasDiscountChange && !clubeCobre
    if (hasStatusChange && status === 'completed' && !hasPaymentMethodChange && !courtesy && pedeClube) {
      const liquido = Number(current.service_price || 0) + Number(current.products_price || 0)
      if (!clubeCobre || liquido > 0) {
        return fail('validation_payment_method', 'Informe a forma de pagamento para concluir o atendimento.', 400, { requestId, paymentMethod })
      }
    }
    const descontoAtual = Math.max(0, Number(current.discount_amount || 0))
    const precoCheio = Math.max(0, serviceUpdate ? serviceUpdate.price : Number(current.service_price || 0) + descontoAtual)
    const descontoFinal = Math.min(precoCheio, aplicaDesconto ? discountAmount : descontoAtual)
    const precoLiquido = Math.round(Math.max(0, precoCheio - descontoFinal) * 100) / 100
    if (serviceUpdate) {
      updatePayload.service_name = serviceUpdate.name
      updatePayload.service_price = precoLiquido
      updatePayload.duration_minutes = serviceUpdate.duration_minutes
    }
    if (aplicaDesconto || (serviceUpdate && descontoAtual > 0)) {
      updatePayload.service_price = precoLiquido
      updatePayload.discount_amount = descontoFinal
      updatePayload.discount_reason = descontoFinal > 0 ? ((aplicaDesconto ? discountReason : String(current.discount_reason || '')) || null) : null
    }
    // v29.138.0 — prêmio da fidelidade. Três entradas possíveis, uma saída só:
    //   (a) a tela mandou o serviço premiado → desconto = preço dele (limitado ao serviço);
    //   (b) pagamento 'fidelidade' sem objeto → o serviço inteiro foi o prêmio;
    //   (c) pagamento em dinheiro/cartão/Pix sem objeto → nenhum prêmio (zera resíduo).
    // v29.162.0: o teto do prêmio é o preço LÍQUIDO — não dá pra premiar mais do que se cobrou.
    if (hasPaymentMethodChange || loyaltyFreeService) {
      const precoServico = precoLiquido
      if (loyaltyFreeService) {
        updatePayload.loyalty_discount = Math.min(loyaltyFreeService.price, precoServico)
        updatePayload.loyalty_free_service = loyaltyFreeService.name
      } else if (paymentMethod === 'fidelidade') {
        updatePayload.loyalty_discount = precoServico
        updatePayload.loyalty_free_service = String(serviceUpdate ? serviceUpdate.name : current.service_name || '') || null
      } else if (hasPaymentMethodChange && !current.loyalty_reward_id) {
        updatePayload.loyalty_discount = 0
        updatePayload.loyalty_free_service = null
      }
    }

    // v29.411.0 — grupo grande (3 luzes = 300 min): ver duracaoDoGrupo.
    if (serviceUpdate) {
      const concluido = (hasStatusChange ? status : current.status) === 'completed'
      const fim = current.completed_at ? new Date(current.completed_at).getTime() : Date.now()
      const decorridos = (fim - new Date(`${current.booking_date}T${String(current.start_time).slice(0, 5)}:00-03:00`).getTime()) / 60000
      updatePayload.duration_minutes = duracaoDoGrupo(serviceUpdate.duration_minutes, Number(current.duration_minutes || 0), String(current.start_time), concluido, decorridos)
    }
    // v29.411.0 — a divisão tem que fechar com o total; trocar para uma forma só apaga a divisão; e mudar serviço ou
    // produto sem refazer a divisão é recusado, senão ela ficaria com a soma antiga.
    const comoFica = { ...current, ...updatePayload }
    if (divisao) {
      const erroDivisao = erroDaDivisao(divisao.partes, comoFica)
      if (erroDivisao) return fail('validation_payment_split', erroDivisao, 400, { requestId, bookingId })
      updatePayload.payment_split = divisao.partes
      updatePayload.products_payment_method = null
    } else if (current.payment_split) {
      if (hasPaymentMethodChange || comoFica.courtesy) updatePayload.payment_split = null
      else if (totalCobrado(comoFica) !== totalCobrado(current)) return fail('validation_payment_split', 'O total mudou. Refaça a divisão do pagamento.', 400, { requestId, bookingId })
    }

    const { data: updated, error: updateError } = await admin
      .from('bookings')
      .update(updatePayload)
      .eq('id', bookingId)
      .select('*')
      .maybeSingle()

    if (updateError) {
      return fail('booking_update', 'Erro ao atualizar o agendamento.', 400, {
        requestId,
        dbCode: updateError.code,
        dbMessage: updateError.message,
        dbDetails: updateError.details,
        dbHint: updateError.hint,
      })
    }

    if (!updated) {
      return fail('booking_update_empty', 'O agendamento não foi atualizado.', 409, { requestId, bookingId })
    }

    log('booking_updated', { requestId, bookingId, newStatus: updated.status })

    // Trilha de auditoria: registra a mudança de status, serviço, produtos e/ou forma de
    // pagamento no histórico do cliente, para o dono ter rastreabilidade de quem/quando
    // alterou o agendamento. Não bloqueia a resposta se falhar.
    const isStatusChange = hasStatusChange && current.status !== status
    if (isStatusChange || selectedProducts || serviceUpdate || hasPaymentMethodChange || hasProductsPaymentMethodChange || hasGoogleReviewChange) {
      try {
        const statusLabels: Record<string, string> = {
          pending: 'aguardando confirmação',
          confirmed: 'confirmado',
          completed: 'concluído',
          no_show: 'não compareceu',
          cancelled: 'cancelado',
        }
        const { data: customer } = await admin
          .from('customer_profiles')
          .select('id')
          // v29.94.0 — mesma chave canonica usada no resto do sistema
          .eq('phone_key', (() => { const n = String(current.customer_phone || '').replace(/\D/g, ''); return (n.length >= 11 && n.length <= 13) ? n.slice(-8) : null })())
          .maybeSingle()
        const title = isStatusChange
          ? `Agendamento marcado como ${statusLabels[status] || status}`
          : serviceUpdate
            ? `Serviço do atendimento corrigido para ${serviceUpdate.name}`
            : selectedProducts
              ? 'Produtos do atendimento atualizados'
              : 'Forma de pagamento do atendimento atualizada'
        await admin.from('customer_timeline').insert({
          customer_id: customer?.id ?? null,
          booking_id: bookingId,
          event_type: isStatusChange ? 'booking_status_changed' : 'booking_details_updated',
          title,
          details: {
            from: current.status,
            to: hasStatusChange ? status : current.status,
            service: serviceUpdate ?? undefined,
            products: selectedProducts ?? undefined,
            payment_method: hasPaymentMethodChange ? paymentMethod : undefined,
            payment_split: divisao ? divisao.partes : undefined,
            products_payment_method: hasProductsPaymentMethodChange ? productsPaymentMethod : undefined,
            // v29.162.0 — desconto manual fica na trilha: quanto abateu, do que, e por quê.
            discount: hasDiscountChange && descontoFinal > 0 ? { amount: descontoFinal, list_price: precoCheio, reason: discountReason || null } : undefined,
            changed_by: authData.user.id,
            booking_date: current.booking_date,
            start_time: current.start_time,
          },
        })
      } catch (timelineError) {
        console.error('[admin-booking-status] timeline_log_failed', JSON.stringify({ requestId, bookingId, error: timelineError instanceof Error ? timelineError.message : String(timelineError) }))
      }
    }

    // v29.12.0 — extras da conclusão (pontos do cartão de papel + "cliente recorrente")
    // MIGRARAM da tela pra cá. Antes o admin-v15-4-agenda.js chamava admin_apply_completion_extras
    // direto do navegador logo depois desta function; em 11/08/2026 o Juliano concluiu 3
    // atendimentos marcando as duas coisas e NADA foi gravado (Caio/Rafael/Deisler seguiram
    // com 1 ponto e "1ª visita"), sem erro visível pra ele. Chamando aqui, com o MESMO JWT
    // de admin que já foi validado acima (authClient, não service_role — a RPC exige
    // is_admin(), que depende do auth.uid() do Juliano), o resultado entra na resposta e o
    // erro aparece no log da function em vez de morrer num alert que passa batido.
    let extras: { attempted: boolean; applied: boolean; error: string } = { attempted: false, applied: false, error: '' }
    if (wantsExtras && (!hasStatusChange || status === 'completed')) {
      extras.attempted = true
      const { error: extrasError } = await authClient.rpc('admin_apply_completion_extras', {
        p_phone: String(current.customer_phone || ''),
        p_customer_name: String(current.customer_name || ''),
        p_loyalty_delta: Number.isFinite(loyaltyDelta) ? loyaltyDelta : 0,
        p_mark_recurring: markRecurring,
        p_visit_number: visitNumber,
        p_booking_id: bookingId,
      })
      extras.applied = !extrasError
      if (extrasError) {
        extras.error = extrasError.message || 'Falha ao aplicar os extras.'
        console.error('[admin-booking-status] completion_extras_failed', JSON.stringify({ requestId, bookingId, loyaltyDelta, markRecurring, visitNumber, dbCode: extrasError.code, dbMessage: extrasError.message, dbDetails: extrasError.details, dbHint: extrasError.hint }))
      } else {
        log('completion_extras_applied', { requestId, bookingId, loyaltyDelta, markRecurring, visitNumber })
      }
    }

    // v29.32.0 — cota-parte do profissional-parceiro, gerada na conclusão do atendimento.
    //
    // Fica aqui, e não numa rotina noturna, por um motivo concreto: é neste instante que
    // existem juntos o valor final, a forma de pagamento e os produtos vendidos. Qualquer
    // apuração posterior teria que reconstruir isso, e é exatamente onde erro de repasse
    // nasce — dinheiro do parceiro calculado sobre dado remontado depois.
    //
    // record_booking_shares é idempotente (índice único por booking+tipo+produto), então
    // reabrir e concluir de novo o mesmo atendimento não paga duas vezes. Roda com
    // service_role porque a função é revogada de `authenticated`: quem calcula repasse é o
    // sistema, nunca uma sessão de navegador.
    //
    // Falha aqui NÃO derruba a conclusão do atendimento: o cliente já está de pé, e o
    // lançamento pode ser refeito depois pela aba Equipe. Some no log, não na cara do
    // Juliano no meio do expediente.
    let shares: { attempted: boolean; entries: number; error: string } = { attempted: false, entries: 0, error: '' }
    if (hasStatusChange && status === 'completed') {
      shares.attempted = true
      try {
        const { data: sharesData, error: sharesError } = await admin.rpc('record_booking_shares', { p_booking_id: bookingId })
        if (sharesError) throw sharesError
        shares.entries = Number(sharesData || 0)
        log('shares_recorded', { requestId, bookingId, entries: shares.entries })
      } catch (sharesErr) {
        shares.error = String((sharesErr as { message?: string })?.message || sharesErr)
        console.error('[admin-booking-status] shares_failed', JSON.stringify({ requestId, bookingId, error: shares.error }))
      }
    }

    // v29.411.0 — forma corrigida depois de concluir: refaz o dinheiro que o parceiro tem a entregar no dia.
    if (!hasStatusChange && hasPaymentMethodChange && updated.status === 'completed' && updated.professional_id) {
      const { data: prof } = await admin.from('professionals').select('is_owner').eq('id', updated.professional_id).maybeSingle()
      if (prof && !prof.is_owner) {
        const { error: cashError } = await admin.rpc('refresh_cash_due', { p_professional_id: updated.professional_id, p_date: updated.booking_date })
        if (cashError) console.error('[admin-booking-status] refresh_cash_due', cashError.message)
      }
    }

    // v29.12.0 — pesquisa de satisfação NA HORA da conclusão (caso Deisler, 11/08/2026).
    // O trigger do banco já cria a experience_request com scheduled_for=agora, mas quem
    // ENVIA é o cron satisfaction-dispatch, que roda de 15 em 15 min — o cliente saía da
    // cadeira e a pesquisa só chegava até 15 minutos depois (nesse caso, 7 min), tempo
    // suficiente pro Juliano achar que o mecanismo tinha falhado e mandar o pedido de
    // avaliação na mão. Agora a conclusão chama o dispatch imediatamente; o cron continua
    // existindo como rede de segurança (se esta chamada falhar, o próximo ciclo pega).
    // Fire-and-forget de propósito: nada aqui pode atrasar ou derrubar a resposta da tela.
    if (hasStatusChange && status === 'completed' && emailSecret) {
      fetch(`${supabaseUrl}/functions/v1/satisfaction-dispatch`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-webhook-secret': emailSecret },
        // v29.121.0 — immediate:true é a EXCEÇÃO ao horário de silêncio das 20h (pedido do
        // Juliano, 03/09/2026): o comprovante do que o cliente acabou de pagar sai agora,
        // mesmo às 21h, pra qualquer dúvida de valor ser resolvida ainda na porta da
        // barbearia. Vale só para ESTE booking e só para atendimento do dia — o cron
        // continua respeitando o silêncio integralmente (ver satisfaction-dispatch).
        body: JSON.stringify({ source: 'admin-booking-status', booking_id: bookingId, immediate: true }),
      })
        .then(() => log('satisfaction_dispatch_triggered', { requestId, bookingId }))
        .catch((dispatchError) => console.error('[admin-booking-status] satisfaction_dispatch', JSON.stringify({ requestId, bookingId, error: dispatchError instanceof Error ? dispatchError.message : String(dispatchError) })))
    }

    let email = { attempted: false, sent: false, skipped: false, error: '' }

    if (status === 'cancelled') {
      if (!current.customer_email) {
        email = { attempted: false, sent: false, skipped: true, error: '' }
        log('email_skipped_no_customer_email', { requestId, bookingId })
      } else if (!emailSecret) {
        email = { attempted: false, sent: false, skipped: false, error: 'EMAIL_WEBHOOK_SECRET não configurado.' }
        console.error('[admin-booking-status] email_secret_missing', JSON.stringify({ requestId, bookingId }))
      } else {
        email.attempted = true
        try {
          const response = await fetch(`${supabaseUrl}/functions/v1/booking-email`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'x-webhook-secret': emailSecret,
            },
            body: JSON.stringify({
              booking_id: bookingId,
              event_type: 'booking_cancelled',
              cancelled_by: 'admin',
              notify_admin: false,
              rebooking_token: rebookingToken,
            }),
          })

          const responseText = await response.text()
          let result: Record<string, unknown> = {}
          try { result = responseText ? JSON.parse(responseText) : {} } catch { result = { raw: responseText } }

          email.sent = response.ok && result?.ok !== false
          if (!email.sent) {
            email.error = String(result?.error || `Falha no envio (${response.status}).`)
            console.error('[admin-booking-status] booking_email_failed', JSON.stringify({
              requestId,
              bookingId,
              status: response.status,
              response: result,
            }))
          } else {
            log('booking_email_sent', { requestId, bookingId })
          }
        } catch (error) {
          email.error = error instanceof Error ? error.message : 'Falha ao chamar booking-email.'
          console.error('[admin-booking-status] booking_email_exception', JSON.stringify({ requestId, bookingId, error: email.error }))
        }
      }
    }

    // Aviso de vaga aberta: se alguém está na lista de espera esperando exatamente
    // este dia/turno, avisa o dono para poder oferecer o encaixe. Não bloqueia a resposta.
    if (status === 'cancelled' && pushSecret) {
      try {
        const { data: waiting } = await admin.rpc('waitlist_matches_for_slot', {
          p_date: current.booking_date,
          p_start_time: current.start_time,
        })
        if (Array.isArray(waiting) && waiting.length) {
          const names = waiting.slice(0, 3).map((w: any) => w.customer_name).join(', ')
          const extra = waiting.length > 3 ? ` +${waiting.length - 3}` : ''
          const dateLabel = String(current.booking_date).split('-').reverse().join('/')
          const timeLabel = String(current.start_time).slice(0, 5)
          await fetch(`${supabaseUrl}/functions/v1/send-push`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'x-webhook-secret': pushSecret },
            body: JSON.stringify({
              custom: {
                title: '🎉 Vaga aberta — tem gente esperando!',
                body: `${dateLabel} às ${timeLabel} abriu. ${names}${extra} está(ão) na lista de espera para esse dia.`,
                url: '/admin-espera.html?app=1',
                tag: `waitlist-slot-${bookingId}`,
              },
            }),
          }).catch((pushError) => console.error('[admin-booking-status] waitlist_push', pushError))
        }
      } catch (waitlistError) {
        console.error('[admin-booking-status] waitlist_check', waitlistError)
      }
    }

    return json({ ok: true, request_id: requestId, booking: updated, email, extras, shares })
  } catch (error) {
    return fail('unexpected', error instanceof Error ? error.message : 'Falha ao atualizar o agendamento.', 500, {
      requestId,
      stack: error instanceof Error ? error.stack : null,
    })
  }
})
