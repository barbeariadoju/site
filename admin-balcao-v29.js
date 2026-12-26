// admin-balcao-v29.js — tela "Atendimento Balcão" (admin-balcao.html), standalone
// (mesmo padrão do admin-espera-v28.js: cria o próprio cliente Supabase e cuida do
// próprio login, não depende do admin-v15-4-*.js).
//
// Registra um atendimento que veio direto na porta já como "concluído" (retroativo —
// entra no faturamento igual um agendamento do site) via RPC admin_register_walkin_visit.
// Se o telefone ainda não estava no CRM, dispara send-walkin-welcome (mensagem de
// boas-vindas via WhatsApp convidando o cliente a agendar pelo site/WhatsApp da próxima vez).
(() => {
  const cfg = window.BDJ_AGENDA_CONFIG || {};
  const sb = (cfg.supabaseUrl && cfg.supabaseAnonKey) ? supabase.createClient(cfg.supabaseUrl, cfg.supabaseAnonKey) : null;
  const catalog = window.BDJ_SERVICES || [];
  // Catálogo único em products-catalog-v1.js (window.BDJ_PRODUCTS) — catálogo completo
  // (inclusive bebidas), igual ao real produtos.html, pra vender qualquer item no balcão.
  const productCatalog = window.BDJ_PRODUCTS || [];
  const $ = (id) => document.getElementById(id);
  const esc = window.BDJ_H.esc; // v29.177.0: uma cópia só, em admin-ux-v30.js
  const money = window.BDJ_H.money; // v29.179.0: uma cópia só, em admin-ux-v30.js
  const isoLocal = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const formatPhoneDisplay = (digits = '') => {
    const d = String(digits).replace(/\D/g, '').replace(/^55(?=\d{10,11}$)/, '');
    if (window.BDJ_SEM_TEL?.interno(d)) return 'Sem telefone'; // v29.442.0
    if (d.length === 11) return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
    if (d.length === 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`;
    return digits;
  };
  const PAYMENT_LABELS = { pix: 'Pix', debito: 'Débito', credito: 'Crédito', dinheiro: 'Dinheiro', fidelidade: 'Fidelidade', prazo: 'A prazo' };

  async function auth() {
    if (!sb) { showLogin('Configuração do Supabase ausente.'); return; }
    const { data: { session } } = await sb.auth.getSession();
    if (session) return show();
    $('admin-signin').onclick = signIn;
    $('admin-password').addEventListener('keydown', e => { if (e.key === 'Enter') signIn(); });
  }
  async function signIn() {
    const msg = $('admin-message'); msg.textContent = 'Entrando...';
    const { error } = await sb.auth.signInWithPassword({ email: $('admin-email').value.trim(), password: $('admin-password').value });
    if (error) { msg.textContent = error.message.includes('Invalid login') ? 'E-mail ou senha incorretos.' : error.message; return; }
    show();
  }
  function showLogin(m = '') { $('admin-login').hidden = false; $('admin-app').hidden = true; if ($('admin-message')) $('admin-message').textContent = m; }
  let linkedCustomerId = null;

  async function show() {
    $('admin-login').hidden = true; $('admin-app').hidden = false;
    $('admin-signout').onclick = () => sb.auth.signOut().then(() => location.reload());
    // v29.244.0 — mesma lista do site (admin-catalogo-lista-v30.js + css/07-catalogo-lista.css).
    $('balcao-services').classList.add('catalogo-lista');
    $('balcao-products').classList.add('catalogo-lista');
    $('balcao-services').innerHTML = renderServicePicker();
    $('balcao-products').innerHTML = renderProductPicker();
    bindServicePicker();
    bindProductPicker();
    // v29.316.0 — categorias em blocos fechados (pedido do Juliano, 29/10/2026). Depois dos binds:
    // o resumo do bloco lê o estado que a regra das famílias já acertou.
    window.BDJ_LISTA.blocos($('balcao-services'));
    window.BDJ_LISTA.blocos($('balcao-products'));
    // v29.261.0 — busca de serviço/produto acima da lista (pedido do Juliano, 29/09/2026).
    window.BDJ_LISTA?.busca?.($('balcao-services').parentElement, $('balcao-services').previousElementSibling);
    // v29.80.1 — os preços reais chegam do banco DEPOIS da primeira renderização
    // (products-catalog-v1.js sincroniza com a tabela products e avisa por este evento;
    // ninguém escutava). Sem re-render a lista mostrava o preço antigo do fallback
    // estático — caso real 27/08: Leave-in R$44,99 na tela, preço verdadeiro R$33,00.
    document.addEventListener('bdj:products-updated', () => {
      const marcados = [...document.querySelectorAll('input[name="balcao-product"]:checked')].map(i => [i.value, productQty(i)]);
      const abertos = window.BDJ_LISTA.blocosAbertos($('balcao-products'));
      $('balcao-products').innerHTML = renderProductPicker();
      marcados.forEach(([n, q]) => { const el = document.querySelector(`input[name="balcao-product"][value="${CSS.escape(n)}"]`); if (el) { el.checked = true; setProductQty(el, q); } });
      window.BDJ_LISTA.blocos($('balcao-products'), { abertos });
      updateTotal();
    });
    window.BDJ_SEM_TEL.montar('balcao-phone', 'balcao-name');
    bindCustomerSearch();
    bindPaymentPicker();
    setDefaultDateTime();
    $('balcao-save').onclick = abrirPagamento;
    bindPagamentoModal();
    await carregarProfissionais();
    await loadTodayLog();
  }

  function renderServicePicker() {
    return window.BDJ_LISTA.html(catalog, { name: 'balcao-service', quantidade: true }) + '<small class="field-help" data-service-rule-msg hidden></small>';
  }
  // v29.267.0 — o mesmo serviço mais de uma vez (pai + 2 filhos): o contador repete o nome.
  function selectedServices() { return window.BDJ_LISTA.expandir(document.querySelectorAll('input[name="balcao-service"]:checked'), i => catalog.find(s => s.name === i.value)); }
  function bindServicePicker() {
    const servicesBox = $('balcao-services');
    if (servicesBox.dataset.ruleBound) return; // show() pode rodar de novo no evento de auth; liga uma vez só
    servicesBox.dataset.ruleBound = '1';
    window.BDJ_LISTA.ligarQuantidade(servicesBox, i => i.name === 'balcao-service', () => updateTotal());
    servicesBox.addEventListener('change', e => {
      if (e.target?.name !== 'balcao-service') return;
      // v29.198.0 — regra das famílias (1 corte + 1 barba; combo desmarca as partes; pezinho já vem
      // no corte). Fonte única em assets/js/service-rules.js, via admin-service-rules-v30.js.
      const box = $('balcao-services');
      const r = window.BDJ_SERVICE_RULES?.applyToPicker?.(box, e.target, i => i.name === 'balcao-service' ? i.value : '');
      const msg = box.querySelector('[data-service-rule-msg]');
      if (msg) { msg.textContent = r?.message || ''; msg.hidden = !r?.message; }
      updateTotal();
    });
  }

  function renderProductPicker() {
    const groups = {};
    productCatalog.forEach(p => (groups[p.category || 'Produtos'] ??= []).push(p));
    // v29.151.0 (pedido do Juliano, 08/09/2026: "preciso lançar 2 Budweiser, não consigo
    // colocar quantidade"). Cada produto ganha um contador − 1 + que aparece ao marcar. A
    // quantidade vira o mesmo item repetido na lista enviada — é o formato que a RPC soma
    // e que o cupom já agrupa ("2 x R$ 8,00"), então banco e comprovante não mudam.
    // v29.244.0 — na lista do site o contador fica no cartão, antes do botão (não dentro do label).
    return window.BDJ_LISTA.html(productCatalog, { name: 'balcao-product', titulo: 'Produtos', quantidade: true });
  }
  function productQty(input) { return Math.max(1, Math.floor(Number(input.dataset.qty) || 1)); }
  function selectedProducts() {
    return [...document.querySelectorAll('input[name="balcao-product"]:checked')].flatMap(i => {
      const p = productCatalog.find(x => x.name === i.value);
      return p ? Array.from({ length: productQty(i) }, () => p) : [];
    });
  }
  function setProductQty(input, qty) {
    input.dataset.qty = String(Math.max(1, Math.min(99, qty)));
    const view = input.closest('.service-card')?.querySelector('[data-qty-view]');
    if (view) view.textContent = input.dataset.qty;
  }
  function bindProductPicker() {
    const box = $('balcao-products');
    box.addEventListener('change', e => {
      if (e.target?.name !== 'balcao-product') return;
      if (!e.target.checked) setProductQty(e.target, 1);
      updateTotal();
    });
    box.addEventListener('click', e => {
      const btn = e.target.closest('[data-qty-inc],[data-qty-dec]');
      if (!btn) return;
      e.preventDefault();
      const input = btn.closest('.service-card')?.querySelector('input[name="balcao-product"]');
      if (!input) return;
      if (btn.hasAttribute('data-qty-inc')) {
        if (!input.checked) { input.checked = true; setProductQty(input, 1); } else setProductQty(input, productQty(input) + 1);
      } else if (productQty(input) <= 1) { input.checked = false; setProductQty(input, 1); }
      else setProductQty(input, productQty(input) - 1);
      updateTotal();
    });
  }

  // v29.219.0 (pedido do Juliano, 23/09): botões de pagamento no lugar da lista, igual ao
  // "Concluir" da Agenda. O valor continua no input escondido #balcao-payment, então o
  // resto (validação, RPC, limpeza) não mudou.
  // v29.316.0 — os botões moraram para a janela do Concluir (#balcao-pagar); o rodapé mostra total + itens.
  function setPayment(value) {
    $('balcao-payment').value = value || '';
    document.querySelectorAll('#balcao-payment-grid [data-payment-option]').forEach(b => {
      const on = b.dataset.paymentOption === value;
      b.classList.toggle('is-selected', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
  }
  function bindPaymentPicker() {
    const grid = $('balcao-payment-grid');
    if (!grid || grid.dataset.bound) return;
    grid.dataset.bound = '1';
    grid.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-payment-option]');
      if (!btn) return;
      setPayment(btn.dataset.paymentOption);
      $('balcao-payment-wrap').dispatchEvent(new Event('change'));
    });
    setPayment('');
  }

  // v29.436.0 (Juliano, 22/12/2026) — "Quem atendeu", igual ao Concluir da Agenda: é o que decide se o
  // atendimento entra no fechamento do Dwight. Já vem marcado pela escala do horário (a mesma regra do
  // banco); depois de um toque manual, a troca de data ou hora não mexe mais na escolha.
  let profissionais = [];
  let profEscolhido = null;
  let profManual = false;
  const profNome = (id) => { const p = profissionais.find(x => x.id === id); return p ? (p.display_name || p.name) : ''; };
  function setProfissional(id) {
    profEscolhido = id || null;
    document.querySelectorAll('#balcao-prof-grid [data-prof-option]').forEach(b => {
      const on = b.dataset.profOption === profEscolhido;
      b.classList.toggle('is-selected', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
  }
  async function profissionalDaEscala() {
    if (profManual || profissionais.length < 2) return;
    const dia = $('balcao-date').value, hora = $('balcao-time').value;
    if (!dia || !hora) return;
    const { data, error } = await sb.rpc('professional_for_slot', { p_date: dia, p_time: hora });
    // Resposta atrasada: não passa por cima de um toque nem de uma data/hora mais nova.
    if (error || profManual || dia !== $('balcao-date').value || hora !== $('balcao-time').value) return;
    if (profissionais.some(p => p.id === data)) setProfissional(data);
  }
  async function carregarProfissionais() {
    const { data, error } = await sb.rpc('admin_list_professionals', { p_include_inactive: false });
    // Sem a lista o campo não aparece e o banco decide pela escala, como sempre foi.
    profissionais = !error && Array.isArray(data) ? data : [];
    const varios = profissionais.length > 1;
    $('balcao-prof-wrap').hidden = !varios;
    if (!varios) return;
    const grid = $('balcao-prof-grid');
    grid.innerHTML = profissionais.map(p => `<button type="button" data-prof-option="${esc(p.id)}" aria-pressed="false">${esc(p.display_name || p.name)}</button>`).join('');
    if (!grid.dataset.bound) {
      grid.dataset.bound = '1';
      grid.addEventListener('click', e => {
        const btn = e.target.closest('[data-prof-option]');
        if (btn) { profManual = true; setProfissional(btn.dataset.profOption); }
      });
      $('balcao-date').addEventListener('change', profissionalDaEscala);
      $('balcao-time').addEventListener('change', profissionalDaEscala);
    }
    setProfissional(profEscolhido);
    await profissionalDaEscala();
  }

  function updateTotal() {
    const itens = [...selectedServices(), ...selectedProducts()];
    $('balcao-total').textContent = money(itens.reduce((a, x) => a + x.price, 0));
    const label = $('balcao-payment-label');
    if (label) label.textContent = itens.length ? `${itens.length} ${itens.length === 1 ? 'item' : 'itens'}` : 'nenhum item adicionado';
  }

  // v29.316.0 — Concluir → janela com o resumo e a forma de pagamento → Confirmar (pedido do Juliano,
  // 29/10/2026: "clico em concluir, ele já pergunta a forma de pagamento, eu confirmo e pronto").
  // O que falta antes (nome, telefone, item, data) é cobrado na tela, como antes; o pagamento, na janela.
  function fecharPagamento() { $('balcao-pagar').hidden = true; document.body.classList.remove('modal-open'); }
  function abrirPagamento() {
    if (!validar({ pagamento: false })) return;
    const linhas = [...window.BDJ_LISTA.contar([...selectedServices(), ...selectedProducts()].map(x => x.name))].map(([n, q]) => {
      const item = catalog.find(s => s.name === n) || productCatalog.find(p => p.name === n);
      return `<li><span>${q > 1 ? `${q}× ` : ''}${esc(n)}</span><strong>${money((item?.price || 0) * q)}</strong></li>`;
    }).join('');
    $('balcao-pagar-cliente').textContent = $('balcao-name').value.trim();
    $('balcao-pagar-prof').textContent = profEscolhido ? `Quem atendeu: ${profNome(profEscolhido)}` : '';
    $('balcao-pagar-prof').hidden = !profEscolhido;
    $('balcao-pagar-itens').innerHTML = linhas;
    $('balcao-pagar-total').textContent = $('balcao-total').textContent;
    $('balcao-message').textContent = '';
    $('balcao-pagar-message').textContent = '';
    $('balcao-pagar').hidden = false;
    document.body.classList.add('modal-open');
    (document.querySelector('#balcao-payment-grid .is-selected') || document.querySelector('#balcao-payment-grid [data-payment-option]'))?.focus();
  }
  function bindPagamentoModal() {
    const modal = $('balcao-pagar');
    if (!modal || modal.dataset.bound) return;
    modal.dataset.bound = '1';
    modal.querySelectorAll('[data-pagar-fechar]').forEach(b => b.addEventListener('click', fecharPagamento));
    modal.addEventListener('keydown', e => { if (e.key === 'Escape') fecharPagamento(); });
    $('balcao-confirm').onclick = saveWalkin;
  }

  // Busca por nome/telefone em customer_profiles (RLS já libera leitura pra qualquer
  // usuário autenticado — só existe a conta do dono). Evita o dono ter que redigitar
  // nome/telefone de quem já é cadastrado; ainda permite digitar livre pra cliente novo.
  let searchTimer = null;
  function bindCustomerSearch() {
    const input = $('balcao-name');
    const box = $('balcao-customer-results');
    input.addEventListener('input', () => {
      linkedCustomerId = null;
      renderCustomerTag(null);
      clearTimeout(searchTimer);
      const term = input.value.trim();
      if (term.length < 2) { box.hidden = true; box.innerHTML = ''; return; }
      searchTimer = setTimeout(() => searchCustomers(term), 250);
    });
    input.addEventListener('focus', () => { if (box.innerHTML && input.value.trim().length >= 2) box.hidden = false; });
    // v29.345.0: o telefone também busca (04/11, caso Lucas: digitou o número no campo Telefone e nada apareceu).
    // A lista abre embaixo do nome; escolher preenche os dois campos.
    $('balcao-phone').addEventListener('input', (e) => {
      if (linkedCustomerId) return;
      clearTimeout(searchTimer);
      const digits = e.target.value.replace(/\D/g, '');
      if (digits.length < 4) { box.hidden = true; box.innerHTML = ''; return; }
      searchTimer = setTimeout(() => searchCustomers(digits), 250);
    });
    document.addEventListener('click', (e) => { if (!e.target.closest('.balcao-customer-search')) box.hidden = true; });
  }
  async function searchCustomers(term) {
    const box = $('balcao-customer-results');
    const digits = term.replace(/\D/g, '');
    // v29.195.0: style_preferences vem junto pra preencher "Como foi feito" ao escolher o cliente.
    let query = sb.from('customer_profiles').select('id,name,phone,style_preferences').limit(6).order('name', { ascending: true });
    query = digits.length >= 3 ? query.ilike('phone', `%${digits}%`) : query.ilike('name', `%${term}%`);
    const { data, error } = await query;
    if (error) { box.hidden = true; return; }
    box.hidden = false;
    if (!data || !data.length) { box.innerHTML = '<div class="is-empty">Nenhum cliente encontrado — pode continuar digitando pra cadastrar um novo.</div>'; return; }
    const styleOf = c => Object.values(c.style_preferences || {}).map(v => String(v || '').trim()).filter(Boolean).join(', ');
    box.innerHTML = data.map(c => `<button type="button" data-pick="${c.id}" data-name="${esc(c.name)}" data-phone="${esc(c.phone)}" data-style="${esc(styleOf(c))}"><strong>${esc(c.name)}</strong><small>${esc(formatPhoneDisplay(c.phone))}</small></button>`).join('');
    box.querySelectorAll('[data-pick]').forEach(btn => btn.onclick = () => {
      $('balcao-name').value = btn.dataset.name;
      $('balcao-phone').value = window.BDJ_SEM_TEL.interno(btn.dataset.phone) ? btn.dataset.phone : formatPhoneDisplay(btn.dataset.phone);
      // v29.195.0: "Como foi feito" da última vez já preenchido; ele ajusta se mudou
      const styleField = $('balcao-style'); if (styleField) { styleField.value = btn.dataset.style || ''; styleField.dataset.prefill = btn.dataset.style || ''; }
      linkedCustomerId = btn.dataset.pick;
      renderCustomerTag(btn.dataset.name);
      box.hidden = true; box.innerHTML = '';
    });
  }
  function renderCustomerTag(name) {
    const tag = $('balcao-customer-tag');
    tag.innerHTML = name ? `<span class="balcao-customer-tag">✓ Cliente cadastrado: ${esc(name)}<button type="button" data-clear-customer>×</button></span>` : '';
    tag.querySelector('[data-clear-customer]')?.addEventListener('click', () => { linkedCustomerId = null; renderCustomerTag(null); });
  }
  function setDefaultDateTime() {
    const now = new Date();
    // v29.258.0 — "Mais opções" como no Concluir: aberto no computador, fechado no celular.
    // v29.316.0 — fechado sempre: a tela enxuta é o pedido (29/10).
    { const mais = document.querySelector('[data-balcao-mais]'); if (mais) mais.open = false; }
    $('balcao-date').value = isoLocal(now);
    $('balcao-time').value = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  }

  async function loadTodayLog() {
    const box = $('balcao-today-list');
    const today = isoLocal(new Date());
    const { data, error } = await sb.from('bookings')
      .select('id,customer_name,service_name,service_price,products_price,selected_products,start_time,payment_method,products_payment_method,payment_split,professional_id')
      .eq('channel', 'balcao').eq('booking_date', today)
      .order('start_time', { ascending: true });
    if (error) { box.innerHTML = `${BDJ_UX.falha(error)}`; return; }
    if (!data || !data.length) { box.innerHTML = '<div class="admin-empty">Nenhum atendimento de balcão registrado hoje ainda.</div>'; return; }
    box.innerHTML = data.map(x => {
      const products = Array.isArray(x.selected_products) ? x.selected_products : [];
      // v29.151.0: produto repetido aparece agrupado ("2× Budweiser"), não "Budweiser, Budweiser".
      const contagem = new Map();
      products.forEach(p => contagem.set(p.name, (contagem.get(p.name) || 0) + 1));
      const productsNote = contagem.size ? ` + ${[...contagem].map(([n, q]) => (q > 1 ? `${q}× ${n}` : n)).join(', ')}` : '';
      const hasSplit = x.products_payment_method && x.products_payment_method !== x.payment_method;
      const dividido = Array.isArray(x.payment_split) && x.payment_split.length; // v29.411.0
      const paymentTag = dividido ? [...new Set(x.payment_split.map(p => PAYMENT_LABELS[p.method] || p.method))].join(' + ') : hasSplit
        ? `${PAYMENT_LABELS[x.payment_method] || x.payment_method} + ${PAYMENT_LABELS[x.products_payment_method] || x.products_payment_method}`
        : (PAYMENT_LABELS[x.payment_method] || x.payment_method || '—');
      return `<div class="balcao-log-row"><div><strong>${esc(x.customer_name)}</strong><small>${esc(x.service_name)}${esc(productsNote)} • ${money(Number(x.service_price || 0) + Number(x.products_price || 0))}</small></div><span class="balcao-log-tag">${(x.start_time || '').slice(0, 5)} · ${esc(paymentTag)}${profNome(x.professional_id) ? ` · ${esc(profNome(x.professional_id))}` : ''}</span></div>`;
    }).join('');
  }

  // Cobra o que falta. pagamento:false = só a parte da tela (antes de abrir a janela do Concluir).
  function validar({ pagamento = true } = {}) {
    const msg = pagamento ? $('balcao-pagar-message') : $('balcao-message');
    // v29.205.1 — o erro leva ao campo: rola até ele, foca e marca (antes o aviso aparecia em cinza
    // ao lado do botão, a milhares de pixels do campo que faltava, e nada acontecia na tela).
    const falhar = (el, texto) => { msg.textContent = texto; msg.classList.add('is-error'); msg.setAttribute('role', 'alert'); if (!el) return; el.setAttribute('aria-invalid', 'true'); const ancora = el.type === 'checkbox' ? $('balcao-services') : (el.closest('label') || el); let aviso = document.getElementById('balcao-field-error'); if (!aviso) { aviso = document.createElement('small'); aviso.id = 'balcao-field-error'; aviso.className = 'field-error'; } aviso.textContent = texto; if (el.type === 'checkbox') ancora.before(aviso); else ancora.append(aviso); el.setAttribute('aria-describedby', 'balcao-field-error'); (el.closest('label') || el.closest('.admin-surface') || el).scrollIntoView({ block: 'center', behavior: 'smooth' }); setTimeout(() => { try { el.focus({ preventScroll: true }); } catch (_) {} }, 350); const limpa = () => { el.removeAttribute('aria-invalid'); el.removeAttribute('aria-describedby'); document.getElementById('balcao-field-error')?.remove(); }; el.addEventListener('input', limpa, { once: true }); el.addEventListener('change', limpa, { once: true }); };
    if (!$('balcao-name').value.trim()) { falhar($('balcao-name'), 'Informe o nome do cliente.'); return false; }
    { const p = window.BDJ_SEM_TEL.problema('balcao-phone'); if (p) { falhar($('balcao-phone'), p); return false; } }
    // v29.80.0 (pedido do Juliano, 27/08): venda SÓ de produto agora é permitida — o
    // registro entra como "Venda de produtos" (serviço R$0/0min, canal balcão) e o
    // comprovante mostra apenas as linhas de produto.
    if (!selectedServices().length && !selectedProducts().length) { falhar(document.querySelector('input[name="balcao-service"]'), 'Selecione ao menos um serviço ou produto.'); return false; }
    // Data e hora ficam no "Mais opções" (fechado): abre antes de apontar o campo.
    if (!$('balcao-date').value || !$('balcao-time').value) { const mais = document.querySelector('[data-balcao-mais]'); if (mais) mais.open = true; falhar(!$('balcao-date').value ? $('balcao-date') : $('balcao-time'), 'Informe a data e o horário aproximado.'); return false; }
    if (pagamento && !$('balcao-payment').value) { falhar($('balcao-payment-wrap'), 'Selecione a forma de pagamento.'); return false; }
    msg.classList.remove('is-error'); msg.removeAttribute('role');
    return true;
  }

  async function saveWalkin() {
    if (!validar()) return;
    const msg = $('balcao-message');
    const msgPagar = $('balcao-pagar-message');
    const name = $('balcao-name').value.trim();
    const services = selectedServices();
    const products = selectedProducts();
    const date = $('balcao-date').value;
    const time = $('balcao-time').value;
    const payment = $('balcao-payment').value;

    const saveBtn = $('balcao-confirm');
    saveBtn.disabled = true; saveBtn.textContent = 'Salvando…'; msgPagar.textContent = 'Salvando...';
    const semTel = window.BDJ_SEM_TEL.marcado('balcao-phone');
    try {
      const phone = (await window.BDJ_SEM_TEL.resolver(sb, 'balcao-phone')).trim();
      const { data, error } = await sb.rpc('admin_register_walkin_visit', {
        p_customer_name: name,
        p_customer_phone: phone,
        p_service_name: services.length ? services.map(s => s.name).join(' + ') : 'Venda de produtos',
        p_service_price: services.reduce((a, s) => a + s.price, 0),
        p_duration_minutes: services.reduce((a, s) => a + s.duration, 0),
        p_booking_date: date,
        p_start_time: time,
        p_payment_method: payment,
        p_notes: $('balcao-notes').value.trim() || null,
        p_selected_products: products.map(p => ({ name: p.name, price: p.price })),
        // v29.159.0 — caixinha no walk-in (pedido do Juliano, 09/09). Mesmo campo tip_amount
        // do "Concluir" da Agenda: fora do faturamento, sai no comprovante com agradecimento.
        p_professional_id: profEscolhido,
        p_tip_amount: Math.max(0, Number(String($('balcao-tip').value).replace(',', '.'))) || 0,
      });
      if (error) { msgPagar.textContent = error.message; return; }
      fecharPagamento();
      msgPagar.textContent = '';
      // v29.195.0 — "Como foi feito" vai pro cadastro (Preferências de estilo) quando mudou.
      {
        const styleField = $('balcao-style');
        const styleNow = styleField ? styleField.value.trim() : '';
        const stylePrefill = styleField ? (styleField.dataset.prefill || '') : '';
        if (styleField && styleNow !== stylePrefill) {
          const { data: styleRes, error: styleErr } = await sb.rpc('admin_set_customer_style', { p_phone: phone, p_style: styleNow, p_name: ($('balcao-name')?.value || '').trim() || null });
          if (styleErr || styleRes?.ok === false) alert(`Atendimento registrado, mas o "Como foi feito" NÃO foi salvo no cadastro: ${styleErr?.message || styleRes?.error || 'motivo desconhecido'}`);
        }
      }

      const row = Array.isArray(data) ? data[0] : data;
      let note = semTel ? ' Cliente sem telefone: ficou no histórico e nenhuma mensagem foi enviada.' : ' Cliente já estava cadastrado — histórico atualizado.';
      if (row?.is_new_customer && !semTel) {
        try {
          const { data: wa } = await sb.functions.invoke('send-walkin-welcome', { body: { name, phone } });
          note = wa?.sent
            ? ' Cliente novo — mensagem de boas-vindas enviada por WhatsApp.'
            : ' Cliente novo, cadastrado — a mensagem de boas-vindas não pôde ser enviada agora.';
        } catch {
          note = ' Cliente novo, cadastrado — a mensagem de boas-vindas não pôde ser enviada agora.';
        }
      }
      // Extras opcionais (v29.9.0, campo de nº da visita em v29.15.0): pontos de fidelidade
      // avulsos e o nº total desta visita — mesmo padrão do "Concluir" da Agenda, não
      // bloqueia o registro em si. A RPC converte o nº digitado em prior_visits usando a
      // reserva recém-criada como referência (migration 104).
      const loyaltyDelta = Number($('balcao-loyalty-delta').value) || 0;
      const visitNumberTyped = Math.floor(Number($('balcao-visit-number').value)) || 0;
      if (loyaltyDelta || visitNumberTyped >= 1) {
        const { error: extrasError } = await sb.rpc('admin_apply_completion_extras', { p_phone: phone, p_customer_name: name, p_loyalty_delta: loyaltyDelta, p_visit_number: visitNumberTyped >= 1 ? visitNumberTyped : null, p_booking_id: row?.booking_id || null });
        if (extrasError) note += ` (extras de fidelidade/nº da visita não salvos: ${extrasError.message})`;
      }

      // v29.121.0 — comprovante na hora (pedido do Juliano, 03/09/2026). O walk-in nasce de
      // uma RPC direto daqui e não passava por function nenhuma: quem mandava o comprovante
      // era só o cron do satisfaction-dispatch, de 15 em 15 min — e, num atendimento depois
      // das 20h, só no dia seguinte. Era o caso do Wellington: cliente sai da cadeira sem a
      // conta na mão e a dúvida sobre valores nasce sem nada pra conferir.
      // Falhar aqui não desfaz nada e nem trava a tela: o cron segue como rede de segurança.
      if (row?.booking_id && !semTel) {
        try {
          await sb.functions.invoke('satisfaction-dispatch', { body: { immediate: true, booking_id: row.booking_id, source: 'admin-balcao' } });
        } catch (receiptError) {
          console.error('[balcao] comprovante imediato', receiptError);
        }
      }

      msg.textContent = 'Atendimento registrado.' + note;
      // v29.179.0: quando o Balcão está embutido na tela Hoje, avisa a tela de fora pra ela se redesenhar.
      if (window.parent !== window) { try { window.parent.postMessage({ type: 'bdj:walkin-saved' }, location.origin); } catch (_) {} }

      $('balcao-name').value = ''; $('balcao-phone').value = ''; $('balcao-notes').value = ''; setPayment('');
      { const styleField = $('balcao-style'); if (styleField) { styleField.value = ''; styleField.dataset.prefill = ''; } }
      $('balcao-loyalty-delta').value = ''; $('balcao-visit-number').value = ''; $('balcao-tip').value = '';
      document.querySelectorAll('input[name="balcao-service"]:checked, input[name="balcao-product"]:checked').forEach(i => { i.checked = false; if (i.name === 'balcao-product') setProductQty(i, 1); else window.BDJ_LISTA.setQtd(i, 1); });
      window.BDJ_LISTA.resumirBlocos(document);
      document.querySelectorAll('.lista-bloco[open]').forEach(d => { d.open = false; });
      linkedCustomerId = null;
      renderCustomerTag(null);
      updateTotal();
      setDefaultDateTime();
      profManual = false;
      await profissionalDaEscala();
      await loadTodayLog();
    } finally {
      saveBtn.disabled = false; saveBtn.textContent = 'Confirmar';
    }
  }

  auth();
})();
