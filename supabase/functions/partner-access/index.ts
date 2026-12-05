import '../_shared/sem-contato.ts' // v29.317.0: nunca contatar (no_contact_at)
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { semEmoji } from '../_shared/sem-emoji.ts'

// v29.401.0 — "Primeiro acesso / esqueci a senha" do barbeiro parceiro, na tela de entrada do /admin (pedido do
// Juliano, 04/12/2026: "vai digitar o e-mail dele, chega um código no WhatsApp, ele gera uma senha").
// Pública (o parceiro ainda não tem sessão), por isso:
//  - só funciona para e-mail ligado a um PARCEIRO ativo (professional_users), nunca para administrador;
//  - o código vai só para o WhatsApp do cadastro da Equipe (professionals.phone), nunca para um número digitado;
//  - resposta do "enviar" é sempre a mesma, exista o e-mail ou não (não serve para descobrir quem tem acesso);
//  - 6 dígitos, só o hash guardado, 10 minutos, 5 tentativas, no máximo 3 envios a cada 15 minutos.
// { action:'send', email }  |  { action:'set', email, code, password }

const ALLOWED_ORIGINS = new Set(['https://www.barbeariadoju.com.br', 'https://barbeariadoju.com.br'])
let origin: string | null = null
const cors = (): Record<string, string> => ({
  'Access-Control-Allow-Origin': origin && ALLOWED_ORIGINS.has(origin) ? origin : 'https://www.barbeariadoju.com.br',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Content-Type': 'application/json; charset=utf-8',
  'Vary': 'Origin',
})
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: cors() })
const sha = async (v: string) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(v)))).map((b) => b.toString(16).padStart(2, '0')).join('')
const ENVIADO = 'Se este e-mail tiver acesso de parceiro, o código chega no WhatsApp cadastrado em instantes.'

Deno.serve(async (request: Request) => {
  origin = request.headers.get('Origin')
  if (request.method === 'OPTIONS') return new Response('ok', { headers: cors() })
  if (request.method !== 'POST') return json({ error: 'Método não permitido.' }, 405)

  const body = await request.json().catch(() => ({}))
  const action = String(body?.action || '')
  const email = String(body?.email || '').trim().toLowerCase()
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return json({ error: 'Digite um e-mail válido.' }, 400)

  const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false, autoRefreshToken: false } })

  // e-mail -> parceiro ativo com login ligado e telefone
  const { data: prof } = await admin.from('professionals').select('id, display_name, phone, is_owner, status').ilike('email', email).maybeSingle()
  let userId = ''
  if (prof && !prof.is_owner && prof.status === 'ativo') {
    const { data: link } = await admin.from('professional_users').select('user_id').eq('professional_id', prof.id).limit(1)
    userId = link?.[0]?.user_id || ''
    if (userId) {
      const { data: adm } = await admin.from('admin_users').select('user_id').eq('user_id', userId).maybeSingle()
      if (adm) userId = ''
    }
  }

  if (action === 'send') {
    const phone = String(prof?.phone || '').replace(/\D/g, '')
    if (!userId || phone.length < 12) return json({ ok: true, message: ENVIADO })
    const desde = new Date(Date.now() - 15 * 60 * 1000).toISOString()
    const { count } = await admin.from('partner_access_codes').select('id', { count: 'exact', head: true }).eq('email', email).gte('created_at', desde)
    if ((count || 0) >= 3) return json({ error: 'Muitos pedidos de código. Espere 15 minutos e tente de novo.' }, 429)

    const code = String(crypto.getRandomValues(new Uint32Array(1))[0] % 1000000).padStart(6, '0')
    await admin.from('partner_access_codes').update({ used_at: new Date().toISOString() }).eq('email', email).is('used_at', null)
    const { error: insErr } = await admin.from('partner_access_codes').insert({ email, user_id: userId, code_hash: await sha(`${email}:${code}`), expires_at: new Date(Date.now() + 10 * 60 * 1000).toISOString() })
    if (insErr) return json({ error: 'Não foi possível gerar o código agora.' }, 500)

    const url = Deno.env.get('EVOLUTION_API_URL')?.trim(), key = Deno.env.get('EVOLUTION_API_KEY')?.trim(), inst = Deno.env.get('EVOLUTION_INSTANCE_NAME')?.trim()
    if (!url || !key || !inst) return json({ error: 'WhatsApp indisponível no momento.' }, 500)
    const text = semEmoji(`Barbearia do Ju: seu código de acesso é ${code}. Vale por 10 minutos. Se não foi você quem pediu, ignore esta mensagem.`)
    const res = await fetch(`${url}/message/sendText/${inst}`, { method: 'POST', headers: { 'Content-Type': 'application/json', apikey: key }, body: JSON.stringify({ number: phone, text }) }).catch(() => null)
    if (!res || !res.ok) return json({ error: 'Não consegui mandar o código pelo WhatsApp. Tente de novo em instantes.' }, 502)
    // histórico sem o código (o banco nunca guarda o código em texto)
    await admin.from('whatsapp_messages').insert({ phone, direction: 'out', body: 'Barbearia do Ju: código de acesso enviado (oculto).', sent_by: 'bot' })
    return json({ ok: true, message: ENVIADO })
  }

  if (action === 'set') {
    const code = String(body?.code || '').replace(/\D/g, '')
    const password = String(body?.password || '')
    if (code.length !== 6) return json({ error: 'O código tem 6 números.' }, 400)
    if (password.length < 8) return json({ error: 'A senha precisa ter pelo menos 8 caracteres.' }, 400)
    if (!userId) return json({ error: 'Código inválido ou vencido. Peça um novo.' }, 400)
    const { data: rows } = await admin.from('partner_access_codes').select('id, code_hash, attempts, expires_at')
      .eq('email', email).is('used_at', null).order('created_at', { ascending: false }).limit(1)
    const row = rows?.[0]
    if (!row || new Date(row.expires_at).getTime() < Date.now() || row.attempts >= 5) return json({ error: 'Código inválido ou vencido. Peça um novo.' }, 400)
    if (row.code_hash !== await sha(`${email}:${code}`)) {
      await admin.from('partner_access_codes').update({ attempts: row.attempts + 1 }).eq('id', row.id)
      return json({ error: 'Código incorreto.' }, 400)
    }
    const { error: upErr } = await admin.auth.admin.updateUserById(userId, { password, email_confirm: true })
    if (upErr) return json({ error: /weak|short|pwned/i.test(upErr.message) ? 'Essa senha é fraca. Escolha outra, mais longa.' : 'Não foi possível salvar a senha.' }, 400)
    await admin.from('partner_access_codes').update({ used_at: new Date().toISOString() }).eq('id', row.id)
    return json({ ok: true })
  }

  return json({ error: 'Ação inválida.' }, 400)
})
