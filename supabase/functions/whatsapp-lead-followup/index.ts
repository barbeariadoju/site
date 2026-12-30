import '../_shared/sem-contato.ts' // v29.317.0: nunca contatar (no_contact_at)
import '../_shared/sem-equipe.ts' // v29.434.0: marketing nunca vai para a equipe (professionals)
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { semEmoji } from '../_shared/sem-emoji.ts'
import { primeiroNome } from '../_shared/primeiro-nome.ts'

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json; charset=utf-8' } })

const requiredSecret = (name: string) => {
  const value = Deno.env.get(name)?.trim()
  if (!value) throw new Error(`Secret ausente: ${name}`)
  return value
}

const fetchWithTimeout = async (url: string | URL, init: RequestInit, timeoutMs = 15000) => {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), timeoutMs)
  try {
    return await fetch(url, { ...init, signal: controller.signal })
  } finally {
    clearTimeout(timeout)
  }
}

const formatDateBR = (value: any) => {
  const iso = String(value || '').slice(0, 10)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return ''
  const [y, m, d] = iso.split('-')
  return `${d}/${m}/${y}`
}
const firstName = (value: any) => primeiroNome(value, '')

// v28.31.0: dois estágios de follow-up pra lead que sumiu sem agendar (pedido do
// Juliano, 31/07/2026) — nudge 1 depois de 2h de silêncio, pesquisa de motivo no dia
// seguinte se ainda não respondeu. "greeting" (cliente só mandou "oi" e sumiu) usa o
// contexto comercial real (agendamento ativo ou última visita) em vez de pesquisa de
// motivo — não faz sentido perguntar "por que não agendou" pra quem nem chegou a
// pedir um serviço.
const NUDGE1_AFTER_MS = 2 * 60 * 60 * 1000
// v29.71.0 (caso Fernando, 25/08): quem pediu pra marcar e sumiu no meio da conversa recebe
// um toque leve já aos ~30 min ("ainda estou por aqui" + o site como alternativa) — pedido
// do Juliano; os demais kinds continuam esperando as 2h de sempre.
const BOOKING_INTENT_AFTER_MS = 30 * 60 * 1000
const NUDGE2_AFTER_MS = 20 * 60 * 60 * 1000
const MAX_LOOKBACK_MS = 5 * 24 * 60 * 60 * 1000
// Cliente só é "reativável" por visita antiga se já passaram pelo menos esses dias —
// evita mandar "quer marcar de novo?" pra quem esteve na barbearia ontem.
const MIN_DAYS_SINCE_VISIT = 15

Deno.serve(async (request: Request) => {
  const expected = Deno.env.get('WHATSAPP_WEBHOOK_SECRET')?.trim() || ''
  const provided = request.headers.get('x-webhook-secret') || ''
  if (!expected || provided !== expected) return json({ error: 'Não autorizado.' }, 401)
  // v29.21.0 / v29.26.0 - guarda local de horario (20h-8h). A JANELA COMPLETA de contato
  // (domingo e feriado nunca; sabado ate 15h; demais dias 8h-20h) e aplicada no AGENDADOR,
  // pela migration 110: o cron so chama esta function quando public.juia_quiet_now() e falso.
  // Regra em um lugar so; isto aqui e apenas rede de seguranca para disparo manual.
  const quietHour = Number(new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', hour: '2-digit', hourCycle: 'h23' }).format(new Date()))
  if (quietHour >= 20 || quietHour < 8) return json({ ok: true, quiet_hours: true })

  const supabaseUrl = requiredSecret('SUPABASE_URL')
  const serviceRoleKey = requiredSecret('SUPABASE_SERVICE_ROLE_KEY')
  const evolutionApiUrl = requiredSecret('EVOLUTION_API_URL')
  const evolutionApiKey = requiredSecret('EVOLUTION_API_KEY')
  const evolutionInstance = requiredSecret('EVOLUTION_INSTANCE_NAME')
  const admin = createClient(supabaseUrl, serviceRoleKey, { auth: { persistSession: false, autoRefreshToken: false } })

  // Formato canônico da Evolution: sempre com DDI 55. Leads vêm do remoteJid (já com 55),
  // mas a oferta de vaga da lista de espera usa waitlist.customer_phone, que pode vir do
  // site com 10-11 dígitos — envio sem normalizar falha SILENCIOSO na Evolution (caso
  // real na confirmação de presença, 2026-08-04: 0/3 sem 55 vs 373/373 com 55).
  const toWhatsNumber = (raw: string) => {
    const digits = String(raw || '').replace(/\D/g, '')
    if ((digits.length === 12 || digits.length === 13) && digits.startsWith('55')) return digits
    if (digits.length === 10 || digits.length === 11) return `55${digits}`
    return digits
  }

  // v29.221.0 — caso Newton (21/09/2026, 08h00): no mesmo minuto saíram "Abriu vaga de novo…" (vaga
  // reaberta) e "seu horário ainda NÃO ficou reservado" (1º toque) — dois robôs desta rodada, cada um
  // com a sua regra certa, somando duas mensagens seguidas. Uma mensagem por telefone por rodada: o
  // que não saiu agora sai na próxima, se ainda fizer sentido.
  const jaMandouNestaRodada = new Set<string>()
  // v29.239.0 — caso Paulo (26/09/2026): 08h00 "Abriu vaga de novo hoje… quer que eu reserve?" e, na rodada
  // seguinte, 08h15, "acabamos não fechando o agendamento, pode me dizer o motivo?". A trava acima só vale
  // dentro da mesma rodada. Robô que falou com o cliente nas últimas 3 h sem resposta dele: nudge e
  // pesquisa esperam.
  const roboFalouHaPouco = async (phone: string): Promise<boolean> => {
    const chave = chaveFone(phone)
    if (chave.length !== 8) return false
    const { data } = await admin.from('whatsapp_messages').select('direction, sent_by')
      .like('phone', `%${chave}`).gte('created_at', new Date(Date.now() - 3 * 3600 * 1000).toISOString())
      .order('created_at', { ascending: false }).limit(1)
    const ultima = data && data[0]
    return Boolean(ultima && ultima.direction === 'out' && ultima.sent_by === 'bot')
  }
  const chaveFone = (raw: string) => String(raw || '').replace(/\D/g, '').slice(-8)
  const sendWhatsapp = async (to: string, textBody: string) => {
    const number = toWhatsNumber(to)
    jaMandouNestaRodada.add(chaveFone(number))
    const sendResponse = await fetchWithTimeout(`${evolutionApiUrl}/message/sendText/${evolutionInstance}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', apikey: evolutionApiKey },
      body: JSON.stringify({ number, text: semEmoji(textBody) }),
    })
    const sendData = await sendResponse.json().catch(() => ({}))
    const sentMessageId = String(sendData?.key?.id || '') || null
    await admin.from('whatsapp_messages').insert({ phone: number, direction: 'out', body: semEmoji(textBody), sent_by: 'bot', evolution_message_id: sentMessageId })
  }

  // Um cliente que já foi cuidado (booking real criado depois da conversa abandonada, ou
  // handoff pra humano em andamento) não deve receber nudge nenhum — resolve/apaga o lead.
  // v28.48.6: comparação de telefone via phone_match_key (RPC lead_booking_exists,
  // migration 083) — a igualdade exata (eq) falhou em caso real: lead com DDI 55 (do
  // remoteJid) vs booking sem 55 → a JuIA mandou "ainda tem interesse?" pro Guilherme
  // 1h depois de ele ser ATENDIDO (04/08/2026).
  const isResolved = async (phone: string, lastMessageAt: string, kind = ''): Promise<boolean> => {
    const { data: hasBooking } = await admin.rpc('lead_booking_exists', { p_phone: phone, p_since: lastMessageAt })
    if (hasBooking === true) return true
    // v29.338.0 — caso Yuri (03/11/2026): cortou às 17h, na pesquisa disse "Depois reservo, obrigado." e às 8h
    // do dia seguinte levou "só passando pra saber se ainda tem interesse em Corte de cabelo". O lead nasceu da
    // conversa da pesquisa, DEPOIS do atendimento, então o booking não contava como "criado depois". Quem foi
    // atendido há menos de MIN_DAYS_SINCE_VISIT dias, ou já tem horário marcado, não é lead a cobrar: o convite
    // de retorno cuida dele no tempo certo. O "oi" solto (greeting) segue a regra própria lá embaixo.
    if (kind !== 'greeting') {
      const { data: upcoming } = await admin.rpc('phone_upcoming_bookings', { p_phone: phone })
      if (Array.isArray(upcoming) && upcoming.length) return true
      const { data: ctx } = await admin.rpc('get_customer_commercial_context', { p_phone: phone })
      if (ctx?.last_visit) {
        const dias = Math.floor((Date.now() - new Date(String(ctx.last_visit) + 'T12:00:00-03:00').getTime()) / 86400000)
        if (dias < MIN_DAYS_SINCE_VISIT) return true
      }
    }
    const { data: conv } = await admin
      .from('whatsapp_conversations')
      .select('human_takeover, human_takeover_at')
      .eq('phone', phone)
      .maybeSingle()
    if (conv?.human_takeover) return true
    // v28.71.0 — CASO TATIANE (07/08/2026): a cliente disse "meu marido vai levar meu filho,
    // não sei ainda o melhor horário, te mando mensagem antes", e o Juliano respondeu na mão
    // "Combinado fico no aguardo" às 11:44. Mesmo assim saíram DOIS nudges automáticos
    // (12:30 e 15:00) cutucando quem já tinha sido atendido e já tinha dito que retornaria.
    // Motivo: a flag human_takeover estava FALSE, embora human_takeover_at marcasse 11:44 —
    // responder pelo WhatsApp não liga a flag. Confiar só nela deixa passar todo caso em que
    // o Juliano assume a conversa manualmente, que é o mais comum.
    // Sinal confiável: existir mensagem enviada POR HUMANO (sent_by='human'). Se ele falou,
    // a conversa é dele — robô nenhum entra por cima.
    const { data: humanReply } = await admin
      .from('whatsapp_messages')
      .select('id')
      .eq('phone', phone)
      .eq('direction', 'out')
      .eq('sent_by', 'human')
      .gte('created_at', new Date(Date.now() - 72 * 3600 * 1000).toISOString())
      .limit(1)
    if (humanReply && humanReply.length > 0) return true
    // A data preenchida também vale, mesmo com a flag desligada.
    if (conv?.human_takeover_at && Date.now() - new Date(conv.human_takeover_at).getTime() < 72 * 3600 * 1000) return true
    // v29.138.0 (caso Sharles, 05/09/2026): entrou na lista de espera às 11h37 e às 13h45
    // levou "vi que você estava procurando horário e a gente acabou não fechando". Quem está
    // na lista foi cuidado — o robô da lista avisa quando abrir vaga; o nudge não entra.
    const chave = String(phone || '').replace(/\D/g, '').slice(-8)
    if (chave.length === 8) {
      const { data: naLista } = await admin
        .from('waitlist')
        .select('id')
        .in('status', ['esperando', 'avisado'])
        .eq('phone_key', chave)
        .gte('created_at', new Date(Date.now() - 48 * 3600 * 1000).toISOString())
        .limit(1)
      if (naLista && naLista.length > 0) return true
    }
    // v29.264.0 — caso Mauricio (29/09/2026, 16h15): disse "2 — Agora não" ao convite de retorno e,
    // três horas depois, levou "seu horário pra Corte + Barba Express ainda NÃO ficou reservado".
    // Quem recusou ou adiou o convite depois da conversa foi cuidado; e conversa sem serviço nem dia
    // em andamento não tem "horário que não ficou reservado" pra cobrar. Só pra lead de horário
    // (lista de espera e "oi" solto seguem as regras de cima).
    if (kind !== 'availability' && kind !== 'booking_intent') return false
    const { data: conviteFechado } = await admin
      .from('return_invites')
      .select('id')
      .eq('phone', phone)
      .in('status', ['declined', 'deferred'])
      .gte('responded_at', new Date(new Date(lastMessageAt).getTime() - 6 * 3600 * 1000).toISOString())
      .limit(1)
    if (conviteFechado && conviteFechado.length > 0) return true
    const { data: convSt } = await admin.from('whatsapp_conversations').select('state').eq('phone', phone).maybeSingle()
    const st = (convSt?.state || {}) as Record<string, unknown>
    if (convSt && !st.date && !(Array.isArray(st.services) && st.services.length)) return true
    // v29.349.0 — caso Cláudio (06/11/2026): recusou os horários ("Não", "Obrigado", "nenhum deles :/") às 09h47 e
    // às 12h00 levou "Seu horário ainda não ficou reservado". Se a última fala do cliente foi recusa, não há o que cobrar.
    const { data: ultimaDele } = await admin.from('whatsapp_messages').select('body')
      .eq('phone', phone).eq('direction', 'in').order('created_at', { ascending: false }).limit(1)
    const txt = String(ultimaDele?.[0]?.body || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').trim()
    if (/^(nao|n|nada|infelizmente nao)([ ,.!]+(obrigad\w*|valeu|vlw|mesmo|serve|da))*[ .!:/(]*$|^nenhum\b|^(nao|n) (serve|da|rola|consigo|posso)\b|^obrigad\w*[ .!]*$|\b((fica|deixa|deixo|vou deixar) (pra|para) (a |uma )?(proxima|outra vez)|deixa pra la|vou deixar|outro dia eu (marco|vejo))\b/.test(txt)) return true // v29.351.0: "deixa pra a proxima" (caso Leia)
    return false
  }

  const now = Date.now()
  let nudge1Sent = 0, nudge1Skipped = 0, nudge2Sent = 0, nudge2Skipped = 0, reopenedSent = 0, reopenedSkipped = 0, waitlistOfferSent = 0, waitlistOfferSkipped = 0

  // --- Item 1 (fechar o loop da lista de espera, v28.40.0): o trigger
  // bookings_notify_waitlist_slot_reopened marca status='avisado' + offered_date/
  // offered_start_time sozinho quando um horário livre casa com quem está esperando
  // (de QUALQUER origem de cancelamento/reagendamento, e só quando a duração do
  // serviço realmente cabe no horário liberado). Este bloco só manda a mensagem
  // proativa perguntando se ainda quer aquele horário — a resposta (sim/não) é
  // tratada no whatsapp-webhook, nunca cria agendamento sozinho aqui.
  const { data: waitlistOffers, error: waitlistOffersError } = await admin
    .from('waitlist')
    .select('id, customer_name, customer_phone, service_name, offered_date, offered_start_time, created_at')
    .eq('status', 'avisado')
    .not('offered_date', 'is', null)
    .not('offered_start_time', 'is', null)
    .is('notified_at', null)

  if (waitlistOffersError) { console.error('[whatsapp-lead-followup] waitlist_offers', waitlistOffersError) }

  const todayBRTOffer = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date())
  for (const offer of waitlistOffers || []) {
    try {
      const name = firstName(offer.customer_name)
      const dateLabel = formatDateBR(offer.offered_date)
      const timeLabel = String(offer.offered_start_time).slice(0, 5)
      // v29.239.0 (caso Sérgio, 26/09/2026): quem já tem horário no dia só recebe vaga ANTES dele (o banco
      // filtra, migração 176) e a mensagem diz o que acontece no "sim": o horário dele é passado pra mais
      // cedo, não vira um segundo agendamento.
      const chaveOf = String(offer.customer_phone || '').replace(/\D/g, '').slice(-8)
      // v29.445.0 — caso Rafael (28/12/2026, 17h00): entrou na lista às 9h, marcou para o dia seguinte e às 17h ouviu "Vagou um horário
      // hoje às 17:05". Quem marcou outro dia DEPOIS de entrar na lista já está resolvido; e vaga em menos de 20 min não se oferece.
      const { data: marcouDepois } = await admin.from('bookings').select('id').eq('phone_key', chaveOf)
        .gte('booking_date', todayBRTOffer).neq('booking_date', offer.offered_date).in('status', ['pending', 'confirmed'])
        .gt('created_at', offer.created_at).limit(1)
      const emCima = Date.parse(`${String(offer.offered_date).slice(0, 10)}T${timeLabel}:00-03:00`) - Date.now() < 20 * 60000
      if ((marcouDepois && marcouDepois.length) || emCima) {
        await admin.from('waitlist').update({ status: marcouDepois && marcouDepois.length ? 'expirado' : 'esperando', offered_date: null, offered_start_time: null, notified_at: null, updated_at: new Date().toISOString() }).eq('id', offer.id)
        waitlistOfferSkipped++
        continue
      }
      const { data: jaNoDia } = await admin.from('bookings').select('start_time').eq('phone_key', chaveOf)
        .eq('booking_date', offer.offered_date).in('status', ['pending', 'confirmed']).order('start_time').limit(1)
      const atual = jaNoDia && jaNoDia[0] ? String(jaNoDia[0].start_time).slice(0, 5) : null
      if (atual && atual <= timeLabel) {
        await admin.from('waitlist').update({ status: 'esperando', offered_date: null, offered_start_time: null, notified_at: null, updated_at: new Date().toISOString() }).eq('id', offer.id)
        waitlistOfferSkipped++
        continue
      }
      await sendWhatsapp(offer.customer_phone, atual
        ? `Olá${name ? `, ${name}` : ''}. Abriu um horário mais cedo ${offer.offered_date === todayBRTOffer ? 'hoje' : `no dia ${dateLabel}`}: às ${timeLabel}, antes do seu das ${atual}. Quer que eu passe o seu horário para as ${timeLabel}? Responda *sim* ou *não* — se for não, o das ${atual} continua garantido.`
        // v29.289.0 (pedido do Juliano, caso Frei 09/10/2026): a oferta já diz o que cabe no horário que
        // abriu (o banco só oferece se o serviço da espera cabe), para o "sim" ser a reserva e pronto.
        : `Boa notícia${name ? `, ${name}` : ''}! Vagou um horário ${offer.offered_date === todayBRTOffer ? 'hoje' : `no dia ${dateLabel}`} às ${timeLabel} e consigo te atender para ${offer.service_name ? `o ${offer.service_name}` : 'o corte de cabelo'}. Posso confirmar? Responda *sim* ou *não*.`)
      await admin.from('waitlist').update({ notified_at: new Date().toISOString(), updated_at: new Date().toISOString() }).eq('id', offer.id)
      waitlistOfferSent++
    } catch (error) {
      console.error('[whatsapp-lead-followup] waitlist_offer falhou', offer.customer_phone, error)
      waitlistOfferSkipped++
    }
  }

  // --- Item 1b (v29.51.0, caso Stevan 19/08): resgate de lista de espera VENCIDA.
  // O trigger de cancelamento só cobre vaga que ABRE; quando o dia lotado simplesmente
  // passa, a entrada ficava 'esperando' pra sempre (Marcio esperava desde 08/08 sem
  // ninguém saber). Agora: dia pedido passou → se foi há até 2 dias e HOJE tem horário
  // compatível, manda oferta de resgate (sem expor quantidade de horários — regra do
  // Juliano, 20/08); se é mais velho que isso, expira em silêncio.
  const todayBRT = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date())
  const twoDaysAgoBRT = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date(now - 2 * 86400000))
  const { data: staleWaitlist, error: staleWaitlistError } = await admin
    .from('waitlist')
    .select('id, customer_name, customer_phone, service_name, duration_minutes, preferred_date, created_at')
    .eq('status', 'esperando')
    .lt('preferred_date', todayBRT)
  if (staleWaitlistError) { console.error('[whatsapp-lead-followup] stale_waitlist', staleWaitlistError) }
  for (const entry of staleWaitlist || []) {
    try {
      if (entry.preferred_date < twoDaysAgoBRT) {
        await admin.from('waitlist').update({ status: 'expirado', updated_at: new Date().toISOString() }).eq('id', entry.id)
        continue
      }
      if (await isResolved(entry.customer_phone, entry.created_at)) {
        await admin.from('waitlist').update({ status: 'expirado', updated_at: new Date().toISOString() }).eq('id', entry.id)
        continue
      }
      const { data: slotsData } = await admin.rpc('get_available_slots', { p_date: todayBRT, p_duration_minutes: entry.duration_minutes || 30 })
      const slots = (slotsData || []).map((x: any) => String(x.slot_time).slice(0, 5))
      if (!slots.length) continue // tenta de novo na próxima rodada; expira quando envelhecer
      const sample = [slots[0], slots[Math.floor(slots.length / 3)], slots[Math.floor(slots.length * 2 / 3)], slots[slots.length - 1]].filter((v, i, a) => !!v && a.indexOf(v) === i)
      const phrase = slots.length <= 4 ? slots.join(', ') : `entre ${slots[0]} e ${slots[slots.length - 1]} — por exemplo ${sample.join(', ')}`
      const name = firstName(entry.customer_name)
      await sendWhatsapp(entry.customer_phone, `Oi${name ? `, ${name}` : ''}! 😊 Aqui é da Barbearia do Ju. Você pediu pra eu avisar quando abrisse vaga${entry.service_name ? ` pro seu ${entry.service_name}` : ''} — hoje consigo te encaixar: tenho horário ${phrase}. Me diz o horário que prefere que eu já deixo reservado pra você 💈`)
      await admin.from('waitlist').update({ status: 'avisado', offered_date: todayBRT, notified_at: new Date().toISOString(), updated_at: new Date().toISOString() }).eq('id', entry.id)
      waitlistOfferSent++
    } catch (error) {
      console.error('[whatsapp-lead-followup] stale_waitlist falhou', entry.customer_phone, error)
      waitlistOfferSkipped++
    }
  }

  // --- Vaga reaberta (v28.34.0): o trigger bookings_notify_leads_slot_reopened marca
  // slot_reopened_at sozinho quando um agendamento que ocupava a data que este lead
  // queria (kind='availability', date_interest) é cancelado ou reagendado pra outro dia
  // — de QUALQUER origem (admin, site, WhatsApp, auto-cancelamento por falta de
  // confirmação). Este bloco só lê a marca e avisa o cliente; não precisa saber quem
  // liberou a vaga nem por quê.
  const { data: reopenedLeads, error: reopenedError } = await admin
    .from('conversation_leads')
    .select('phone, customer_name, date_interest, service_interest, last_message_at, followup_stage')
    .not('slot_reopened_at', 'is', null)
    .is('slot_reopened_notified_at', null)
    .is('resolved_at', null)

  if (reopenedError) { console.error('[whatsapp-lead-followup] reopened', reopenedError); return json({ error: reopenedError.message }, 500) }

  for (const lead of reopenedLeads || []) {
    try {
      if (jaMandouNestaRodada.has(chaveFone(lead.phone))) continue
      if (await isResolved(lead.phone, lead.last_message_at, 'availability')) {
        await admin.from('conversation_leads').update({ slot_reopened_notified_at: new Date().toISOString() }).eq('phone', lead.phone)
        continue
      }
      // v29.182.0 (caso Amanda, 12/09/2026, 10h00): saiu "abriu uma vaga de novo pra 15/09/2026"
      // sem ninguém ter conferido a agenda — a marca era de um cancelamento de HOJE (07h57), a data
      // do lead tinha mudado às 09h59, e às 10h00 a vaga de hoje já nem existia mais. Agora: dia
      // passado ou sem vaga real = não avisa (e limpa a marca, pra uma reabertura de verdade poder
      // avisar depois). Com vaga, a mensagem traz os horários e o dia em português.
      // v29.294.0 — casos Bruno e Alessandra (19/10/2026, 08h00): três dias depois da pesquisa "por que não
      // fechou?" (sem resposta), saiu "Abriu vaga de novo amanhã, que era o dia que você queria". Mentira dupla:
      // a terça foi o dia que a JuIA OFERECEU (o pedido era sábado, dia de viagem), e a vaga não tinha "aberto de
      // novo". Lead que já recebeu a pesquisa está encerrado: a terceira mensagem sem resposta não sai.
      if (Number(lead.followup_stage || 0) >= 2) {
        await admin.from('conversation_leads').update({ slot_reopened_notified_at: new Date().toISOString() }).eq('phone', lead.phone)
        reopenedSkipped++
        continue
      }
      const dateISO = String(lead.date_interest || '').slice(0, 10)
      if (!dateISO || dateISO < todayBRT) {
        await admin.from('conversation_leads').update({ slot_reopened_at: null, slot_reopened_notified_at: null }).eq('phone', lead.phone)
        reopenedSkipped++
        continue
      }
      const firstService = String(lead.service_interest || '').split(/\s*\+\s*/)[0] || ''
      const { data: svc } = firstService ? await admin.from('services').select('duration_minutes').eq('name', firstService).maybeSingle() : { data: null }
      const dur = Number(svc?.duration_minutes) || 45
      const { data: slotRows } = await admin.rpc('get_available_slots', { p_date: dateISO, p_duration_minutes: dur })
      const slots = (slotRows || []).map((x: any) => String(x.slot_time).slice(0, 5))
      if (!slots.length) {
        await admin.from('conversation_leads').update({ slot_reopened_at: null, slot_reopened_notified_at: null }).eq('phone', lead.phone)
        reopenedSkipped++
        continue
      }
      const amostra = [slots[0], slots[Math.floor(slots.length / 3)], slots[Math.floor(slots.length * 2 / 3)], slots[slots.length - 1]].filter((v, i, a) => !!v && a.indexOf(v) === i)
      const frase = slots.length <= 4 ? slots.join(', ') : `entre ${slots[0]} e ${slots[slots.length - 1]} (por exemplo ${amostra.join(', ')})`
      const amanhaBRT = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date(Date.now() + 24 * 3600 * 1000))
      const diaLabel = dateISO === todayBRT ? 'hoje' : dateISO === amanhaBRT ? 'amanhã' : `pra ${formatDateBR(dateISO)}`
      const name = firstName(lead.customer_name)
      await sendWhatsapp(lead.phone, `Boa notícia${name ? `, ${name}` : ''}! Abriu vaga ${diaLabel}${lead.service_interest ? ` para ${lead.service_interest}` : ''}, o dia que a gente tinha conversado: tenho ${frase}. Quer que eu reserve um horário pra você?`)
      await admin.from('conversation_leads').update({ slot_reopened_notified_at: new Date().toISOString() }).eq('phone', lead.phone)
      reopenedSent++
    } catch (error) {
      console.error('[whatsapp-lead-followup] reopened falhou', lead.phone, error)
      reopenedSkipped++
    }
  }

  // --- Estágio 1: primeiro toque — booking_intent aos ~30 min, os demais nas 2h ---
  const { data: stage0Leads, error: stage0Error } = await admin
    .from('conversation_leads')
    .select('phone, customer_name, kind, service_interest, last_message_at')
    .eq('followup_stage', 0)
    .is('resolved_at', null)
    .lt('last_message_at', new Date(now - BOOKING_INTENT_AFTER_MS).toISOString())
    .gt('last_message_at', new Date(now - MAX_LOOKBACK_MS).toISOString())

  if (stage0Error) { console.error('[whatsapp-lead-followup] stage0', stage0Error); return json({ error: stage0Error.message }, 500) }

  for (const lead of stage0Leads || []) {
    try {
      if (jaMandouNestaRodada.has(chaveFone(lead.phone)) || await roboFalouHaPouco(lead.phone)) continue
      // v29.71.0: a query acima usa o limiar curto (30 min) pra alcançar o booking_intent;
      // os outros kinds só entram quando completam as 2h de sempre.
      if (lead.kind !== 'booking_intent' && now - new Date(lead.last_message_at).getTime() < NUDGE1_AFTER_MS) continue
      if (await isResolved(lead.phone, lead.last_message_at, lead.kind)) {
        await admin.from('conversation_leads').delete().eq('phone', lead.phone)
        continue
      }
      const name = firstName(lead.customer_name)
      // v29.377.0 — caso Filipe (25/11/2026): às 14h17 ele disse "vou receber só dia 30" e a JuIA respondeu
      // "quando receber, me chama". Às 17h30 saiu "Só passando pra saber se ainda tem interesse em Corte de
      // cabelo". Pedido do Juliano: essa cobrança não sai mais pra ninguém — quase sempre chega na hora
      // errada e fora de contexto. Desligados todos os toques de "ainda tem interesse?" (pergunta de preço,
      // "oi" de cliente antigo, pedido de agendamento que parou, disponibilidade de outro dia). Fica só o
      // aviso do MESMO dia de que o horário não ficou reservado (caso João, 05/09: ele foi achando que estava
      // marcado). Lista de espera e vaga reaberta seguem: nascem de vaga real, não de cobrança.
      const diaDaConversaLead = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date(lead.last_message_at))
      const hojeLead = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date(now))
      if (!(lead.kind === 'availability' && diaDaConversaLead === hojeLead)) {
        await admin.from('conversation_leads').update({ followup_stage: 2, updated_at: new Date().toISOString() }).eq('phone', lead.phone)
        nudge1Skipped++
        continue
      }
      let text = ''
      if (lead.kind === 'booking_intent') {
        // Caso Fernando (25/08): pediu pra marcar, a JuIA perguntou o serviço e ele sumiu —
        // o Juliano teve que notar e intervir na mão. Toque leve, sem cobrança, com o site
        // como alternativa (só aqui, nunca na abertura da conversa).
        text = `Oi${name ? `, ${name}` : ''}! 😊 Ainda estou por aqui se precisar, tá? E se preferir, você também pode agendar direto pelo site — é rapidinho e bem simples: https://www.barbeariadoju.com.br/agendar/ 💈`
      } else if (lead.kind === 'greeting') {
        // Precisa do contexto comercial de verdade (não só o que foi dito na conversa) —
        // agendamento ativo ou última visita, buscados agora, não guardados no lead.
        const { data: upcoming } = await admin.rpc('phone_upcoming_bookings', { p_phone: lead.phone })
        const nextBooking = Array.isArray(upcoming) && upcoming.length ? upcoming[0] : null
        if (nextBooking) {
          text = `Oi${name ? `, ${name}` : ''}! 😊 Vi que você tem um agendamento pra ${formatDateBR(nextBooking.booking_date)} às ${String(nextBooking.start_time).slice(0, 5)} (${nextBooking.service_name}). Precisa de alguma ajuda ou tem alguma dúvida?`
        } else {
          const { data: context } = await admin.rpc('get_customer_commercial_context', { p_phone: lead.phone })
          const lastVisitDaysAgo = context?.last_visit ? Math.floor((now - new Date(String(context.last_visit) + 'T12:00:00-03:00').getTime()) / 86400000) : null
          if (lastVisitDaysAgo !== null && lastVisitDaysAgo >= MIN_DAYS_SINCE_VISIT) {
            const lastServices = String(context?.last_services || '').trim()
            text = `Oi${name ? `, ${name}` : ''}! 😊 Vi que você esteve na barbearia${lastServices ? ` e fez ${lastServices}` : ''}${lastVisitDaysAgo ? ` há ${lastVisitDaysAgo} dias` : ''}. Quer marcar um novo horário?`
          }
        }
        // Nem agendamento ativo, nem visita antiga o suficiente (ou cliente desconhecido) —
        // não manda nada: cliente novo/recente não deve ser cutucado por causa de um "oi".
        if (!text) { await admin.from('conversation_leads').delete().eq('phone', lead.phone); continue }
      } else if (lead.kind === 'availability') {
        // v29.51.0 — reescrita a pedido do Juliano (20/08): a versão antiga ("aqueles
        // horários podem ter mudado") era vaga, não dizia o que fazer e teve 0 respostas
        // em dezenas de envios. Agora: relembra o que a pessoa queria, dá o próximo passo
        // concreto (dizer o dia) e fecha com o benefício real (hora marcada, sem fila).
        // v29.138.0 (caso João, 05/09/2026): ele escolheu 13:00, não respondeu à pergunta do
        // complemento, e este toque saiu vago ("a gente acabou não fechando"). Ele leu como
        // "está fechado", foi às 13:00 e o horário era de outro cliente. O toque agora diz
        // com todas as letras que NADA ficou reservado e pede a confirmação.
        // v29.290.0 — caso Angelo (13/10/2026, 08h00): a conversa parou no sábado e o toque saiu na terça com
        // "seu horário ainda NÃO ficou reservado, a conversa parou antes de eu confirmar" — o Juliano achou ruim:
        // longo, em maiúscula, e fala de um horário de dias atrás. Pedido dele: poucas palavras, sem insistir.
        // No mesmo dia continua dizendo que não reservou (caso João); em outro dia, convite curto pra hoje.
        const hojeSP = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date(now))
        const diaDaConversa = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date(lead.last_message_at))
        const oi = `Oi${name ? `, ${name}` : ''}!`
        if (diaDaConversa === hojeSP) {
          text = `${oi} Seu horário ainda não ficou reservado. Se quiser, me diz qual horário que eu reservo.`
        } else {
          // v29.326.0 — casos Rodrigo e Ronaldo (31/10/2026, 08h00): a JuIA tinha dito na véspera que hoje
          // estava cheio e este toque saiu "hoje tenho alguns horários" — conferia vaga de 30 min, e o
          // pedido era corte (45) e dois cortes (90). Confere com a duração do que ele pediu.
          const nomesPedidos = String(lead.service_interest || '').split(/\s*\+\s*/).filter(Boolean)
          const { data: svcsPedidos } = nomesPedidos.length ? await admin.from('services').select('name, duration_minutes').in('name', nomesPedidos) : { data: [] }
          const durPedida = nomesPedidos.reduce((t, n) => t + (Number((svcsPedidos || []).find((s: any) => s.name === n)?.duration_minutes) || 0), 0) || 45
          const { data: slotsHoje } = await admin.rpc('get_available_slots', { p_date: hojeSP, p_duration_minutes: durPedida })
          const temHoje = Array.isArray(slotsHoje) && slotsHoje.length > 0
          const soBarba = /barba/i.test(lead.service_interest || '') && !/corte|cabelo/i.test(lead.service_interest || '')
          const feito = soBarba ? 'feito a barba' : 'cortado o cabelo'
          text = temHoje
            ? `${oi} Caso ainda não tenha ${feito}, hoje tenho alguns horários e posso te incluir na agenda.`
            : `${oi} Caso ainda não tenha ${feito}, posso te incluir na agenda. É só me dizer o dia.`
        }
      } else {
        text = `Oi${name ? `, ${name}` : ''}! 😊 Só passando pra saber se ainda tem interesse em ${lead.service_interest || 'agendar um horário'} — se quiser, posso já ver um horário pra você.`
      }
      await sendWhatsapp(lead.phone, text)
      await admin.from('conversation_leads').update({ followup_stage: 1, followup_1_sent_at: new Date().toISOString(), updated_at: new Date().toISOString() }).eq('phone', lead.phone)
      nudge1Sent++
    } catch (error) {
      console.error('[whatsapp-lead-followup] nudge1 falhou', lead.phone, error)
      nudge1Skipped++
    }
  }

  // --- Estágio 2 (só price_or_service/availability): pesquisa de motivo, dia seguinte ---
  const { data: stage1Leads, error: stage1Error } = await admin
    .from('conversation_leads')
    .select('phone, service_interest, last_message_at, followup_1_sent_at, kind, slot_reopened_notified_at')
    .eq('followup_stage', 1)
    .is('resolved_at', null)
    .neq('kind', 'greeting')
    .neq('kind', 'booking_intent')
    .lt('followup_1_sent_at', new Date(now - NUDGE2_AFTER_MS).toISOString())
    .gt('followup_1_sent_at', new Date(now - MAX_LOOKBACK_MS).toISOString())

  if (stage1Error) { console.error('[whatsapp-lead-followup] stage1', stage1Error); return json({ error: stage1Error.message }, 500) }

  for (const lead of stage1Leads || []) {
    try {
      if (jaMandouNestaRodada.has(chaveFone(lead.phone)) || await roboFalouHaPouco(lead.phone)) continue
      // Acabou de receber "abriu vaga de novo" (vaga reaberta): perguntar por que não fechou não cabe.
      if (lead.slot_reopened_notified_at && now - new Date(lead.slot_reopened_notified_at).getTime() < 24 * 3600 * 1000) continue
      // v29.43.0 — fila unica de perguntas numeradas: este follow-up tem opcoes 1-4; se o
      // telefone ja tem pesquisa/convite/confirmacao sem resposta, espera o proximo cron.
      {
        const { data: pendente } = await admin.rpc('juia_pending_numeric_question', { p_phone: lead.phone })
        if (pendente && pendente !== 'lead_followup') {
          console.log('[whatsapp-lead-followup] fila unica: adiado', pendente, lead.phone)
          continue
        }
      }

      if (await isResolved(lead.phone, lead.last_message_at, lead.kind)) {
        await admin.from('conversation_leads').delete().eq('phone', lead.phone)
        continue
      }
      // v29.309.0 — caso Vitor (24-27/10/2026): não respondeu à oferta de sábado, levou o toque na segunda às
      // 08h00 e a pesquisa de motivo na terça às 08h00 — dois robôs em dois dias para quem estava calado.
      // Pedido do Juliano: uma mensagem só. Quem não respondeu ao toque não recebe a pesquisa.
      {
        const { data: respondeu } = await admin.from('whatsapp_messages').select('id')
          .like('phone', `%${chaveFone(lead.phone)}`).eq('direction', 'in').gte('created_at', lead.followup_1_sent_at).limit(1)
        if (!respondeu || !respondeu.length) {
          await admin.from('conversation_leads').update({ followup_stage: 2, updated_at: new Date().toISOString() }).eq('phone', lead.phone)
          nudge2Skipped++
          continue
        }
      }
      // v29.294.0 — viagem de 15 a 17/10/2026: seis clientes pediram horário com a barbearia fechada e
      // dois dias depois levaram "por que não fechou o agendamento?". O motivo a gente sabe: estava fechado.
      // Conversa feita em dia fechado (domingo, segunda ou "Fechar o dia inteiro") não recebe a pesquisa.
      {
        const diaConversa = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date(lead.last_message_at))
        const dow = new Date(diaConversa + 'T12:00:00-03:00').getUTCDay()
        const { data: bloqueio } = await admin.from('schedule_blocks').select('id').eq('all_day', true).eq('block_date', diaConversa).limit(1)
        if (dow === 0 || dow === 1 || (bloqueio && bloqueio.length)) {
          await admin.from('conversation_leads').update({ followup_stage: 2, updated_at: new Date().toISOString() }).eq('phone', lead.phone)
          nudge2Skipped++
          continue
        }
      }
      // v29.208.0: o "1️⃣" passava pelo semEmoji como "1⃣" (tecla ainda visível) — número em
      // negrito, como na confirmação de presença. O webhook lê a resposta pelo número/palavra.
      const text = `Olá. Você chegou a perguntar sobre ${lead.service_interest || 'um atendimento'} e acabamos não fechando o agendamento. Para eu melhorar o atendimento, pode me dizer o motivo?\n\n*1* — Não tinha o dia ou horário que eu queria\n*2* — Preço\n*3* — Só estava pesquisando\n*4* — Outro motivo\n\nPode responder com o número ou com suas palavras.`
      await sendWhatsapp(lead.phone, text)
      await admin.from('conversation_leads').update({ followup_stage: 2, followup_2_sent_at: new Date().toISOString(), updated_at: new Date().toISOString() }).eq('phone', lead.phone)
      nudge2Sent++
    } catch (error) {
      console.error('[whatsapp-lead-followup] nudge2 falhou', lead.phone, error)
      nudge2Skipped++
    }
  }

  return json({ ok: true, nudge1_sent: nudge1Sent, nudge1_skipped: nudge1Skipped, nudge2_sent: nudge2Sent, nudge2_skipped: nudge2Skipped, reopened_sent: reopenedSent, reopened_skipped: reopenedSkipped, waitlist_offer_sent: waitlistOfferSent, waitlist_offer_skipped: waitlistOfferSkipped })
})
