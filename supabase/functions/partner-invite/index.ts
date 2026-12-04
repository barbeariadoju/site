import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

// v29.400.0 — cria o acesso do barbeiro parceiro (pedido do Juliano, 04/12/2026: Dwight). Convite por e-mail do
// próprio Supabase: a pessoa abre o link, cai em /admin-parceiro.html e cria a SENHA DELA (ninguém mais a conhece).
// Liga o usuário ao profissional (professional_users) e grava o e-mail em professionals.email.
// Protegida pelo segredo do webhook (chamada interna, nunca do navegador). Corpo:
// { professional_id, email, resend?: true }  — resend manda o link de criar senha de novo para quem já existe.

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json; charset=utf-8' } })

Deno.serve(async (request: Request) => {
  if (request.method !== 'POST') return json({ error: 'Método não permitido.' }, 405)
  const expected = Deno.env.get('WHATSAPP_WEBHOOK_SECRET')?.trim() || ''
  if (!expected || request.headers.get('x-webhook-secret') !== expected) return json({ error: 'Não autorizado.' }, 401)

  const body = await request.json().catch(() => ({}))
  const professionalId = String(body?.professional_id || '')
  const email = String(body?.email || '').trim().toLowerCase()
  if (!/^[0-9a-f-]{36}$/i.test(professionalId) || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return json({ error: 'Dados inválidos.' }, 400)

  const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false, autoRefreshToken: false } })
  const { data: prof } = await admin.from('professionals').select('id, display_name, is_owner, status').eq('id', professionalId).maybeSingle()
  if (!prof || prof.is_owner) return json({ error: 'Profissional inválido.' }, 400)

  const redirectTo = 'https://www.barbeariadoju.com.br/admin-parceiro.html'
  let userId = ''
  let enviado = ''
  const { data: inv, error: invErr } = await admin.auth.admin.inviteUserByEmail(email, { redirectTo, data: { professional_id: professionalId } })
  if (inv?.user?.id) { userId = inv.user.id; enviado = 'convite' }
  else {
    // já existe: acha o usuário e, se pedido, manda o link de criar senha
    for (let page = 1; page <= 10 && !userId; page++) {
      const { data: lista } = await admin.auth.admin.listUsers({ page, perPage: 200 })
      const u = lista?.users?.find((x) => String(x.email || '').toLowerCase() === email)
      if (u) userId = u.id
      if (!lista?.users?.length) break
    }
    if (!userId) return json({ error: invErr?.message || 'Não foi possível criar o acesso.' }, 500)
    if (body?.resend === true) {
      const anon = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, { auth: { persistSession: false } })
      const { error: rErr } = await anon.auth.resetPasswordForEmail(email, { redirectTo })
      if (rErr) return json({ error: rErr.message, user_id: userId }, 500)
      enviado = 'link_de_senha'
    }
  }

  // nunca dar acesso de admin por aqui: se por acaso estiver em admin_users, recusa
  const { data: adm } = await admin.from('admin_users').select('user_id').eq('user_id', userId).maybeSingle()
  if (adm) return json({ error: 'Este e-mail é de administrador; não vira acesso de parceiro.' }, 400)

  const { error: linkErr } = await admin.from('professional_users').upsert({ user_id: userId, professional_id: professionalId }, { onConflict: 'user_id' })
  if (linkErr) return json({ error: linkErr.message }, 500)
  await admin.from('professionals').update({ email }).eq('id', professionalId)

  return json({ ok: true, user_id: userId, enviado, parceiro: prof.display_name })
})
