(() => {
  const cfg = window.BDJ_AGENDA_CONFIG || {};
  const sb = (cfg.supabaseUrl && cfg.supabaseAnonKey) ? supabase.createClient(cfg.supabaseUrl, cfg.supabaseAnonKey) : null;
  const $ = (id) => document.getElementById(id);
  const esc = window.BDJ_H.esc; // v29.177.0: uma cópia só, em admin-ux-v30.js
  const money = window.BDJ_H.money; // v29.179.0: uma cópia só, em admin-ux-v30.js
  const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

  const KIND_LABEL = { fixo: 'Custos fixos', variavel: 'Custos variáveis', retirada: 'Retiradas' };
  const KIND_ORDER = ['fixo', 'variavel', 'retirada'];
  const PAYMENT_LABEL = { pix: 'Pix', debito: 'Débito', credito: 'Crédito', dinheiro: 'Dinheiro', boleto: 'Boleto', transferencia: 'Transferência', outro: 'Outro' };

  let categories = [];      // {name, kind}
  let entries = [];         // lançamentos do mês
  let bookings = [];        // atendimentos concluídos do mês
  let feeRates = {};        // { debito: 2.12, credito: 4.61, ... }
  let recentBookings = [];  // últimos 7 dias, para o painel de taxas
  let parceiros = [];       // [{ nome, comissao, outros }] do período, do extrato de Equipe (v29.416.0)
  let parceirosFalhou = false;
  let onlinePayments = [];  // pagos pelo Checkout PagBank nos últimos 45 dias (v29.274.10)
  let ref = new Date(); ref.setHours(0, 0, 0, 0);

  const kindOf = (name) => (categories.find(c => c.name === name) || {}).kind || 'variavel';

  // v29.177.0 — fase 5 da reforma (pedido do Juliano, 11/09/2026): o Financeiro era só mensal e não
  // havia como ver "quanto entrou e saiu HOJE" fora da tela Hoje. Três recortes: dia, semana (terça a
  // sábado, mesma régua dos Relatórios) e mês. As setas andam no passo do recorte.
  let mode = 'mes';
  const cap = (t) => t.charAt(0).toUpperCase() + t.slice(1);
  function getRange() {
    const now = new Date(); now.setHours(0, 0, 0, 0);
    if (mode === 'dia') {
      const d = new Date(ref.getFullYear(), ref.getMonth(), ref.getDate());
      return { start: iso(d), end: iso(d), label: cap(d.toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' })), atCurrent: d >= now };
    }
    if (mode === 'semana') {
      const d = new Date(ref.getFullYear(), ref.getMonth(), ref.getDate());
      const dow = d.getDay(); // semana da casa: terça (2) a sábado (6); domingo/segunda contam pra semana seguinte
      const back = dow >= 2 ? dow - 2 : dow + 5;
      const start = new Date(d); start.setDate(d.getDate() - back);
      const end = new Date(start); end.setDate(start.getDate() + 4);
      const fmt = (x) => x.toLocaleDateString('pt-BR', { day: 'numeric', month: 'short' }).replace('.', '');
      return { start: iso(start), end: iso(end), label: `Semana de ${fmt(start)} a ${fmt(end)}`, atCurrent: end >= now };
    }
    const start = new Date(ref.getFullYear(), ref.getMonth(), 1);
    const end = new Date(ref.getFullYear(), ref.getMonth() + 1, 0);
    const atCurrent = ref.getFullYear() > now.getFullYear() || (ref.getFullYear() === now.getFullYear() && ref.getMonth() >= now.getMonth());
    return { start: iso(start), end: iso(end), label: cap(ref.toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' })), atCurrent };
  }
  function stepRef(dir) {
    if (mode === 'dia') ref = new Date(ref.getFullYear(), ref.getMonth(), ref.getDate() + dir);
    else if (mode === 'semana') ref = new Date(ref.getFullYear(), ref.getMonth(), ref.getDate() + 7 * dir);
    else ref = new Date(ref.getFullYear(), ref.getMonth() + dir, 1);
  }

  // ---------- auth ----------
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
  async function show() {
    $('admin-login').hidden = true; $('admin-app').hidden = false;
    $('admin-signout').onclick = () => sb.auth.signOut().then(() => location.reload());
    bindStaticUI();
    await loadCategories();
    await load();
  }

  // ---------- dados ----------
  async function loadCategories() {
    const { data, error } = await sb.from('finance_categories').select('name,kind,active,sort_order').eq('active', true).order('sort_order');
    if (error) { console.error(error); return; }
    categories = data || [];

    const rates = await sb.from('finance_fee_rates').select('method,label,rate_percent');
    if (rates.error) console.error(rates.error);
    feeRates = {};
    for (const r of (rates.data || [])) feeRates[r.method] = { label: r.label, rate: Number(r.rate_percent || 0) };

    const sel = $('fin-category');
    sel.innerHTML = KIND_ORDER.map(k => {
      const opts = categories.filter(c => c.kind === k);
      if (!opts.length) return '';
      return `<optgroup label="${esc(KIND_LABEL[k])}">${opts.map(c => `<option value="${esc(c.name)}">${esc(c.name)}</option>`).join('')}</optgroup>`;
    }).join('');
  }

  async function load() {
    const { start, end, label, atCurrent } = getRange();
    $('fin-range-label').textContent = label;
    $('fin-next').disabled = atCurrent;

    const sevenAgo = new Date(); sevenAgo.setDate(sevenAgo.getDate() - 6); sevenAgo.setHours(0, 0, 0, 0);
    const bookingCols = 'booking_date,service_price,products_price,payment_method,payment_split,fee_passed_to_customer,tip_amount,courtesy,loyalty_discount';

    const [entriesRes, bookingsRes, recentRes] = await Promise.all([
      sb.from('finance_entries').select('*').gte('entry_date', start).lte('entry_date', end).order('entry_date', { ascending: false }),
      sb.from('bookings').select(bookingCols).eq('status', 'completed').gte('booking_date', start).lte('booking_date', end),
      sb.from('bookings').select(bookingCols).eq('status', 'completed').gte('booking_date', iso(sevenAgo)).lte('booking_date', iso(new Date()))
    ]);
    await Promise.all([loadOnline(), loadParceiros(start, end)]);
    recentBookings = recentRes.error ? [] : (recentRes.data || []);
    if (recentRes.error) console.error(recentRes.error);
    if (entriesRes.error) { console.error(entriesRes.error); $('fin-list').innerHTML = '<p class="fin-empty">Não foi possível carregar os lançamentos.</p>'; return; }
    if (bookingsRes.error) console.error(bookingsRes.error);

    entries = entriesRes.data || [];
    bookings = bookingsRes.data || [];
    render();
  }

  // ---------- barbeiro parceiro (v29.416.0) ----------
  // Pedido do Juliano (12/12/2026): o lucro desconta a comissão do Dwight. Vem do mesmo extrato da aba Equipe, pela data do
  // atendimento (não a do pagamento), para o mês fechar mesmo com acerto pago depois. Reembolso e consumo ficam em linha própria.
  async function loadParceiros(start, end) {
    parceiros = []; parceirosFalhou = false;
    const lista = await sb.rpc('admin_list_professionals', { p_include_inactive: true });
    if (lista.error) { console.error(lista.error); parceirosFalhou = true; return; }
    const res = await Promise.all((lista.data || []).filter(p => !p.is_owner).map(async (p) => {
      const { data, error } = await sb.rpc('admin_professional_statement', { p_professional_id: p.id, p_start: start, p_end: end });
      if (error) { console.error(error); parceirosFalhou = true; return null; }
      const soma = (f) => Math.round((data || []).filter(f).reduce((s, l) => s + Number(l.amount || 0), 0) * 100) / 100;
      const ehComissao = (l) => String(l.kind || '').startsWith('cota_');
      return { nome: p.display_name || p.name, comissao: soma(ehComissao), outros: soma(l => !ehComissao(l)) };
    }));
    parceiros = res.filter(Boolean);
  }

  // ---------- PagBank online: recebido × a receber (v29.274.10) ----------
  // Caso do Juliano (05/10/2026): o Marcelo pagou no crédito pelo link do PagBank, o card dizia
  // "pago" e o dinheiro não estava na conta. Venda online no cartão cai num prazo diferente da
  // maquininha (o padrão do PagBank para link/checkout é 30 dias no crédito), e o PagBank NÃO
  // manda a data de liberação na notificação. Por isso o prazo é ajustável aqui, por forma de
  // pagamento, e o quadro mostra PREVISÃO — a data exata está no app do PagBank (Extrato →
  // Lançamentos futuros). Guardado no aparelho: é configuração de leitura, não dado do negócio.
  const PRAZO_KEY = 'bdj_prazo_online_v1';
  const PRAZO_PADRAO = { pix: 0, debito: 1, credito: 30 };
  const lerPrazos = () => {
    try { return { ...PRAZO_PADRAO, ...(JSON.parse(localStorage.getItem(PRAZO_KEY) || '{}')) }; } catch { return { ...PRAZO_PADRAO }; }
  };
  const ONLINE_LABEL = { pix: 'Pix', debito: 'Débito', credito: 'Crédito' };

  async function loadOnline() {
    const desde = new Date(); desde.setDate(desde.getDate() - 45);
    const pays = await sb.from('payments').select('booking_id,method,amount_cents,paid_at,status').eq('status', 'paid').gte('paid_at', desde.toISOString()).order('paid_at', { ascending: false });
    if (pays.error) { console.error(pays.error); onlinePayments = []; return; }
    const lista = pays.data || [];
    const ids = [...new Set(lista.map(p => p.booking_id).filter(Boolean))];
    const nomes = {};
    if (ids.length) {
      const bk = await sb.from('bookings').select('id,customer_name,booking_date').in('id', ids);
      for (const b of (bk.data || [])) nomes[b.id] = b;
    }
    onlinePayments = lista.map(p => ({ ...p, booking: nomes[p.booking_id] || null }));
  }

  // Previsão de quando cai: data do pagamento + prazo da forma, em dias corridos.
  function previsao(p, prazos) {
    const d = new Date(p.paid_at);
    d.setHours(0, 0, 0, 0);
    d.setDate(d.getDate() + Number(prazos[p.method] ?? 0));
    return d;
  }

  function renderOnline() {
    const box = $('fin-online');
    if (!box) return;
    const prazos = lerPrazos();
    const hoje = new Date(); hoje.setHours(0, 0, 0, 0);
    const linhas = onlinePayments.map(p => ({ ...p, cai: previsao(p, prazos), valor: Number(p.amount_cents || 0) / 100 }));
    const aReceber = linhas.filter(l => l.cai > hoje);
    const totalAReceber = aReceber.reduce((s, l) => s + l.valor, 0);
    const proxima = aReceber.slice().sort((a, b) => a.cai - b.cai)[0];
    const dia = (d) => d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });

    const campos = ['credito', 'debito', 'pix'].map(m => `<label class="fin-prazo">${ONLINE_LABEL[m]} <input type="number" min="0" max="60" inputmode="numeric" data-prazo="${m}" value="${esc(String(prazos[m]))}" style="width:3.6em;min-height:0;height:auto;padding:2px 6px;display:inline-block"> dias</label>`).join(' ');

    const rows = linhas.map(l => `<tr>
      <td>${esc(dia(new Date(l.paid_at)))}</td>
      <td>${esc(l.booking ? l.booking.customer_name : '—')}</td>
      <td>${esc(ONLINE_LABEL[l.method] || l.method || '—')}</td>
      <td class="num">${esc(money(l.valor))}</td>
      <td class="num">${esc(dia(l.cai))} · ${l.cai > hoje ? '<b class="fin-strong">a receber</b>' : 'já deve ter caído'}</td>
    </tr>`).join('');

    box.innerHTML = `<h3>PagBank online — recebido × a receber</h3>
      <div class="fin-fees-grid">
        <div><span>A receber</span><strong data-online-areceber>${esc(money(totalAReceber))}</strong></div>
        <div><span>Próxima liberação</span><strong>${proxima ? esc(`${dia(proxima.cai)} · ${money(proxima.valor)}`) : '—'}</strong></div>
        <div><span>Pagamentos (45 dias)</span><strong>${linhas.length}</strong></div>
      </div>
      ${linhas.length ? `<table><thead><tr><th>Pago em</th><th>Cliente</th><th>Forma</th><th class="num">Valor</th><th class="num">Cai em</th></tr></thead><tbody>${rows}</tbody></table>` : '<p class="fin-empty is-tight">Nenhum pagamento online nos últimos 45 dias.</p>'}
      <p class="fin-note">Previsão pelo prazo do seu plano no PagBank (venda online cai diferente da maquininha). Ajuste se o seu for outro: ${campos}. A data exata fica no app do PagBank, em Extrato → Lançamentos futuros.</p>`;

    box.querySelectorAll('[data-prazo]').forEach(inp => {
      inp.onchange = () => {
        const atual = lerPrazos();
        const n = Math.max(0, Math.min(60, Math.round(Number(inp.value) || 0)));
        atual[inp.dataset.prazo] = n;
        try { localStorage.setItem(PRAZO_KEY, JSON.stringify(atual)); } catch { /* sem storage: vale só nesta tela */ }
        renderOnline();
      };
    });
  }

  // ---------- cálculo ----------
  function totals() {
    // v29.20.0 — cortesia (por conta da casa) zera o SERVIÇO na receita (produto vendido
    // junto continua contando); caixinha fica FORA do faturamento, somada à parte.
    const revenue = bookings.reduce((s, b) => s + bookingValue(b), 0);
    const tips = bookings.reduce((s, b) => s + Number(b.tip_amount || 0), 0);
    const courtesyCount = bookings.filter(b => b.courtesy).length;
    const courtesyValue = bookings.filter(b => b.courtesy).reduce((s, b) => s + Number(b.service_price || 0), 0);
    let fixo = 0, variavel = 0, retirada = 0;
    for (const e of entries) {
      const v = Number(e.amount || 0);
      const k = kindOf(e.category);
      if (k === 'retirada') retirada += v; else if (k === 'fixo') fixo += v; else variavel += v;
    }
    // v29.415.0 — pedido do Juliano (12/12/2026): toda taxa de maquininha sai do lucro. Antes só descontava a venda marcada
    // como "absorvida", e nenhuma nunca foi marcada. Só fica de fora a taxa comprovadamente repassada ao cliente.
    const taxaAbsorvida = sumFees(bookings.filter(b => b.fee_passed_to_customer !== true));
    variavel += taxaAbsorvida;
    const custoParceiros = parceiros.reduce((s, p) => s + p.comissao + p.outros, 0);
    variavel += custoParceiros;

    const expenses = fixo + variavel;
    return { revenue, tips, courtesyCount, courtesyValue, fixo, variavel, retirada, taxaAbsorvida, custoParceiros, expenses, profit: revenue - expenses, net: revenue - expenses - retirada, count: bookings.length };
  }

  // dia em que a receita acumulada passou a cobrir as despesas do mês
  function breakEvenDay(expenses) {
    if (expenses <= 0) return null;
    const byDay = {};
    for (const b of bookings) byDay[b.booking_date] = (byDay[b.booking_date] || 0) + bookingValue(b);
    let acc = 0;
    for (const day of Object.keys(byDay).sort()) {
      acc += byDay[day];
      if (acc >= expenses) return day;
    }
    return null;
  }

  function renderBreakEven(t) {
    const box = $('fin-breakeven');
    box.classList.remove('is-ok');
    if (t.expenses <= 0) { box.innerHTML = '<p>Lance seus custos para ver o ponto de equilíbrio deste mês.</p>'; return; }

    const ticket = t.count ? t.revenue / t.count : 0;
    const needed = ticket > 0 ? Math.ceil(t.expenses / ticket) : null;
    const pct = Math.min(100, t.expenses > 0 ? (t.revenue / t.expenses) * 100 : 0);
    const day = breakEvenDay(t.expenses);

    if (day) {
      box.classList.add('is-ok');
      const d = new Date(`${day}T12:00:00`).toLocaleDateString('pt-BR', { day: '2-digit', month: 'long' });
      box.innerHTML = `<p>Você passou do ponto de equilíbrio em <strong>${esc(d)}</strong>. Tudo que entrou depois disso é lucro.</p>
        <div class="fin-bar"><i class="is-ok" style="width:100%"></i></div>`;
      return;
    }

    const falta = t.expenses - t.revenue;
    box.innerHTML = `<p>Faltam <strong>${esc(money(falta))}</strong> para cobrir os custos do mês${needed ? ` — cerca de <strong>${Math.max(0, needed - t.count)} atendimentos</strong> ao ticket médio de ${esc(money(ticket))}` : ''}.</p>
      <div class="fin-bar"><i style="width:${pct.toFixed(1)}%"></i></div>`;
  }

  // ---------- taxa da maquininha ----------
  // v29.20.0: cortesia não tem valor de serviço cobrado (produtos vendidos junto contam)
  // v29.138.0: o prêmio da fidelidade (loyalty_discount) sai da receita — service_price é o
  // preço de tabela, bruto (migration 137). Antes o corte grátis entrava como R$ 40 recebidos.
  const bookingValue = (b) => (b.courtesy ? 0 : Math.max(0, Number(b.service_price || 0) - Number(b.loyalty_discount || 0))) + Number(b.products_price || 0);
  // v29.411.0 — pagamento dividido: cada parte paga a taxa da própria forma.
  const partesPagas = (b) => (Array.isArray(b.payment_split) && b.payment_split.length)
    ? b.payment_split.map(p => ({ method: p.method, amount: Number(p.amount || 0) }))
    : [{ method: b.payment_method, amount: bookingValue(b) }];
  const taxaDaParte = (p) => p.amount * (feeRates[p.method]?.rate || 0) / 100;
  const feeOf = (b) => partesPagas(b).reduce((s, p) => s + taxaDaParte(p), 0);
  const sumFees = (list) => list.reduce((s, b) => s + feeOf(b), 0);

  function renderFees() {
    const box = $('fin-fees');
    const todayIso = iso(new Date());
    const feeMonth = sumFees(bookings);

    if (feeMonth <= 0 && !recentBookings.some(feeOf)) {
      box.innerHTML = '<h3>Taxa da maquininha</h3><p class="fin-empty is-tight">Nenhum pagamento em cartão neste período.</p>';
      return;
    }

    const feeToday = sumFees(recentBookings.filter(b => b.booking_date === todayIso));
    const feeWeek = sumFees(recentBookings);

    // por modalidade, no mês selecionado
    const byMethod = {};
    for (const b of bookings) for (const p of partesPagas(b)) {
      const r = feeRates[p.method];
      if (!r || !r.rate) continue;
      const m = (byMethod[p.method] ||= { label: r.label, rate: r.rate, qtd: 0, volume: 0, fee: 0, repassado: 0 });
      const f = taxaDaParte(p);
      m.qtd++; m.volume += p.amount; m.fee += f;
      if (b.fee_passed_to_customer === true) m.repassado += f;
    }

    const rows = Object.values(byMethod).map(m => `<tr>
      <td><b>${esc(m.label)}</b></td>
      <td class="num">${m.qtd}</td>
      <td class="num">${esc(money(m.volume))}</td>
      <td class="num">${m.rate.toString().replace('.', ',')}%</td>
      <td class="num"><b>${esc(money(m.fee))}</b></td>
    </tr>`).join('');

    const repassado = Object.values(byMethod).reduce((s, m) => s + m.repassado, 0);
    const periodo = { dia: 'No dia', semana: 'Na semana', mes: 'No mês' }[mode]; // v29.415.0: dizia "No mês" até na visão de semana

    box.innerHTML = `<h3>Taxa da maquininha</h3>
      <div class="fin-fees-grid">
        <div><span>Hoje</span><strong>${esc(money(feeToday))}</strong></div>
        <div><span>Últimos 7 dias</span><strong>${esc(money(feeWeek))}</strong></div>
        <div><span>${periodo}</span><strong data-taxa-periodo>${esc(money(feeMonth))}</strong></div>
      </div>
      <table><thead><tr><th>Modalidade</th><th class="num">Qtd</th><th class="num">Volume</th><th class="num">Taxa</th><th class="num">Descontado</th></tr></thead><tbody>${rows}</tbody></table>
      <p class="fin-note">Já descontada do lucro, venda por venda. Não precisa lançar em despesas.${repassado > 0 ? ` <b class="fin-strong">${esc(money(repassado))}</b> foi repassado ao cliente e não entra como custo.` : ''}</p>`;
  }

  function render() {
    const t = totals();
    $('fin-metric-revenue').textContent = money(t.revenue);
    // v29.20.0: caixinhas (fora do faturamento) e cortesias aparecem no detalhe da receita
    const extraBits = [];
    if (t.tips > 0) extraBits.push(`${money(t.tips)} em caixinhas`);
    if (t.courtesyCount > 0) extraBits.push(`${t.courtesyCount} cortesia${t.courtesyCount === 1 ? '' : 's'} (${money(t.courtesyValue)} não cobrados)`);
    $('fin-metric-revenue-detail').textContent = `${t.count} atendimento${t.count === 1 ? '' : 's'} concluído${t.count === 1 ? '' : 's'}${extraBits.length ? ' · ' + extraBits.join(' · ') : ''}`;
    $('fin-metric-expense').textContent = money(t.expenses);
    $('fin-metric-expense-detail').textContent = `${money(t.fixo)} fixos · ${money(t.variavel)} variáveis${parceirosFalhou ? ' · comissões não carregaram, o lucro está sem esse desconto' : ''}`;
    $('fin-metric-profit').textContent = money(t.profit); document.getElementById('fin-metric-profit').classList.toggle('is-negative', t.profit < 0);
    $('fin-metric-profit-detail').textContent = t.profit >= 0 ? 'antes da sua retirada' : 'prejuízo no mês';
    $('fin-metric-net').textContent = money(t.net); document.getElementById('fin-metric-net').classList.toggle('is-negative', t.net < 0);
    $('fin-metric-net-detail').textContent = t.retirada > 0 ? `você retirou ${money(t.retirada)}` : 'nenhuma retirada lançada';

    renderBreakEven(t);
    renderFees();
    renderOnline();

    const auto = [
      { nome: 'Taxa da maquininha', detalhe: 'calculada sozinha, pelas vendas no cartão', valor: t.taxaAbsorvida, id: 'taxa' },
      ...parceiros.flatMap(p => [
        { nome: `Comissão: ${p.nome}`, detalhe: 'calculada sozinha, pelo extrato da Equipe', valor: p.comissao, id: 'comissao' },
        { nome: `Reembolso e consumo: ${p.nome}`, detalhe: 'acertado junto com a comissão', valor: p.outros, id: 'parceiro-outros' },
      ]),
    ].filter(x => Math.abs(x.valor) >= 0.005);
    if (!entries.length && !auto.length) { $('fin-list').innerHTML = '<p class="fin-empty">Nenhum lançamento neste mês ainda.</p>'; return; }

    const groups = KIND_ORDER.map(k => {
      const list = entries.filter(e => kindOf(e.category) === k);
      // v29.415.0: a taxa aparece na lista como linha calculada (sem Excluir); v29.416.0: as comissões também, para a soma bater com o card de despesas.
      const calculadas = k === 'variavel' ? auto : [];
      if (!list.length && !calculadas.length) return '';
      const sum = list.reduce((s, e) => s + Number(e.amount || 0), 0) + calculadas.reduce((s, x) => s + x.valor, 0);
      const linhasAuto = calculadas.map(x => `<div class="fin-row" data-auto="${x.id}">
          <span class="fin-day">auto</span>
          <span class="fin-what"><strong>${esc(x.nome)}</strong><small>${esc(x.detalhe)}</small></span>
          <span class="fin-amount">${esc(money(x.valor))}</span>
        </div>`).join('');
      const rows = list.map(e => {
        const d = new Date(`${e.entry_date}T12:00:00`);
        const day = d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });
        const extra = [e.description, PAYMENT_LABEL[e.payment_method]].filter(Boolean).join(' · ');
        return `<div class="fin-row">
          <span class="fin-day">${esc(day)}</span>
          <span class="fin-what"><strong>${esc(e.category)}${e.is_recurring ? '<span class="fin-tag">fixo mensal</span>' : ''}</strong>${extra ? `<small>${esc(extra)}</small>` : ''}</span>
          <span class="fin-amount">${esc(money(e.amount))}</span>
          <button class="fin-del" type="button" data-del="${esc(e.id)}">Excluir</button>
        </div>`;
      }).join('');
      return `<div class="fin-group-title"><span>${esc(KIND_LABEL[k])}</span><b>${esc(money(sum))}</b></div>${linhasAuto}${rows}`;
    }).join('');

    $('fin-list').innerHTML = groups;
    $('fin-list').querySelectorAll('[data-del]').forEach(btn => { btn.onclick = () => removeEntry(btn.dataset.del); });
  }

  // ---------- ações ----------
  function msg(text, ok = false) {
    const el = $('fin-message');
    el.textContent = text;
    el.style.color = ok ? '#a8c07f' : '';
    if (text) setTimeout(() => { if (el.textContent === text) el.textContent = ''; }, 4000);
  }

  async function saveEntry() {
    const date = $('fin-date').value;
    const category = $('fin-category').value;
    const amount = Number(String($('fin-amount').value).replace(',', '.'));
    if (!date) return msg('Escolha a data.');
    if (!category) return msg('Escolha a categoria.');
    if (!(amount > 0)) return msg('Informe um valor maior que zero.');

    const payload = {
      entry_date: date,
      category,
      amount,
      description: $('fin-description').value.trim() || null,
      payment_method: $('fin-payment').value || null,
      is_recurring: $('fin-recurring').checked
    };
    $('fin-save').disabled = true;
    const { error } = await sb.from('finance_entries').insert(payload);
    $('fin-save').disabled = false;
    if (error) { console.error(error); return msg('Não foi possível lançar. Tente de novo.'); }

    $('fin-amount').value = '';
    $('fin-description').value = '';
    msg('Lançado.', true);
    await load();
  }

  async function removeEntry(id) {
    const row = entries.find(e => e.id === id);
    if (!row) return;
    if (!await BDJ_UX.confirm(`Excluir o lançamento de ${money(row.amount)} em "${row.category}"?`)) return;
    const { error } = await sb.from('finance_entries').delete().eq('id', id);
    if (error) { console.error(error); return msg('Não foi possível excluir.'); }
    await load();
  }

  // traz os lançamentos marcados como recorrentes do mês anterior, na mesma data do mês atual
  async function repeatRecurring() {
    const prevStart = new Date(ref.getFullYear(), ref.getMonth() - 1, 1);
    const prevEnd = new Date(ref.getFullYear(), ref.getMonth(), 0);
    const { data, error } = await sb.from('finance_entries').select('*').eq('is_recurring', true).gte('entry_date', iso(prevStart)).lte('entry_date', iso(prevEnd));
    if (error) { console.error(error); return msg('Não foi possível buscar o mês passado.'); }
    if (!data || !data.length) return msg('Nenhum lançamento fixo no mês passado.');

    const lastDay = new Date(ref.getFullYear(), ref.getMonth() + 1, 0).getDate();
    const already = new Set(entries.filter(e => e.is_recurring).map(e => e.category));
    const toInsert = data
      .filter(e => !already.has(e.category))
      .map(e => {
        const day = Math.min(Number(e.entry_date.slice(8, 10)), lastDay);
        return {
          entry_date: `${ref.getFullYear()}-${String(ref.getMonth() + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
          category: e.category,
          amount: e.amount,
          description: e.description,
          payment_method: e.payment_method,
          is_recurring: true
        };
      });

    if (!toInsert.length) return msg('Os fixos deste mês já estão lançados.');
    if (!await BDJ_UX.confirm(`Repetir ${toInsert.length} lançamento(s) fixo(s) do mês passado?`)) return;

    const { error: insErr } = await sb.from('finance_entries').insert(toInsert);
    if (insErr) { console.error(insErr); return msg('Não foi possível repetir.'); }
    msg(`${toInsert.length} lançamento(s) repetido(s).`, true);
    await load();
  }

  function bindStaticUI() {
    $('fin-date').value = iso(new Date());
    $('fin-prev').onclick = () => { stepRef(-1); load(); };
    $('fin-next').onclick = () => { if ($('fin-next').disabled) return; stepRef(1); load(); };
    document.querySelectorAll('[data-fin-mode]').forEach(b => b.onclick = () => {
      mode = b.dataset.finMode; ref = new Date();
      document.querySelectorAll('[data-fin-mode]').forEach(x => x.classList.toggle('is-active', x === b));
      load();
    });
    $('fin-save').onclick = saveEntry;
    $('fin-repeat').onclick = repeatRecurring;
    $('fin-amount').addEventListener('keydown', e => { if (e.key === 'Enter') saveEntry(); });
  }

  auth();
})();
