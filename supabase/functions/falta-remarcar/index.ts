import '../_shared/sem-contato.ts' // v29.317.0: nunca contatar (no_contact_at)
import '../_shared/sem-equipe.ts' // v29.434.0: nunca para a equipe (professionals)
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { semEmoji } from '../_shared/sem-emoji.ts'
import { digitandoMs, pausaEntreEnvios, timeoutComDigitando } from '../_shared/humano.ts'
import { textoFaltaRemarcar } from '../_shared/falta-remarcar.ts'

// v29.442.0 — quem faltou recebe um convite para remarcar (pedido do Juliano, 26/12/2026). Cron bdj-falta-remarcar a cada
// 5 min, fora do silêncio da JuIA. Quem recebe: absence_message_candidates (migração 253). A resposta cai na JuIA, que já
// sabe o serviço da falta. Corpo opcional { dry_run: true } devolve os textos sem mandar nada.

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json; charset=utf-8' } })

const canonicalPhone = (value = '') => {
  const d = String(value).replace(/\D/g, '')
  if ((d.length === 12 || d.length === 13) && d.startsWith('55')) return d
  return d.length === 10 || d.length === 11 ? `55${d}` : ''
}

Deno.serve(async (request: Request) => {
  if (request.method !== 'POST') return json({ error: 'Método não permitido.' }, 405)
  const expected = Deno.env.get('WHATSAPP_WEBHOOK_SECRET')?.trim() || ''
  if (!expected || request.headers.get('x-webhook-secret') !== expected) return json({ error: 'Não autorizado.' }, 401)
  const dryRun = (await request.json().catch(() => ({})))?.dry_run === true

  const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false, autoRefreshToken: false } })
  if (!dryRun) {
    const { data: silencio, error: erroSilencio } = await admin.rpc('juia_quiet_now')
    if (erroSilencio || silencio) return json({ ok: true, quiet_hours: true })
  }
  const url = Deno.env.get('EVOLUTION_API_URL')?.trim() || ''
  const key = Deno.env.get('EVOLUTION_API_KEY')?.trim() || ''
  const instance = Deno.env.get('EVOLUTION_INSTANCE_NAME')?.trim() || ''
  if (!url || !key || !instance) return json({ error: 'WhatsApp indisponível.' }, 500)

  const { data: lista, error } = await admin.rpc('absence_message_candidates', { p_limit: 2 })
  if (error) { console.error('[falta-remarcar] consulta', error); return json({ error: error.message }, 500) }

  const hoje = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date())
  const results: unknown[] = []
  let enviados = 0
  for (const b of lista || []) {
    const phone = canonicalPhone(b.customer_phone)
    const text = semEmoji(textoFaltaRemarcar({ nome: b.customer_name, data: b.booking_date, horario: b.start_time, hoje, soComPix: b.so_com_pix }))
    if (dryRun) { results.push({ booking_id: b.id, text }); continue }
    if (!phone) { results.push({ booking_id: b.id, skipped: 'telefone' }); continue }
    if (enviados) await pausaEntreEnvios()

    // Reserva o envio antes de mandar; se a falta foi desfeita no meio do caminho, não manda.
    const { data: claimed } = await admin.from('bookings').update({ absence_msg_at: new Date().toISOString() })
      .eq('id', b.id).eq('status', 'no_show').is('absence_msg_at', null).select('id')
    if (!claimed?.length) continue

    let chegou = false
    try {
      const delay = digitandoMs(text)
      const r = await fetch(`${url}/message/sendText/${instance}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', apikey: key },
        body: JSON.stringify({ number: phone, text, delay }), signal: AbortSignal.timeout(timeoutComDigitando(delay)),
      })
      const data = await r.json().catch(() => ({}))
      if (!r.ok) {
        // Recusa clara da Evolution: libera para a próxima rodada (o limite de 72 h encerra as tentativas).
        await admin.from('bookings').update({ absence_msg_at: null }).eq('id', b.id)
        throw new Error(`Evolution ${r.status}`)
      }
      chegou = true
      enviados++
      const { error: erroMsg } = await admin.from('whatsapp_messages').insert({ phone, direction: 'out', body: text, sent_by: 'bot', evolution_message_id: String(data?.key?.id || '') || null })
      if (erroMsg) console.error('[falta-remarcar] registro', b.id, erroMsg)

      // A conversa recomeça daqui: o horário perdido sai da memória, e o "sim" pertence a esta pergunta (last_question
      // faz o webhook não entregar a resposta a uma pesquisa antiga).
      const { data: conv } = await admin.from('whatsapp_conversations').select('state').eq('phone', phone).maybeSingle()
      const st = (conv?.state || {}) as Record<string, unknown>
      const agora = new Date().toISOString()
      const novo: Record<string, unknown> = { last_question: { kind: 'falta', at: agora, reply: text.slice(0, 160) } }
      for (const k of ['name', 'email', 'phone', 'other_person', 'juia_muted', 'falta_avisada', 'espera_inscrita']) if (st[k] != null) novo[k] = st[k]
      const { error: erroConv } = await admin.from('whatsapp_conversations').upsert({ phone, state: novo, human_takeover: false, human_takeover_at: null, last_message_at: agora, updated_at: agora }, { onConflict: 'phone' })
      if (erroConv) console.error('[falta-remarcar] conversa', b.id, erroConv)
      results.push({ booking_id: b.id, ok: true })
    } catch (e) {
      // Tempo esgotado: pode ter chegado. Fica marcado como enviado, para nunca mandar duas vezes.
      console.error('[falta-remarcar] envio', b.id, chegou, e)
      results.push({ booking_id: b.id, ok: chegou, error: e instanceof Error ? e.message : String(e) })
    }
  }
  return json({ ok: true, dry_run: dryRun, results })
})
