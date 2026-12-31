// Simulador da JuIA (v29.212.0) — roda o ju-ia-site INTEIRO no computador, com o banco e o modelo
// trocados por dublês. Nada sai daqui: nem banco de produção, nem WhatsApp, nem OpenAI.
//
//   deno run --allow-env --allow-read --config tests/juia-sim/deno.json tests/juia-sim/rodar.ts
//
// Cada cenário é um caso real da análise de erros de 19/09/2026, com nomes FICTÍCIOS (o repositório
// é público). O modelo é roteirizado: devolve o JSON que o modelo de verdade devolveu (ou devolveria)
// naquele turno — o que se testa é a camada de código em volta dele, que é onde os erros moravam.

import { chamadas, respostas } from './mock-supabase.ts'

// ---- dublês de ambiente -------------------------------------------------------------------------
Deno.env.set('SUPABASE_URL', 'https://simulador.local')
Deno.env.set('SUPABASE_SERVICE_ROLE_KEY', 'chave-do-simulador')
Deno.env.set('OPENAI_API_KEY', 'sk-simulador')
Deno.env.set('PUSH_WEBHOOK_SECRET', 'push-simulador')

let handler: ((r: Request) => Promise<Response>) | null = null
Object.defineProperty(Deno, 'serve', { value: (h: any) => { handler = h; return {} }, configurable: true, writable: true })

let respostaDoModelo: any = { reply: 'Como posso ajudar?', intent: 'other', updates: {}, handoff: false }
const saidas: { url: string; body: any }[] = []
globalThis.fetch = (async (input: any, init?: any) => {
  const url = String(input?.url || input)
  const body = init?.body ? (() => { try { return JSON.parse(String(init.body)) } catch { return init.body } })() : null
  if (url.includes('api.openai.com')) {
    return new Response(JSON.stringify({ output_text: JSON.stringify(respostaDoModelo) }), { status: 200 })
  }
  saidas.push({ url, body })
  return new Response(JSON.stringify({ ok: true }), { status: 200 })
}) as typeof fetch

await import('../../supabase/functions/ju-ia-site/index.ts')
if (!handler) throw new Error('ju-ia-site não registrou o Deno.serve')

// ---- datas (sempre relativas a hoje, no fuso de São Paulo) ---------------------------------------
const hoje = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date())
const somar = (iso: string, n: number) => { const d = new Date(iso + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10) }
const proxima = (wd: number) => { for (let i = 0; i < 7; i++) { const d = somar(hoje, i); if (new Date(d + 'T12:00:00Z').getUTCDay() === wd) return d } return hoje }
const amanha = somar(hoje, 1)
const segunda = proxima(1), terca = proxima(2)
// dia1/dia2: os dois próximos dias de terça a sexta (dias abertos comuns), a partir de amanhã
const diasAbertos: string[] = []
for (let i = 1; i < 14 && diasAbertos.length < 2; i++) { const d = somar(hoje, i); const w = new Date(d + 'T12:00:00Z').getUTCDay(); if (w >= 2 && w <= 5) diasAbertos.push(d) }
const [dia1, dia2] = diasAbertos

// ---- catálogo (público, do banco em 19/09/2026) ---------------------------------------------------
const catalogo = [
  ['Corte + Lavagem', 50, 50, 'corte'], ['Corte de cabelo', 40, 45, 'corte'], ['Raspar a cabeça', 40, 40, 'corte'],
  ['Corte de cabelo infantil', 40, 40, 'corte'], ['Corte + Barba na navalha com toalha quente', 80, 70, 'combo'],
  ['Corte + Barba Express', 65, 60, 'combo'], ['Corte + Lavagem + Barba Express', 70, 80, 'combo'], ['Raspar a cabeça + Barba Express', 60, 70, 'combo'], ['Barboterapia com vaporizador de ozônio', 50, 50, 'barba'],
  ['Barba na navalha com toalha quente', 40, 40, 'barba'], ['Barba Express', 25, 30, 'barba'],
  ['Pezinho (acabamento)', 15, 15, 'adicional'], ['Sobrancelha Masculina', 15, 15, 'adicional'],
  ['Depilação nasal (cera quente)', 25, 30, 'adicional'], ['Depilação orelhas', 25, 30, 'adicional'],
  ['Freestyle (risquinho)', 15, 15, 'adicional'],
  ['Nevou / Platinado', 150, 130, 'quimica'], ['Luzes', 120, 100, 'quimica'], ['Alisamento / Relaxamento', 70, 55, 'quimica'],
  ['Pigmentação Capilar (Tintura)', 50, 40, 'quimica'], ['Pigmentação de Barba', 35, 30, 'pigmentacao'],
].map(([name, price, duration_minutes, upsell_tag]) => ({ name, price, duration_minutes, upsell_tag, sales_pitch: '' }))

type Cenario = {
  msg: string; state?: any; history?: any[]; ai?: any
  contexto?: any; futuros?: any[]; vagas?: Record<string, string[]>; concluidos?: any[]; nomeWhats?: string
  bloqueiosHoje?: any[] // schedule_blocks manuais de hoje (v29.362.0)
  fechados?: string[] // dias com "Fechar o dia inteiro" marcado no admin (viagem, folga, feriado)
  estendidoOk?: boolean // resposta do extended_close_slot_ok (horário livre fora da grade/do expediente)
  jaConvidadoIG?: boolean // já existe mensagem com o @barbeariadoju_ para este telefone
  emAndamento?: any[] // phone_current_bookings: horário de hoje que já começou (há até 2h)
  clube?: any // assinatura viva do Clube do Ju (club_subscriptions)
  clubeCobre?: boolean // o banco cobriu o horário recém-criado (trg_zz_club_before_insert)
  clubeMotivo?: string // club_quote: motivo de não cobrir
  clubeVendas?: boolean // club_settings.vendas_abertas
  faltas?: any[] // phone_missed_bookings: no_show dos últimos 2 dias (v29.329.0)
  totalFaltas?: number // phone_no_show_count: todas as faltas do telefone (v29.340.0; padrão = faltas.length)
  bloqueado?: boolean // is_customer_blocked_v2
  agendaCheia?: boolean // is_agenda_cheia (v29.436.0)
  buracos?: any[] // encaixes_possiveis: buracos da agenda onde um encaixe apertado caberia (v29.326.0)
  sinalCancel?: boolean // sinal_cancelamentos_ativo: dois últimos = falta/cancelamento em cima da hora
  sinalFixo?: boolean // sinal_fixo_ativo: sinal de 50% por decisão do Juliano (v29.381.0)
  cancelado?: string // service_name devolvido pelo whatsapp_cancel_booking (padrão: Corte de cabelo)
  reservaErro?: string // create_public_booking_v15 recusa com esta mensagem (ex.: 'Horário indisponível')
  vagasPorDuracao?: (min: number) => string[] // get_available_slots que depende da duração pedida
  parecida?: any // adotar_reserva_numero_parecido: reserva feita com um dígito errado (v29.410.0)
  agoraLivre?: string // horario_agora: a cadeira está livre nos próximos minutos (v29.443.0)
  diasExtras?: string[] // dias_abertos_extra: segunda fixa, dia avulso (v29.445.0)
  abreExtra?: string // hora em que o dia extra abre (schedule_blocks), ex.: '14:00:00'
  futurosDe?: Record<string, any[]> // reservas em OUTROS telefones (v29.448.0)
  nomes?: any[] // bookings por id: { id, customer_name }
  fechamento?: Record<string, string> // closing_rule.latest_end por dia esticado pelo Juliano (v29.392.0)
}
const turno = async (c: Cenario) => {
  chamadas.length = 0; saidas.length = 0
  respostaDoModelo = { reply: 'Como posso ajudar?', intent: 'other', updates: {}, handoff: false, ...(c.ai || {}) }
  respostas.tabela = {
    services: () => catalogo, service_price_changes: () => [], products: () => [], marketing_memory: () => [],
    schedule_blocks: (q) => q.filtros?.some((f: any) => f[0] === 'eq' && f[1] === 'all_day' && f[2] === true)
      ? (c.fechados || []).map((d) => ({ block_date: d, reason: 'Viagem do Juliano' }))
      : q.filtros?.some((f: any) => f[0] === 'eq' && f[1] === 'source' && f[2] === 'manual') ? (c.bloqueiosHoje || [])
      : c.abreExtra && q.filtros?.some((f: any) => f[1] === 'all_day' && f[2] === false) ? [{ start_time: '08:00:00', end_time: c.abreExtra }] : [],
    customer_benefits: () => [], site_chat_messages: () => null, conversation_leads: () => null,
    customer_profiles: () => [], whatsapp_attribution: () => [],
    bookings: (q) => q.op === 'select' && c.nomes && q.filtros?.some((f: any) => f[0] === 'in' && f[1] === 'id') ? c.nomes.filter((n) => q.filtros!.some((f: any) => f[1] === 'id' && f[2].includes(n.id))) : q.op === 'select' ? (q.filtros?.some((f: any) => f[0] === 'eq' && f[1] === 'status' && f[2] === 'completed') ? (c.concluidos || [])
      : q.filtros?.some((f: any) => f[0] === 'eq' && f[1] === 'id' && f[2] === 'bk-novo') && q.filtros?.some((f: any) => f[0] === 'single')
        ? { service_price: 0, discount_amount: 50, discount_reason: c.clubeCobre ? 'Clube do Ju' : null, club_subscription_id: c.clubeCobre ? 'sub1' : null }
        : [{ id: 'bk-novo' }]) : null,
    club_settings: () => ({ vendas_abertas: c.clubeVendas === true }),
    club_subscriptions: () => (c.clube ? { id: 'sub1', code: 'CJ-TESTE1', plan_id: 'clube-corte', visits_per_cycle: 2, current_cycle_start: hoje, current_cycle_end: somar(hoje, 29), cancel_at_cycle_end: false, fixed_weekday: null, fixed_time: null, ...c.clube } : null),
    club_plans: () => ({ name: 'Clube Corte' }),
    return_invites: () => null,
    whatsapp_messages: () => (c.jaConvidadoIG ? [{ id: 'm1' }] : []),
  }
  respostas.rpc = {
    dias_abertos_extra: () => (c.diasExtras || []).map((d) => ({ dia: d })),
    get_customer_commercial_context: () => c.contexto || {},
    phone_upcoming_bookings: (a: any) => c.futurosDe?.[a.p_phone] || (c.futurosDe && a.p_phone !== '5511900000001' ? [] : c.futuros || []),
    phone_current_bookings: () => c.emAndamento || [],
    adotar_reserva_numero_parecido: () => (c.parecida ? [c.parecida] : []),
    phone_match_key: () => '1100000001',
    club_quote: () => [{ eligible: false, reason: c.clubeMotivo || null }],
    get_available_slots: (a: any) => (c.vagasPorDuracao ? c.vagasPorDuracao(a.p_duration_minutes) : ((c.vagas || {})[a.p_date] || [])).map((t) => ({ slot_time: t + ':00' })),
    get_available_slots_excluding: (a: any) => ((c.vagas || {})[a.p_date] || []).map((t) => ({ slot_time: t + ':00' })),
    extended_close_slot_ok: () => Boolean(c.estendidoOk),
    create_public_booking_v15: () => (c.reservaErro ? { data: null, error: { message: c.reservaErro } } : { data: 'bk-novo', error: null }),
    horario_agora: () => (c.agoraLivre ? c.agoraLivre + ':00' : null),
    reservar_agora: () => (c.reservaErro ? { data: null, error: { message: c.reservaErro } } : { data: 'bk-novo', error: null }),
    whatsapp_cancel_booking: (a: any) => ({ data: [{ id: a.p_booking_id, booking_date: dia1, start_time: '08:00:00', service_name: c.cancelado || 'Corte de cabelo' }], error: null }),
    phone_change_booking_service: (a: any) => (c as any).rpcFalha === 'phone_change_booking_service' ? { data: [], error: null } : (() => { const b: any = (c.futuros || []).find((x: any) => x.id === a.p_booking_id) || {}; return { data: [{ ...b, id: a.p_booking_id, service_name: a.p_service_name, service_price: a.p_service_price }], error: null } })(),
    phone_reschedule_booking: (a: any) => ({ data: [{ id: a.p_booking_id, booking_date: a.p_new_booking_date, start_time: a.p_new_start_time + ':00' }], error: null }),
    waitlist_matches_for_slot: () => [],
    sinal_cancelamentos_ativo: () => Boolean(c.sinalCancel || c.sinalFixo),
    sinal_fixo_ativo: () => Boolean(c.sinalFixo),
    encaixes_possiveis: () => c.buracos || [],
    phone_missed_bookings: () => c.faltas || [],
    phone_no_show_count: () => c.totalFaltas ?? (c.faltas || []).length,
    is_customer_blocked_v2: () => Boolean(c.bloqueado),
    is_agenda_cheia: () => Boolean(c.agendaCheia),
    closing_rule: (a: any) => (c.fechamento?.[a.p_date] ? { latest_end: c.fechamento[a.p_date] + ':00' } : null),
  }
  const req = new Request('https://simulador.local/functions/v1/ju-ia-site', {
    method: 'POST',
    headers: { Authorization: 'Bearer chave-do-simulador', 'Content-Type': 'application/json' },
    body: JSON.stringify({ message: c.msg, state: c.state || {}, history: c.history || [], verified_phone: '5511900000001', whatsapp_name: c.nomeWhats || 'Cliente Teste', session_id: 'sim' }),
  })
  const r = await handler!(req)
  const d = await r.json()
  if (Deno.env.get('SIM_VER')) {
    const umaLinha = (t: string) => t.split(String.fromCharCode(10)).join(' / ')
    console.log(`  > cliente: ${umaLinha(c.msg)}`)
    console.log(`  < JuIA:    ${umaLinha(String(d.reply))}`)
  }
  return { ...d, chamadas: [...chamadas], saidas: [...saidas] }
}

// ---- verificação ---------------------------------------------------------------------------------
let ok = 0, falhou = 0
const checar = (nome: string, cond: boolean, detalhe: any) => {
  if (cond) { ok++; console.log(`  OK   ${nome}`) } else { falhou++; console.log(`  FALHOU ${nome}\n       ${JSON.stringify(detalhe).slice(0, 600)}`) }
}
const reservou = (r: any) => r.chamadas.some((x: any) => ['create_public_booking_v15', 'reservar_agora'].includes(x.alvo))
const cancelou = (r: any) => r.chamadas.some((x: any) => x.alvo === 'whatsapp_cancel_booking')
const ctxCliente = (nome: string, extra: any = {}) => ({ customer_id: 'c1', name: nome, completed_visits: 3, points: 2, ...extra })

console.log(`Simulador da JuIA — hoje ${hoje}, segunda ${segunda}, terça ${terca}, dia1 ${dia1}, dia2 ${dia2}\n`)

// 1. Dia pedido fechado não vira reserva de outro dia (caso "segunda às 18h" → terça, 18/09)
{
  const r = await turno({ msg: 'Segunda-feira você tem as 18h?', state: { services: ['Corte de cabelo'], name: 'Tiago Teste' },
    ai: { intent: 'book', reply: 'Reservado!', updates: { date: somar(segunda, 1), time: '18:00' } }, contexto: ctxCliente('Tiago Teste'), vagas: { [somar(segunda, 1)]: ['17:00', '18:00'] } })
  checar('1 dia fechado: não reserva', !reservou(r), r.reply)
  checar('1 dia fechado: explica que segunda não abre', /segunda/i.test(r.reply) && /não abre/i.test(r.reply), r.reply)
}

// 2. "antes das 11h" é teto, e o próximo dia respeita o mesmo teto (caso de 18/09, 08h39)
{
  const r = await turno({ msg: 'Como vc está de horários, hoje ou amanhã cedo, antes das 11:00 h', state: { services: ['Barba na navalha com toalha quente'] },
    ai: { intent: 'availability', reply: 'Vou ver.', updates: { date: amanha, time: '11:00' } }, contexto: ctxCliente('Rogerio Teste'),
    vagas: { [hoje]: ['11:50', '12:30'], [amanha]: ['08:00', '09:15', '11:30'] } })
  checar('2 teto: não oferece 11:50', !/11:50/.test(r.reply), r.reply)
  checar('2 teto: oferece horário antes das 11 no dia seguinte', /08:00|09:15/.test(r.reply) && !/11:30/.test(r.reply), r.reply)
}

// 3. "tem que ser depois das 18h": sem nada depois no dia, oferece o próximo dia depois das 18h (17/09)
{
  const r = await turno({ msg: 'Tem ser depois das 18:00, vc não tem ?', state: { date: dia1, services: ['Corte de cabelo infantil'], last_requested_time: '18:00', last_requested_date: dia1 },
    ai: { intent: 'availability', reply: 'Vou ver.', updates: { date: dia1, time: '18:00' } }, contexto: ctxCliente('Rodrigo Teste'),
    vagas: { [dia1]: ['17:00', '17:15'], [dia2]: ['18:15', '18:30'] } })
  checar('3 piso: não repete 17:15', !/17:15/.test(r.reply), r.reply)
  checar('3 piso: oferece depois das 18h em outro dia', /18:15|18:30/.test(r.reply), r.reply)
}

// 4. "Avisar" seco aceita a lista de espera (18/09, 13h05)
{
  const r = await turno({ msg: 'Avisar', state: { services: ['Corte + Barba Express', 'Sobrancelha Masculina'], date: terca, pending_waitlist: { date: hoje, period: null, service_name: 'Corte + Barba Express + Sobrancelha Masculina', service_price: 80, duration_minutes: 75 } },
    ai: { intent: 'other', reply: 'Certo.' }, contexto: ctxCliente('Moises Teste') })
  checar('4 avisar: entra na lista de espera', r.saidas.some((s: any) => s.url.includes('join-waitlist')), r.reply)
}

// 5. Aviso de chegada com conversa velha no estado não vira "quer cancelar o outro?" (18/09, 18h25)
{
  const r = await turno({ msg: 'Estou na rua de baixo', state: { services: ['Corte + Barba Express'], date: terca, time: null },
    ai: { intent: 'availability', reply: 'Antes de continuar…' }, contexto: ctxCliente('Moises Teste'),
    futuros: [{ id: 'b19', booking_date: hoje, start_time: '19:00:00', service_name: 'Corte de cabelo + Barba Express + Sobrancelha Masculina', status: 'confirmed' }], vagas: { [terca]: ['08:00'] } })
  checar('5 chegada: responde "te espero"', /te espero/i.test(r.reply), r.reply)
  checar('5 chegada: sem pergunta de cancelar', !/cancele|cancelar/i.test(r.reply), r.reply)
}

// 6. "falo direto com o Juliano?" é pedido de gente (17/09, 14h00)
{
  const r = await turno({ msg: 'Tudo bom tbm, falo direto com o Juliano?', ai: { intent: 'faq', reply: 'Aqui é a Juia, assistente virtual.' }, contexto: ctxCliente('Rafa Teste') })
  checar('6 pedido de gente: handoff', r.handoff === true && r.intent === 'handoff', { reply: r.reply, handoff: r.handoff })
  checar('6 pedido de gente: não se apresenta como assistente', !/assistente virtual/i.test(r.reply), r.reply)
}

// 7. Vocativo devolvido não vira nome (17/09, 14h19)
{
  const r = await turno({ msg: 'Boa tarde meu amigo\nJu', ai: { intent: 'other', reply: 'Boa tarde, meu amigo! Que bom falar com você novamente. Como posso ajudar hoje?' }, contexto: ctxCliente('Juliao Teste') })
  checar('7 vocativo: não começa por "meu amigo"', !/^[^!]*!?\s*meu amigo/i.test(r.reply.replace(/^(Bom dia|Boa tarde|Boa noite)[^!]*!\s*/, '')), r.reply)
  checar('7 vocativo: cumprimenta pelo nome', /Juliao/.test(r.reply), r.reply)
}

// 8. Fala no masculino + recado prometido chega no Juliano (17/09)
{
  const r = await turno({ msg: 'Uma dica: usa o endereço completo no convite do calendário', ai: { intent: 'other', reply: 'Obrigada pela dica! Vou registrar para avaliação do Juliano.' }, contexto: ctxCliente('Nuno Teste') })
  checar('8 masculino: "Obrigado"', /Obrigado/.test(r.reply) && !/Obrigada/.test(r.reply), r.reply)
  checar('8 recado: push pro Juliano', r.saidas.some((s: any) => s.url.includes('send-push') && /Recado/.test(JSON.stringify(s.body))), r.saidas.map((s: any) => s.url))
}

// 9. Serviço só perguntado não entra na reserva (16/09, 15h16)
{
  const r = await turno({ msg: '2 limpeza de pelos das orelhas e nas narinas  pergunto? Voce faz pintura nos cabelos ?', state: { services: [] },
    ai: { intent: 'services', reply: 'Faço sim.', updates: { services: ['Depilação orelhas', 'Depilação nasal (cera quente)', 'Pigmentação Capilar (Tintura)'] } }, contexto: ctxCliente('Magno Teste') })
  const sv = (r.state?.services || []) as string[]
  checar('9 pergunta: pintura fora', !sv.some((n) => /Pigmenta/.test(n)), sv)
  checar('9 pergunta: depilações ficam', sv.includes('Depilação orelhas') && sv.includes('Depilação nasal (cera quente)'), sv)
}

// 10. Tratamento no cadastro não vira nome na reserva (16/09, "Reservado! Sr,")
{
  const r = await turno({ msg: 'Fica agendado para 13.30 certo', state: { services: ['Corte de cabelo'], ditos: { nomes: ['Corte de cabelo'], fams: ['corte'] }, date: dia1, name: 'Sr Magno', upsell_offer_done: true },
    ai: { intent: 'book', reply: 'Reservado.', updates: { time: '13:30' } }, contexto: ctxCliente('Sr Magno'), vagas: { [dia1]: ['13:30'] } })
  checar('10 nome: reservou', reservou(r), r.reply)
  checar('10 nome: "Magno", não "Sr"', /Magno/.test(r.reply) && !/\bSr,/.test(r.reply), r.reply)
}

// 11. Modelo leu cancelamento → pergunta remarcar ou cancelar; "mais tarde" vira remarcação (10/09)
{
  const futuros = [{ id: 'b1', booking_date: amanha, start_time: '07:50:00', service_name: 'Barba na navalha com toalha quente', duration_minutes: 40 }]
  const r1 = await turno({ msg: 'Bom dia Ju. Tenho que exame de sangue 8:30 agora que vi', ai: { intent: 'cancel', reply: 'Quer cancelar?' }, contexto: ctxCliente('Julio Teste'), futuros })
  checar('11a não cancela direto', !cancelou(r1), r1.reply)
  checar('11a pergunta remarcar ou cancelar', /Remarcar/.test(r1.reply) && /Cancelar/.test(r1.reply), r1.reply)
  const r2 = await turno({ msg: 'Conseguimos marcar mais tarde, desculpa tinha esquecido', state: r1.state, history: [{ role: 'assistant', content: r1.reply }], ai: { intent: 'cancel', reply: 'Quer cancelar?' }, contexto: ctxCliente('Julio Teste'), futuros, vagas: { [amanha]: ['10:00', '11:00'] } })
  checar('11b não cancela', !cancelou(r2), r2.reply)
  checar('11b vai pra remarcação', r2.intent === 'reschedule' || /remarc|mudar|dia e hor/i.test(r2.reply), { intent: r2.intent, reply: r2.reply })
}

// 12. Horário pra outra pessoa pede o nome dela (11/09)
{
  const r1 = await turno({ msg: 'queria marcar um corte pro meu namorado amanhã 9h15', state: {},
    ai: { intent: 'book', reply: 'Reservado', updates: { services: ['Corte de cabelo'], date: amanha, time: '09:15' } }, contexto: ctxCliente('Amanda Teste'), vagas: { [amanha]: ['09:15'] } })
  checar('12a não reserva no nome dela', !reservou(r1), r1.reply)
  checar('12a pergunta o nome de quem vai ser atendido', /nome de quem/i.test(r1.reply), r1.reply)
  const r2 = await turno({ msg: 'Victor', state: r1.state, history: [{ role: 'assistant', content: r1.reply }], ai: { intent: 'other', reply: 'Certo.', updates: {} }, contexto: ctxCliente('Amanda Teste'), vagas: { [amanha]: ['09:15'] } })
  const reserva = r2.chamadas.find((x: any) => x.alvo === 'create_public_booking_v15')
  checar('12b reserva no nome do Victor', reserva?.args?.p_customer_name === 'Victor', { reply: r2.reply, nome: reserva?.args?.p_customer_name })
}

// 13. "me chama daqui 14 dias" vira lembrete de verdade (08/09)
{
  const r = await turno({ msg: 'Decidir depois, me chama daqui 14 dias', ai: { intent: 'other', reply: 'Não consigo iniciar uma mensagem daqui a 14 dias.' }, contexto: ctxCliente('Pedro Teste'),
    concluidos: [{ id: 'bk-antigo', customer_name: 'Pedro Teste', service_name: 'Corte de cabelo', service_price: 40, duration_minutes: 45 }] })
  const lemb = r.chamadas.find((x: any) => x.alvo === 'return_invites' && x.op === 'upsert')
  checar('13 lembrete gravado', lemb?.payload?.status === 'deferred' && Boolean(lemb?.payload?.remind_at), lemb?.payload)
  checar('13 resposta não diz que não consegue', !/não consigo/i.test(r.reply) && /te chamo/i.test(r.reply), r.reply)
}

// 14. Serviço assumido do histórico continua precisando de confirmação quando o cliente muda de assunto (18/09)
{
  const st = { services: ['Barboterapia com vaporizador de ozônio'], usual_assumed: true, pending_usual_confirm: { date: hoje, time: '11:50' }, date: hoje, time: '11:50', upsell_offer_done: true, last_question: { kind: 'usual_confirm' } }
  const r1 = await turno({ msg: 'Como vc está de horários, hoje ou amanhã cedo', state: st, ai: { intent: 'availability', reply: 'Vou ver.', updates: { date: hoje } }, contexto: ctxCliente('Rogerio Teste', { last_services: 'Barboterapia com vaporizador de ozônio' }), vagas: { [hoje]: ['11:50'], [amanha]: ['08:00'] } })
  checar('14a suposição continua de pé', r1.state?.usual_assumed === true, r1.state?.usual_assumed)
  const r2 = await turno({ msg: 'Sim, serve sim', state: { ...r1.state, time: '11:50', date: hoje }, ai: { intent: 'book', reply: 'Reservado', updates: { time: '11:50', date: hoje } }, contexto: ctxCliente('Rogerio Teste', { last_services: 'Barboterapia com vaporizador de ozônio' }), vagas: { [hoje]: ['11:50'] } })
  checar('14b pergunta o serviço antes de reservar (numerada, sem presumir)', !reservou(r2) && /É corte ou corte \+ barba\?/.test(r2.reply) && !/como da última vez/i.test(r2.reply), r2.reply)
}

// 15. Barba escolhida dentro do combo não repete a pergunta "qual barba?" (19/09, 10h24 — cliente desistiu)
{
  const ctx = ctxCliente('Danilo Teste')
  const r1 = await turno({ msg: 'Você tem horário para cabelo e barba hoje ?', state: {}, ai: { intent: 'availability', reply: 'Vou ver.', updates: { date: hoje } }, contexto: ctx, vagas: { [hoje]: ['16:00', '17:00'] } })
  // v29.290.0 (caso Cauã): barba genérica não abre mais a lista — vira Corte + Barba Express
  checar('15a barba genérica vira Corte + Barba Express, sem lista', !/Pra barba, qual/i.test(r1.reply) && (r1.state?.services || []).includes('Corte + Barba Express'), { reply: r1.reply, services: r1.state?.services })
  const r2 = await turno({ msg: 'Barba na navalha com toalha sem ozônio', state: r1.state, history: [{ role: 'assistant', content: r1.reply }],
    ai: { intent: 'availability', reply: 'Vou ver.', updates: { services: ['Corte + Barba na navalha com toalha quente'], date: hoje } }, contexto: ctx, vagas: { [hoje]: ['16:00', '17:00'] } })
  checar('15b não repete a pergunta da barba', !/Pra barba, qual/i.test(r2.reply), r2.reply)
  checar('15b segue pros horários', /16:00|17:00|manhã, tarde/i.test(r2.reply), r2.reply)
  const r3 = await turno({ msg: 'Corte + barba na navalha', state: { ...r1.state, services: ['Corte + Barba na navalha com toalha quente'] }, history: [{ role: 'assistant', content: r2.reply }],
    ai: { intent: 'availability', reply: 'Vou ver.', updates: { services: ['Corte + Barba na navalha com toalha quente'] } }, contexto: ctx, vagas: { [hoje]: ['16:00', '17:00'] } })
  checar('15c não repete a pergunta da barba', !/Pra barba, qual/i.test(r3.reply), r3.reply)
  checar('15c um corte só (sem "Corte de cabelo" somado ao combo)', JSON.stringify(r3.state?.services) === JSON.stringify(['Corte + Barba na navalha com toalha quente']), r3.state?.services)
}

// 16. Newton (sábado 19/09, 17h43–17h46): "Não. Obrigado." é recusa; aviso de viagem não recebe horários
{
  const ctx = ctxCliente('Newton Teste', { last_services: 'Barba Express' })
  const hist = [{ role: 'assistant', content: `Hoje já encerramos (atendemos até 15h). Na terça tenho alguns horários entre 08:00 e 19:00 (por exemplo 08:00, 11:45, 15:00 ou 19:00). Quer que eu reserve um?` }]
  const r1 = await turno({ msg: 'Não . Obrigado.', state: { services: ['Barba Express'], date: dia1, usual_assumed: true }, history: hist,
    ai: { intent: 'availability', reply: 'Vou ver.', updates: { date: dia1 } }, contexto: ctx, vagas: { [dia1]: ['08:00', '09:00', '10:00', '11:00', '12:00', '13:00', '14:00', '15:00', '16:00', '17:00', '18:00', '19:00'] } })
  checar('16a "Não. Obrigado." não reabre a agenda', !/Consigo te atender|hor[aá]rios? (entre|para)|\d{2}:\d{2}/.test(r1.reply), r1.reply)
  checar('16a recusa fecha a conversa (dismissed)', r1.state?.dismissed === true, r1.state)
  const r2 = await turno({ msg: 'Estou saindo de viagem amanhã cedo', state: { services: ['Barba Express'], date: dia1, usual_assumed: true }, history: hist,
    ai: { intent: 'availability', reply: 'Vou ver.', updates: { date: dia1, period: 'morning' } }, contexto: ctx, vagas: { [dia1]: ['08:00', '09:30', '10:15', '11:00', '11:45', '12:30', '13:00'] } })
  checar('16b viagem: boa viagem, sem horários', /Boa viagem/.test(r2.reply) && !/\d{2}:\d{2}/.test(r2.reply), r2.reply)
  checar('16b viagem: lead apagado (sem cobrança automática)', r2.chamadas.some((x: any) => x.alvo === 'conversation_leads' && x.op === 'delete'), r2.chamadas.filter((x: any) => x.alvo === 'conversation_leads'))
  checar('16b viagem: agenda da conversa zerada', !r2.state?.date && !r2.state?.pending_waitlist, r2.state)
  const r3 = await turno({ msg: 'Vou ficar uma semana fora de Bragança Paulista', state: { services: ['Barba Express'], date: dia1 }, history: hist,
    ai: { intent: 'availability', reply: 'Vou ver.', updates: { date: dia1 } }, contexto: ctx, vagas: { [dia1]: ['08:00', '09:30'] },
    concluidos: [{ id: 'bk-newton', customer_name: 'Newton Teste', service_name: 'Barba Express', service_price: 25, duration_minutes: 30 }] })
  const lembN = r3.chamadas.find((x: any) => x.alvo === 'return_invites' && x.op === 'upsert')
  checar('16c uma semana fora: contato marcado pra volta (deferred)', lembN?.payload?.status === 'deferred' && Boolean(lembN?.payload?.remind_at), lembN?.payload)
  checar('16c uma semana fora: resposta diz quando chama', /Boa viagem/.test(r3.reply) && /te chamo/.test(r3.reply) && !/\d{2}:\d{2}/.test(r3.reply), r3.reply)
}

// 17. Rafael (segunda 21/09, 10h46–10h51): "HJ" é hoje; "EU VIAJO AMANHA CEDO" não recebe a manhã de amanhã
{
  const ctx = ctxCliente('Rafael Teste', { last_services: 'Corte de cabelo + Barba Express' })
  const muitos = ['08:00', '09:00', '09:45', '10:30', '11:15', '11:45', '13:00', '14:00', '15:00', '16:00', '17:00', '18:00']
  const r1 = await turno({ msg: 'HJ VC ESTÁ ABERTO?', state: {}, ai: { intent: 'availability', reply: 'Vou ver.', updates: {} }, contexto: ctx, vagas: { [hoje]: muitos, [amanha]: muitos } })
  checar('17a "hj" é lido como hoje', /hoje/i.test(r1.reply) && !/amanh[ãa] sim/i.test(r1.reply), r1.reply)
  const r2 = await turno({ msg: 'EU VIAJO AMANHA CEDO, ACHEI Q ERA NA QUARTA Q EU VIAJAVA', state: { services: ['Corte de cabelo', 'Barba Express'], date: amanha, usual_assumed: true },
    history: [{ role: 'assistant', content: 'Consigo te atender amanhã sim! Ainda tenho alguns horários para Corte de cabelo + Barba Express (aproximadamente 75 min). Você prefere manhã, tarde ou final do dia?' }],
    ai: { intent: 'availability', reply: 'Vou ver.', updates: { date: amanha, period: 'morning' } }, contexto: ctx, vagas: { [amanha]: muitos } })
  checar('17b viajo amanhã: boa viagem, sem a manhã de amanhã', /Boa viagem/.test(r2.reply) && !/\d{2}:\d{2}/.test(r2.reply), r2.reply)
}

// 18. Maurício (16/09, 20h51): "volto de viagem de férias em 1 mês e marcamos" agenda o contato pra volta
{
  const r = await turno({ msg: 'Como disse , volto de viagem de férias em 1 mês e marcamos novamente... Muito obrigado', state: { services: ['Barba Express'], date: dia1, pending_rebook: { date: dia1, services: ['Barba Express'] } },
    ai: { intent: 'availability', reply: 'Vou ver.', updates: { date: dia1 } }, contexto: ctxCliente('Mauricio Teste'), vagas: { [dia1]: ['08:00', '09:00', '10:00', '11:00', '12:00', '13:00', '14:00', '15:00', '16:00', '17:00', '18:00'] },
    concluidos: [{ id: 'bk-mauricio', customer_name: 'Mauricio Teste', service_name: 'Barba Express', service_price: 25, duration_minutes: 30 }] })
  const lemb = r.chamadas.find((x: any) => x.alvo === 'return_invites' && x.op === 'upsert')
  const em30 = somar(hoje, 30)
  checar('18 férias 1 mês: convite adiado ~30 dias', lemb?.payload?.status === 'deferred' && String(lemb?.payload?.remind_at) >= em30, lemb?.payload)
  checar('18 férias: resposta sem agenda', /Boas férias/.test(r.reply) && !/Consigo te atender|\d{2}:\d{2}/.test(r.reply), r.reply)
}

// 19. Otavio (sábado 19/09, 10h58–11h15): "E só pra corte de cabelo?" tira a barba; o nome fecha a lista de espera
{
  const ctx = ctxCliente('Otavio Teste')
  const r1 = await turno({ msg: 'E so pra corte de cabelo?', state: { services: ['Corte de cabelo', 'Barba Express'], date: hoje, usual_assumed: false },
    history: [{ role: 'assistant', content: 'Hoje não tenho mais horário para Corte de cabelo + Barba Express. Na terça tenho alguns horários. Quer que eu reserve um? Se preferir, te aviso assim que abrir vaga hoje.' }],
    ai: { intent: 'availability', reply: 'Vou ver.', updates: { services: ['Corte de cabelo'], date: hoje } }, contexto: ctx, vagas: { [hoje]: [], [dia1]: ['09:00', '11:45', '14:30'] } })
  checar('19a "e só pra corte" deixa só o corte', JSON.stringify(r1.state?.services) === JSON.stringify(['Corte de cabelo']), r1.state?.services)
  // Depois do fechamento a resposta correta é "Hoje já encerramos", que não cita serviço nenhum —
  // o que este cenário testa é que a BARBA saiu, e isso vale nas duas redações. Sem esta ressalva
  // o simulador falhava toda vez que fosse rodado à noite.
  checar('19a resposta fala do corte, não do combo', !/Barba Express/.test(r1.reply) && (/já encerramos/.test(r1.reply) || /Corte de cabelo/.test(r1.reply) || /agenda já está cheia/.test(r1.reply)), r1.reply)
  const r2 = await turno({ msg: 'Otavio', state: { services: ['Corte de cabelo'], date: dia1, pending_waitlist: { date: hoje, period: null, service_name: 'Corte de cabelo', service_price: 40, duration_minutes: 45 } },
    history: [{ role: 'assistant', content: 'Para te colocar na lista de espera, preciso de seu nome.' }],
    ai: { intent: 'other', reply: 'Certo.', updates: { name: 'Otavio' } }, contexto: { completed_visits: 0 }, vagas: { [dia1]: ['09:00'] } })
  checar('19b nome fecha a lista de espera', r2.saidas.some((s: any) => s.url.includes('join-waitlist')) && /lista de espera/i.test(r2.reply), r2.reply)
}

// 20. Marcelo (22/09, 13h15): a JuIA lista "18:00, 18:15, 18:30, 18:45, 19:00. Qual você prefere?"
// e ele responde só "18". A guarda de texto (29.150.0/29.190.0) descartava — nenhuma palavra de
// agenda, nenhum pending_* aberto — e a resposta era "Entendi. Se quiser marcar um horário…",
// com o horário já gravado no estado. Bateu na trave: só o aviso de conversa parada salvou a reserva.
{
  const r = await turno({ msg: '18', state: { services: ['Corte de cabelo'], ditos: { nomes: ['Corte de cabelo'], fams: ['corte'] }, date: dia1, period: 'evening', name: 'Marcelo Teste', upsell_offer_done: true },
    history: [{ role: 'assistant', content: 'No período da final do dia, estes são todos os horários disponíveis para aproximadamente 45 minutos: 18:00, 18:15, 18:30, 18:45, 19:00. Qual você prefere?' }],
    ai: { intent: 'book', reply: 'Reservado!', updates: { time: '18:00' } }, contexto: ctxCliente('Marcelo Teste'),
    vagas: { [dia1]: ['18:00', '18:15', '18:30', '18:45', '19:00'] } })
  checar('20 número solto depois da lista de horários reserva', reservou(r), r.reply)
  checar('20 não responde o genérico "Entendi"', !/^Entendi. Se quiser marcar/.test(r.reply), r.reply)
}

// 21. Dia ABERTO e lotado: a frase é "não tenho mais vaga", nunca "não tenho horário" (22/09)
{
  const r = await turno({ msg: 'Tem horário pra corte nesse dia?', state: { services: ['Corte de cabelo'] },
    ai: { intent: 'availability', reply: 'Vou ver.', updates: { date: dia1 } }, contexto: ctxCliente('Anderson Teste'),
    vagas: { [dia1]: [], [dia2]: ['09:00', '14:00', '17:30'] } })
  // v29.326.0: com WhatsApp e nome, a recusa já inscreve na lista de espera e fala com empatia.
  checar('21 lotado: diz "a agenda já está cheia"', /agenda já está cheia/.test(r.reply), r.reply)
  checar('21 lotado: não diz "não tenho horário"', !/não tenho horário/.test(r.reply), r.reply)
  checar('21 lotado: oferece o próximo dia e já inscreve na lista de espera', /09:00|14:00|17:30/.test(r.reply) && r.saidas.some((s: any) => s.url.includes('join-waitlist')) && /Deixei seu nome na lista/.test(r.reply), r.reply)
}

// 22. Dia FECHADO o dia inteiro (viagem/folga no admin): "não estamos abertos" + próximo dia,
//     e SEM lista de espera — não abre vaga em dia que ninguém trabalha (22/09)
{
  const r = await turno({ msg: 'Tem horário pra corte nesse dia?', state: { services: ['Corte de cabelo'] },
    ai: { intent: 'availability', reply: 'Vou ver.', updates: { date: dia1 } }, contexto: ctxCliente('Anderson Teste'),
    fechados: [dia1], vagas: { [dia1]: [], [dia2]: ['09:00', '14:00'] } })
  checar('22 fechado: diz que não estamos abertos', /não estamos abertos/.test(r.reply), r.reply)
  checar('22 fechado: não diz "não tenho mais vaga"', !/não tenho mais vaga|não tenho horário/.test(r.reply), r.reply)
  checar('22 fechado: oferece atender normalmente no próximo dia', /normalmente/.test(r.reply) && /09:00|14:00/.test(r.reply), r.reply)
  checar('22 fechado: sem lista de espera', !r.state?.pending_waitlist && !/lista de espera/i.test(r.reply), { w: r.state?.pending_waitlist, reply: r.reply })
}

// 23. Pergunta genérica ("tem horário?") em dia fechado, antes de escolher serviço (22/09)
{
  const r = await turno({ msg: 'Oi, tem horário?', ai: { intent: 'availability', reply: 'Vou ver.', updates: { date: dia1 } },
    contexto: ctxCliente('Anderson Teste'), fechados: [dia1], vagas: { [dia1]: [], [dia2]: ['09:00'] } })
  checar('23 genérica em dia fechado: não estamos abertos', /não estamos abertos/.test(r.reply), r.reply)
  checar('23 genérica em dia fechado: sem "não temos horários"', !/não temos horários/i.test(r.reply), r.reply)
}

// 24. Serviço de sempre é suposição SILENCIOSA (Juliano, 23/09/2026: "já anotei aqui corte de cabelo
//     mais sobrancelha isso é chato demais"). Enquanto se escolhe dia e horário, a JuIA não narra o
//     serviço; ele aparece UMA vez, na pergunta que fecha a reserva.
{
  const ctx = ctxCliente('Josue Teste', { last_services: 'Corte de cabelo + Sobrancelha Masculina' })
  const r1 = await turno({ msg: 'Tem horário amanhã?', state: {}, ai: { intent: 'availability', reply: 'Vou ver.', updates: { date: amanha } }, contexto: ctx,
    vagas: { [amanha]: ['08:00', '09:00', '10:00', '11:00', '13:00', '14:00', '15:00', '16:00', '17:00', '18:00'] } })
  checar('24a pergunta de agenda não diz "Anotei"', !/anotei|de sempre/i.test(r1.reply), r1.reply)
  checar('24a pergunta de agenda não cita o serviço suposto', !/Sobrancelha|Corte de cabelo/.test(r1.reply), r1.reply)
  checar('24a suposição fica guardada no estado', r1.state?.usual_assumed === true, r1.state)
  const r2 = await turno({ msg: '10h', state: r1.state, history: [{ role: 'assistant', content: r1.reply }], ai: { intent: 'book', reply: 'Reservado', updates: { time: '10:00' } }, contexto: ctx,
    vagas: { [amanha]: ['08:00', '09:00', '10:00'] } })
  checar('24b fecha com a pergunta numerada do serviço, sem o de sempre', !reservou(r2) && /É corte ou corte \+ barba\?/.test(r2.reply) && !/Sobrancelha/.test(r2.reply), r2.reply)
}
{
  const r = await turno({ msg: 'tem horário hoje às 14h?', state: {}, ai: { intent: 'availability', reply: 'Vou ver.', updates: { date: hoje, time: '14:00' } }, contexto: {},
    vagas: { [hoje]: ['13:00', '15:00'] } })
  checar('24c cliente novo: corte suposto sem "(Anotei…)"', !/anotei/i.test(r.reply), r.reply)
  const r2 = await turno({ msg: '13h então', state: r.state, history: [{ role: 'assistant', content: r.reply }], ai: { intent: 'book', reply: 'Reservado', updates: { time: '13:00' } }, contexto: {},
    vagas: { [hoje]: ['13:00', '15:00'] } })
  checar('24d cliente novo: pergunta o serviço antes de reservar', !reservou(r2) && /É corte ou corte \+ barba\?/.test(r2.reply) && !/última vez/.test(r2.reply), r2.reply)
  const r3 = await turno({ msg: '1', state: r2.state, history: [{ role: 'assistant', content: r2.reply }], ai: { intent: 'other', reply: 'Certo.', updates: {} }, contexto: {},
    vagas: { [hoje]: ['13:00', '15:00'] } })
  checar('24e "1" segue a reserva (reserva ou pede o nome)', reservou(r3) || /nome/i.test(r3.reply), r3.reply)
}

// 25. Josué (22/09, 21h00): o convite pós-atendimento deixou "Corte + Sobrancelha" no estado e ele
//     pediu "horário amanhã para meu filho" — saiu "Corte infantil + Corte + Sobrancelha (100 min)".
//     Horário pra outra pessoa leva só o serviço dela.
{
  const ctx = ctxCliente('Josue Teste', { last_services: 'Corte de cabelo + Sobrancelha Masculina' })
  const r = await turno({ msg: 'Tem como marcar horário amanhã para meu filho?', state: { services: ['Corte de cabelo', 'Sobrancelha Masculina'] },
    ai: { intent: 'availability', reply: 'Vou ver.', updates: { services: ['Corte de cabelo infantil', 'Corte de cabelo', 'Sobrancelha Masculina'], date: amanha } }, contexto: ctx,
    vagas: { [amanha]: ['08:00', '09:00', '10:00', '11:00', '13:00', '14:00', '15:00', '16:00', '17:00', '18:00'] } })
  checar('25 filho: fica só o corte infantil', JSON.stringify(r.state?.services) === JSON.stringify(['Corte de cabelo infantil']), r.state?.services)
  checar('25 filho: resposta sem a sobrancelha do pai', !/Sobrancelha/.test(r.reply), r.reply)
}

// 26. Edgar (23/09, 08h37): pediu 11:15, recebeu 09:15 ou 11:25 e respondeu "Outro horário fica
//     difícil, obrigado". Saía "Consigo te atender hoje sim! Manhã, tarde ou final do dia?".
{
  const r = await turno({ msg: 'Outro horário fica dificil , obrigado', state: { services: ['Corte de cabelo'], date: hoje, last_requested_time: '11:15', last_requested_date: hoje, usual_assumed: true },
    history: [{ role: 'assistant', content: 'Hoje às 11:15 já está ocupado. O mais próximo que tenho é 09:15 ou 11:25. Serve pra você?' }],
    ai: { intent: 'availability', reply: 'Vou ver.', updates: { date: hoje } }, contexto: ctxCliente('Edgar Teste'), vagas: { [hoje]: ['09:00', '09:15', '11:25', '11:30'] } })
  checar('26 recusa dos horários: não reabre a agenda', !/Consigo te atender|manhã, tarde|\d{2}:\d{2}(?!.*11:15)/.test(r.reply.replace('11:15', '')), r.reply)
  checar('26 recusa dos horários: diz que vê com o Juliano o 11:15', /Juliano/.test(r.reply) && /11:15/.test(r.reply), r.reply)
  checar('26 recusa dos horários: push pro Juliano', r.saidas.some((s: any) => s.url.includes('send-push') && /11:15/.test(JSON.stringify(s.body))), r.saidas.map((s: any) => s.url))
  const r2 = await turno({ msg: 'fica complicado pra mim, valeu', state: { services: ['Corte de cabelo'], date: dia1 },
    history: [{ role: 'assistant', content: 'Na quinta tenho 09:00 ou 14:00. Quer que eu reserve um?' }],
    ai: { intent: 'availability', reply: 'Vou ver.', updates: { date: dia1 } }, contexto: ctxCliente('Edgar Teste'), vagas: { [dia1]: ['09:00', '14:00'] } })
  checar('26b "fica complicado" sem pedido de hoje: dispensa educada', !/\d{2}:\d{2}/.test(r2.reply) && r2.state?.dismissed === true, r2.reply)
}

// 27. Gabriel (22/09, 15h56): "Teria algum horário ainda pra hoje?" recebeu "Anotado: Corte de cabelo
//     no lugar de Corte + Lavagem" — troca que ele não pediu (o modelo preencheu o corte padrão).
{
  const r = await turno({ msg: 'Teria algum horário ainda pra hoje?', state: { services: ['Corte + Lavagem'] },
    ai: { intent: 'availability', reply: 'Vou ver.', updates: { services: ['Corte de cabelo'], date: hoje } }, contexto: ctxCliente('Gabriel Teste'),
    vagas: { [hoje]: ['16:15', '16:30', '16:45'] } })
  checar('27 sem serviço na frase: nada de "Anotado: X no lugar de Y"', !/no lugar de/.test(r.reply), r.reply)
  checar('27 sem serviço na frase: nada de "Só pra ajustar"', !/pra ajustar/.test(r.reply), r.reply)
}

// 28. Jessica (22/09, 10h51): "Prefiro 16h10" numa sexta recebeu "Nosso horário normal vai até 19:00,
//     mas pra você o Ju estica". 16h10 só não estava na grade de 15 em 15 minutos.
{
  const r = await turno({ msg: 'Prefiro 16h10', state: { services: ['Corte de cabelo'], date: dia2, name: 'Jessica Teste', upsell_offer_done: true },
    history: [{ role: 'assistant', content: 'Consigo te atender na sexta sim! Você prefere manhã, tarde ou final do dia?' }],
    ai: { intent: 'availability', reply: 'Vou ver.', updates: { date: dia2, time: '16:10' } }, contexto: ctxCliente('Jessica Teste'),
    vagas: { [dia2]: ['16:00', '16:15', '16:30'] }, estendidoOk: true })
  checar('28 16h10 dentro do expediente: sem "o Ju estica"', !/estica|horário normal vai até/.test(r.reply), r.reply)
  checar('28 16h10: diz que está livre e pede confirmação', /16:10/.test(r.reply) && /livre/.test(r.reply), r.reply)
}

// 29. Marcello (23/09, 10h03): o estado da conversa de 09/09 ainda tinha date=09/09. Respondendo ao
//     convite de retorno, "As 17h" virou "Na quarta (09/09) não tenho mais vaga… te aviso quando abrir
//     vaga na quarta (09/09)". Dia que já passou sai do estado; hora sem dia é hoje.
{
  const velho = somar(hoje, -14)
  const r = await turno({ msg: 'As 17h', state: { services: ['Barba Express'], date: velho, time: '17:00', usual_assumed: true, pending_waitlist: { date: velho, service_name: 'Barba Express', duration_minutes: 30 } },
    history: [{ role: 'assistant', content: 'Vamos marcar! Barba Express sai R$ 25,00. Me diz o horário que eu já deixo reservado pra você.' }],
    ai: { intent: 'availability', reply: 'Vou ver.', updates: { time: '17:00', date: velho } }, contexto: ctxCliente('Marcello Teste', { last_services: 'Barba Express' }),
    vagas: { [hoje]: ['12:10', '13:45', '16:15', '17:00', '19:00'] } })
  const dVelho = velho.slice(8, 10) + '/' + velho.slice(5, 7)
  checar('29 dia passado não aparece na resposta', !r.reply.includes(dVelho), r.reply)
  // Depois das 17h a hora já passou e o certo é perguntar o dia — mesma ressalva do cenário 19.
  const jaPassou17 = new Intl.DateTimeFormat('en-GB', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date()) >= '17:00'
  checar('29 hora sem dia vira hoje e 17:00 é oferecido', jaPassou17 ? /qual dia/i.test(r.reply) : (/17:00/.test(r.reply) && /hoje|Hoje/.test(r.reply)), r.reply)
  checar('29 estado não guarda o dia passado', r.state?.date !== velho && r.state?.pending_waitlist?.date !== velho, r.state)
}

// 30. Tiago (23/09, 10h42): "Agendar horário" → "Sexta-feira dia 25" → "Final do dia". Na conversa real as
//     duas últimas foram engolidas pela pesquisa de satisfação pendente (corrigido no webhook, 29.223.0).
//     Aqui, a parte da JuIA: com as mensagens chegando nela, a conversa fecha em horário.
{
  // A mensagem diz "sexta-feira": a data tem que ser uma sexta (com sexta falhava todo fim de semana).
  const sexta = proxima(5) === hoje ? somar(hoje, 7) : proxima(5)
  const ctx = ctxCliente('Tiago Teste', { last_services: 'Corte de cabelo' })
  const vagas = { [sexta]: ['09:00', '10:00', '14:00', '17:00', '17:15', '17:30', '18:00', '18:30', '19:00'] }
  const r1 = await turno({ msg: 'Agendar horário', state: {}, ai: { intent: 'book', reply: 'Vamos marcar!', updates: {} }, contexto: ctx, vagas })
  const r2 = await turno({ msg: `Sexta-feira dia ${sexta.slice(8, 10)}`, state: r1.state, history: [{ role: 'assistant', content: r1.reply }], ai: { intent: 'availability', reply: 'Vou ver.', updates: { date: sexta } }, contexto: ctx, vagas })
  checar('30a dia dito: pergunta o período ou já mostra horários', /manhã, tarde ou final do dia|\d{2}:\d{2}/.test(r2.reply), r2.reply)
  const r3 = await turno({ msg: 'Final do dia', state: r2.state, history: [{ role: 'assistant', content: r2.reply }], ai: { intent: 'availability', reply: 'Vou ver.', updates: { period: 'evening' } }, contexto: ctx, vagas })
  checar('30b "final do dia": lista os horários do fim do dia', /17:00|18:00|18:30|19:00/.test(r3.reply) && !/manhã, tarde ou final do dia/.test(r3.reply), r3.reply)
  const r4 = await turno({ msg: '18h', state: r3.state, history: [{ role: 'assistant', content: r3.reply }], ai: { intent: 'book', reply: 'Reservado', updates: { time: '18:00' } }, contexto: ctx, vagas })
  checar('30c "18h": fecha com a pergunta numerada do serviço', reservou(r4) || /É corte ou corte \+ barba\?/.test(r4.reply), r4.reply)
}

// 31. Convite do Instagram no fechamento da conversa (23/09, ideia do Juliano a partir do WhatsApp de um
//     laboratório): depois do "é a sua primeira vez?", a última fala leva o @ uma vez por cliente.
{
  const st = { pending_first_visit: true, name: 'Caio Teste', last_question: { kind: 'first_visit' } }
  const r1 = await turno({ msg: '2', state: st, ai: { intent: 'other', reply: 'Certo.' }, contexto: ctxCliente('Caio Teste') })
  checar('31a fechamento leva o convite do Instagram', /@barbeariadoju_/.test(r1.reply) && /instagram\.com\/barbeariadoju_/.test(r1.reply), r1.reply)
  checar('31a convite sem "Atendimento Finalizado"', !/Atendimento Finalizado/i.test(r1.reply), r1.reply)
  const r2 = await turno({ msg: '1', state: st, ai: { intent: 'other', reply: 'Certo.' }, contexto: ctxCliente('Caio Teste'), jaConvidadoIG: true })
  checar('31b quem já recebeu o @ não recebe de novo', !/@barbeariadoju_/.test(r2.reply) && /primeira vez/i.test(r2.reply), r2.reply)
}

// 32. Horário que acabou de começar é do cliente (24/09, 09h16): marcado às 09:15, "estou em trânsito,
//     chego em instantes" um minuto depois virou "09:15 acabou de ser reservado por outro cliente".
{
  // v29.329.0: o horário é "1 minuto atrás" (era 09:15 fixo): depois de 15 min de atraso a resposta passa a ser outra (cenário 106c).
  const agora32 = new Intl.DateTimeFormat('en-GB', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date()).split(':').map(Number)
  const m32 = Math.max(0, agora32[0] * 60 + agora32[1] - 1)
  const h32 = `${String(Math.floor(m32 / 60)).padStart(2, '0')}:${String(m32 % 60).padStart(2, '0')}`
  const emCurso = [{ id: 'b915', booking_date: hoje, start_time: `${h32}:00`, duration_minutes: 45, service_name: 'Corte de cabelo', status: 'confirmed' }]
  const hist = [{ role: 'assistant', content: `Seu horário foi confirmado: ${hoje} às ${h32} - Corte de cabelo` }]
  const r1 = await turno({ msg: 'Bom dia Ju..estou em trânsito...chego em instantes', history: hist,
    ai: { intent: 'availability', reply: 'Vou ver.', updates: { date: hoje, time: h32, services: ['Corte de cabelo'] } },
    contexto: ctxCliente('Americo Teste'), emAndamento: emCurso, vagas: { [hoje]: ['11:10', '11:15', '11:30'] } })
  checar('32a trânsito: "te espero" com o horário dele', /te espero/i.test(r1.reply) && r1.reply.includes(h32), r1.reply)
  checar('32a trânsito: nunca "outro cliente"', !/outro cliente|ocupado/i.test(r1.reply), r1.reply)
  // Mesmo se a frase não for reconhecida, o horário pedido sendo o dele nunca vira "ocupado".
  const r2 = await turno({ msg: 'vou atrasar uns minutinhos', history: hist,
    ai: { intent: 'availability', reply: 'Vou ver.', updates: { date: hoje, time: h32, services: ['Corte de cabelo'] } },
    contexto: ctxCliente('Americo Teste'), emAndamento: emCurso, vagas: { [hoje]: ['11:10', '11:15', '11:30'] } })
  checar('32b atraso: horário próprio não vira "reservado por outro"', !/outro cliente|ocupado/i.test(r2.reply) && !reservou(r2), r2.reply)
}

// 33. Clube do Ju (v29.233.0). "O que é o clube do ju?" caía no cartão fidelidade ("Hoje o que temos
//     é o cartão fidelidade") porque a assinatura não existia. E o assinante precisa saber, na reserva,
//     se o Clube cobriu ou por que não cobriu.
{
  const r1 = await turno({ msg: 'o que é o clube do ju?', ai: { intent: 'loyalty', reply: 'Hoje o que temos é o cartão fidelidade' }, contexto: ctxCliente('Caio Teste') })
  // v29.419.0 — Clube ENCERRADO (15/12/2026): resposta neutra, sem link e sem anunciar o fim.
  checar('33a clube: diz que não há plano de assinatura, sem link', /não trabalha com plano de assinatura/.test(r1.reply) && !/\/clube\//.test(r1.reply) && !/encerr|acabou/i.test(r1.reply), r1.reply)
  const r2 = await turno({ msg: `Quero corte de cabelo dia ${dia2.slice(8, 10)}/${dia2.slice(5, 7)} às 10h`, state: { upsell_offer_done: true },
    ai: { intent: 'book', reply: 'Vou ver.', updates: { services: ['Corte de cabelo'], date: dia2, time: '10:00' } }, contexto: ctxCliente('Caio Teste'),
    vagas: { [dia2]: ['09:00', '10:00'] }, clube: { status: 'ativa' }, clubeCobre: true })
  checar('33b assinante coberto: reserva diz "coberto pelo Clube do Ju"', reservou(r2) && /coberto pelo Clube do Ju/.test(r2.reply) && !/R\$ 40,00\)/.test(r2.reply), r2.reply)
  const r3 = await turno({ msg: `Quero corte de cabelo ${dia1 === amanha ? 'amanhã' : 'dia ' + dia1.slice(8, 10) + '/' + dia1.slice(5, 7)} às 10h`, state: { upsell_offer_done: true },
    ai: { intent: 'book', reply: 'Vou ver.', updates: { services: ['Corte de cabelo'], date: dia1, time: '10:00' } }, contexto: ctxCliente('Caio Teste'),
    vagas: { [dia1]: ['09:00', '10:00'] }, clube: { status: 'ativa' }, clubeCobre: false, clubeMotivo: 'Pelo Clube, o horário é marcado com no mínimo 7 dias de antecedência.' })
  checar('33c assinante fora da regra: diz que sai pelo preço normal e por quê', reservou(r3) && /preço normal: pelo Clube, o horário é marcado com no mínimo 7 dias/.test(r3.reply), r3.reply)
}

// 34. Lista de espera aceita com a recusa do outro dia junto (casos Israel 24/09 17h37 e Paulo 25/09 09h07).
//     "Se abrir alguma vaga hj me avisa / Amanhã não consigo" levou "me embolei"; "Se abrir pra hj /
//     Prefiro" levou a mesma oferta de novo. Os dois estavam aceitando o aviso de vaga de HOJE.
{
  const wl = { date: hoje, period: null, service_name: 'Corte de cabelo', service_price: 40, duration_minutes: 45, direct: false }
  const base = { services: ['Corte de cabelo'], date: amanha, pending_waitlist: wl }
  const r1 = await turno({ msg: 'Se abrir alguma vaga hj me avisa\nAmanhã não consigo', state: base,
    ai: { intent: 'availability', reply: 'Hoje não tenho mais vaga.', updates: { date: amanha } }, contexto: ctxCliente('Israel Teste'), vagas: { [amanha]: ['08:00', '12:00'] } })
  checar('34a aviso + "amanhã não consigo": entra na lista de hoje', r1.saidas.some((s: any) => s.url.includes('join-waitlist')) && /lista de espera|te aviso/i.test(r1.reply), r1.reply)
  checar('34a não oferece amanhã de novo', !/08:00|12:00/.test(r1.reply), r1.reply)
  const r2 = await turno({ msg: 'Se abrir pra hj\nPrefiro', state: base,
    ai: { intent: 'availability', reply: 'Hoje não tenho mais vaga.', updates: { date: hoje } }, contexto: ctxCliente('Paulo Teste'), vagas: { [amanha]: ['08:00', '15:00'] } })
  checar('34b "se abrir pra hj, prefiro": entra na lista de hoje', r2.saidas.some((s: any) => s.url.includes('join-waitlist')), r2.reply)
}

// 35. "Amanhã não posso, trabalho 12 hrs / 06 às 06" não é pedido de meio-dia (caso Paulo, 25/09 09h08),
//     e "trabalho das 6 da manhã às 6 da tarde" não é reserva às 15h (09h10).
{
  const wl = { date: hoje, period: null, service_name: 'Corte de cabelo', service_price: 40, duration_minutes: 45, direct: false }
  const r1 = await turno({ msg: 'Amanhã não posso trabalhar 12 hrs\n06 as 06', state: { services: ['Corte de cabelo'], date: amanha, last_requested_time: '15:00', pending_waitlist: wl },
    ai: { intent: 'availability', reply: 'Vou ver.', updates: { date: amanha, time: '12:00' } }, contexto: ctxCliente('Paulo Teste'),
    vagas: { [amanha]: ['12:45', '13:00', '15:00'], [dia2]: ['09:00', '15:00'] } })
  checar('35a "não posso trabalhar 12 hrs": não trata 12 como horário', !/12:00|12:45/.test(r1.reply) && !reservou(r1), r1.reply)
  checar('35a oferece o aviso de hoje ou outro dia', /te aviso|lista de espera|outro dia|qual dia/i.test(r1.reply), r1.reply)
  const r2 = await turno({ msg: 'Trabalhar 06 da manhã as 06 da tarde\nKkkk', state: { services: ['Corte de cabelo'], date: amanha, time: '12:00', last_requested_time: '15:00' },
    ai: { intent: 'book', reply: 'Vou ver.', updates: { date: amanha, time: '15:00' } }, contexto: ctxCliente('Paulo Teste'), vagas: { [amanha]: ['12:45', '15:00'] } })
  checar('35b expediente do cliente não vira reserva amanhã', !/amanhã às 15:00 está livre/i.test(r2.reply) && !/Quer incluir mais alguma coisa/.test(r2.reply) && !reservou(r2), r2.reply)
}

// 36. "Como estão seus horários?" não anuncia serviço suposto (caso Bruno, 24/09 10h59).
{
  const r = await turno({ msg: 'Me tire um dúvida, por favor? \n\nComo estão seus horários ?\nAmém Ju', state: {},
    ai: { intent: 'availability', reply: 'Para qual dia?', updates: { services: ['Corte de cabelo'] } },
    contexto: ctxCliente('Bruno Teste', { last_service_name: 'Corte de cabelo', usual_service_name: 'Corte de cabelo' }), vagas: { [hoje]: ['11:30', '12:00'] } })
  checar('36 horários: sem "Anotei Corte"', !/Anotei/i.test(r.reply), r.reply)
}

// 37. "A gente marcou o horário de hoje?" é pergunta sobre a reserva, não pedido de vaga (caso 25/09 07h54).
{
  const msg = 'Fala, Ju. Bom dia, tudo bem? Ô, Ju, não lembra se a gente marcou o horário de hoje? Não consegui na terça. Hoje nós estamos com o horário marcado?'
  const r1 = await turno({ msg, ai: { intent: 'availability', reply: 'Vou ver.', updates: { date: hoje } }, contexto: ctxCliente('Juca Teste'), vagas: { [hoje]: ['11:30', '11:45'] } })
  checar('37a sem reserva hoje: diz que não tem horário marcado', /hoje não tem horário marcado/i.test(r1.reply), r1.reply)
  const r2 = await turno({ msg, ai: { intent: 'availability', reply: 'Vou ver.', updates: { date: hoje } }, contexto: ctxCliente('Juca Teste'),
    futuros: [{ id: 'b37', booking_date: hoje, start_time: '11:30:00', service_name: 'Corte de cabelo', status: 'confirmed' }], vagas: { [hoje]: ['11:45'] } })
  checar('37b com reserva hoje: confirma o horário dele', /11:30/.test(r2.reply) && !/11:45/.test(r2.reply), r2.reply)
}

// 38. Já agendado pedindo "se desmarcar mais cedo me avisa" (caso Sérgio, 25/09 10h32): entrou na lista do
//     dia sem limite de hora, a JuIA respondeu só "você já está confirmado" e no dia seguinte ele recebeu a
//     vaga das 11h30 — DEPOIS do horário dele — como "o horário que você estava esperando".
{
  const r = await turno({ msg: 'Caso tenha algum horario desmarcado para mais cedo pode me avisar que consigo ir.', state: { services: ['Corte + Barba na navalha com toalha quente'], date: amanha, time: '09:45' },
    ai: { intent: 'other', reply: 'Você já está confirmado para amanhã às 09:45 (Corte + Barba na navalha com toalha quente). Pode vir tranquilo, te esperamos!' }, contexto: ctxCliente('Sergio Teste'),
    futuros: [{ id: 'b38', booking_date: amanha, start_time: '09:45:00', service_name: 'Corte + Barba na navalha com toalha quente', status: 'confirmed' }] })
  const wl = r.saidas.find((s: any) => s.url.includes('join-waitlist'))
  checar('38 mais cedo: entra na lista com teto no horário dele', wl && wl.body?.preferred_time_end === '09:45', wl?.body || r.reply)
  checar('38 mais cedo: resposta diz que avisa se abrir ANTES das 09:45', /antes das 09:45/.test(r.reply) && /aviso/i.test(r.reply), r.reply)
}

// 39. Pergunta de horário de funcionamento com oferta pendente (caso Gilvana, 25/09 13h10): "Vc fica até q horas
//     aberto" levou a lista de horários de novo, e "Entendi" virou "Sim! hoje às 15:30 está livre".
{
  const base = { services: ['Corte de cabelo infantil'], date: hoje }
  const hist = [{ role: 'assistant', content: 'Para Corte de cabelo infantil hoje, estes são os horários disponíveis: 15:30. Qual você prefere?' }]
  const r1 = await turno({ msg: 'Vc fica até q horas aberto', state: base, history: hist,
    ai: { intent: 'availability', reply: 'Para Corte de cabelo infantil hoje, estes são os horários disponíveis: 15:30. Qual você prefere?', updates: { date: hoje } }, contexto: ctxCliente('Gil Teste'), vagas: { [hoje]: ['15:30'] } })
  checar('39a até que horas: responde o horário de funcionamento', /atendemos até (20|17)h|encerramos/.test(r1.reply), r1.reply)
  const r2 = await turno({ msg: 'Entendi', state: { ...base, last_requested_time: '15:30' }, history: hist,
    ai: { intent: 'book', reply: 'Vou ver.', updates: { date: hoje, time: '15:30' } }, contexto: ctxCliente('Gil Teste'), vagas: { [hoje]: ['15:30'] } })
  checar('39b "Entendi" não aceita o horário', !/está livre|confirmar esse agendamento/.test(r2.reply) && !reservou(r2) && /quando decidir/i.test(r2.reply), r2.reply)
}

// 40. "2 — quero remarcar" na confirmação de presença, depois só o horário (caso Guilherme, 26/09 07h39): o "15:00"
//     caiu de volta no menu 1/2/3. O webhook agora deixa pending_reschedule_booking_id no estado; aqui, a parte da
//     JuIA: hora solta = mesmo dia do horário que ele tem, e 15:00 depois do expediente vira o mais próximo.
{
  const futuros = [{ id: 'b40', booking_date: dia1, start_time: '11:30:00', service_name: 'Corte de cabelo + Barba Express', status: 'confirmed', duration_minutes: 60 }]
  const r = await turno({ msg: '15:00', state: { pending_reschedule_booking_id: 'b40' },
    history: [{ role: 'assistant', content: 'Sem problema! Me diz o dia e o horário que ficam melhores pra você que eu já remarco por aqui mesmo.' }],
    ai: { intent: 'reschedule', reply: 'Vou ver.', updates: { time: '15:00' } }, contexto: ctxCliente('Gui Teste'), futuros, vagas: { [dia1]: ['14:00', '14:30'] } })
  checar('40 remarcar só com hora: fica no mesmo dia e oferece o mais próximo', /14:30/.test(r.reply) && !/Confirmo presença/.test(r.reply), r.reply)
}

// 41. Regra do sinal (Juliano, 26/09/2026): dois últimos = cancelamento em cima da hora ou falta → a reserva
//     sai com sinal de 50% pelo Pix, prazo de 1 h; sem a regra, reserva normal sem sinal.
{
  const base = { msg: `Quero corte de cabelo ${dia1 === amanha ? 'amanhã' : 'dia ' + dia1.slice(8, 10) + '/' + dia1.slice(5, 7)} às 10h`, state: { upsell_offer_done: true },
    ai: { intent: 'book', reply: 'Vou ver.', updates: { services: ['Corte de cabelo'], date: dia1, time: '10:00' } }, contexto: ctxCliente('Caio Teste'), vagas: { [dia1]: ['09:00', '10:00'] } }
  const r1 = await turno({ ...base, sinalCancel: true })
  const upd = r1.chamadas.find((x: any) => x.alvo === 'bookings' && x.op === 'update' && x.payload?.prepay_amount)
  checar('41a regra ativa: reserva e pede sinal de 50% (R$ 20,00)', reservou(r1) && /sinal de 50% \(R\$\s?20,00\)/.test(r1.reply) && /1 hora/.test(r1.reply), r1.reply)
  checar('41a regra ativa: grava o sinal e o prazo no agendamento', upd?.payload?.prepay_amount === 20 && Boolean(upd?.payload?.prepay_deadline_at), upd?.payload)
  const r2 = await turno({ ...base, sinalCancel: false })
  checar('41b sem a regra: reserva sem sinal', reservou(r2) && !/sinal/i.test(r2.reply), r2.reply)
  // v29.381.0 — sinal fixo (caso Pedro, 26/11/2026): mesmo sinal, texto sem "dois cancelamentos" e sem "volta ao normal",
  // com a perda do sinal na falta sem aviso.
  const r3 = await turno({ ...base, sinalFixo: true })
  checar('41c sinal fixo: reserva, pede 50% e avisa que a falta sem aviso perde o sinal', reservou(r3) && /sinal de 50% \(R\$\s?20,00\)/.test(r3.reply) && /não é devolvido/.test(r3.reply) && !/dois últimos|voltam a ser marcados/.test(r3.reply), r3.reply)
}

// 42. Caso Murillo (28/09/2026): último atendimento Corte + Nevou/Platinado. Química não entra no "de
//     sempre", a duração da suposição não aparece, e "2 / Raspar / Careca" vale SÓ o raspar.
{
  const ctx = ctxCliente('Murillo Teste', { last_services: 'Corte de cabelo + Nevou / Platinado' })
  const r1 = await turno({ msg: 'Tem horário sexta a tarde ?', state: {}, ai: { intent: 'availability', reply: 'Vou ver.', updates: { date: dia1 } }, contexto: ctx,
    vagas: { [dia1]: ['12:00', '13:15', '14:30', '15:45', '17:00'] } })
  const durDaConsulta = r1.chamadas.filter((x: any) => x.tipo === 'rpc' && /get_available_slots/.test(x.alvo)).map((x: any) => x.args?.p_duration_minutes)
  checar('42a platinado fora da suposição (consulta com a duração do corte, não 175 min)', durDaConsulta.length > 0 && durDaConsulta.every((d: number) => d < 100), durDaConsulta)
  checar('42a resposta não fala em "aproximadamente N minutos"', !/aproximadamente \d+ min/.test(r1.reply), r1.reply)
  const st = { services: ['Corte de cabelo', 'Nevou / Platinado'], usual_assumed: true, usual_origem: 'historico', pending_usual_confirm: { date: dia1, time: '12:00' }, date: dia1, time: '12:00', upsell_offer_done: true, upsell_services_done: true }
  const r2 = await turno({ msg: '2\nRaspar\nCareca', state: st, ai: { intent: 'book', reply: 'Reservado', updates: { services: ['Raspar a cabeça', 'Nevou / Platinado'], date: dia1, time: '12:00' } }, contexto: ctx,
    vagas: { [dia1]: ['12:00'] } })
  const criado = r2.chamadas.find((x: any) => x.alvo === 'create_public_booking_v15')
  checar('42b fica só Raspar a cabeça (sem platinado)', !/Platinado/.test(r2.reply) && !/Platinado/.test(JSON.stringify(criado?.args || {})) && (r2.state?.services || []).join() === 'Raspar a cabeça', { reply: r2.reply, services: r2.state?.services })
  checar('42b sem "Anotado: X no lugar de Y"', !/no lugar de/.test(r2.reply), r2.reply)
}

// 43. Caso José Carlos (29/09/2026): histórico "Corte de cabelo + Barba na navalha com toalha quente"
//     (nome do painel) vira o COMBO do catálogo (70 min), não os dois avulsos (85 min).
{
  const ctx = ctxCliente('Jose Teste', { last_services: 'Corte de cabelo + Barba na navalha com toalha quente' })
  const r = await turno({ msg: 'Tem horário amanhã?', state: {}, ai: { intent: 'availability', reply: 'Vou ver.', updates: { date: amanha } }, contexto: ctx,
    vagas: { [amanha]: ['09:15', '11:15'] } })
  // v29.274.0: o histórico não vira mais serviço; a consulta mostra horários sem citar serviço.
  checar('43a sem suposição do histórico: mostra horários', /09:15|11:15/.test(r.reply) && !/navalha|Barba/.test(r.reply), r.reply)
  const r2 = await turno({ msg: 'Não tem mais cedo??', state: { ...r.state, date: amanha }, history: [{ role: 'assistant', content: 'Amanhã o primeiro horário livre é 11:15.' }],
    ai: { intent: 'availability', reply: 'Vou ver.', updates: { date: amanha, time: '11:15' } }, contexto: ctx, vagas: { [amanha]: ['11:15'] } })
  checar('43b "mais cedo?" nunca é respondido com "Sim"', !/^Sim\b/.test(r2.reply), r2.reply)
}

// 44. Caso Ana (29/09/2026): "Hoje" (dia sem hora) mostra os horários, não "Corte sai R$ 40. Me diz o horário".
{
  const ctx = ctxCliente('Ana Teste', { last_services: 'Corte de cabelo' })
  const r = await turno({ msg: 'Amanhã', state: {}, ai: { intent: 'book', reply: 'Vamos marcar!', updates: { date: amanha } }, contexto: ctx,
    vagas: { [amanha]: ['08:00', '09:00', '10:30', '14:00'] } })
  checar('44a dia sem hora mostra horários', /10:30|08:00/.test(r.reply) && !reservou(r), r.reply)
  checar('44a sem o preço do serviço suposto', !/R\$/.test(r.reply), r.reply)
}

// 45. Caso Paulo (29/09/2026): oferta da lavagem depois da reserva respondida com "2 / somente corte"
//     (juntos no buffer) não inclui a lavagem.
{
  const ctx = ctxCliente('Paulo Teste', { last_services: 'Corte de cabelo' })
  const st = { services: ['Corte de cabelo'], date: dia1, time: '18:00', completed: true, upsell_offer_options: ['Corte + Lavagem', '__none__'], upsell_post_booking: { id: 'b9', date: dia1, time: '18:00', services: ['Corte de cabelo'] } }
  const r = await turno({ msg: '2\nsomente corte', state: st, ai: { intent: 'other', reply: 'Ok', updates: {} }, contexto: ctx })
  const trocou = r.chamadas.some((x: any) => x.alvo === 'phone_change_booking_service')
  checar('45a "2 / somente corte" não inclui a lavagem', !trocou && !/Incluído/.test(r.reply), r.reply)
  const r2 = await turno({ msg: '1', state: st, ai: { intent: 'other', reply: 'Ok', updates: {} }, contexto: ctx })
  checar('45b "1" continua incluindo', r2.chamadas.some((x: any) => x.alvo === 'phone_change_booking_service'), r2.reply)
}

// 45c-e. Caso Vicente (09/10/2026): oferta da lavagem em cima do combo "Corte + Barba Express". "1" tem que
//        desmontar o combo (Corte + Lavagem + Barba Express) e cobrar o prometido: combo + acréscimo da lavagem.
{
  const ctx = ctxCliente('Vicente Teste')
  const st = { services: ['Corte + Barba Express'], date: dia1, time: '12:10', completed: true, upsell_offer_options: ['Corte + Lavagem', '__none__'], upsell_post_booking: { id: 'b45', date: dia1, time: '12:10', services: ['Corte + Barba Express'] } }
  const r = await turno({ msg: '1', state: st, ai: { intent: 'other', reply: 'Ok', updates: {} }, contexto: ctx })
  const troca = r.chamadas.find((x: any) => x.alvo === 'phone_change_booking_service')
  // simulador: combo R$ 65 + lavagem (50 - 40) = R$ 75; avulsos somariam 50 + 25 = R$ 75 também aqui, então confere o nome e o preço
  checar('45c lavagem no combo grava Corte + Lavagem + Barba Express', troca?.args?.p_service_name === 'Corte + Lavagem + Barba Express' && Number(troca?.args?.p_service_price) === 75, { reply: r.reply, args: troca?.args })
  checar('45c resposta cita a lavagem', /Incluído\. Fica Corte \+ Lavagem \+ Barba Express — R\$\s?75,00/.test(r.reply), r.reply)
  const r2 = await turno({ msg: 'fica quanto tudo?', state: st, ai: { intent: 'faq', reply: 'Ok', updates: {} }, contexto: ctx })
  checar('45d "quanto fica" com combo mostra a lavagem e R$ 75', /Corte \+ Lavagem \+ Barba Express — R\$\s?75,00/.test(r2.reply), r2.reply)
  const r3 = await turno({ msg: 'pode cancelar meu horário', ai: { intent: 'cancel', reply: 'Ok' }, contexto: ctx, cancelado: 'Corte + Lavagem + Barba Express',
    futuros: [{ id: 'b45', booking_date: dia1, start_time: '12:10:00', service_name: 'Corte + Lavagem + Barba Express' }], vagas: { [dia2]: ['12:30'] } })
  checar('45e remarcação depois de cancelar não quebra o combo', cancelou(r3) && /para Corte \+ Lavagem \+ Barba Express\?/.test(r3.reply) && !/Corte de cabelo/.test(r3.reply), r3.reply)
}

// 45f-g. Caso Cintia (09/10/2026): sem vaga no período pedido, mostra o resto do dia e o próximo dia com
//        vaga no período (era "Posso mostrar outro período…" sem horário, e o "ver horários" repetia → "me embolei").
{
  const ctx = ctxCliente('Cintia Teste')
  const dd = `${dia1.slice(8, 10)}/${dia1.slice(5, 7)}`
  const r = await turno({ msg: `Dia ${dd} na parte da manhã`, state: { services: ['Corte de cabelo'], name: 'Cintia Teste' },
    ai: { intent: 'availability', reply: 'Vou ver.', updates: { date: dia1, period: 'morning' } }, contexto: ctx,
    vagas: { [dia1]: ['12:30', '13:00'], [dia2]: ['09:00', '10:30', '15:00'] } })
  checar('45f sem vaga de manhã: mostra a tarde do dia e a manhã do próximo', /12:30/.test(r.reply) && /09:00/.test(r.reply) && !/Posso mostrar outro período/.test(r.reply) && !reservou(r), r.reply)
  checar('45f período sai do estado (o próximo "ver horários" não repete a negativa)', !r.state?.period, r.state)
}
{
  const foto = 'Cliente enviou uma foto de referência de corte/barba/cor. Descrição da imagem: Corte curto com volume no topo, laterais em degradê.\nFaz esse corte ?'
  const r = await turno({ msg: foto, state: {}, ai: { intent: 'faq', reply: 'Sim, fazemos esse corte. O corte custa R$ 40,00.', updates: {} }, contexto: ctxCliente('Cintia Teste') })
  checar('45g foto de corte não abre o menu de barba', !/Pra barba, qual você prefere/.test(r.reply), r.reply)
}

// 46. Caso Paulo (29/09/2026): "dia 15 as 18:00" (sem mês) — o dia do cliente manda; o modelo não pode
//     pular pra outro dia e reservar em silêncio.
{
  const [y, m, d] = hoje.split('-').map(Number)
  const alvoDia = d <= 15 ? `${y}-${String(m).padStart(2, '0')}-15` : (m === 12 ? `${y + 1}-01-15` : `${y}-${String(m + 1).padStart(2, '0')}-15`)
  const outroDia = alvoDia.slice(0, 8) + '20'
  const r = await turno({ msg: 'dia 15 as 18:00\nvc teria', state: { services: ['Corte de cabelo'], upsell_offer_done: true }, ai: { intent: 'book', reply: 'Reservado', updates: { date: outroDia, time: '18:00' } },
    contexto: ctxCliente('Paulo Teste', { last_services: 'Corte de cabelo' }), vagas: { [alvoDia]: [], [outroDia]: ['18:00'] } })
  checar('46a "dia 15" não reserva outro dia sem perguntar', !reservou(r), r.reply)
}

// 47. Caso Mauricio (29/09/2026, 18h38): despedida que fala de cabelo não vira "Anotei Corte de cabelo".
{
  const r = await turno({ msg: 'Mais pra frente marcamos um horário.....meu cabelo demora muito pra crescer....abraço', state: {},
    ai: { intent: 'other', reply: 'Perfeito, Mauricio. Quando quiser marcar, é só me chamar. Abraço!', updates: {} }, contexto: ctxCliente('Mauricio Teste', { last_services: 'Corte de cabelo + Barba Express' }) })
  checar('47a despedida sem nota de serviço nem preço', !/Anotei|R\$/.test(r.reply) && !reservou(r), r.reply)
}

// 48. Caso Henrique (01/10/2026, 09h33): data e hora já na mesa, a JuIA listou as barbas e ele respondeu
// "Express". Ouviu "Entendi. Se quiser marcar um horário…" — a guarda de "sem sinal de agenda" jogou fora
// o serviço que ele tinha acabado de escolher.
{
  const r = await turno({ msg: 'Express', state: { date: dia1, time: '14:20', upsell_offer_done: true },
    ai: { intent: 'book', reply: 'Vou ver.', updates: { services: ['Barba Express'], date: dia1, time: '14:20' } }, contexto: {}, nomeWhats: 'Henrique', vagas: { [dia1]: ['14:20', '14:30'] } })
  checar('48 "Express" escolhido segue a reserva', !/Se quiser marcar um horário/.test(r.reply) && (reservou(r) || /Barba Express/.test(r.reply)), r.reply)
}

// ---- v29.273.0: revisão da JuIA de 01/10/2026 ----
// 50. Caso Sharles (11h49): "8:45h. Seria somente o corte" com Corte + Pigmentação no estado (vindo do convite)
//     reserva SÓ o corte.
{
  const r = await turno({ msg: '8:45h. Seria somente o corte', state: { services: ['Corte de cabelo', 'Pigmentação Capilar (Tintura)'], date: dia2, upsell_offer_done: true, name: 'Sharles Teste' },
    ai: { intent: 'book', reply: 'Vou ver.', updates: { date: dia2, time: '08:45' } }, contexto: ctxCliente('Sharles Teste'), vagas: { [dia2]: ['08:45'] } })
  const reserva = r.chamadas.find((x: any) => x.alvo === 'create_public_booking_v15')
  checar('50 "somente o corte" no meio da frase tira a pigmentação', reserva ? reserva.args?.p_service_name === 'Corte de cabelo' : (!/Pigmenta/.test(r.reply) && /Corte/.test(r.reply)), { reply: r.reply, servico: reserva?.args?.p_service_name })
}
// 51. Caso Sharles (13h02): já reservado Corte + Pigmentação, "E somente o corte.. blz" confirma ficar só o corte.
{
  const futuros = [{ id: 'b51', booking_date: dia2, start_time: '08:45:00', service_name: 'Corte de cabelo + Pigmentação Capilar (Tintura)', status: 'confirmed', duration_minutes: 85 }]
  const r = await turno({ msg: 'E somente o corte.. blz', state: {}, ai: { intent: 'change_service', reply: 'Ok' }, contexto: ctxCliente('Sharles Teste'), futuros })
  checar('51 depois de reservado, "somente o corte" propõe ficar só o corte', /fica só Corte de cabelo/.test(r.reply) && !/Qual serviço você quer no lugar/.test(r.reply), r.reply)
}
// 52. Caso Juliano Prando (10h51): horário do exame não vira proposta de remarcação.
{
  const futuros = [{ id: 'b52', booking_date: dia1, start_time: '08:30:00', service_name: 'Raspar a cabeça', status: 'confirmed', duration_minutes: 40 }]
  const r = await turno({ msg: 'Tenho ultrassom às 7h55, consegue umas 9h?', state: {}, ai: { intent: 'reschedule', reply: 'Vou ver.', updates: {} }, contexto: ctxCliente('Prando Teste'), futuros, vagas: { [dia1]: ['09:00', '09:15'] } })
  checar('52 remarcação ignora o horário do exame', !/07:55/.test(r.reply) && /09:00/.test(r.reply), r.reply)
}
// 53. Caso Chaccal (30/09): "Pode fechar assim" na lista de complementos é a opção "nenhum".
{
  const r = await turno({ msg: 'Pode fechar assim', state: { services: ['Corte de cabelo'], date: dia1, time: '18:00', name: 'Chaccal Teste', upsell_offer_options: ['Sobrancelha Masculina', '__none__'] },
    ai: { intent: 'book', reply: 'Ok', updates: {} }, contexto: ctxCliente('Chaccal Teste'), vagas: { [dia1]: ['18:00'] } })
  checar('53 "pode fechar assim" recusa os complementos', !/Qual deles/i.test(r.reply), r.reply)
}
// 54. Caso Vivian (12h38): "😉👍🏻" sem pergunta aberta não vira "obrigado pela confirmação".
{
  const r = await turno({ msg: '😉👍🏻', state: {}, ai: { intent: 'book', reply: 'Obrigado pela confirmação. 🙏' }, contexto: ctxCliente('Vivian Teste') })
  checar('54 só emoji: resposta neutra', !/confirma/i.test(r.reply) && /Obrigado/.test(r.reply), r.reply)
}
// 55. Caso Henrique (09h29): "Marcelo me passou seu contato" não trata o cliente como Marcelo e anota a indicação.
{
  const r = await turno({ msg: 'Marcelo me passou seu contato', state: {}, ai: { intent: 'other', reply: 'Tudo bem por aqui, e você? O Marcelo é muito bem-vindo. Como posso ajudar?' }, contexto: {}, nomeWhats: 'Henrique' })
  checar('55 indicação: frase corrigida e anotada', !/O Marcelo é muito bem-vindo/.test(r.reply) && /indicação de Marcelo/.test(r.reply) && r.state?.referral_named === 'Marcelo', { reply: r.reply, st: r.state?.referral_named })
}
// 56. Caso Catarina (08h35): sem agendamento para remarcar, a resposta já oferece marcar.
{
  const r = await turno({ msg: 'Quero remarcar o corte do meu irmão', state: {}, ai: { intent: 'reschedule', reply: 'Ok' }, contexto: ctxCliente('Catarina Teste'), futuros: [] })
  checar('56 sem agendamento: oferece marcar um novo', /já marco um novo/.test(r.reply), r.reply)
}

// ---- v29.274.0: a JuIA não presume o serviço (Juliano, 01/10/2026) ----
// 57. Histórico "Pezinho + Pigmentação" (o do Sharles): pede horário sem dizer o serviço → mostra horários,
//     fecha com a pergunta numerada, e o "1" reserva SÓ o corte.
{
  const ctx = ctxCliente('Sharles Teste', { last_services: 'Pezinho (acabamento) + Pigmentação Capilar (Tintura)' })
  // v29.276.0: o pedido diz "sábado" — a data tem que ser um sábado (com dia2, que é terça a sexta, o dia do
  // cliente vencia o do modelo e o cenário falhava em toda semana em que dia2 não caía num sábado).
  const sabado = proxima(6) === hoje ? somar(hoje, 7) : proxima(6)
  const vagas = { [sabado]: ['08:45', '10:00'] }
  const r1 = await turno({ msg: 'Tem horário sábado cedo?', state: {}, ai: { intent: 'availability', reply: 'Vou ver.', updates: { date: sabado } }, contexto: ctx, vagas })
  checar('57a consulta não cita pigmentação nem pezinho', !/Pigmenta|Pezinho/.test(r1.reply) && /08:45/.test(r1.reply), r1.reply)
  const r2 = await turno({ msg: '8:45', state: r1.state, history: [{ role: 'user', content: 'Tem horário sábado cedo?' }, { role: 'assistant', content: r1.reply }], ai: { intent: 'book', reply: 'Reservado', updates: { time: '08:45' } }, contexto: ctx, vagas })
  checar('57b não reserva sem o serviço dito: pergunta numerada', !reservou(r2) && /É corte ou corte \+ barba\?/.test(r2.reply), r2.reply)
  const r3 = await turno({ msg: '1', state: r2.state, history: [{ role: 'assistant', content: r2.reply }], ai: { intent: 'book', reply: 'Reservado', updates: {} }, contexto: ctx, vagas })
  const reserva = r3.chamadas.find((x: any) => x.alvo === 'create_public_booking_v15')
  checar('57c "1" reserva só o Corte de cabelo', reserva?.args?.p_service_name === 'Corte de cabelo', { reply: r3.reply, servico: reserva?.args?.p_service_name })
}
// 58. O modelo enfia serviço que ninguém pediu (pigmentação) num pedido sem serviço → a trava segura.
{
  const r = await turno({ msg: 'pode ser amanhã 10h', state: { name: 'Teste Trava', upsell_offer_done: true }, ai: { intent: 'book', reply: 'Reservado', updates: { services: ['Corte de cabelo', 'Pigmentação Capilar (Tintura)'], date: amanha, time: '10:00' } }, contexto: ctxCliente('Teste Trava'), vagas: { [amanha]: ['10:00'] } })
  checar('58 trava: serviço não dito não vira reserva', !reservou(r) && /É corte ou corte \+ barba\?/.test(r.reply), r.reply)
}
// 59. Ele disse "corte" e o modelo somou pigmentação → reserva só o corte.
{
  const r = await turno({ msg: 'quero um corte amanhã 10h', state: { name: 'Teste Trava', upsell_offer_done: true }, ai: { intent: 'book', reply: 'Reservado', updates: { services: ['Corte de cabelo', 'Pigmentação Capilar (Tintura)'], date: amanha, time: '10:00' } }, contexto: ctxCliente('Teste Trava'), vagas: { [amanha]: ['10:00'] } })
  const reserva = r.chamadas.find((x: any) => x.alvo === 'create_public_booking_v15')
  checar('59 trava: fica só o que ele disse', !reserva || reserva.args?.p_service_name === 'Corte de cabelo', { reply: r.reply, servico: reserva?.args?.p_service_name })
  checar('59 trava: nada de pigmentação na resposta', !/Pigmenta/.test(r.reply), r.reply)
}

// ---- regressão: o caminho feliz continua igual ----------------------------------------------------
{
  const r = await turno({ msg: `Quero corte de cabelo ${dia1 === amanha ? 'amanhã' : 'dia ' + dia1.slice(8, 10) + '/' + dia1.slice(5, 7)} às 10h`, state: { upsell_offer_done: true },
    ai: { intent: 'book', reply: 'Vou ver.', updates: { services: ['Corte de cabelo'], date: dia1, time: '10:00' } }, contexto: ctxCliente('Carlos Teste'), vagas: { [dia1]: ['09:00', '10:00'] } })
  checar('R1 reserva normal continua funcionando', reservou(r) && /Reservado/.test(r.reply), r.reply)
}
{
  const r = await turno({ msg: 'bom dia', ai: { intent: 'other', reply: 'Bom dia! Como posso ajudar?' }, contexto: ctxCliente('Carlos Teste') })
  checar('R2 saudação com nome', /^(Bom dia|Boa tarde|Boa noite), Carlos!/.test(r.reply), r.reply)
}
{
  const r = await turno({ msg: 'pode cancelar meu horário', ai: { intent: 'cancel', reply: 'Ok' }, contexto: ctxCliente('Carlos Teste'), futuros: [{ id: 'b2', booking_date: dia1, start_time: '10:00:00', service_name: 'Corte de cabelo' }] })
  // v29.271.0: pedido explícito com um agendamento só cancela direto (era o sim/não até a 29.270).
  checar('R3 pedido explícito de cancelar cancela direto', cancelou(r) && /Cancelei/.test(r.reply), r.reply)
}
// 49. Caso Henrique (01/10/2026, 12h28): "vou ter que desmarcar" com um agendamento só cancela na hora.
{
  const r = await turno({ msg: 'Tive um imprevisto aqui vou ter que desmarcar', ai: { intent: 'cancel', reply: 'Ok' }, contexto: {}, nomeWhats: 'Henrique',
    futuros: [{ id: 'b49', booking_date: hoje, start_time: '14:20:00', service_name: 'Barba Express' }], vagas: { [dia1]: ['10:00'] } })
  checar('49 desmarcar com 1 agendamento: cancela direto', cancelou(r) && !/Responda sim ou não/.test(r.reply), r.reply)
}
// 49b. Pergunta sobre cancelar não cancela nada: continua no sim/não.
{
  const r = await turno({ msg: 'Posso desmarcar meu horário?', ai: { intent: 'cancel', reply: 'Ok' }, contexto: ctxCliente('Carlos Teste'), futuros: [{ id: 'b2', booking_date: dia1, start_time: '10:00:00', service_name: 'Corte de cabelo' }] })
  checar('49b pergunta "posso desmarcar?" pede sim/não', !cancelou(r) && /Responda sim ou não/.test(r.reply), r.reply)
}
// 60. Caso Alexander (06/10/2026, 10h28): "O mais próximo que tenho é 17:40 ou 17:45. Serve pra você?" →
// "pode ser" reserva o primeiro oferecido, sem voltar a perguntar o período.
{
  const st = { services: ['Corte + Barba Express'], servicos_escolhidos: ['Corte + Barba Express'], date: dia1, time: '17:30', name: 'Alexander Teste', pending_fit_choice: { time: '17:30', added: null, alts: ['17:40', '17:45'] } }
  const r = await turno({ msg: 'pode ser', state: st, ai: { intent: 'availability', reply: 'Você prefere manhã, tarde ou final do dia?' }, contexto: ctxCliente('Alexander Teste'), vagas: { [dia1]: ['17:40', '17:45'] } })
  const criou = r.chamadas.find((x: any) => x.alvo === 'create_public_booking_v15')
  checar('60 "pode ser" à oferta: reserva o 17:40', Boolean(criou) && String(criou.args?.p_start_time).startsWith('17:40'), { reply: r.reply, args: criou?.args })
  const r2 = await turno({ msg: '17h45', state: st, ai: { intent: 'book', reply: 'Ok', updates: { time: '17:45' } }, contexto: ctxCliente('Alexander Teste'), vagas: { [dia1]: ['17:40', '17:45'] } })
  const criou2 = r2.chamadas.find((x: any) => x.alvo === 'create_public_booking_v15')
  checar('60 horário citado da oferta: reserva o 17:45', Boolean(criou2) && String(criou2.args?.p_start_time).startsWith('17:45'), { reply: r2.reply, args: criou2?.args })
}
// 61. Caso Renan (06/10/2026, 12h02): "18:10 pode ser" + "Pode me mandar a localização" — a resposta leva a
// localização e diz que o agendamento ainda não está concluído (falta o serviço).
{
  const r = await turno({ msg: '18:10 pode ser\nPode me mandar a localização por favor', state: { date: hoje, period: 'noite' },
    ai: { intent: 'availability', reply: 'Vou ver.', updates: { date: hoje, time: '18:10' } }, contexto: {}, nomeWhats: 'Renan',
    vagas: { [hoje]: ['18:10', '18:15', '18:30'] } })
  checar('61 localização: manda o link do Maps', /maps\.app\.goo\.gl/.test(r.reply) && /Antônio da Cruz, 482/.test(r.reply), r.reply)
  checar('61 localização: não reserva sem o serviço', !reservou(r), r.reply)
  checar('61 localização: avisa que não está concluído quando pede o serviço', !/É corte ou corte \+ barba/.test(r.reply) || /não está concluído/.test(r.reply), r.reply)
}
// 62. Pedido do Juliano (06/10/2026, caso Lucas): a oferta da lavagem depois da reserva diz o ACRÉSCIMO
// ("por mais R$ 10,00"), não o preço do combo ("Corte + Lavagem, vira R$ 50,00").
{
  const r = await turno({ msg: `Quero corte de cabelo ${dia1 === amanha ? 'amanhã' : 'dia ' + dia1.slice(8, 10) + '/' + dia1.slice(5, 7)} às 10h`, state: {},
    ai: { intent: 'book', reply: 'Vou ver.', updates: { services: ['Corte de cabelo'], date: dia1, time: '10:00' } }, contexto: ctxCliente('Lucas Teste'), vagas: { [dia1]: ['09:00', '10:00'] } })
  // v29.375.0 (Juliano, 25/11/2026, caso Edgard): a confirmação termina em "Te espero"; sem oferta depois.
  checar('62 confirmação termina em "Te espero", sem oferta de lavagem depois', reservou(r) && /Te espero na Barbearia do Ju\.$/.test(r.reply.trim()) && !/lavagem|Digite/.test(r.reply), r.reply)
}

// ---- v29.276.0: caso Samuel (07/10/2026) — "pintar o cabelo de preto" -------------------------------
const TINT = 'Pigmentação Capilar (Tintura)'
const histSamuel = ['Tem horário disponível', 'Para hj', 'É, mas vocês vão ter que pintar o cabelo preto também.', 'De manhã'].map((c) => ({ role: 'user', content: c }))
// 63a. Corte suposto + tintura pedida: a pergunta do serviço guarda a tintura; o "1" reserva os dois.
{
  const st = { services: ['Corte de cabelo', TINT], usual_assumed: true, date: dia1, name: 'Samuel Teste', upsell_offer_done: true, ditos: { nomes: [TINT], fams: [] } }
  const r1 = await turno({ msg: 'Pode ser a 10:30\n?', state: st, history: histSamuel, ai: { intent: 'book', reply: 'Ok', updates: { time: '10:30' } }, contexto: ctxCliente('Samuel Teste', { completed_visits: 0 }), vagas: { [dia1]: ['10:30'] } })
  checar('63a pergunta o serviço sem largar a tintura', !reservou(r1) && /Anotei Pigmentação Capilar/.test(r1.reply) && (r1.state?.services || []).includes(TINT), { reply: r1.reply, services: r1.state?.services })
  const r2 = await turno({ msg: '1', state: r1.state, history: [...histSamuel, { role: 'assistant', content: r1.reply }], ai: { intent: 'book', reply: 'Reservado', updates: {} }, contexto: ctxCliente('Samuel Teste', { completed_visits: 0 }), vagas: { [dia1]: ['10:30'] } })
  const criou = r2.chamadas.find((x: any) => x.alvo === 'create_public_booking_v15')
  checar('63a "1" reserva corte E tintura', /Corte de cabelo/.test(String(criou?.args?.p_service_name)) && String(criou?.args?.p_service_name).includes(TINT), { reply: r2.reply, servico: criou?.args?.p_service_name })
}
// 63b. "Sim" a "Corte + Tintura, quer que eu reserve?": a trava reconhece "pintar" e a tintura entra.
{
  const st = { services: ['Corte de cabelo', TINT], date: dia1, time: '10:30', name: 'Samuel Teste', upsell_offer_done: true, ditos: { nomes: [], fams: ['corte'] } }
  const h = [...histSamuel, { role: 'user', content: 'Para pintar de preto' }, { role: 'user', content: 'Mas eu vou cortar o cabelo também' }]
  const r = await turno({ msg: 'Sim', state: st, history: h, ai: { intent: 'book', reply: 'Reservado', updates: {} }, contexto: ctxCliente('Samuel Teste'), vagas: { [dia1]: ['10:30'] } })
  const criou = r.chamadas.find((x: any) => x.alvo === 'create_public_booking_v15')
  checar('63b "Sim" reserva com a tintura', String(criou?.args?.p_service_name).includes(TINT), { reply: r.reply, servico: criou?.args?.p_service_name })
}
// 63c. "1" com reserva montada e não feita não é "Obrigado! Se precisar de horário…".
{
  const st = { services: ['Corte de cabelo', TINT], date: dia1, time: '10:30', name: 'Samuel Teste', upsell_offer_done: true, ditos: { nomes: [TINT], fams: ['corte'] } }
  const r = await turno({ msg: '1', state: st, history: histSamuel, ai: { intent: 'book', reply: 'Reservado', updates: {} }, contexto: ctxCliente('Samuel Teste'), vagas: { [dia1]: ['10:30'] } })
  checar('63c "1" no meio da reserva não vira despedida', !/Se precisar de horário/.test(r.reply), r.reply)
}
// 63d. "Fica quanto tudo" depois de "quer incluir a lavagem?" responde o valor e não inclui nada.
{
  const st = { services: ['Corte de cabelo'], date: dia1, time: '10:30', name: 'Samuel Teste', completed: true, upsell_offer_options: ['Corte + Lavagem', '__none__'], upsell_post_booking: { id: 'bk-novo', date: dia1, time: '10:30', services: ['Corte de cabelo'] } }
  const r = await turno({ msg: 'Fica quanto tudo', state: st, ai: { intent: 'other', reply: 'Ok' }, contexto: ctxCliente('Samuel Teste'), futuros: [{ id: 'bk-novo', booking_date: dia1, start_time: '10:30:00', service_name: 'Corte de cabelo' }] })
  const trocou = r.chamadas.some((x: any) => x.alvo === 'phone_change_booking_service')
  checar('63d "fica quanto tudo" não aceita a lavagem', !trocou && !/Incluído/.test(r.reply), r.reply)
  checar('63d "fica quanto tudo" diz os dois valores e mantém a oferta', /R\$\s?40,00/.test(r.reply) && /R\$\s?50,00/.test(r.reply) && /\*1\*/.test(r.reply), r.reply)
}
// 63e. Já reservado: "Mas é pintar o cabelo de preto" pede pra incluir a tintura no horário (não lista horários).
{
  const st = { services: ['Corte + Lavagem'], date: dia1, time: '10:30', name: 'Samuel Teste', completed: true }
  const fut = [{ id: 'b63', booking_date: dia1, start_time: '10:30:00', service_name: 'Corte + Lavagem' }]
  const r = await turno({ msg: 'Mas é pintar o cabelo de preto', state: st, ai: { intent: 'availability', reply: 'Hoje tenho 09:15, 09:30.', updates: {} }, contexto: ctxCliente('Samuel Teste'), futuros: fut, vagas: { [dia1]: ['09:15', '09:30'] } })
  checar('63e incluir a tintura no horário já marcado', /incluir Pigmentação Capilar \(Tintura\)/.test(r.reply) && /Fica Corte \+ Lavagem \+ Pigmentação Capilar \(Tintura\)/.test(r.reply), r.reply)
  const r2 = await turno({ msg: 'Sim', state: r.state, ai: { intent: 'other', reply: 'Ok' }, contexto: ctxCliente('Samuel Teste'), futuros: fut })
  const troca = r2.chamadas.find((x: any) => x.alvo === 'phone_change_booking_service')
  checar('63e "Sim" grava Corte + Lavagem + Tintura', troca?.args?.p_service_name === `Corte + Lavagem + ${TINT}`, { reply: r2.reply, args: troca?.args })
}
// 63f. Pergunta de existência depois de reservado continua sendo só pergunta (não vira inclusão).
{
  const st = { services: ['Corte + Lavagem'], date: dia1, time: '10:30', name: 'Samuel Teste', completed: true }
  const r = await turno({ msg: 'Vocês pinta cabelo', state: st, ai: { intent: 'faq', reply: 'Sim, fazemos Pigmentação Capilar (Tintura) por R$ 50,00.' }, contexto: ctxCliente('Samuel Teste'), futuros: [{ id: 'b63', booking_date: dia1, start_time: '10:30:00', service_name: 'Corte + Lavagem' }] })
  checar('63f "vocês pinta cabelo" responde, não pede confirmação de inclusão', !/Responda sim ou não/.test(r.reply), r.reply)
}

// 64. Juliano (07/10/2026): "pigmentação" sozinha é a Pigmentação Capilar (Tintura) — casava com a de Barba.
{
  const r = await turno({ msg: 'quero corte e pigmentação amanhã às 10h', state: { name: 'Teste Pig', upsell_offer_done: true }, ai: { intent: 'book', reply: 'Vou ver.', updates: { date: amanha, time: '10:00' } }, contexto: ctxCliente('Teste Pig'), vagas: { [amanha]: ['10:00'] } })
  const criou = r.chamadas.find((x: any) => x.alvo === 'create_public_booking_v15')
  const nome = String(criou?.args?.p_service_name || (r.state?.services || []).join(' + '))
  checar('64 "pigmentação" = Pigmentação Capilar (Tintura), não de Barba', nome.includes(TINT) && !/Pigmentação de Barba/.test(nome), { reply: r.reply, nome })
}

// 65. Regra do Juliano (07/10/2026), caso Samuel: só o bigode é cortesia da casa — nada de Barba Express.
{
  const st = { date: dia1, time: '10:30', name: 'Samuel Teste', services: [], upsell_offer_done: true }
  const r = await turno({ msg: 'Eu tou só bigode para fazer', state: st, ai: { intent: 'services', reply: 'Para fazer somente o bigode, não temos um serviço avulso no catálogo. A opção cadastrada é a Barba Express, no valor de R$ 35,00.', updates: { services: ['Barba Express'] } }, contexto: ctxCliente('Samuel Teste'), vagas: { [dia1]: ['10:30'] } })
  checar('65a só o bigode: cortesia, sem Barba Express', /cortesia da casa/.test(r.reply) && !/Barba Express, no valor|R\$ 35/.test(r.reply) && !(r.state?.services || []).includes('Barba Express'), { reply: r.reply, services: r.state?.services })
  checar('65a só o bigode: volta a perguntar o serviço', /É corte ou corte \+ barba\?/.test(r.reply) && !reservou(r), r.reply)
  const r2 = await turno({ msg: 'quero corte e o bigode amanhã às 10h', state: { name: 'Teste Bigode', upsell_offer_done: true }, ai: { intent: 'book', reply: 'Vou ver.', updates: { services: ['Corte de cabelo', 'Barba Express'], date: amanha, time: '10:00' } }, contexto: ctxCliente('Teste Bigode'), vagas: { [amanha]: ['10:00'] } })
  const criou = r2.chamadas.find((x: any) => x.alvo === 'create_public_booking_v15')
  checar('65b corte + bigode: reserva só o corte e avisa a cortesia', criou?.args?.p_service_name === 'Corte de cabelo' && /cortesia da casa/.test(r2.reply), { reply: r2.reply, servico: criou?.args?.p_service_name })
}

// 66. Pedido do Juliano (07/10/2026): toda reserva NOVA da JuIA manda push pro celular/relógio.
{
  const r = await turno({ msg: `Quero corte de cabelo ${dia1 === amanha ? 'amanhã' : 'dia ' + dia1.slice(8, 10) + '/' + dia1.slice(5, 7)} às 10h`, state: { upsell_offer_done: true },
    ai: { intent: 'book', reply: 'Vou ver.', updates: { services: ['Corte de cabelo'], date: dia1, time: '10:00' } }, contexto: ctxCliente('Pedro Teste'), vagas: { [dia1]: ['10:00'] } })
  const push = r.saidas.find((s: any) => s.url.includes('/send-push') && /Novo agendamento pela JuIA/.test(s.body?.custom?.title || ''))
  checar('66 reserva da JuIA manda push "Novo agendamento"', reservou(r) && Boolean(push) && /Pedro Teste/.test(push?.body?.custom?.body) && /10:00/.test(push?.body?.custom?.body) && /Corte de cabelo/.test(push?.body?.custom?.body), { push: push?.body })
  const r2 = await turno({ msg: 'bom dia', ai: { intent: 'other', reply: 'Bom dia!' }, contexto: ctxCliente('Pedro Teste') })
  checar('66 conversa sem reserva não manda push de agendamento', !r2.saidas.some((s: any) => /Novo agendamento/.test(s.body?.custom?.title || '')), r2.saidas.map((s: any) => s.body?.custom?.title))
}

// 67. Pedido do Juliano (07/10/2026): a pergunta do período só cita o que ainda tem vaga.
{
  const tardeNoite = ['12:30', '13:00', '13:30', '14:00', '14:30', '15:00', '15:30', '16:00', '17:00', '18:00', '18:15', '18:30']
  const r = await turno({ msg: 'tem horário?', state: { services: ['Corte de cabelo'], servicos_escolhidos: ['Corte de cabelo'], date: dia1 }, ai: { intent: 'availability', reply: 'Vou ver.', updates: { date: dia1 } }, contexto: ctxCliente('Teste Periodo'), vagas: { [dia1]: tardeNoite } })
  checar('67a só tarde e noite: não oferece manhã', /à tarde ou no final do dia\?/.test(r.reply) && !/de manhã|Manhã/.test(r.reply), r.reply)
  const soTarde = ['12:30', '13:00', '13:15', '13:30', '14:00', '14:30', '15:00', '15:30', '16:00', '16:30', '17:00']
  const r2 = await turno({ msg: 'tem horário?', state: { services: ['Corte de cabelo'], servicos_escolhidos: ['Corte de cabelo'], date: dia1 }, ai: { intent: 'availability', reply: 'Vou ver.', updates: { date: dia1 } }, contexto: ctxCliente('Teste Periodo'), vagas: { [dia1]: soTarde } })
  checar('67b um período só: lista os horários direto, sem perguntar o período', !/Você prefere/.test(r2.reply) && /12:30/.test(r2.reply) && /17:00/.test(r2.reply), r2.reply)
  const diaTodo = ['08:30', '09:00', '09:30', '10:00', '11:00', '13:00', '14:00', '15:00', '16:00', '18:00', '18:30']
  const r3 = await turno({ msg: 'tem horário?', state: { services: ['Corte de cabelo'], servicos_escolhidos: ['Corte de cabelo'], date: dia1 }, ai: { intent: 'availability', reply: 'Vou ver.', updates: { date: dia1 } }, contexto: ctxCliente('Teste Periodo'), vagas: { [dia1]: diaTodo } })
  checar('67c dia inteiro com vaga: pergunta os três períodos', /de manhã, à tarde ou no final do dia\?/.test(r3.reply), r3.reply)
}

{
  // v29.281.0 — caso 08/10/2026 14h57: "nn" = não, "pk" = porque; amanhã recusado não vira oferta de amanhã
  const amanhaISO = (() => { const d = new Date(Date.now() - 3 * 3600e3 + 86400e3); return d.toISOString().slice(0, 10) })()
  const r = await turno({ msg: 'Amanhã pra mim nn da pk eu sai do serviço e vou pra São Paulo', state: { services: ['Corte de cabelo'], servicos_escolhidos: ['Corte de cabelo'] }, ai: { intent: 'availability', reply: 'Vou ver.', updates: { date: amanhaISO } }, contexto: ctxCliente('Teste Recusa'), vagas: { [amanhaISO]: ['12:10', '13:00', '15:45'] } })
  checar('68a "amanhã nn dá pk…" é recusa do dia: não oferece amanhã, pergunta outro dia', !/Consigo te atender/.test(r.reply) && /outro dia/.test(r.reply) && !/12:10/.test(r.reply), r.reply)
  const r2 = await turno({ msg: 'amanhã às 15:45 dá?', state: { services: ['Corte de cabelo'], servicos_escolhidos: ['Corte de cabelo'] }, ai: { intent: 'availability', reply: 'Vou ver.', updates: { date: amanhaISO } }, contexto: ctxCliente('Teste Recusa'), vagas: { [amanhaISO]: ['12:10', '13:00', '15:45'] } })
  checar('68b pergunta normal de amanhã segue oferecendo', !/não dá para você/.test(r2.reply), r2.reply)
}

{
  // v29.282.0 — caso Marcelo 08/10/2026 15h49: "quero após as 16" com o dia de amanhã só até 15:45
  const amanhaISO = (() => { const d = new Date(Date.now() - 3 * 3600e3 + 86400e3); return d.toISOString().slice(0, 10) })()
  const depois = (() => { const d = new Date(Date.now() - 3 * 3600e3 + 2 * 86400e3); return d.toISOString().slice(0, 10) })()
  const r = await turno({ msg: 'quero após as 16', state: { services: ['Corte de cabelo'], servicos_escolhidos: ['Corte de cabelo'], date: amanhaISO }, ai: { intent: 'availability', reply: 'Vou ver.', updates: { date: amanhaISO } }, contexto: ctxCliente('Teste Piso'), vagas: { [amanhaISO]: ['12:10', '13:00', '14:00', '15:00', '15:45'], [depois]: ['10:00', '16:30', '17:30'] } })
  checar('69a "após as 16" sem vaga depois: diz que não tem depois das 16', /depois d(as|e) 16|após as 16|depois disso não tenho/i.test(r.reply) && !/Consigo te atender amanhã sim/.test(r.reply), r.reply)
}

{
  // v29.289.0 — caso Frei (09/10/2026, 13h22): 🙏🏿 depois de entrar na lista de espera não reabre a consulta
  const r = await turno({ msg: '🙏🏿', state: { services: ['Corte de cabelo'], servicos_escolhidos: ['Corte de cabelo'], date: hoje, name: 'Frei Teste', phone: '5511900000001' },
    ai: { intent: 'availability', reply: 'Vou ver.', updates: {} }, contexto: ctxCliente('Frei Teste'), vagas: { [amanha]: ['09:25', '10:15'] } })
  checar('70a emoji de agradecimento não repete "não tenho mais vaga"', !/não tenho mais vaga|Quer que eu reserve/i.test(r.reply) && !r.state?.pending_waitlist, r.reply)
  // 13h50: corte + sobrancelha (60 min) não cabe às 16:45, o corte (45 min) cabe — oferece o corte e a sobrancelha fica pra hora
  const st = { services: ['Corte de cabelo', 'Sobrancelha Masculina'], servicos_escolhidos: ['Corte de cabelo', 'Sobrancelha Masculina'], date: dia1, time: '16:45', name: 'Frei Teste', phone: '5511900000001', upsell_offer_done: true }
  const base = { contexto: ctxCliente('Frei Teste'), vagasPorDuracao: (min: number) => (min <= 45 ? ['16:45'] : []), ai: { intent: 'book', reply: 'Vou ver.', updates: {} } }
  const r2 = await turno({ ...base, reservaErro: 'Horário indisponível', msg: 'Consigo corte de cabelo e sobrancelha', state: st })
  checar('70b oferece o corte às 16:45 e a sobrancelha na hora', /16:45, o espaço livre na agenda cabe um serviço só: Corte de cabelo/.test(r2.reply) && /Sobrancelha Masculina o Ju vê na hora/.test(r2.reply) && r2.state?.pending_fit_choice?.naHora === true, r2.reply)
  // v29.341.0 — caso Carlos (04/11): 'Horário fora do atendimento.' saía cru pro cliente
  const r2b = await turno({ ...base, reservaErro: 'Horário fora do atendimento.', msg: 'Consigo corte de cabelo e sobrancelha', state: st })
  checar('70b2 fora do atendimento: não manda o erro cru, explica e oferece o que cabe', !/fora do atendimento/i.test(r2b.reply) && /16:45/.test(r2b.reply), r2b.reply)
  const r3 = await turno({ ...base, msg: '1', state: r2.state })
  const criou = r3.chamadas.find((x: any) => x.alvo === 'create_public_booking_v15')
  checar('70c "1" reserva só o corte às 16:45 com a sobrancelha anotada', criou?.args?.p_service_name === 'Corte de cabelo' && criou?.args?.p_start_time === '16:45' && /Sobrancelha Masculina/.test(criou?.args?.p_notes || ''), { reply: r3.reply, args: criou?.args })
  // 10/10, 10h17: "Ok fico no aguardo obg" à oferta "te aviso se abrir vaga hoje" é o aceite do aviso
  const r5 = await turno({ msg: 'Ok fico no aguardo obg', state: { services: ['Corte de cabelo'], servicos_escolhidos: ['Corte de cabelo'], date: hoje, name: 'Mr Teste', pending_waitlist: { date: hoje, period: null, service_name: 'Corte de cabelo', service_price: 50, duration_minutes: 45 } },
    ai: { intent: 'availability', reply: 'Vou ver.', updates: {} }, contexto: ctxCliente('Mr Teste'), vagas: { [amanha]: ['09:25'] } })
  checar('70d "fico no aguardo" entra na lista de espera', r5.saidas.some((s: any) => s.url.includes('/join-waitlist')) && /lista de espera/.test(r5.reply), r5.reply)
}

{
  // v29.290.0 — caso Frei (13/10/2026, 07h48): serviço + "fim do dia" sem dia dito → oferece hoje, sem perguntar o dia
  const r = await turno({ msg: 'Preciso de um horário para corte e sobrancelha mais para o fim do dia', state: {},
    ai: { intent: 'availability', reply: 'Vou ver.', updates: { services: ['Corte de cabelo', 'Sobrancelha Masculina'] } }, contexto: ctxCliente('Frei Teste'),
    vagas: { [hoje]: ['09:00', '14:00', '17:15', '17:30', '18:00'], [amanha]: ['18:00'] } })
  checar('71a oferece hoje no fim do dia, sem "para qual dia"', !/qual dia/i.test(r.reply) && /^.*Hoje tenho/m.test(r.reply) && /18:00/.test(r.reply) && !/09:00/.test(r.reply), r.reply)
  checar('71b resposta curta', r.reply.length < 160, r.reply.length)
}

{
  // v29.290.0 — caso Cauã (13/10/2026, 07h49): "corte +barba" depois do horário escolhido reserva Corte + Barba Express e avisa
  const r = await turno({ msg: 'Vou querer corte +barba', state: { date: hoje, time: '13:45', name: 'Caua Teste', phone: '5511900000001', upsell_offer_done: true },
    ai: { intent: 'book', reply: 'Vou ver.', updates: {} }, contexto: ctxCliente('Caua Teste'), vagas: { [hoje]: ['13:45'] } })
  const criou = r.chamadas.find((x: any) => x.alvo === 'create_public_booking_v15')
  checar('72a reserva Corte + Barba Express sem a lista das barbas', criou?.args?.p_service_name === 'Corte + Barba Express' && !/Pra barba, qual/.test(r.reply), { reply: r.reply, args: criou?.args })
  checar('72b avisa que dá pra trocar pela barba na navalha', /na navalha, me avise/.test(r.reply), r.reply)
}

{
  // v29.291.0 — caso Venilson (12/10/2026, 16h40): pediu sábado, sábado fechado (viagem) → oferece o PRÓXIMO sábado
  let sab1 = hoje
  while (new Date(sab1 + 'T12:00:00-03:00').getUTCDay() !== 6) sab1 = somar(sab1, 1)
  const sab2 = somar(sab1, 7)
  const dm2 = `${sab2.slice(8, 10)}/${sab2.slice(5, 7)}`
  const terca = (() => { let d = somar(sab1, 1); while (new Date(d + 'T12:00:00-03:00').getUTCDay() !== 2) d = somar(d, 1); return d })()
  const vagas = { [sab1]: [], [sab2]: ['08:30', '09:00', '10:15', '12:00'], [terca]: ['08:30', '15:00'], [amanha]: ['10:00'] }
  const base = { state: { services: ['Corte de cabelo'], servicos_escolhidos: ['Corte de cabelo'], name: 'Venilson Teste' }, contexto: ctxCliente('Venilson Teste') }
  const r1 = await turno({ ...base, msg: 'Sábado', ai: { intent: 'availability', reply: 'Vou ver.', updates: { date: sab1 } }, fechados: [sab1], vagas })
  checar('73a sábado fechado: oferece o sábado seguinte', new RegExp(`sábado \\(${dm2}\\)`).test(r1.reply) && /não abre/.test(r1.reply) && r1.state?.date === sab2, { reply: r1.reply, date: r1.state?.date })
  const r2 = await turno({ ...base, msg: 'Tem sábado?', ai: { intent: 'availability', reply: 'Vou ver.', updates: { date: sab1 } }, vagas })
  checar('73b sábado lotado: oferece o sábado seguinte', new RegExp(`sábado \\(${dm2}\\)`).test(r2.reply) && r2.state?.date === sab2, { reply: r2.reply, date: r2.state?.date })
  const r3 = await turno({ ...base, msg: 'Sábado\n9h\nSim', history: [{ role: 'assistant', content: 'Perfeito! Anotei Corte de cabelo. Para qual dia você quer ver os horários?' }],
    ai: { intent: 'availability', reply: 'Vou ver.', updates: {} }, fechados: [sab1], vagas })
  checar('73c "Sábado / 9h" depois do "para qual dia": sábado seguinte, não terça/quarta', new RegExp(dm2).test(r3.reply) && !/terça|quarta/.test(r3.reply), r3.reply)

  // v29.292.0 — 16h42: "Não dá" à terça oferecida recebeu a MESMA terça. É recusa daquele dia.
  const sab3 = somar(sab2, 7)
  const dm3 = `${sab3.slice(8, 10)}/${sab3.slice(5, 7)}`
  const vagas2 = { ...vagas, [sab3]: ['08:30', '11:00'] }
  const ofTerca = 'Sábado a barbearia não abre (Viagem). Voltamos ao trabalho na terça e aí consigo te atender entre 08:30 e 18:15. Você prefere manhã, tarde ou final do dia?'
  const r4 = await turno({ ...base, msg: 'Não dá', state: { ...base.state, date: terca, dia_semana_pedido: sab1 }, history: [{ role: 'assistant', content: ofTerca }],
    ai: { intent: 'availability', reply: 'Vou ver.', updates: { date: terca } }, fechados: [sab1], vagas: vagas2 })
  checar('74a "Não dá" à terça: oferece o sábado seguinte ao que ele pediu, não a terça', new RegExp(dm2).test(r4.reply) && !/terça/.test(r4.reply) && r4.state?.date === sab2, { reply: r4.reply, date: r4.state?.date })
  const r5 = await turno({ ...base, msg: 'Não posso', state: { ...base.state, date: sab2, dia_semana_pedido: sab1 }, history: [{ role: 'assistant', content: r4.reply }],
    ai: { intent: 'availability', reply: 'Vou ver.', updates: { date: sab2 } }, fechados: [sab1], vagas: vagas2 })
  checar('74b "Não posso" ao sábado oferecido: o sábado depois dele', new RegExp(dm3).test(r5.reply) && r5.state?.date === sab3, { reply: r5.reply, date: r5.state?.date })
  const r6 = await turno({ ...base, msg: 'Não dá', state: { ...base.state, date: terca }, history: [{ role: 'assistant', content: 'Na terça tenho 08:30 ou 15:00. Qual fica melhor?' }],
    ai: { intent: 'availability', reply: 'Vou ver.', updates: { date: terca } }, vagas: vagas2 })
  checar('74c "Não dá" sem dia preferido: pergunta qual dia, sem repetir a terça', /Qual dia fica melhor/.test(r6.reply) && !/08:30|15:00/.test(r6.reply) && !r6.state?.date, { reply: r6.reply, date: r6.state?.date })
}

{
  // v29.293.0 — revisão de 14/10/2026 (conversas de 13 e 14/10)
  const svc = { services: ['Corte de cabelo'], servicos_escolhidos: ['Corte de cabelo'] }
  // Felipe 17h53: "De tarde, de 5:30 em diante" → é 17:30, não "às 05:30 ainda estamos fechados"
  const r1 = await turno({ msg: 'De tarde, de 5:30 em diante', state: { ...svc, date: amanha }, ai: { intent: 'availability', reply: 'Vou ver.', updates: { date: amanha } },
    contexto: ctxCliente('Felipe Teste'), vagas: { [amanha]: ['09:40', '14:00', '17:30', '18:00'] } })
  checar('75a "5:30" à tarde é 17:30, não madrugada', !/05:30|ainda estamos fechados/.test(r1.reply) && /17:30/.test(r1.reply), r1.reply)
  const r1b = await turno({ msg: 'às 7:30 da manhã tem?', state: { ...svc, date: amanha }, ai: { intent: 'availability', reply: 'Vou ver.', updates: { date: amanha } },
    contexto: ctxCliente('Felipe Teste'), vagas: { [amanha]: ['09:40', '14:00'] } })
  checar('75b "7:30 da manhã" continua sendo manhã (fechado)', /ainda estamos fechados/.test(r1b.reply), r1b.reply)
  // Antonio 17h54: "Infelizmente não consigo ir nesses horários" depois da lista de amanhã → não repete a lista
  const lista = 'Amanhã consigo te atender entre 09:40 e 13:30 — por exemplo 09:40, 10:45, 12:15 ou 13:30. Qual fica melhor pra você?'
  const r2 = await turno({ msg: 'Infelizmente não consigo ir nesses horários', history: [{ role: 'assistant', content: lista }],
    state: { ...svc, date: amanha, last_requested_time: '18:30', last_requested_date: amanha }, ai: { intent: 'availability', reply: 'Vou ver.', updates: {} },
    contexto: ctxCliente('Antonio Teste'), vagas: { [amanha]: ['09:40', '10:45', '12:15', '13:30'] } })
  checar('75c recusa dos horários: não repete a lista, leva 18:30 de amanhã ao Juliano', !/09:40/.test(r2.reply) && /amanhã às 18:30/.test(r2.reply) && r2.saidas.some((s: any) => s.url.includes('send-push')), r2.reply)
  // Ana 12h23: "Nossa então não consigo ir" depois dos horários de hoje → pergunta o horário que serve
  const r3 = await turno({ msg: 'Nossa🥲 então não consigo ir', history: [{ role: 'assistant', content: 'Para Corte de cabelo hoje, estes são os horários disponíveis: 15:00, 15:15, 16:45. Qual você prefere?' }],
    state: { ...svc, date: hoje }, ai: { intent: 'availability', reply: 'Vou ver.', updates: {} }, contexto: ctxCliente('Ana Teste'), vagas: { [hoje]: ['15:00', '15:15', '16:45'] } })
  checar('75d "então não consigo ir": pergunta qual horário serve', /Qual horário ficaria bom/.test(r3.reply) && !/15:00/.test(r3.reply) && !r3.state?.dismissed, r3.reply)
  // Moisés 18h06: "Falar com o Junior" → chama o Juliano
  const r4 = await turno({ msg: 'Falar com o Junior', state: { ...svc, date: amanha }, ai: { intent: 'availability', reply: 'Vou ver.', updates: {} }, contexto: ctxCliente('Moises Teste'), vagas: { [amanha]: ['09:40'] } })
  checar('75e "Falar com o Junior" vira pedido de gente', /avisar o Juliano/.test(r4.reply) && !/09:40/.test(r4.reply), r4.reply)
  // Magno 14h48: repetir o atendimento de 4 serviços, com a duração
  const r5 = await turno({ msg: 'Quanto tempo pra fazer (corte tintura limpeza) igual da ultima vez ?', state: {}, ai: { intent: 'availability', reply: 'Vou ver.', updates: {} },
    contexto: ctxCliente('Magno Teste', { last_services: 'Corte de cabelo + Depilação nasal (cera quente) + Depilação orelhas + Pigmentação Capilar (Tintura)', last_visit: '2026-09-17' }) })
  checar('75f repetir: os 4 serviços e a duração', /Corte de cabelo \+ Depilação nasal \(cera quente\) \+ Depilação orelhas \+ Pigmentação Capilar/.test(r5.reply) && /2h25/.test(r5.reply), r5.reply)
  const r5b = await turno({ msg: 'Sim', state: r5.state, ai: { intent: 'other', reply: 'Ok', updates: {} }, contexto: ctxCliente('Magno Teste', { last_services: 'Corte de cabelo + Depilação nasal (cera quente) + Depilação orelhas + Pigmentação Capilar (Tintura)' }) })
  checar('75g "sim" guarda os 4 serviços', (r5b.state?.services || []).length === 4, r5b.state?.services)
  // Juliano (cliente) 08h26: "Se puder antes me avisa" com horário de hoje → não abre remarcação
  const r6 = await turno({ msg: 'Se puder antes me avisa\nTenho cliente as 10', state: {}, ai: { intent: 'reschedule', reply: 'Ok', updates: {} }, contexto: ctxCliente('Juliano Teste'),
    futuros: [{ id: 'b75', booking_date: hoje, start_time: '09:00:00', service_name: 'Barba na navalha com toalha quente', status: 'confirmed' }] })
  checar('75h "se puder antes me avisa": mantém o horário e avisa o Juliano', /continua guardado/.test(r6.reply) && !/Vamos remarcar/.test(r6.reply) && r6.saidas.some((s: any) => s.url.includes('send-push')), r6.reply)
}

{
  // v29.294.0 — revisão de 20/10/2026 (conversas de 14 a 19/10, viagem 15-17/10)
  // Lucas 15/10 09h19 (dia fechado): "horário para corte às 14h?" → hoje não abre + OFERTA de outro dia, nunca reserva
  for (const intentIA of ['availability', 'book']) {
    const r = await turno({ msg: 'Gostaria de saber se teria horário para corte de cabelo, às 14h?', state: {},
      ai: { intent: intentIA, reply: 'Vou ver.', updates: { date: amanha, time: '14:00', services: ['Corte de cabelo'] } },
      contexto: ctxCliente('Lucas Teste'), fechados: [hoje], vagas: { [hoje]: [], [amanha]: ['10:50', '14:00', '15:00'] } })
    checar(`76a (${intentIA}) "às 14h" sem dia com hoje fechado: oferece, não reserva`, !reservou(r) && /Hoje não/.test(r.reply) && /14:00/.test(r.reply), r.reply)
  }
  // Bruno 15/10 03h23: foto de raspado + desenho + cor → nada de Barba Express inventada
  const foto = 'Cliente enviou uma foto de referência. Descrição da imagem: Corte bem curto e uniforme, raspado próximo à pele, com desenho de chamas em linhas bem definidas nas laterais e na parte traseira, preenchido com coloração rosa vibrante.'
  const rb = await turno({ msg: foto, state: {}, ai: { intent: 'faq', reply: 'Consigo fazer a raspagem e o desenho. A cor precisa ser avaliada pelo Juliano antes. Você quer fazer a raspagem com o desenho?', updates: {} },
    contexto: ctxCliente('Bruno Teste'), vagas: { [amanha]: ['10:50', '12:45'] } })
  checar('76b foto sem barba não anota Barba Express', !(rb.state?.services || []).some((s: string) => /Barba/.test(s)) && !/Barba Express/.test(rb.reply), { reply: rb.reply, services: rb.state?.services })
  const fotoAntiga = 'Cliente enviou uma foto de referência de corte/barba/cor. Descrição da imagem: Corte bem curto, raspado próximo à pele, com desenho de chamas nas laterais.'
  const rb2 = await turno({ msg: fotoAntiga, state: {}, ai: { intent: 'faq', reply: 'Consigo fazer a raspagem com o desenho. Quer marcar?', updates: {} },
    contexto: ctxCliente('Bruno Teste'), vagas: { [amanha]: ['10:50', '12:45'] } })
  checar('76b2 cabeçalho antigo "corte/barba/cor" também não vira barba', !(rb2.state?.services || []).some((s: string) => /Barba/.test(s)), rb2.state?.services)
  // Bruno 03h26: "Qual seria o total pf?" com serviço e dia na mesa → responde o valor (era "me embolei")
  const rp = await turno({ msg: 'Qual seria o total pf?', history: [{ role: 'assistant', content: 'Consigo te atender na terça sim! Ainda tenho alguns horários para Raspar a cabeça + Freestyle (risquinho) (aproximadamente 60 min). Você prefere de manhã ou à tarde?' }],
    state: { services: ['Raspar a cabeça', 'Freestyle (risquinho)'], date: amanha }, ai: { intent: 'availability', reply: 'Vou ver.', updates: {} },
    contexto: ctxCliente('Bruno Teste'), vagas: { [amanha]: ['08:30', '09:00', '09:30', '10:00', '10:30', '11:00', '13:00', '14:00', '15:00', '16:00', '17:00', '18:00'] } })
  checar('76c "qual o total?" responde o valor', /R\$ ?\d/.test(rp.reply), rp.reply)
  // Alessandra 16/10 09h57: explica e adia ("vou ver com o meu marido e volto") → não repete a lista
  const listaManha = 'Na terça, no período da manhã, estes são todos os horários disponíveis para aproximadamente 45 minutos: 10:50, 11:00, 11:15. Qual você prefere?'
  const ra = await turno({ msg: 'De manhã meus filhos estudam! Vou ver com o meu marido e volto a falar com vc!!!', history: [{ role: 'assistant', content: listaManha }],
    state: { services: ['Corte de cabelo'], date: amanha, period: 'morning' }, ai: { intent: 'availability', reply: 'Vou ver.', updates: {} },
    contexto: ctxCliente('Alessandra Teste'), vagas: { [amanha]: ['10:50', '11:00', '11:15'] } })
  checar('76d adiou com motivo: "fico no aguardo", sem a lista', /aguardo/.test(ra.reply) && !/10:50/.test(ra.reply), ra.reply)
  // Laudiceia 16/10 18h47: "Só consigo amanhã / Mas obrigado" (amanhã fechado) → despedida, sem "me embolei"
  const rl = await turno({ msg: 'Só consigo amanhã\nMas obrigado', history: [{ role: 'assistant', content: listaManha }],
    state: { services: ['Corte de cabelo'], date: amanha }, ai: { intent: 'availability', reply: 'Vou ver.', updates: {} },
    contexto: ctxCliente('Laudiceia Teste'), vagas: { [amanha]: ['10:50', '11:00', '11:15'] } })
  checar('76e "mas obrigado" encerra com porta aberta', /quando quiser/i.test(rl.reply) && !/10:50/.test(rl.reply), rl.reply)
}

{
  // v29.296.0 — caso Vanessa (20/10/2026, 16h50): oferta de retorno numa quinta, "Precisa ser após as 15:00 de
  // terça ou quarta feira" → terça ou quarta DAQUELA semana, nunca a quinta oferecida.
  let quinta = somar(hoje, 14); while (new Date(quinta + 'T12:00:00-03:00').getUTCDay() !== 4) quinta = somar(quinta, 1)
  const terca2 = somar(quinta, -2), quarta2 = somar(quinta, -1)
  const r = await turno({ msg: 'Precisa ser após as 15:00 de terça ou quarta feira.', state: { services: ['Corte de cabelo'], date: quinta, pending_rebook: { date: quinta, time: '11:30', services: ['Corte de cabelo'] } },
    ai: { intent: 'book', reply: 'Vou ver.', updates: { time: '15:00' } }, contexto: ctxCliente('Vanessa Teste'),
    vagas: { [terca2]: ['15:00', '16:00'], [quarta2]: ['15:00'], [quinta]: ['11:30', '15:00'] } })
  const dia = r.state?.date
  checar('77a "terça ou quarta" à oferta de quinta: fica na terça/quarta da mesma semana', (dia === terca2 || dia === quarta2) && !new RegExp(`${quinta.slice(8, 10)}/${quinta.slice(5, 7)}`).test(r.reply), { dia, reply: r.reply })
}

{
  // v29.297.0 — caso Dorta (20/10/2026, 10h09): "Dia 24/10/2016" (ano errado) virava dia passado e a resposta
  // era "Hoje tenho…". O dia e o mês valem; o ano digitado errado é ignorado.
  let alvo = somar(hoje, 4); while ([0, 1].includes(new Date(alvo + 'T12:00:00-03:00').getUTCDay())) alvo = somar(alvo, 1)
  const escrito = `Dia ${alvo.slice(8, 10)}/${alvo.slice(5, 7)}/2016`
  const r = await turno({ msg: escrito, history: [{ role: 'assistant', content: 'Certo. Pra quando você quer deixar reservado?\n*1* — Nos próximos dias\n*2* — Semana que vem\n*3* — Daqui a 15 dias' }],
    state: { services: ['Corte de cabelo'] }, ai: { intent: 'availability', reply: 'Vou ver.', updates: { date: `2016-${alvo.slice(5, 7)}-${alvo.slice(8, 10)}` } },
    contexto: ctxCliente('Dorta Teste'), vagas: { [hoje]: ['10:30', '11:30'], [alvo]: ['08:30', '10:15'] } })
  checar('78a data com ano errado ("/2016") fica no dia e mês pedidos', r.state?.date === alvo && !/^Hoje/.test(r.reply), { date: r.state?.date, reply: r.reply })
}

{
  // v29.299.0 — caso Filipe (21/10/2026, 14h09): marcado às 15:00, pediu 15:30 (ocupado). A lista de alternativas
  // trazia o próprio 15:00, e "deixa as 15:00 então" virou "mudar de 15:00 para 15:00?".
  const futuros = [{ id: 'b79', booking_date: dia1, start_time: '15:00:00', service_name: 'Corte de cabelo', status: 'confirmed', duration_minutes: 45 }]
  const vagas = { [dia1]: ['15:00', '17:00', '17:45', '18:15'] }
  const r1 = await turno({ msg: 'sim', state: { pending_reschedule_booking_id: 'b79', date: dia1, time: '15:30' },
    ai: { intent: 'reschedule', reply: 'Vou ver.', updates: {} }, contexto: ctxCliente('Filipe Teste'), futuros, vagas })
  checar('79a alternativas da remarcação sem o horário que ele já tem', /17:00/.test(r1.reply) && !/15:00/.test(r1.reply), r1.reply)
  const r2 = await turno({ msg: 'deixa as 15:00 antão e obrigado', state: { pending_reschedule_booking_id: 'b79', date: dia1 },
    ai: { intent: 'reschedule', reply: 'Vou ver.', updates: { time: '15:00' } }, contexto: ctxCliente('Filipe Teste'), futuros, vagas })
  checar('79b pedir o mesmo horário mantém, sem "mudar de 15:00 para 15:00"', /mantido/.test(r2.reply) && !/Confirmando|mudar/i.test(r2.reply) && !r2.state?.pending_reschedule_booking_id, { reply: r2.reply, st: r2.state?.pending_reschedule_booking_id })
  // trocar para outro horário segue funcionando
  const r3 = await turno({ msg: '17:00', state: { pending_reschedule_booking_id: 'b79', date: dia1 },
    ai: { intent: 'reschedule', reply: 'Vou ver.', updates: { time: '17:00' } }, contexto: ctxCliente('Filipe Teste'), futuros, vagas })
  checar('79c outro horário continua pedindo confirmação da troca', /15:00/.test(r3.reply) && /17:00/.test(r3.reply) && /sim ou n/i.test(r3.reply), r3.reply)
}

{
  // v29.299.0 — caso Rafa (21/10/2026, 10h13): "vc era farmaceutico?" no meio da oferta de horários recebeu só a lista.
  const r = await turno({ msg: 'Hmm preciso verificar meus horarios qualquer coisa eu retorno\nso uma duvida vc era farmaceutico?',
    history: [{ role: 'assistant', content: 'Hoje tenho 10:30, 12:15, 15:15. Qual fica melhor pra você?' }],
    state: { services: ['Corte de cabelo'], date: hoje }, ai: { intent: 'availability', reply: 'Vou ver.', updates: {} },
    contexto: ctxCliente('Rafa Teste'), vagas: { [hoje]: ['10:30', '12:15', '15:15'] } })
  checar('80 pergunta sobre a formação do Juliano é respondida, sem a lista de novo', /farmac[eê]utico/i.test(r.reply) && !/10:30|15:15/.test(r.reply), r.reply)
}

{
  // v29.300.0 — caso Alexandre (22/10/2026, 12h47): com a lista de hoje na mesa, "Pode ser na próxima semana 18:15"
  // recebeu "Hoje às 18:15 já está ocupado" e, depois de "Pode ser na próxima semana", "Hoje às 18:15. É corte ou…".
  // O Juliano assumiu na mão e marcou quinta da semana seguinte às 18:15.
  const wdHoje = new Date(hoje + 'T12:00:00Z').getUTCDay()
  const seg = somar(hoje, ((8 - wdHoje) % 7) || 7)
  const [ter, qua, qui, sex] = [1, 2, 3, 4].map((n) => somar(seg, n))
  const vagas = { [hoje]: ['13:15', '13:45', '16:15', '16:45'], [ter]: ['17:00', '18:15'], [qua]: ['18:15'], [qui]: ['09:00', '18:15'], [sex]: ['10:00'] }
  const listaHoje = 'Consigo te atender hoje, entre 13:15 e 16:45. Por exemplo: 13:15, 13:45, 16:15, 16:45. Qual fica melhor pra você?'
  const r1 = await turno({ msg: 'Pode ser na próxima semana 18:15', history: [{ role: 'assistant', content: listaHoje }],
    state: { date: hoje }, ai: { intent: 'availability', reply: 'Vou ver.', updates: { date: hoje, time: '18:15' } },
    contexto: ctxCliente('Alexandre Teste'), vagas })
  const dm = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`
  checar('81a "próxima semana 18:15" não fica em hoje e oferece os dias da semana seguinte com 18:15',
    !/^(Boa tarde, Alexandre! )?Hoje/i.test(r1.reply) && !/\bhoje\b/i.test(r1.reply) && new RegExp(dm(ter)).test(r1.reply) && new RegExp(dm(qui)).test(r1.reply) && !new RegExp(dm(sex)).test(r1.reply) && r1.state?.date !== hoje,
    { reply: r1.reply, date: r1.state?.date })
  const r2 = await turno({ msg: 'Pode ser na próxima semana', history: [{ role: 'assistant', content: 'Hoje às 18:15 já está ocupado. O mais próximo que tenho é 16:45.' }],
    state: { date: hoje, time: '18:15' }, ai: { intent: 'book', reply: 'Vou ver.', updates: {} },
    contexto: ctxCliente('Alexandre Teste'), vagas })
  checar('81b "próxima semana" sem horário novo sai de hoje', !/\bhoje\b/i.test(r2.reply) && r2.state?.date !== hoje && !reservou(r2), { reply: r2.reply, date: r2.state?.date })
  // "Quinta tá bom" logo depois da oferta com "quinta (dd/mm)": vale a quinta oferecida, mesmo se hoje for quinta
  const nomeQui = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'][new Date(qui + 'T12:00:00Z').getUTCDay()]
  const r3 = await turno({ msg: 'Quinta tá bom', history: [{ role: 'assistant', content: r1.reply }],
    state: { ...(r1.state || {}), services: ['Corte de cabelo'] }, ai: { intent: 'book', reply: 'Vou ver.', updates: { date: qui, time: '18:15' } },
    contexto: ctxCliente('Alexandre Teste'), vagas })
  const reserva = r3.chamadas.find((x: any) => x.alvo === 'create_public_booking_v15')
  checar('81c "Quinta tá bom" fica na quinta oferecida', nomeQui === 'quinta' && (reserva ? reserva.args?.p_booking_date === qui : r3.state?.date === qui) && !/\bhoje\b/i.test(r3.reply), { reply: r3.reply, date: r3.state?.date, reserva: reserva?.args?.p_booking_date })
}

// 82. Caso Adriana (23/10/2026, 10h06): respondeu o convite de retorno com "Ola" / "Meu pai está internado" e
// ouviu "Consigo te atender na terça (27/10) sim!". Notícia difícil = solidariedade, sem horário, conversa fechada.
{
  const conviteTxt = 'Oi, Adriana. Já faz quase duas semanas do seu corte aqui na barbearia. Quer deixar o próximo horário reservado?\n*1* — Quero sim\n*2* — Agora não, obrigado'
  const r1 = await turno({ msg: 'Ola\nMeu pai está internado', history: [{ role: 'assistant', content: conviteTxt }],
    state: {}, ai: { intent: 'availability', reply: 'Vou ver.', updates: { date: dia1 } },
    contexto: ctxCliente('Adriana Teste', { last_services: 'Corte de cabelo' }), vagas: { [dia1]: ['09:00', '10:00', '14:00'] } })
  checar('82a notícia difícil: solidariedade', /Sinto muito/.test(r1.reply) && /recupera/.test(r1.reply), r1.reply)
  checar('82a notícia difícil: sem oferta de horário', !/Consigo te atender|\d{2}:\d{2}|manh[ãa]|tarde/i.test(r1.reply), r1.reply)
  checar('82a notícia difícil: conversa fechada, sem reserva', r1.state?.dismissed === true && !r1.chamadas.some((x: any) => x.alvo === 'create_public_booking_v15'), r1.state)
  const r2 = await turno({ msg: 'Minha mãe faleceu ontem, depois eu remarco', history: [{ role: 'assistant', content: conviteTxt }],
    state: {}, ai: { intent: 'availability', reply: 'Vou ver.', updates: {} }, contexto: ctxCliente('Adriana Teste'), vagas: { [dia1]: ['09:00'] } })
  checar('82b luto: sentimentos, sem horário', /sentimentos/.test(r2.reply) && !/\d{2}:\d{2}/.test(r2.reply), r2.reply)
  const r3 = await turno({ msg: 'Meu pai saiu do hospital, tem horário sábado?', history: [], state: {},
    ai: { intent: 'availability', reply: 'Vou ver.', updates: { date: dia1 } }, contexto: ctxCliente('Adriana Teste'), vagas: { [dia1]: ['09:00', '10:00'] } })
  checar('82c pediu horário na mesma frase: atendimento normal', !/Sinto muito/.test(r3.reply), r3.reply)
}

// 83. Caso Anderson (24/10/2026, 06h31): "acabei machucando no trabalho ontem, não estou nem andando, peço
// desculpas, deixa para a próxima" levou "Quer já deixar outro horário marcado? Na terça…". Machucado avisando
// que não vem hoje: cancela sem perguntar, solidariedade, nenhuma oferta, conversa fechada.
{
  const msg = 'Bom dia estou mandando msg para avisar que hoje não vou conseguir ir eu acabei machucando no trabalho ontem não estou nem andando e peço desculpas deixa para a próxima'
  const r = await turno({ msg, ai: { intent: 'cancel', reply: 'Ok' }, contexto: ctxCliente('Anderson Teste'),
    futuros: [{ id: 'b83', booking_date: hoje, start_time: '09:30:00', service_name: 'Corte de cabelo' }], vagas: { [dia1]: ['08:30', '11:45', '15:00'] } })
  checar('83a machucado: cancela sem perguntar remarcar ou cancelar', cancelou(r) && !/Remarcar|Responda sim/.test(r.reply), r.reply)
  checar('83b solidariedade sem oferta de horário', /Anderson/.test(r.reply) && /Sinto muito/.test(r.reply) && /recupera/.test(r.reply) && !/\d{2}:\d{2}|Quer já deixar/i.test(r.reply), r.reply)
  checar('83c conversa fechada', r.state?.dismissed === true && !r.state?.pending_rebook, r.state)
  const r2 = await turno({ msg: 'pode cancelar meu horário', ai: { intent: 'cancel', reply: 'Ok' }, contexto: ctxCliente('Carlos Teste'),
    futuros: [{ id: 'b83b', booking_date: dia1, start_time: '10:00:00', service_name: 'Corte de cabelo' }], vagas: { [dia2]: ['12:30'] } })
  checar('83d cancelamento comum continua oferecendo outro horário', cancelou(r2) && /Quer já deixar outro horário/.test(r2.reply), r2.reply)
}

// 84. Caso Jessica (26-27/10/2026). (a) Segunda, dia fechado: "Oi Ju / Consegue me atender hoje?" virou pedido de
// gente ("Vou avisar o Juliano; ele já encerrou o expediente"). (b) Com 10:00 marcado, "adiantar o horário?" recebeu
// "para qual dia?" e "Hoje mais cedo" recebeu uma lista com 10:15 e 11:55.
{
  const r1 = await turno({ msg: 'Oi Ju\nConsegue me atender hoje?', ai: { intent: 'availability', reply: 'Vou ver.', updates: { date: hoje } },
    contexto: ctxCliente('Jessica Teste', { last_services: 'Corte de cabelo' }), vagas: { [hoje]: ['09:00', '14:00'] } })
  checar('84a "Ju, consegue me atender?" é pedido de horário, não de gente', !r1.handoff && !/Vou avisar o Juliano/.test(r1.reply), r1.reply)
  const futuros = [{ id: 'b84', booking_date: hoje, start_time: '10:00:00', service_name: 'Corte de cabelo', status: 'confirmed', duration_minutes: 30 }]
  const vagas = { [hoje]: ['09:00', '09:30', '10:15', '11:55'] }
  const r2 = await turno({ msg: 'Oi Ju Será que é possível adiantar o horário?', state: { pending_reschedule_booking_id: 'b84' },
    ai: { intent: 'reschedule', reply: 'Vou ver.', updates: {} }, contexto: ctxCliente('Jessica Teste'), futuros, vagas })
  checar('84b "adiantar" não pergunta o dia e só oferece antes das 10h', !/Para qual dia/.test(r2.reply) && /09:00/.test(r2.reply) && !/10:15|11:55/.test(r2.reply), r2.reply)
  const r3 = await turno({ msg: 'Hoje mais cedo. É possível?', state: { pending_reschedule_booking_id: 'b84', date: hoje },
    ai: { intent: 'reschedule', reply: 'Vou ver.', updates: { date: hoje } }, contexto: ctxCliente('Jessica Teste'), futuros, vagas: { [hoje]: ['10:15', '11:55'] } })
  checar('84c sem nada antes: mantém o horário, sem lista depois', /garantido/.test(r3.reply) && !/10:15|11:55/.test(r3.reply), r3.reply)
}

// 85. Programa de pontos encerrado (Juliano, 27/10/2026). Quem tem 0 ponto não ouve falar de fidelidade na
// reserva; quem tem saldo ouve que é o último prêmio. "Quantos pontos eu tenho?" sem saldo explica o encerramento.
{
  const reserva = (pontos: number) => turno({ msg: '18', state: { services: ['Corte de cabelo'], ditos: { nomes: ['Corte de cabelo'], fams: ['corte'] }, date: dia1, period: 'evening', name: 'Paulo Teste', upsell_offer_done: true },
    history: [{ role: 'assistant', content: 'No fim do dia tenho 18:00 ou 18:15. Qual você prefere?' }],
    ai: { intent: 'book', reply: 'Reservado!', updates: { time: '18:00' } }, contexto: ctxCliente('Paulo Teste', { points: pontos }),
    vagas: { [dia1]: ['18:00', '18:15'] } })
  const r0 = await reserva(0)
  checar('85a reserva com 0 ponto: nada de fidelidade', reservou(r0) && !/ponto|fidelidade/i.test(r0.reply), r0.reply)
  const r3 = await reserva(3)
  // v29.313.0 (Juliano, 28/10): o encerramento ele comunica pessoalmente; a JuIA dá só o saldo.
  // v29.375.0 (caso Edgard): saldo de pontos e Pix saíram da confirmação; ela termina em "Te espero".
  checar('85b reserva com saldo: sem pontos e sem Pix, termina em "Te espero"', reservou(r3) && !/ponto|fidelidade|Pix|chave/i.test(r3.reply) && /Te espero na Barbearia do Ju\.$/.test(r3.reply.trim()), r3.reply)
  const r4 = await turno({ msg: 'quantos pontos eu tenho?', ai: { intent: 'loyalty', reply: 'Vou ver.' }, contexto: ctxCliente('Paulo Teste', { points: 0 }) })
  checar('85c sem saldo: não conta que o programa foi encerrado', /não trabalha com programa de pontos/.test(r4.reply) && !/encerrad|último|2027/.test(r4.reply), r4.reply)
  const r5 = await turno({ msg: 'como funciona a fidelidade?', ai: { intent: 'loyalty', reply: 'Vou ver.' }, contexto: ctxCliente('Paulo Teste', { points: 4 }) })
  checar('85d fidelidade zerada (16/12): não dá saldo nenhum', /não trabalha com programa de pontos/.test(r5.reply) && !/Faltam/.test(r5.reply) && !/encerrad|último|2027/.test(r5.reply), r5.reply)
}

// 86. Caso Fernando (27/10/2026, 16h49): "Sem lavagem" à oferta da lavagem depois da reserva virou Corte + Lavagem
// e o Pix saiu com R$ 60. Citar o item com "sem" na frente é recusa — depois e antes da reserva.
{
  const ctx = ctxCliente('Fernando Teste', { last_services: 'Corte de cabelo' })
  const st = { services: ['Corte de cabelo'], date: dia1, time: '17:40', completed: true, upsell_offer_options: ['Corte + Lavagem', '__none__'], upsell_post_booking: { id: 'b86', date: dia1, time: '17:40', services: ['Corte de cabelo'] } }
  for (const msg of ['Sem lavagem', 'Sem lavagem\nManda o pix\nPor favor', 'dispenso a lavagem']) {
    const r = await turno({ msg, state: st, ai: { intent: 'other', reply: 'Ok', updates: {} }, contexto: ctx })
    const trocou = r.chamadas.some((x: any) => x.alvo === 'phone_change_booking_service')
    checar(`86a "${msg.split('\n')[0]}" não inclui a lavagem`, !trocou && !/Incluído/.test(r.reply), r.reply)
  }
  const r2 = await turno({ msg: 'com lavagem', state: st, ai: { intent: 'other', reply: 'Ok', updates: {} }, contexto: ctx })
  checar('86b "com lavagem" continua incluindo', r2.chamadas.some((x: any) => x.alvo === 'phone_change_booking_service'), r2.reply)
}

// 87. Caso Josue (27/10/2026, 10h13): à pergunta "É corte ou corte + barba?" (horário já escolhido) ele mandou "1" e
// "Com sobrancelha e quanto?" juntos. Reservou só o corte e a sobra virou "qual serviço você quer no lugar?".
{
  const st = { date: dia1, time: '14:30', name: 'Josue Teste', pending_service_pick: { at: new Date().toISOString() }, last_question: { kind: 'service_pick', at: new Date().toISOString(), reply: 'É corte ou corte + barba?' } }
  const r = await turno({ msg: '1\nCom sobrancelha e quanto?', state: st, history: [{ role: 'assistant', content: 'Hoje às 14:30 está livre. É corte ou corte + barba?' }],
    ai: { intent: 'book', reply: 'Ok', updates: { services: ['Corte de cabelo', 'Sobrancelha Masculina'] } }, contexto: ctxCliente('Josue Teste'), vagas: { [dia1]: ['14:30'] } })
  const soCorte = r.chamadas.some((x: any) => x.alvo === 'create_public_booking_v15' && !/Sobrancelha/.test(JSON.stringify(x.args)))
  checar('87a "1 / com sobrancelha" fica com corte + sobrancelha num turno só', JSON.stringify(r.state?.services) === JSON.stringify(['Corte de cabelo', 'Sobrancelha Masculina']) && !soCorte && !/no lugar\?/.test(r.reply), { reply: r.reply, svcs: r.state?.services })
}

// 88. Final 0175 (27/10/2026, 18h04): "Boa tarde" de quem tem nome de WhatsApp só com emoji saiu "Boa noite, cliente!".
{
  const r = await turno({ msg: 'Boa tarde', nomeWhats: '🔥🔥', ai: { intent: 'other', reply: 'Espero que esteja tudo bem com você! Como posso te ajudar hoje?' } })
  checar('88 sem nome no WhatsApp: saudação sem "cliente"', !/cliente/i.test(r.reply) && /^(Bom dia|Boa tarde|Boa noite)! /.test(r.reply), r.reply)
}

// 89. Caso Kelvin (28/10/2026, 11h09): "bom dia", "tudo bem por aí?" e "pode me dizer quais são os horários disponíveis
// hoje" chegaram juntos e a resposta foi só a lista de horários, sem o cumprimento e sem o "tudo bem por aqui".
{
  const r = await turno({ msg: 'bom dia\ntudo bem por ai?\npode me dizer quais são os horarios disponiveis hoje', history: [{ role: 'assistant', content: 'Oi, Kelvin! Caso ainda não tenha cortado o cabelo, hoje tenho alguns horários e posso te incluir na agenda.' }],
    ai: { intent: 'availability', reply: 'Vou ver.', updates: { date: hoje } }, contexto: ctxCliente('Kelvin Teste'), vagas: { [hoje]: ['15:45', '16:30', '18:15'] } })
  checar('89 cumprimenta e responde o "tudo bem?" antes dos horários', /^(Bom dia|Boa tarde|Boa noite), Kelvin! Tudo bem por aqui, e você\?/.test(r.reply) && /15:45/.test(r.reply), r.reply)
}

// 90. Caso Fernando (28/10/2026, 13h40): "Consegue me mandar 2 caixas de depacote 500 er com 60 comprimidos" recebeu
// "Não trabalhamos com medicamentos". Pedido de remédio é para o Juliano (farmacêutico): handoff, sem recusa.
{
  const r = await turno({ msg: 'Consegue me mandar 2 caixas de depacote 500 er com 60 comprimidos', history: [{ role: 'assistant', content: 'Boa tarde, Fernando! Como posso te ajudar hoje?' }],
    ai: { intent: 'other', reply: 'Não trabalhamos com medicamentos ou esse tipo de produto.' }, contexto: ctxCliente('Fernando Teste') })
  checar('90 pedido de remédio vira handoff para o Juliano', r.handoff && /Juliano/.test(r.reply) && !/Não trabalhamos/.test(r.reply), r.reply)
}

// 91. Caso Rogério (29/10/2026, 12h53): "Olá Juliano, boa tarde. / Tudo bem? / Por gentileza, me informe a sua
// disponibilidade de horário para hoje, e a sua tabela de preços dos serviços. / Grato." recebeu só os horários:
// sem "tudo bem por aqui" (vocativo antes do "boa tarde") e sem a tabela pedida.
{
  const r = await turno({ msg: 'Olá Juliano, boa tarde.\nTudo bem?\nPor gentileza, me informe a sua disponibilidade de horário para hoje, e  a sua tabela de preços dos serviços.\nGrato.',
    nomeWhats: 'Rogério Revelles Aguilar', ai: { intent: 'availability', reply: 'Vou ver.', updates: { date: hoje } }, vagas: { [hoje]: ['14:50', '15:15', '16:00'] } })
  checar('91a "Olá Juliano, boa tarde. Tudo bem?" ganha cumprimento e "tudo bem por aqui"', /^(Bom dia|Boa tarde|Boa noite), Rogério! Tudo bem por aqui, e você\?/.test(r.reply), r.reply)
  checar('91b pediu a tabela de preços: o link da tabela vai junto', /14:50/.test(r.reply) && /barbeariadoju\.com\.br\/agendar\/#servicos/.test(r.reply), r.reply)
}

// 92. Caso Thiago (29/10/2026, 11h00, áudio): "Oi, Ju. Bom dia, meu irmão. Tudo bem? Espero que sim, querido. Ju, tem
// como você mandar o seu aplicativo pra mim? O que faz agendamento de horário?…" recebeu "Bom dia, Thiago! Consigo te
// atender amanhã sim!" — sem o "tudo bem" de volta e sem o link pedido.
{
  const r = await turno({ msg: '🎙️ Oi, Ju. Bom dia, meu irmão. Tudo bem? Espero que sim, querido. Ju, tem como você mandar o seu aplicativo pra mim? O que faz agendamento de horário? Pra mim poder agendar um horário? Pra mim ver como que tá a sua agenda amanhã e sábado? Tem como você enviar pra mim, irmão? Por favor? Obrigado, viu? Um abraço.',
    ai: { intent: 'availability', reply: 'Consigo te atender amanhã sim! Você prefere de manhã ou à tarde?', updates: { date: dia1 } }, contexto: ctxCliente('Thiago Teste'), vagas: { [dia1]: ['10:50', '14:00'] } })
  checar('92a cumprimento em várias frases ganha "tudo bem por aqui"', /Tudo bem por aqui, e você\?/.test(r.reply), r.reply)
  checar('92b pediu o aplicativo de agendamento: o link vai junto', /barbeariadoju\.com\.br\/agendar\//.test(r.reply), r.reply)
}

// 93. Caso Thiago (29/10/2026, 11h09, áudio depois da reserva): "Muito obrigado, viu irmão? Deus abençoe aí, forte
// abraço, um bom serviço e até sábado." Carinho se devolve com carinho: agradece, retribui e se despede.
{
  const futuros = [{ id: 'b93', booking_date: dia2, start_time: '14:00:00', service_name: 'Corte + Lavagem', status: 'confirmed', duration_minutes: 50 }]
  const r = await turno({ msg: '🎙️ Muito obrigado, viu irmão? Deus abençoe aí, forte abraço, um bom serviço e até sábado.',
    history: [{ role: 'assistant', content: 'Reservado! Thiago, sábado às 14:00: Corte + Lavagem.' }],
    ai: { intent: 'other', reply: 'De nada!' }, contexto: ctxCliente('Thiago Teste'), futuros })
  checar('93 despedida carinhosa recebe agradecimento, retribuição e "até sábado"', /(Eu que agrade[çc]o|Obrigado)/i.test(r.reply) && /(abra[çc]o|Deus)/i.test(r.reply) && /At[ée] (amanh[ãa]|domingo|segunda|ter[çc]a|quarta|quinta|sexta|s[áa]bado|\d)/.test(r.reply) && !/hor[áa]rio|prefere/i.test(r.reply), r.reply)
}

// 94. Combo Corte + Lavagem + Barba Express (R$ 90, Juliano, 29/10/2026). Pedido pelas partes ou pelo nome, o valor
// dito ao cliente é o do combo, igual ao que o banco cobra — nunca a soma avulsa. No catálogo do simulador (preços
// antigos) o combo vale 70 e as partes somam 75.
{
  const r = await turno({ msg: 'quero corte com lavagem e barba express amanhã às 10', state: { name: 'Paulo Teste', upsell_offer_done: true },
    ai: { intent: 'book', reply: 'Reservado!', updates: { services: ['Corte + Lavagem', 'Barba Express'], date: dia1, time: '10:00' } }, contexto: ctxCliente('Paulo Teste'), vagas: { [dia1]: ['10:00'] } })
  checar('94 corte com lavagem + barba express sai pelo preço do combo, não pela soma', /70,00/.test(r.reply) && !/75,00/.test(r.reply), r.reply)
}

// 95. Caso Thiago (29/10/2026, 11h00): "Pra mim ver como que tá a sua agenda amanhã e sábado?" recebeu só amanhã.
// Dois dias juntos com "e": os dois são respondidos. "hoje ou amanhã" segue sendo alternativa (não entra aqui).
{
  const sab = (() => { let d = dia1; for (let i = 0; i < 7; i++) { if (new Date(d + 'T12:00:00-03:00').getUTCDay() === 6 && d !== dia1) return d; const x = new Date(d + 'T12:00:00-03:00'); x.setUTCDate(x.getUTCDate() + 1); d = x.toISOString().slice(0, 10) } return d })()
  const r = await turno({ msg: 'Tem horário amanhã e sábado pra corte?', state: { services: ['Corte de cabelo'], name: 'Thiago Teste' },
    ai: { intent: 'availability', reply: 'Vou ver.', updates: { date: dia1 } }, contexto: ctxCliente('Thiago Teste'), vagas: { [dia1]: ['10:50', '14:00'], [sab]: ['09:00', '11:15'] } })
  checar('95a "amanhã e sábado": responde amanhã e sábado', /10:50/.test(r.reply) && /09:00/.test(r.reply) && /s[áa]bado/i.test(r.reply), r.reply)
  const r2 = await turno({ msg: 'Tem horário hoje ou amanhã pra corte?', state: { services: ['Corte de cabelo'], name: 'Thiago Teste' },
    ai: { intent: 'availability', reply: 'Vou ver.', updates: { date: hoje } }, contexto: ctxCliente('Thiago Teste'), vagas: { [hoje]: ['15:00'], [dia1]: ['10:50'] } })
  checar('95b "hoje ou amanhã" continua sendo alternativa: só hoje', /15:00/.test(r2.reply) && !/10:50/.test(r2.reply), r2.reply)
}

// 96. Caso Fernando (30/10/2026, 07h34): "me fala se posso e q horas ir cortar cabelo na parte da manhã pq vou 12:00
// buscar meus filhos" virou "Reservado! Hoje às 12:00". Às 12:00 ele tem que SAIR: é teto, a lista termina antes.
{
  const r = await turno({ msg: 'Ju bom dia, me fala se posso e q horas ir cortar cabelo na parte da manhã pq vou 12:00 buscar meus filhos, se não der marco outro dia',
    state: { services: ['Corte de cabelo'], name: 'Fernando Teste', upsell_offer_done: true },
    ai: { intent: 'book', reply: 'Reservado!', updates: { services: ['Corte de cabelo'], date: dia1, time: '12:00' } }, contexto: ctxCliente('Fernando Teste'), vagas: { [dia1]: ['09:00', '10:00', '11:00', '12:00', '14:00'] } })
  checar('96a "vou 12:00 buscar": não reserva às 12:00, oferece o que termina antes', !reservou(r) && /10:00|11:00/.test(r.reply) && !/12:00\b(?! )|14:00/.test(r.reply.replace(/antes das 12:00|antes do meio-dia/g, '')), r.reply)
  const r2 = await turno({ msg: 'Pode ser 11:00 pq 12:00 já tenho q estar na estrada', state: { services: ['Corte de cabelo'], name: 'Fernando Teste', upsell_offer_done: true },
    ai: { intent: 'book', reply: 'Reservado!', updates: { services: ['Corte de cabelo'], date: dia1, time: '11:00' } }, contexto: ctxCliente('Fernando Teste'), vagas: { [dia1]: ['10:00', '11:00', '12:00'] } })
  checar('96b "11:00 pq 12:00 tenho q estar na estrada": 12:00 não vira pedido', !/12:00/.test(r2.reply), r2.reply)
}

// 97. Caso Fernando (30/10/2026, 07h36): "Blz" à confirmação da remarcação recebeu "Só confirmando…" de novo.
{
  const futuros = [{ id: 'b97', booking_date: dia1, start_time: '12:00:00', service_name: 'Corte de cabelo', status: 'confirmed', duration_minutes: 45 }]
  const r = await turno({ msg: 'Blz', state: { pending_reschedule_booking_id: 'b97', pending_reschedule_new_date: dia1, pending_reschedule_new_time: '11:00' },
    history: [{ role: 'assistant', content: 'Às 11:00 está livre. Mudo seu agendamento (Corte de cabelo) para esse horário? Responda sim ou não.' }],
    ai: { intent: 'reschedule', reply: 'Vou ver.' }, contexto: ctxCliente('Fernando Teste'), futuros, vagas: { [dia1]: ['11:00'] } })
  checar('97 "Blz" na confirmação da remarcação = sim', r.chamadas.some((x: any) => x.alvo === 'phone_reschedule_booking') && !/Só confirmando/.test(r.reply), r.reply)
}

// 98. Combo Raspar a cabeça + Barba Express (R$ 70, Juliano, 30/10/2026). Pedido pelas partes, o valor dito é o do
// combo, igual ao banco. No catálogo do simulador (preços antigos) o combo vale 60 e as partes somam 65.
{
  const r = await turno({ msg: 'quero raspar a cabeça e fazer a barba express às 10', state: { name: 'Paulo Teste', upsell_offer_done: true },
    ai: { intent: 'book', reply: 'Reservado!', updates: { services: ['Raspar a cabeça', 'Barba Express'], date: dia2, time: '10:00' } }, contexto: ctxCliente('Paulo Teste'), vagas: { [dia2]: ['10:00'] } })
  checar('98 raspar + barba express sai pelo preço do combo, não pela soma', /60,00/.test(r.reply) && !/65,00/.test(r.reply), r.reply)
}

// 99. Caso Calvin (30/10/2026, 15h01): "Podemos agendar para terça-feira as 16h?" → "É corte de cabelo para terça-feira,
// às 16h?" → "Isso / Muito obrigadooo" virou "Entendi. Se quiser marcar um horário…". Ele tinha horário hoje às 16h.
{
  const hist = [{ role: 'user', content: 'Podemos agendar para terça-feira as 16h?' }, { role: 'assistant', content: 'Podemos sim verificar. É corte de cabelo para terça-feira, às 16h?' }]
  const futuros = [{ id: 'b99', booking_date: hoje, start_time: '16:00:00', service_name: 'Corte de cabelo', status: 'confirmed', duration_minutes: 45 }]
  const r = await turno({ msg: 'Isso\nMuito obrigadooo', state: { name: 'Calvin Teste', date: dia2, time: '16:00', services: [], upsell_offer_done: true }, history: hist,
    ai: { intent: 'other', reply: 'De nada!', updates: {} }, contexto: ctxCliente('Calvin Teste'), futuros, vagas: { [dia2]: ['16:00'] } })
  checar('99a "Isso" à pergunta do serviço, com horário hoje: pergunta mudar/manter/cancelar', /já tem um agendamento/.test(r.reply) && !reservou(r) && !/Se quiser marcar/.test(r.reply), r.reply)
  const r2 = await turno({ msg: 'Isso', state: { name: 'Calvin Teste', date: dia2, time: '16:00', services: [], upsell_offer_done: true }, history: hist,
    ai: { intent: 'other', reply: 'De nada!', updates: {} }, contexto: ctxCliente('Calvin Teste'), vagas: { [dia2]: ['16:00'] } })
  checar('99b "Isso" à pergunta do serviço, sem outro horário: reserva corte', reservou(r2) && !/Se quiser marcar/.test(r2.reply), r2.reply)
}

// 100. v29.326.0 — casos Rodrigo (30/10, "Amanhã c conseguiria me salvar") e Ronaldo (31/10, dois cortes).
{
  // a) dia cheio, com buraco apertado: empatia, "vou ver se consigo te encaixar", push com os buracos, lista de espera
  const r1 = await turno({ msg: 'Nesse dia c conseguiria me salvar', state: { services: ['Corte de cabelo'] },
    ai: { intent: 'availability', reply: 'Vou ver.', updates: { date: dia1 } }, contexto: ctxCliente('Rodrigo Teste'),
    vagas: { [dia1]: [], [dia2]: ['08:30', '11:15', '14:15'] }, buracos: [{ inicio: '13:15:00', fim: '14:00:00', minutos: 45 }] })
  const pushE = r1.saidas.find((s: any) => s.url.includes('send-push') && /encaixe/i.test(JSON.stringify(s.body)))
  checar('100a dia cheio com buraco: "vou ver se consigo te encaixar", sem "não tenho mais vaga"', /vou ver aqui se consigo te encaixar/.test(r1.reply) && !/não tenho mais vaga/.test(r1.reply) && /Rodrigo/.test(r1.reply), r1.reply)
  checar('100a push com o buraco 13:15–14:00 pro Juliano', Boolean(pushE) && /13:15/.test(JSON.stringify(pushE?.body)), r1.saidas.map((s: any) => s.url))
  checar('100a também entra na lista de espera', r1.saidas.some((s: any) => s.url.includes('join-waitlist')), r1.reply)
  // b) dia cheio sem buraco (dois cortes, 90 min): lista de espera automática, sem prometer encaixe
  const r2 = await turno({ msg: 'Vai ser dois cortes', state: { services: ['Corte de cabelo', 'Corte de cabelo'] },
    ai: { intent: 'availability', reply: 'Vou ver.', updates: { date: dia1 } }, contexto: ctxCliente('Ronaldo Teste'),
    vagas: { [dia1]: [], [dia2]: ['08:30', '10:45'] } })
  checar('100b sem buraco: inscreve na lista e não promete encaixe', r2.saidas.some((s: any) => s.url.includes('join-waitlist')) && /Deixei seu nome na lista de espera/.test(r2.reply) && !/encaixar/.test(r2.reply), r2.reply)
  // c) insistiu depois de inscrito: não inscreve de novo e lembra que já está na lista
  const r3 = await turno({ msg: 'Sério? pra duas pessoas', state: { services: ['Corte de cabelo', 'Corte de cabelo'], espera_inscrita: dia1 },
    history: [{ role: 'assistant', content: 'Poxa, Ronaldo, amanhã a agenda já está cheia. Deixei seu nome na lista de espera: se alguém desmarcar, te aviso na hora.' }],
    ai: { intent: 'availability', reply: 'Vou ver.', updates: { date: dia1 } }, contexto: ctxCliente('Ronaldo Teste'),
    vagas: { [dia1]: [], [dia2]: ['08:30', '10:45'] } })
  checar('100c insistência: não inscreve duas vezes', !r3.saidas.some((s: any) => s.url.includes('join-waitlist')) && /lista de espera/.test(r3.reply), r3.reply)
}

// 101. v29.327.0 — caso Venilson (31/10): cliente bloqueado por falta recebe a política com a justificativa.
{
  const r = await turno({ msg: 'Quero marcar corte de cabelo às 10:00', state: { name: 'Venilson Teste', phone: '5511900000001', services: ['Corte de cabelo'], date: dia1, upsell_offer_done: true },
    ai: { intent: 'book', reply: 'Certo.', updates: { time: '10:00' } }, contexto: ctxCliente('Venilson Teste'),
    vagas: { [dia1]: ['10:00'] }, reservaErro: 'cliente_bloqueado' })
  checar('101 bloqueado: justifica (um cliente por vez, prejuízo), Pix antecipado e perda do valor', /um cliente por vez/.test(r.reply) && /prejuízo/.test(r.reply) && /pagamento antecipado/.test(r.reply) && /não é devolvido/.test(r.reply) && !/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u.test(r.reply), r.reply)
}

// 102. Revisão da semana 24-31/10 — caso Manoel (30/10, 10h43): "barba e pé do cabelo" virou Corte + Barba Express
// (R$ 80) e "Eu não irei cortar" virou despedida. "Pé do cabelo" é o pezinho; "não vou cortar" tira o corte.
{
  const r1 = await turno({ msg: 'Teria vaga para barba e pé do cabelo agora ?', state: {},
    ai: { intent: 'availability', reply: 'Vou ver.', updates: { services: ['Corte de cabelo', 'Barba Express'], date: dia1 } }, contexto: ctxCliente('Manoel Teste'),
    vagas: { [dia1]: ['11:00', '11:15'] } })
  checar('102a "barba e pé do cabelo" é Barba Express + Pezinho, sem corte', /Pezinho/.test(r1.reply) && !/Corte/.test(r1.reply), r1.reply)
  const r2 = await turno({ msg: 'Eu não irei cortar', state: { services: ['Corte + Barba Express'], date: dia1, time: '11:00' },
    history: [{ role: 'user', content: 'Teria vaga para barba e pé do cabelo agora ?' }, { role: 'assistant', content: 'Vamos marcar! Corte + Barba Express sai *R$ 80,00* (aproximadamente 75 min). Me diz seu nome que eu já deixo reservado pra você.' }],
    ai: { intent: 'other', reply: 'Sem problema, obrigado por avisar.', updates: {} }, contexto: ctxCliente('Manoel Teste'),
    vagas: { [dia1]: ['11:00', '11:15'] } })
  checar('102b "Eu não irei cortar" tira o corte e segue com o resto, sem despedida', !/obrigado por avisar/i.test(r2.reply) && !/Corte \+ Barba Express/.test(r2.reply) && /Barba Express/.test(r2.reply), r2.reply)
}

// 103. Revisão da semana — caso Carlos (30/10, áudio): "vou ver… pra semana que vem… quarta-feira, quarta, seis horas
// consegue" ouviu "Fica combinado assim". Dia da semana + hora por extenso é pedido.
{
  const r = await turno({ msg: 'mas é tô sentindo falta de cortar com você, vamos ver, eu vejo pra gente tentar marcar pra semana que vem, deixa eu ver, quarta-feira mais ou menos, pode ser quarta-feira, quarta, seis horas consegue, semana que vem',
    state: { services: ['Corte de cabelo'], upsell_offer_done: true },
    history: [{ role: 'assistant', content: 'Oi, Carlos, como você está? Se quiser deixar o próximo corte marcado, me fala o dia e eu já separo para você.' }],
    ai: { intent: 'other', reply: 'Certo.', updates: {} }, contexto: ctxCliente('Carlos Teste'),
    vagas: { [somar(proxima(3), 7)]: ['18:00'], [proxima(3)]: ['18:00'] } })
  checar('103 "quarta, seis horas consegue" é pedido: não responde "fica combinado"', !/Fica combinado/.test(r.reply) && /18:00/.test(r.reply), r.reply)
}

// 104. Revisão da semana — caso Aletéia (30/10, 15h23): "Tem mais cedo" (17:25 oferecido hoje) não é "manhã", e
// "Esse horário fica tarde. Sem problemas." não é pedido de tarde.
{
  const hist = [{ role: 'user', content: 'Agendar horário' }, { role: 'assistant', content: 'Hoje tenho 17:25. Posso reservar?' }]
  const r1 = await turno({ msg: 'Tem mais cedo', state: { services: ['Corte de cabelo'], date: hoje }, history: hist,
    ai: { intent: 'availability', reply: 'Vou ver.', updates: {} }, contexto: ctxCliente('Aleteia Teste'),
    vagas: { [hoje]: ['17:25'], [dia1]: ['08:30', '09:30', '14:00'] } })
  checar('104a "Tem mais cedo" não vira pedido de manhã', !/período da manhã|de manhã/.test(r1.reply), r1.reply)
  const r2 = await turno({ msg: 'É para meu pai. Ele mora no sítio. Esse horário fica tarde. Sem problemas.', state: { services: ['Corte de cabelo'], date: dia1, other_person: true },
    history: [...hist, { role: 'user', content: 'Tem mais cedo' }, { role: 'assistant', content: 'Hoje não tenho mais cedo. Na terça (03/11) tenho 08:30, 09:30 ou 10:45.' }],
    ai: { intent: 'availability', reply: 'Vou ver.', updates: {} }, contexto: ctxCliente('Aleteia Teste'),
    vagas: { [dia1]: ['08:30', '09:30', '14:00', '16:45'] } })
  checar('104b "fica tarde. Sem problemas" não lista horários da tarde', !/período da tarde|14:00|16:45/.test(r2.reply), r2.reply)
}

// 105. Revisão da semana — caso Carlos (30/10, 14h03): a JuIA ofereceu "Corte de cabelo + Sobrancelha Masculina
// (aproximadamente 60 min)", ele escolheu o horário e a reserva saiu só com o corte. O que a oferta nomeou fica.
{
  const r = await turno({ msg: 'As 10:50 está ótimo', state: { name: 'Carlos Teste', phone: '5511900000001', services: ['Corte de cabelo', 'Sobrancelha Masculina'], date: dia1, upsell_offer_done: true, usual_assumed: true },
    history: [{ role: 'user', content: 'vou cortar no dia que cai meu pagamento' }, { role: 'assistant', content: 'Consigo te atender sim! Ainda tenho alguns horários para Corte de cabelo + Sobrancelha Masculina (aproximadamente 60 min). Você prefere de manhã ou à tarde?' }, { role: 'user', content: 'Da manhã' }, { role: 'assistant', content: 'No período da manhã: 10:50, 11:00. Qual você prefere?' }],
    ai: { intent: 'book', reply: 'Certo.', updates: { time: '10:50' } }, contexto: ctxCliente('Carlos Teste'),
    vagas: { [dia1]: ['10:50', '11:00'] } })
  checar('105 a oferta nomeou corte + sobrancelha e ele escolheu o horário: reserva os dois', reservou(r) && r.chamadas.some((x: any) => x.alvo === 'create_public_booking_v15' && /Sobrancelha/.test(x.args?.p_service_name)), r.reply)
}

// 106. v29.329.0 — caso Venilson (31/10, 10h39): o horário das 09:00 era falta e ele ouviu "seu horário está garantido.
// Pode vir com tranquilidade". Agora: a política de falta, uma vez, e nunca promessa de horário que não existe.
{
  const falta = [{ id: 'f1', booking_date: hoje, start_time: '09:00:00', service_name: 'Corte de cabelo' }]
  const r1 = await turno({ msg: 'Não conseguir pegar o ônibus\nTô vendo aqui se tem ônibus\nPara ir', state: {},
    ai: { intent: 'other', reply: 'Sem problema, seu horário está garantido. Pode vir com tranquilidade e me avise quando estiver a caminho.', updates: {} },
    contexto: ctxCliente('Venilson Teste'), faltas: falta, totalFaltas: 2, bloqueado: true })
  checar('106a falta: explica (hora marcada, um cliente por vez, 24 h) e o Pix antecipado, sem prometer horário', /registrado como falta/.test(r1.reply) && /24 horas/.test(r1.reply) && /um cliente por vez/.test(r1.reply) && /segunda falta, a partir de agora/.test(r1.reply) && /pagamento antecipado/.test(r1.reply) && !/garantido|Pode vir/.test(r1.reply) && r1.state?.falta_avisada === 'f1', r1.reply)
  checar('106a falta: push pro Juliano', r1.saidas.some((s: any) => s.url.includes('send-push') && /faltou/i.test(JSON.stringify(s.body))), r1.saidas.map((s: any) => s.url))
  const r2 = await turno({ msg: 'Aqui é difícil ter ônibus', state: { falta_avisada: 'f1' },
    ai: { intent: 'other', reply: 'Sem problema, seu horário está garantido. Pode vir com tranquilidade.', updates: {} },
    contexto: ctxCliente('Venilson Teste'), faltas: falta, totalFaltas: 2, bloqueado: true })
  checar('106b depois do aviso: não repete a política e não promete horário', !/registrado como falta/.test(r2.reply) && !/garantido|Pode vir/.test(r2.reply), r2.reply)
  // v29.340.0 — pedido do Juliano (04/11, caso Lucas): na 1ª falta, nada de texto da política; o push sai igual.
  const r1b = await turno({ msg: 'Boa tarde, queria marcar um corte', state: {},
    ai: { intent: 'other', reply: 'Boa tarde! Qual dia fica bom pra você?', updates: {} },
    contexto: ctxCliente('Lucas Teste'), faltas: falta, totalFaltas: 1 })
  checar('106e 1ª falta: sem o texto da política, conversa normal, push pro Juliano', !/registrado como falta|a gente sente/.test(r1b.reply) && r1b.state?.falta_avisada === 'f1' && r1b.saidas.some((s: any) => s.url.includes('send-push') && /1ª falta/.test(JSON.stringify(s.body))), r1b.reply)
  const r1c = await turno({ msg: 'Não consegui ir ontem, perdi o ônibus', state: {},
    ai: { intent: 'other', reply: 'Sem problema, seu horário está garantido. Pode vir com tranquilidade.', updates: {} },
    contexto: ctxCliente('Lucas Teste'), faltas: falta, totalFaltas: 1 })
  checar('106f 1ª falta: justificativa ouve resposta empática, sem regra e sem promessa', /imprevistos acontecem/.test(r1c.reply) && !/registrado como falta|24 horas|garantido|Pode vir/.test(r1c.reply), r1c.reply)
  const r1d = await turno({ msg: 'Desculpa Ju, passei mal ontem e não consegui avisar', state: {},
    ai: { intent: 'other', reply: 'Tudo bem!', updates: {} },
    contexto: ctxCliente('Lucas Teste'), faltas: falta, totalFaltas: 1 })
  checar('106g 1ª falta por saúde: sinto muito, sem cobrança e sem "Imagina" grudado', /Sinto muito/.test(r1d.reply) && !/Imagina|registrado como falta|24 horas/.test(r1d.reply), r1d.reply)
  const r1e = await turno({ msg: 'Desculpa, tive um imprevisto no trabalho', state: {},
    ai: { intent: 'other', reply: 'Tudo bem!', updates: {} },
    contexto: ctxCliente('Venilson Teste'), faltas: falta, totalFaltas: 1, bloqueado: true })
  checar('106h bloqueio manual com 1 falta (Venilson): ouve a política com o Pix', /registrado como falta/.test(r1e.reply) && /Depois de uma falta/.test(r1e.reply) && /pagamento antecipado/.test(r1e.reply), r1e.reply)
  const agora = new Intl.DateTimeFormat('en-GB', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date()).split(':').map(Number)
  const ini = Math.max(0, agora[0] * 60 + agora[1] - 60)
  const hIni = `${String(Math.floor(ini / 60)).padStart(2, '0')}:${String(ini % 60).padStart(2, '0')}:00`
  const r3 = await turno({ msg: 'Perdi o ônibus, to indo', state: {},
    ai: { intent: 'other', reply: 'Sem problema, seu horário está garantido.', updates: {} },
    contexto: ctxCliente('Venilson Teste'), emAndamento: [{ id: 'b1', booking_date: hoje, start_time: hIni, service_name: 'Corte de cabelo', status: 'confirmed' }] })
  checar('106c ainda não marcado como falta, 1 h depois do horário: passou da tolerância e vai pro Juliano', /passou da tolerância/.test(r3.reply) && !/garantido/.test(r3.reply), r3.reply)
}

// 107. v29.333.0 — caso Thiago (31/10, 13h59): Corte + Lavagem hoje, áudio "vou atrasar uns 10 minutos, não precisa nem
// fazer a lavagem, só faço o corte mesmo, pra não atrapalhar você também" → ouviu "já inclui Corte + Lavagem".
{
  const agoraT = new Intl.DateTimeFormat('en-GB', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date()).split(':').map(Number)
  const iniT = Math.min(23 * 60 + 50, agoraT[0] * 60 + agoraT[1] + 5)
  const hT = `${String(Math.floor(iniT / 60)).padStart(2, '0')}:${String(iniT % 60).padStart(2, '0')}:00`
  const r = await turno({ msg: '🎙️ Oi, irmão. Eu tô chegando já, tá? Tá um trânsito lascado, tá bom? Se atrasar no máximo, eu vou atrasar uns 10 minutos, mas aí não precisa nem fazer a lavagem no meu cabelo, tá bom? Aí eu só faço o corte mesmo, pra não atrapalhar você também, tá bom, irmão?', state: {},
    ai: { intent: 'other', reply: 'Certo.', updates: {} }, contexto: ctxCliente('Thiago Teste'),
    futuros: [{ id: 'bt', booking_date: hoje, start_time: hT, service_name: 'Corte + Lavagem', status: 'confirmed' }] })
  checar('107 atraso + tirar a lavagem: acolhe o atraso, avisa o Juliano, nunca "já inclui"', /pode vir com calma/.test(r.reply) && /sem a lavagem/.test(r.reply) && !/já inclui|tudo certo/i.test(r.reply), r.reply)
  checar('107 push pro Juliano com o recado', r.saidas.some((s: any) => s.url.includes('send-push') && /lavagem/.test(JSON.stringify(s.body))), r.saidas.map((s: any) => s.url))
}

// 108. v29.334.0 — caso Raul (03/11, 14h06): reserva de amanhã só com o corte. "Dessa vez só cabelo e sombrancelha pode
// mandar chave pix" recebeu a chave com R$ 50 e a sobrancelha ficou de fora; "Não seria 70 R$" virou "qual serviço no
// lugar?" e a pergunta grudou: "Ok obrigado 🙏" e "Fica corte de cabelo combinado então obrigado" ouviram de novo
// "Qual serviço você quer no lugar de Corte de cabelo?". E o bigode citava "as opções de barba" sem opção nenhuma.
{
  const fut = [{ id: 'br', booking_date: dia1, start_time: '09:15:00', service_name: 'Corte de cabelo', service_price: 50, status: 'confirmed' }]
  const stR = { completed: true, name: 'Raul Teste', services: ['Corte de cabelo'], date: dia1, time: '09:15', pix_offered: true }
  const r1 = await turno({ msg: 'Dessa vez só cabelo e sombrancelha pode mandar chave pix', state: stR,
    ai: { intent: 'other', reply: 'Certo.', updates: {} }, contexto: ctxCliente('Raul Teste'), futuros: fut })
  checar('108a "só cabelo e sobrancelha + chave pix": confirma incluir a sobrancelha antes da chave', /Confirmando: incluir Sobrancelha/.test(r1.reply) && !/contato@/.test(r1.reply) && !/Valor: R\$ 50/.test(r1.reply) && r1.state?.pending_change_service_booking_id === 'br', r1.reply)
  const r1b = await turno({ msg: 'Sim', state: r1.state, ai: { intent: 'other', reply: 'Certo.', updates: {} }, contexto: ctxCliente('Raul Teste'), futuros: fut })
  checar('108a "sim": inclui e já manda a chave com o valor novo', /Troquei|incluí/i.test(r1b.reply) && /contato@barbeariadoju/.test(r1b.reply) && /Valor: R\$ [\d,]+ — Corte de cabelo \+ Sobrancelha/.test(r1b.reply), r1b.reply)
  const r2 = await turno({ msg: 'Não seria 70 R$', state: { ...stR, pix_offered: false },
    history: [{ role: 'assistant', content: 'Chave Pix (e-mail): contato@barbeariadoju.com.br\nValor: R$ 50,00 — Corte de cabelo, amanhã às 09:15.' }],
    ai: { intent: 'change_service', reply: 'Certo.', updates: {} }, contexto: ctxCliente('Raul Teste'), futuros: fut })
  checar('108b "Não seria 70 R$" não vira troca de serviço', !/no lugar/.test(r2.reply) && !r2.state?.pending_change_service_booking_id, r2.reply)
  for (const msg of ['Ok obrigado 🙏', 'Fica corte de cabelo combinado então obrigado', 'só o corte de cabelo mesmo é um degradê básico', 'Ok']) {
    const r = await turno({ msg, state: { ...stR, pending_change_service_booking_id: 'br' }, ai: { intent: 'other', reply: 'Certo.', updates: {} }, contexto: ctxCliente('Raul Teste'), futuros: fut })
    checar(`108c "${msg}" com a troca em aberto: encerra e confirma o corte`, !/no lugar|Se quiser outro serviço|me embolei/.test(r.reply) && /Corte de cabelo/.test(r.reply) && !r.state?.pending_change_service_booking_id, r.reply)
  }
  const r4 = await turno({ msg: 'É só isso mesmo o bigode é por conta da casa?', state: stR, ai: { intent: 'other', reply: 'Certo.', updates: {} }, contexto: ctxCliente('Raul Teste'), futuros: fut })
  checar('108d bigode: cortesia sem citar opção de barba que não está na mensagem', /cortesia da casa/.test(r4.reply) && !/seguem as opções/.test(r4.reply), r4.reply)
}

// 109. v29.336.0 — caso Vanessa (03/11, 16h29-16h33): escolheu remarcar o corte do filho de amanhã 16:00 e escreveu
// "Vou ver e retorno" → recebeu horários de amanhã; "O cabelo do Bernardo tá curto" → "16:00 não está disponível";
// depois de cancelar ("vou esperar o cabelo crescer"), oferta de quinta; "Vou agendar outro dia" → "você não tem horário".
{
  const futV = [{ id: 'bv', booking_date: dia1, start_time: '16:00:00', service_name: 'Corte de cabelo', status: 'confirmed' }]
  for (const msg of ['Vou ver e retorno', 'O cabelo do  Bernardo tá curto', 'Vou esperar um pouco mais o cabelo crescer']) {
    const r = await turno({ msg, state: { pending_reschedule_booking_id: 'bv' },
      ai: { intent: 'reschedule', reply: 'Certo.', updates: {} }, contexto: ctxCliente('Vanessa Teste'), futuros: futV, vagas: { [dia1]: ['08:30', '12:00', '14:30', '17:15'] } })
    checar(`109a "${msg}" no meio da remarcação: libera o horário e não lista vaga`, /liberei|avisar o Juliano/.test(r.reply) && !/08:30|17:15|não está disponível/.test(r.reply), r.reply)
  }
  const r2 = await turno({ msg: 'Vou agendar outro dia', state: {}, ai: { intent: 'other', reply: 'Seu horário está garantido.', updates: {} }, contexto: ctxCliente('Vanessa Teste') })
  checar('109b "Vou agendar outro dia" sem reserva: encerra, sem "você não tem horário marcado"', !/não tem horário marcado|Quer que eu veja/.test(r2.reply), r2.reply)
}

// 110. v29.338.0 — caso Yuri (03/11, 18h25): cortou às 17h, recusou a sugestão do próximo horário com "Depois reservo,
// obrigado." e às 8h do dia seguinte levou "só passando pra saber se ainda tem interesse em Corte de cabelo".
// E caso Bruno (03/11, 15h23): reservado só com o corte, "Corte de cabelo e corte de barba pode ser" recebeu
// "Anotado: Corte de cabelo no lugar de Corte + Barba Express. Fica Corte + Barba Express." (troca que não houve).
{
  for (const msg of ['Depois reservo, obrigado.', 'Agendo depois', 'Reservo mais tarde, valeu']) {
    const r = await turno({ msg, state: { services: ['Corte de cabelo'] },
      ai: { intent: 'availability', reply: 'Sem problema. Quando quiser reservar, é só me chamar.', updates: {} }, contexto: ctxCliente('Yuri Teste') })
    checar(`110a "${msg}": lead apagado (sem cobrança no dia seguinte)`, r.chamadas.some((x: any) => x.alvo === 'conversation_leads' && x.op === 'delete') && !r.chamadas.some((x: any) => x.alvo === 'conversation_leads' && x.op !== 'delete'), r.chamadas.filter((x: any) => x.alvo === 'conversation_leads'))
  }
  const futB = [{ id: 'bb', booking_date: hoje, start_time: '23:00:00', service_name: 'Corte de cabelo', service_price: 50, status: 'confirmed' }]
  const r2 = await turno({ msg: 'Corte de cabelo e corte de barba pode ser', state: { completed: true, name: 'Bruno Teste', services: ['Corte de cabelo'], date: hoje, time: '23:00' },
    ai: { intent: 'change_service', reply: 'Certo.', updates: { services: ['Corte + Barba Express'] } }, contexto: ctxCliente('Bruno Teste'), futuros: futB })
  checar('110b incluir a barba no corte reservado: sem "Anotado: X no lugar de Y" de troca que não houve', !/Anotado: Corte de cabelo no lugar de Corte \+/.test(r2.reply), r2.reply)
}

// 110c. v29.338.0 — caso seu José (03/11, 13h57 e 19h04): sem reserva, "Favor cancelar" e "Vou fazer exames" ouviam
// "Não encontrei nenhum agendamento futuro nesse número. Se já foi cancelado ou é outro número, me avise".
{
  const rA = await turno({ msg: 'Favor cancelar', state: {}, ai: { intent: 'cancel', reply: 'Certo.', updates: {} }, contexto: ctxCliente('José Teste') })
  checar('110c "Favor cancelar" sem reserva: nada a cancelar, sem frase de sistema', /não precisa cancelar nada/.test(rA.reply) && !/Não encontrei|outro número/.test(rA.reply), rA.reply)
  const rB = await turno({ msg: 'Vou fazer exames', state: {}, ai: { intent: 'cancel', reply: 'Certo.', updates: {} }, contexto: ctxCliente('José Teste') })
  checar('110c "Vou fazer exames": deseja bom exame e não oferece horário', /exame/.test(rB.reply) && !/\d{2}:\d{2}/.test(rB.reply) && !/Não encontrei/.test(rB.reply), rB.reply)
}

// 111. v29.342.0 — caso 04/11, 12h51: "Para amanhã, qual o primeiro horário? E hoje, qual o último?" ouviu de novo a lista
// de hoje (e o "me embolei" do anti-papagaio). Resposta direta, um dia por pergunta, e "23:30" sozinho vai pro dia certo.
{
  const vagas = { [hoje]: ['23:00', '23:30'], [amanha]: ['08:30', '09:00', '17:15'] }
  const st = { services: ['Corte de cabelo'], servicos_escolhidos: ['Corte de cabelo'], date: hoje, name: 'Cliente Ponta', phone: '5511900000001' }
  const r1 = await turno({ msg: 'Para amanhã, qual o primeiro horário? E hoje, qual o último?', state: st,
    ai: { intent: 'availability', reply: 'Para Corte de cabelo consigo te atender hoje: 23:00, 23:30.', updates: { date: hoje } }, contexto: ctxCliente('Cliente Ponta'), vagas })
  checar('111a responde o primeiro de amanhã e o último de hoje', /amanhã, o primeiro horário é 08:30; hoje, o último é 23:30./.test(r1.reply) && !/23:00/.test(r1.reply), r1.reply)
  const r2 = await turno({ msg: '23:30', state: r1.state, history: [{ role: 'assistant', content: r1.reply }],
    ai: { intent: 'book', reply: 'Certo.', updates: { time: '23:30', date: amanha } }, contexto: ctxCliente('Cliente Ponta'), vagas })
  checar('111b "23:30" sozinho fica no dia em que foi dito (hoje)', r2.state?.date === hoje || r2.chamadas.some((x: any) => x.alvo === 'create_public_booking_v15' && x.args?.p_booking_date === hoje), { reply: r2.reply, date: r2.state?.date })
  const r3 = await turno({ msg: 'Qual o último horário de sábado?', state: { services: ['Corte de cabelo'] },
    ai: { intent: 'availability', reply: 'Vou ver.', updates: {} }, contexto: ctxCliente('Cliente Ponta'), vagas: {} })
  checar('111c dia sem vaga: diz que não consegue e oferece outro dia, sem lista', /não consigo|não abre/.test(r3.reply) && /outro dia/.test(r3.reply), r3.reply)
}

// 112. v29.343.0 — pedido do Juliano (04/11, final 4356): o que o cliente já disse fica gravado. "Só corte" = sem oferta de
// complemento; "após às 17h" vale para as listas seguintes.
{
  const r1 = await turno({ msg: 'Amanhã às 17:15, só corte', state: {},
    ai: { intent: 'book', reply: 'Certo.', updates: { date: amanha, time: '17:15', services: ['Corte de cabelo'] } },
    contexto: ctxCliente('Vinicius Teste'), vagas: { [amanha]: ['17:15'] }, vagasPorDuracao: () => ['17:15'] })
  checar('112a "só corte": reserva sem oferecer lavagem/barba', reservou(r1) && !/incluir|Lavagem|Barba/i.test(r1.reply) && r1.state?.sem_adicional === true, r1.reply)
  const r2 = await turno({ msg: 'Preciso de horário após às 17h', state: { services: ['Corte de cabelo'], servicos_escolhidos: ['Corte de cabelo'], sem_adicional: true, date: amanha },
    ai: { intent: 'availability', reply: 'Vou ver.', updates: {} }, contexto: ctxCliente('Vinicius Teste'), vagas: { [amanha]: ['09:00', '17:00', '17:15'] } })
  checar('112b "após às 17h" fica gravado', r2.state?.piso_horario === '17:00', { reply: r2.reply, piso: r2.state?.piso_horario })
  const r3 = await turno({ msg: 'E amanhã?', state: { ...r2.state, date: null },
    ai: { intent: 'availability', reply: 'Vou ver.', updates: { date: amanha } }, contexto: ctxCliente('Vinicius Teste'), vagas: { [amanha]: ['09:00', '17:00', '17:15'] } })
  checar('112c na pergunta seguinte, a lista respeita o piso (sem 09:00)', /17:00/.test(r3.reply) && !/09:00/.test(r3.reply), r3.reply)
}

// 113. v29.346.0 — caso Vitor (05/11, 09h09-09h35): perguntou de alisar o cabelo, mandou foto do resultado ("Tipo assim")
// e a JuIA presumiu corte; "tem foto do antes e depois?" e "o cabelo precisa estar grande?" ouviram oferta de horário.
{
  const histA = [
    { role: 'user', content: 'Gostaria de saber se vocês fazem algum tipo de alisamento no cabelo / Meu cabelo é ondulado / Gostaria de deixar mais liso' },
    { role: 'assistant', content: 'Fazemos sim: Alisamento / Relaxamento — R$ 70,00, aproximadamente 55 minutos.' },
  ]
  const vagas = { [hoje]: ['09:50', '11:15', '12:45', '14:15', '16:00', '17:00', '17:30', '18:00', '18:15', '18:30', '18:40'] }
  const r1 = await turno({ msg: 'Cliente enviou uma foto de referência. Descrição da imagem: cabelo liso com laterais curtas. Legenda que o cliente escreveu junto: "Tipo assim"',
    state: { name: 'Vitor Teste' }, history: histA, ai: { intent: 'availability', reply: 'Vou ver.', updates: { date: hoje } }, contexto: ctxCliente('Vitor Teste'), vagas })
  checar('113a foto depois do alisamento: fala do resultado da química, sem presumir corte nem listar horário', /não dá para garantir/.test(r1.reply) && !/\d{2}:\d{2}/.test(r1.reply) && (r1.state?.services || []).some((s: string) => /Alisamento/.test(s)) && !(r1.state?.services || []).includes('Corte de cabelo'), { reply: r1.reply, services: r1.state?.services })
  for (const msg of ['Você tem uma foto pra mim ver no antes e depois ?', 'O cabelo precisa estar grande ??']) {
    const r = await turno({ msg, state: { name: 'Vitor Teste', services: ['Alisamento / Relaxamento'], date: hoje }, history: histA,
      ai: { intent: 'availability', reply: 'Consigo te atender hoje sim!', updates: {} }, contexto: ctxCliente('Vitor Teste'), vagas })
    checar(`113b "${msg}": vai pro Juliano, sem oferta de horário`, r.handoff === true && /Juliano/.test(r.reply) && !/Consigo te atender|\d{2}:\d{2}/.test(r.reply), r.reply)
  }
  const r3 = await turno({ msg: 'Fazem desondulacao capilar', state: { name: 'Vitor Teste' }, ai: { intent: 'price_or_service', reply: 'Vou ver.', updates: {} }, contexto: ctxCliente('Vitor Teste'), vagas })
  checar('113c "fazem desondulação?": responde com o Alisamento / Relaxamento e o preço', /Fazemos sim: Alisamento \/ Relaxamento/.test(r3.reply) && /R\$ ?70/.test(r3.reply), r3.reply)
}

// 114. v29.346.0 — caso Daniela (05/11, 09h01): reservou "Corte de cabelo" e emendou "Será para meu filho de 4 anos";
// ouviu "Qual serviço você quer no lugar?". Criança = proposta direta do Corte de cabelo infantil.
{
  const futD = [{ id: 'bd', booking_date: hoje, start_time: '23:00:00', service_name: 'Corte de cabelo', service_price: 50, status: 'confirmed' }]
  const r = await turno({ msg: 'Será para meu filho de 4 anos', state: { completed: true, name: 'Daniela Teste', services: ['Corte de cabelo'], date: hoje, time: '23:00' },
    ai: { intent: 'change_service', reply: 'Certo.', updates: {} }, contexto: ctxCliente('Daniela Teste'), futuros: futD })
  checar('114 "para meu filho de 4 anos": propõe o Corte de cabelo infantil', /para "Corte de cabelo infantil"/.test(r.reply) && !/Qual serviço você quer no lugar/.test(r.reply), r.reply)
}

// 115. v29.346.0 — casos Garcez e Samuel (04/11): sem nome no cadastro, a recusa saía "Poxa, cliente, hoje a agenda já
// está cheia". O vocativo é o nome do WhatsApp ou nenhum.
{
  const r = await turno({ msg: 'Tem horário pra corte nesse dia?', state: { services: ['Corte de cabelo'] }, nomeWhats: 'Garcez',
    ai: { intent: 'availability', reply: 'Vou ver.', updates: { date: dia1 } }, contexto: { customer_id: null, name: '' },
    vagas: { [dia1]: [], [dia2]: ['09:00', '14:00', '17:30'] } })
  checar('115 agenda cheia sem cadastro: "Poxa, Garcez", nunca "Poxa, cliente"', /agenda já está cheia/.test(r.reply) && !/\bcliente\b/i.test(r.reply), r.reply)
}

// 116. v29.347.0 — caso Anderson (04/11, 17h43): "Horário parte da manhã sábado agora" ouviu "hoje a agenda já está cheia".
{
  const sab = proxima(6)
  const r = await turno({ msg: 'Horário parte da manhã sábado agora', state: { services: ['Corte de cabelo'] },
    ai: { intent: 'availability', reply: 'Vou ver.', updates: { date: sab, period: 'manha' } }, contexto: ctxCliente('Anderson Teste'),
    vagas: { [hoje]: [], [sab]: ['09:45', '10:15', '10:45'] } })
  checar('116 "sábado agora": olha o sábado, não hoje', /09:45|10:15|10:45/.test(r.reply) && !/hoje a agenda|lista de espera/.test(r.reply), r.reply)
}

// 117. v29.347.0 — caso Samuel (04/11, 16h34): depois de "agenda cheia + lista de espera", "Ah, blz então" ouviu outra oferta.
{
  const r = await turno({ msg: 'Ah, blz então', state: { services: ['Corte de cabelo'], date: hoje, time: '17:30' },
    history: [{ role: 'assistant', content: 'Poxa, hoje a agenda já está cheia. Deixei seu nome na lista de espera: se alguém desmarcar, te aviso na hora. Se preferir garantir, amanhã tenho 09:10, 11:30 ou 14:00.' }],
    ai: { intent: 'availability', reply: 'Amanhã às 17:30 já está ocupado. O mais próximo que tenho é 16:30.', updates: { date: amanha } }, contexto: ctxCliente('Samuel Teste'),
    vagas: { [amanha]: ['09:10', '16:30'] } })
  checar('117 "Ah, blz então" depois da lista de espera: encerra, sem horário', /Se abrir uma vaga, te aviso/.test(r.reply) && !/\d{2}:\d{2}/.test(r.reply), r.reply)
}

// 118. v29.347.0 — caso Bia (05/11, 08h13): "É o cabelo da minha mãe" depois da oferta de agora derrubava a oferta.
{
  const r = await turno({ msg: 'É o cabelo da minha mae que é curtinho', state: { services: ['Corte de cabelo'], date: hoje },
    history: [{ role: 'assistant', content: 'Agora mesmo, o primeiro horário livre é 23:00 para Corte de cabelo (aproximadamente 40 min); depois tenho 23:15 e 23:30. Me responde o horário que eu já deixo reservado.' }],
    ai: { intent: 'availability', reply: 'Vou ver.', updates: {} }, contexto: ctxCliente('Bia Teste'), vagas: { [hoje]: ['23:00', '23:15', '23:30'] } })
  checar('118 horário pra mãe: reconhece e repete a oferta de agora', /para a sua mae|para a sua mãe/.test(r.reply) && /23:00/.test(r.reply) && !/manhã ou à tarde/.test(r.reply), r.reply)
}

// 119. v29.349.0 — caso Alessandra (06/11, 11h32): "Se vagar o horário após às 18h hoje, por favor avise!!", com o corte do
//      filho marcado pelo site para sábado, ouviu "quer que eu cancele esse?". Vai pra lista de espera de hoje, depois das 18h.
{
  const sab = proxima(6) === hoje ? somar(hoje, 7) : proxima(6)
  const r = await turno({ msg: 'Se vagar o horário após às 18h hoje, por favor avise!!', state: {},
    ai: { intent: 'availability', reply: 'Vou ver.', updates: { date: hoje } }, contexto: ctxCliente('Davi Teste'),
    futuros: [{ id: 'b119', booking_date: sab, start_time: '11:30:00', service_name: 'Corte de cabelo', service_price: 50, duration_minutes: 40, status: 'confirmed' }] })
  const wl = r.saidas.find((s: any) => s.url.includes('join-waitlist'))
  checar('119 "se vagar após 18h, avise": lista de espera de hoje a partir das 18:00', wl && wl.body?.preferred_date === hoje && wl.body?.preferred_time_start === '18:00' && !/cancele/.test(r.reply), wl?.body || r.reply)
  checar('119 resposta cita depois das 18h', /depois das 18h/.test(r.reply), r.reply)
}

// 120. v29.349.0 — caso Cláudio (06/11, 09h46): "Não / Obrigado" depois de "O mais próximo é 16:55 ou 15:25" levou outra lista.
{
  const r = await turno({ msg: 'Não\nObrigado', state: { services: ['Corte + Barba Express'], date: hoje, time: '19:00' },
    history: [{ role: 'assistant', content: 'Hoje às 19:00 não cabe mais para Corte + Barba Express (aproximadamente 65 min). O mais próximo que tenho é 16:55 ou 15:25. Serve pra você?' }],
    ai: { intent: 'availability', reply: 'Tenho 11:35, 12:00.', updates: {} }, contexto: ctxCliente('Claudio Teste'), vagas: { [hoje]: ['11:35', '12:00', '16:55'] } })
  checar('120 "Não / Obrigado" à lista de horários: encerra sem horário', /me chamar/.test(r.reply) && !/\d{2}:\d{2}/.test(r.reply), r.reply)
  const r2 = await turno({ msg: 'nenhum deles :/', state: { services: ['Corte + Barba Express'], date: hoje },
    history: [{ role: 'assistant', content: 'Para Corte + Barba Express consigo te atender hoje, entre 11:35 e 16:55. Por exemplo: 11:35, 12:00. Qual fica melhor pra você?' }],
    ai: { intent: 'availability', reply: 'Tenho 11:35.', updates: {} }, contexto: ctxCliente('Claudio Teste'), vagas: { [hoje]: ['11:35', '12:00'] } })
  checar('120b "nenhum deles": encerra sem horário', !/\d{2}:\d{2}/.test(r2.reply), r2.reply)
}

// 121. v29.349.0 — caso Arthur (06/11, 12h18): "Corte e barba na nabalha" virou Corte + Barba Express.
{
  const r = await turno({ msg: 'Corte e barba na nabalha', state: { date: hoje, time: '10:00' },
    ai: { intent: 'book', reply: 'Reservado!', updates: {} }, contexto: ctxCliente('Arthur Teste'), vagas: { [hoje]: ['10:00', '11:30'] } })
  checar('121 "nabalha" = navalha: nunca Barba Express', (r.state?.services || []).some((x: string) => /navalha com toalha quente/.test(x)) && !(r.state?.services || []).some((x: string) => /Express/.test(x)), r.state?.services)
}

// 122. v29.349.0 — caso Arthur: troca que não cabe explica e chama o Juliano.
{
  const r = await turno({ msg: 'Sim', state: { pending_change_service_booking_id: 'b122', pending_change_service_new_name: 'Corte + Barba na navalha com toalha quente' },
    ai: { intent: 'change_service', reply: 'Ok', updates: {} }, contexto: ctxCliente('Arthur Teste'),
    futuros: [{ id: 'b122', booking_date: hoje, start_time: '16:55:00', service_name: 'Corte + Barba Express', status: 'confirmed' }], rpcFalha: 'phone_change_booking_service' } as any)
  checar('122 troca que não cabe: explica, mantém e chama o Juliano', /não cabe/.test(r.reply) && /Juliano/.test(r.reply) && r.handoff === true, r.reply)
}

// 123. v29.350.0 — caso Fábio (06/11, 08h31): cancelou Corte + Barba Express, aceitou a remarcação com "Dia 14" e no "As 8:30" ouviu "Me diz o serviço".
{
  const ctx = ctxCliente('Fabio Teste')
  const vg = ['08:30', '09:45', '11:00', '14:00']
  const r1 = await turno({ msg: 'Dia 14', state: { services: ['Corte + Barba Express'], date: hoje, pending_rebook: { date: hoje, services: ['Corte + Barba Express'] }, last_question: { kind: 'rebook', at: new Date().toISOString(), reply: 'Quer já deixar outro horário marcado' } },
    history: [{ role: 'assistant', content: 'Tudo bem, obrigado por avisar! Já liberei seu horário. Quer já deixar outro horário marcado para Corte + Barba Express? Hoje tenho alguns horários. Se preferir outro dia, é só me dizer qual.' }],
    ai: { intent: 'availability', reply: 'Vou ver.', updates: { date: dia1 } }, contexto: ctx, vagasPorDuracao: () => vg } as any)
  const r2 = await turno({ msg: 'As 8:30', state: r1.state,
    history: [{ role: 'user', content: 'Dia 14' }, { role: 'assistant', content: r1.reply }],
    ai: { intent: 'book', reply: 'Reservado!', updates: { time: '08:30' } }, contexto: ctx, vagasPorDuracao: () => vg } as any)
  checar('123 remarcação aceita: "As 8:30" reserva o serviço do horário cancelado', reservou(r2) && !/Me diz o servi/i.test(r2.reply), { r1: r1.reply, r2: r2.reply })
}

// 124. v29.350.0 — caso Carlos (05/11, 17h38): "As 18 h mesmo? / Ou vai atrasar um pouco??" ficou sem resposta.
{
  const r = await turno({ msg: 'As 18 h mesmo?\nOu vai atrasar um pouco??', state: {},
    ai: { intent: 'availability', reply: 'Vou ver.', updates: { date: hoje } }, contexto: ctxCliente('Carlos Teste'),
    futuros: [{ id: 'b124', booking_date: hoje, start_time: '23:00:00', duration_minutes: 75, service_name: 'Corte + Barba na navalha com toalha quente', status: 'confirmed' }], vagas: { [hoje]: [] } })
  checar('124 "vai atrasar?": confirma o horário e diz que o Juliano avisa', /segue às 23:00/.test(r.reply) && /Juliano te avisa/.test(r.reply) && !/mudar o horário/.test(r.reply), r.reply)
  const r2 = await turno({ msg: 'Vou atrasar uns 5 min, tudo bem?', state: {},
    ai: { intent: 'other', reply: 'Sem problema, pode vir com calma.', updates: {} }, contexto: ctxCliente('Carlos Teste'),
    futuros: [{ id: 'b124', booking_date: hoje, start_time: '23:00:00', duration_minutes: 75, service_name: 'Corte de cabelo', status: 'confirmed' }], vagas: { [hoje]: [] } })
  checar('124b "vou atrasar" (o cliente) não cai na pergunta de pontualidade', !/Juliano te avisa/.test(r2.reply), r2.reply)
}

// 125. v29.351.0 — caso Leia (07/11, 07h50): "deixa pra a próxima então" depois de "hoje ainda tenho 14:15" levou outra lista.
{
  const r = await turno({ msg: 'Previsava pra hoje menso..mas tá bom obrigada deixa pra a próxima então...', state: { services: ['Corte infantil'], date: hoje },
    history: [{ role: 'assistant', content: 'Hoje não tenho mais vaga no período da manhã. Hoje ainda tenho 14:15. No período da manhã, na terça tenho 08:30 ou 09:30. Qual fica melhor pra você?' }],
    ai: { intent: 'availability', reply: 'Hoje, estes são os horários disponíveis: 14:15. Qual você prefere?', updates: {} }, contexto: ctxCliente('Leia Teste'), vagas: { [hoje]: ['14:15'] } })
  checar('125 "deixa pra próxima" à lista de horários: encerra sem horário', /me chamar/.test(r.reply) && !/\d{2}:\d{2}/.test(r.reply), r.reply)
  const r2 = await turno({ msg: 'deixa pra próxima, tem amanhã às 9h?', state: { services: ['Corte de cabelo'], date: hoje },
    history: [{ role: 'assistant', content: 'Hoje ainda tenho 14:15. Qual fica melhor pra você?' }],
    ai: { intent: 'availability', reply: 'Vou ver.', updates: { date: dia1, time: '09:00' } }, contexto: ctxCliente('Leia Teste'), vagas: { [dia1]: ['09:00'] } })
  checar('125b "deixa pra próxima" COM pedido de outro horário segue agendando', !/Combinado\. Quando quiser marcar/.test(r2.reply), r2.reply)
}

// 126. v29.352.0 — caso João (08/11, 08h09): reserva só com o corte; "Cabelo e barba" e depois "Corte de cabelo e barba"
// terminaram em "Combinado: fica Corte de cabelo". Agora os dois viram a confirmação do combo, e o "sim" troca.
{
  const fut = [{ id: 'bj', booking_date: dia1, start_time: '18:00:00', service_name: 'Corte de cabelo', service_price: 50, status: 'confirmed' }]
  const stJ = { completed: true, name: 'João Teste', services: ['Corte de cabelo'], date: dia1, time: '18:00' }
  const r1 = await turno({ msg: 'Cabelo e barba', state: stJ, ai: { intent: 'change_service', reply: 'Certo.', updates: {} }, contexto: ctxCliente('João Teste'), futuros: fut })
  checar('126a "Cabelo e barba" logo depois da reserva só de corte: confirma o combo', /Corte \+ Barba Express/.test(r1.reply) && /só na máquina/.test(r1.reply) && !/no lugar\?/.test(r1.reply) && r1.state?.pending_change_service_new_name === 'Corte + Barba Express', r1.reply)
  const r2 = await turno({ msg: 'Corte de cabelo e barba', state: { ...stJ, pending_change_service_booking_id: 'bj' }, ai: { intent: 'change_service', reply: 'Certo.', updates: {} }, contexto: ctxCliente('João Teste'), futuros: fut })
  checar('126b "Corte de cabelo e barba" com a troca em aberto: não fecha só com o corte', /Corte \+ Barba Express/.test(r2.reply) && !/fica Corte de cabelo,/.test(r2.reply) && r2.state?.pending_change_service_new_name === 'Corte + Barba Express', r2.reply)
  const r3 = await turno({ msg: 'Sim', state: { ...stJ, pending_change_service_booking_id: 'bj', pending_change_service_new_name: 'Corte + Barba Express' }, ai: { intent: 'other', reply: 'Certo.', updates: {} }, contexto: ctxCliente('João Teste'), futuros: fut })
  const troca = r3.chamadas.find((x: any) => x.alvo === 'phone_change_booking_service')
  checar('126c o "sim" troca para Corte + Barba Express', !!troca && troca.args?.p_service_name === 'Corte + Barba Express', r3.reply)
  const r4 = await turno({ msg: 'só o corte de cabelo mesmo', state: { ...stJ, pending_change_service_booking_id: 'bj' }, ai: { intent: 'other', reply: 'Certo.', updates: {} }, contexto: ctxCliente('João Teste'), futuros: fut })
  checar('126d "só o corte de cabelo mesmo" continua encerrando a troca (Raul)', /fica Corte de cabelo/.test(r4.reply) && !r4.state?.pending_change_service_booking_id, r4.reply)
}

// 127. v29.352.0 — caso "Z" (10/11, 08h28): erro do banco que a JuIA não conhece não vai cru para o cliente.
{
  const st = { services: ['Corte de cabelo'], servicos_escolhidos: ['Corte de cabelo'], date: dia1, time: '09:00', name: 'José Teste' }
  const r = await turno({ msg: '09:00', state: st, ai: { intent: 'book', reply: 'Reservando.', updates: { time: '09:00' } }, contexto: ctxCliente('José Teste'), vagas: { [dia1]: ['09:00', '09:15'] },
    reservaErro: 'new row for relation "bookings" violates check constraint "bookings_customer_name_check"' })
  checar('127a erro desconhecido do banco: cliente não vê o texto do erro e o Juliano é chamado', !/violates|constraint|relation/.test(r.reply) && /Juliano/.test(r.reply) && r.handoff === true, r.reply)
  const r2 = await turno({ msg: '09:00', state: { ...st, name: 'Z' }, ai: { intent: 'book', reply: 'Reservando.', updates: { time: '09:00' } }, contexto: ctxCliente('Z'), nomeWhats: 'Z', vagas: { [dia1]: ['09:00', '09:15'] } })
  checar('127b nome de uma letra só: não reserva com ele, pergunta o nome', !reservou(r2) && /nome/i.test(r2.reply), r2.reply)
}

// 128. v29.352.0 — caso Dudu (07/11, 19h00): link de notícia sozinho no WhatsApp não vira oferta de horário.
{
  const r = await turno({ msg: 'https://g1.globo.com/mg/triangulo-mineiro/noticia/2026/11/04/materia.ghtml?utm_source=whatsapp', state: { services: ['Corte de cabelo'] },
    ai: { intent: 'availability', reply: 'Na terça tenho 08:30.', updates: {} }, contexto: {}, vagas: { [dia1]: ['08:30'] } })
  checar('128 link de notícia sozinho: silêncio, sem horário', !String(r.reply || '').trim(), r.reply)
}

// 129. v29.355.0 — caso seu Zé (11/11, 08h54): "Preciso cortar barba hoje" virou Corte + Barba Express (o "cortar"
// contou como pedido de corte) e "Horas do almoço" não era período nenhum: a JuIA repetiu a mesma pergunta.
{
  const vagasZe = { [dia1]: ['09:00', '11:30', '12:15', '13:00', '15:00', '18:00'] }
  const r1 = await turno({ msg: 'Preciso cortar barba', state: { date: dia1 }, ai: { intent: 'availability', reply: 'Vou ver.', updates: {} }, contexto: ctxCliente('José Teste'), vagas: vagasZe })
  checar('129a "cortar barba" é só a barba, não o combo com corte', /Barba Express/.test(r1.reply) && !/Corte \+ Barba Express/.test(r1.reply) && !(r1.state?.services || []).some((s: string) => /corte/i.test(s)), `${r1.reply} | ${JSON.stringify(r1.state?.services)}`)
  const r1b = await turno({ msg: 'Quero cortar o cabelo e a barba', state: { date: dia1 }, ai: { intent: 'availability', reply: 'Vou ver.', updates: {} }, contexto: ctxCliente('José Teste'), vagas: vagasZe })
  checar('129b "cortar o cabelo e a barba" continua sendo o combo', /Corte \+ Barba Express/.test(r1b.reply), r1b.reply)
  const r2 = await turno({ msg: 'Horas do almoço', state: { date: dia1, services: ['Barba Express'], servicos_escolhidos: ['Barba Express'] },
    history: [{ role: 'assistant', content: 'Você prefere de manhã ou à tarde?' }],
    ai: { intent: 'availability', reply: 'Vou ver.', updates: {} }, contexto: ctxCliente('José Teste'), vagas: vagasZe })
  checar('129c "horas do almoço" lista os horários perto do meio-dia', /11:30|12:15|13:00/.test(r2.reply) && !/09:00|15:00|18:00/.test(r2.reply) && !/Você prefere/.test(r2.reply), r2.reply)
}

// 130. v29.356.0 — Juliano, 11/11/2026 (cliente na cadeira: "agora é juntar mais 10?"). Quem pergunta se a contagem
// recomeça ouve que o prêmio é um agradecimento pelos 10 primeiros atendimentos, uma única vez por cliente.
// Continua sem falar em encerramento nem prazo, e cliente sem histórico de pontos não ouve a explicação.
{
  const regra = /10 primeiros atendimentos/
  const unica = /única vez/
  const semAnuncio = (t: string) => !/encerrad|2027|acabou|não existe mais/i.test(t)
  const r1 = await turno({ msg: 'Agora é juntar mais 10 pontos?', ai: { intent: 'other', reply: 'Isso mesmo, é só continuar juntando!' }, contexto: ctxCliente('Ana Teste', { points: 0, completed_visits: 11 }) })
  checar('130a "agora é juntar mais 10?" (fidelidade zerada 16/12): sem programa de pontos, sem prometer contagem', /não trabalha com programa de pontos/.test(r1.reply) && semAnuncio(r1.reply) && !/continuar juntando/.test(r1.reply), r1.reply)
  const r2 = await turno({ msg: 'depois que eu ganhar o prêmio começa a contar de novo?', ai: { intent: 'loyalty', reply: 'Vou ver.' }, contexto: ctxCliente('Paulo Teste', { points: 7, completed_visits: 7 }) })
  checar('130b fidelidade zerada (16/12): "recomeça?" não promete nada', !/Faltam/.test(r2.reply) && !unica.test(r2.reply) && semAnuncio(r2.reply), r2.reply)
  const r3 = await turno({ msg: 'ganhei o corte, posso ganhar outro prêmio depois?', ai: { intent: 'loyalty', reply: 'Vou ver.' }, contexto: ctxCliente('Caio Teste', { points: 0, rewards_available: 1, completed_visits: 10 }) })
  checar('130c fidelidade zerada (16/12): "outro prêmio?" não promete nada', /não trabalha com programa de pontos/.test(r3.reply) && semAnuncio(r3.reply), r3.reply)
  const r4 = await turno({ msg: 'quantos pontos eu tenho?', ai: { intent: 'loyalty', reply: 'Vou ver.' }, contexto: ctxCliente('Novo Teste', { points: 0, completed_visits: 1 }) })
  checar('130d pergunta simples de saldo não ganha a explicação', !unica.test(r4.reply) && /não trabalha com programa de pontos/.test(r4.reply), r4.reply)
}

// 131. v29.358.0 — casos Maiko (11/11/2026, 16h11) e Fernando (12/11/2026, 16h27). "Precisava ver se vc tem uma
// medicação" ouviu que a barbearia não trabalha com isso; a foto das caixas + "2 de cada" ouviu "2 de cada o quê?".
// Os dois são pedido para o farmacêutico: handoff, sem recusa e sem pergunta.
{
  const r1 = await turno({ msg: 'Tudo bem? Precisava ver se vc tem uma medicação..', history: [{ role: 'assistant', content: 'Boa tarde, Maiko! Como posso te ajudar hoje?' }],
    ai: { intent: 'other', reply: 'A Barbearia do Ju não trabalha com medicamentos.' }, contexto: ctxCliente('Maiko Teste') })
  checar('131a "medicação" vira handoff para o Juliano', r1.handoff && /Juliano/.test(r1.reply) && !/não trabalha/.test(r1.reply), r1.reply)
  const r2 = await turno({ msg: '2 de cada', history: [{ role: 'assistant', content: 'Pode sim, fique à vontade. Como posso ajudar?' }, { role: 'user', content: '[foto recebida, sem relação com corte/barba/cor identificada]' }],
    ai: { intent: 'other', reply: 'Claro. Você pode me dizer 2 de cada o quê, por gentileza?' }, contexto: ctxCliente('Fernando Teste') })
  checar('131b foto + "2 de cada" vira handoff para o Juliano', r2.handoff && /Juliano/.test(r2.reply) && !/o quê/.test(r2.reply), r2.reply)
}

// 132. v29.360.0 — caso Flavio (14/11/2026, 07h57): à pergunta "É corte ou corte + barba?" ele respondeu "2" e a
// reserva saiu só com a Barba Express (25 min), seguida de "quer incluir a lavagem no seu corte?". O número da lista é
// a resposta inteira, qualquer que seja o serviço que o modelo devolva naquele turno.
{
  const hist = [{ role: 'user', content: 'Será que ainda tem vaga hj?' }, { role: 'assistant', content: 'Bom dia, Flavio! Consigo te atender hoje, entre 13:05 e 14:15. Qual fica melhor pra você?' }, { role: 'user', content: '13:05 fica perfeito!' }, { role: 'assistant', content: 'Hoje às 13:05 está livre. É corte ou corte + barba?\n*1* — Corte\n*2* — Corte + barba\n*3* — Só a barba' }]
  for (const [rot, upd] of [['o combo', ['Corte + Barba Express']], ['nada', []], ['só a barba', ['Barba Express']], ['corte e barba soltos', ['Corte de cabelo', 'Barba Express']]] as [string, string[]][]) {
    const st = { date: dia1, time: '13:05', name: 'Flavio Teste', ditos: { nomes: [], fams: [] }, pending_service_pick: { at: new Date().toISOString() }, last_question: { kind: 'service_pick', at: new Date().toISOString(), reply: 'É corte ou corte + barba?' } }
    const r = await turno({ msg: '2', state: st, history: hist, ai: { intent: 'book', reply: 'Ok', updates: { services: upd } }, contexto: ctxCliente('Flavio Teste'), vagas: { [dia1]: ['13:05', '13:30'] } })
    const reserva = r.chamadas.find((x: any) => x.alvo === 'create_public_booking_v15')
    checar(`132 "2" na lista reserva Corte + Barba Express (modelo devolveu ${rot})`, reserva?.args?.p_service_name === 'Corte + Barba Express' && JSON.stringify(r.state?.services) === JSON.stringify(['Corte + Barba Express']) && !/no lugar de/.test(r.reply), { reply: r.reply, svc: reserva?.args?.p_service_name })
  }
  const st3 = { date: dia1, time: '13:05', name: 'Flavio Teste', pending_service_pick: { at: new Date().toISOString() }, last_question: { kind: 'service_pick', at: new Date().toISOString(), reply: 'É corte ou corte + barba?' } }
  const r3 = await turno({ msg: '3', state: st3, history: hist, ai: { intent: 'book', reply: 'Ok', updates: { services: ['Corte + Barba Express'] } }, contexto: ctxCliente('Flavio Teste'), vagas: { [dia1]: ['13:05', '13:30'] } })
  checar('132e "3" na lista reserva só a Barba Express, mesmo com o modelo devolvendo o combo', r3.chamadas.find((x: any) => x.alvo === 'create_public_booking_v15')?.args?.p_service_name === 'Barba Express', r3.reply)
}

// 133. v29.361.0 — caso Lucas (13/11/2026, 15h43): "Vc fica aberto até que horas" ouviu "Hoje atendemos até 19h. Hoje
// fico aberto até as 19h." O aviso de aberto entrava por cima da resposta do modelo, que dizia a mesma coisa.
{
  const sab = new Date(hoje + 'T12:00:00Z').getUTCDay() === 6
  const lim = sab ? 15 : 19
  const r = await turno({ msg: 'Vc fica aberto até que horas', ai: { intent: 'other', reply: `Boa tarde, Lucas! Hoje fico aberto até as ${lim}h. Qual pomada você quer separar?` }, contexto: ctxCliente('Lucas Teste') })
  const vezes = (String(r.reply).match(/até (as )?\d{1,2}\s*h/gi) || []).length
  checar('133 horário de fechamento dito uma vez só, com o resto da resposta inteiro', vezes <= 1 && /Qual pomada/.test(r.reply), r.reply)
}

// 134. v29.362.0 — decisão do Juliano (14/11/2026): bloqueio manual que vai até o fim do dia é o horário de fechamento
// que a JuIA informa. Bloqueio de almoço não muda nada. Só roda em dia aberto e antes do horário do bloqueio.
{
  const wd = new Date(hoje + 'T12:00:00Z').getUTCDay()
  const lim = wd === 6 ? 17 : (wd >= 2 && wd <= 5 ? 20 : 0) // v29.395.0: expediente com o Dwight
  const agora = new Intl.DateTimeFormat('en-GB', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date())
  const ini = `${String(lim - 1).padStart(2, '0')}:30`
  if (lim && agora < ini) {
    const pergunta = { msg: 'Vc fica aberto até que horas', ai: { intent: 'other', reply: 'Como posso ajudar?' }, contexto: ctxCliente('Lucas Teste') }
    const r1 = await turno({ ...pergunta, bloqueiosHoje: [{ start_time: `${ini}:00`, end_time: '23:59:00' }] })
    checar('134a bloqueio manual até o fim do dia vira o horário de fechamento', new RegExp(`até ${lim - 1}h30`).test(r1.reply) && !new RegExp(`até ${lim}h`).test(r1.reply), r1.reply)
    const r2 = await turno({ ...pergunta, bloqueiosHoje: [{ start_time: '12:00:00', end_time: '13:00:00' }] })
    checar('134b bloqueio de almoço não muda o horário de fechamento', new RegExp(`até ${lim}h`).test(r2.reply), r2.reply)
    const r3 = await turno({ ...pergunta, bloqueiosHoje: [{ start_time: '08:30:00', end_time: '23:59:00' }] })
    checar('134c depois do início do bloqueio: já encerramos', /já encerramos/.test(r3.reply), r3.reply)
  } else console.log('  (134 pulado: fora do expediente ou perto do fechamento)')
}

// 135. v29.363.0 — caso Íthalo (segunda 16/11/2026, 12h04-13h02): "Tem vaga para hoje?" → hoje não abre, amanhã tenho.
// "Era para hoje apenas" recebeu a MESMA oferta de amanhã; "Nenhum" recebeu "Consigo te atender amanhã sim!". Quem diz
// que era só para aquele dia recusou a sugestão: aceita uma vez e encerra, sem reoferecer.
{
  const ofertaAmanha = 'Hoje a barbearia não abre (domingo e segunda a gente não abre). Voltamos ao trabalho amanhã e aí consigo te atender entre 08:30 e 17:30. Você prefere manhã, tarde ou final do dia?'
  const hist = [{ role: 'user', content: 'Bom dia! Tem vaga para hoje?' }, { role: 'assistant', content: ofertaAmanha }]
  const semReoferta = (r: string) => !/amanhã sim|\b\d{2}:\d{2}\b|manhã, tarde|manhã ou à tarde/i.test(r)
  const r1 = await turno({ msg: 'Era para hoje apenas', history: hist, ai: { intent: 'availability', reply: 'Ok', updates: { date: dia1 } }, contexto: ctxCliente('Ithalo Teste') })
  checar('135a "era para hoje apenas" depois da oferta de amanhã: encerra, sem reoferecer', /^Entendi, era só para hoje\./.test(r1.reply) && semReoferta(r1.reply) && r1.state?.dismissed === true, r1.reply)
  const r2 = await turno({ msg: 'Nenhum', history: [...hist, { role: 'user', content: 'Era para hoje apenas' }, { role: 'assistant', content: ofertaAmanha }], ai: { intent: 'availability', reply: 'Ok', updates: { date: dia1 } }, contexto: ctxCliente('Ithalo Teste') })
  checar('135b "Nenhum" depois de "só hoje": encerra, sem "amanhã sim"', /era só para hoje/.test(r2.reply) && semReoferta(r2.reply), r2.reply)
  const r3 = await turno({ msg: 'só amanhã mesmo', history: [{ role: 'assistant', content: 'Amanhã não tenho mais vaga. Na quinta (19/11) tenho 08:30, 11:00 ou 15:00. Qual fica melhor?' }], ai: { intent: 'availability', reply: 'Ok' }, contexto: ctxCliente('Teste Amanha') })
  checar('135c "só amanhã mesmo" depois da oferta de quinta: encerra', /^Entendi, era só para amanhã\./.test(r3.reply) && !/quinta|\d{2}:\d{2}/.test(r3.reply), r3.reply)
  const r4 = await turno({ msg: 'nenhum desses', history: [{ role: 'assistant', content: 'Amanhã tenho 08:30, 11:30, 14:30 ou 17:30. Qual fica melhor?' }], ai: { intent: 'availability', reply: 'Ok', updates: { date: dia1 } }, contexto: ctxCliente('Teste Nenhum') })
  checar('135d "nenhum desses" sem restrição de dia: pergunta o que serve, sem repetir a lista', /Qual dia e horário/.test(r4.reply) && !/\d{2}:\d{2}/.test(r4.reply), r4.reply)
  const r5 = await turno({ msg: 'pode ser amanhã de manhã', history: hist, ai: { intent: 'availability', reply: 'Ok', updates: { date: dia1, period: 'morning' } }, contexto: ctxCliente('Teste Aceita'), vagas: { [dia1]: ['08:30', '09:15', '10:00'] } })
  checar('135e aceitar a sugestão continua oferecendo normalmente', !/era só para/.test(r5.reply), r5.reply)
}

// 136. v29.363.0 — caso Gui (segunda 16/11/2026, 19h57): "Amanhã até que horas atende?" ficou sem resposta.
{
  const amanhaIso = new Date(new Date(hoje + 'T12:00:00Z').getTime() + 864e5).toISOString().slice(0, 10)
  const amanhaWd = new Date(amanhaIso + 'T12:00:00Z').getUTCDay()
  const r = await turno({ msg: 'Amanhã até que horas atende ?', ai: { intent: 'availability', reply: 'Consigo te atender amanhã sim!', updates: { date: dia1 } }, contexto: ctxCliente('Gui Teste') })
  const esperado = amanhaWd === 0 || amanhaWd === 1 ? /Amanhã não estamos abertos/ : new RegExp(`Amanhã atendemos até ${amanhaWd === 6 ? 17 : 20}h`)
  checar('136 "amanhã até que horas?" responde o horário de amanhã', esperado.test(r.reply), r.reply)
}

// 137. v29.365.0 — caso João (terça 17/11/2026, 14h03): escolheu 15h40 e emendou "Seria para o meu irmão, tudo bem?".
// O modelo perguntou o nome completo por conta própria; o nome do irmão chegou sem a pergunta no estado
// e virou "Se quiser marcar um horário… é só me dizer". O agendamento se perdeu.
{
  const oferta = 'Hoje, no período da tarde, tenho horários entre 15:40 e 17:30. Alguns exemplos: 15:40, 16:00, 16:30, 17:00, 17:30. Qual horário fica melhor pra você?'
  const r1 = await turno({ msg: 'As 15h40\nSeria para o meu irmão, tudo bem?', history: [{ role: 'user', content: 'Teria agenda para hoje à tarde?' }, { role: 'assistant', content: oferta }],
    ai: { intent: 'other', reply: 'Tudo bem. O atendimento será para seu irmão, com corte de cabelo hoje às 15h40. Qual é o nome completo dele para eu deixar a reserva no nome correto?', updates: { date: hoje, time: '15:40', services: ['Corte de cabelo'] } },
    contexto: ctxCliente('Joao Teste'), vagas: { [hoje]: ['15:40', '16:00'] } })
  checar('137a pra o irmão: não reserva no nome de quem chama', !reservou(r1), r1.reply)
  checar('137a pergunta o nome e guarda a pergunta no estado', r1.state?.pending_other_name === true, { reply: r1.reply, state: r1.state })
  const r2 = await turno({ msg: 'Pedro Teste Silva', state: r1.state, history: [{ role: 'assistant', content: r1.reply }], ai: { intent: 'other', reply: 'Entendi. Se quiser marcar um horário ou tirar alguma dúvida, é só me dizer por aqui.', updates: {} }, contexto: ctxCliente('Joao Teste'), vagas: { [hoje]: ['15:40', '16:00'] } })
  const reserva = r2.chamadas.find((x: any) => x.alvo === 'create_public_booking_v15')
  checar('137b o nome do irmão fica guardado e a reserva segue', r2.state?.name === 'Pedro Teste Silva' && (reserva?.args?.p_customer_name === 'Pedro Teste Silva' || /corte \+ barba\?/i.test(r2.reply)), { reply: r2.reply, nome: r2.state?.name })
  // Variante: as duas mensagens processadas em turnos separados (15h40 já no estado).
  const r3 = await turno({ msg: 'Seria para o meu irmão, tudo bem?', state: { date: hoje, time: '15:40', services: ['Corte de cabelo'], name: 'Joao Teste' }, history: [{ role: 'assistant', content: oferta }, { role: 'user', content: 'As 15h40' }],
    ai: { intent: 'other', reply: 'Tudo bem. O atendimento será para seu irmão, com corte de cabelo hoje às 15h40. Qual é o nome completo dele para eu deixar a reserva no nome correto?', updates: {} },
    contexto: ctxCliente('Joao Teste'), vagas: { [hoje]: ['15:40', '16:00'] } })
  checar('137c turno separado: pergunta o nome e guarda a pergunta', !reservou(r3) && r3.state?.pending_other_name === true, { reply: r3.reply, state: r3.state })
}

// 138. v29.365.0 — caso Marcel (17/11/2026, 13h29): trocar Barba Express por Barba na navalha às 18:45 não cabia, mas
// 18:30 estava livre. A recusa só chamava o Juliano. Agora oferece o horário que cabe, e o "sim" muda os dois.
{
  const fut = [{ id: 'b138', booking_date: dia1, start_time: '18:45:00', service_name: 'Barba Express', status: 'confirmed' }]
  const r1 = await turno({ msg: 'Sim', state: { pending_change_service_booking_id: 'b138', pending_change_service_new_name: 'Barba na navalha com toalha quente' },
    ai: { intent: 'change_service', reply: 'Ok', updates: {} }, contexto: ctxCliente('Marcel Teste'), futuros: fut, vagas: { [dia1]: ['18:30'] }, rpcFalha: 'phone_change_booking_service' } as any)
  checar('138a não cabe às 18:45: oferece 18:30, sem chamar o Juliano', /não cabe/.test(r1.reply) && /Às 18:30 cabe/.test(r1.reply) && r1.handoff !== true && r1.state?.pending_swap_move?.time === '18:30', r1.reply)
  const r2 = await turno({ msg: 'Sim', state: r1.state, history: [{ role: 'assistant', content: r1.reply }], ai: { intent: 'other', reply: 'Ok', updates: {} }, contexto: ctxCliente('Marcel Teste'), futuros: fut, vagas: { [dia1]: ['18:30'] } })
  const mov = r2.chamadas.find((x: any) => x.alvo === 'phone_reschedule_booking'), troc = r2.chamadas.find((x: any) => x.alvo === 'phone_change_booking_service')
  checar('138b "sim" muda horário e serviço', mov?.args?.p_new_start_time === '18:30' && troc?.args?.p_service_name === 'Barba na navalha com toalha quente' && /Prontinho/.test(r2.reply), r2.reply)
  const r3 = await turno({ msg: 'Não', state: r1.state, history: [{ role: 'assistant', content: r1.reply }], ai: { intent: 'other', reply: 'Ok', updates: {} }, contexto: ctxCliente('Marcel Teste'), futuros: fut })
  checar('138c "não" mantém como estava', !r3.chamadas.some((x: any) => x.alvo === 'phone_reschedule_booking') && /fica como estava/.test(r3.reply), r3.reply)
  const r4 = await turno({ msg: 'Sim', state: { pending_change_service_booking_id: 'b138', pending_change_service_new_name: 'Barba na navalha com toalha quente' },
    ai: { intent: 'change_service', reply: 'Ok', updates: {} }, contexto: ctxCliente('Marcel Teste'), futuros: fut, vagas: { [dia1]: ['10:00'] }, rpcFalha: 'phone_change_booking_service' } as any)
  checar('138d sem horário perto: continua chamando o Juliano', /não cabe/.test(r4.reply) && /Juliano/.test(r4.reply) && r4.handoff === true, r4.reply)
}

// 139. v29.365.0 — caso Jessica (17/11/2026, 18h44): "Nossa, não tem mais cedo?" recebeu a oferta de complementos,
// como se ela tivesse aceitado o 11:50. Pergunta não é aceite.
{
  const r = await turno({ msg: 'Nossa, não tem mais cedo?', history: [{ role: 'assistant', content: 'Para corte de cabelo: no sábado, o primeiro horário é 11:50. Quer que eu reserve?' }],
    state: { date: dia1, services: ['Corte de cabelo'] }, ai: { intent: 'book', reply: 'Ok', updates: { date: dia1, time: '11:50', services: ['Corte de cabelo'] } }, contexto: ctxCliente('Jessica Teste'), vagas: { [dia1]: ['11:50', '13:45'] } })
  checar('139 "não tem mais cedo?": sem oferta de complementos e sem reservar', !/Quer incluir/.test(r.reply) && !reservou(r) && (/Mais cedo não tenho|mais cedo não tenho/.test(r.reply) || !/Sim!/.test(r.reply)), r.reply)
}

// 140. v29.365.0 — caso Jessica (17/11/2026, 18h50): "Vou esperar o Ju responder" e depois "Aguardo o retorno" — que
// recebeu outra lista de horários. Quem espera o Juliano não recebe resposta da JuIA.
{
  const r = await turno({ msg: 'Aguardo o retorno', history: [{ role: 'user', content: 'Vou esperar o Ju responder, obrigada' }, { role: 'assistant', content: 'Eu que agradeço, Jessica! Qualquer coisa, é só me chamar por aqui.' }],
    ai: { intent: 'availability', reply: 'No sábado tenho 08:30, 09:15.', updates: { date: dia1 } }, contexto: ctxCliente('Jessica Teste'), vagas: { [dia1]: ['08:30'] } })
  checar('140a "Aguardo o retorno" depois de "vou esperar o Ju": silêncio', r.reply === '', r.reply)
  const r2 = await turno({ msg: 'Aguardo o retorno', history: [{ role: 'assistant', content: 'Reservado! Até lá.' }], ai: { intent: 'other', reply: 'Combinado!', updates: {} }, contexto: ctxCliente('Teste Normal') })
  checar('140b sem ter falado em esperar o Juliano, segue normal', r2.reply !== '', r2.reply)
}

// 141. v29.366.0 — caso Thiago (18/11/2026, 18h41): "trocar o meu horário para segunda feira dia 23/11" e "Para segunda
// feira 23/11" (duas vezes) ouviram "Para qual dia você quer mudar?". O dia escrito vale na remarcação.
{
  const fut = [{ id: 'b141', booking_date: dia2, start_time: '08:30:00', service_name: 'Corte + Barba Express', duration_minutes: 60, status: 'confirmed' }]
  const [, m, d] = dia1.split('-')
  const r1 = await turno({ msg: `Gostaria de ver a possibilidade de trocar o meu horário para dia ${d}/${m}`, ai: { intent: 'reschedule', reply: 'Ok', updates: {} }, contexto: ctxCliente('Thiago Teste'), futuros: fut, vagas: { [dia1]: ['09:00', '14:00'] } })
  checar('141a pedido de remarcação com o dia: já mostra o dia pedido', !/Para qual dia/.test(r1.reply) && /09:00/.test(r1.reply), r1.reply)
  const r2 = await turno({ msg: `Para ${d}/${m}`, state: { pending_reschedule_booking_id: 'b141' }, ai: { intent: 'reschedule', reply: 'Ok', updates: {} }, contexto: ctxCliente('Thiago Teste'), futuros: fut, vagas: { [dia1]: ['09:00', '14:00'] } })
  checar('141b "Para dd/mm" com a remarcação aberta: usa o dia escrito', !/Para qual dia/.test(r2.reply) && /09:00/.test(r2.reply), r2.reply)
}

// 142. v29.366.0 — caso Sérgio (18/11/2026, 15h40): horário de hoje, respondeu o aviso de chegada com "Se quiser posso até
// ir agora" e ouviu "Para qual dia e horário você quer mudar?". Ir agora = adiantar: mostra o que vem antes.
{
  const fut = [{ id: 'b142', booking_date: hoje, start_time: '23:00:00', service_name: 'Corte + Barba Express', duration_minutes: 60, status: 'confirmed' }]
  const r = await turno({ msg: 'Opa\nSe quiser posso até ir agora', ai: { intent: 'reschedule', reply: 'Ok', updates: {} }, contexto: ctxCliente('Sergio Teste'), futuros: fut, vagas: { [hoje]: ['22:00', '23:30'] } })
  checar('142 "posso ir agora": oferece o horário livre antes do dele, sem perguntar o dia', !/Para qual dia/.test(r.reply) && /22:00/.test(r.reply) && !/23:30/.test(r.reply), r.reply)
}

// 143. v29.366.0 — caso Fábio (18/11/2026, 18h42): "vocês fazem desondulação, botox… ou é somente corte tradicional e barba?"
// e "E quanto sai o corte?" deixaram o lead como "Corte de cabelo + Barba Express", e o follow-up das 8h cobrou um serviço que ele
// nunca pediu.
{
  const pergunta = 'Boa tarde, Jô. Me fala uma coisa, nessa barbeira de vocês, vocês fazem desondulação, botox, esses tratamentos aí, ou é somente corte tradicional e barba?'
  const r1 = await turno({ msg: pergunta, ai: { intent: 'price', reply: 'Fazemos sim', updates: {} }, nomeWhats: 'Fábio' })
  const lead1 = r1.chamadas.find((x: any) => x.alvo === 'conversation_leads' && x.op === 'upsert')
  // Desondulação = Alisamento / Relaxamento (Juliano, 19/11): esse fica anotado; o "corte e barba" da alternativa, não.
  checar('143a pergunta do que a casa faz: lead só com o Alisamento (desondulação)', lead1?.payload?.service_interest === 'Alisamento / Relaxamento',{ reply: r1.reply, lead: lead1?.payload?.service_interest, state: r1.state?.services })
  const r2 = await turno({ msg: 'E quanto sai o corte?', state: r1.state, history: [{ role: 'user', content: pergunta }, { role: 'assistant', content: r1.reply }], ai: { intent: 'price', reply: 'R$ 50', updates: {} }, nomeWhats: 'Fábio' })
  const lead2 = r2.chamadas.find((x: any) => x.alvo === 'conversation_leads' && x.op === 'upsert')
  checar('143b "quanto sai o corte?": lead fica só no que ele perguntou', !/Barba/.test(String(lead2?.payload?.service_interest || '')) && /Alisamento/.test(String(lead2?.payload?.service_interest || '')),{ reply: r2.reply, lead: lead2?.payload?.service_interest, state: r2.state?.services })
  // 09h15 do dia seguinte: "Ah ótimo irei verificar" depois da lista da manhã caiu no "me embolei" e ficou como lead a cobrar.
  const listaManha = 'Hoje, no período da manhã, tenho horários entre 10:15 e 11:45 para aproximadamente 95 minutos. Alguns exemplos: 10:15, 10:30, 11:00, 11:30, 11:45. Qual horário fica melhor pra você?'
  const r3 = await turno({ msg: 'Ah ótimo irei verificar', state: { services: ['Alisamento / Relaxamento', 'Corte de cabelo'], date: hoje, period: 'morning' }, history: [{ role: 'user', content: 'Se fosse pela manhã' }, { role: 'assistant', content: listaManha }],
    ai: { intent: 'availability', reply: listaManha, updates: {} }, nomeWhats: 'Fábio', vagas: { [hoje]: ['10:15', '10:30'] } })
  const apagouLead = r3.chamadas.some((x: any) => x.alvo === 'conversation_leads' && x.op === 'delete')
  checar('143c "irei verificar": fica combinado, sem lista e sem cobrança', /fico no aguardo/.test(r3.reply) && !/\d{2}:\d{2}/.test(r3.reply) && apagouLead, { reply: r3.reply, apagouLead })
  const r4 = await turno({ msg: 'Vou verificar se tem 10:30?', history: [{ role: 'assistant', content: listaManha }], ai: { intent: 'availability', reply: 'Tenho 10:30 sim.', updates: { date: hoje, time: '10:30' } }, nomeWhats: 'Fábio', vagas: { [hoje]: ['10:15', '10:30'] } })
  checar('143d com pergunta não é adiamento', !/fico no aguardo/.test(r4.reply), r4.reply)
}

// 144. v29.367.0 — pedido do Juliano (19/11/2026), depois do caso Thiago: domingo e segunda respondidos de cara, com os dias
// em que atendemos e os horários do dia aberto de antes (sábado) e de depois (terça). Na remarcação, o horário que o cliente
// já tem continua garantido e não volta como "novidade".
{
  const sabadoAntes = somar(segunda, -2)
  const terca = somar(segunda, 1) // v29.445.0: rodando numa terça, a "terca" global é hoje e vinha antes da segunda
  const temSabado = sabadoAntes >= hoje && new Date(sabadoAntes + 'T12:00:00Z').getUTCDay() === 6
  const [, ms, ds] = segunda.split('-')
  const vagas: Record<string, string[]> = { [terca]: ['08:30', '09:00', '14:00', '17:00'], [somar(terca, 1)]: ['10:00'] }
  if (temSabado) vagas[sabadoAntes] = ['09:00', '11:00']
  const r1 = await turno({ msg: 'Tem horário segunda?', ai: { intent: 'availability', reply: 'Consigo sim!', updates: { services: ['Corte de cabelo'], date: segunda } }, contexto: ctxCliente('Teste Segunda'), vagas })
  checar('144a "tem segunda?": não abre + atendemos de terça a sábado + terça', /não abre: atendemos de terça a sábado/.test(r1.reply) && /terça/.test(r1.reply) && (!temSabado || /sábado \(\d{2}\/\d{2}\) também consigo: 09:00 ou 11:00/.test(r1.reply)), r1.reply)
  const fut = [{ id: 'b144', booking_date: terca, start_time: '08:30:00', service_name: 'Corte + Barba Express', duration_minutes: 60, status: 'confirmed' }]
  const r2 = await turno({ msg: `Gostaria de trocar o meu horário para segunda feira dia ${ds}/${ms}`, ai: { intent: 'reschedule', reply: 'Ok', updates: {} }, contexto: ctxCliente('Teste Thiago'), futuros: fut, vagas })
  checar('144b remarcar pra segunda: atendemos de terça a sábado, horário atual garantido, sem oferecer 08:30 de novo',
    /não estamos abertos: atendemos de terça a sábado/.test(r2.reply) && /às 08:30 continua garantido/.test(r2.reply) && !/Quer remarcar pra esse dia/.test(r2.reply)
      && !/tenho[^.]*08:30/.test(r2.reply) && (!temSabado || /sábado \(\d{2}\/\d{2}\) tenho 09:00 ou 11:00/.test(r2.reply)), r2.reply)
  if (temSabado) {
    const r3 = await turno({ msg: '11:00', state: r2.state, history: [{ role: 'assistant', content: r2.reply }], ai: { intent: 'reschedule', reply: 'Ok', updates: {} }, contexto: ctxCliente('Teste Thiago'), futuros: fut, vagas })
    checar('144c "11:00" vale pelo sábado oferecido', r3.state?.pending_reschedule_new_date === sabadoAntes && r3.state?.pending_reschedule_new_time === '11:00', { reply: r3.reply, st: r3.state?.pending_reschedule_new_date })
  }
}

// 145. v29.368.0 — regra retirada pelo Juliano (19/11/2026, caso Fábio): cliente novo marca química sem sinal.
//      O sinal fica só para falta/cancelamento em cima da hora (cenário 41) e para os bloqueados no CRM.
{
  const r = await turno({ msg: `Quero alisamento ${dia1 === amanha ? 'amanhã' : 'dia ' + dia1.slice(8, 10) + '/' + dia1.slice(5, 7)} às 10h`, state: { upsell_offer_done: true },
    ai: { intent: 'book', reply: 'Vou ver.', updates: { services: ['Alisamento / Relaxamento'], date: dia1, time: '10:00' } }, contexto: ctxCliente('Fabio Teste', { completed_visits: 0 }), vagas: { [dia1]: ['09:00', '10:00'] } })
  const cobrou = r.chamadas.some((x: any) => x.alvo === 'bookings' && x.op === 'update' && x.payload?.prepay_amount)
  checar('145 química em cliente novo: reserva sem sinal', reservou(r) && !/sinal/i.test(r.reply) && !cobrou && !r.state?.sinal_pendente, { reply: r.reply, cobrou })
}

// 146. v29.369.0 — caso Dorival (19/11/2026): já inscrito na espera de hoje, com sábado oferecido como alternativa, respondeu
//      "Maravilha / Se tiver então, me avise sim". É OK para a espera de HOJE, não pedido de espera no sábado.
{
  const sabadoD = proxima(6) === hoje ? somar(hoje, 7) : proxima(6)
  const fala = 'Poxa, Dorival, hoje a agenda já está cheia. Deixei seu nome na lista de espera: se alguém desmarcar, te aviso na hora. Se preferir garantir, no sábado tenho alguns horários entre 11:50 e 13:00 (por exemplo 11:50, 12:15, 12:45 ou 13:00).'
  const st = { espera_inscrita: hoje, date: sabadoD, services: ['Barba na navalha com toalha quente'], name: 'Dorival', pending_waitlist: { date: sabadoD, period: null, service_name: 'Barba na navalha com toalha quente', service_price: 50, duration_minutes: 40 } }
  for (const [rot, intent] of [['a', 'join_waitlist'], ['b', 'other']]) {
    const r = await turno({ msg: 'Maravilha\nSe tiver então, me avise sim', state: st, history: [{ role: 'assistant', content: fala }], ai: { intent, reply: 'Ok', updates: {} }, contexto: ctxCliente('Dorival'), vagas: { [sabadoD]: ['11:50', '12:15'] } })
    checar(`146${rot} "me avise" confirma a espera de hoje, sem reinscrever no sábado`, /lista de espera de hoje/.test(r.reply) && !r.saidas.some((s: any) => s.url.includes('join-waitlist')), r.reply)
  }
  const r3 = await turno({ msg: 'Pode ser sábado 11:50', state: st, history: [{ role: 'assistant', content: fala }], ai: { intent: 'book', reply: 'Ok', updates: { date: sabadoD, time: '11:50' } }, contexto: ctxCliente('Dorival'), vagas: { [sabadoD]: ['11:50', '12:15'] } })
  checar('146c escolher o sábado não vira confirmação de espera', !/lista de espera de hoje/.test(r3.reply), r3.reply)
}

// 147. v29.370.0 — caso Alejandra (feriado 20/11/2026): "Ta. Aberto hoje" num dia fechado diz o fechamento UMA vez
//      ("excepcionalmente fechados" + "a barbearia não abre" saíam juntos).
{
  const r = await turno({ msg: 'Ta. Aberto hoje', ai: { intent: 'availability', reply: 'Hoje a barbearia não abre.', updates: {} }, contexto: ctxCliente('Alejandra'), fechados: [hoje], vagas: { [amanha]: ['12:55', '13:00'] } })
  const vezes = (r.reply.match(/excepcionalmente fechados|não abre|não estamos abertos/gi) || []).length
  checar('147 dia fechado dito uma vez só', vezes === 1, r.reply)
}

// 148. v29.370.0 — caso Jesse (feriado 20/11/2026): com horário marcado, "Se tiver alguma desistência antes melhor ainda"
//      num dia fechado não ganha "Hoje não estamos abertos" na frente de uma resposta que não oferece horário.
{
  const sab = proxima(6) === hoje ? somar(hoje, 7) : proxima(6)
  const fut = [{ id: 'b148', booking_date: sab, start_time: '11:50:00', service_name: 'Raspar a cabeça + Barba Express', duration_minutes: 70, status: 'confirmed' }]
  const r = await turno({ msg: 'Se tiver alguma desistência antes melhor ainda', ai: { intent: 'availability', reply: 'Entendi. Vou repassar ao Juliano que você tem interesse caso surja uma desistência antes do seu horário.', updates: { date: sab } }, contexto: ctxCliente('Jesse'), futuros: fut, fechados: [hoje] })
  checar('148 resposta sem oferta de horário não leva o aviso de hoje fechado', !/não estamos abertos/.test(r.reply), r.reply)
}

// 149. v29.373.0 — caso Clau (21/11/2026, 12h23): a JuIA ofereceu a terça como alternativa e a cliente respondeu
//      "1 horário pode ser o outro eu agendo depois" (uma pessoa, hoje). Saía "Reservado! terça às 13:00" — dia e hora
//      que ela nunca disse. Agora pergunta antes. Escolher um horário da lista ou dizer "sim" à pergunta com o horário
//      continua reservando.
{
  const ter = proxima(2) === hoje ? somar(hoje, 7) : proxima(2)
  const fala = 'Poxa, Clau, hoje a agenda já está cheia para os dois atendimentos. Se preferir garantir, na terça (24/11) tenho alguns horários entre 09:35 e 18:00 (por exemplo 09:35, 12:15, 15:15 ou 18:00).'
  const st = { name: 'Clau', services: ['Corte de cabelo'], ditos: { nomes: ['Corte de cabelo'], fams: ['corte'] }, upsell_offer_done: true }
  const vagas = { [ter]: ['09:35', '12:15', '13:00', '15:15', '18:00'] }
  const r = await turno({ msg: '1 horário pode ser o outro eu agendo depois', state: st, history: [{ role: 'assistant', content: fala }], ai: { intent: 'book', reply: 'Reservado!', updates: { date: ter, time: '13:00' } }, contexto: ctxCliente('Clau'), vagas })
  checar('149a sem dia nem horário escolhidos não reserva', !reservou(r) && /\?/.test(r.reply), r.reply)
  // Com o estado do caso real (ofertas extras já feitas) é a trava do horário que segura.
  const stReal = { ...st, upsell_services_done: true, upsell_products_done: true, pix_offered: true, date: ter }
  const r1b = await turno({ msg: '1 horário pode ser o outro eu agendo depois', state: stReal, history: [{ role: 'assistant', content: fala }], ai: { intent: 'book', reply: 'Reservado!', updates: { date: ter, time: '13:00' } }, contexto: ctxCliente('Clau'), vagas })
  checar('149a2 estado do caso real: pergunta antes, não reserva', !reservou(r1b) && /\?/.test(r1b.reply), r1b.reply)
  const r2 = await turno({ msg: '12:15', state: st, history: [{ role: 'assistant', content: fala }], ai: { intent: 'book', reply: 'Reservado!', updates: { date: ter, time: '12:15' } }, contexto: ctxCliente('Clau'), vagas })
  checar('149b escolher o horário da lista reserva', reservou(r2), r2.reply)
  const r3 = await turno({ msg: 'Sim', state: { ...st, date: ter, time: '13:00' }, history: [{ role: 'assistant', content: 'Só pra confirmar antes de reservar: é na terça às 13:00?' }], ai: { intent: 'book', reply: 'Reservado!', updates: {} }, contexto: ctxCliente('Clau'), vagas })
  checar('149c "Sim" à pergunta com o horário reserva', reservou(r3), r3.reply)
}

// 150. v29.373.0 — caso Clau: "São duas pessoas" e depois "Pode ser as 13:05, apenas para 1 pessoa" — o grupo desfaz
//      e a lista volta a um corte só (ficava "Corte + Corte", 80 min, e hoje não cabia).
{
  const st = { name: 'Clau', services: ['Corte de cabelo', 'Corte de cabelo'], group_adults: 2, group_kids: 0, ditos: { nomes: ['Corte de cabelo'], fams: ['corte'] } }
  for (const [rot, msg] of [['a', 'Pode ser as 13:05 , apenas para 1 pessoa.'], ['b', '1 horário pode ser o outro eu agendo depois'], ['c', 'pode ser um só']]) {
    const r = await turno({ msg, state: st, ai: { intent: 'availability', reply: 'Ok', updates: { services: ['Corte de cabelo', 'Corte de cabelo'] } }, contexto: ctxCliente('Clau'), vagas: { [hoje]: ['12:55', '13:05'] } })
    checar(`150${rot} "uma pessoa" desfaz o grupo`, JSON.stringify(r.state?.services) === JSON.stringify(['Corte de cabelo']) && !r.state?.group_adults, { sv: r.state?.services, reply: r.reply })
  }
}

// 151. v29.374.0 — caso Thiago (terça 24/11/2026, 07h33): horário das 08:30, "estou muito ruim com cólicas renais… estou
//      com remédios… não irei conseguir ir hoje". "Remédio" virou pedido de remédio ("Claro. Vou avisar o Juliano; ele já
//      encerrou o expediente") e o horário seguiu marcado. Agora: cancela, solidariedade, nada de Juliano nem oferta.
{
  const msg = 'Desculpa irmão ! Estou muito ruim com cólicas renais a noite toda , se tiver qualquer problema pode ficar em paz que pago meu corte para não te prejudicar também ! Mais infelizmente não irei conseguir ir hoje pois estou com remédios e mesmo assim tendo cólicas e muito nauseado mesmo com vonal'
  for (const [rot, intent] of [['a', 'other'], ['b', 'reschedule'], ['c', 'handoff']]) {
    const r = await turno({ msg, ai: { intent, reply: 'Claro.' }, contexto: ctxCliente('Thiago Teste'),
      futuros: [{ id: 'b151', booking_date: hoje, start_time: '08:30:00', service_name: 'Corte + Barba Express' }], vagas: { [dia1]: ['08:45', '11:30'] } })
    checar(`151${rot} doente e não vem: cancela com solidariedade, sem "vou avisar o Juliano"`, cancelou(r) && /Sinto muito/.test(r.reply) && !/avisar o Juliano|expediente|\d{2}:\d{2}/.test(r.reply), r.reply)
  }
  const r2 = await turno({ msg: 'Preciso de um remédio pra dor de cabeça, você tem aí?', ai: { intent: 'other', reply: 'Não trabalhamos com medicamentos.' }, contexto: ctxCliente('Fernando Teste') })
  checar('151d pedido de remédio continua indo pro Juliano, com a frase própria', /Vou passar o seu pedido para o Juliano/.test(r2.reply) && !/🙏/.test(r2.reply), r2.reply)
}

// 152. v29.374.0 — segunda 23/11/2026, 13h31: "Vc está aberto hoje?" ouviu "Hoje estamos fechados… Sim, hoje é terça-feira e
//      a barbearia funciona das 08:30 às 19:00." Com o aviso de fechado, a frase do modelo que diz que hoje abre sai.
{
  const r = await turno({ msg: 'Vc está aberto hoje?', ai: { intent: 'other', reply: 'Sim, hoje é terça-feira e a barbearia funciona das 08:30 às 19:00. Você gostaria de agendar qual serviço?', updates: {} }, contexto: ctxCliente('Cliente Teste'), fechados: [hoje] })
  checar('152 dia fechado: sem "Sim, hoje é terça" depois do aviso', /fechad|não abre/i.test(r.reply) && !/Sim, hoje|hoje é ter/i.test(r.reply), r.reply)
}

// 153. v29.374.0 — segunda 23/11/2026: Gui "Consegue me atender hoje depois das 19hr?" ouviu "Consigo te atender amanhã sim!";
//      "As 19:30 vc atenderia?" ouviu "só como exceção autorizada pelo Juliano; vou repassar". Depois do fechamento: não dá.
{
  const r1 = await turno({ msg: 'Consegue me atender hoje depois das 21hr?\nCabelo e barba ?', ai: { intent: 'availability', reply: 'Consigo te atender amanhã sim!', updates: { services: ['Corte + Barba Express'] } }, contexto: ctxCliente('Gui Teste'), vagas: { [hoje]: ['17:00'], [dia1]: ['09:00'] } })
  checar('153a "depois das 21h" (v29.425.0): último horário 19h30, não consigo', /último horário é 19h30/.test(r1.reply) && /não consigo/.test(r1.reply) && !/Consigo te atender/.test(r1.reply), r1.reply)
  const r2 = await turno({ msg: 'As 20:30 vc atenderia?', ai: { intent: 'other', reply: 'O horário normal de atendimento encerra às 19h. Às 19h30 só seria possível como uma exceção autorizada pelo Juliano; vou repassar sua disponibilidade para ele.', updates: {} }, contexto: ctxCliente('Cliente Teste') })
  checar('153b "às 20:30": sem exceção nem recado prometido', /último horário é 19h30/.test(r2.reply) && !/exceção|repassar/.test(r2.reply) && !r2.saidas.some((s: any) => /Recado de cliente/.test(JSON.stringify(s.body || ''))), r2.reply)
  const sab = proxima(6) === hoje ? somar(hoje, 7) : proxima(6)
  const r3 = await turno({ msg: 'Sábado às 18:30 tem?', ai: { intent: 'availability', reply: 'Vou ver.', updates: { date: sab, time: '18:30' } }, contexto: ctxCliente('Cliente Teste'), vagas: { [sab]: ['10:00'] } })
  checar('153c sábado às 18h30 (v29.425.0): último horário 17h30', /sábado o último horário é 17h30,/.test(r3.reply), r3.reply)
  const r4 = await turno({ msg: 'Amanhã às 18:20 tem?', ai: { intent: 'availability', reply: 'Vou ver.', updates: { date: dia1, time: '18:20' } }, contexto: ctxCliente('Cliente Teste'), vagas: { [dia1]: ['18:20'] } })
  checar('153d horário antes do fechamento segue o fluxo normal', !/não consigo/.test(r4.reply), r4.reply)
}

// 171. v29.392.0 — 03/12/2026: o Juliano esticou sexta 04/12 até 20h e sábado 05/12 até 17h (closing_rule). O limite
//      fixo de 19h/15h recusava "19:30" e "sábado às 16h" nesses dias. Dia esticado usa o fechamento do banco.
{
  const sab = proxima(6) === hoje ? somar(hoje, 7) : proxima(6)
  const r1 = await turno({ msg: 'Amanhã às 19:30 tem?', ai: { intent: 'availability', reply: 'Vou ver.', updates: { date: dia1, time: '19:30' } }, contexto: ctxCliente('Cliente Teste'), vagas: { [dia1]: ['19:00'] }, fechamento: { [dia1]: '20:00' } })
  checar('171a dia esticado até 20h: "19:30" não ouve "vai até as 19h"', !/até as 19h|não consigo/.test(r1.reply), r1.reply)
  const r2 = await turno({ msg: 'Sábado às 16h tem?', ai: { intent: 'availability', reply: 'Vou ver.', updates: { date: sab, time: '16:00' } }, contexto: ctxCliente('Cliente Teste'), vagas: { [sab]: ['16:00'] }, fechamento: { [sab]: '19:00', [proxima(6)]: '19:00' } })
  checar('171b sábado esticado até 19h: "16h" não ouve "vai até as 15h"', !/até as 15h|não consigo/.test(r2.reply), r2.reply)
  const r3 = await turno({ msg: 'Sábado às 20:30 tem?', ai: { intent: 'availability', reply: 'Vou ver.', updates: { date: sab, time: '20:30' } }, contexto: ctxCliente('Cliente Teste'), vagas: { [sab]: ['16:00'] }, fechamento: { [sab]: '20:00', [proxima(6)]: '20:00' } })
  checar('171c depois do fechamento esticado: vai até as 20h, não consigo', /até as 20h/.test(r3.reply) && /não consigo/.test(r3.reply), r3.reply)
  // v29.393.0: "sábado até que horas?" no dia esticado diz o horário do dia, não o 15h fixo.
  const r4 = await turno({ msg: 'Sábado vocês atendem até que horas?', ai: { intent: 'other', reply: 'Posso ajudar com mais alguma coisa?' }, contexto: ctxCliente('Cliente Teste'), fechamento: { [sab]: '20:00', [proxima(6)]: '20:00' } })
  checar('171d "sábado até que horas" no dia esticado: até 20h', /até 20h/.test(r4.reply) && !/até 15h/.test(r4.reply), r4.reply)
  const r5 = await turno({ msg: 'Sábado vocês atendem até que horas?', ai: { intent: 'other', reply: 'Posso ajudar com mais alguma coisa?' }, contexto: ctxCliente('Cliente Teste') })
  checar('171e sábado normal vai até 18h (v29.414.0)', /até 18h/.test(r5.reply), r5.reply)
}

// 154. v29.376.0 — caso Luciano (25/11/2026, 13h23): "Pra depois das 17, você consegue 2 vagas?" não virou grupo, a JuIA
//      repetiu a lista e saiu "me embolei". "2 vagas" = 2 pessoas; "2 horários seguidos" também.
{
  const st = { name: 'Luciano Teste', services: ['Corte de cabelo'], date: amanha, period: 'afternoon', ditos: { nomes: ['Corte de cabelo'], fams: ['corte'] } }
  for (const [rot, msg] of [['a', 'Pra depois das 17, você consegue 2 vagas?'], ['b', 'Tem 2 horários seguidos?']]) {
    const r = await turno({ msg, state: st, history: [{ role: 'assistant', content: 'Amanhã, no período da tarde, tenho horários entre 12:00 e 17:15. Qual horário fica melhor pra você?' }],
      ai: { intent: 'availability', reply: 'Amanhã, no período da tarde, tenho horários entre 12:00 e 17:15.', updates: {} }, contexto: ctxCliente('Luciano Teste'), vagas: { [amanha]: ['13:00', '14:00'] } })
    checar(`154${rot} "${msg}" vira grupo de 2`, r.state?.group_adults === 2 && JSON.stringify(r.state?.services) === JSON.stringify(['Corte de cabelo', 'Corte de cabelo']), { sv: r.state?.services, reply: r.reply })
  }
}


// 155. v29.379.0 — caso Nathan (25/11/2026, 14h53): "cortei com você ontem… dar uma retocada… diminuir a lateral, amanhã?"
//      virou lista de horários e reserva de Corte (R$ 50). Retoque de corte recente é do Juliano: handoff, sem agenda.
{
  for (const [rot, msg] of [['a', 'Boa tarde, meu querido. Eu cortei com você ontem cedo. Você falou que se eu quisesse dar uma retocada, dava? Eu queria diminuir um pouquinho mais a lateral. Será que eu consigo fazer com você amanhã?'], ['b', 'O meu é retoque']]) {
    const r = await turno({ msg, ai: { intent: 'availability', reply: 'Amanhã tenho 08:30, 10:15.', updates: { date: amanha } }, contexto: ctxCliente('Nathan Teste'), vagas: { [amanha]: ['08:30', '10:15'] } })
    checar(`155${rot} retoque vai pro Juliano, sem horário nem preço`, r.handoff === true && /Juliano/.test(r.reply) && !/\d{2}:\d{2}|R\$/.test(r.reply) && !reservou(r), r.reply)
  }
  const r2 = await turno({ msg: 'Quero fazer o retoque da pigmentação da barba', ai: { intent: 'availability', reply: 'Consigo sim.', updates: {} }, contexto: ctxCliente('Cliente Teste') })
  checar('155c retoque de química segue o fluxo normal', r2.handoff !== true, r2.reply)
}

// 156. v29.379.0 — caso Felipe (25/11/2026, 18h01): depois de cancelar, "Vou verificar um novo horário e retorno. Obrigado"
//      recebeu "Consigo te atender na sexta sim! Manhã ou tarde?". É adiamento.
{
  const r = await turno({ msg: 'Vou verificar um novo horário e retorno. Obrigado', state: { name: 'Felipe Teste', services: ['Corte de cabelo'] },
    history: [{ role: 'assistant', content: 'Pronto! Cancelei seu agendamento de amanhã às 11:00. Quer já deixar outro horário marcado para Corte de cabelo? Na sexta tenho 08:30 ou 11:00.' }],
    ai: { intent: 'availability', reply: 'Consigo te atender na sexta sim! Você prefere de manhã ou à tarde?', updates: {} }, contexto: ctxCliente('Felipe Teste'), vagas: { [dia2]: ['08:30', '11:00'] } })
  checar('156 "vou verificar um novo horário e retorno" = fico no aguardo', /aguardo/.test(r.reply) && !/\?|\d{2}:\d{2}/.test(r.reply), r.reply)
}

// 157. v29.379.0 — caso Felipe (25/11/2026, 18h00): "Boa tarde" às 18h ouviu "Boa noite, Felipe! Boa tarde!".
{
  const r = await turno({ msg: 'Boa tarde', ai: { intent: 'other', reply: 'Boa tarde!', updates: {} }, contexto: ctxCliente('Felipe Teste'),
    futuros: [{ id: 'b157', booking_date: amanha, start_time: '11:00:00', service_name: 'Corte de cabelo' }] })
  checar('157 resposta do modelo que é só saudação não vira saudação dupla', ((r.reply.match(/\b(bom dia|boa tarde|boa noite)\b/gi) || []).length === 1) && r.reply.length > 20, r.reply)
}

// 158. v29.379.0 — caso Filipe (25/11/2026, 20h44): "teria como cortar amanhã, daí eu pago semana que vem?" ouviu "você não
//      tem horário marcado". Pagar depois é com o Juliano.
{
  const r = await turno({ msg: 'Boa noite meu amigo, teria como cortar pra mim amanha, dai eu pago semana que vem?', ai: { intent: 'other', reply: 'No momento você não tem horário marcado comigo.', updates: {} }, contexto: ctxCliente('Filipe Teste') })
  checar('158a pagar depois vai pro Juliano', r.handoff === true && /Juliano/.test(r.reply) && !/não tem horário/.test(r.reply), r.reply)
  const r2 = await turno({ msg: 'Posso pagar depois do corte no cartão?', ai: { intent: 'other', reply: 'Pode sim, o pagamento é feito no final do atendimento.', updates: {} }, contexto: ctxCliente('Cliente Teste') })
  checar('158b "pagar depois do corte" não é fiado', r2.handoff !== true, r2.reply)
}

// 159. v29.379.0 — caso seu Zé (25/11/2026, 10h44): "Posso ir agora??" ouviu "Você prefere ainda de manhã ou à tarde?".
{
  const r = await turno({ msg: 'Posso ir agora??', state: { name: 'José Teste', services: ['Corte de cabelo'] }, ai: { intent: 'availability', reply: 'Consigo te atender hoje sim!', updates: { date: hoje } }, contexto: ctxCliente('José Teste'),
    vagas: { [hoje]: ['08:30', '09:15', '10:00', '10:45', '11:30', '13:00', '13:45', '14:30', '15:15', '16:00', '16:45', '17:30', '18:15'] } })
  checar('159 "posso ir agora" não pergunta o período', !/manhã ou à tarde|de manhã ou|à tarde ou/.test(r.reply), r.reply)
}


// 160. v29.380.0 — caso Matheus (26/11/2026, 12h29): "Qual primeiro horário… para sábado?" → "o primeiro horário é 08:30.
//      Quer que eu reserve?" → "Sim, pode reservar" + "obrigado" juntos → "Eu que agradeço" e nenhuma reserva.
{
  const sab = proxima(6) === hoje ? somar(hoje, 7) : proxima(6)
  const vagas = { [sab]: ['08:30', '09:15', '10:00'] }
  const r1 = await turno({ msg: 'Boa tarde tudo bem? Qual primeiro horário que vc tem disponível para sábado?', state: {},
    ai: { intent: 'availability', reply: 'No sábado tenho 08:30.', updates: { date: sab } }, contexto: ctxCliente('Matheus Teste'), vagas })
  checar('160a primeiro horário de sábado oferecido com "Quer que eu reserve?"', /08:30/.test(r1.reply) && /Quer que eu reserve\?/.test(r1.reply), r1.reply)
  for (const [rot, msg] of [['b', 'Sim, pode reservar\nobrigado'], ['c', 'Sim, pode reservar']]) {
    const r2 = await turno({ msg, state: r1.state, history: [{ role: 'assistant', content: r1.reply }],
      ai: { intent: 'other', reply: 'Eu que agradeço!', updates: {} }, contexto: ctxCliente('Matheus Teste'), vagas, vagasPorDuracao: () => ['08:30', '09:15', '10:00'] })
    const ch = r2.chamadas.find((x: any) => x.alvo === 'create_public_booking_v15')
    checar(`160${rot} "sim" reserva o 08:30 de sábado (corte)`, !!ch && ch.args?.p_booking_date === sab && String(ch.args?.p_start_time || '').startsWith('08:30') && !/Eu que agradeço/.test(r2.reply), { reply: r2.reply, args: ch?.args })
  }
}
// 161. v29.384.0 — caso Maiko (26/11/2026, 15h47): reserva "Corte + Barba na navalha com toalha quente" e "Marquei só a
//      barba pra sábado, mas no agendamento ta barba e cabelo" virou "fica só Corte de cabelo". Fica a barba da reserva.
{
  const futuros = [{ id: 'b161', booking_date: dia2, start_time: '12:20:00', service_name: 'Corte + Barba na navalha com toalha quente', status: 'confirmed', duration_minutes: 70 }]
  const r = await turno({ msg: 'Boa tarde Ju, tudo bem? Marquei só a barba pra sábado, mas no agendamento ta barba e cabelo', state: {},
    ai: { intent: 'change_service', reply: 'Certo.' }, contexto: ctxCliente('Maiko Teste'), futuros })
  checar('161 "marquei só a barba, mas tá barba e cabelo" propõe ficar só a barba na navalha', /fica só Barba na navalha com toalha quente/.test(r.reply) && !/fica só Corte/.test(r.reply), r.reply)
}
// 162. v29.384.0 — caso Lucas (26/11/2026, 12h36): "Barba e corte fica qnt ?" ouviu "hoje a agenda já está cheia" sem
//      o valor. "qnt" é "quanto": a resposta tem que trazer o preço.
{
  const r = await turno({ msg: 'Barba e corte fica qnt ?', state: { date: hoje, time: '14:30', name: 'Lucas Teste' }, history: [{ role: 'assistant', content: 'Hoje às 14:30 está livre. É corte ou corte + barba? *1* — Corte *2* — Corte + barba *3* — Só a barba' }],
    ai: { intent: 'book', reply: 'Certo.', updates: { services: ['Corte + Barba Express'] } }, contexto: ctxCliente('Lucas Teste'), vagasPorDuracao: (min: number) => (min <= 45 ? ['14:15', '14:30'] : []) })
  checar('162 "fica qnt?" responde com o preço', /R\$\s?\d/.test(r.reply), r.reply)}
// 163. v29.385.0 — caso Anderson (27/11/2026, 17h32): remarcação em andamento, "Deixa para amanhã então garantido" ouviu
//      "14:20 não está disponível amanhã" (o horário dele mesmo) e "Vou no horário que eu marquei" virou "me embolei".
{
  const futuros = [{ id: 'b163', booking_date: amanha, start_time: '14:20:00', service_name: 'Corte de cabelo', status: 'confirmed', duration_minutes: 40 }]
  const vagas = { [amanha]: ['09:10', '10:20', '13:00'] }
  for (const [rot, msg] of [['a', 'Deixa para amanhã então garantido'], ['b', 'Vou no horário que eu marquei']]) {
    const r = await turno({ msg, state: { pending_reschedule_booking_id: 'b163', date: amanha, time: '14:20' },
      ai: { intent: 'reschedule', reply: 'Vou ver.', updates: { date: amanha } }, contexto: ctxCliente('Anderson Teste'), futuros, vagas })
    checar(`163${rot} desistir de remarcar mantém o 14:20`, /mantido/.test(r.reply) && /14:20/.test(r.reply) && !/não está disponível|embolei/.test(r.reply) && !r.state?.pending_reschedule_booking_id, r.reply)
  }
  const r3 = await turno({ msg: 'Pode ser 13:00 então', state: { pending_reschedule_booking_id: 'b163', date: amanha },
    ai: { intent: 'reschedule', reply: 'Vou ver.', updates: {} }, contexto: ctxCliente('Anderson Teste'), futuros, vagas })
  checar('163c horário novo continua remarcando', /13:00/.test(r3.reply) && !/mantido/.test(r3.reply), r3.reply)
}
// 164. v29.385.0 — caso Calvin (27/11/2026, 15h18): o Juliano já tinha passado o horário à mão para terça 16:00 e o "Sim"
//      saiu "Mudei de terça (01/12) às 16:00 para terça (01/12) às 16:00".
{
  const futuros = [{ id: 'b164', booking_date: dia2, start_time: '16:00:00', service_name: 'Corte de cabelo', status: 'confirmed', duration_minutes: 40 }]
  const r = await turno({ msg: 'Sim', state: { pending_reschedule_booking_id: 'b164', pending_reschedule_new_date: dia2, pending_reschedule_new_time: '16:00' },
    ai: { intent: 'reschedule', reply: 'Ok.', updates: {} }, contexto: ctxCliente('Calvin Teste'), futuros })
  const ch = r.chamadas.find((x: any) => x.alvo === 'phone_reschedule_booking')
  checar('164 "sim" com o agendamento já no horário pedido só confirma', !ch && /já está/.test(r.reply) && !/Mudei/.test(r.reply), r.reply)
}
// 165. v29.385.0 — caso Sr Magno (27/11/2026, 14h45): áudio gravado sem querer ("dá uma olhada na cor do cabelo… puxar o
//      lado") virou "Antes de continuar… quer que eu cancele o de quinta?". Áudio longo sem palavra de atendimento = silêncio.
{
  const futuros = [{ id: 'b165', booking_date: dia2, start_time: '15:45:00', service_name: 'Corte de cabelo', status: 'confirmed', duration_minutes: 40 }]
  const audio = '🎙️ De 2 em 5, é 2 em 5. Imagina, dá uma olhada na cor do cabelo. É. Se eu não sou indivíduo, eu não sei o que é que é isso. Eu não sei o que é alguma coisa assim. Mas é... É, tem uma murchação aí. Pode ser uma trinca no desenho. Tá muito velho. E agora o meu tá sendo difícil, porque eu não consegui puxar o lado. Esse lado. O outro lado. Eu vou esperar aqui na mesa, porque essa não tem nada.'
  const r = await turno({ msg: audio, state: { date: dia1, services: ['Corte de cabelo'] }, ai: { intent: 'availability', reply: 'Certo.', updates: {} }, contexto: ctxCliente('Magno Teste'), futuros })
  checar('165a áudio sem pedido fica sem resposta', r.reply === '', r.reply)
  const r2 = await turno({ msg: '🎙️ Fala meu querido tudo certo então eu queria saber se você consegue me atender lá pelas cinco e meia porque eu saio do serviço e vou direto pra aí só que o trânsito tá complicado e às vezes demora',
    ai: { intent: 'availability', reply: 'Consigo sim.', updates: {} }, contexto: ctxCliente('Cliente Teste') })
  checar('165b áudio longo com pedido de horário é respondido', r2.reply !== '', r2.reply)
}
// 166. v29.386.0 — caso Matheus (01/12/2026, 09h22): "Queria já deixar marcado o meu para o dia 12 de dezembro no sábado"
//      ouviu "No sábado (05/12), estes são os horários". Data com dia e mês ditos vence o dia da semana.
{
  const sabLonge = somar(proxima(6) === hoje ? somar(hoje, 7) : proxima(6), 7)
  const meses = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro']
  const msg = `Queria já deixar marcado o meu para o dia ${Number(sabLonge.slice(8, 10))} de ${meses[Number(sabLonge.slice(5, 7)) - 1]} no sábado`
  const vagas = { [sabLonge]: ['08:30', '09:50'], [somar(sabLonge, -7)]: ['08:30', '09:50'] }
  for (const [rot, upd] of [['a', { date: sabLonge }], ['b', { date: somar(sabLonge, -7) }], ['c', {}]] as const) {
    const r = await turno({ msg, state: {}, ai: { intent: 'availability', reply: 'Vou ver.', updates: upd }, contexto: ctxCliente('Matheus Teste'), vagas })
    checar(`166${rot} "dia ${sabLonge.slice(8, 10)} de <mês> no sábado" fica no dia dito`, r.state?.date === sabLonge && r.reply.includes(`${sabLonge.slice(8, 10)}/${sabLonge.slice(5, 7)}`), { reply: r.reply, date: r.state?.date })
  }
}
// 167. v29.386.0 — casos Calvin e Magno (30/11/2026): confirmar o MESMO dia e horário já reservado ouvia "você já tem
//      um agendamento… é esse mesmo, é outro ou quer cancelar o antigo?" e ficava um cancelamento pendurado no estado.
{
  const svc = 'Corte de cabelo + Depilação nasal (cera quente) + Depilação orelhas + Pigmentação Capilar (Tintura)'
  const futuros = [{ id: 'b167', booking_date: dia2, start_time: '15:45:00', service_name: svc, status: 'confirmed', duration_minutes: 120 }]
  const dm = `${Number(dia2.slice(8, 10))}/${Number(dia2.slice(5, 7))}`
  const casos: [string, any][] = [
    ['a', { msg: `Fica confirmado para dia ${dm} as 15:45  ok`, state: {}, ai: { intent: 'book', reply: 'Certo.', updates: { date: dia2, time: '15:45', services: svc.split(' + ') } } }],
    ['b', { msg: `Fica confirmado para dia ${dm} as 15:45  ok`, state: { date: dia2, time: '15:45' }, ai: { intent: 'book', reply: 'Certo.', updates: { date: dia2, time: '15:45', services: ['Corte de cabelo'] } } }],
    ['c', { msg: '1', state: { date: dia2, time: '15:45', name: 'Calvin' }, history: [{ role: 'assistant', content: 'Oi, Calvin! Amanhã às 15:45, Corte de cabelo, na Barbearia do Ju. Responda com um número: *1* — Confirmo presença *2* — Quero remarcar *3* — Preciso cancelar' }], ai: { intent: 'book', reply: 'Certo.', updates: { date: dia2, time: '15:45', services: ['Corte de cabelo'] } } }],
  ]
  for (const [rot, c] of casos) {
    const r = await turno({ ...c, contexto: ctxCliente('Magno Teste'), futuros, vagas: { [dia2]: ['15:45'] } })
    checar(`167${rot} confirmar o horário que já tem não pergunta se cancela`, !/cancelar o antigo|é esse mesmo|cancele/.test(r.reply) && !r.state?.pending_cancel_booking_id && !r.chamadas.some((x: any) => x.alvo === 'create_public_booking_v15'), { reply: r.reply, pend: r.state?.pending_cancel_booking_id })
  }
}
// 168. v29.389.0 — caso Augusto (01/12/2026, 21h47-21h50): platinado à tarde; à noite, foto do matizador ruivo e áudio
//      "gostei muito do resultado" viraram oferta de amanhã 13:45 com o orçamento da manhã ainda no estado. "Não agendei
//      nada, só mandei um feedback" e "Falar com um atendente" receberam a MESMA oferta.
{
  const stA = { date: hoje, time: '13:45', services: ['Sobrancelha Masculina', 'Barba Express'], name: 'Augusto Teste' }
  const concluidos = [{ id: 'b168' }]
  const oferta = { intent: 'availability', reply: 'Sim! amanhã às 13:45 está livre para Sobrancelha Masculina + Barba Express + Corte de cabelo. Quer que eu reserve?', updates: { date: dia1, time: '13:45' } }
  const rA = await turno({ msg: 'Cliente enviou uma foto de referência. Descrição da imagem: Corte curto com topo texturizado, em tom ruivo/alaranjado uniforme.', state: stA, ai: oferta, contexto: ctxCliente('Augusto Teste'), concluidos, vagas: { [dia1]: ['13:45'] } })
  checar('168a foto depois do atendimento (sem horário marcado) fica sem resposta', rA.reply === '' && !rA.state?.time, rA.reply)
  const rB = await turno({ msg: 'Boa noite, Ju, tudo bem? Eu comprei um matizador ruivo e, cara, eu gostei muito do resultado.', state: stA, ai: oferta, contexto: ctxCliente('Augusto Teste'), concluidos, vagas: { [dia1]: ['13:45'] } })
  checar('168b "gostei do resultado" depois do atendimento não vira oferta', rB.reply === '', rB.reply)
  const rC = await turno({ msg: 'Não agendei nada, só mandei um feedback', state: { ...stA, date: dia1 }, ai: oferta, contexto: ctxCliente('Augusto Teste'), vagas: { [dia1]: ['13:45'] } })
  checar('168c "não agendei nada" encerra a oferta e limpa o estado', /desculpe/i.test(rC.reply) && !/\d{2}:\d{2}|reserv/.test(rC.reply) && !rC.state?.time && !(rC.state?.services || []).length, { reply: rC.reply, st: rC.state })
  const rD = await turno({ msg: 'Falar com um atendente', state: { ...stA, date: dia1 }, ai: oferta, contexto: ctxCliente('Augusto Teste'), vagas: { [dia1]: ['13:45'] } })
  checar('168d "Falar com um atendente" é handoff', rD.handoff === true && !/\d{2}:\d{2}/.test(rD.reply), rD.reply)
  const rE = await turno({ msg: 'Ficou top! Tem horário sábado pra barba?', state: {}, ai: { intent: 'availability', reply: 'No sábado tenho 09:00.', updates: {} }, contexto: ctxCliente('Augusto Teste'), concluidos, vagas: { [dia1]: ['09:00'] } })
  checar('168e elogio COM pedido de horário segue o atendimento', rE.reply !== '', rE.reply)
  const rF = await turno({ msg: 'Cliente enviou uma foto de referência. Descrição da imagem: degradê baixo com topo texturizado.', state: {}, ai: { intent: 'availability', reply: 'Consigo te atender amanhã às 09:00.', updates: {} }, contexto: ctxCliente('Cliente Teste'), vagas: { [dia1]: ['09:00'] } })
  checar('168f foto de quem NÃO foi atendido agora segue o fluxo normal', rF.reply !== '', rF.reply)
}
// 169. v29.390.0 — caso seu Zé (02/12/2026, 09h37): "Consigo te atender hoje sim! … manhã ou à tarde?" → "Preciso de
//      levar esposa supermercado" → a MESMA frase, palavra por palavra. Pergunta do período já feita = mostra horários.
{
  const muitas = ['09:00', '09:40', '10:20', '11:00', '11:40', '13:00', '13:40', '14:20', '15:00', '15:40', '16:20', '17:00']
  const pergunta = 'Bom dia, José! Consigo te atender hoje sim! Ainda tenho alguns horários para Corte de cabelo (aproximadamente 40 min). Você prefere ainda de manhã ou à tarde?'
  const r = await turno({ msg: 'Preciso de levar esposa supermercado', state: { date: hoje, services: ['Corte de cabelo'], name: 'José Teste' }, history: [{ role: 'user', content: 'Vou precisar cortar hoje' }, { role: 'assistant', content: pergunta }],
    ai: { intent: 'availability', reply: 'Certo.', updates: { date: hoje, services: ['Corte de cabelo'] } }, contexto: ctxCliente('José Teste'), vagas: { [hoje]: muitas } })
  checar('169 resposta sem período depois de "manhã ou à tarde?" não repete a pergunta', !/manhã ou à tarde|manhã, tarde/.test(r.reply) && /\d{2}:\d{2}/.test(r.reply), r.reply)
}
// 170. v29.391.0 — caso 03/12/2026 (final 0814): "depois das 17:00" gravou o piso; "Hoje qual horário teria?" e "Qualquer
//      horário hoje?" ouviram "Hoje depois das 17h não tenho mais" de novo, com o dia livre das 14h às 15h.
{
  const st = { date: hoje, services: ['Corte de cabelo'], piso_horario: '17:00' }
  const hist = [{ role: 'user', content: 'Hoje depois das 17:00 você tem horário?' }, { role: 'assistant', content: 'Hoje depois das 17h não tenho mais. Quer que eu veja outro dia?' }]
  for (const [rot, msg] of [['a', 'Hoje qual horário teria?'], ['b', 'Qualquer horário hoje?'], ['c', 'Agora de tarde não tem nenhum horário?']]) {
    const r = await turno({ msg, state: st, history: hist, ai: { intent: 'availability', reply: 'Certo.', updates: { date: hoje } }, contexto: ctxCliente('Cliente Teste'), vagas: { [hoje]: ['14:00', '14:15'] } })
    checar(`170${rot} pergunta aberta derruba o "depois das 17h" gravado`, /14:00/.test(r.reply) && !/depois das 17/.test(r.reply) && !r.state?.piso_horario, r.reply)
  }
  const r2 = await turno({ msg: 'Tem amanhã?', state: st, history: hist, ai: { intent: 'availability', reply: 'Certo.', updates: { date: dia1 } }, contexto: ctxCliente('Cliente Teste'), vagas: { [dia1]: ['10:00', '17:30'] } })
  checar('170d sem largar a restrição, o piso continua valendo', !/10:00/.test(r2.reply), r2.reply)
}
// 173. v29.394.0 — caso Julião (03/12/2026, 18h35): "01" à pergunta "É corte ou corte + barba?" ouviu "Vamos marcar! Me
//      diz o serviço". Zero à esquerda vale o número da lista.
{
  const hist = [{ role: 'user', content: 'Pode ser amanhã 19:15' }, { role: 'assistant', content: 'Amanhã às 19:15 está livre. É corte ou corte + barba?\n*1* — Corte\n*2* — Corte + barba\n*3* — Só a barba' }]
  const st = { date: dia1, time: '13:05', name: 'Juliao Teste', pending_service_pick: { at: new Date().toISOString() }, last_question: { kind: 'service_pick', at: new Date().toISOString(), reply: 'É corte ou corte + barba?' } }
  const r = await turno({ msg: '01', state: st, history: hist, ai: { intent: 'book', reply: 'Ok', updates: {} }, contexto: ctxCliente('Juliao Teste'), vagas: { [dia1]: ['13:05', '13:30'] } })
  checar('173 "01" na lista reserva o Corte de cabelo', r.chamadas.find((x: any) => x.alvo === 'create_public_booking_v15')?.args?.p_service_name === 'Corte de cabelo' && !/me diz o serviço/i.test(r.reply), r.reply)
}
// 174. v29.394.0 — caso Vinicius (03/12/2026, 16h29): já inscrito na espera de hoje, "Nossa, precisava hj, esqueci de
//      marcar horario, agradeço a lista" recebeu o bloco inteiro de novo. Agradecer a lista confirma, sem repetir.
{
  const fala = 'Boa tarde, Vinicius! Poxa, hoje a agenda já está cheia. Deixei seu nome na lista de espera: se alguém desmarcar, te aviso na hora. Se preferir garantir, amanhã tenho alguns horários entre 12:20 e 16:15 (por exemplo 12:20, 13:30, 15:00 ou 16:15).'
  const st = { espera_inscrita: hoje, date: dia1, services: ['Corte de cabelo'], name: 'Vinicius', pending_waitlist: { date: dia1, period: null, service_name: 'Corte de cabelo', service_price: 50, duration_minutes: 40 } }
  const r = await turno({ msg: 'Nossa, precisava hj, esqueci de marcar horario, agradeço a lista', state: st, history: [{ role: 'assistant', content: fala }], ai: { intent: 'join_waitlist', reply: 'Ok', updates: {} }, contexto: ctxCliente('Vinicius'), vagas: { [dia1]: ['12:20', '13:30'] } })
  checar('174 "agradeço a lista" confirma a espera sem repetir o bloco', /lista de espera de hoje/.test(r.reply) && !/agenda já está cheia|obrigado por avisar/i.test(r.reply) && !r.saidas.some((s: any) => s.url.includes('join-waitlist')), r.reply)
}
// 175. v29.396.0 — aviso único do barbeiro parceiro: "Tranquilo" depois do aviso é silêncio; quem prefere o
//      Juliano segue para o modelo (regra Equipe), sem ser engolido.
{
  const aviso = 'Olá, Fulano, tudo bem? Aqui é o Juliano, da Barbearia do Ju. Quero te avisar com antecedência: agora a barbearia conta com o Dwight, barbeiro parceiro que atende no fim da tarde e aos sábados. No seu horário de quarta, 09/12, às 17h, quem vai te atender é ele.\n\nO Dwight é de minha total confiança, um excelente profissional, e trabalha com o mesmo cuidado de sempre. Se preferir ser atendido por mim, é só responder aqui que eu encontro um horário mais cedo para você.'
  const r = await turno({ msg: 'Tranquilo', state: {}, history: [{ role: 'assistant', content: aviso }], ai: { intent: 'other', reply: 'Combinado! Qualquer coisa estou por aqui.', updates: {} }, contexto: ctxCliente('Fulano Teste') })
  checar('175a "Tranquilo" ao aviso do parceiro = silêncio', r.reply === '', r.reply)
  const r2 = await turno({ msg: 'Prefiro com você, tem mais cedo?', state: {}, history: [{ role: 'assistant', content: aviso }], ai: { intent: 'reschedule', reply: 'Claro! Tenho 15:00 ou 15:40, qual prefere?', updates: {} }, contexto: ctxCliente('Fulano Teste') })
  checar('175b "prefiro com você" não vira silêncio', r2.reply !== '', r2.reply)
}
// 176. v29.398.0 — humildade (Juliano, 04/12/2026): "procurei vocês pois quero um especialista em barba. Esse
//      profissional é especialista em barba?" recebeu "Sim...". Nunca nos colocar como especialistas.
{
  const r = await turno({ msg: 'Uma dúvida, procurei vocês pois quero um especialista em barba. Esse profissional é especialista em barba?',
    state: { services: ['Barba na navalha com toalha quente'], date: hoje }, history: [{ role: 'assistant', content: 'Seu horário de hoje às 17:15 está confirmado.' }],
    ai: { intent: 'other', reply: 'Sim. O Juliano trabalha com barba e faz o desenho e o acabamento de acordo com o formato do rosto.', updates: {} },
    contexto: ctxCliente('Fulano Teste'), vagas: { [hoje]: ['10:30', '15:15'] } })
  checar('176a especialista = resposta humilde, sem "Sim" e sem lista', /formação em barbearia/i.test(r.reply) && /sem nenhuma especialização/i.test(r.reply) && !/^sim/i.test(r.reply) && !/10:30|15:15/.test(r.reply), r.reply)
  const r2 = await turno({ msg: 'vc era farmaceutico?', state: {}, history: [], ai: { intent: 'other', reply: 'Sim.', updates: {} }, contexto: ctxCliente('Fulano Teste') })
  checar('176b formação do Juliano sem título de especialista', /farmac[eê]utico/i.test(r2.reply) && !/especialista|todos os atendimentos/i.test(r2.reply), r2.reply)
}
// 177. v29.401.0 — caso Ricardo (05/12/2026, 07h49): depois do "sexta 11/12 às 14h não cabe", "E para sexta-feira, dia 18/12,
//      às 13h?" ouviu "Na sexta (11/12) às 13:00 já está ocupado". A data escrita vence a guardada, mesmo sem o modelo devolver.
{
  const sexta1 = proxima(5) === hoje ? somar(hoje, 7) : proxima(5)
  const sexta2 = somar(sexta1, 7)
  const dm2 = `${sexta2.slice(8, 10)}/${sexta2.slice(5, 7)}`
  const st = { date: sexta1, time: '14:00', services: ['Corte de cabelo'], name: 'Ricardo Teste' }
  const hist = [{ role: 'assistant', content: `Na sexta (${sexta1.slice(8, 10)}/${sexta1.slice(5, 7)}) às 14:00 não cabe mais para Corte de cabelo (aproximadamente 40 min). O mais próximo que tenho é 14:50 ou 15:00. Serve pra você?` }]
  const r = await turno({ msg: `E para sexta-feira, dia ${dm2}, às 13h?`, state: st, history: hist, ai: { intent: 'book', reply: 'Vou ver.', updates: { time: '13:00' } },
    contexto: ctxCliente('Ricardo Teste'), vagas: { [sexta1]: ['12:45', '14:50'], [sexta2]: ['13:00', '13:40'] } })
  checar('177 "dia 18/12" novo vence a sexta guardada', r.state?.date === sexta2 && !r.reply.includes(`(${sexta1.slice(8, 10)}/${sexta1.slice(5, 7)})`), { reply: r.reply, date: r.state?.date })
}
// 178. v29.401.0 — caso Arthur (04/12/2026, 17h08): no meio do agendamento novo, "Quero na navalha com toalha quente" ouviu
//      "Não encontrei nenhum agendamento futuro nesse número para trocar o serviço". Sem reserva, troca o que está sendo marcado.
{
  const st = { date: dia2, services: ['Corte de cabelo', 'Barba Express'], name: 'Arthur Teste', period: 'tarde' }
  const hist = [{ role: 'assistant', content: 'No período da tarde tenho horários entre 12:00 e 17:45. Alguns exemplos: 12:00, 12:45, 13:45. Qual horário fica melhor pra você?' }]
  const r = await turno({ msg: 'Quero na navalha com toalha quente', state: st, history: hist, ai: { intent: 'change_service', reply: 'Certo.', updates: { services: ['Barba na navalha com toalha quente'] } },
    contexto: ctxCliente('Arthur Teste'), vagas: { [dia2]: ['12:00', '12:45', '13:45'] } })
  checar('178 troca de barba no agendamento em andamento não diz "não encontrei agendamento"', !/não encontrei nenhum agendamento/i.test(r.reply) && /navalha/i.test(JSON.stringify(r.state?.services || [])) && /cort/i.test(JSON.stringify(r.state?.services || [])), { reply: r.reply, services: r.state?.services })
}
// 179. v29.401.0 — caso Alessandra (05/12/2026, 08h01): três cortes num agendamento só, remarcado. "Para os três mesmo? Davi,
//      Lucas e Marcelo?" abriu outra remarcação. Dúvida sobre a remarcação que acabou de sair = confirma, sem abrir outra.
{
  const svc = 'Corte de cabelo + Corte de cabelo + Corte de cabelo'
  const dm = `${dia2.slice(8, 10)}/${dia2.slice(5, 7)}`
  const futuros = [{ id: 'b179', booking_date: dia2, start_time: '08:30:00', service_name: svc, status: 'confirmed', duration_minutes: 120 }]
  const hist = [{ role: 'assistant', content: `Prontinho! Mudei seu agendamento de quarta (${dm}) às 17:00 para quarta (${dm}) às 08:30.` }]
  const r = await turno({ msg: 'Para os três mesmo? Davi, Lucas e Marcelo?', state: {}, history: hist, ai: { intent: 'reschedule', reply: 'Certo.', updates: {} },
    contexto: ctxCliente('Alessandra Teste'), futuros, vagas: { [dia2]: ['08:30'] } })
  checar('179 dúvida depois da remarcação confirma os três, sem abrir outra', /três serviços/.test(r.reply) && /08:30/.test(r.reply) && !/vamos remarcar|para qual dia/i.test(r.reply) && !r.state?.pending_reschedule_booking_id, r.reply)
}
// 180-183. v29.404.0 — quem atende (casos Caue 08/12 e Douglas 09/12) e o dia da conversa no limite do fechamento.
{
  const quinta = proxima(4) === hoje ? somar(hoje, 7) : proxima(4)
  const dmQ = `${quinta.slice(8, 10)}/${quinta.slice(5, 7)}`
  const st = { date: quinta, services: ['Barba na navalha com toalha quente'], name: 'Caue Teste' }
  const hist = [{ role: 'assistant', content: `Consigo te atender na quinta (${dmQ}) sim! Ainda tenho alguns horários para Barba na navalha com toalha quente (aproximadamente 40 min). Você prefere de manhã, à tarde ou no final do dia?` }]
  const vagas = { [quinta]: ['12:00', '13:15', '16:15', '16:45', '17:45'] }
  const r = await turno({ msg: 'Não tem com o Juliano?', state: st, history: hist, ai: { intent: 'availability', reply: hist[0].content, updates: {} }, contexto: ctxCliente('Caue Teste'), vagas })
  checar('180 "Não tem com o Juliano?" oferece só horários dele', /Com o Juliano/.test(r.reply) && /12:00/.test(r.reply) && !/16:45|17:45/.test(r.reply), r.reply)
  const r2 = await turno({ msg: 'Quem vai me atender?', state: { ...st, time: '17:45' }, history: hist, ai: { intent: 'availability', reply: hist[0].content, updates: {} }, contexto: ctxCliente('Caue Teste'), vagas })
  checar('181 "Quem vai me atender?" responde o profissional do horário', /quem te atende é o Dwight/.test(r2.reply) && !/manhã, à tarde/.test(r2.reply), r2.reply)
  const r3 = await turno({ msg: '17:45', state: st, history: hist, ai: { intent: 'book', reply: 'Certo.', updates: { time: '17:45' } }, contexto: ctxCliente('Caue Teste'), vagas })
  checar('183 horário sem dia usa o dia da conversa, não o "hoje"', !/^Hoje o atendimento/.test(r3.reply), r3.reply)
}
{
  const terca = proxima(2) === hoje ? somar(hoje, 7) : proxima(2)
  const aviso = 'Olá, Douglas, tudo bem? Aqui é o Juliano, da Barbearia do Ju. Quero te avisar com antecedência: agora a barbearia conta com o Dwight, barbeiro parceiro que atende no fim da tarde e aos sábados. No seu horário de terça, às 17h30, quem vai te atender é ele.\n\nO Dwight é de minha total confiança, um excelente profissional, e trabalha com o mesmo cuidado de sempre. Se preferir ser atendido por mim, é só responder aqui que eu encontro um horário mais cedo para você.'
  const futuros = [{ id: 'b182', booking_date: terca, start_time: '17:30:00', service_name: 'Corte de cabelo infantil', status: 'confirmed', duration_minutes: 40 }]
  const r = await turno({ msg: 'Olá Ju, não consigo ir mais cedo, infelizmente. Vamos tentar seguir com o Dwight então...', state: {}, history: [{ role: 'assistant', content: aviso }],
    ai: { intent: 'reschedule', reply: 'Vamos remarcar seu agendamento. Para qual dia e horário você quer mudar?', updates: {} }, contexto: ctxCliente('Douglas Teste'), futuros, vagas: { [terca]: ['09:30'] } })
  checar('182 aceitar o Dwight mantém o horário, sem remarcar', /segue mantido com o Dwight/.test(r.reply) && /17:30/.test(r.reply) && !r.state?.pending_reschedule_booking_id, r.reply)
}
// 184. v29.404.0 — caso Henrique (05/12/2026): "barbar e o pezinho" reservou só o Pezinho.
{
  const r = await turno({ msg: 'Tem horário aí hj fazer a barbar e o pezinho ?', state: {}, history: [], ai: { intent: 'availability', reply: 'Vou ver.', updates: { services: ['Pezinho (acabamento)'], date: dia1 } },
    contexto: ctxCliente('Henrique Teste'), vagas: { [dia1]: ['15:05', '15:15'] } })
  checar('184 "barbar e o pezinho" leva a barba junto', /barba/i.test(JSON.stringify(r.state?.services || [])) && /pezinho/i.test(JSON.stringify(r.state?.services || [])), { reply: r.reply, services: r.state?.services })
}
// 185. v29.404.0 — caso Pedro (09/12/2026): "mim e mais 3 amigos pra fazer luzes" virou uma reserva só. Grupo = Juliano.
{
  const r = await turno({ msg: 'Teria horário para mim e mais 3 amigos pra fazer luzes', state: {}, history: [], ai: { intent: 'availability', reply: 'Anotei Luzes.', updates: { services: ['Luzes'] } },
    contexto: ctxCliente('Pedro Teste'), vagas: { [dia1]: ['08:30', '11:45'] } })
  checar('185 grupo de 4 com química vai para o Juliano, sem reserva', r.handoff === true && /grupo/.test(r.reply) && !r.chamadas.some((x: any) => x.alvo === 'create_public_booking_v15'), r.reply)
}
// 186. v29.404.0 — caso Valdeniz (05/12/2026): "Qual o seu horário de atendimento?" ouviu só horários livres.
{
  const r = await turno({ msg: 'Qual o seu horário de atendimento?', state: { services: ['Corte de cabelo'], date: dia1 }, history: [], ai: { intent: 'availability', reply: 'Tenho 08:30, 10:30 e 12:30. Qual fica melhor?', updates: {} },
    contexto: ctxCliente('Valdeniz Teste'), vagas: { [dia1]: ['08:30', '10:30', '12:30'] } })
  checar('186 pergunta de expediente leva o expediente', /terça a sexta, das 8h30 às 20h/.test(r.reply), r.reply)
}
// 187. v29.405.1 — caso João (09/12/2026): depois de reservar, "não precisa mais nenhum trabalho adicional" ouviu
// "quando quiser dar um trato no visual, é só me chamar" (soava como se não tivesse horário).
{
  const hist = [{ role: 'assistant', content: 'Reservado! João, hoje às 18:35: Barba Express + Corte de cabelo (R$ 85,00). Nesse horário quem te atende é o Dwight, barbeiro parceiro da casa.' }]
  const futuros = [{ id: 'b187', booking_date: hoje, start_time: '18:35:00', service_name: 'Corte de cabelo + Barba Express', status: 'confirmed' }]
  const r = await turno({ msg: 'não precisa mais nenhum trabalho adicional não, agradeço', state: {}, history: hist, ai: { intent: 'other', reply: 'Tranquilo!', updates: {} },
    contexto: ctxCliente('João Teste'), futuros, vagas: {} })
  checar('187 quem tem horário e recusa adicional ouve que fica assim', /fica assim/.test(r.reply) && /18:35/.test(r.reply) && !/dar um trato/.test(r.reply), r.reply)
}
// 188. v29.406.0 — caso Paulo (10/12/2026, 13h56): "Consigo marcar hoje às 16h 30?" ouviu "Hoje às 16:00 já está
//      ocupado". Espaço entre o h e os minutos fazia a hora perder os minutos.
{
  const st = { date: hoje, services: ['Corte de cabelo'], name: 'Paulo Teste' }
  const r = await turno({ msg: 'Consigo marcar hoje às 16h 30?', state: st, history: [], ai: { intent: 'availability', reply: 'Vou ver.', updates: {} },
    contexto: ctxCliente('Paulo Teste'), vagas: { [hoje]: ['16:30', '17:00'] } })
  checar('188 "16h 30" é 16:30, não 16:00', r.state?.time === '16:30' && !/16:00/.test(r.reply), { reply: r.reply, time: r.state?.time })
}
// 189. v29.406.0 — caso Valdir (10/12/2026, 15h12): à pergunta "É corte ou corte + barba?" respondeu "Vou às 17:00 1- corte"
//      e ouviu "Me diz o serviço"; depois "1" ouviu "Obrigado! Se precisar..." e a reserva não saiu.
{
  const hist = [{ role: 'assistant', content: 'Hoje às 17:00. É corte ou corte + barba?\n*1* — Corte\n*2* — Corte + barba\n*3* — Só a barba' }]
  const st = { date: hoje, time: '17:00', name: 'Valdir Teste', pending_service_pick: { at: new Date().toISOString() }, last_question: { kind: 'service_pick', at: new Date().toISOString(), reply: 'É corte ou corte + barba?' } }
  const r = await turno({ msg: 'Vou às 17:00 1- corte', state: st, history: hist, ai: { intent: 'book', reply: 'Vamos marcar! Me diz o serviço que eu já deixo reservado pra você.', updates: { time: '17:00' } },
    contexto: ctxCliente('Valdir Teste'), vagas: { [hoje]: ['17:00', '17:40'] } })
  checar('189a "1- corte" na lista reserva o Corte de cabelo', r.chamadas.find((x: any) => x.alvo === 'create_public_booking_v15')?.args?.p_service_name === 'Corte de cabelo' && !/me diz o serviço/i.test(r.reply), r.reply)
  const st2 = { date: hoje, time: '17:00', name: 'Valdir Teste' }
  const r2 = await turno({ msg: 'Vou às 17:00', state: st2, history: hist, ai: { intent: 'book', reply: 'Vamos marcar! Me diz o serviço que eu já deixo reservado pra você.', updates: {} }, contexto: ctxCliente('Valdir Teste'), vagas: { [hoje]: ['17:00', '17:40'] } })
  checar('189b "me diz o serviço" sai como a lista numerada e fica anotada', /\*1\* — Corte/.test(r2.reply) && Boolean(r2.state?.pending_service_pick), { reply: r2.reply, pend: r2.state?.pending_service_pick })
  const r3 = await turno({ msg: '1', state: r2.state, history: [...hist, { role: 'assistant', content: r2.reply }], ai: { intent: 'book', reply: 'Ok', updates: {} }, contexto: ctxCliente('Valdir Teste'), vagas: { [hoje]: ['17:00', '17:40'] } })
  checar('189c o "1" seguinte reserva o corte', r3.chamadas.find((x: any) => x.alvo === 'create_public_booking_v15')?.args?.p_service_name === 'Corte de cabelo', r3.reply)
}
// 190. Caso Pedro (11/12/2026, 10h11): respondeu o convite de retorno com "Bom dia, tudo bem? Meu vendedor chega mais
// tarde hoje. Ele chegando aqui, te mando msg, se vc tiver o horário disponível eu subo aí. Obrigado" e ouviu "Consigo
// te atender hoje sim! Ainda tenho alguns horários. Manhã, tarde ou final do dia?". Ele avisou que VAI chamar: é
// combinado e aguardo, sem oferta. O "tudo bem?" da saudação e o "se tiver horário" não são pedido.
{
  const conviteTxt = 'Oi, Pedro. Já faz quase duas semanas da sua última visita aqui na barbearia. Quer deixar o próximo horário reservado?\n*1* — Quero sim\n*2* — Agora não, obrigado\n\nSe preferir outro momento, é só me dizer.'
  const msg = 'Bom dia,  tudo bem?\nMeu vendedor chega mais tarde hoje.\n Ele chegando aqui, te mando msg, se vc tiver o horário disponível eu subo aí. \nObrigado'
  const r = await turno({ msg, history: [{ role: 'assistant', content: conviteTxt }], state: {},
    ai: { intent: 'availability', reply: 'Bom dia, Pedro! Tudo bem por aqui, e você? Consigo te atender hoje sim!', updates: { date: hoje } },
    contexto: ctxCliente('Pedro Teste', { last_services: 'Corte de cabelo' }), vagas: { [hoje]: ['11:00', '14:00', '15:00', '16:00', '17:00', '18:00'] } })
  checar('190 "te mando msg" depois da saudação: combinado, sem oferta', /aguardo|é só me chamar|me chama/i.test(r.reply) && !/Consigo te atender|alguns horários|manh[ãa]|\d{2}:\d{2}/i.test(r.reply) && !r.chamadas.some((x: any) => x.alvo === 'create_public_booking_v15'), r.reply)
}
// 191. v29.410.0 — caso Marcio (12/12/2026, 13h32): reserva paga no site com um dígito errado no telefone.
{
  const msg = 'Boa tarde só pra confirmar hoje tenho corte e sombrancelha pra fazer às 14:30'
  const ai = { intent: 'book', reply: 'Vou ver.', updates: { date: hoje, time: '14:30', services: ['Corte de cabelo', 'Sobrancelha Masculina'] } }
  const base = { msg, ai, contexto: ctxCliente('Marcio Teste'), vagas: { [dia1]: ['14:00', '15:45'] } }
  const semVenda = (r: any) => !/lista de espera|agenda já está cheia|15:45/.test(r.reply) && !r.chamadas.some((x: any) => x.alvo === 'create_public_booking_v15')
  const r1 = await turno({ ...base, parecida: { id: 'b191', booking_date: hoje, start_time: '14:20:00', service_name: 'Sobrancelha Masculina + Corte de cabelo', status: 'confirmed', customer_name: 'marcio', telefone_antigo: '11900000007' } })
  checar('191a reserva com telefone quase igual: confirma o horário', /14:20/.test(r1.reply) && semVenda(r1) && !r1.handoff, r1.reply)
  const r2 = await turno(base)
  checar('191b nada achado: Juliano confere, sem oferecer vaga', /não localizei esse horário/i.test(r2.reply) && r2.handoff === true && semVenda(r2), r2.reply)
  const r3 = await turno({ ...base, futuros: [{ id: 'b191', booking_date: hoje, start_time: '23:50:00', service_name: 'Corte de cabelo', status: 'confirmed' }] })
  checar('191c com reserva no número dele: confirma a hora certa', /23:50/.test(r3.reply) && semVenda(r3), r3.reply)
}
// 192. v29.412.0 — caso Bruno (12/12/2026, 16h47): horário das 15h15 já começado e não concluído. "Oi" ouviu "Até já!" e
// "Tem como remarcar?" ouviu "Não encontrei agendamento futuro neste número".
{
  const emAndamento = [{ id: 'b192', booking_date: hoje, start_time: '00:00:00', service_name: 'Corte + Barba Express', status: 'confirmed' }]
  const hist = [{ role: 'assistant', content: 'Olá, Bruno. Seu horário na Barbearia do Ju é hoje às 15:15.\n\nAté já.' }]
  const r = await turno({ msg: 'Oi', state: { completed: true }, history: hist, ai: { intent: 'other', reply: 'Oi. Até já!', updates: {} }, contexto: ctxCliente('Bruno Teste'), emAndamento })
  checar('192a "Oi" depois da hora: Juliano avisado, sem "Até já"', /00:00/.test(r.reply) && /Juliano/.test(r.reply) && !/até já/i.test(r.reply) && r.handoff === true, r.reply)
  const r2 = await turno({ msg: 'Tem como remarcar?', state: { completed: true }, history: hist, ai: { intent: 'reschedule', reply: 'Claro.', updates: {} }, contexto: ctxCliente('Bruno Teste'), emAndamento })
  checar('192b remarcar horário que já começou: reconhece a reserva e pergunta hoje ou outro dia', /ainda para hoje ou prefere outro dia/.test(r2.reply) && !/não encontrei/i.test(r2.reply) && r2.handoff === true, r2.reply)
  // v29.420.0 — caso Vytor (15/12/2026): "Tem amanhã às 17:20?" depois da pergunta ouvia a mesma pergunta de novo.
  const hist2 = [...hist, { role: 'user', content: 'Tem como remarcar?' }, { role: 'assistant', content: r2.reply }]
  const r3 = await turno({ msg: 'Tem amanhã às 17:20?', state: { completed: true }, history: hist2, ai: { intent: 'reschedule', reply: 'Claro.', updates: {} }, contexto: ctxCliente('Vytor Teste'), emAndamento })
  checar('192c pedido depois da pergunta: anota e não repete', /Anotado/.test(r3.reply) && !/ainda para hoje ou prefere outro dia/.test(r3.reply) && r3.handoff === true, r3.reply)
}
// 193. v29.417.0 — caso Vitor (14/12/2026, 13h14): o dia era todo do Dwight e ele quis o Juliano; no meio da remarcação
// respondeu "vou deixar por enquanto… marco logo logo" e ouviu "14:00 não está disponível hoje, mas consigo 14:15…" —
// o horário dele mesmo, e oferta depois de ele desistir. Desistir sem data nova libera o horário e para.
{
  const futuros = [{ id: 'b193', booking_date: hoje, start_time: '23:50:00', service_name: 'Corte de cabelo', status: 'confirmed', duration_minutes: 40 }]
  const msg = 'Eu trabalho aqui do lado\nEntão vou deixar por enquanto\nPasso toda hr ai do lado\nAi marco logo logo\nMuito obrigado pela atenção\nE me desculpe'
  const r = await turno({ msg, state: { pending_reschedule_booking_id: 'b193', date: hoje, time: '23:50' }, history: [{ role: 'assistant', content: 'Imagina, sem problema. Vamos remarcar seu agendamento de hoje às 23:50 (Corte de cabelo). Para qual dia e horário você quer mudar?' }],
    ai: { intent: 'reschedule', reply: 'Imagina, sem problema.', updates: {} }, contexto: ctxCliente('Vitor Teste'), futuros, vagas: { [hoje]: ['23:55'] } })
  checar("193 vou deixar por enquanto: libera e para", !/não está disponível|consigo te atender|23:55/.test(r.reply) && !r.state?.pending_reschedule_booking_id, r.reply)
}
// 194. v29.417.0 — caso Luis (15/12/2026, 09h11): remarcando "Corte de cabelo + Pigmentação Capilar (Tintura)", a
// confirmação saiu "…e o serviço para Pigmentação Capilar (Tintura)" — o corte sumia. Serviço que já está na reserva
// não é troca de serviço.
{
  const d18 = somar(hoje, 3), d17 = somar(hoje, 2)
  const futuros = [{ id: 'b194', booking_date: d18, start_time: '14:00:00', service_name: 'Corte de cabelo + Pigmentação Capilar (Tintura)', status: 'confirmed', duration_minutes: 85 }]
  const r = await turno({ msg: '11:30', state: { pending_reschedule_booking_id: 'b194', date: d17, services: ['Pigmentação Capilar (Tintura)'] }, history: [],
    ai: { intent: 'reschedule', reply: 'Ok', updates: { time: '11:30', services: ['Pigmentação Capilar (Tintura)'] } }, contexto: ctxCliente('Luis Teste'), futuros, vagas: { [d17]: ['11:30', '14:30'] } })
  checar('194 remarcar não tira o corte da reserva', /Confirmando/.test(r.reply) && !/e o serviço para/.test(r.reply), r.reply)
}
// 195. v29.417.0 — caso Claudio (12/12/2026, 09h55): áudio "você tem horário aí hoje? … trabalho até umas três e meia …
// eu fico esperando você me avisar" virou "Te coloquei na lista de espera de hoje" com 16:40 e 16:50 livres. "Me avisar"
// no fim de um pedido de horário é esperar a resposta, não lista de espera.
{
  const msg = '🎙️ Irmãozão, você tem horário aí hoje? Pra mim, cara, eu vou trabalhar até umas três horas, três e meia. Você acha que você consegue um horário pra eu cortar aí com você? Se você puder me ajudar, eu te agradeço. Eu fico esperando você me avisar.'
  const r = await turno({ msg, state: { services: ['Corte de cabelo'] }, history: [], ai: { intent: 'availability', reply: 'Bom dia, Claudio!', updates: { date: hoje, services: ['Corte de cabelo'] } },
    contexto: ctxCliente('Claudio Teste'), vagas: { [hoje]: ['23:00', '23:20'] } })
  checar('195 pedido de horário com "me avisar" no fim oferece horário, sem lista de espera', !/lista de espera/i.test(r.reply) && !r.saidas?.some?.((x: any) => /join-waitlist/.test(x.url)), r.reply)
}
// 196. v29.418.0 — MEI encerrada (15/12/2026): o PagBank sai do CNPJ e a chave do celular (era do PagBank) deixa de
// existir. Pedido da "chave do celular" recebe a única chave, a de e-mail (PicPay), sem o número.
{
  const fut = [{ id: 'bc', booking_date: dia1, start_time: '10:00:00', service_name: 'Corte de cabelo', service_price: 50, status: 'confirmed' }]
  const r = await turno({ msg: 'me passa a chave pix do celular', state: { completed: true, name: 'Celso Teste' },
    ai: { intent: 'other', reply: 'Chave do celular: 11967073038', updates: {} }, contexto: ctxCliente('Celso Teste'), futuros: fut })
  checar('196 "chave do celular" recebe só a chave de e-mail', /contato@barbeariadoju\.com\.br/.test(r.reply) && !/11967073038|96707-3038/.test(r.reply) && /PicPay/.test(r.reply), r.reply)
}
// 197. v29.421.0 — caso Bsg (16/12/2026, 10h56): "barba e cabelo (raspar) hoje?" somou Corte + Barba Express e Raspar
// a cabeça (105 min) → "hoje a agenda já está cheia" com 4 vagas de 65 min; e depois trocou por Corte + Barba Express
// (R$ 80). Raspar é o corte pedido: fica o combo Raspar a cabeça + Barba Express, e a vaga de hoje aparece.
{
  const r = await turno({ msg: 'Bom dia! Tudo bem?\nVocês tem horário para barba e cabelo (raspar) hoje?', state: { name: 'Bsg Teste', upsell_offer_done: true },
    ai: { intent: 'availability', reply: 'Vou ver.', updates: { services: ['Corte + Barba Express', 'Raspar a cabeça'], date: hoje } }, contexto: ctxCliente('Bsg Teste'),
    vagasPorDuracao: (min: number) => (min <= 70 ? ['23:50'] : []) })
  checar('197a raspar + barba vira o combo Raspar a cabeça + Barba Express', (r.state?.services || []).join() === 'Raspar a cabeça + Barba Express', { reply: r.reply, services: r.state?.services })
  checar('197b com vaga de 65 min não diz "agenda cheia"', !/agenda já está cheia/.test(r.reply) && !/já inclui o que Raspar/.test(r.reply), r.reply)
}
// 198. v29.424.0 — caso João (17/12/2026, 08h00): "Como vai demorar, que hrs a barbearia fecha? Pra mim teria que ser dps
// das 18h" virou "Hoje às 18:00 já está ocupado" — "dps" não contava como "depois".
{
  const r = await turno({ msg: 'Pra mim teria que ser dps das 18h', state: { name: 'Joao Teste', services: ['Corte de cabelo'], date: amanha, upsell_offer_done: true },
    history: [{ role: 'assistant', content: 'Amanhã tenho 08:30, 14:10, 16:30 ou 19:45. Qual fica melhor?' }],
    ai: { intent: 'availability', reply: 'Vou ver.', updates: { date: amanha, time: '18:00' } }, contexto: ctxCliente('Joao Teste'), vagas: { [amanha]: ['08:30', '14:10', '16:30', '18:25', '19:45'] } })
  console.log('   198:', r.reply)
  checar('198 "dps das 18h" é depois das 18, não "18:00 ocupado"', !/18:00 já está ocupado/.test(r.reply) && /18:25/.test(r.reply), r.reply)
}
// 199. v29.424.0 — caso Kawã (16/12/2026, 10h33): "quanto que fica pra matizar o cabelo?" ouviu a Tintura (R$ 50).
{
  const r = await turno({ msg: '🎙️ Oi Ju, tudo bem? Quanto que fica pra matizar o cabelo?', state: { name: 'Kawa Teste' }, history: [],
    ai: { intent: 'other', reply: 'Não temos matização. Se for a Pigmentação Capilar (Tintura), o valor é R$ 50,00.', updates: { services: ['Pigmentação Capilar (Tintura)'] } }, contexto: ctxCliente('Kawa Teste') })
  console.log('   199:', r.reply)
  checar('199 matização vai pro Juliano, sem oferecer tintura', /Juliano/.test(r.reply) && !/Tintura|R\$ 50/.test(r.reply), r.reply)
}
// 200. v29.424.0 — caso Kelvin (16/12/2026, 15h57): "Tudo bem! Quais são os próximos dias e horários disponíveis pra
// corte?" ouviu "Tudo bem por aqui, e você?" pela segunda vez.
{
  const r = await turno({ msg: 'Tudo bem! Quais são os próximos dias e horários disponíveis pra corte?', state: { name: 'Kelvin Teste' },
    history: [{ role: 'user', content: 'Boa tarde! Tudo bem?' }, { role: 'assistant', content: 'Boa tarde, Kelvin! Tudo bem por aqui, e você? Como posso te ajudar hoje?' }],
    ai: { intent: 'availability', reply: 'Tenho vaga amanhã.', updates: { services: ['Corte de cabelo'] } }, contexto: ctxCliente('Kelvin Teste'), vagas: { [amanha]: ['10:00', '11:00'] } })
  console.log('   200:', r.reply)
  checar('200 não repete "tudo bem por aqui, e você?"', !/e você\?/.test(r.reply), r.reply)
}

// 201. v29.426.0 — caso Juliano Prando (17/12/2026, 10h44): com horário na quarta 23/12, pediu "Tem vaga hoje", ouviu
//      "quer que eu cancele, mude ou mantenha os dois?" e respondeu "Quero marcar hoje tambem" + "17-12". O "também" não
//      era lido como "manter os dois", a JuIA repetiu a pergunta igualzinha e o anti-papagaio calou: 2 min de vácuo até o
//      Juliano assumir na mão.
{
  const r = await turno({ msg: 'Quero marcar hoje tambem\n17-12', state: { date: hoje, services: ['Corte de cabelo'], name: 'Juliano Teste', pending_conflict_choice: true, pending_cancel_booking_id: 'b23' },
    ai: { intent: 'availability', reply: 'Vou ver.', updates: { date: hoje } }, contexto: ctxCliente('Juliano Teste'),
    futuros: [{ id: 'b23', booking_date: somar(hoje, 6), start_time: '08:30:00', service_name: 'Barba na navalha com toalha quente', status: 'confirmed' }], vagas: { [hoje]: ['14:50', '16:30'] } })
  console.log('   201:', r.reply)
  checar('201 "marcar hoje também" = manter os dois, mostra os horários de hoje', !/Antes de continuar|Só pra eu não errar/.test(r.reply) && /14:50/.test(r.reply), r.reply)
}
// 202. v29.428.0 — caso Marcelo (18/12/2026, 08h32): horário amanhã 08:30, "teria algum horario hoje?" ouviu três vezes "quer
//      que eu cancele, mude ou mantenha os dois?" apesar de "mantenha os 2" e "mude". Agora: mostra os horários primeiro,
//      pergunta só quando ele escolhe a hora, e entende as duas respostas.
{
  const futuros = [{ id: 'b202', booking_date: somar(dia1, 1), start_time: '08:30:00', service_name: 'Corte de cabelo', status: 'confirmed', duration_minutes: 40 }]
  const vagas = { [dia1]: ['12:00', '15:40', '16:30', '16:45'] }
  const base = { contexto: ctxCliente('Marcelo Teste', { last_services: 'Corte de cabelo' }), futuros, vagas }
  const dia = { intent: 'availability', reply: 'Vou ver.', updates: { date: dia1, services: ['Corte de cabelo'] } }
  const r1 = await turno({ ...base, msg: 'teria algum horario na ' + ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'][new Date(dia1 + 'T12:00:00Z').getUTCDay()] + '?', ai: dia })
  checar('202a quer saber se tem horário: mostra, sem perguntar do outro', !/Antes de continuar|mude esse/.test(r1.reply) && /\d\d:\d\d|prefere/.test(r1.reply), r1.reply)
  const r2 = await turno({ ...base, msg: 'fim a tarde', state: r1.state, ai: { intent: 'availability', reply: 'Vou ver.', updates: {} } })
  checar('202b "fim a tarde" = a partir das 16h', /16:30/.test(r2.reply) && !/12:00|15:40|Antes de continuar/.test(r2.reply), r2.reply)
  const r3 = await turno({ ...base, msg: '16:45', state: r2.state, ai: { intent: 'book', reply: 'Vou ver.', updates: { time: '16:45' } } })
  checar('202c escolheu a hora: agora sim pergunta, sem reservar', /você já tem um agendamento/.test(r3.reply) && !reservou(r3), r3.reply)
  const r4 = await turno({ ...base, msg: 'mude', state: r3.state, ai: { intent: 'other', reply: 'Certo.', updates: {} } })
  checar('202d "mude" remarca pro horário escolhido', !/você já tem um agendamento|Só pra eu não errar/.test(r4.reply) && /16:45/.test(r4.reply) && !reservou(r4) && !cancelou(r4), r4.reply)
  const r5 = await turno({ ...base, msg: 'mantenha os 2', state: r3.state, ai: { intent: 'other', reply: 'Certo.', updates: {} } })
  checar('202e "mantenha os 2" reserva o novo e mantém o antigo', !/você já tem um agendamento|Só pra eu não errar/.test(r5.reply) && !cancelou(r5) && /16:45/.test(r5.reply), r5.reply)
  const r6 = await turno({ ...base, msg: 'não precisa mudar', state: r3.state, ai: { intent: 'other', reply: 'Certo.', updates: {} } })
  checar('202f "não precisa mudar" não remarca', !r6.chamadas.some((x: any) => x.alvo === 'phone_reschedule_booking') && !cancelou(r6), r6.reply)
  console.log('   202:', [r1, r2, r3, r4, r5, r6].map((r) => r.reply).join('\n        '))
}
// 203. v29.428.0 — ideia do Juliano (18/12/2026): "bom dia" solto leva o link da agenda ou seguir por aqui.
{
  const ai = { intent: 'other', reply: 'Como posso ajudar?', updates: {} }
  const r = await turno({ msg: 'Bom dia', ai, contexto: ctxCliente('Ana Teste') })
  checar('203a saudação solta leva o link e a opção de seguir', /\/agendar\/\?utm_source=whatsapp&utm_medium=saudacao/.test(r.reply) && /por aqui mesmo/.test(r.reply) && /^(Bom dia|Boa tarde|Boa noite), Ana!/.test(r.reply), r.reply)
  const r2 = await turno({ msg: 'Bom dia, tudo bem?', ai, contexto: ctxCliente('Ana Teste') })
  checar('203b "tudo bem?" responde e leva o link', /Tudo bem por aqui, e você\?/.test(r2.reply) && /\/agendar\//.test(r2.reply), r2.reply)
  const r3 = await turno({ msg: 'Bom dia', ai, contexto: ctxCliente('Ana Teste'), futuros: [{ id: 'x', booking_date: dia1, start_time: '10:00:00', service_name: 'Corte de cabelo', status: 'confirmed' }] })
  checar('203c quem já tem horário não recebe o link', !/\/agendar\//.test(r3.reply), r3.reply)
  const r4 = await turno({ msg: 'Bom dia', ai, contexto: ctxCliente('Ana Teste'), history: [{ role: 'assistant', content: r.reply }] })
  checar('203d não repete o link em seguida', !/\/agendar\//.test(r4.reply), r4.reply)
  const r5 = await turno({ msg: 'Oii\nAmigo\nBlz', ai, nomeWhats: 'PedroParca12' })
  checar('203e apelido com número não vira nome', !/Pedro/i.test(r5.reply), r5.reply)
  console.log('   203:', r.reply, '\n       ', r5.reply)
}
// 204. v29.428.0 — caso Pedro (18/12/2026, 09h22): "Até que dia você vai estar trabalhando?" ouviu a pergunta de período.
{
  const r = await turno({ msg: 'Até que dia você vai estar trabalhando?', state: { date: hoje, services: ['Corte de cabelo'] }, ai: { intent: 'availability', reply: 'Consigo te atender hoje sim!', updates: { date: hoje } }, contexto: ctxCliente('Pedro Teste'), vagas: { [hoje]: ['23:00', '23:30'] }, fechados: [dia2] })
  checar('204 responde até que dia atende, com o dia fechado', /atendendo normalmente/.test(r.reply) && /não abrimos/.test(r.reply) && !/Consigo te atender/.test(r.reply), r.reply)
  console.log('   204:', r.reply)
}
// 205. v29.428.0 — esposa do Magno (17/12/2026, 21h29) e caso Gabriel (17/12/2026, 17h08, botox).
{
  const r = await turno({ msg: 'Ola\nClaudia aqui\nSou esposa do Magno qual o horário dele aí amanhã', ai: { intent: 'availability', reply: 'Vou ver.', updates: { date: amanha } }, vagas: { [amanha]: ['10:00', '11:00'] } })
  checar('205a horário de outra pessoa: Juliano confere', r.handoff === true && /Juliano/.test(r.reply) && !/Consigo te atender/.test(r.reply), r.reply)
  const r2 = await turno({ msg: 'Gostaria de saber se você realiza botox para o cabelo', ai: { intent: 'faq', reply: 'Não trabalhamos com botox.', updates: {} }, contexto: ctxCliente('Gabriel Teste') })
  checar('205b botox: oferece o relaxamento', /Alisamento/.test(r2.reply) && /R\$ 70/.test(r2.reply), r2.reply)
}
// 206. v29.428.0 — caso Azrael (17/12/2026, 14h36): pezinho "agr", com encontro às "15e30".
{
  const st = { date: dia1, services: ['Pezinho (acabamento)'], servicos_escolhidos: ['Pezinho (acabamento)'], name: 'Azrael Teste' }
  const r = await turno({ msg: 'Precisaria pra agr msm', state: { ...st, date: hoje }, ai: { intent: 'availability', reply: 'Vou ver.', updates: { date: hoje } }, contexto: ctxCliente('Azrael Teste'), vagas: { [hoje]: ['23:40', '23:50'] } })
  checar('206a "agr msm" recebe o primeiro horário, sem pergunta de período', /23:40/.test(r.reply) && !/Você prefere/.test(r.reply), r.reply)
  const r2 = await turno({ msg: 'Antes da 15e30 vcs não tem né ?', state: st, ai: { intent: 'availability', reply: 'Vou ver.', updates: {} }, contexto: ctxCliente('Azrael Teste'), vagas: { [dia1]: ['15:30', '16:15'], [dia2]: ['10:00'] } })
  checar('206b teto "15e30" lido: não oferece 16:15', !/16:15|15:30\?/.test(r2.reply), r2.reply)
  console.log('   206:', r.reply, '\n       ', r2.reply)
}
// 207. v29.430.0 — caso Thomas (18/12/2026, 10h39): texto pronto do site leva o link primeiro e segue com a JuIA.
{
  const site = 'Olá, vim pelo site da Barbearia do Ju e quero falar com o barbeiro.\n\n[#bctwzo2a]'
  const ai = { intent: 'handoff', reply: 'Vou avisar o Juliano.', updates: {}, handoff: true }
  const r = await turno({ msg: site, ai })
  checar('207a texto do site: mesma saudação com o link, sem chamar o Juliano', /\/agendar\/\?utm_source=whatsapp&utm_medium=mensagem-site/.test(r.reply) && /seguimos por aqui mesmo/.test(r.reply) && !/Juliano/.test(r.reply) && !r.handoff && /^(Bom dia|Boa tarde|Boa noite)/.test(r.reply), r.reply)
  const r2 = await turno({ msg: 'Olá! Vim pelo site da Barbearia do Ju.\n\n[#ctzky4ki]', ai: { intent: 'other', reply: 'Como posso ajudar?', updates: {} } })
  checar('207b a outra frase do site também', /mensagem-site/.test(r2.reply) && !r2.handoff, r2.reply)
  const r3 = await turno({ msg: site + '\nTem horário amanhã de manhã para corte?', ai: { intent: 'availability', reply: 'Vou ver.', updates: { date: dia1, period: 'morning', services: ['Corte de cabelo'] } }, vagas: { [dia1]: ['09:10', '10:00'] } })
  checar('207c com pedido junto: responde o pedido, sem chamar o Juliano', !/vou avisar o Juliano/i.test(r3.reply) && !r3.handoff, r3.reply)
  const r4 = await turno({ msg: 'quero falar com o barbeiro', ai })
  checar('207d pedido escrito pela pessoa continua indo pro Juliano', r4.handoff === true && /Juliano/.test(r4.reply), r4.reply)
  const r5 = await turno({ msg: site, ai, contexto: ctxCliente('Ana Teste'), futuros: [{ id: 'x', booking_date: dia1, start_time: '10:00:00', service_name: 'Corte de cabelo', status: 'confirmed' }] })
  checar('207e quem já tem horário ouve o horário dele', /10:00/.test(r5.reply) && !/agendar\//.test(r5.reply) && !r5.handoff, r5.reply)
  const r6 = await turno({ msg: 'Gostaria de marcar um horário pra hj ou amanhã de manhã', state: r.state, history: [{ role: 'assistant', content: r.reply }], ai: { intent: 'availability', reply: 'Vou ver.', updates: { date: hoje, period: 'morning' } }, vagas: { [hoje]: ['23:30', '23:45'], [amanha]: ['09:10', '10:00'] } })
  checar('207f a conversa segue com horários', !r6.handoff && !/vou avisar/i.test(r6.reply), r6.reply)
  console.log('   207:', [r, r2, r3, r4, r5, r6].map((x) => x.reply).join('\n        --- '))
}
// 208. v29.433.0 — caso Carlos (21/12/2026, 20h40): o 10:45 foi OFERECIDO para corte (buraco de 40 min); ele pediu
// raspar + barba e, ao repetir "10:45", ouviu "acabou de ser reservado por outro cliente". Ninguém tinha reservado:
// o buraco só não cabia os dois serviços. A resposta tem que dizer isso, com as duas saídas.
{
  const vg = (min: number) => (min <= 45 ? ['10:45', '11:55'] : ['11:55'])
  const st = { date: amanha, services: ['Raspar a cabeça + Barba Express'], servicos_escolhidos: ['Raspar a cabeça + Barba Express'], name: 'Carlos Teste' }
  const hist = [{ role: 'assistant', content: 'Amanhã, no período da manhã, estes são todos os horários disponíveis: 10:45, 11:55. Qual você prefere?' }, { role: 'user', content: 'As 10:45' }]
  const base = { history: hist, ai: { intent: 'book', reply: 'Vou ver.', updates: { time: '10:45' } }, contexto: ctxCliente('Carlos Teste'), vagasPorDuracao: vg }
  const r = await turno({ msg: '10:45', state: st, ...base })
  checar('208a não diz que outro cliente reservou', !/reservado por outro|já está ocupado/i.test(r.reply) && !reservou(r), r.reply)
  checar('208b explica que o espaço cabe um serviço só e dá o horário dos dois', /cabe um serviço só/.test(r.reply) && /Raspar a cabeça/.test(r.reply) && /11:55/.test(r.reply), r.reply)
  const r2 = await turno({ msg: '10:45', state: { ...st, upsell_offer_done: true }, ...base, reservaErro: 'Horário indisponível' })
  checar('208c reserva recusada pelo banco: mesma explicação', /cabe um serviço só/.test(r2.reply) && !/reservado por outro/.test(r2.reply), r2.reply)
  const r3 = await turno({ msg: '2', state: r.state, history: [...hist, { role: 'assistant', content: r.reply }], ai: { intent: 'other', reply: 'Ok', updates: {} }, contexto: ctxCliente('Carlos Teste'), vagasPorDuracao: vg })
  const svc3 = r3.chamadas.find((x: any) => x.alvo === 'create_public_booking_v15')?.args
  checar('208d "2" reserva só o raspar às 10:45', svc3?.p_service_name === 'Raspar a cabeça' && svc3?.p_start_time === '10:45', svc3 || r3.reply)
  const r4 = await turno({ msg: '10:45', state: r.state, history: [...hist, { role: 'assistant', content: r.reply }], ai: { intent: 'book', reply: 'Vou ver.', updates: { time: '10:45' } }, contexto: ctxCliente('Carlos Teste'), vagasPorDuracao: vg })
  const svc4 = r4.chamadas.find((x: any) => x.alvo === 'create_public_booking_v15')?.args
  checar('208e "10:45" digitado depois da explicação reserva só o raspar', svc4?.p_service_name === 'Raspar a cabeça' && svc4?.p_start_time === '10:45', svc4 || r4.reply)
  const r5 = await turno({ msg: '1', state: r.state, history: [...hist, { role: 'assistant', content: r.reply }], ai: { intent: 'other', reply: 'Ok', updates: {} }, contexto: ctxCliente('Carlos Teste'), vagasPorDuracao: vg })
  const svc5 = r5.chamadas.find((x: any) => x.alvo === 'create_public_booking_v15')?.args
  checar('208f "1" reserva os dois às 11:55', svc5?.p_service_name === 'Raspar a cabeça + Barba Express' && svc5?.p_start_time === '11:55', svc5 || r5.reply)
  console.log('   208:', [r, r2, r3, r4, r5].map((x) => x.reply).join('\n        --- '))
}
// 209. v29.433.0 — caso Jesse (22/12/2026, 07h47): áudio "não vou conseguir hoje, tem como você desmarcar pra mim, por
// favor?", um horário só. Ouviu "é esse que você quer cancelar? Responda sim ou não" e o horário ficou preso até o
// Juliano cancelar na mão. Pedido educado com "?" também é pedido: cancela e confirma, sem oferta.
{
  const fut = [{ id: 'bj', booking_date: hoje, start_time: '10:45:00', service_name: 'Raspar a cabeça + Barba Express', status: 'confirmed' }]
  const msg = '🎙️ Fala Ju, bom dia, tudo bem meu amigo? Meu amigo, é o seguinte, apareceu um imprevisto, vou ter que ir antes pra outra cidade, cara. Não vou conseguir hoje, tem como você desmarcar pra mim, por favor? Peço desculpas aí. Tem um problema de família lá, vou agora'
  const r = await turno({ msg, ai: { intent: 'cancel', reply: 'Quer cancelar?', updates: {} }, contexto: ctxCliente('Jesse Teste'), futuros: fut, cancelado: 'Raspar a cabeça + Barba Express', vagas: { [amanha]: ['09:00'] } })
  checar('209a cancela direto, sem sim/não', cancelou(r) && !/sim ou não/i.test(r.reply), r.reply)
  checar('209b confirma curto, sem oferecer horário', /cancelei/i.test(r.reply) && !/Quer já deixar outro/i.test(r.reply), r.reply)
  const r2 = await turno({ msg: 'Tem como desmarcar? qual a regra, tem multa?', ai: { intent: 'cancel', reply: 'Quer cancelar?', updates: {} }, contexto: ctxCliente('Jesse Teste'), futuros: fut })
  checar('209c dúvida sobre regra de cancelamento não cancela sozinho', !cancelou(r2), r2.reply)
  console.log('   209:', r.reply, '\n       ', r2.reply)
}
// 210. v29.433.0 — caso Vitor (22/12/2026, 08h49-08h54): reservou "Raspar a cabeça" num buraco de 40 min e depois
// pediu raspar + cavanhaque + pigmentação. A JuIA perguntou "qual serviço no lugar?", trocou para SÓ a pigmentação
// (perdeu o raspar), disse que "tirou a pigmentação pra não pagar em dobro" e acabou chamando o Juliano.
{
  const fut = [{ id: 'bv', booking_date: hoje, start_time: '10:45:00', end_time: '11:25:00', service_name: 'Raspar a cabeça', status: 'confirmed', duration_minutes: 40 }]
  const vg = (min: number) => (min <= 45 ? ['10:45', '12:45', '15:00'] : ['12:45', '15:00'])
  const msg = '🎙️ Então, eu quero raspar, fazer a barba, que é o cavanhaque, e a pigmentação.'
  const r = await turno({ msg, state: { name: 'Vitor Teste', completed: true }, ai: { intent: 'change_service', reply: 'Vamos trocar.', updates: { services: ['Raspar a cabeça', 'Barba Express', 'Pigmentação de Barba'] } }, contexto: ctxCliente('Vitor Teste'), futuros: fut, vagasPorDuracao: vg, vagas: { [hoje]: ['12:45', '15:00'] } })
  checar('210a não diz que a pigmentação é barba em dobro', !/pagar em dobro/.test(r.reply), r.reply)
  checar('210b não pergunta "qual serviço no lugar" quando ele já disse os três', !/no lugar\?/.test(r.reply), r.reply)
  const r2 = await turno({ msg: 'Sim', state: r.state, history: [{ role: 'assistant', content: r.reply }], ai: { intent: 'other', reply: 'Ok', updates: {} }, contexto: ctxCliente('Vitor Teste'), futuros: fut, vagasPorDuracao: vg, vagas: { [hoje]: ['12:45', '15:00'] }, rpcFalha: 'phone_change_booking_service' } as any)
  checar('210c não cabe: explica o espaço de um serviço e oferece o horário em que cabe', /cabe um serviço só/.test(r2.reply) && /12:45/.test(r2.reply) && !r2.handoff, r2.reply)
  console.log('   210:', r.reply, '\n        ---', r2.reply)
}
// 211. v29.433.0 — caso Carlos (21/12/2026, 20h38-20h43) e caso Caio (18/12, 14h07): "vou ver aqui e te aviso", "Então
// deixe", "Ok" e "Eu vejo amanhã cedo e falo com você" receberam a MESMA lista de horários, três vezes. Quem adia ou
// dispensa ouve "combinado", sem lista.
{
  const vg = (min: number) => (min <= 45 ? ['10:45', '11:55'] : ['11:55'])
  const st = { date: amanha, period: 'morning', services: ['Raspar a cabeça + Barba Express'], name: 'Carlos Teste', pending_fit_choice: { time: '10:45', added: 'Barba Express', alt: '11:55', semOutroHorario: false } }
  const ofertaFit = 'Amanhã às 10:45, o espaço livre na agenda cabe um serviço só: Raspar a cabeça. Duas opções:\n*1* — Raspar a cabeça + Barba Express às 11:55\n*2* — Só Raspar a cabeça às 10:45'
  const ai = { intent: 'availability', reply: 'Vou ver.', updates: { date: amanha, period: 'morning' } }
  const r = await turno({ msg: 'Tendi vou ver aqui e te aviso', state: st, history: [{ role: 'assistant', content: ofertaFit }], ai, contexto: ctxCliente('Carlos Teste'), vagasPorDuracao: vg })
  checar('211a "vou ver aqui e te aviso" não repete a lista', !/11:55/.test(r.reply) && !reservou(r), r.reply)
  const lista = 'Amanhã, no período da manhã, estes são todos os horários disponíveis para aproximadamente 65 minutos: 11:55. Qual você prefere?'
  const r2 = await turno({ msg: 'Ok', state: { date: amanha, period: 'morning', services: ['Raspar a cabeça + Barba Express'], name: 'Carlos Teste' }, history: [{ role: 'assistant', content: 'Entendi. Vou ver com o Juliano se dá para te encaixar amanhã às 10:45; se der, te respondo por aqui.' }], ai, contexto: ctxCliente('Carlos Teste'), vagasPorDuracao: vg })
  checar('211b "Ok" depois do "vou ver com o Juliano" não repete a lista', !/11:55/.test(r2.reply), r2.reply)
  const r3 = await turno({ msg: 'Eu vejo amanhã cedo e falo com você, pois não sei como vai ser meu dia amanhã', state: { date: amanha, services: ['Corte de cabelo'], name: 'Caio Teste' }, history: [{ role: 'assistant', content: 'Amanhã, estes são os horários disponíveis: 08:00, 08:35, 16:15. Qual você prefere?' }], ai: { intent: 'availability', reply: 'Vou ver.', updates: { date: amanha, period: 'morning' } }, contexto: ctxCliente('Caio Teste'), vagas: { [amanha]: ['08:00', '08:35'] } })
  checar('211c "eu vejo amanhã cedo e falo com você" não repete a lista', !/08:00|08:35/.test(r3.reply), r3.reply)
  console.log('   211:', [r, r2, r3].map((x) => x.reply).join('\n        --- '))
  void lista
}
// 212. v29.434.0 — caso Frei (22/12/2026, 10h01): marcado às 19h30 com o Dwight, "Não o conheço, vc estará qual
// horário?" ouviu uma lista de horários livres como se não tivesse reserva. Lembra a reserva e oferece MOVER.
{
  const D = '2027-01-06' // quarta: até 16h30 é o Juliano
  const fut = [{ id: 'bf', booking_date: D, start_time: '19:30:00', duration_minutes: 50, service_name: 'Corte de cabelo + Sobrancelha Masculina', service_price: 70, status: 'confirmed' }]
  const base = { contexto: ctxCliente('Frei Teste'), futuros: fut, vagas: { [D]: ['14:40', '14:45', '19:30'] } }
  const r = await turno({ msg: 'Olá Ju \nNão o conheço , vc estará qual horário ?', ai: { intent: 'availability', reply: 'Vou ver.', updates: {} }, ...base })
  checar('212a lembra a reserva com o Dwight e oferece mover para o horário do Juliano', /19:30/.test(r.reply) && /Dwight/.test(r.reply) && /14:40/.test(r.reply) && /sim ou não/i.test(r.reply) && r.state?.pending_swap_move?.time === '14:40', r.reply)
  const r2 = await turno({ msg: 'Sim', state: r.state, history: [{ role: 'assistant', content: r.reply }], ai: { intent: 'other', reply: 'Ok', updates: {} }, ...base })
  const mov = r2.chamadas.find((x: any) => x.alvo === 'phone_reschedule_booking')?.args
  checar('212b "Sim" move a reserva para 14:40 sem trocar o serviço', mov?.p_new_start_time === '14:40' && !r2.chamadas.some((x: any) => x.alvo === 'phone_change_booking_service') && /14:40/.test(r2.reply) && /Juliano/.test(r2.reply), mov || r2.reply)
  const r3 = await turno({ msg: 'Não', state: r.state, history: [{ role: 'assistant', content: r.reply }], ai: { intent: 'other', reply: 'Ok', updates: {} }, ...base })
  checar('212c "Não" mantém como estava', !r3.chamadas.some((x: any) => x.alvo === 'phone_reschedule_booking') && /19:30/.test(r3.reply), r3.reply)
  console.log('   212:', [r, r2, r3].map((x) => x.reply).join('\n        --- '))
}
// 213. v29.434.0 — caso Emerson (22/12/2026, 09h53-09h56), marcado para terça 29/12: "O meu pra pra terça feira que
// vem" e "Já marquei" ouviram listas de horários de hoje.
{
  const fut = [{ id: 'be', booking_date: '2027-01-05', start_time: '15:00:00', duration_minutes: 40, service_name: 'Corte de cabelo', status: 'confirmed' }]
  const ai = { intent: 'availability', reply: 'Vou ver.', updates: { date: hoje } }
  const r = await turno({ msg: 'Já marquei', ai, contexto: ctxCliente('Emerson Teste'), futuros: fut, vagas: { [hoje]: ['12:05', '12:15'] } })
  checar('213a "Já marquei" confirma a reserva, sem lista de hoje', /está marcado/.test(r.reply) && /15:00/.test(r.reply) && !/12:05/.test(r.reply), r.reply)
  const r2 = await turno({ msg: 'O meu pra pra terça feira que vem', ai, contexto: ctxCliente('Emerson Teste'), futuros: fut, vagas: { [hoje]: ['12:05', '12:15'] } })
  checar('213b "o meu é pra terça que vem" confirma a reserva', /está marcado/.test(r2.reply) && /15:00/.test(r2.reply) && !/12:05/.test(r2.reply), r2.reply)
  const r3 = await turno({ msg: 'Quero marcar um corte pra hoje', ai: { intent: 'availability', reply: 'Vou ver.', updates: { date: hoje, services: ['Corte de cabelo'] } }, contexto: ctxCliente('Emerson Teste'), futuros: fut, vagas: { [hoje]: ['12:05', '12:15'] } })
  checar('213c pedido de horário novo continua com a lista', /12:05/.test(r3.reply), r3.reply)
  console.log('   213:', [r, r2, r3].map((x) => x.reply).join('\n        --- '))
}
// 214. v29.434.0 — caso Renato (20/12/2026, 06h23-06h26): "agendei pra um às 16 e gostaria de agendar para o outro em
// seguida" (segundo filho) ouviu três vezes "prefere à tarde ou no final do dia?". Inclui o segundo corte na reserva.
{
  const D = '2027-01-06'
  const fut = [{ id: 'br', booking_date: D, start_time: '16:30:00', duration_minutes: 40, service_name: 'Corte de cabelo', service_price: 50, status: 'confirmed' }]
  const ai = { intent: 'availability', reply: 'Vou ver.', updates: { date: D, services: ['Corte de cabelo infantil'] } }
  const base = { contexto: ctxCliente('Renato Teste'), futuros: fut, vagas: { [D]: ['14:00', '17:15'] } }
  const r = await turno({ msg: 'Não consigo add\nO correr para meu segundo filho\nAgendei pra um às 16 e gostaria de agendar para o outro em seguida', ai, ...base })
  checar('214a propõe incluir o segundo corte logo em seguida, na mesma reserva', /Corte de cabelo \+ Corte de cabelo infantil/.test(r.reply) && /sim ou não/i.test(r.reply) && !/à tarde ou no final/.test(r.reply), r.reply)
  const r2 = await turno({ msg: 'Pode ser na sequência, por gentileza', history: [{ role: 'user', content: 'O correr para meu segundo filho' }, { role: 'assistant', content: 'Você prefere à tarde ou no final do dia?' }], ai, ...base })
  checar('214b "pode ser na sequência" com o segundo filho dito antes: mesma proposta', /Corte de cabelo \+ Corte de cabelo infantil/.test(r2.reply), r2.reply)
  const r3 = await turno({ msg: 'Sim', state: r.state, history: [{ role: 'assistant', content: r.reply }], ai: { intent: 'other', reply: 'Ok', updates: {} }, ...base })
  const tr = r3.chamadas.find((x: any) => x.alvo === 'phone_change_booking_service')?.args
  checar('214c "Sim" grava os dois cortes na reserva', /Corte de cabelo \+ Corte de cabelo infantil/.test(String(tr?.p_service_name || '')), tr || r3.reply)
  console.log('   214:', [r, r2, r3].map((x) => x.reply).join('\n        --- '))
}
// 215. v29.435.0 — caso Lucas (21/12/2026, 14h02): "Marquei pelo link" depois de reservar no site ouviu a pergunta do período.
// E a confirmação da reserva não diz mais quem atende (pedido do Juliano, 22/12).
{
  const fut = [{ id: 'bl', booking_date: amanha, start_time: '08:45:00', duration_minutes: 80, service_name: 'Corte + Barba na navalha com toalha quente', status: 'confirmed' }]
  const r = await turno({ msg: 'Marquei pelo link', history: [{ role: 'assistant', content: 'Você prefere de manhã, à tarde ou no final do dia?' }], state: { date: amanha, services: ['Corte + Barba Express'] }, ai: { intent: 'availability', reply: 'Vou ver.', updates: {} }, contexto: ctxCliente('Lucas Teste'), futuros: fut, vagas: { [amanha]: ['10:00'] } })
  checar('215a "Marquei pelo link" confirma a reserva, sem pergunta de período', /está marcado/.test(r.reply) && /08:45/.test(r.reply) && !/manhã, à tarde/.test(r.reply), r.reply)
  console.log('   215:', r.reply)
}
// 216. v29.436.0 — cliente marcado como "agenda cheia" (pedido do Juliano, 22/12/2026).
{
  const base = { agendaCheia: true, bloqueado: true, contexto: ctxCliente('Cliente Teste'), vagas: { [amanha]: ['10:00', '14:00'] } }
  const cheia = (t: string) => /agenda está cheia/.test(t) && !/\d{1,2}:\d{2}|espera|Pix/.test(t)
  const r = await turno({ ...base, msg: 'Quero marcar 2 cortes para amanhã', ai: { intent: 'availability', reply: 'Vou ver.', updates: { date: amanha, services: ['Corte de cabelo'] } } })
  checar('216a pedido de horário: agenda cheia, sem oferta', cheia(r.reply), r.reply)
  const r2 = await turno({ ...base, msg: 'E na semana que vem, tem vaga?', ai: { intent: 'other', reply: 'Tenho sim.', updates: {} } })
  checar('216b insistência: mesma resposta', cheia(r2.reply), r2.reply)
  const r3 = await turno({ ...base, msg: 'Pode ser às 10:00', state: { name: 'Cliente Teste', phone: '5511900000001', services: ['Corte de cabelo'], date: amanha, upsell_offer_done: true }, ai: { intent: 'book', reply: 'Certo.', updates: { time: '10:00' } } })
  checar('216c escolheu horário: não reserva', cheia(r3.reply) && !r3.chamadas.some((x: any) => x.alvo === 'create_public_booking_v15'), r3.reply)
  const fut = [{ id: 'bc', booking_date: amanha, start_time: '18:10:00', duration_minutes: 40, service_name: 'Corte de cabelo', status: 'confirmed' }]
  const r4 = await turno({ ...base, msg: 'Já marquei', futuros: fut, ai: { intent: 'availability', reply: 'Vou ver.', updates: {} } })
  checar('216d com reserva futura, a reserva continua reconhecida', /18:10/.test(r4.reply), r4.reply)
  const r5 = await turno({ ...base, msg: 'Obrigado', ai: { intent: 'other', reply: 'Eu que agradeço.', updates: {} } })
  checar('216e agradecimento não ouve agenda cheia', !/agenda está cheia/.test(r5.reply), r5.reply)
  const r6 = await turno({ ...base, agendaCheia: false, bloqueado: false, msg: 'Quero marcar um corte para amanhã', ai: { intent: 'availability', reply: 'Vou ver.', updates: { date: amanha, services: ['Corte de cabelo'] } } })
  checar('216f os outros clientes seguem recebendo horário', !/agenda está cheia/.test(r6.reply), r6.reply)
  console.log('   216:', [r, r2, r3, r4, r5, r6].map((x) => x.reply).join('\n        --- '))
}
// 217. v29.437.0 — dúvida sobre a mudança de dia (áudio de 22/12/2026, 12h33): levou "Confirmado! Te esperamos amanhã".
{
  const n24 = Number(dia2.slice(8, 10))
  const fut = [{ id: 'bp', booking_date: dia1, start_time: '08:30:00', duration_minutes: 40, service_name: 'Barba na navalha com toalha quente', service_price: 50, status: 'confirmed' }]
  const msg = `Fiquei na dúvida aqui, cara, porque a gente ia colocar dia ${n24} e agora tá confirmando pra outro dia. Eu não sei se deu certo a mudança. Depois dá uma olhada e cê me fala.`
  const base = { contexto: ctxCliente('Prado Teste'), futuros: fut }
  const ai = { intent: 'other', reply: 'Confirmado!', updates: {} }
  const r = await turno({ ...base, msg, ai, vagas: { [dia2]: ['09:40', '11:45'] } })
  checar('217a diz que a mudança não foi feita e o horário que vale', /não foi feita/.test(r.reply) && /08:30/.test(r.reply) && /09:40/.test(r.reply), r.reply)
  checar('217a avisa o Juliano por push', r.saidas.some((s: any) => s.url.includes('send-push')), r.saidas)
  const r2 = await turno({ ...base, msg: 'Pode ser 9:40', state: r.state, history: [{ role: 'user', content: msg }, { role: 'assistant', content: r.reply }], ai: { intent: 'reschedule', reply: 'Ok', updates: { time: '09:40' } }, vagas: { [dia2]: ['09:40', '11:45'] } })
  checar('217b escolher o horário leva à mudança, sem reserva nova', /09:40/.test(r2.reply) && !reservou(r2) && !cancelou(r2), r2.reply)
  const r3 = await turno({ ...base, msg, ai, vagas: {} })
  checar('217c dia citado sem vaga: chama o Juliano', r3.handoff === true && /08:30/.test(r3.reply), r3.reply)
  console.log('   217:', [r, r2, r3].map((x) => x.reply).join('\n        --- '))
}
// 218. v29.437.0 — caso Vinícius (22/12/2026, 16h30): marcado hoje às 18:50, "será que tem algum horário vago antes?" levou
// três perguntas e "Hoje não tenho mais vaga… amanhã".
{
  const fut = [{ id: 'bv', booking_date: hoje, start_time: '23:50:00', duration_minutes: 40, service_name: 'Corte de cabelo', service_price: 50, status: 'confirmed' }]
  const base = { contexto: ctxCliente('Vinicius Teste'), futuros: fut, ai: { intent: 'availability', reply: 'Vou ver.', updates: {} } }
  const msg = 'Tarde, será que tem algum horário vago antes?'
  const r = await turno({ ...base, msg, vagas: {} })
  checar('218a sem vaga antes: diz isso e garante o horário dele', /todos ocupados/.test(r.reply) && /23:50 continua garantido/.test(r.reply) && !/amanhã/.test(r.reply), r.reply)
  const r2 = await turno({ ...base, msg, vagas: { [hoje]: ['23:30', '23:55'] } })
  checar('218b uma vaga antes: propõe mover', /23:30/.test(r2.reply) && !/23:55/.test(r2.reply) && /sim ou não/.test(r2.reply), r2.reply)
  const r3 = await turno({ ...base, msg: 'Sim', state: r2.state, history: [{ role: 'user', content: msg }, { role: 'assistant', content: r2.reply }], ai: { intent: 'other', reply: 'Ok', updates: {} }, vagas: { [hoje]: ['23:30', '23:55'] } })
  checar('218c "Sim" move a reserva', r3.chamadas.some((x: any) => x.alvo === 'phone_reschedule_booking' && x.args.p_new_start_time.startsWith('23:30')), r3.reply)
  const r4 = await turno({ ...base, msg: 'Tem horário antes do almoço amanhã para o meu amigo?', vagas: { [amanha]: ['10:00'] } })
  checar('218d "antes do almoço amanhã" não é adiantar o de hoje', !/continua garantido/.test(r4.reply), r4.reply)
  console.log('   218:', [r, r2, r3, r4].map((x) => x.reply).join('\n        --- '))
}
// 219. v29.437.0 — caso João (23/12/2026, 08h31): "encaixar o meu irmão para fazer o corte junto comigo amanhã".
{
  const fut = [{ id: 'bj', booking_date: amanha, start_time: '09:00:00', duration_minutes: 40, service_name: 'Corte de cabelo', service_price: 50, status: 'confirmed' }]
  const base = { contexto: ctxCliente('Joao Teste'), futuros: fut }
  const msg = 'Bom dia! Teria como encaixar o meu irmão para fazer o corte junto comigo amanhã?'
  const ai = { intent: 'availability', reply: 'Vou ver.', updates: { date: amanha, services: ['Corte de cabelo'] } }
  const r = await turno({ ...base, msg, ai, vagas: { [amanha]: ['09:00', '09:40', '10:00'] } })
  checar('219a propõe os dois cortes na mesma reserva', /corte do seu irmão/.test(r.reply) && /R\$ (90|95|100),00/.test(r.reply) && /sim ou não/.test(r.reply), r.reply)
  const r2 = await turno({ ...base, msg: 'Sim', state: r.state, history: [{ role: 'user', content: msg }, { role: 'assistant', content: r.reply }], ai: { intent: 'other', reply: 'Ok', updates: {} } })
  const tr = r2.chamadas.find((x: any) => x.alvo === 'phone_change_booking_service')?.args
  checar('219b "Sim" grava os dois cortes', tr?.p_service_name === 'Corte de cabelo + Corte de cabelo' && tr?.p_duration_minutes === 85, tr || r2.reply)
  const r3 = await turno({ ...base, msg, ai, vagas: { [amanha]: ['10:00'] } })
  checar('219c não cabe junto: chama o Juliano, reserva dele fica', r3.handoff === true && /continua reservado/.test(r3.reply), r3.reply)
  const r4 = await turno({ ...base, msg: '9h40, porém é para outra pessoa', state: { date: amanha, services: ['Corte de cabelo'] }, ai: { intent: 'book', reply: 'Certo.', updates: { time: '09:40' } }, vagas: { [amanha]: ['09:40', '10:00'] } })
  checar('219d "é para outra pessoa": não pergunta se muda ou cancela o dele', !/cancelar|mudar/.test(r4.reply) && /nome/i.test(r4.reply), r4.reply)
  console.log('   219:', [r, r2, r3, r4].map((x) => x.reply).join('\n        --- '))
}
// 220. v29.437.0 — caso Emerson (22/12/2026, 11h04-11h41): corte + alisamento gravados, e a conversa terminou só com o alisamento.
{
  const dois = 'Corte de cabelo + Alisamento / Relaxamento'
  const fut = [{ id: 'be', booking_date: dia2, start_time: '15:00:00', duration_minutes: 95, service_name: dois, service_price: 120, status: 'confirmed' }]
  const base = { contexto: ctxCliente('Emerson Teste'), futuros: fut }
  const ai = { intent: 'change_service', reply: 'Vou trocar.', updates: { services: ['Alisamento / Relaxamento'] } }
  const feito = [{ role: 'assistant', content: `Prontinho! Troquei o serviço do seu agendamento de quarta às 15:00 para ${dois} (R$ 120,00).` }]
  const semTroca = (x: any) => !/Responda sim ou não|no lugar/.test(x.reply) && !x.chamadas.some((k: any) => k.alvo === 'phone_change_booking_service')
  const r = await turno({ ...base, msg: 'Sim', history: feito, state: { completed: true }, ai })
  checar('220a segundo "Sim" não abre outra troca', semTroca(r) && r.reply.includes('Alisamento'), r.reply)
  const copia = 'Dá sim, Emerson. O produto solta as ondas e diminui o volume. Se já usou henna ou tintura, me conte antes. Posso deixar o alisamento incluído na terça, 29/12, às 15:00? Responda sim ou não.'
  const r2 = await turno({ ...base, msg: copia, history: [...feito, { role: 'assistant', content: 'Qual serviço você quer no lugar?' }], state: { pending_change_service_booking_id: 'be' }, ai })
  checar('220b texto nosso copiado de volta não é pedido', semTroca(r2) && r2.reply.includes(dois), r2.reply)
  const r3 = await turno({ ...base, msg: 'Alisamento', history: [{ role: 'assistant', content: 'Qual serviço você quer no lugar?' }], state: { pending_change_service_booking_id: 'be' }, ai })
  checar('220c citar um serviço da reserva não tira o outro', semTroca(r3) && r3.reply.includes(dois), r3.reply)
  const r4 = await turno({ ...base, msg: 'Quero só o alisamento', ai })
  checar('220d "só o alisamento" continua propondo tirar o corte', /fica só Alisamento/.test(r4.reply), r4.reply)
  const r5 = await turno({ ...base, msg: 'Esse serviço não é pra mim entender', history: [{ role: 'assistant', content: 'Já está reservado, Emerson, terça às 15:00.' }], ai })
  checar('220e confusão: diz como está e chama o Juliano', r5.handoff === true && r5.reply.includes(dois) && semTroca(r5), r5.reply)
  const r6 = await turno({ ...base, msg: 'Nele nesse tamanho dá', state: { pending_change_service_booking_id: 'be', pending_change_service_new_name: 'Alisamento / Relaxamento' }, ai })
  checar('220f dúvida técnica vai para o Juliano', r6.handoff === true && /Quem avalia isso é o Juliano/.test(r6.reply), r6.reply)
  console.log('   220:', [r, r2, r3, r4, r5, r6].map((x) => x.reply).join('\n        --- '))
}
// 221. v29.438.0 — caso Andre (23/12/2026, 17h08): 8 min atrasado, "To procurando vaga / Desculpe o atrasado" ouviu "agenda cheia".
{
  const hhmm = (min: number) => { const [h, m] = new Intl.DateTimeFormat('en-GB', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date()).split(':').map(Number); const t = Math.max(0, h * 60 + m - min); return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}:00` }
  const base = (min: number) => ({ contexto: ctxCliente('Andre Teste'), vagas: {}, state: { completed: true }, emAndamento: [{ id: 'ba', booking_date: hoje, start_time: hhmm(min), duration_minutes: 80, service_name: 'Corte + Barba na navalha com toalha quente', status: 'confirmed' }], ai: { intent: 'availability', reply: 'Imagina, sem problema.', updates: { date: hoje, asap: true } } })
  const semAgenda = (x: any) => !/agenda|lista de espera|cheia|tenho vaga|sábado/i.test(x.reply) && !x.chamadas.some((k: any) => /waitlist/.test(String(k.alvo)))
  const r = await turno({ ...base(8), msg: 'To procurando vaga\nDesculpe o atrasado' })
  checar('221a estacionando: acolhe, sem falar de agenda', semAgenda(r) && /Imagina.*sem problema/.test(r.reply) && /estacionar com calma/.test(r.reply) && !r.handoff, r.reply)
  const r2 = await turno({ ...base(8), msg: 'Desculpe o atrasado' })
  checar('221b só a desculpa: acolhe', semAgenda(r2) && /vir com calma/.test(r2.reply), r2.reply)
  const r3 = await turno({ ...base(25), msg: 'To procurando vaga, desculpa o atraso' })
  checar('221c atraso grande estacionando: gentil e avisa o Juliano', semAgenda(r3) && r3.handoff === true && /Obrigado por avisar/.test(r3.reply), r3.reply)
  const r4 = await turno({ ...base(0), msg: 'Vou atrasar uns 20 minutos' })
  checar('221d anuncia 20 min: agradece e chama o Juliano', semAgenda(r4) && r4.handoff === true && /Obrigado por avisar/.test(r4.reply), r4.reply)
  const r5 = await turno({ msg: 'To procurando vaga', contexto: ctxCliente('Andre Teste'), vagas: { [amanha]: ['10:00'] }, ai: { intent: 'availability', reply: 'Vou ver.', updates: {} } })
  checar('221e sem horário hoje: segue como pedido de agenda', !/estacionar/.test(r5.reply), r5.reply)
  console.log('   221:', [r, r2, r3, r4, r5].map((x) => x.reply).join('\n        --- '))
}
// 222. v29.439.0 — caso Gabriel (23/12/2026, 17h13-20h20): pediu "um corte de cabelo", escolheu 12:30 "é para o meu pai,
// Stefano" e ouviu "É corte ou corte + barba?". Respondeu 3 h depois e o horário já era de outro.
{
  const base = { contexto: ctxCliente('Gabriel Teste'), vagas: { [amanha]: ['12:30', '12:45'] } }
  const history = [{ role: 'user', content: 'Boa  tarde, tudo bem?' }, { role: 'user', content: 'Gostaria de agendar um corte de cabelo' }, { role: 'assistant', content: 'Anotei Corte de cabelo (R$ 50,00). Amanhã tenho 12:30 ou 12:45. Qual fica melhor?' }]
  const ai = { intent: 'book', reply: 'Certo.', updates: { time: '12:30', name: 'Stefano' } }
  const r = await turno({ ...base, msg: 'Pode colocar para o 12:30, é para o meu pai, Stefano', history, state: { date: amanha, services: ['Corte de cabelo'] }, ai })
  const reserva = r.chamadas.find((x: any) => x.alvo === 'create_public_booking_v15')?.args
  checar('222a serviço já dito: reserva para o pai, sem perguntar o serviço', reserva?.p_customer_name === 'Stefano' && !/corte ou corte/i.test(r.reply), { reply: r.reply, reserva })
  const r2 = await turno({ ...base, msg: 'Pode colocar para o 12:30, é para o meu pai, Stefano', history: history.slice(2), state: { date: amanha, services: ['Corte de cabelo'], ditos: { nomes: ['Corte de cabelo'], fams: ['corte'] } }, ai })
  checar('222b histórico curto, serviço dito no estado: idem', !/corte ou corte/i.test(r2.reply), r2.reply)
  console.log('   222:', [r, r2].map((x) => x.reply).join('\n        --- '))
}
// 223. v29.439.0 — caso Rogério (23/12/2026, 11h33, áudio): na oferta numerada disse "sobrancelha não tem interesse, o que
// que é barba express" e ouviu "Então fica Corte + Barba Express + Sobrancelha"; negou de novo e a sobrancelha ficou.
{
  const oferta = `Sim! amanhã às 10:00 está livre. Quer incluir mais alguma coisa? Responda só o número:\n*1* — Lavagem no corte (+ R$ 10,00)\n*2* — Sobrancelha Masculina (+ R$ 20,00)\n*3* — Barba Express (+ R$ 35,00)\n*4* — Não, pode fechar assim`
  const st = { date: amanha, time: '10:00', services: ['Corte de cabelo'], upsell_offer_options: ['Corte + Lavagem', 'Sobrancelha Masculina', 'Barba Express', '__none__'], upsell_offer_done: true }
  const base = { contexto: ctxCliente('Rogerio Teste'), vagas: { [amanha]: ['10:00', '10:15'] } }
  const audio = 'Você pode me explicar esses itens? O que que é lavagem no corte, sobrancelha não tem interesse, o que que é barba express, não sei o que é, eu gostaria de corte de cabelo e fazer o corte e re-design da barba, tá?'
  const r = await turno({ ...base, msg: audio, state: st, history: [{ role: 'assistant', content: oferta }], ai: { intent: 'upsell_services', reply: 'Claro.', updates: { services: ['Corte de cabelo', 'Sobrancelha Masculina', 'Barba Express'] } } })
  checar('223a sobrancelha recusada não entra', !/sobrancelha/i.test(r.reply) && !(r.state?.services || []).some((x: string) => /sobrancelha/i.test(x)), { reply: r.reply, s: r.state?.services })
  checar('223b explica a Barba Express', /máquina/i.test(r.reply) && /navalha/i.test(r.reply), r.reply)
  const r2 = await turno({ ...base, msg: 'Não, eu não preciso de sobrancelha. E eu quero saber o que é a Barba Express.', state: { ...st, services: ['Corte de cabelo', 'Sobrancelha Masculina', 'Barba Express'], servicos_escolhidos: ['Sobrancelha Masculina', 'Barba Express'], upsell_offer_options: null }, history: [{ role: 'assistant', content: 'Boa escolha! Então fica Corte de cabelo + Barba Express + Sobrancelha Masculina — R$ 105,00 (aproximadamente 80 min), amanhã às 10:00. Posso confirmar?' }], ai: { intent: 'availability', reply: 'Ok.', updates: {} } })
  checar('223c negou depois: sai da lista e a pergunta é respondida', !/sobrancelha/i.test(r2.reply) && !(r2.state?.services || []).some((x: string) => /sobrancelha/i.test(x)) && /máquina/i.test(r2.reply), { reply: r2.reply, s: r2.state?.services })
  const r3 = await turno({ ...base, msg: 'Quero a sobrancelha', state: st, history: [{ role: 'assistant', content: oferta }], ai: { intent: 'upsell_services', reply: 'Claro.', updates: { services: ['Corte de cabelo', 'Sobrancelha Masculina'] } } })
  checar('223d pedir a sobrancelha continua incluindo', /Sobrancelha/.test(r3.reply), r3.reply)
  console.log('   223:', [r, r2, r3].map((x) => x.reply).join('\n        --- '))
}
// 224. v29.439.0 — caso Anderson (24/12/2026, 09h04-09h15), marcado às 13:30: "Tem algum horário antes do meu?" ouviu "Você já
// está reservado"; "Antes disso não tem né?" ouviu a mesma lista; "E se aparecer um antes só me falar", de novo "já está reservado".
{
  const fut = [{ id: 'ba', booking_date: hoje, start_time: '23:50:00', duration_minutes: 30, service_name: 'Corte de cabelo', service_price: 50, status: 'confirmed' }]
  const base = { contexto: ctxCliente('Anderson Teste'), futuros: fut, vagas: { [hoje]: ['23:30', '23:35'] }, ai: { intent: 'availability', reply: 'Vou ver.', updates: { date: hoje } } }
  const r = await turno({ ...base, msg: 'Tem algum horário antes do meu?' })
  checar('224a "antes do meu": diz o horário dele, até onde antecipa, que o resto está ocupado e propõe', /é às 23:50/.test(r.reply) && /antecipar para as 23:30/.test(r.reply) && /ocupados/.test(r.reply) && /desistência/.test(r.reply) && /sim ou não/.test(r.reply) && !/23:35/.test(r.reply), r.reply)
  const r5 = await turno({ ...base, msg: 'Consigo antecipar?' })
  checar('224e "consigo antecipar?" não pergunta qual agendamento', /antecipar para as 23:30/.test(r5.reply), r5.reply)
  const r6 = await turno({ ...base, msg: 'Tem algum horário antes do meu?', vagas: { [hoje]: ['20:30', '22:00', '23:30'] } })
  checar('224f horários espalhados: deixa escolher', /20:30/.test(r6.reply) && /22:00/.test(r6.reply) && /Qual fica melhor/.test(r6.reply), r6.reply)
  const r7 = await turno({ ...base, msg: 'Pode ser, e se aparecer um antes me avisa', state: r.state, history: [{ role: 'assistant', content: r.reply }], ai: { intent: 'other', reply: 'Ok', updates: {} } })
  checar('224g aceita e pede aviso: a mudança é feita', r7.chamadas.some((x: any) => x.alvo === 'phone_reschedule_booking'), r7.reply)
  console.log('   224+:', [r5, r6, r7].map((x) => x.reply).join('\n        --- '))
  const lista = 'Hoje, antes das 23:50, consigo 23:30 ou 23:35. Qual fica melhor pra você?'
  const r2 = await turno({ ...base, msg: 'Rsrs\nAntes disso não tem né?', history: [{ role: 'assistant', content: lista }], state: { pending_reschedule_booking_id: 'ba', date: hoje } })
  checar('224b "antes disso não tem né?" diz que o mais cedo é 23:30', /mais cedo/.test(r2.reply) && /23:30/.test(r2.reply) && !/Qual fica melhor/.test(r2.reply), r2.reply)
  const r3 = await turno({ ...base, msg: 'E se aparecer um antes só me falar', history: [{ role: 'assistant', content: 'Prontinho! Mudei seu agendamento de hoje às 23:55 para hoje às 23:50.' }], state: { completed: true } })
  checar('224c "se aparecer um antes só me falar" anota e avisa o Juliano', /continua guardado/.test(r3.reply) && r3.saidas.some((s: any) => s.url.includes('send-push')), r3.reply)
  const r4 = await turno({ ...base, msg: 'sim', state: r2.state, history: [{ role: 'assistant', content: r2.reply }], ai: { intent: 'other', reply: 'Ok', updates: {} } })
  checar('224d "sim" depois do mais cedo move a reserva', r4.chamadas.some((x: any) => x.alvo === 'phone_reschedule_booking' && x.args.p_new_start_time.startsWith('23:30')), r4.reply)
  console.log('   224:', [r, r2, r3, r4].map((x) => x.reply).join('\n        --- '))
}
// 225. v29.439.0 — atrasos de 23/12/2026. Angelo (13h26, horário das 14:00), pela esposa: "O Angelo vai atrasar um pouco tudo
// bem?" ouviu "Se houver qualquer atraso por aqui…". Antonio (18h38): "Obrigado por avisar" saiu duas vezes.
{
  const hhmm = (min: number) => { const [h, m] = new Intl.DateTimeFormat('en-GB', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date()).split(':').map(Number); const t = Math.max(0, h * 60 + m - min); return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}:00` }
  const base = (min: number) => ({ contexto: ctxCliente('Angelo Teste'), vagas: {}, emAndamento: [{ id: 'bg', booking_date: hoje, start_time: hhmm(min), duration_minutes: 25, service_name: 'Barba Express', status: 'confirmed' }], ai: { intent: 'other', reply: 'Certo.', updates: {} } })
  const r = await turno({ ...base(2), msg: 'O Angelo vai atrasar um pouco tudo bem?' })
  checar('225a atraso contado por outra pessoa: acolhe', /sem problema/.test(r.reply) && !/atraso por aqui/.test(r.reply), r.reply)
  const r2 = await turno({ ...base(2), msg: 'Vai atrasar um pouco aí?' })
  checar('225b pergunta se a barbearia atrasa continua igual', /atraso por aqui/.test(r2.reply), r2.reply)
  const r3 = await turno({ ...base(18), msg: 'Oi, Ju. Me atrasei mas estou chegando' })
  checar('225c agradece o aviso uma vez só', (r3.reply.match(/Obrigado por avisar/g) || []).length === 1, r3.reply)
  console.log('   225:', [r, r2, r3].map((x) => x.reply).join('\n        --- '))
}
// 226. v29.439.0 — caso Angelo G. (23/12/2026, 15h27): "vou ver hoje oque consigo resolver. aí eu ligo qual horário" → "me embolei".
{
  const lista = 'Para Corte de cabelo (aproximadamente 40 min) consigo te atender amanhã, entre 11:25 e 12:45. Por exemplo: 11:25, 11:45. Qual fica melhor pra você?'
  const r = await turno({ msg: 'vou ver hoje oque consigo resolver. aí eu ligo qual horário', history: [{ role: 'assistant', content: lista }], state: { date: amanha, services: ['Corte de cabelo'] }, contexto: ctxCliente('Gebin Teste'), vagas: { [hoje]: ['23:30'], [amanha]: ['11:25', '11:45'] }, ai: { intent: 'availability', reply: 'Vou ver.', updates: {} } })
  checar('226a quem vai ver e avisa depois ouve "fico no aguardo"', /fico no aguardo/.test(r.reply) && !/\d{2}:\d{2}/.test(r.reply), r.reply)
  console.log('   226:', r.reply)
}
// 227. v29.439.1 — caso Gabriel (24/12/2026, 11h09): oferecemos sábado para o pai; "Olá tudo bem? / Obrigado pelo retorno, não
// precisa por hora" ouviu "Consigo te atender no sábado sim! … manhã ou à tarde?".
{
  const oferta = 'Bom dia, Gabriel! Sobre o corte do seu pai, o Stefano: ontem o horário das 12:30 acabou sendo ocupado, me desculpe.\n\nAmanhã consigo atender ele às 10:00, 11:15 ou 12:30. Algum desses fica bom para ele?'
  const base = { history: [{ role: 'assistant', content: oferta }], state: { date: amanha, time: null, services: ['Corte de cabelo'], name: 'Stefano', other_person: true, ditos: { nomes: ['Corte de cabelo'], fams: ['corte'] }, servicos_escolhidos: ['Corte de cabelo'] }, contexto: ctxCliente('Gabriel Teste'), vagas: { [amanha]: ['10:00', '11:15', '12:30'] } }
  const recusas = ['Olá tudo bem?\nObrigado pelo retorno, não precisa por hora 🙌🏻', 'Oi, tudo bem? Agradeço o retorno, mas por enquanto não vai precisar', 'Bom dia! Obrigado pela atenção, mas não precisa mais, ele já cortou', 'Obrigado, por ora não', 'No momento não preciso, obrigado pelo retorno']
  for (const [i, msg] of recusas.entries()) for (const intent of ['availability', 'other']) {
    const r = await turno({ ...base, msg, ai: { intent, reply: 'Consigo te atender amanhã sim!', updates: { date: amanha } } })
    checar(`227a${i + 1} ${intent}: recusa educada encerra, sem oferta`, !/manhã ou|consigo te atender|\d{2}:\d{2}|qual fica|combinado, fica assim/i.test(r.reply) && r.reply.length > 5, r.reply)
    if (intent === 'availability') console.log('   227:', r.reply)
  }
  for (const msg of ['Obrigado pelo retorno, pode ser 10:00', 'Não precisa ser de manhã, tem 12:30?', 'Oi tudo bem? 11:15 não dá, tem outro horário?']) {
    const r = await turno({ ...base, msg, ai: { intent: 'availability', reply: 'Vou ver.', updates: { date: amanha } } })
    checar('227b quem ainda quer horário segue no agendamento: ' + msg, /\d{2}:\d{2}|manhã|nome/.test(r.reply) && !/reservado![^]*11:15/i.test(r.reply), r.reply)
    console.log('   227b:', r.reply)
  }
}
// 228. v29.442.0 — quem faltou recebe "Registramos a sua ausência… Quer remarcar?" (caso Angelo, 26/12/2026). A resposta segue
// com o serviço da falta, no mesmo dia ou no seguinte (sem histórico).
{
  const falta = [{ id: 'f9', booking_date: hoje, start_time: '10:40:00', service_name: 'Corte de cabelo', absence_msg_at: new Date().toISOString() }]
  const convite = 'Oi, Angelo. Registramos a sua ausência no horário de hoje, às 10:40. Espero que esteja tudo bem com você.\n\nQuer remarcar para outro horário? É só me dizer o dia e se prefere de manhã ou à tarde, que eu vejo para você.'
  const base = { contexto: ctxCliente('Angelo Teste'), faltas: falta, totalFaltas: 1, history: [{ role: 'assistant', content: convite }], state: { last_question: { kind: 'falta', at: new Date().toISOString() } }, vagas: { [amanha]: ['09:00', '10:00', '14:00', '15:00'], [dia1]: ['09:00', '14:00'] } }
  for (const [msg, intent] of [['Sim', 'other'], ['Quero sim', 'reschedule'], ['Desculpa, esqueci hoje. Quero remarcar sim', 'reschedule'], ['Pode ser', 'availability']]) {
    const r = await turno({ ...base, msg, ai: { intent, reply: 'Não encontrei agendamento.', updates: {} } })
    checar(`228a "${msg}" pergunta o dia e guarda o corte`, /Para qual dia/.test(r.reply) && (r.state?.services || []).join() === 'Corte de cabelo' && !reservou(r), { reply: r.reply, s: r.state?.services })
    if (msg === 'Sim') {
      const r2 = await turno({ ...base, msg: 'Amanhã à tarde', state: r.state, history: [...base.history, { role: 'user', content: 'Sim' }, { role: 'assistant', content: r.reply }], ai: { intent: 'availability', reply: 'Vou ver.', updates: { date: amanha, period: 'afternoon' } } })
      checar('228b depois do dia, mostra horários sem perguntar o serviço', /14:00/.test(r2.reply) && !/Qual serviço/i.test(r2.reply), r2.reply)
      const r3 = await turno({ ...base, msg: '14:00', state: r2.state, history: [{ role: 'assistant', content: r2.reply }], ai: { intent: 'book', reply: 'Ok.', updates: { time: '14:00' } } })
      console.log('   228b:', r.reply, '\n        ---', r2.reply, '\n        ---', r3.reply)
      checar('228b2 escolheu a hora: reserva', reservou(r3), r3.reply)
    }
  }
  for (const intent of ['availability', 'reschedule']) for (const history of [base.history, []]) {
    const r = await turno({ ...base, history, state: history.length ? base.state : {}, msg: 'Pode ser amanhã à tarde?', ai: { intent, reply: 'Vou ver.', updates: { date: amanha, period: 'afternoon' } } })
    checar(`228c dia junto (${intent}, ${history.length ? 'mesmo dia' : 'dia seguinte'}): horários do corte`, /14:00/.test(r.reply) && !/Qual serviço|não encontrei/i.test(r.reply), r.reply)
  }
  for (const msg of ['Não, obrigado', 'Agora não', 'Não quero remarcar, obrigado', 'Deixa pra próxima']) {
    const r = await turno({ ...base, msg, ai: { intent: 'availability', reply: 'Consigo sim!', updates: {} } })
    checar(`228d "${msg}" encerra sem oferta`, /Sem problema/.test(r.reply) && !/\d{2}:\d{2}|qual dia/i.test(r.reply), r.reply)
  }
  // Resposta real do Angelo: pode vir já. O serviço é o da falta.
  for (const intent of ['availability', 'other', 'greeting', 'service_question']) {
    const r = await turno({ ...base, vagas: { ...base.vagas, [hoje]: ['22:30', '22:45'] }, msg: 'Fala Ju, tudo bem? Viu, consegui cortar agora, não consegui aquela hora, começou a lotar a loja aqui.', ai: { intent, reply: 'Qual serviço você tem interesse?', updates: { date: hoje, asap: true } } })
    checar(`228h "consegui cortar agora" (${intent}): não pergunta o serviço`, !/Qual serviço/i.test(r.reply) && (r.state?.services || []).join() === 'Corte de cabelo' && !reservou(r), r.reply)
    console.log('   228h:', r.reply)
  }
  const r4 = await turno({ ...base, msg: 'Desculpa Ju, tive um imprevisto', ai: { intent: 'other', reply: 'Ok', updates: {} } })
  checar('228e só justificou: resposta empática', /imprevistos acontecem/.test(r4.reply), r4.reply)
  const r5 = await turno({ ...base, msg: 'Quero sim', totalFaltas: 2, bloqueado: true, ai: { intent: 'other', reply: 'Ok', updates: {} } })
  checar('228f 2ª falta: explica o Pix e pede o dia', /pagamento antecipado/.test(r5.reply) && /para qual dia/.test(r5.reply), r5.reply)
  const r6 = await turno({ ...base, msg: 'Sim', state: { falta_respondida: 'f9' }, history: [{ role: 'assistant', content: 'Posso ajudar em algo mais?' }], ai: { intent: 'other', reply: 'Certo.', updates: {} } })
  checar('228g convite já respondido não volta', !/Para qual dia fica melhor \(/.test(r6.reply), r6.reply)
  console.log('   228:', [r4, r5, r6].map((x) => x.reply).join('\n        --- '))
}
// 229. v29.443.0 — "consigo cortar agora?" com a cadeira livre: "Pode vir agora" e o aceite reserva (caso Angelo, 26/12/2026).
{
  const m0 = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'America/Sao_Paulo', hour: '2-digit', hourCycle: 'h23' }).format(new Date())) * 60 + new Date().getMinutes()
  const h5 = (d: number) => { const m = Math.ceil((m0 + d) / 5) * 5; return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}` }
  const livre = h5(5)
  const convite = 'Oi, Angelo. Registramos a sua ausência no horário de hoje, às 10:40. Espero que esteja tudo bem com você.\n\nQuer remarcar para outro horário?'
  const falta = { contexto: ctxCliente('Angelo Teste'), totalFaltas: 1, faltas: [{ id: 'f9', booking_date: hoje, start_time: '10:40:00', service_name: 'Corte de cabelo', absence_msg_at: new Date().toISOString() }], history: [{ role: 'assistant', content: convite }] }
  const vagas = { [hoje]: ['22:30', '22:45'] }
  const audio = 'Fala Ju, tudo bem? Viu, consegui cortar agora, não consegui aquela hora, começou a lotar a loja aqui.'
  let oferta: any
  for (const [msg, intent, updates] of [[audio, 'availability', { date: hoje, asap: true }], [audio, 'other', {}], [audio, 'reschedule', { date: hoje, time: livre }], ['Posso ir agora?', 'other', {}]] as any) {
    const r = await turno({ ...falta, vagas, agoraLivre: livre, msg, ai: { intent, reply: 'Qual serviço você tem interesse?', updates } })
    checar(`229a "${msg.slice(0, 40)}" (${intent}): pode vir agora`, r.reply.includes(`Pode vir agora: deixo reservado às ${livre} para Corte de cabelo`) && !/Qual serviço/i.test(r.reply) && !reservou(r), r.reply)
    oferta ||= r
  }
  console.log('   229a:', oferta.reply)
  const depois = { contexto: ctxCliente('Angelo Teste'), vagas, state: oferta.state, history: [...falta.history, { role: 'user', content: audio }, { role: 'assistant', content: oferta.reply }] }
  for (const [msg, intent, d] of [['Sim', 'other', 5], ['Pode confirmar', 'book', 5], ['Tô indo', 'other', 5], ['Estou a caminho', 'other', 5], ['Chego em 20 minutos', 'other', 20], [livre, 'availability', 5]] as any) {
    const r = await turno({ ...depois, msg, ai: { intent, reply: 'Certo.', updates: {} } })
    const res = r.chamadas.find((x: any) => x.alvo === 'reservar_agora')
    checar(`229b "${msg}" reserva`, res?.args?.p_start_time === h5(d) && res.args.p_booking_date === hoje && res.args.p_service_name === 'Corte de cabelo' && /Reservado/.test(r.reply), { reply: r.reply, a: res?.args?.p_start_time })
    if (msg === 'Tô indo') console.log('   229b:', r.reply)
  }
  for (const [msg, intent, updates] of [['Não, deixa', 'other', {}], ['Pode ser amanhã?', 'availability', { date: amanha }], ['Quanto custa?', 'other', {}]] as any) {
    const r = await turno({ ...depois, msg, ai: { intent, reply: 'Certo.', updates } })
    checar(`229c "${msg}" não reserva`, !reservou(r), r.reply)
  }
  const r4 = await turno({ contexto: ctxCliente('Beto Teste'), vagas, agoraLivre: livre, msg: 'Boa tarde, consigo cortar o cabelo agora?', ai: { intent: 'availability', reply: 'Vou ver.', updates: { services: ['Corte de cabelo'] } } })
  checar('229d sem falta também', /Pode vir agora/.test(r4.reply), r4.reply)
  const r5 = await turno({ contexto: ctxCliente('Beto Teste'), vagas, msg: 'Boa tarde, consigo cortar o cabelo agora?', ai: { intent: 'availability', reply: 'Vou ver.', updates: { services: ['Corte de cabelo'] } } })
  checar('229e cadeira ocupada: primeiro horário da agenda', /primeiro horário livre é 22:30/.test(r5.reply), r5.reply)
  const r6 = await turno({ ...depois, msg: 'Sim', reservaErro: 'Este horário ficou indisponível. Escolha outro.', ai: { intent: 'other', reply: 'Certo.', updates: {} } })
  checar('229f tomaram no meio do caminho: oferece o próximo', /22:30/.test(r6.reply) && !/Reservado/.test(r6.reply), r6.reply)
  console.log('   229:', [r4, r5, r6].map((x) => x.reply).join('\n        --- '))
}
// 230. v29.443.0 — revisão de 24 a 26/12/2026: Emerson (não conhece a cidade), Filipe (Natal), Micael ("Bom diaaa"), Jose (emoji).
{
  const novo = { contexto: {}, nomeWhats: 'Emerson' }
  const h = [{ role: 'user', content: 'Quanto tá o corte sinples' }, { role: 'assistant', content: 'O Corte de cabelo custa R$ 50,00 e dura aproximadamente 40 minutos. Se quiser, posso checar um horário para você.' }]
  const a = await turno({ ...novo, history: h, state: { services: ['Corte de cabelo'] }, msg: 'A barbearia fk próximo do lago', ai: { intent: 'other', reply: 'Você se refere a algum lago específico?', updates: {} } })
  checar('230a perto do lago: manda o mapa', /maps\.app\.goo\.gl/.test(a.reply) && !/lago específico/.test(a.reply), a.reply)
  const b = await turno({ ...novo, history: [...h, { role: 'user', content: 'A barbearia fk próximo do lago' }, { role: 'assistant', content: a.reply }], state: a.state, msg: 'Eu não conheço muito Bragança', ai: { intent: 'other', reply: 'Tudo bem!', updates: {} } })
  checar('230b não conhece Bragança: nada de escala', !/Dwight|Juliano|quem atende/.test(b.reply) && /mapa/.test(b.reply), b.reply)
  const c = await turno({ contexto: ctxCliente('Filipe Teste'), msg: 'O verdadeiro sentido da data mora no convite simples de amar: estender a mão, pedir ou oferecer perdão, agradecer. Feliz Natal!', ai: { intent: 'other', reply: 'Feliz Natal! Tudo de bom para você e sua família.', updates: {} } })
  checar('230c Natal com "perdão" não é desculpa', !/Imagina/.test(c.reply) && /Feliz Natal/.test(c.reply), c.reply)
  const c2 = await turno({ contexto: ctxCliente('Filipe Teste'), msg: 'Me desculpa, feliz natal', ai: { intent: 'other', reply: 'Feliz Natal!', updates: {} } })
  checar('230c2 desculpa de verdade continua', /Imagina/.test(c2.reply), c2.reply)
  const d = await turno({ contexto: ctxCliente('Micael Teste'), msg: 'Bom diaaa', ai: { intent: 'other', reply: 'Bom diaaa! Como posso ajudar você?', updates: {} } })
  checar('230d "Bom diaaa" é bom dia, com o link', (d.reply.match(/bom dia/gi) || []).length <= 1 && !/diaaa/.test(d.reply) && /\/agendar\//.test(d.reply), d.reply)
  const e = await turno({ contexto: ctxCliente('Jose Teste'), history: [{ role: 'user', content: '1' }, { role: 'assistant', content: 'Que ótimo saber disso! Obrigado pela preferência.\n\nSe puder, deixe sua avaliação no Google (leva menos de um minuto):' }], msg: '👍🙌🙂', ai: { intent: 'other', reply: 'Obrigado pelo retorno.', updates: {} } })
  checar('230e emoji depois do obrigado: silêncio', e.reply === '', e.reply)
  // caso Murilo: o risquinho orçado pela foto entra nos horários
  const hm = [{ role: 'user', content: '📷 Cliente enviou uma foto de referência. Descrição da imagem: degradê alto, desenho geométrico e topo platinado.' }, { role: 'assistant', content: 'O corte custa R$ 50,00, o Freestyle (risquinho) R$ 15,00 e o Nevou / Platinado R$ 150,00. Se quiser, posso checar um horário pra você.' }]
  const mu = (msg: string) => turno({ contexto: {}, nomeWhats: 'Murilo', history: hm, state: { services: ['Corte de cabelo infantil', 'Nevou / Platinado'], other_person: true, name: 'Guilherme' }, msg, ai: { intent: 'availability', reply: 'Vou ver.', updates: { date: amanha } } })
  const f1 = await mu('Qual data você tem?')
  checar('230f risquinho da foto entra na conta', (f1.state?.services || []).includes('Freestyle (risquinho)') && (f1.state?.services || []).length === 3, f1.state?.services)
  const f2 = await mu('Sem o risquinho, qual data você tem?')
  checar('230g recusou o risquinho: fica fora', !(f2.state?.services || []).includes('Freestyle (risquinho)'), f2.state?.services)
  console.log('   230:', [a, b, c, d].map((x) => x.reply).join('\n        --- '))
}
// 231. v29.444.0 — exceção da fidelidade (Juliano, 26/12/2026): só quem está em loyalty_excecoes ouve saldo.
{
  const ex = { points: 9, fidelidade_excecao: true }
  const p1 = await turno({ msg: 'Quantos pontos de fidelidade eu tenho?', ai: { intent: 'loyalty', reply: 'Não trabalhamos com programa de pontos.' }, contexto: ctxCliente('Angelo Teste', ex) })
  checar('231a exceção: diz o saldo', /9 de 10 pontos\. Faltam 1/.test(p1.reply), p1.reply)
  const p2 = await turno({ msg: 'Quantos pontos de fidelidade eu tenho?', ai: { intent: 'loyalty', reply: 'Vou ver.' }, contexto: ctxCliente('Paulo Teste', { points: 9 }) })
  checar('231b os outros: sem programa', /não trabalha com programa de pontos/.test(p2.reply), p2.reply)
  const p3 = await turno({ msg: 'Quantos pontos eu tenho?', ai: { intent: 'faq', reply: 'Vou ver.' }, contexto: ctxCliente('Angelo Teste', { points: 0, rewards_available: 1, fidelidade_excecao: true }) })
  checar('231c exceção com prêmio', /1 serviço\(s\) por nossa conta/.test(p3.reply), p3.reply)
}
// 232. v29.445.0 — revisão de 26 a 29/12/2026: Fabio (navalha), Alves (só barba), Guilherme (uma criança desistiu), Alessio (quando
// abre), Thia (antes de abrir), Luiz ("3" = só a barba) e a segunda fixa. Nomes fictícios.
{
  const fut = [{ id: 'b232', booking_date: amanha, start_time: '17:00:00', service_name: 'Sobrancelha Masculina + Corte + Barba Express', status: 'confirmed' }]
  const base = { contexto: ctxCliente('Fausto Teste'), futuros: fut, vagas: { [amanha]: ['17:00'] } }
  const a = await turno({ ...base, msg: 'Prefiro na navalha\nPode ser?', ai: { intent: 'change_service', reply: 'Qual serviço você quer no lugar?', updates: {} } })
  checar('232a navalha no lugar da Express: proposta pronta', /navalha com toalha quente/.test(a.reply) && /Sobrancelha/.test(a.reply) && /R\$ \d+,00/.test(a.reply) && /sim ou não/.test(a.reply) && !/Barba Express/.test(a.reply), a.reply)
  const a2 = await turno({ ...base, msg: 'Quero tudo isto com a barba na navalha', state: a.state && { ...a.state, pending_change_service_new_name: null, pending_change_service_composed: null }, ai: { intent: 'other', reply: 'Combinado!', updates: {} } })
  checar('232b "tudo isto com a barba na navalha"', /navalha com toalha quente/.test(a2.reply) && /sim ou não/.test(a2.reply), a2.reply)
  const a3 = await turno({ ...base, msg: 'Sim', state: a.state, history: [{ role: 'assistant', content: a.reply }], ai: { intent: 'other', reply: 'Ok', updates: {} } })
  checar('232c o sim grava a troca', a3.chamadas.some((x: any) => x.alvo === 'phone_change_booking_service' && /navalha/.test(x.args?.p_service_name) && /Sobrancelha/.test(x.args?.p_service_name)), a3.reply)
  const a4 = await turno({ ...base, msg: 'A barba é na navalha?', ai: { intent: 'faq', reply: 'A Barba Express é feita só na máquina.', updates: {} } })
  checar('232d pergunta não vira troca', !/Posso confirmar/.test(a4.reply), a4.reply)

  const n = { contexto: {}, nomeWhats: 'Aldo', vagas: { [amanha]: ['10:00', '18:00'] } }
  const b = await turno({ ...n, msg: '🎙️ Pra fazer barba, viu? É esse valor mesmo?', state: { services: ['Corte + Barba Express'], date: amanha, time: '18:00', name: 'Aldo' }, history: [{ role: 'assistant', content: 'Corte + Barba Express sai *R$ 80,00*. Me diz seu nome que eu já deixo reservado pra você.' }], ai: { intent: 'availability', reply: 'Vou ver.', updates: { services: ['Barba Express'] } } })
  checar('232e só barba tira o corte', JSON.stringify(b.state?.services) === '["Barba Express"]' && !/Corte \+/.test(b.reply), [b.reply, b.state?.services])
  const b2 = await turno({ ...n, msg: '🎙️ Eu quero cortar minha... fazer minha barba com você. Tem amanhã às 18h?', ai: { intent: 'availability', reply: 'Vou ver.', updates: { services: ['Corte de cabelo', 'Barba Express'], date: amanha, time: '18:00' } } })
  checar('232f fala cortada: só barba', !/Corte/.test(b2.reply), [b2.reply, b2.state?.services])
  const b3 = await turno({ ...n, msg: '🎙️ Não tá marcado, viu? Não fecha não, viu? Que eu tô aqui no carro, fazendo o último corte, aí eu vou aí, tá bom?', state: { services: ['Barba Express'], servicos_escolhidos: ['Barba Express'], date: amanha, time: '18:00', name: 'Aldo' }, history: [{ role: 'assistant', content: 'Sim, amanhã às 18:00 está livre para Barba Express (aproximadamente 25 min). Quer que eu reserve?' }], ai: { intent: 'other', reply: 'Certo.', updates: {} } })
  checar('232g "aí eu vou aí" aceita a oferta', reservou(b3), b3.reply)

  const fg = [{ id: 'b233', booking_date: amanha, start_time: '14:30:00', service_name: 'Corte de cabelo infantil + Corte de cabelo infantil', status: 'confirmed' }]
  const g = await turno({ contexto: ctxCliente('Gilson Teste'), futuros: fg, state: { group_kids: 2 }, msg: 'Vai ser somente o meu filho, a outra criança não vai poder ir', ai: { intent: 'change_service', reply: 'Qual serviço no lugar?', updates: {} } })
  checar('232h uma criança desistiu: metade', /uma pessoa só/.test(g.reply) && !/grupo/.test(g.reply) && g.state?.pending_change_service_new_name === 'Corte de cabelo infantil', g.reply)

  const l = await turno({ ...n, msg: '3', state: { pending_service_pick: { at: new Date().toISOString() }, date: amanha, time: '10:00', name: 'Aldo' }, history: [{ role: 'assistant', content: 'Qual serviço você quer marcar?\n*1* — Só o corte\n*2* — Corte + barba\n*3* — Só a barba' }], ai: { intent: 'availability', reply: 'Ok', updates: {} } })
  checar('232m "3" (só a barba): avisa que é só na máquina', /só na máquina/.test(l.reply), l.reply)

  // segunda fixa
  const prox = (wd: number, k = 0) => { let d = amanha; while (new Date(d + 'T12:00:00Z').getUTCDay() !== wd) d = somar(d, 1); return somar(d, 7 * k) }
  const segs = [0, 1, 2, 3].map((k) => prox(1, k))
  const sx = { ...n, diasExtras: segs, abreExtra: '14:00:00', vagas: { [segs[0]]: ['14:00', '15:00'], [amanha]: ['10:00'] } }
  const s1 = await turno({ ...sx, msg: 'Qual o horário de funcionamento?', ai: { intent: 'faq', reply: 'Atendemos.', updates: {} } })
  checar('232i funcionamento com a segunda', !/segunda a barbearia não abre/.test(s1.reply), s1.reply)
  const s2 = await turno({ ...sx, msg: 'Gostaria de saber quando a barbearia vai abrir após o natal?', ai: { intent: 'availability', reply: 'Vou ver.', updates: {} } })
  checar('232j quando abre: dia e horário', /atendemos das \d/.test(s2.reply), s2.reply)
  const s3 = await turno({ ...sx, msg: 'As 13hs não teria horário?', state: { services: ['Corte de cabelo'], date: segs[0], name: 'Aldo' }, ai: { intent: 'availability', reply: 'Vou ver.', updates: { date: segs[0], time: '13:00' } } })
  checar('232k antes de abrir não é "ocupado"', /abrimos às 14h/.test(s3.reply) && !/ocupado/.test(s3.reply), s3.reply)
  const dom = prox(0)
  const s4 = await turno({ ...sx, msg: 'Tem horário domingo?', state: { services: ['Corte de cabelo'], name: 'Aldo' }, ai: { intent: 'availability', reply: 'Vou ver.', updates: { date: dom } } })
  checar('232l domingo fechado: segunda a sábado', !/terça a sábado/.test(s4.reply), s4.reply)
  const s5 = await turno({ ...sx, msg: 'Qual o horario de funcionamento?', ai: { intent: 'faq', reply: 'Funcionamos de segunda a sexta, das 8h30 às 20h. Aos sábados, das 8h às 18h; aos domingos, não abrimos.', updates: {} } })
  checar('232n segunda abre às 14h, não às 8h30', /segunda, das 14h às 20h, e de terça a sexta, das 8h30/.test(s5.reply), s5.reply)
  const s6 = await turno({ ...sx, msg: 'Voces abrem segunda?', ai: { intent: 'availability', reply: 'Qual serviço você tem interesse?', updates: { date: segs[0] } } })
  checar('232o "abrem segunda?" é respondida', /Sim, na segunda atendemos das 14h às 20h/.test(s6.reply), s6.reply)
  const s7 = await turno({ ...sx, msg: 'Quando a barbearia abre depois do ano novo?', ai: { intent: 'faq', reply: 'Ok', updates: {} } })
  checar('232p depois do ano novo não é hoje (dezembro)', !hoje.startsWith(hoje.slice(0, 4) + '-12-') || Number(hoje.slice(8)) < 12 || !/Hoje|Amanhã/.test(s7.reply), s7.reply)
  console.log('   232:', [s5, s6, s7, a, a2, a3, a4, b, b2, b3, g, s1, s2, s3, s4].map((x) => x.reply).join('\n        --- '))
}
// 233. v29.447.0 — revisão de 29 e 30/12/2026: Nícholas ("último dia do ano"), Jônatas (pé do cabelo), Thiago (confirmar até
// as 19h), Fhilippe (sem navalha?) e Andre (relaxamento). Nomes fictícios.
{
  // dia1/dia2 (próximos dias úteis), para o cenário não depender da hora em que roda
  const rot = (d: string) => d === amanha ? 'amanhã' : `no dia (${d.slice(8)}/${d.slice(5, 7)})`
  const vagas = { [dia1]: ['16:40', '16:45', '18:00', '19:30'], [dia2]: ['09:00', '14:45'] }
  const hN = [{ role: 'user', content: 'Ju, bom dia! Tudo bem? Você não consegue fazer cabelo e barba do meu namorado hoje?' }, { role: 'assistant', content: 'Para Corte + Barba Express ' + rot(dia1) + ', estes são os horários disponíveis: 16:40, 16:45. Qual você prefere?' }]
  const stN = { services: ['Corte + Barba Express'], servicos_escolhidos: ['Corte + Barba Express'], date: dia1, other_person: true }
  const n1 = await turno({ contexto: ctxCliente('Nilo Teste'), vagas, history: hN, state: stN, msg: 'Sei que é o último dia do ano e não agendamos! Mas não existe essa possibilidade com o Dwight?\nÓtimo, pode ser 16h45', ai: { intent: 'book', reply: 'Certo.', updates: { date: dia2, time: '16:45' } } })
  checar('233a "último dia do ano" não troca o dia da oferta', n1.state?.date === dia1 && !/último horário|ocupado|reservado por/.test(n1.reply) && (reservou(n1) || /nome/i.test(n1.reply)), [n1.reply, n1.state?.date])
  const n2 = await turno({ contexto: ctxCliente('Nilo Teste'), vagas, history: hN, state: stN, msg: `Dia ${dia2.slice(8)}/${dia2.slice(5, 7)} às 14h45 tem?`, ai: { intent: 'availability', reply: 'Certo.', updates: { date: dia2, time: '14:45' } } })
  checar('233b dia escrito pelo cliente continua valendo', n2.state?.date === dia2, [n2.reply, n2.state?.date])

  const hJ = [{ role: 'user', content: 'Preciso fazer minha barba' }, { role: 'user', content: '19:30' }, { role: 'assistant', content: 'Hoje às 19:30 está livre. É corte ou corte + barba?\n*1* — Corte\n*2* — Corte + barba\n*3* — Só a barba' }]
  const j = await turno({ contexto: ctxCliente('Joel Teste'), vagas, history: hJ, state: { name: 'Joel', date: dia1, time: '19:30', pending_service_pick: { at: new Date().toISOString(), manter: [] } }, msg: 'Barba e fazer o pé do cabelo', ai: { intent: 'book', reply: 'Certo.', updates: { services: ['Barba Express', 'Pezinho (acabamento)'], time: '19:30' } } })
  checar('233c pé do cabelo é pezinho, não corte', !/Corte/.test(j.reply) && (j.state?.services || []).every((s: string) => !/Corte/.test(s)) && /Pezinho/.test(j.reply), [j.reply, j.state?.services])
  const j2 = await turno({ contexto: ctxCliente('Joel Teste'), vagas, msg: 'Quero fazer só o pé do cabelo às 19:30', ai: { intent: 'book', reply: 'Certo.', updates: { date: dia1, time: '19:30' } } })
  checar('233d só o pé do cabelo', !/Corte/.test(j2.reply) && /Pezinho/.test(j2.reply), [j2.reply, j2.state?.services])

  const fut = [{ id: 'b233t', booking_date: dia2, start_time: '13:30:00', service_name: 'Corte de cabelo', service_price: 50, duration_minutes: 40, status: 'confirmed' }]
  const hT = [{ role: 'user', content: 'Perfeito!' }, { role: 'assistant', content: 'Já está reservado, Tomas: amanhã às 13:30 (Corte de cabelo). Te espero!' }]
  const t = await turno({ contexto: ctxCliente('Tomas Teste'), vagas, futuros: fut, history: hT, state: { completed: true }, msg: 'eu tô esperando um compromisso amanhã às 13:00 será que posso te deixar confirmado até as 19:00?', ai: { intent: 'availability', reply: 'Vou ver.', updates: { date: dia2, time: '13:00' } } })
  checar('233e pede prazo para confirmar: mantém a reserva', /13:30/.test(t.reply) && /19:00/.test(t.reply) && !/ocupado|14:/.test(t.reply), t.reply)
  const t2 = await turno({ contexto: ctxCliente('Tomas Teste'), vagas, futuros: fut, history: hT, state: { completed: true }, msg: 'Posso confirmar mais tarde?', ai: { intent: 'availability', reply: 'Vou ver.', updates: {} } })
  checar('233f confirmar mais tarde', /13:30/.test(t2.reply) && /reservado/.test(t2.reply), t2.reply)
  const t3 = await turno({ contexto: ctxCliente('Tomas Teste'), vagas, futuros: fut, history: hT, state: { completed: true }, msg: 'Confirmado, até amanhã às 13:30', ai: { intent: 'other', reply: 'Até amanhã!', updates: {} } })
  checar('233g confirmação comum não cai aqui', !/me avise/.test(t3.reply), t3.reply)

  const hF = [{ role: 'user', content: 'É pq a minha eu quero só baixar e redesenhar fica quanto ?' }, { role: 'assistant', content: 'Para só baixar e redesenhar, a Barba Express fica R$ 35,00 (só na máquina, sem navalha e sem toalha quente). Se quiser, posso verificar um horário para você.' }]
  const f = await turno({ contexto: {}, nomeWhats: 'Fausto', vagas, history: hF, state: { date: dia1, services: ['Barba Express'], servicos_escolhidos: ['Barba Express'] }, msg: 'Mais redesenhar sem navalha ?', ai: { intent: 'availability', reply: 'Vou ver.', updates: {} } })
  checar('233h "sem navalha?" é respondida', /máquina/.test(f.reply) && /navalha com toalha quente/.test(f.reply) && (f.state?.services || []).join() === 'Barba Express', [f.reply, f.state?.services])

  const a = await turno({ contexto: ctxCliente('Ari Teste'), vagas, msg: 'Olá Juliano boa tarde tudo bem ? Vc teria horário para fazer um relaxamento as 18:00 hs ?', ai: { intent: 'book', reply: 'Certo.', updates: { services: ['Alisamento / Relaxamento'], date: dia1, time: '18:00' } } })
  checar('233i relaxamento é serviço dito', !/corte ou corte/i.test(a.reply) && /Relaxamento/.test(a.reply), a.reply)
  const a2 = await turno({ contexto: ctxCliente('Ari Teste'), vagas, msg: 'Teria horário para fazer um relaxamento as 18:00 hs ?', ai: { intent: 'availability', reply: 'Certo.', updates: { date: dia1, time: '18:00' } } })
  checar('233j relaxamento mesmo sem o modelo ler', !/corte ou corte/i.test(a2.reply) && (a2.state?.services || []).join() === 'Alisamento / Relaxamento', [a2.reply, a2.state?.services])
  console.log('   233:', [n1, n2, j, j2, t, t2, t3, f, a, a2].map((x) => x.reply).join('\n        --- '))
}
// 234. v29.448.0 — caso Kelvin (31/12/2026): cancelar o horário de outra pessoa, marcado em outro telefone. Nomes fictícios.
{
  const dele = [{ id: 'b234', booking_date: hoje, start_time: '23:45:00', service_name: 'Corte + Lavagem', customer_name: 'Nícolas Souza', status: 'confirmed' }]
  const base = { contexto: ctxCliente('Kleber Teste'), futurosDe: { '5535900000002': dele }, nomes: [{ id: 'b234', customer_name: 'Nícolas Souza' }, { id: 'meu', customer_name: 'Kleber Teste' }], fechamento: { [hoje]: '23:59' } }
  const ia = { intent: 'cancel', reply: 'Certo.', updates: {} }
  const a = await turno({ ...base, ai: ia, msg: 'Oi, Dwight, bom dia, tudo bem? Dwight, você consegue cancelar o do Nicholas hoje? A gente tá muito atarefado aqui e não vai ter como ele fazer a barba.' })
  checar('234a pede o número em que está o agendamento', /horário do Nicholas/.test(a.reply) && /número de WhatsApp/.test(a.reply) && !/não precisa cancelar/.test(a.reply) && !cancelou(a) && !a.handoff, a.reply)
  const b = await turno({ ...base, ai: ia, state: a.state, msg: 'Oi, Dwight. O Nicholas pediu pra mim cancelar o cabelo dele porque a gente não vai conseguir aí, tá bom?' })
  checar('234b repetiu o pedido: só falta o número', /Só falta o número/.test(b.reply) && b.reply !== a.reply && !cancelou(b), b.reply)
  const b2 = await turno({ ...base, ai: { intent: 'other', reply: 'Certo.', updates: {} }, state: a.state, msg: 'O do nicholas' })
  checar('234c "O do nicholas"', /Só falta o número/.test(b2.reply), b2.reply)
  const d = await turno({ ...base, ai: { intent: 'other', reply: 'Certo.', updates: {} }, state: a.state, msg: '35 90000-0002' })
  const rpcD = d.chamadas.find((x: any) => x.alvo === 'whatsapp_cancel_booking')
  checar('234d número e nome batem: cancela o dele', rpcD?.args?.p_phone === '5535900000002' && rpcD?.args?.p_booking_id === 'b234' && /Pronto, cancelei o horário do Nicholas: hoje às 23:45/.test(d.reply) && !d.state?.pending_cancel_terceiro, [d.reply, rpcD])
  const e = await turno({ ...base, ai: { intent: 'other', reply: 'Certo.', updates: {} }, state: { pending_cancel_terceiro: { nome: 'Pedro', de: 'do', at: new Date().toISOString() } }, msg: '35 90000-0002' })
  checar('234e nome não bate: não cancela, não conta de quem é, avisa o Juliano', !cancelou(e) && e.handoff === true && /avisei o Juliano/.test(e.reply) && !/colas|23:45/.test(e.reply) && e.saidas.some((s: any) => /send-push/.test(s.url)), e.reply)
  const f = await turno({ ...base, ai: { intent: 'other', reply: 'Certo.', updates: {} }, state: a.state, msg: '11 90000-0003' })
  checar('234f número sem reserva: pede para conferir', /Não encontrei horário marcado nesse número/.test(f.reply) && f.state?.pending_cancel_terceiro?.tentou === true && !f.handoff, f.reply)
  const g = await turno({ ...base, ai: { intent: 'other', reply: 'Certo.', updates: {} }, state: a.state, msg: 'Não tenho o número dele aqui' })
  checar('234g não sabe o número: Juliano cancela', g.handoff === true && /avisei o Juliano para cancelar o horário do Nicholas/.test(g.reply), g.reply)
  const meu = [{ id: 'meu', booking_date: dia1, start_time: '16:45:00', service_name: 'Corte de cabelo', status: 'confirmed' }]
  const h = await turno({ ...base, futuros: meu, ai: ia, msg: 'Cancela o do Nicholas por favor' })
  checar('234h quem pede tem horário próprio: o dele NÃO é cancelado', !cancelou(h) && /número de WhatsApp/.test(h.reply) && /continua reservado/.test(h.reply), h.reply)
  const h2 = await turno({ ...base, futuros: meu, ai: ia, state: h.state, msg: 'Pode cancelar o meu' })
  checar('234i "pode cancelar o meu": cancela o próprio', cancelou(h2), h2.reply)
  const i = await turno({ ...base, futuros: [{ ...dele[0], booking_date: dia1 }], ai: ia, msg: 'Cancela o do Nicholas por favor' })
  checar('234j o Nicholas está neste número: cancela direto', cancelou(i) && !/número de WhatsApp/.test(i.reply), i.reply)
  const j = await turno({ ...base, ai: ia, msg: 'Quero cancelar meu horário de hoje' })
  checar('234k horário próprio marcado com outro número', /neste número/.test(j.reply) && /com DDD/.test(j.reply) && !cancelou(j), j.reply)
  const p = await turno({ contexto: ctxCliente('Kleber Teste'), futuros: [{ id: 'hj', booking_date: hoje, start_time: '23:50:00', service_name: 'Corte de cabelo', status: 'confirmed' }], ai: { intent: 'other', reply: 'Certo.', updates: {} }, msg: '🎙️ Oi, boa tarde, tudo bem? Você vai conseguir me atender pontualmente às 11h50? É que eu vou colocar um bolo no forno agora.' })
  checar('234l "pontualmente?" é respondida', /segue às 23:50/.test(p.reply) && /te avisa/.test(p.reply), p.reply)
  const fe = await turno({ contexto: {}, nomeWhats: 'Flavio', vagas: { [dia1]: ['08:30', '11:00', '13:30'] }, state: { date: dia1 }, history: [{ role: 'user', content: 'Tem horário livre pra hj?' }, { role: 'assistant', content: 'Poxa, Flavio, hoje a agenda já está cheia. Se preferir garantir, tenho 08:30, 11:00 ou 13:30.' }], ai: { intent: 'availability', reply: 'Certo.', updates: { date: dia1, time: '11:00' } }, msg: '11 horas então pode ser?\nJá me salvaria' })
  checar('234m só falta o serviço: diz que o número já reserva', !reservou(fe) && /É corte ou corte \+ barba\?/.test(fe.reply) && /Responda com o número para eu reservar/.test(fe.reply), fe.reply)
  console.log('   234:', [a, b, b2, d, e, f, g, h, h2, i, j, p].map((x) => x.reply).join('\n        --- '))
}
console.log(`\n${ok} ok, ${falhou} falharam`)
if (falhou) Deno.exit(1)
