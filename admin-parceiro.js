// v29.400.0 — tela do barbeiro parceiro (Dwight). Não é o painel: ele não está em admin_users e não lê tabela
// nenhuma direto. Vê os atendimentos dele por partner_my_bookings e conclui pelo admin-booking-status, que só
// aceita o atendimento dele, do dia, com Pix/dinheiro/débito/crédito e caixinha. O resto é do Juliano.
(function () {
  // lido ANTES do createClient: o supabase-js limpa o #access_token da URL ao iniciar
  const precisaSenha = /type=(invite|recovery)/.test(location.hash)
  const cfg = window.BDJ_AGENDA_CONFIG || {}
  const sb = window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseAnonKey, { auth: { persistSession: true, detectSessionInUrl: true, flowType: 'implicit' } })
  const $ = (id) => document.getElementById(id)
  const tz = 'America/Sao_Paulo'
  const hoje = () => new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
  const somaDias = (iso, n) => { const d = new Date(iso + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10) }
  const brl = (v) => Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])
  const rotuloDia = (iso) => {
    if (iso === hoje()) return 'Hoje'
    if (iso === somaDias(hoje(), 1)) return 'Amanhã'
    if (iso === somaDias(hoje(), -1)) return 'Ontem'
    return new Date(iso + 'T12:00:00Z').toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: '2-digit', timeZone: 'UTC' })
  }
  const mostra = (qual) => { for (const id of ['pc-login', 'pc-primeiro', 'pc-nova-senha', 'pc-app']) $(id).hidden = id !== qual; $('pc-sair').hidden = qual !== 'pc-app' }

  let dia = hoje(), itens = [], aberto = null

  async function entrarNoApp() {
    const { data: me, error } = await sb.rpc('partner_me')
    const p = Array.isArray(me) ? me[0] : null
    if (error || !p) { await sb.auth.signOut(); mostra('pc-login'); $('pc-login-msg').textContent = 'Este acesso não está liberado. Fale com o Juliano.'; return }
    $('pc-ola').textContent = `Olá, ${p.display_name}.`
    mostra('pc-app'); carregar()
  }

  async function carregar() {
    $('pc-dia').textContent = rotuloDia(dia)
    $('pc-lista').innerHTML = '<p class="parceiro-vazio">Carregando…</p>'
    const { data, error } = await sb.rpc('partner_my_bookings', { p_from: dia, p_to: dia })
    if (error) { $('pc-lista').innerHTML = `<p class="parceiro-vazio">Não consegui carregar: ${esc(error.message)}</p>`; return }
    itens = data || []
    if (!itens.length) { $('pc-lista').innerHTML = '<p class="parceiro-vazio">Nenhum atendimento seu neste dia.</p>'; return }
    const ehHoje = dia === hoje()
    $('pc-lista').innerHTML = itens.map((b) => {
      const feito = b.status === 'completed'
      const acao = feito
        ? `<span class="parceiro-ok">Concluído${b.payment_method ? ' · ' + esc(b.payment_method) : ''}</span>`
        : b.precisa_juliano
          ? `<span class="parceiro-juliano">${esc(b.precisa_juliano)}: o Juliano conclui</span>`
          : ehHoje ? `<button class="btn primary" type="button" data-concluir="${esc(b.id)}">Concluir</button>` : ''
      return `<article class="parceiro-item${feito ? ' is-feito' : ''}">
        <div class="parceiro-hora">${esc(String(b.start_time).slice(0, 5))}<small>até ${esc(String(b.end_time || '').slice(0, 5))}</small></div>
        <div class="parceiro-info"><strong>${esc(b.customer_first_name)}</strong><span>${esc(b.service_name)} · ${brl(b.service_price)}</span>
        ${Number(b.sinal_pago) > 0 && !feito ? `<span class="parceiro-sinal">Já pagou sinal de ${brl(b.sinal_pago)}. <b>Falta cobrar ${brl(b.falta_cobrar)}</b></span>` : ''}
        ${b.style_preferences ? `<span class="parceiro-estilo">Como foi feito: ${esc(b.style_preferences)}</span>` : ''}</div>
        <div class="parceiro-acao">${acao}</div></article>`
    }).join('')
  }

  function abrir(id) {
    aberto = itens.find((x) => x.id === id); if (!aberto) return
    // v29.441.0 — com sinal confirmado, o parceiro conclui e o aviso diz só o que falta cobrar.
    $('pc-modal-resumo').textContent = `${aberto.customer_first_name} · ${aberto.service_name} · ${brl(aberto.service_price)}`
    const sinal = Number(aberto.sinal_pago) > 0
    $('pc-modal-sinal').hidden = !sinal
    $('pc-modal-sinal').innerHTML = sinal ? `Já pagou sinal de ${brl(aberto.sinal_pago)} no Pix. <b>Cobre só ${brl(aberto.falta_cobrar)}</b> e marque como ele pagou esse restante.` : ''
    document.querySelectorAll('input[name="pc-pag"]').forEach((r) => { r.checked = false })
    $('pc-caixinha').value = ''; $('pc-modal-msg').textContent = ''
    $('pc-modal').hidden = false
  }
  const fechar = () => { $('pc-modal').hidden = true; aberto = null }

  async function concluir() {
    if (!aberto) return
    const pag = document.querySelector('input[name="pc-pag"]:checked')?.value
    if (!pag) { $('pc-modal-msg').textContent = 'Escolha a forma de pagamento.'; return }
    const body = { booking_id: aberto.id, status: 'completed', payment_method: pag }
    const cx = Number($('pc-caixinha').value); if (cx > 0) body.tip_amount = cx
    const btn = $('pc-confirmar'); btn.disabled = true; btn.textContent = 'Concluindo…'
    try {
      const { data, error } = await sb.functions.invoke('admin-booking-status', { body })
      if (error || data?.error) {
        let msg = data?.error || ''
        if (!msg && error?.context?.json) { try { msg = (await error.context.json())?.error || '' } catch (_e) { /* sem corpo */ } }
        $('pc-modal-msg').textContent = msg || 'Não foi possível concluir. Tente de novo.'
        return
      }
      fechar(); carregar()
    } finally { btn.disabled = false; btn.textContent = 'Concluir' }
  }

  $('pc-login-form').addEventListener('submit', async (e) => {
    e.preventDefault(); $('pc-login-msg').textContent = 'Entrando…'
    const { error } = await sb.auth.signInWithPassword({ email: $('pc-email').value.trim(), password: $('pc-senha').value })
    if (error) { $('pc-login-msg').textContent = /invalid login/i.test(error.message) ? 'E-mail ou senha incorretos.' : error.message; return }
    $('pc-login-msg').textContent = ''; entrarNoApp()
  })
  // v29.401.0 — primeiro acesso / esqueci a senha: código de 6 números no WhatsApp do cadastro (function partner-access).
  // O link por e-mail do convite não chegou (04/12); o WhatsApp do Dwight é o canal que ele usa de verdade.
  const acesso = async (body) => {
    const { data, error } = await sb.functions.invoke('partner-access', { body })
    if (!error && !data?.error) return { ok: true, data }
    let msg = data?.error || ''
    if (!msg && error?.context?.json) { try { msg = (await error.context.json())?.error || '' } catch (_e) { /* sem corpo */ } }
    return { ok: false, msg: msg || 'Não deu certo agora. Tente de novo em instantes.' }
  }
  const abrirPrimeiro = () => {
    $('pc-cod-email').value = $('pc-email').value.trim()
    $('pc-cod-form').hidden = false; $('pc-def-form').hidden = true; $('pc-primeiro-msg').textContent = ''
    mostra('pc-primeiro')
  }
  $('pc-esqueci').addEventListener('click', abrirPrimeiro)
  $('pc-voltar-login').addEventListener('click', () => mostra('pc-login'))
  $('pc-cod-form').addEventListener('submit', async (e) => {
    e.preventDefault(); $('pc-primeiro-msg').textContent = 'Enviando…'
    const r = await acesso({ action: 'send', email: $('pc-cod-email').value.trim() })
    $('pc-primeiro-msg').textContent = r.ok ? r.data.message : r.msg
    if (r.ok) { $('pc-cod-form').hidden = true; $('pc-def-form').hidden = false; $('pc-cod').focus() }
  })
  $('pc-def-form').addEventListener('submit', async (e) => {
    e.preventDefault()
    const email = $('pc-cod-email').value.trim(), s1 = $('pc-def-senha1').value, s2 = $('pc-def-senha2').value
    if (s1.length < 8) { $('pc-primeiro-msg').textContent = 'A senha precisa ter pelo menos 8 caracteres.'; return }
    if (s1 !== s2) { $('pc-primeiro-msg').textContent = 'As duas senhas não são iguais.'; return }
    $('pc-primeiro-msg').textContent = 'Salvando…'
    const r = await acesso({ action: 'set', email, code: $('pc-cod').value.trim(), password: s1 })
    if (!r.ok) { $('pc-primeiro-msg').textContent = r.msg; return }
    const { error } = await sb.auth.signInWithPassword({ email, password: s1 })
    if (error) { $('pc-primeiro-msg').textContent = 'Senha salva. Agora entre com ela.'; mostra('pc-login'); return }
    $('pc-primeiro-msg').textContent = ''; entrarNoApp()
  })
  $('pc-senha-form').addEventListener('submit', async (e) => {
    e.preventDefault()
    const s1 = $('pc-senha1').value, s2 = $('pc-senha2').value
    if (s1.length < 8) { $('pc-senha-msg').textContent = 'A senha precisa ter pelo menos 8 caracteres.'; return }
    if (s1 !== s2) { $('pc-senha-msg').textContent = 'As duas senhas não são iguais.'; return }
    const { error } = await sb.auth.updateUser({ password: s1 })
    if (error) { $('pc-senha-msg').textContent = error.message; return }
    history.replaceState(null, '', location.pathname); entrarNoApp()
  })
  $('pc-sair').addEventListener('click', async () => { await sb.auth.signOut(); mostra('pc-login') })
  $('pc-ant').addEventListener('click', () => { dia = somaDias(dia, -1); carregar() })
  $('pc-prox').addEventListener('click', () => { dia = somaDias(dia, 1); carregar() })
  $('pc-lista').addEventListener('click', (e) => { const b = e.target.closest('[data-concluir]'); if (b) abrir(b.dataset.concluir) })
  document.querySelectorAll('[data-pc-fechar]').forEach((el) => el.addEventListener('click', fechar))
  $('pc-confirmar').addEventListener('click', concluir)

  ;(async () => {
    const { data } = await sb.auth.getSession()
    if (!data.session) { if (/primeiro-acesso/.test(location.hash)) abrirPrimeiro(); else mostra('pc-login'); return }
    if (precisaSenha) { mostra('pc-nova-senha'); return }
    entrarNoApp()
  })()
})()
