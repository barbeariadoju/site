import '../_shared/sem-contato.ts' // v29.317.0: nunca contatar (no_contact_at)
import { digitandoMs, pausaEntreEnvios, timeoutComDigitando } from '../_shared/humano.ts'
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { semEmoji } from '../_shared/sem-emoji.ts'
import { textoAvisoParceiro } from '../_shared/aviso-parceiro.ts'

// v29.396.0 — aviso único do barbeiro parceiro (pedido do Juliano, 04/12/2026: "pros clientes que vierem a
// partir das 16:30 e aos sábados... 1 única vez... que os clientes não se sentissem enganados ao chegar aqui").
// Quem JÁ é cliente e tem horário com o parceiro (partner_notice_candidates) recebe uma vez, para sempre, um
// aviso em nome do Juliano. Cliente de primeira vez não recebe. Quem a JuIA já avisou na confirmação também não.
// Cron bdj-aviso-parceiro a cada 15 min, fora do silêncio da JuIA. A resposta cai na JuIA (regra "Equipe":
// quem fizer questão do Juliano ganha um horário antes das 16h30).
// Corpo opcional: { dry_run: true } devolve a lista e os textos sem mandar nada.

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json; charset=utf-8' } })

const fetchWithTimeout = async (url: string | URL, init: RequestInit, timeoutMs = 15000) => {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), timeoutMs)
  try { return await fetch(url, { ...init, signal: controller.signal }) } finally { clearTimeout(timeout) }
}

const canonicalPhone = (value = '') => {
  const digits = String(value).replace(/\D/g, '')
  if ((digits.length === 12 || digits.length === 13) && digits.startsWith('55')) return digits
  if (digits.length === 10 || digits.length === 11) return `55${digits}`
  return ''
}

// v29.402.0 — caso Anderson (05/12/2026): o aviso só promete "um horário mais cedo" se o Juliano (dono) tiver mesmo uma
// vaga livre, do tamanho do serviço, entre agora (+30 min) e o horário do cliente. Olha até 14 dias; reserva mais longe
// que isso sempre tem dia antes. Na dúvida (erro de consulta), não promete.
async function temVagaDoDonoAntes(admin: any, c: any, hoje: string): Promise<boolean> {
  try {
    const { data: dono } = await admin.from('professionals').select('id').eq('is_owner', true).limit(1)
    const donoId = dono?.[0]?.id
    if (!donoId) return false
    const { data: bk } = await admin.from('bookings').select('duration_minutes').eq('id', c.booking_id).maybeSingle()
    const dur = Number(bk?.duration_minutes) || 40
    const dataCli = String(c.booking_date).slice(0, 10), horaCli = String(c.start_time).slice(0, 5)
    const agora = new Intl.DateTimeFormat('en-GB', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(Date.now() + 30 * 60 * 1000))
    const somar = (iso: string, n: number) => { const d = new Date(iso + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10) }
    for (let i = 0; i < 14; i++) {
      const dia = somar(hoje, i)
      if (dia > dataCli) return false
      const { data: slots } = await admin.rpc('get_available_slots', { p_date: dia, p_duration_minutes: dur })
      for (const s of (slots || []) as any[]) {
        const t = String(s.slot_time).slice(0, 5)
        if (dia === hoje && t < agora) continue
        if (dia === dataCli && t >= horaCli) continue
        const { data: pid } = await admin.rpc('professional_for_slot', { p_date: dia, p_time: t })
        if (pid === donoId) return true
      }
    }
    return true
  } catch (_e) { return false }
}

const LIMITE_POR_RODADA = 4 // ritmo baixo (restrição de 01/10); a rodada é a cada 15 min

Deno.serve(async (request: Request) => {
  if (request.method !== 'POST') return json({ error: 'Método não permitido.' }, 405)
  const expected = Deno.env.get('WHATSAPP_WEBHOOK_SECRET')?.trim() || ''
  if (!expected || request.headers.get('x-webhook-secret') !== expected) return json({ error: 'Não autorizado.' }, 401)
  const hora = Number(new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', hour: '2-digit', hourCycle: 'h23' }).format(new Date()))

  const body = await request.json().catch(() => ({}))
  const dryRun = body?.dry_run === true
  if (!dryRun && (hora >= 20 || hora < 8)) return json({ ok: true, quiet_hours: true })

  const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false, autoRefreshToken: false } })
  const evolutionApiUrl = Deno.env.get('EVOLUTION_API_URL')?.trim() || ''
  const evolutionApiKey = Deno.env.get('EVOLUTION_API_KEY')?.trim() || ''
  const evolutionInstance = Deno.env.get('EVOLUTION_INSTANCE_NAME')?.trim() || ''
  if (!dryRun && (!evolutionApiUrl || !evolutionApiKey || !evolutionInstance)) return json({ error: 'WhatsApp indisponível.' }, 500)

  const hoje = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
  const { data: cands, error } = await admin.rpc('partner_notice_candidates')
  if (error) return json({ error: error.message }, 500)

  const itens: unknown[] = []
  const avisados: string[] = []
  let enviados = 0
  for (const c of (cands || []) as any[]) {
    const number = canonicalPhone(c.phone)
    if (!number) continue
    const julianoTemMaisCedo = await temVagaDoDonoAntes(admin, c, hoje)
    const text = semEmoji(textoAvisoParceiro({ nome: c.customer_name, parceiro: c.parceiro, data: c.booking_date, hora: c.start_time, hoje, julianoTemMaisCedo }))
    if (dryRun) { itens.push({ nome: c.customer_name, data: c.booking_date, hora: c.start_time, text }); continue }
    if (enviados >= LIMITE_POR_RODADA) { itens.push({ nome: c.customer_name, adiado: 'limite_da_rodada' }); continue }
    // Não atravessa uma conversa em andamento: se alguém falou com ele nos últimos 10 min, fica pra próxima rodada.
    const { data: recente } = await admin.from('whatsapp_messages').select('id')
      .like('phone', `%${number.slice(-8)}`)
      .gte('created_at', new Date(Date.now() - 10 * 60 * 1000).toISOString()).limit(1)
    if (recente && recente.length) { itens.push({ nome: c.customer_name, adiado: 'conversa_em_andamento' }); continue }
    const registro = { booking_id: c.booking_id, professional_id: c.professional_id, phone_key: c.phone_key, phone: number, customer_name: c.customer_name }
    try {
      if (enviados > 0) await pausaEntreEnvios()
      const delay = digitandoMs(text)
      const res = await fetchWithTimeout(`${evolutionApiUrl}/message/sendText/${evolutionInstance}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', apikey: evolutionApiKey },
        body: JSON.stringify({ number, text, delay }),
      }, timeoutComDigitando(delay))
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(`Evolution ${res.status}`)
      await admin.from('whatsapp_messages').insert({ phone: number, direction: 'out', body: text, sent_by: 'bot', evolution_message_id: String(data?.key?.id || '') || null })
      await admin.from('whatsapp_conversations').upsert({ phone: number, human_takeover: false, last_message_at: new Date().toISOString(), updated_at: new Date().toISOString() }, { onConflict: 'phone' })
      await admin.from('partner_notices').insert({ ...registro, status: 'sent' })
      enviados++
      avisados.push(String(c.customer_name || '').split(/\s+/)[0])
      itens.push({ nome: c.customer_name, ok: true })
    } catch (e) {
      await admin.from('partner_notices').insert({ ...registro, status: 'failed', error: String(e).slice(0, 300) })
      itens.push({ nome: c.customer_name, ok: false, error: String(e) })
    }
  }

  if (!dryRun && enviados > 0) {
    const pushSecret = Deno.env.get('PUSH_WEBHOOK_SECRET')?.trim()
    if (pushSecret) {
      await fetchWithTimeout(`${Deno.env.get('SUPABASE_URL')}/functions/v1/send-push`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'x-webhook-secret': pushSecret },
        body: JSON.stringify({ custom: { title: 'Aviso do Dwight enviado', body: `${avisados.join(', ')} ${enviados > 1 ? 'foram avisados' : 'foi avisado'} de que o horário é com o Dwight. As respostas chegam pela JuIA.`, url: '/admin-agenda.html?app=1', tag: `aviso-parceiro-${hoje}` } }),
      }).catch(() => {})
    }
  }

  return json({ ok: true, hoje, dry_run: dryRun, enviados, clientes: itens })
})
