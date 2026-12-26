// admin-v15-4-agenda.js - parte 4/7 de admin-v15-4.js. Modo Agenda
// (admin-agenda.html): calendario, cards de agendamento, bloqueios de
// horario. bindBookingActions() aqui tambem eh usada por
// admin-v15-4-atendimento.js. Ver header de admin-v15-4-core.js.

  function initAgenda(){selectedDate=new URLSearchParams(location.search).get('data')||isoLocal(new Date());calendarMonth=new Date(selectedDate+'T12:00:00');calendarMonth.setDate(1);$('calendar-prev').onclick=()=>{calendarMonth.setMonth(calendarMonth.getMonth()-1);refreshCalendar()};$('calendar-next').onclick=()=>{calendarMonth.setMonth(calendarMonth.getMonth()+1);refreshCalendar()};$('block-all-day').onchange=()=>{const allDay=$('block-all-day').checked;$('block-time-fields').hidden=allDay;$('block-range-wrap').hidden=!allDay;if(!allDay)$('block-range-end').value=''};$('block-save').onclick=saveBlock;refreshCalendar();loadAgendaDay()}
  // Bloqueios do mês inteiro (pedido do Juliano: ver de relance no calendário quais dias
  // estão fechados/bloqueados sem precisar clicar em cada um). Separado de loadBlocks()
  // (que só busca o dia selecionado, pro painel de baixo) porque aqui precisa do mês todo.
  async function loadMonthBlocks(){if(!window.__bdjDiasExtras){window.__bdjDiasExtras=new Set();try{const {data:dx}=await sb.rpc('dias_abertos_extra');(dx||[]).forEach(x=>window.__bdjDiasExtras.add(String(x.dia).slice(0,10)))}catch(e){}}const y=calendarMonth.getFullYear(),m=calendarMonth.getMonth(),first=isoLocal(new Date(y,m,1)),last=isoLocal(new Date(y,m+1,0));const {data}=await sb.from('schedule_blocks').select('block_date,all_day').gte('block_date',first).lte('block_date',last);monthBlocks=data||[]}
  async function refreshCalendar(){await loadMonthBlocks();renderCalendar()}
  function renderCalendar(){setText('calendar-title',calendarMonth.toLocaleDateString('pt-BR',{month:'long',year:'numeric'}).replace(/^./,c=>c.toUpperCase()));const grid=$('calendar-grid'),y=calendarMonth.getFullYear(),m=calendarMonth.getMonth(),first=new Date(y,m,1),last=new Date(y,m+1,0),start=(first.getDay()+6)%7;let html=['Seg','Ter','Qua','Qui','Sex','Sáb','Dom'].map(d=>`<span class="calendar-weekday">${d}</span>`).join('');for(let i=0;i<start;i++)html+='<span class="calendar-day is-empty"></span>';for(let d=1;d<=last.getDate();d++){const dt=new Date(y,m,d),ds=isoLocal(dt),count=allBookings.filter(x=>x.booking_date===ds&&x.status!=='cancelled'&&x.status!=='no_show').length;
   // Dia fechado (não atende): domingo/segunda, igual o resto do sistema (agenda pública,
   // JuIA, admin_create_booking) já trata como fixo, sem tabela de horário de funcionamento.
   const closed=(dt.getDay()===0||dt.getDay()===1)&&!(window.__bdjDiasExtras||new Set()).has(ds); // v29.403.0: dia aberto fora da escala
   const dayBlocks=(monthBlocks||[]).filter(b=>b.block_date===ds);
   const fullyBlocked=dayBlocks.some(b=>b.all_day);
   const partiallyBlocked=!fullyBlocked&&dayBlocks.length>0;
   const flag=closed?'<i class="day-flag day-flag-closed" title="Não atende" aria-label="Não atende">'+BDJ_SHELL.icone('fechado')+'</i>':fullyBlocked?'<i class="day-flag day-flag-locked" title="Dia bloqueado" aria-label="Dia bloqueado">'+BDJ_SHELL.icone('cadeado')+'</i>':partiallyBlocked?'<i class="day-flag day-flag-partial" title="Bloqueio parcial" aria-label="Bloqueio parcial">'+BDJ_SHELL.icone('espera')+'</i>':'';
   html+=`<button class="calendar-day ${ds===selectedDate?'is-selected':''} ${ds===isoLocal(new Date())?'is-today':''}" data-date="${ds}">${flag}<span>${d}</span>${count?`<small>${count}</small>`:''}</button>`}grid.innerHTML=html;grid.querySelectorAll('[data-date]').forEach(b=>b.onclick=()=>{selectedDate=b.dataset.date;renderCalendar();loadAgendaDay()})}
  // v29.225.0 (pedido do Juliano, 23/09/2026): o bloqueio de horário aparece na lista do dia, na ordem
  // dos horários, entre os agendamentos — antes ficava só na caixa "Bloquear dia ou horário", longe da
  // agenda. Dia inteiro fechado vira uma faixa no topo. A caixa de baixo continua (é onde se cria).
  function blockDayRow(x){
    const faixa=x.all_day?'Dia inteiro':`${String(x.start_time||'').slice(0,5)}–${String(x.end_time||'').slice(0,5)}`;
    return `<div class="agenda-block-inline${x.all_day?' is-all-day':''}"><span class="agenda-block-inline-time">${faixa}</span><span class="agenda-block-inline-text"><strong>Bloqueado</strong><small>${esc(x.reason||'Bloqueio administrativo')}</small></span><button type="button" data-delete-block="${x.id}">Liberar</button></div>`;
  }
  // v29.330.0 (pedido do Juliano, 31/10/2026): "dependendo do corte eu faço em 30 min; se tiver 30 min entre um
  // atendimento e outro dá pra encaixar — queria algum mecanismo que mostrasse isso". Os buracos de 30 min ou mais
  // (admin_encaixes, migração 208) entram na lista do dia, na ordem dos horários, como os bloqueios. Atendimento
  // concluído sai da conta: quem termina antes abre o buraco na hora (o Lucas, previsto até 12:30, foi concluído
  // às 11:40). "Encaixar" abre o Novo agendamento com o dia e a hora preenchidos.
  async function loadEncaixes(){
    if(selectedDate<isoLocal(new Date()))return [];
    try{const {data,error}=await sb.rpc('admin_encaixes',{p_date:selectedDate,p_min_minutes:30});if(error)throw error;return Array.isArray(data)?data:[]}
    catch(e){console.error('[agenda] admin_encaixes',e);return []}
  }
  function gapDayRow(g){
    const ini=String(g.inicio||'').slice(0,5),fim=String(g.fim||'').slice(0,5),min=Number(g.minutos)||0;
    const cabe=min>=90?'cabe um combo':min>=45?'cabe um corte':'corte rápido ou barba';
    return `<div class="agenda-gap-inline"><span class="agenda-gap-inline-time">${ini}–${fim}</span><span class="agenda-block-inline-text"><strong>Livre · ${min} min</strong><small>${cabe}</small></span><button type="button" data-encaixar="${ini}">Encaixar</button></div>`;
  }
  async function loadAgendaDay(){
    setText('agenda-date-title',formatDate(selectedDate));
    const rows=allBookings.filter(x=>x.booking_date===selectedDate).sort((a,b)=>a.start_time.localeCompare(b.start_time)),list=$('agenda-day-list');
    const [blocks,gaps]=await Promise.all([loadBlocks(),loadEncaixes()]);
    const itens=[...rows.map(x=>({t:String(x.start_time||''),html:bookingCard(x)})),...blocks.map(x=>({t:x.all_day?'':String(x.start_time||''),html:blockDayRow(x)})),...(blocks.some(x=>x.all_day)?[]:gaps.map(g=>({t:String(g.inicio||''),html:gapDayRow(g)})))].sort((a,b)=>a.t.localeCompare(b.t));
    list.innerHTML=itens.length?itens.map(i=>i.html).join(''):'<div class="admin-empty">Nenhum agendamento nesta data.</div>';
    bindBookingActions(list);
    list.querySelectorAll('[data-delete-block]').forEach(b=>b.onclick=()=>deleteBlock(b.dataset.deleteBlock));
    list.querySelectorAll('[data-encaixar]').forEach(b=>b.onclick=()=>{try{sessionStorage.setItem('bdj-prefill-booking',JSON.stringify({date:selectedDate,time:b.dataset.encaixar,notes:'Encaixe'}))}catch(e){}location.href='admin-agendamento.html'});
  }
  // Card colapsado por padrão (só resumo: hora/nome/status/total) — pedido do Juliano
  // depois que os campos de preço/pagamento (v28.22-28.23) deixaram o card alto demais,
  // forçando rolar muito com vários agendamentos no dia. Clique no resumo expande o
  // detalhe completo (serviço, telefone, preços, pagamento, produtos, ações). Reaproveitado
  // por admin-v15-4-atendimento.js via bookingCardHtml() pra manter o mesmo visual.
  function bookingCardHtml(x,actionsHtml){
    const email=x.customer_email?`<a class="admin-contact-link" href="${emailLink(x)}">${esc(x.customer_email)}</a>`:'';
    // v29.188.0 — o resumo do card abate o prêmio da fidelidade (serviço por nossa conta = R$ 0)
    const total=money(Math.max(0,Number(x.service_price||0)-(x.courtesy?0:Math.min(Number(x.loyalty_discount||0),Number(x.service_price||0))))+Number(x.products_price||0));
    // v28.68.0: cliente que avisou ter feito o Pix antecipado. É DECLARAÇÃO do cliente, não
    // confirmação de pagamento — por isso o texto pede conferência em vez de afirmar "pago".
    // v29.3.0: a declaração agora diz PARA QUAL CHAVE, pra abrir o app certo de primeira,
    // e ganha o botão de confirmar — que avisa o cliente por WhatsApp.
    const prepayKeyLabel=x.prepay_key==='picpay'?'PicPay · e-mail contato@barbeariadoju.com.br':'PagBank · celular 11967073038';
    // v29.22.0: prepay_key='checkout' é pagamento pela API PagBank, confirmado por
    // webhook — nasce já confirmado, sem botão de conferência (nada a conferir).
    // v29.84.0: o selo diz COMO o cliente pagou (Pix/débito/crédito) — o webhook já
    // gravava payments.method, só ninguém mostrava (pedido do Juliano, caso Pedro 28/08).
    const paidOnline=(x.payments||[]).find(p=>p&&p.status==='paid'&&p.method);
    const onlineVia=paidOnline?({pix:'Pix',credito:'cartão de crédito',debito:'cartão de débito'}[paidOnline.method]||paidOnline.method):'';
    const sinal=sinalInfo(x);
    const prepay=x.prepay_declared_at
      ? (x.prepay_confirmed_at
        ? (x.prepay_key==='checkout'
          ? `<span class="admin-prepay-flag is-confirmed" title="Pago pelo Checkout PagBank — confirmação automática">Pago online (PagBank${onlineVia?` · ${onlineVia}`:''}) — automático</span>`
          : `<span class="admin-prepay-flag is-confirmed" title="Você confirmou o recebimento">${sinal?`Sinal de ${money(sinal.valor)} recebido no Pix${sinal.aberto?`<b class="admin-prepay-falta">Falta cobrar ${money(sinal.falta)}</b>`:''}`:'Pix recebido e confirmado'}</span>`)
        : `<span class="admin-prepay-flag" title="O cliente declarou ter pago por Pix — confira o comprovante">${sinal?`Cliente diz ter pago o sinal de ${money(sinal.valor)} por Pix`:'Cliente diz ter adiantado por Pix'}<br><small>Conferir em: <b>${esc(prepayKeyLabel)}</b></small></span><button type="button" class="btn primary admin-prepay-confirm" data-confirm-prepay="${x.id}">Confirmar que o Pix${sinal?` de ${money(sinal.valor)}`:''} caiu</button>`)
      : '';
    // v29.274.9 — o selo do resumo diz a forma de verdade. Pago no crédito pelo Checkout aparecia "Pix ✓" e confundiu o Juliano (Marcelo, 08/10): crédito cai no PagBank em outro prazo.
    const miniForma=x.prepay_key==='checkout'?(paidOnline?({pix:'Pix',credito:'Crédito',debito:'Débito'}[paidOnline.method]||'Pago'):'Pago'):'Pix';
    const prepayMini=x.prepay_declared_at?`<span class="admin-prepay-dot" title="${x.prepay_confirmed_at?(onlineVia?`Pago online · ${onlineVia}`:'Pix confirmado'):'Pix antecipado declarado'}">${x.prepay_confirmed_at?(sinal?`Sinal ${money(sinal.valor)} ✓`:`${miniForma} ✓`):(sinal?'Sinal a conferir':'Pix')}</span>`:'';
    return `<article class="admin-booking-card ${statusClass(x.status)}" data-booking-card="${x.id}"><button type="button" class="admin-booking-summary" data-toggle-card aria-expanded="false"><span class="admin-booking-time-mini">${x.start_time.slice(0,5)}${x.end_time?`<small class="admin-booking-fim" title="Previsão de término">até ${String(x.end_time).slice(0,5)}</small>`:''}${terminoRealHtml(x)}</span><span class="admin-booking-summary-main"><strong><span class="admin-nome">${esc(x.customer_name)}</span>${prepayMini}${x.club_subscription_id?' <span class="admin-clube-mini" title="Visita coberta pelo Clube do Ju">Clube</span>':''}${x.channel==='porta'?` <span class="admin-clube-mini" title="Chegou sem agendamento e pegou a senha digital pelo QR da parede (v29.241.0)">Porta${x.senha_numero?` · senha ${x.senha_numero}`:''}</span>`:''}</strong>${visitBadgeHtml(x)}${loyaltyBadgeHtml(x)}<small>${esc(x.service_name)}</small>${typeof styleReminderHtml==='function'?styleReminderHtml(x):''}</span><span class="admin-status ${statusClass(x.status)}">${statusLabel(x.status)}</span><span class="admin-booking-summary-total">${total}</span><span class="admin-booking-chevron">⌄</span></button><div class="admin-booking-detail"><div class="admin-booking-detail-inner"><small class="admin-services-full">${esc(x.service_name)}</small><small>${formatPhone(x.customer_phone)} • até ${x.end_time?.slice(0,5)||''} • ${x.duration_minutes} min</small>${benefitChipsHtml(x)}${x.whatsapp_unreachable_at?'<small class="admin-sem-whats" title="A confirmação do agendamento não entrou: o WhatsApp respondeu que este número não existe (v29.208.0, anti-trote). Pode ser trote ou cliente sem WhatsApp: ligue antes.">Número sem WhatsApp: confira antes, pode ser trote</small>':''}${x.alerta_trote?`<small class="admin-sem-whats" title="Rastro anti-trote (v29.307.0): este agendamento veio da mesma internet de uma falta, de um cliente bloqueado ou de uma tentativa barrada. IP de celular é compartilhado: é aviso, não prova.">${esc(x.alerta_trote)}</small>`:''}${prepay}${priceSummaryHtml(x)}${email}${productsHtml(x)}${x.notes?`<em>${esc(x.notes)}</em>`:''}<div class="admin-booking-actions">${actionsHtml}</div></div></div></article>`
  }
  // v29.330.0 — hora real de término (completed_at = hora do Concluir) ao lado da previsão: "terminou 11:40 · 50 min antes".
  function terminoRealHtml(x){
    if(x.status!=='completed'||!x.completed_at||!x.end_time)return '';
    const fim=new Date(x.completed_at),hhmm=fim.toLocaleTimeString('pt-BR',{hour:'2-digit',minute:'2-digit',timeZone:'America/Sao_Paulo'});
    const [h,m]=String(x.end_time).split(':').map(Number),[rh,rm]=hhmm.split(':').map(Number),dif=(h*60+m)-(rh*60+rm);
    const rot=dif>=5?` · ${dif} min antes`:dif<=-5?` · ${-dif} min depois`:'';
    return `<small class="admin-booking-fim is-real" title="Hora em que você concluiu">terminou ${hhmm}${rot}</small>`;
  }
  function bookingCard(x){return bookingCardHtml(x,bookingActionsHtml(x))}
  // v29.175.0: as ações viraram função própria — a tela Hoje coloca a pergunta "já cortou aqui antes?" (do antigo Modo Atendimento) na frente das mesmas ações.
  function bookingActionsHtml(x){
    // Excluir registro só aparece pra CANCELADOS — pedido do Juliano (31/07/2026) pra
    // limpar um teste dele mesmo da tela sem apagar histórico de cliente real (cancelamento
    // de cliente de verdade continua visível por padrão). RLS trava a mesma regra no banco
    // (policy "admin delete cancelled bookings", só status='cancelled') — isto aqui é só a
    // UI, a permissão de verdade está no servidor.
    // v29.251.0 — auditoria impeccable (27/09/2026): o cartão mostrava até 9 botões iguais
    // (5 linhas no celular, com Cancelar ao lado de Concluir). Agora ficam à vista só as ações
    // do momento, pelo status, mais o WhatsApp; o resto vai para "Mais ações" (<details>, sem
    // JS), com o que é destrutivo por último. Os data-* são os mesmos: nada muda nos handlers.
    const notPast=x.booking_date>isoLocal(new Date())||(x.booking_date===isoLocal(new Date())&&x.start_time>new Date().toTimeString().slice(0,8));
    const b={
      confirmar:`<button class="is-primary" data-status="confirmed" data-id="${x.id}">Confirmar</button>`,
      concluir:(p)=>`<button${p?' class="is-primary"':''} data-status="completed" data-id="${x.id}">Concluir</button>`,
      remarcar:`<button data-reschedule="${x.id}">Remarcar</button>`,
      ausencia:`<button data-status="no_show" data-id="${x.id}">Ausência</button>`,
      cancelar:`<button class="is-danger" data-status="cancelled" data-id="${x.id}">Cancelar</button>`,
      editar:`<button data-edit="${x.id}">Editar</button>`,
      retorno:`<button data-return="${x.id}">Novo retorno</button>`,
      // Excluir registro só para CANCELADOS (pedido do Juliano, 31/07/2026; a RLS trava igual no banco).
      excluir:`<button class="is-danger" data-delete-booking="${x.id}">Excluir registro</button>`,
      // Reativar cancelado (v28.60.0, caso Kelvin); se o horário já passou, pede um novo (v28.65.1).
      reativar:`<button class="is-primary" data-reactivate="${x.id}" data-past="${notPast?'0':'1'}">Reativar${notPast?'':' (escolher horário)'}</button>`,
      whats:semTelefone(x.customer_phone)?'':`<a href="${whatsappLink(x)}" target="_blank" rel="noopener">WhatsApp</a>`,
      email:x.customer_email?`<a href="${emailLink(x)}">E-mail</a>`:''
    };
    let vista=[],mais=[];
    if(x.status==='pending'){vista=[b.confirmar,b.concluir(false)];mais=[b.remarcar,b.ausencia,b.editar,b.retorno,b.email,b.cancelar]}
    else if(x.status==='confirmed'){vista=[b.concluir(true),b.remarcar];mais=[b.ausencia,b.editar,b.retorno,b.email,b.cancelar]}
    else if(x.status==='cancelled'){vista=[b.reativar];mais=[b.editar,b.retorno,b.email,b.excluir]}
    else{vista=[b.editar,b.retorno];mais=[b.email]}
    mais=mais.filter(Boolean);
    const menu=mais.length?`<details class="admin-acoes-mais"><summary>Mais ações</summary><div class="admin-acoes-menu">${mais.join('')}</div></details>`:'';
    return vista.join('')+b.whats+menu
  }
  // v29.178.0 — REMARCAR SEM SAIR DA TELA (fase 3 da reforma, item que tinha ficado de fora; o
  // Juliano perguntou duas vezes "faltou alguma etapa?"). Antes, Remarcar gravava o id no
  // sessionStorage e navegava pro formulário de Novo agendamento — troca de contexto no meio do
  // atendimento. Agora abre um modal em cima do card: data, grade de horários que cabem (a mesma
  // get_available_slots_excluding, sem o próprio agendamento na conta), campo livre, e as duas
  // exceções (fora do horário / encaixe, com a conta dos minutos da v29.173.0). Serviço, preço,
  // duração e observação ficam como estão; pra trocar serviço junto, o link leva ao formulário.
  async function rescheduleInline(id){
    const b=allBookings.find(x=>x.id===id);if(!b)return;
    let modal=document.getElementById('reschedule-inline-modal');
    if(!modal){modal=document.createElement('div');modal.id='reschedule-inline-modal';modal.className='admin-modal';modal.hidden=true;document.body.appendChild(modal)}
    const dur=Number(b.duration_minutes)||30;
    modal.innerHTML=`<div class="admin-modal-backdrop" data-rs-cancel></div><section class="admin-modal-card booking-edit-card" role="dialog" aria-modal="true"><button type="button" class="admin-modal-close" data-rs-cancel>&times;</button><h2>Remarcar</h2><p class="privacy-note"><strong>${esc(b.customer_name)}</strong> · ${esc(b.service_name)} · ${dur} min. Está em ${formatDate(b.booking_date)} às ${String(b.start_time).slice(0,5)}. <a href="#" data-rs-full>Trocar serviço junto</a></p><div class="booking-form-grid"><label>Data<input type="date" data-rs-date value="${b.booking_date}"></label><label>Horário<input type="time" step="900" data-rs-time value="${String(b.start_time).slice(0,5)}"></label></div><div class="booking-slot-header"><strong>Horários que cabem</strong><small data-rs-count></small></div><div class="agenda-slots booking-slots-v14" data-rs-slots></div><p class="field-help" data-rs-hint></p><label class="admin-checkbox-row"><input type="checkbox" data-rs-outside> Permitir fora do horário de funcionamento</label><label class="admin-checkbox-row"><input type="checkbox" data-rs-overlap> Permitir encaixe em cima de outro atendimento</label><div class="admin-modal-actions"><button type="button" data-rs-cancel>Cancelar</button><button type="button" class="btn primary" data-rs-save>Salvar remarcação</button></div><p class="field-help" data-rs-msg></p></section>`;
    const q=sel=>modal.querySelector(sel),dateEl=q('[data-rs-date]'),timeEl=q('[data-rs-time]');
    let req=0;
    const mark=()=>{const cur=timeEl.value;modal.querySelectorAll('[data-rs-slots] .agenda-slot').forEach(x=>x.classList.toggle('is-selected',x.dataset.slot===cur))};
    async function loadSlots(){
      const r=++req;q('[data-rs-count]').textContent='Consultando…';q('[data-rs-hint]').textContent='';
      const {data,error}=await sb.rpc('get_available_slots_excluding',{p_date:dateEl.value,p_duration_minutes:dur,p_exclude_booking_id:b.id});
      if(r!==req)return;
      const box=q('[data-rs-slots]');box.replaceChildren();
      if(error){q('[data-rs-count]').textContent='';q('[data-rs-hint]').textContent='Não consegui consultar os horários agora.';console.error(error);return}
      const slots=(data||[]).map(x=>String(x.slot_time).slice(0,5));
      q('[data-rs-count]').textContent=slots.length?`${slots.length} horário${slots.length>1?'s':''} comporta${slots.length>1?'m':''} ${dur} min`:'Nenhum horário livre';
      if(!slots.length)q('[data-rs-hint]').textContent='Pra encaixar mesmo assim, digite o horário e marque "Permitir encaixe".';
      slots.forEach(t=>{const el=document.createElement('button');el.type='button';el.className='agenda-slot';el.dataset.slot=t;el.innerHTML=`<strong>${t}</strong>`;el.onclick=()=>{timeEl.value=t;mark()};box.appendChild(el)});
      mark();
    }
    dateEl.onchange=loadSlots;timeEl.oninput=mark;
    const close=()=>{modal.hidden=true};
    modal.querySelectorAll('[data-rs-cancel]').forEach(x=>x.onclick=close);
    q('[data-rs-full]').onclick=e=>{e.preventDefault();sessionStorage.setItem('bdj-reschedule-id',b.id);location.href='admin-agendamento.html?modo=remarcar'};
    q('[data-rs-save]').onclick=async()=>{
      const msg=q('[data-rs-msg]'),date=dateEl.value,time=timeEl.value;
      if(!date||!time){msg.textContent='Informe data e horário.';return}
      const overlap=q('[data-rs-overlap]').checked;
      if(overlap&&typeof encaixeAviso==='function'){const aviso=encaixeAviso(date,time,dur,b.id);if(aviso&&!await BDJ_UX.confirm(aviso)){msg.textContent='Encaixe não salvo.';return}}
      const btn=q('[data-rs-save]');BDJ_UX.setBusy(btn,true,'Salvando…');
      try{
        const {error}=await sb.rpc('admin_reschedule_booking',{p_booking_id:b.id,p_booking_date:date,p_start_time:time,p_service_name:b.service_name,p_service_price:Number(b.service_price||0),p_duration_minutes:dur,p_notes:b.notes||null,p_allow_outside_hours:q('[data-rs-outside]').checked,p_allow_overlap:overlap});
        if(error){msg.textContent=friendlyDb(error.message);return}
        close();BDJ_UX.toast(`Remarcado: ${formatDate(date)} às ${time}.`,'success');
        await loadBaseData();if(page==='atendimento')renderServiceMode();else if(page==='dashboard')renderDashboard();else{renderCalendar();await loadAgendaDay()}
      }finally{BDJ_UX.setBusy(btn,false)}
    };
    ensureModalStyles();modal.hidden=false;loadSlots();
  }
  async function deleteBooking(id,trigger){
    const booking=allBookings.find(x=>x.id===id);
    if(!booking)return;
    if(!await BDJ_UX.confirm(`Excluir definitivamente o agendamento cancelado de ${esc(booking.customer_name)} (${formatDate(booking.booking_date)} às ${booking.start_time.slice(0,5)})?\n\nIsso remove o registro da tela pra sempre — use só pra testes/lixo, não pra cancelamentos reais de cliente que você queira manter no histórico.`))return;
    if(trigger){trigger.disabled=true;trigger.textContent='Excluindo…'}
    const {error}=await sb.from('bookings').delete().eq('id',id).eq('status','cancelled');
    if(error){alert(error.message);if(trigger){trigger.disabled=false;trigger.textContent='Excluir registro'}return}
    await loadBaseData();if(page==='atendimento')renderServiceMode();else if(page==='dashboard')renderDashboard();else{renderCalendar();await loadAgendaDay()}
  }
  function bindBookingActions(root){root.querySelectorAll('[data-toggle-card]').forEach(b=>b.onclick=()=>{const detail=b.closest('.admin-booking-card').querySelector('.admin-booking-detail');const opening=!detail.classList.contains('is-open');detail.classList.toggle('is-open',opening);b.setAttribute('aria-expanded',String(opening))});root.querySelectorAll('[data-status]').forEach(b=>b.onclick=()=>setStatus(b.dataset.id,b.dataset.status,b));root.querySelectorAll('[data-reschedule]').forEach(b=>b.onclick=()=>rescheduleInline(b.dataset.reschedule));root.querySelectorAll('[data-return]').forEach(b=>b.onclick=()=>{const x=allBookings.find(r=>r.id===b.dataset.return);prefillReturnStorage(x);location.href='admin-agendamento.html?modo=retorno'});root.querySelectorAll('[data-edit]').forEach(b=>b.onclick=()=>editBooking(b.dataset.edit,b));root.querySelectorAll('[data-delete-booking]').forEach(b=>b.onclick=()=>deleteBooking(b.dataset.deleteBooking,b));root.querySelectorAll('[data-reactivate]').forEach(b=>b.onclick=()=>reactivateBooking(b.dataset.reactivate,b));root.querySelectorAll('[data-confirm-prepay]').forEach(b=>b.onclick=()=>confirmPrepay(b.dataset.confirmPrepay,b))}

  // v29.3.0 — confirma que o Pix caiu e avisa o cliente pelo WhatsApp. É o que fecha
  // o ciclo: até aqui o cliente pagava, avisava, e nunca recebia retorno nenhum.
  // v29.263.0 — caso Aletéia (29/09/2026): dois cliques = duas mensagens pro cliente. O botão só
  // travava DEPOIS da pergunta "Confirmar?", então o segundo clique abria outra pergunta e as duas
  // seguiam. Agora trava no primeiro clique, por agendamento, até a tela recarregar.
  const prepayEmAndamento=new Set();
  async function confirmPrepay(id,btn){
    if(prepayEmAndamento.has(id))return;
    prepayEmAndamento.add(id);
    const antes=btn.textContent; btn.disabled=true;
    const libera=()=>{prepayEmAndamento.delete(id);btn.disabled=false;btn.textContent=antes};
    if(!await BDJ_UX.confirm('Confirmar que o Pix deste cliente caiu na conta?\n\nEle vai receber um aviso no WhatsApp.')){libera();return}
    btn.textContent='Confirmando…';
    try{
      const {data:{session}}=await sb.auth.getSession();
      const r=await fetch(`${cfg.supabaseUrl}/functions/v1/prepay-confirm`,{
        method:'POST',
        headers:{'Content-Type':'application/json','Authorization':`Bearer ${session?.access_token||''}`},
        body:JSON.stringify({booking_id:id})
      });
      const out=await r.json().catch(()=>({}));
      if(!out.ok){libera();alert(out.message||'Não foi possível confirmar.');return}
      if(!out.avisou)alert('Confirmado! Mas não consegui avisar o cliente pelo WhatsApp — vale mandar uma mensagem manual.');
      // v29.440.0 — só redesenhava a lista com os dados velhos: o botão continuava na tela depois de confirmado.
      await loadBaseData();if(page==='atendimento')renderServiceMode();else if(page==='dashboard')renderDashboard();else{renderCalendar();await loadAgendaDay()}
      prepayEmAndamento.delete(id);
    }catch(e){console.error(e);libera();alert('Não foi possível confirmar agora.')}
  }
  // v28.65.0 — caso Moisés: o cancelado era 18:00–18:50 e outro cliente entrou das 17:00 às
  // 18:15 no meio tempo, então reativar batia em 'horario_ocupado' e a única saída oferecida
  // era criar um agendamento do zero por "Novo retorno" — perdendo o registro original.
  // Agora, quando o horário está ocupado, dá pra escolher outro na hora e reativar o MESMO
  // agendamento (preserva histórico, serviço, produtos e observações).
  async function reactivateBooking(id,trigger){
    const booking=allBookings.find(x=>x.id===id);
    if(!booking)return;
    if(!await BDJ_UX.confirm(`Reativar o agendamento de ${booking.customer_name} (${formatDate(booking.booking_date)} às ${booking.start_time.slice(0,5)})? Ele volta como CONFIRMADO.`))return;
    const restore=()=>{if(trigger){trigger.disabled=false;trigger.textContent='Reativar'}};
    if(trigger){trigger.disabled=true;trigger.textContent='Reativando…'}

    let {error}=await sb.rpc('admin_reactivate_booking',{p_booking_id:id});

    if(error&&String(error.message||'').includes('horario_ocupado')){
      const dur=booking.duration_minutes||30;
      const {data:slots}=await sb.rpc('get_available_slots',{p_date:booking.booking_date,p_duration_minutes:dur});
      const livres=(Array.isArray(slots)?slots:[]).map(s=>String(s.slot_time||s.start_time||s).slice(0,5)).filter(Boolean);
      const sugestao=livres.length?`\n\nHorários livres em ${formatDate(booking.booking_date)} (${dur} min):\n${livres.join('  ·  ')}`:'\n\nNão há horário livre na grade desse dia — você ainda pode digitar um horário manualmente (ex.: logo após o atendimento anterior).';
      const escolha=await BDJ_UX.prompt(`Esse horário já foi ocupado por outro agendamento.\n\nDigite o novo horário para reativar (formato HH:MM), ou cancele para desistir.${sugestao}`,livres[0]||booking.start_time.slice(0,5));
      if(escolha===null){restore();return}
      const hora=String(escolha).trim();
      if(!/^\d{1,2}:\d{2}$/.test(hora)){alert('Horário inválido. Use o formato HH:MM, por exemplo 18:15.');restore();return}
      const normalizado=hora.padStart(5,'0')+':00';
      ({error}=await sb.rpc('admin_reactivate_booking',{p_booking_id:id,p_new_start_time:normalizado}));
    }

    if(error){
      const msg=String(error.message||'').includes('horario_ocupado')
        ?'Esse horário também está ocupado (outro agendamento ou bloqueio de agenda). Tente outro horário.'
        :error.message;
      alert(msg);
      restore();
      return
    }
    await loadBaseData();if(page==='atendimento')renderServiceMode();else if(page==='dashboard')renderDashboard();else{renderCalendar();await loadAgendaDay()}
  }
  function reviewWhatsAppLink(x){const msg=`Olá, ${x.customer_name}! Obrigado pela preferência. Foi um prazer atender você hoje na Barbearia do Ju. Se puder, deixe sua avaliação no Google: https://g.page/r/CaQfC5axIQQIEBM/review`;return whatsappBusinessUrl(x.customer_phone,msg)}
  // Grade de produtos reaproveitada tanto no modal de "Concluir" (produtos vendidos junto
  // do fechamento) quanto no modal "Editar atendimento" (corrigir serviço/produtos/
  // pagamento de um atendimento já existente, site ou balcão, em qualquer status — pedido
  // do Juliano pra não precisar reconstruir isso em cada tela separada).
  // v29.151.0 (pedido do Juliano, 08/09/2026: "2 Budweiser"): contador − 1 + por produto. A
  // quantidade vira o item repetido na lista — formato que admin-booking-status soma e que o
  // cupom agrupa ("2 x R$ 8,00"). Produto já repetido no registro entra com a contagem certa.
  function productChecklistHtml(existingProducts=[]){
    const qtyByName=new Map();
    existingProducts.forEach(p=>qtyByName.set(p.name,(qtyByName.get(p.name)||0)+1));
    return `<div class="products-modal-grid">${productCatalog.map(p=>`<label class="products-modal-option"><input type="checkbox" data-product-name="${esc(p.name)}" data-product-price="${p.price}" data-qty="${qtyByName.get(p.name)||1}" ${qtyByName.has(p.name)?'checked':''}><span><strong>${esc(p.name)}</strong><small>${money(p.price)}</small></span><b class="qty-step"><button type="button" data-qty-dec aria-label="Menos um">−</button><span data-qty-view>${qtyByName.get(p.name)||1}</span><button type="button" data-qty-inc aria-label="Mais um">+</button></b></label>`).join('')}</div>`
  }
  function readChecklistProducts(modal){
    return [...modal.querySelectorAll('[data-product-name]:checked')].flatMap(i=>{
      const qty=Math.max(1,Math.floor(Number(i.dataset.qty)||1));
      return Array.from({length:qty},()=>({name:i.dataset.productName,price:Number(i.dataset.productPrice)}))
    })
  }
  // Os botões do contador ficam dentro do <label>: clique em botão não marca o checkbox
  // (conteúdo interativo), então a marcação é feita aqui. Dispara 'change' no input pra
  // o total do modal (onAnyItemChange) recalcular — um listener só, delegado no documento.
  document.addEventListener('click',e=>{
    const btn=e.target.closest('.products-modal-option [data-qty-inc],.products-modal-option [data-qty-dec]');
    if(!btn)return;
    e.preventDefault();
    const input=btn.closest('label')?.querySelector('[data-product-name]');
    if(!input)return;
    const qty=Math.max(1,Math.floor(Number(input.dataset.qty)||1));
    const set=(q)=>{input.dataset.qty=String(Math.max(1,Math.min(99,q)));const v=btn.closest('label').querySelector('[data-qty-view]');if(v)v.textContent=input.dataset.qty};
    if(btn.hasAttribute('data-qty-inc')){if(!input.checked){input.checked=true;set(1)}else set(qty+1)}
    else if(qty<=1){input.checked=false;set(1)}
    else set(qty-1);
    input.dispatchEvent(new Event('change',{bubbles:true}));
  });
  document.addEventListener('change',e=>{
    const input=e.target;
    if(!(input instanceof HTMLInputElement)||!input.matches('.products-modal-option [data-product-name]')||input.checked)return;
    input.dataset.qty='1';const v=input.closest('label')?.querySelector('[data-qty-view]');if(v)v.textContent='1';
  });
  // Serviço realmente executado pode divergir do que foi agendado (ex.: cliente pediu outro
  // serviço na hora) — grade igual à de produtos, mas pra serviços, pré-marcada com o que já
  // está no registro. Tenta bater o nome inteiro primeiro (cobre combos do próprio catálogo,
  // ex. "Corte + Lavagem", que têm "+" no nome e quebrariam se só desse split direto) e só
  // separa por "+" se não achar exato (cobre combinações de serviços distintos).
  function matchCurrentServiceNames(serviceName){
    const name=String(serviceName||'').trim()
    if(catalog.some(s=>s.name===name))return [name]
    // Combos compostos pela JuIA juntam NOMES COMPLETOS do catálogo com " + " — e alguns
    // nomes do catálogo também têm "+" no próprio nome ("Corte + Lavagem"). O split
    // direto quebrava "Corte + Lavagem + Sobrancelha Masculina" em pedaços inexistentes
    // ("Corte", "Lavagem") e só pré-marcava a sobrancelha (caso real do Guilherme,
    // 04/08/2026 — risco de concluir registrando só parte do serviço). Segmentação
    // gulosa: casa o nome de catálogo mais longo no início do restante; sem match,
    // consome até o próximo "+" como pedaço avulso (comportamento antigo).
    const sorted=catalog.map(s=>s.name).sort((a,b)=>b.length-a.length)
    const found=[]
    let rest=name
    while(rest){
      const hit=sorted.find(n=>rest.toLowerCase().startsWith(n.toLowerCase())&&(rest.length===n.length||/^\s*\+/.test(rest.slice(n.length))))
      if(hit){
        found.push(hit)
        rest=rest.slice(hit.length).replace(/^\s*\+\s*/,'').trim()
      }else{
        const idx=rest.indexOf('+')
        const piece=(idx===-1?rest:rest.slice(0,idx)).trim()
        if(piece)found.push(piece)
        rest=idx===-1?'':rest.slice(idx+1).trim()
      }
    }
    return found
  }
  function serviceChecklistHtml(currentServiceName=''){
    // v29.267.0 — serviço repetido (pai + 2 filhos) volta marcado com o contador em n.
    const quantidades=window.BDJ_LISTA.contar(matchCurrentServiceNames(currentServiceName))
    // v29.244.0 — mesma lista do site (admin-catalogo-lista-v30.js + css/07-catalogo-lista.css);
    // os data-service-* continuam no checkbox, então readChecklistServices e a regra não mudam.
    return '<div class="catalogo-lista">'+window.BDJ_LISTA.html(catalog,{attrs:s=>`data-service-name="${esc(s.name)}" data-service-price="${s.price}" data-service-duration="${s.duration}"`,quantidade:true,quantidades})+'</div><small class="field-help checkout-help" data-service-rule-msg hidden></small>'
  }
  // v29.281.0 — prêmio da fidelidade num combo (Juliano, 08/10/2026: "são 2 serviços, 1 combo,
  // tem que desmembrar e cobrar só 1 deles e o outro bonificar"). Com "Bônus de fidelidade", o
  // combo vira as partes pelo preço de tabela de cada uma (Corte + Barba Express → Corte de
  // cabelo R$ 50 + Barba Express R$ 35): uma é o prêmio, a outra é cobrada. Antes o combo inteiro
  // (R$ 80) virava prêmio e o total a cobrar dava R$ 0. Parte que não estiver no catálogo = combo fica.
  function desmembrarCombos(services){
    const partes=window.BDJ_SERVICE_RULES?.partesDoCombo;
    if(!partes)return services;
    return services.flatMap(s=>{
      const p=partes(s.name);
      const itens=p?p.map(n=>catalog.find(c=>c.name===n)).filter(Boolean):[];
      return p&&itens.length===p.length?itens.map(c=>({name:c.name,price:Number(c.price),duration:Number(c.duration)})):[s];
    });
  }
  function readChecklistServices(modal){
    return window.BDJ_LISTA.expandir(modal.querySelectorAll('[data-service-name]:checked'),i=>({name:i.dataset.serviceName,price:Number(i.dataset.servicePrice),duration:Number(i.dataset.serviceDuration)}))
  }
  // v29.198.0 — regra das famílias nas caixinhas (pedido do Juliano, 17/09/2026: "posso colocar 2 cabelos,
  // 2 barbas, ele não entende a redundância"). Marcar uma barba desmarca a outra; combo "Corte + X"
  // desmarca as partes soltas; pezinho não soma com corte; Corte + Lavagem troca o Corte de cabelo.
  // Fonte única: assets/js/service-rules.js (chega em window.BDJ_SERVICE_RULES pela ponte
  // admin-service-rules-v30.js). Ligado UMA vez no slot, que persiste entre aberturas; o listener
  // do modal (renderTotal) roda depois, na fase de bubbling, já com o conjunto certo.
  function bindServiceChecklistRule(slot){
    if(!slot)return;
    // v29.267.0 — contador − n +: mudar a quantidade recalcula o total (o modal escuta 'change').
    window.BDJ_LISTA.ligarQuantidade(slot,i=>i.matches('[data-service-name]'),()=>slot.dispatchEvent(new Event('change',{bubbles:true})));
    slot.addEventListener('change',e=>{
      const input=e.target.closest('[data-service-name]');
      const r=input?window.BDJ_SERVICE_RULES?.applyToPicker?.(slot,input,i=>i.dataset.serviceName||''):null;
      const msg=slot.querySelector('[data-service-rule-msg]');
      if(msg){msg.textContent=r?.message||'';msg.hidden=!r?.message}
    });
  }
  // v29.383.0 — prazo=true (só no Concluir): botão "A prazo" + data combinada (caso Filipe, 26/11/2026: corte hoje,
  // paga dia 30). O comprovante sai com o valor, a data e a chave Pix. No Editar ele só aparece se já é 'prazo'.
  function paymentPickerHtml(current='',prazo=false){
    const methods=[['pix','Pix'],['debito','Débito'],['credito','Crédito'],['dinheiro','Dinheiro'],['fidelidade','Bônus de fidelidade']]
    if(prazo||current==='prazo')methods.push(['prazo','A prazo (paga depois)'])
    const prazoWrap=prazo?`<div data-prazo-wrap ${current==='prazo'?'':'hidden'} style="margin-top:8px"><label class="field-help" style="display:block">Paga até qual dia? <input type="date" data-prazo-date class="checkout-input" style="margin-top:4px"></label><small class="field-help">O comprovante sai com o valor, essa data e a chave Pix. Quando ele pagar, troque a forma no Editar do card.</small></div>`:''
    return `<div class="payment-method-grid" data-payment-picker>${methods.map(([v,l])=>`<button type="button" data-payment-option="${v}" class="${current===v?'is-selected':''}">${l}</button>`).join('')}</div>${prazoWrap}`
  }
  // v29.411.0 — pagamento dividido (caso Pedro, 12/12/2026: 3 luzes; um pagou no Pix, um no crédito, um em dinheiro).
  // Uma linha por pessoa ou forma. O total é repartido igual; valor digitado fica preso e o resto se ajusta nas outras.
  // O servidor confere a soma de novo. Vive dentro do slot de pagamento, do Concluir e do Editar.
  function mountSplitPayment(slot,{partes=null,quantas=()=>2,onToggle=()=>{},onChange=()=>{}}={}){
    const box=document.createElement('div');box.setAttribute('data-split-pay','');slot.appendChild(box);
    const cents=v=>Math.round(Number(String(v||'').replace(',','.'))*100)||0;
    const FORMAS=[['','Forma…'],['pix','Pix'],['debito','Débito'],['credito','Crédito'],['dinheiro','Dinheiro']];
    let total=0,rows=Array.isArray(partes)&&partes.length>1?partes.map(p=>({method:p.method,c:cents(p.amount),fixo:true})):null;
    const repartir=()=>{
      const livres=rows.filter(r=>!r.fixo);if(!livres.length)return;
      const resto=Math.max(0,total-rows.filter(r=>r.fixo).reduce((a,r)=>a+r.c,0)),base=Math.floor(resto/livres.length);
      livres.forEach((r,i)=>{r.c=base+(i<resto-base*livres.length?1:0)});
    };
    const situacao=()=>{
      const falta=total-rows.reduce((a,r)=>a+r.c,0);
      return falta===0?`Fecha com o total de ${money(total/100)}.`:falta>0?`Faltam ${money(falta/100)} para fechar ${money(total/100)}.`:`Passou ${money(-falta/100)} do total de ${money(total/100)}.`;
    };
    const atualizar=(menos=null)=>{
      if(!rows)return;repartir();
      box.querySelectorAll('[data-split-valor]').forEach((el,i)=>{if(el!==menos)el.value=(rows[i].c/100).toFixed(2)});
      const s=box.querySelector('[data-split-status]');s.textContent=situacao();s.style.color=s.textContent.startsWith('Fecha')?'#8fd694':'var(--gold2)';
    };
    const desenhar=()=>{
      if(!rows){box.innerHTML='<button type="button" class="checkout-split-toggle" data-split-open>▸ Dividir entre mais de uma forma ou pessoa</button>';return}
      box.innerHTML=`<h3 class="checkout-h3">Pagamento dividido</h3>${rows.map((r,i)=>`<div class="split-row"><select data-split-forma="${i}" aria-label="Forma da parte ${i+1}">${FORMAS.map(([v,l])=>`<option value="${v}" ${r.method===v?'selected':''}>${l}</option>`).join('')}</select><input type="number" inputmode="decimal" min="0" step="0.01" data-split-valor="${i}" aria-label="Valor da parte ${i+1}"><button type="button" data-split-remove="${i}" aria-label="Tirar a parte ${i+1}" ${rows.length<3?'hidden':''}>×</button></div>`).join('')}<small class="field-help" data-split-status aria-live="polite" style="display:block"></small><button type="button" class="checkout-split-toggle" data-split-add ${rows.length>9?'hidden':''}>+ Outra parte</button><button type="button" class="checkout-split-toggle" data-split-close>Voltar para uma forma só</button>`;
      atualizar();
    };
    box.addEventListener('click',e=>{
      const b=e.target.closest('button');if(!b)return;
      if(b.hasAttribute('data-split-open')){rows=Array.from({length:Math.min(10,Math.max(2,quantas()))},()=>({method:'',c:0,fixo:false}));onToggle(true)}
      else if(b.hasAttribute('data-split-close')){rows=null;onToggle(false)}
      else if(b.hasAttribute('data-split-add'))rows.push({method:'',c:0,fixo:false});
      else if(b.hasAttribute('data-split-remove')){rows.splice(Number(b.dataset.splitRemove),1);if(rows.every(r=>r.fixo))rows[rows.length-1].fixo=false}
      desenhar();onChange();
    });
    box.addEventListener('change',e=>{const s=e.target.closest('[data-split-forma]');if(s)rows[Number(s.dataset.splitForma)].method=s.value});
    box.addEventListener('input',e=>{const i=e.target.closest('[data-split-valor]');if(!i)return;const r=rows[Number(i.dataset.splitValor)];r.fixo=i.value!=='';r.c=cents(i.value);atualizar(i)});
    desenhar();
    return {
      ativo:()=>Boolean(rows),
      total:v=>{total=Math.round(Number(v||0)*100);atualizar(document.activeElement?.matches?.('[data-split-valor]')?document.activeElement:null)},
      fechar:()=>{if(rows){rows=null;desenhar()}},
      ler:()=>{
        if(rows.some(r=>!r.method))return {erro:'Escolha a forma de cada parte do pagamento dividido.'};
        if(rows.some(r=>r.c<=0))return {erro:'Cada parte do pagamento dividido precisa ter um valor.'};
        if(rows.reduce((a,r)=>a+r.c,0)!==total)return {erro:`O pagamento dividido não fecha. ${situacao()}`};
        return {partes:rows.map(r=>({method:r.method,amount:r.c/100}))};
      },
    };
  }
  // Quantas linhas abrir: o serviço que mais se repete (3 luzes = 3 pessoas), no mínimo 2.
  const pessoasNoServico=modal=>Math.max(2,...Object.values(readChecklistServices(modal).reduce((a,s)=>({...a,[s.name]:(a[s.name]||0)+1}),{})));
  // v29.411.0 — o motivo da recusa vem no corpo da resposta; o supabase-js só entrega "non-2xx" em error.message.
  async function motivoDaRecusa(data,error){
    if(data?.error)return String(data.error);
    try{const b=await error?.context?.clone?.().json();if(b?.error)return String(b.error)}catch(_){}
    const m=String(error?.message||'');
    return m.includes('non-2xx')?'':m;
  }
  function ensureModalStyles(){
    if(document.getElementById('booking-modals-style'))return;
    const style=document.createElement('style');
    style.id='booking-modals-style';
    style.textContent='.split-row{display:flex;gap:8px;margin-top:8px}.split-row[hidden]{display:none}.split-row select,.split-row input{flex:1 1 0;min-width:0;min-height:44px;border:1px solid rgba(240,201,135,.28);background:#141414;color:#f3f3f3;border-radius:12px;padding:8px 10px;font:inherit;font-size:16px}.split-row button{flex:0 0 44px;min-height:44px;border:1px solid rgba(255,255,255,.14);background:none;color:#bbb;border-radius:12px;font-size:20px;cursor:pointer}.split-row button[hidden]{display:none}.payment-method-grid{display:grid;grid-template-columns:repeat(2,1fr);gap:10px;margin-top:10px}.payment-method-grid button{border:1px solid rgba(240,201,135,.28);background:#141414;color:#f3f3f3;border-radius:14px;padding:14px 10px;font:inherit;font-weight:700;cursor:pointer}.payment-method-grid button:hover{border-color:var(--gold);color:var(--gold2)}.payment-method-grid button[data-payment="fidelidade"],.payment-method-grid button[data-payment-option="fidelidade"],.payment-method-grid button[data-payment-option="prazo"]{grid-column:1/-1}.payment-method-grid button.is-selected{border-color:var(--gold);background:rgba(240,201,135,.12);color:var(--gold2)}.products-modal-grid{display:grid;grid-template-columns:repeat(2,1fr);gap:8px;margin:14px 0}.products-modal-option{display:flex;align-items:center;gap:8px;border:1px solid rgba(255,255,255,.1);border-radius:12px;padding:8px 10px;cursor:pointer;font-size:var(--t-base)}.products-modal-option:has(input:checked){border-color:var(--gold);background:rgba(240,201,135,.08)}.products-modal-option small{display:block;color:#999}.booking-edit-card{max-height:88vh;overflow:auto}@media(max-width:600px){.products-modal-grid{grid-template-columns:1fr}}.checkout-total strong{display:block;color:var(--gold2);font-size:var(--t-lg);line-height:1.15;white-space:nowrap}.checkout-total small{display:block;color:#9a9a9a;font-size:var(--t-xs);margin-top:2px}.checkout-total em{display:block;color:#8fd694;font-style:normal;font-size:var(--t-xs);margin-top:1px}.checkout-footer{position:sticky;bottom:-1px;z-index:6;display:flex;align-items:center;gap:12px;background:linear-gradient(180deg,#1b1712,#0f0c09);border:1px solid rgba(240,201,135,.4);border-radius:13px;padding:8px 12px;margin-top:16px;box-shadow:0 -8px 22px rgba(0,0,0,.55)}.checkout-footer .checkout-total{flex:1;min-width:0;padding:0;margin:0}.checkout-footer [data-payment-confirm]{width:auto;white-space:nowrap;padding:11px 18px;font-size:var(--t-base);margin:0}.booking-edit-card h3{font-size:var(--t-md);margin:14px 0 6px}.booking-edit-card .payment-method-grid{gap:8px;margin-top:6px}.booking-edit-card .payment-method-grid button{padding:10px 8px;font-size:var(--t-base);border-radius:12px}.checkout-split-toggle{display:block;background:none;border:none;color:#999;font:inherit;font-size:var(--t-sm);cursor:pointer;padding:8px 0 0;text-align:left}.checkout-split-toggle:hover{color:var(--gold2)}@keyframes bdj-payment-flash{0%,100%{box-shadow:none}50%{box-shadow:0 0 0 3px rgba(240,201,135,.6)}}.payment-flash{animation:bdj-payment-flash 1s ease 2;border-radius:14px}';
    document.head.appendChild(style);
  }
  // Serviço editável já no "Concluir" (não só no "Editar" depois) — pedido do Juliano
  // após caso real: corte + sobrancelha no balcão, só o corte estava no agendamento
  // original, e não dava pra marcar o serviço extra na hora de concluir.
  //
  // Ganhou um 2º seletor de pagamento OPCIONAL só pros produtos (v28.23.0) — caso real:
  // corte pago no Pix, mas o cliente comprou uma água na hora de sair e pagou no Débito.
  // Por isso deixou de ser "1 clique no pagamento já fecha": agora tem botão "Concluir
  // atendimento" no final, pra dar tempo de escolher os 2 pagamentos antes de enviar.
  // v29.177.0 — fase 4 da reforma (celular): o modal de Concluir tinha 10 blocos em coluna e, no
  // telefone, o botão "Concluir ✓" ficava três telas abaixo. Agora: serviço + forma de pagamento em
  // cima, e o resto (produtos, desconto, caixinha, cortesia, fidelidade, avaliação) dentro de "Mais
  // opções", que já abre sozinho no desktop e sempre que o cliente comprou produto no agendamento.
  // v29.209.0 — presente de aniversário e indicação. Benefício disponível e dentro do prazo
  // para o telefone deste agendamento (mesma chave DDD+8 do phone_match_key do banco).
  const BENEFIT_LABEL={aniversario:'Presente de aniversário: sobrancelha por conta da casa',indicacao_indicado:'Indicação: R$ 10 no 1º atendimento (terça a quinta)',indicacao_indicador:'Crédito por indicar: R$ 10'};
  function benefitsForBooking(x){
    const key=phoneKey(x?.customer_phone||'');if(!key)return [];
    const hoje=new Date().toLocaleDateString('en-CA',{timeZone:'America/Sao_Paulo'});
    return (typeof customerBenefits!=='undefined'?customerBenefits:[]).filter(b=>b.phone_mkey===key&&b.status==='available'&&String(b.valid_until)>=hoje);
  }
  const ddmmBenefit=iso=>{const [,m,d]=String(iso||'').split('-');return d&&m?`${d}/${m}`:''};
  function benefitChipsHtml(x){
    if(!x||x.status==='completed'||x.status==='cancelled')return '';
    return benefitsForBooking(x).map(b=>`<small class="admin-beneficio" title="Aplicar no Concluir (botão no topo do desconto). Regras em /beneficios.html">${esc(BENEFIT_LABEL[b.kind]||'Benefício')} · até ${ddmmBenefit(b.valid_until)}</small>`).join('');
  }
  function choosePaymentMethod(booking={}){
    return new Promise(resolve=>{
      ensureModalStyles();
      let modal=document.getElementById('payment-method-modal');
      if(!modal){
        modal=document.createElement('div');
        modal.id='payment-method-modal';
        modal.className='admin-modal';
        modal.hidden=true;
        modal.innerHTML='<div class="admin-modal-backdrop" data-payment-cancel></div><section class="admin-modal-card booking-edit-card" role="dialog" aria-modal="true"><button type="button" class="admin-modal-close" data-payment-cancel>&times;</button><h2>Concluir atendimento</h2><p class="privacy-note">Confira o que foi feito de verdade e escolha a forma de pagamento — controle interno pro Financeiro, o cliente não vê esta tela.</p><div data-prof-slot hidden></div><h3 class="checkout-h3">Serviço realizado</h3><div data-service-slot></div><h3 class="checkout-h3">Forma de pagamento</h3><div data-payment-slot></div><h3 class="checkout-h3">Valor pago a mais <small class="field-help is-light">opcional · crédito para um próximo atendimento</small></h3><input type="number" data-credit-amount min="0" max="2000" step="0.01" inputmode="decimal" placeholder="0,00" class="checkout-input"><h3 class="checkout-h3">Observação para o cliente <small class="field-help is-light">opcional · sai no comprovante</small></h3><input type="text" data-client-note maxlength="300" placeholder="Ex.: fica 1 corte de cabelo do Davi já pago" class="checkout-input"><h3 class="checkout-h3">Como foi feito <small class="field-help is-light">fica no cadastro e aparece no próximo atendimento</small></h3><input type="text" data-style-notes maxlength="200" placeholder="Ex.: máquina 1 dos lados e 4 em cima · degradê alto navalhado · tudo na tesoura" class="checkout-input"><details class="admin-fold" data-fold-extras><summary>Mais opções <small>produtos, desconto, caixinha, cortesia, fidelidade, avaliação</small></summary><h3 class="checkout-h3">Produtos vendidos <small class="field-help is-light">opcional</small></h3><div data-products-slot></div><button type="button" class="checkout-split-toggle" data-split-toggle>▸ Produtos pagos de outra forma? (raro)</button><div data-products-payment-wrap hidden><h3 class="checkout-h3">Pagamento dos produtos <small class="field-help is-light">só se for diferente do serviço</small></h3><div data-products-payment-slot></div></div><h3 class="checkout-h3">Desconto <small class="field-help is-light">opcional</small></h3><div class="payment-method-grid" data-discount-quick><button type="button" data-discount-pct="10">10%</button><button type="button" data-discount-pct="20">20%</button><button type="button" data-discount-pct="30">30%</button><button type="button" data-discount-pct="50">50%</button></div><input type="number" data-discount-amount min="0" step="0.01" inputmode="decimal" placeholder="Valor do desconto em R$ (ex.: 20,00)" class="checkout-input"><input type="text" data-discount-reason maxlength="120" placeholder="Motivo (ex.: corte rápido, manutenção semanal)" class="checkout-input"><small class="field-help checkout-help">Abate do valor do serviço. O Financeiro já recebe o valor com desconto e o comprovante do cliente mostra a linha "Desconto". O motivo é anotação sua, não vai pro cliente.</small><h3 class="checkout-h3">Caixinha <small class="field-help is-light">opcional</small></h3><input type="number" data-tip-amount min="0" step="0.01" inputmode="decimal" placeholder="0,00" class="checkout-input"><small class="field-help checkout-help">Gorjeta que o cliente deu além do valor. Não entra no faturamento — fica registrada no mês (Financeiro) e no atendimento.</small><label class="admin-checkbox-row checkout-row"><input type="checkbox" data-courtesy><small>Cortesia — por conta da casa (funcionário, gentileza). Sai com R$ 0 no Financeiro, sem forma de pagamento e sem ponto de fidelidade.</small></label><input type="text" data-courtesy-reason maxlength="120" placeholder="Motivo (ex.: João, funcionário)" hidden class="checkout-input"><h3 class="checkout-h3">Cliente antigo (opcional)</h3><label class="checkout-label">Pontos de fidelidade extra<input type="number" data-loyalty-delta min="-50" max="50" step="1" placeholder="0" class="checkout-input"></label><small class="field-help checkout-help">Carimbos do cartão de papel de antes do sistema, positivo pra somar. Além do ponto normal que esse atendimento já credita sozinho.</small><label class="checkout-label">Nº desta visita, contando desde antes do sistema<input type="number" inputmode="numeric" data-visit-number min="1" max="500" step="1" class="checkout-input"></label><small class="field-help checkout-help">Só preencha se o sistema estiver contando errado — ex.: se este é o 6º corte dele contando os de antes do sistema, digite 6. A etiqueta (1ª visita/recorrente) passa a seguir esse número.</small><div data-google-review-block><label class="admin-checkbox-row checkout-row"><input type="checkbox" data-request-google-review checked><small>Pedir avaliação no Google se o cliente ficar satisfeito na pesquisa</small></label><label class="admin-checkbox-row checkout-row"><input type="checkbox" data-already-reviewed><small>Este cliente JÁ avaliou no Google — não pedir mais (fica salvo no cadastro dele)</small></label></div><p class="privacy-note checkout-row" data-already-reviewed-note hidden>Este cliente já avaliou no Google — o pedido de avaliação não será enviado.</p></details><div class="checkout-footer"><div data-checkout-total></div><button type="button" class="btn primary" data-payment-confirm>Concluir ✓</button></div></section>';
        document.body.appendChild(modal);
        bindServiceChecklistRule(modal.querySelector('[data-service-slot]'));
      }
      modal.querySelector('[data-service-slot]').innerHTML=serviceChecklistHtml(booking.service_name);
      // v29.395.0 — "Quem atendeu" (Dwight, parceiro desde 03/12/2026). Abre com o profissional da reserva (o
      // banco escolhe pela faixa de horário); um toque troca. Some quando só há um profissional ativo.
      const profSlot=modal.querySelector('[data-prof-slot]');
      let selectedProf=String(booking.professional_id||'');
      const renderProf=list=>{
        if(!profSlot)return;
        if(!Array.isArray(list)||list.length<2){profSlot.hidden=true;profSlot.innerHTML='';return}
        if(!selectedProf)selectedProf=(list.find(x=>x.is_owner)||list[0]).id;
        profSlot.hidden=false;
        profSlot.innerHTML=`<h3 class="checkout-h3">Quem atendeu</h3><div class="payment-method-grid">${list.map(x=>`<button type="button" data-prof-option="${esc(x.id)}" class="${x.id===selectedProf?'is-selected':''}">${esc(x.display_name)}</button>`).join('')}</div>`;
      };
      renderProf(window.BDJ_PROFS);
      if(!window.BDJ_PROFS)sb.rpc('admin_professionals_light').then(({data})=>{if(Array.isArray(data)){window.BDJ_PROFS=data;renderProf(data)}},()=>{});
      if(profSlot)profSlot.onclick=e=>{const b=e.target.closest('[data-prof-option]');if(!b)return;selectedProf=b.dataset.profOption;renderProf(window.BDJ_PROFS)};
      // v29.195.0 — "Como foi feito": abre com o que já está no cadastro (Preferências de estilo),
      // pra ele só ajustar; se mudar, setStatus grava via admin_set_customer_style.
      const styleInput=modal.querySelector('[data-style-notes]');
      const stylePrefill=(typeof styleTextFor==='function')?styleTextFor(booking.customer_phone):'';
      styleInput.value=stylePrefill;
      modal.querySelector('[data-products-slot]').innerHTML=productChecklistHtml(parseProducts(booking));
      // v29.261.0 — busca de serviço/produto no topo (pedido do Juliano: "digito agua e vai direto na água").
      window.BDJ_LISTA?.busca?.(modal.querySelector('.booking-edit-card'),modal.querySelector('.booking-edit-card h3'));
      // v29.210.0 — produto para casa à vista. Só 13% dos atendimentos de 60 dias levaram produto,
      // e a lista ficava dentro de "Mais opções" (fechada no celular), no meio das bebidas. Agora,
      // logo abaixo do pagamento, até 3 produtos ligados ao serviço (campo `for` do catálogo,
      // o mesmo que o site usa no agendamento). Um toque marca a mesma caixinha da lista completa,
      // então total, pagamento e baixa seguem o caminho de sempre. É lembrete pra ele oferecer,
      // não venda automática: nada vai pro cliente.
      {
        let sugSlot=modal.querySelector('[data-suggest-slot]');
        if(!sugSlot){sugSlot=document.createElement('div');sugSlot.setAttribute('data-suggest-slot','');modal.querySelector('[data-payment-slot]').insertAdjacentElement('afterend',sugSlot)}
        const nomeServ=String(booking.service_name||'').toLowerCase();
        // Fora da sugestão: produto de condição (anticaspa) — é indicação dele ao ver o couro cabeludo,
        // não oferta pra todo corte. Continua na lista completa. Ordem: maior valor primeiro (acabamento).
        const sugeridos=productCatalog.filter(p=>!/anticaspa/i.test(p.name)&&(p.for||[]).some(k=>nomeServ.includes(String(k).toLowerCase()))).sort((a,b)=>Number(b.price)-Number(a.price)).slice(0,3);
        sugSlot.hidden=!sugeridos.length;
        sugSlot.innerHTML=sugeridos.length?`<h3 class="checkout-h3">Produto para casa? <small class="field-help is-light">ofereça se fizer sentido</small></h3><div class="payment-method-grid">${sugeridos.map(p=>`<button type="button" data-suggest-product="${esc(p.name)}">${esc(p.name)} · ${money(p.price)}</button>`).join('')}</div>`:'';
        const syncSug=()=>sugSlot.querySelectorAll('[data-suggest-product]').forEach(btn=>{const cb=[...modal.querySelectorAll('[data-products-slot] [data-product-name]')].find(i=>i.dataset.productName===btn.dataset.suggestProduct);btn.classList.toggle('is-selected',Boolean(cb?.checked))});
        syncSug();
        sugSlot.onclick=e=>{
          const btn=e.target.closest('[data-suggest-product]');if(!btn)return;
          const cb=[...modal.querySelectorAll('[data-products-slot] [data-product-name]')].find(i=>i.dataset.productName===btn.dataset.suggestProduct);if(!cb)return;
          cb.checked=!cb.checked;cb.dispatchEvent(new Event('change',{bubbles:true}));syncSug();
        };
        modal.querySelector('[data-products-slot]').onchange=syncSug;
      }
      // v29.49.0 — caso Frei Bartolomeu (19/08): pagou adiantado no Pix (confirmado), e o modal
      // de conclusão ainda perguntava a forma de pagamento. Pix antecipado confirmado = pré-seleciona
      // Pix e avisa; dá pra trocar se por acaso o registro estiver errado.
      const prepaid=!!(booking.prepay_declared_at&&booking.prepay_confirmed_at);
      // v29.188.0 — caso Juliano Prando (15/09/2026): cliente com prêmio de fidelidade chega ao
      // Concluir com "Bônus de fidelidade" já marcado e um aviso em cima, pra não passar batido.
      // Sem prêmio no sistema, marcar "Bônus" mostra o alerta (não bloqueia: a palavra dele vale,
      // e o gatilho do banco registra o resgate sem saldo no histórico do cliente).
      const loyaltyInfo=(typeof loyaltyFor==='function')?loyaltyFor(booking.customer_phone):{points:0,rewards:0,found:false};
      const temPremio=!prepaid&&loyaltyInfo.rewards>0;
      const loyaltyNoteHtml=temPremio
        ?`<p class="privacy-note checkout-loyalty-note"><b>Este cliente tem 1 serviço por nossa conta</b> (fechou 10 pontos). "Bônus de fidelidade" já está marcado — se ele preferir pagar e guardar o prêmio, é só trocar a forma.</p>`
        :`<p class="privacy-note checkout-loyalty-note is-warn" data-loyalty-warn hidden>Este cliente <b>não tem prêmio disponível</b> no sistema (${loyaltyInfo.found?`${loyaltyInfo.points}/10 pontos`:'sem cartão ainda'}). Concluir assim registra o serviço por nossa conta mesmo assim.</p>`;
      // v29.199.1 — sinal (prepay_amount): o aviso diz o valor do sinal e o que falta cobrar; a forma
      // de pagamento pré-selecionada (Pix) é a do restante, e ele troca se o resto veio de outro jeito.
      const sinalPago=prepaid&&Number(booking.prepay_amount||0)>0?Number(booking.prepay_amount):0;
      modal.querySelector('[data-payment-slot]').innerHTML=(prepaid?(sinalPago>0?`<p class="privacy-note" style="margin:4px 0 8px">Este cliente já pagou <b>sinal de ${money(sinalPago)}</b> no Pix (confirmado por você). Falta cobrar o restante — escolha a forma como ele pagou o resto.</p>`:'<p class="privacy-note" style="margin:4px 0 8px">Este cliente já pagou antecipado no Pix (confirmado por você) — forma de pagamento preenchida.</p>'):'')+loyaltyNoteHtml+paymentPickerHtml(prepaid?'pix':(temPremio?'fidelidade':''),true);
      modal.querySelector('[data-products-payment-slot]').innerHTML=paymentPickerHtml('');
      modal.querySelector('[data-request-google-review]').checked=true;
      // v29.65.0 — pedido do Juliano (22/08/2026): um clique "já avaliou no Google" que fica
      // salvo no cadastro (customer_profiles.google_reviewed) — quem já tem a marca nem vê
      // mais a opção de pedir avaliação ao concluir. O flag é lido pelo webhook na pesquisa
      // (customer_already_reviewed, migration 128), então o link do Google não sai mais.
      const reviewBlock=modal.querySelector('[data-google-review-block]');
      const reviewedNote=modal.querySelector('[data-already-reviewed-note]');
      const alreadyBox=modal.querySelector('[data-already-reviewed]');
      alreadyBox.checked=false;
      const reviewProfile=(typeof customerProfiles!=='undefined'?customerProfiles:[]).find(p=>p.phone&&booking.customer_phone&&phoneKey(p.phone)===phoneKey(booking.customer_phone));
      const jaAvaliou=!!(reviewProfile&&(reviewProfile.google_reviewed||reviewProfile.google_review_declared_at));
      reviewBlock.hidden=jaAvaliou;
      reviewedNote.hidden=!jaAvaliou;
      if(jaAvaliou)modal.querySelector('[data-request-google-review]').checked=false;
      const onAlreadyToggle=()=>{if(alreadyBox.checked)modal.querySelector('[data-request-google-review]').checked=false};
      alreadyBox.addEventListener('change',onAlreadyToggle);
      modal.querySelector('[data-loyalty-delta]').value='';
      // v29.20.0 — caixinha e cortesia zeradas a cada abertura do modal
      modal.querySelector('[data-tip-amount]').value='';
      const courtesyBox=modal.querySelector('[data-courtesy]');
      const courtesyReasonInput=modal.querySelector('[data-courtesy-reason]');
      // v29.232.0 (caso Filipe, 24/09/2026): atendimento já marcado como cortesia na Agenda (barba
      // que ficou para trás e voltou por conta da casa) abre o Concluir com a caixa marcada e o
      // motivo preenchido — senão a conclusão cobrava R$ 40 e pedia forma de pagamento.
      const jaCortesia=booking&&booking.courtesy===true;
      courtesyBox.checked=Boolean(jaCortesia);
      courtesyReasonInput.hidden=!jaCortesia;
      courtesyReasonInput.value=jaCortesia?String(booking.courtesy_reason||''):'';
      if(jaCortesia){const rq=modal.querySelector('[data-request-google-review]');if(rq)rq.checked=false}
      const onCourtesyToggle=()=>{
        courtesyReasonInput.hidden=!courtesyBox.checked;
        // cortesia normalmente é funcionário/amigo — não faz sentido pedir avaliação no Google
        if(courtesyBox.checked)modal.querySelector('[data-request-google-review]').checked=false;
      };
      courtesyBox.addEventListener('change',onCourtesyToggle);
      // v29.162.0 — desconto manual (caso Jessica, 09/09/2026: corte rápido fechado pela
      // metade, com manutenção semanal combinada). Atalhos de % calculam sobre o total dos
      // serviços marcados e ACOMPANHAM se ele marcar/desmarcar serviço depois; digitar um
      // valor em R$ solta o atalho. O teto é o que sobrou do serviço depois do prêmio da
      // fidelidade; cortesia ignora o desconto (já é R$ 0). Zerado a cada abertura.
      const discountQuick=modal.querySelector('[data-discount-quick]');
      const discountInput=modal.querySelector('[data-discount-amount]');
      const discountReasonInput=modal.querySelector('[data-discount-reason]');
      let selectedDiscountPct=0;
      discountInput.value='';discountReasonInput.value='';
      // v29.233.0 — Clube do Ju: o banco já abateu o que o plano cobre (discount_reason 'Clube do Ju').
      // O Concluir mostra a cobertura, trava o desconto manual e dispensa a forma de pagamento
      // quando não sobra nada a cobrar (o servidor confere e preserva o abatimento).
      const clubeValor=booking&&booking.club_subscription_id?Math.max(0,Number(booking.discount_amount||0)):0;
      discountInput.disabled=clubeValor>0;discountReasonInput.disabled=clubeValor>0;
      discountQuick.hidden=clubeValor>0;
      if(clubeValor>0){discountInput.value=String(clubeValor);discountReasonInput.value='Clube do Ju'}
      // v29.209.0 — benefício do cliente em um clique: preenche o desconto manual com o motivo
      // que o gatilho do banco reconhece ("Presente de aniversário" / "Indicação: …") e que dá a
      // baixa sozinho ao concluir. Um benefício por atendimento: aplicar outro substitui.
      let benefitSlot=modal.querySelector('[data-benefit-slot]');
      if(!benefitSlot){benefitSlot=document.createElement('div');benefitSlot.setAttribute('data-benefit-slot','');benefitSlot.className='admin-beneficio-slot';discountQuick.parentElement.insertAdjacentElement('beforebegin',benefitSlot)}
      const beneficios=benefitsForBooking(booking);
      const dowBooking=booking.booking_date?new Date(`${booking.booking_date}T12:00:00-03:00`).getDay():-1;
      benefitSlot.innerHTML=beneficios.map(b=>{
        const foraDoDia=Array.isArray(b.weekdays)&&b.weekdays.length&&!b.weekdays.includes(dowBooking);
        return `<button type="button" class="btn ghost admin-beneficio-btn" data-benefit-id="${esc(b.id)}" ${foraDoDia?'disabled':''}>Aplicar: ${esc(BENEFIT_LABEL[b.kind]||'benefício')}</button>${foraDoDia?'<small class="admin-beneficio-nota">Vale só de terça a quinta — este atendimento é em outro dia.</small>':`<small class="admin-beneficio-nota">Válido até ${ddmmBenefit(b.valid_until)}.</small>`}`;
      }).join('');
      benefitSlot.hidden=!beneficios.length;
      benefitSlot.onclick=e=>{
        const btn=e.target.closest('[data-benefit-id]');if(!btn||btn.disabled)return;
        const b=beneficios.find(z=>z.id===btn.dataset.benefitId);if(!b)return;
        const extras=modal.querySelector('[data-fold-extras]');if(extras)extras.open=true;
        let valor=Number(b.amount||0),motivo='';
        if(b.kind==='aniversario'){
          const cb=modal.querySelector(`[data-service-name="${CSS.escape(b.service_name||'Sobrancelha Masculina')}"]`);
          if(!cb){alert('A sobrancelha não está no catálogo do Concluir.');return}
          if(!cb.checked){cb.checked=true;cb.dispatchEvent(new Event('change',{bubbles:true}))}
          valor=Number(cb.dataset.servicePrice||0);motivo='Presente de aniversário';
        }else motivo=b.kind==='indicacao_indicado'?'Indicação: 1º atendimento':'Indicação: crédito por indicar';
        discountInput.value=String(valor);discountInput.dispatchEvent(new Event('input',{bubbles:true}));
        discountReasonInput.value=motivo;
        benefitSlot.querySelectorAll('[data-benefit-id]').forEach(z=>z.classList.toggle('is-selected',z===btn));
      };
      discountQuick.querySelectorAll('[data-discount-pct]').forEach(b=>b.classList.remove('is-selected'));
      const readDiscount=max=>{const v=Number(String(discountInput.value||'').replace(',','.'));return Math.min(Math.max(0,Number.isFinite(v)?v:0),Math.max(0,max))};
      const onDiscountQuick=e=>{
        const btn=e.target.closest('[data-discount-pct]');if(!btn)return;
        const pct=Number(btn.dataset.discountPct);
        selectedDiscountPct=selectedDiscountPct===pct?0:pct;
        discountQuick.querySelectorAll('[data-discount-pct]').forEach(b=>b.classList.toggle('is-selected',Number(b.dataset.discountPct)===selectedDiscountPct));
        if(!selectedDiscountPct)discountInput.value='';
        renderTotal();
      };
      const onDiscountTyped=()=>{selectedDiscountPct=0;discountQuick.querySelectorAll('[data-discount-pct]').forEach(b=>b.classList.remove('is-selected'));renderTotal()};
      discountQuick.addEventListener('click',onDiscountQuick);
      discountInput.addEventListener('input',onDiscountTyped);
      // v29.335.0 — valor pago a mais (crédito) soma no total a cobrar; a observação vai no comprovante (caso Marcelo, 03/11).
      modal.querySelector('[data-credit-amount]').addEventListener('input',()=>renderTotal());
      // Placeholder mostra o que o sistema já conta pra esta reserva — o Juliano só digita
      // se discordar (caso Tatiane 12/08: a palavra dele é o dado, o checkbox chutava 6).
      const visitInput=modal.querySelector('[data-visit-number]');
      visitInput.value='';
      visitInput.placeholder=booking.id?`o sistema conta ${visitNumber(booking)}ª`:'';
      let selectedPayment=prepaid?'pix':(temPremio?'fidelidade':''),selectedProductsPayment='';
      // v29.84.0 — "checkout" na conclusão (pedido do Juliano, 28/08): total a cobrar sempre
      // visível, descontando o que já foi pago online (Checkout PagBank grava payments.amount_cents;
      // Pix antecipado manual confirmado vale o preço do serviço da reserva).
      const totalBox=modal.querySelector('[data-checkout-total]');
      const paidRow=(booking.payments||[]).find(p=>p&&p.status==='paid');
      const paidLabel=paidRow?({pix:'Pix',credito:'crédito',debito:'débito'}[paidRow.method]||'online'):'Pix';
      const paidValue=paidRow?Number(paidRow.amount_cents||0)/100:(prepaid?(sinalPago>0?sinalPago:Number(booking.service_price||0)):0);
      // v29.138.0 — prêmio da fidelidade no check-out (caso Joao, 05/09/2026). Com "Bônus de
      // fidelidade" marcado: 1 serviço = ele inteiro é o prêmio; 2 ou mais = o Juliano escolhe
      // QUAL foi o prêmio e como o restante foi pago (o cupom do cliente sai com o valor certo).
      // O total a cobrar já desconta o prêmio.
      let selectedRestPayment='';
      if(!modal.querySelector('[data-loyalty-pick]'))modal.querySelector('[data-payment-slot]').insertAdjacentHTML('afterend','<div data-loyalty-pick hidden></div>');
      const loyaltyPick=modal.querySelector('[data-loyalty-pick]');
      loyaltyPick.hidden=true;loyaltyPick.innerHTML='';loyaltyPick.dataset.key='';
      const restPickerHtml=()=>`<div class="payment-method-grid">${[['pix','Pix'],['debito','Débito'],['credito','Crédito'],['dinheiro','Dinheiro']].map(([v,l])=>`<button type="button" data-rest-option="${v}" class="${selectedRestPayment===v?'is-selected':''}">${l}</button>`).join('')}</div>`;
      const comboDesmembrado=()=>selectedPayment==='fidelidade'&&!courtesyBox.checked&&readChecklistServices(modal).some(x=>window.BDJ_SERVICE_RULES?.partesDoCombo?.(x.name));
      const servicosCobrados=()=>{const list=readChecklistServices(modal);return selectedPayment==='fidelidade'&&!courtesyBox.checked?desmembrarCombos(list):list};
      const loyaltyFreeService=()=>{
        const services=servicosCobrados();
        if(selectedPayment!=='fidelidade'||courtesyBox.checked||!services.length)return null;
        if(services.length===1)return services[0];
        // v29.281.0 — combo desmembrado: o prêmio é SEMPRE a parte mais cara, a mais barata é cobrada
        if(comboDesmembrado())return services.reduce((a,s)=>Number(s.price)>Number(a.price)?s:a);
        const picked=loyaltyPick.querySelector('input[name="loyalty-free"]:checked')?.value;
        return services.find(s=>s.name===picked)||services[0];
      };
      const renderLoyaltyPick=()=>{
        const services=servicosCobrados();
        const show=selectedPayment==='fidelidade'&&!courtesyBox.checked&&services.length>=2;
        loyaltyPick.hidden=!show;
        if(!show)return;
        const key=services.map(s=>s.name).join('|');
        if(loyaltyPick.dataset.key===key)return;
        loyaltyPick.dataset.key=key;
        if(comboDesmembrado()){
          const free=loyaltyFreeService();
          const cobrados=services.filter(s=>s!==free);
          loyaltyPick.innerHTML=`<h3 style="margin:12px 0 4px">Combo desmembrado no prêmio da fidelidade</h3><p class="field-help" style="margin:0 0 8px">Prêmio: <strong>${esc(free.name)}</strong> (${money(free.price)}). Cobrado: <strong>${cobrados.map(s=>`${esc(s.name)} (${money(s.price)})`).join(' + ')}</strong>.</p><h3 style="margin:12px 0 4px">Como foi pago o restante?</h3>${restPickerHtml()}`;
          return;
        }
        loyaltyPick.innerHTML=`<h3 style="margin:12px 0 4px">Qual serviço é o prêmio da fidelidade?</h3><div class="products-modal-grid">${services.map((s,i)=>`<label class="products-modal-option"><input type="radio" name="loyalty-free" value="${esc(s.name)}" ${i===0?'checked':''}><span><strong>${esc(s.name)}</strong><small>${money(s.price)} por conta da fidelidade</small></span></label>`).join('')}</div><h3 style="margin:12px 0 4px">Como foi pago o restante?</h3>${restPickerHtml()}`;
      };
      let splitPay=null;
      const renderTotal=()=>{
        renderLoyaltyPick();
        const free=loyaltyFreeService();
        const sv=servicosCobrados().reduce((a,s)=>a+Number(s.price||0),0);
        const pr=readChecklistProducts(modal).reduce((a,p)=>a+Number(p.price||0),0);
        const isCourtesy=courtesyBox.checked;
        const premio=free?Number(free.price||0):0;
        const baseDesconto=Math.max(0,sv-premio);
        // v29.162.0 — atalho de % recalcula sobre o serviço atual; valor digitado é respeitado até o teto
        if(selectedDiscountPct>0){const calc=Math.round(baseDesconto*selectedDiscountPct)/100;if(Number(discountInput.value)!==calc)discountInput.value=calc?String(calc):''}
        const desconto=isCourtesy?0:(clubeValor>0?Math.min(clubeValor,baseDesconto):readDiscount(baseDesconto));
        const svShow=isCourtesy?0:Math.max(0,baseDesconto-desconto);
        const credito=Math.min(2000,Math.max(0,Number(modal.querySelector('[data-credit-amount]')?.value)||0));
        const due=Math.max(0,svShow+pr-paidValue)+credito;
        totalBox.innerHTML=`<div class="checkout-total"><strong>Total a cobrar: ${money(due)}</strong><small>${isCourtesy?'cortesia (serviço R$ 0)':`serviços ${money(svShow)}`}${premio>0&&!isCourtesy?` · fidelidade −${money(premio)} (${esc(free.name)})`:''}${desconto>0?(clubeValor>0?` · coberto pelo Clube do Ju −${money(desconto)}`:` · desconto −${money(desconto)}${selectedDiscountPct?` (${selectedDiscountPct}%)`:''}`):''} · produtos ${money(pr)}${credito>0?` · crédito pago a mais +${money(credito)}`:''}${paidValue>0?` · <em style="display:inline">pago online (${paidLabel}) −${money(paidValue)}</em>`:''}</small></div>`;
        // v29.271.0 — o botão diz o que vai gravar: "Concluir · Pix ✓" (ver a forma pré-marcada lá embaixo).
        const formaNome={pix:'Pix',debito:'Débito',credito:'Crédito',dinheiro:'Dinheiro',fidelidade:'Fidelidade',prazo:'A prazo'}[selectedPayment];
        splitPay?.total(due);
        const btnOk=modal.querySelector('[data-payment-confirm]');
        if(btnOk)btnOk.textContent=splitPay?.ativo()&&!isCourtesy?'Concluir ✓':formaNome&&!isCourtesy?`Concluir · ${formaNome} ✓`:'Concluir ✓';
      };
      const onRestClick=e=>{const btn=e.target.closest('[data-rest-option]');if(!btn)return;selectedRestPayment=selectedRestPayment===btn.dataset.restOption?'':btn.dataset.restOption;loyaltyPick.querySelectorAll('[data-rest-option]').forEach(b=>b.classList.toggle('is-selected',b.dataset.restOption===selectedRestPayment));renderTotal()};
      loyaltyPick.addEventListener('click',onRestClick);
      // A forma de pagamento muda o total (fidelidade); o clique dela é tratado mais abaixo,
      // então o recálculo espera o próximo tick pra ler selectedPayment já atualizado.
      modal.querySelector('[data-payment-slot]').addEventListener('click',()=>setTimeout(renderTotal,0));
      // v29.86.2 (caso Nelson 109→144): recalcula em QUALQUER mudança no modal, não só nas
      // que a gente previu — o render é barato e idempotente, e um total teimando em ficar
      // velho é pior que um recálculo a mais. Junto: sem rolagem interna nas listas (v29.86.2),
      // nada fica marcado fora da vista.
      const onAnyItemChange=()=>renderTotal();
      modal.addEventListener('change',onAnyItemChange);
      // Toggle do caso raro "produto pago diferente" — recolhido por padrão (enxugada de 28/08)
      const splitToggle=modal.querySelector('[data-split-toggle]');
      const splitWrap=modal.querySelector('[data-products-payment-wrap]');
      splitWrap.hidden=true;
      splitToggle.textContent='▸ Produtos pagos de outra forma? (raro)';
      const onSplitToggle=()=>{
        splitWrap.hidden=!splitWrap.hidden;
        splitToggle.textContent=(splitWrap.hidden?'▸':'▾')+' Produtos pagos de outra forma? (raro)';
        if(splitWrap.hidden){selectedProductsPayment='';splitWrap.querySelectorAll('[data-payment-option]').forEach(b=>b.classList.remove('is-selected'))}
      };
      splitToggle.addEventListener('click',onSplitToggle);
      renderTotal();
      {const fold=modal.querySelector('[data-fold-extras]');if(fold)fold.open=window.innerWidth>760||modal.querySelectorAll('[data-products-slot] input:checked').length>0}modal.hidden=false;
      // v29.57.0 — caso Aletéia (21/08/2026): a trava da v29.49.0 decidia com o que a PÁGINA
      // tinha carregado. O Pix dela foi registrado e confirmado com a Agenda já aberta, então
      // o modal abriu achando que não havia pagamento nenhum e perguntou a forma de novo —
      // logo pra uma cliente que já tinha pago. Agora o estado do Pix é conferido DIRETO NO
      // BANCO na hora de abrir. E ganha o aviso que faltava: cliente que declarou o Pix e
      // ainda NÃO teve confirmação aparece em destaque, porque a hora de conferir o extrato
      // é essa, antes de fechar o atendimento.
      if(booking.id){
        sb.from('bookings').select('prepay_declared_at,prepay_confirmed_at').eq('id',booking.id).maybeSingle().then(({data:fresh})=>{
          if(!fresh||modal.hidden)return;
          const slot=modal.querySelector('[data-payment-slot]');
          if(!slot)return;
          const jaPago=!!(fresh.prepay_declared_at&&fresh.prepay_confirmed_at);
          const soDeclarado=!!(fresh.prepay_declared_at&&!fresh.prepay_confirmed_at);
          if(jaPago&&!prepaid){
            slot.innerHTML='<p class="privacy-note" style="margin:4px 0 8px">Este cliente já pagou antecipado no Pix (confirmado por você) — forma de pagamento preenchida.</p>'+paymentPickerHtml('pix',true);
            selectedPayment='pix';splitPay?.fechar();splitPay=null;renderTotal();
          }else if(soDeclarado){
            slot.insertAdjacentHTML('afterbegin','<p class="privacy-note" style="margin:4px 0 8px;color:var(--gold2);font-weight:700">Este cliente diz ter pago por Pix e você ainda não confirmou o recebimento. Confira o extrato antes de concluir.</p>');
          }
        }).catch(()=>{});
      }
      // v29.271.0 — pedido do Juliano (01/10/2026): a forma que o cliente costuma usar já vem marcada,
      // com a dica de onde ela veio. Em 90 dias, 51 dos 81 clientes que vieram 2+ vezes pagaram sempre
      // igual. O medo dele: "se eu clicar em concluir vai concluir com forma de pagamento errada" — por
      // isso o botão passa a dizer a forma ("Concluir · Pix ✓", em renderTotal): ele vê o que vai gravar
      // no próprio dedo que conclui. Só preenche se nada foi escolhido (Pix antecipado, prêmio de
      // fidelidade, Clube e clique dele mandam) e com pelo menos 2 pagamentos iguais no histórico.
      let pagamentoTocado=false;
      if(booking.phone_key&&!prepaid&&!temPremio&&!(clubeValor>0)){
        sb.from('bookings').select('payment_method').eq('phone_key',booking.phone_key).eq('status','completed').not('payment_method','is',null).neq('payment_method','fidelidade').order('booking_date',{ascending:false}).limit(10).then(({data:hist})=>{
          if(!hist?.length||modal.hidden||pagamentoTocado||selectedPayment)return;
          const conta={};hist.forEach(h=>{conta[h.payment_method]=(conta[h.payment_method]||0)+1});
          const [forma,vezes]=Object.entries(conta).sort((a,b)=>b[1]-a[1])[0];
          const nome={pix:'Pix',debito:'Débito',credito:'Crédito',dinheiro:'Dinheiro'}[forma];
          if(!nome||vezes<2)return;
          selectedPayment=forma;
          paymentSlot.querySelectorAll('[data-payment-option]').forEach(b=>b.classList.toggle('is-selected',b.dataset.paymentOption===forma));
          paymentSlot.insertAdjacentHTML('afterbegin',`<p class="privacy-note" data-payment-hint style="margin:4px 0 8px">Costuma pagar no <b>${nome}</b> (${vezes} de ${hist.length} últimas vezes) — já marcado. Se hoje foi diferente, toque na forma certa.</p>`);
          renderTotal();
        }).catch(()=>{});
      }
      const finish=value=>{modal.hidden=true;cleanup();resolve(value)};
      const onCancel=()=>finish(null);
      const paymentSlot=modal.querySelector('[data-payment-slot]');
      const productsPaymentSlot=modal.querySelector('[data-products-payment-slot]');
      // v29.411.0 — dividir não existe para quem já pagou tudo antes (Pix antecipado, link) nem com vale-presente.
      if(!paidRow&&!(prepaid&&!sinalPago)&&!booking.gift_card_id){
        splitPay=mountSplitPayment(paymentSlot,{quantas:()=>pessoasNoServico(modal),onChange:()=>renderTotal(),onToggle:aberto=>{
          if(!aberto)return;
          selectedPayment='';pagamentoTocado=true;
          paymentSlot.querySelector('[data-payment-hint]')?.remove();
          paymentSlot.querySelectorAll('[data-payment-option]').forEach(b=>b.classList.remove('is-selected'));
          {const w=paymentSlot.querySelector('[data-prazo-wrap]');if(w)w.hidden=true}
          {const warn=paymentSlot.querySelector('[data-loyalty-warn]');if(warn)warn.hidden=true}
          if(!splitWrap.hidden)onSplitToggle();
        }});
        renderTotal();
      }
      const onPaymentClick=e=>{
        const btn=e.target.closest('[data-payment-option]');
        if(!btn)return;
        splitPay?.fechar();
        selectedPayment=selectedPayment===btn.dataset.paymentOption?'':btn.dataset.paymentOption;
        pagamentoTocado=true;paymentSlot.querySelector('[data-payment-hint]')?.remove();
        paymentSlot.querySelectorAll('[data-payment-option]').forEach(b=>b.classList.toggle('is-selected',b.dataset.paymentOption===selectedPayment));
        {const w=paymentSlot.querySelector('[data-prazo-wrap]');if(w){w.hidden=selectedPayment!=='prazo';if(!w.hidden)w.querySelector('[data-prazo-date]')?.focus()}}
        {const warn=paymentSlot.querySelector('[data-loyalty-warn]');if(warn)warn.hidden=selectedPayment!=='fidelidade'}
      };
      const onProductsPaymentClick=e=>{
        const btn=e.target.closest('[data-payment-option]');
        if(!btn)return;
        selectedProductsPayment=selectedProductsPayment===btn.dataset.paymentOption?'':btn.dataset.paymentOption;
        productsPaymentSlot.querySelectorAll('[data-payment-option]').forEach(b=>b.classList.toggle('is-selected',b.dataset.paymentOption===selectedProductsPayment));
      };
      const onConfirm=()=>{
        const services=servicosCobrados();
        if(!services.length){alert('Selecione ao menos um serviço.');return}
        // v29.20.0: cortesia dispensa forma de pagamento (não há pagamento)
        const isCourtesy=courtesyBox.checked;
        // v29.233.0: visita 100% coberta pelo Clube (sem produto) não tem forma de pagamento.
        const svTotal=services.reduce((a,s)=>a+Number(s.price||0),0);
        const clubeCobreTudo=clubeValor>0&&!isCourtesy&&svTotal-clubeValor<=0&&!readChecklistProducts(modal).length;
        // v29.88.0 (pedido do Juliano, 28/08): faltou pagamento → além do aviso, a tela rola
        // sozinha até a seção e ela pisca — ele só escolhe e finaliza, sem procurar onde é.
        let partesDivididas=null;
        if(splitPay?.ativo()&&!isCourtesy&&!clubeCobreTudo){
          const r=splitPay.ler();
          if(r.erro){alert(r.erro);paymentSlot.scrollIntoView({behavior:'smooth',block:'center'});return}
          partesDivididas=r.partes;
        }
        if(!selectedPayment&&!partesDivididas&&!isCourtesy&&!clubeCobreTudo){
          alert('Escolha a forma de pagamento (ou marque Cortesia se for por conta da casa).');
          paymentSlot.scrollIntoView({behavior:'smooth',block:'center'});
          paymentSlot.classList.remove('payment-flash');void paymentSlot.offsetWidth;paymentSlot.classList.add('payment-flash');
          return
        }
        // v29.383.0 — a prazo exige a data combinada (sai no comprovante).
        let dueDate='';
        if(selectedPayment==='prazo'&&!isCourtesy){
          dueDate=String(paymentSlot.querySelector('[data-prazo-date]')?.value||'');
          const hojeIso=new Date(Date.now()-new Date().getTimezoneOffset()*60000).toISOString().slice(0,10);
          if(!dueDate||dueDate<hojeIso){alert('Escolha até que dia o cliente vai pagar (hoje ou depois).');paymentSlot.querySelector('[data-prazo-date]')?.focus();return}
        }
        // v29.138.0 — prêmio da fidelidade: no combo, exige QUAL serviço e como o resto foi pago;
        // com produto junto, exige a forma de pagamento do produto (o serviço não teve).
        const freeSvc=loyaltyFreeService();
        if(selectedPayment==='fidelidade'&&!isCourtesy&&freeSvc){
          if(services.length>=2&&!selectedRestPayment){
            alert('Marque qual serviço foi o prêmio da fidelidade e como o restante foi pago.');
            loyaltyPick.scrollIntoView({behavior:'smooth',block:'center'});
            return
          }
          if(services.length===1&&readChecklistProducts(modal).length&&!selectedProductsPayment){
            alert('Com o serviço no prêmio da fidelidade, escolha como os produtos foram pagos.');
            splitWrap.hidden=false;splitToggle.textContent='▾ Produtos pagos de outra forma? (raro)';
            splitWrap.scrollIntoView({behavior:'smooth',block:'center'});
            return
          }
        }
        finish({
          professional_id:selectedProf||null,
          payment:isCourtesy?(selectedPayment||''):(selectedPayment==='fidelidade'&&freeSvc&&services.length>=2?selectedRestPayment:selectedPayment),
          loyalty_free_service:(!isCourtesy&&freeSvc)?{name:freeSvc.name,price:Number(freeSvc.price||0)}:null,
          products_payment_method:partesDivididas?null:selectedProductsPayment||null,
          payment_split:partesDivididas,
          payment_due_date:dueDate||null,
          products:readChecklistProducts(modal),
          service:{name:services.map(s=>s.name).join(' + '),price:services.reduce((a,s)=>a+s.price,0),duration_minutes:services.reduce((a,s)=>a+s.duration,0)},
          request_google_review:modal.querySelector('[data-request-google-review]').checked&&!alreadyBox.checked&&!jaAvaliou,
          mark_google_reviewed:alreadyBox.checked,
          style_notes:styleInput.value.trim(),
          style_prefill:stylePrefill,
          loyalty_delta:Number(modal.querySelector('[data-loyalty-delta]').value)||0,
          visit_number:Math.floor(Number(modal.querySelector('[data-visit-number]').value))||0,
          tip_amount:Math.max(0,Number(modal.querySelector('[data-tip-amount]').value))||0,
          credit_amount:Math.min(2000,Math.max(0,Number(modal.querySelector('[data-credit-amount]').value)||0)),
          client_note:modal.querySelector('[data-client-note]').value.trim().slice(0,300),
          courtesy:isCourtesy,
          courtesy_reason:isCourtesy?courtesyReasonInput.value.trim():'',
          club_coverage:clubeCobreTudo&&!selectedPayment,
          // v29.162.0 — desconto manual: sempre vai (amount 0 = sem desconto), o servidor
          // grava service_price líquido + discount_amount/discount_reason (migration 147).
          // O motivo guarda a % escolhida junto com o texto, pra ficar legível no card.
          discount:(()=>{
            const services=servicosCobrados();
            const sv=services.reduce((a,s)=>a+Number(s.price||0),0);
            const premio=(!isCourtesy&&freeSvc)?Number(freeSvc.price||0):0;
            const amount=isCourtesy?0:readDiscount(Math.max(0,sv-premio));
            const texto=discountReasonInput.value.trim();
            const reason=amount>0?[selectedDiscountPct?`${selectedDiscountPct}%`:'',texto].filter(Boolean).join(' · '):'';
            return {amount,reason};
          })(),
        });
      };
      const cancelEls=modal.querySelectorAll('[data-payment-cancel]');
      const confirmEl=modal.querySelector('[data-payment-confirm]');
      function cleanup(){cancelEls.forEach(el=>el.removeEventListener('click',onCancel));paymentSlot.removeEventListener('click',onPaymentClick);productsPaymentSlot.removeEventListener('click',onProductsPaymentClick);confirmEl.removeEventListener('click',onConfirm);courtesyBox.removeEventListener('change',onCourtesyToggle);alreadyBox.removeEventListener('change',onAlreadyToggle);modal.removeEventListener('change',onAnyItemChange);splitToggle.removeEventListener('click',onSplitToggle);discountQuick.removeEventListener('click',onDiscountQuick);discountInput.removeEventListener('input',onDiscountTyped)}
      cancelEls.forEach(el=>el.addEventListener('click',onCancel));
      paymentSlot.addEventListener('click',onPaymentClick);
      productsPaymentSlot.addEventListener('click',onProductsPaymentClick);
      confirmEl.addEventListener('click',onConfirm);
    })
  }
  // Modal "Editar atendimento" — corrige serviço realmente executado, produtos vendidos
  // e forma de pagamento de um atendimento que já existe (concluído ou não, site ou
  // balcão), sem depender do fluxo de "Concluir". Caso real: cliente agendou um serviço
  // no site mas na hora pediu outro + comprou produto, e o corte foi registrado errado
  // porque "Concluir" só captura pagamento/produtos do momento da conclusão. Resolve com
  // {service,products,payment_method} ou null se cancelado. Pagamento é opcional aqui
  // (diferente do fluxo de conclusão, que exige) — dá pra só corrigir depois.
  function chooseBookingEdits(booking){
    return new Promise(resolve=>{
      ensureModalStyles();
      let modal=document.getElementById('booking-edit-modal');
      if(!modal){
        modal=document.createElement('div');
        modal.id='booking-edit-modal';
        modal.className='admin-modal';
        modal.hidden=true;
        modal.innerHTML='<div class="admin-modal-backdrop" data-edit-cancel></div><section class="admin-modal-card booking-edit-card" role="dialog" aria-modal="true"><button type="button" class="admin-modal-close" data-edit-cancel>&times;</button><h2>Editar atendimento</h2><p class="privacy-note">Ajuste o que foi realizado de verdade — funciona pra qualquer agendamento (site ou balcão), concluído ou não.</p><h3 style="margin-top:14px">Serviço realizado</h3><div data-service-slot></div><h3 style="margin-top:16px">Produtos vendidos <small class="field-help" style="font-weight:400">opcional</small></h3><div data-products-slot></div><h3 style="margin-top:16px">Forma de pagamento <small class="field-help" style="font-weight:400">opcional</small></h3><div data-payment-slot></div><h3 style="margin-top:16px">Como foi feito <small class="field-help" style="font-weight:400">fica no cadastro e aparece no próximo atendimento</small></h3><input type="text" data-style-notes maxlength="200" placeholder="Ex.: máquina 1 dos lados e 4 em cima · degradê alto navalhado · tudo na tesoura" class="checkout-input"><button type="button" class="checkout-split-toggle" data-split-toggle>▸ Produtos pagos de outra forma? (raro)</button><div data-products-payment-wrap hidden><h3 style="margin:10px 0 4px">Pagamento dos produtos <small class="field-help" style="font-weight:400">só se for diferente do serviço</small></h3><div data-products-payment-slot></div></div><button type="button" class="btn primary" data-edit-save style="width:100%;margin-top:16px">Salvar alterações</button></section>';
        document.body.appendChild(modal);
        bindServiceChecklistRule(modal.querySelector('[data-service-slot]'));
      }
      modal.querySelector('[data-service-slot]').innerHTML=serviceChecklistHtml(booking.service_name);
      modal.querySelector('[data-products-slot]').innerHTML=productChecklistHtml(parseProducts(booking));
      window.BDJ_LISTA?.busca?.(modal.querySelector('.booking-edit-card'),modal.querySelector('.booking-edit-card h3')); // v29.261.0
      modal.querySelector('[data-payment-slot]').innerHTML=paymentPickerHtml(booking.payment_method||'');
      modal.querySelector('[data-products-payment-slot]').innerHTML=paymentPickerHtml(booking.products_payment_method||'');
      // v29.220.0 (pedido do Juliano, 23/09: concluiu o Sr. Edgar e esqueceu o "Como foi feito") —
      // o campo do Concluir também existe no Editar, aberto com o que está no cadastro.
      const editStyleInput=modal.querySelector('[data-style-notes]');
      const editStylePrefill=(typeof styleTextFor==='function')?styleTextFor(booking.customer_phone):'';
      editStyleInput.value=editStylePrefill;
      const temDivisao=Array.isArray(booking.payment_split)&&booking.payment_split.length>1;
      let selectedPayment=temDivisao?'':booking.payment_method||'',selectedProductsPayment=booking.products_payment_method||'';
      if(temDivisao)modal.querySelectorAll('[data-payment-slot] [data-payment-option]').forEach(b=>b.classList.remove('is-selected'));
      // v29.84.0 — caso raro recolhido por padrão; abre já expandido se o registro tem
      // pagamento de produto diferente gravado (senão o dado ficaria invisível ao editar).
      const splitToggle=modal.querySelector('[data-split-toggle]');
      const splitWrap=modal.querySelector('[data-products-payment-wrap]');
      splitWrap.hidden=!selectedProductsPayment;
      splitToggle.textContent=(splitWrap.hidden?'▸':'▾')+' Produtos pagos de outra forma? (raro)';
      const onSplitToggle=()=>{
        splitWrap.hidden=!splitWrap.hidden;
        splitToggle.textContent=(splitWrap.hidden?'▸':'▾')+' Produtos pagos de outra forma? (raro)';
        if(splitWrap.hidden){selectedProductsPayment='';splitWrap.querySelectorAll('[data-payment-option]').forEach(b=>b.classList.remove('is-selected'))}
      };
      splitToggle.addEventListener('click',onSplitToggle);
      modal.hidden=false;
      const finish=value=>{modal.hidden=true;cleanup();resolve(value)};
      const onCancel=()=>finish(null);
      const paymentSlot=modal.querySelector('[data-payment-slot]');
      const productsPaymentSlot=modal.querySelector('[data-products-payment-slot]');
      // v29.411.0 — mesma divisão do Concluir. O total espelha o servidor: líquido − prêmio + produtos + crédito − sinal.
      const sinal=booking.prepay_confirmed_at?Number(booking.prepay_amount||0):0;
      const totalEditado=()=>{
        const cheio=readChecklistServices(modal).reduce((a,s)=>a+Number(s.price||0),0);
        const liquido=Math.max(0,cheio-Number(booking.discount_amount||0));
        return Math.max(0,Math.max(0,liquido-Number(booking.loyalty_discount||0))+readChecklistProducts(modal).reduce((a,p)=>a+Number(p.price||0),0)+Number(booking.credit_amount||0)-sinal);
      };
      const podeDividir=!booking.courtesy&&!booking.gift_card_id&&!(booking.prepay_confirmed_at&&!sinal)&&!(booking.payments||[]).some(p=>p&&p.status==='paid');
      const splitPay=podeDividir?mountSplitPayment(paymentSlot,{partes:temDivisao?booking.payment_split:null,quantas:()=>pessoasNoServico(modal),onChange:()=>splitPay?.total(totalEditado()),onToggle:aberto=>{
        if(!aberto)return;
        selectedPayment='';paymentSlot.querySelectorAll('[data-payment-option]').forEach(b=>b.classList.remove('is-selected'));
        if(!splitWrap.hidden)onSplitToggle();
      }}):null;
      const onItensMudam=()=>splitPay?.total(totalEditado());
      onItensMudam();
      modal.addEventListener('change',onItensMudam);
      const onPaymentClick=e=>{
        const btn=e.target.closest('[data-payment-option]');
        if(!btn)return;
        splitPay?.fechar();
        selectedPayment=selectedPayment===btn.dataset.paymentOption?'':btn.dataset.paymentOption;
        paymentSlot.querySelectorAll('[data-payment-option]').forEach(b=>b.classList.toggle('is-selected',b.dataset.paymentOption===selectedPayment));
        {const warn=paymentSlot.querySelector('[data-loyalty-warn]');if(warn)warn.hidden=selectedPayment!=='fidelidade'}
      };
      const onProductsPaymentClick=e=>{
        const btn=e.target.closest('[data-payment-option]');
        if(!btn)return;
        selectedProductsPayment=selectedProductsPayment===btn.dataset.paymentOption?'':btn.dataset.paymentOption;
        productsPaymentSlot.querySelectorAll('[data-payment-option]').forEach(b=>b.classList.toggle('is-selected',b.dataset.paymentOption===selectedProductsPayment));
      };
      const onSave=()=>{
        const services=readChecklistServices(modal);
        if(!services.length){alert('Selecione ao menos um serviço.');return}
        let partesDivididas=null;
        if(splitPay?.ativo()){
          const r=splitPay.ler();
          if(r.erro){alert(r.erro);paymentSlot.scrollIntoView({behavior:'smooth',block:'center'});return}
          partesDivididas=r.partes;
        }else if(temDivisao&&!selectedPayment){alert('Escolha a forma de pagamento.');paymentSlot.scrollIntoView({behavior:'smooth',block:'center'});return}
        finish({
          payment_split:partesDivididas,
          service:{name:services.map(s=>s.name).join(' + '),price:services.reduce((a,s)=>a+s.price,0),duration_minutes:services.reduce((a,s)=>a+s.duration,0)},
          products:readChecklistProducts(modal),
          payment_method:selectedPayment||null,
          products_payment_method:selectedProductsPayment||null,
          style_notes:editStyleInput.value.trim(),
          style_prefill:editStylePrefill,
        });
      };
      const cancelEls=modal.querySelectorAll('[data-edit-cancel]');
      const saveEl=modal.querySelector('[data-edit-save]');
      function cleanup(){cancelEls.forEach(el=>el.removeEventListener('click',onCancel));paymentSlot.removeEventListener('click',onPaymentClick);productsPaymentSlot.removeEventListener('click',onProductsPaymentClick);saveEl.removeEventListener('click',onSave);modal.removeEventListener('change',onItensMudam);splitToggle.removeEventListener('click',onSplitToggle)}
      cancelEls.forEach(el=>el.addEventListener('click',onCancel));
      paymentSlot.addEventListener('click',onPaymentClick);
      productsPaymentSlot.addEventListener('click',onProductsPaymentClick);
      saveEl.addEventListener('click',onSave);
    })
  }
  async function editBooking(id,trigger=null){
    const booking=allBookings.find(x=>x.id===id);
    if(!booking)return;
    const result=await chooseBookingEdits(booking);
    if(!result)return;
    const oldText=trigger?.textContent;
    if(trigger){trigger.disabled=true;trigger.textContent='Salvando…'}
    try{
      const body={booking_id:id,service:result.service,selected_products:result.products};
      // v29.383.0 — 'prazo' sem troca não reenvia (o servidor exigiria a data de novo).
      if(result.payment_split)body.payment_split=result.payment_split;
      else if(result.payment_method&&!(result.payment_method==='prazo'&&booking.payment_method==='prazo'))body.payment_method=result.payment_method;
      if(result.products_payment_method&&!result.payment_split)body.products_payment_method=result.products_payment_method;
      const {data,error}=await sb.functions.invoke('admin-booking-status',{body});
      if(error||data?.error){alert(await motivoDaRecusa(data,error)||'Não foi possível salvar as alterações.');return}
      // v29.220.0 — mesma regra do Concluir: só grava o "Como foi feito" se o texto mudou.
      if(result.style_notes!==result.style_prefill&&booking.customer_phone){
        const {data:styleRes,error:styleErr}=await sb.rpc('admin_set_customer_style',{p_phone:booking.customer_phone,p_style:result.style_notes,p_name:booking.customer_name||null});
        if(styleErr||styleRes?.ok===false)alert(`Alterações salvas, mas o "Como foi feito" NÃO foi salvo no cadastro: ${styleErr?.message||styleRes?.error||'motivo desconhecido'}`);
      }
      await loadBaseData();if(page==='atendimento')renderServiceMode();else if(page==='dashboard')renderDashboard();else{renderCalendar();await loadAgendaDay()}
    }finally{if(trigger&&trigger.isConnected){trigger.disabled=false;trigger.textContent=oldText}}
  }
  async function setStatus(id,status,trigger=null){
    let paymentMethod=null,completionProducts=null,completionService=null,completionProductsPayment=null,completionRequestGoogleReview=null,completionMarkGoogleReviewed=false,completionLoyaltyDelta=0,completionVisitNumber=0,completionTipAmount=0,completionCreditAmount=0,completionClientNote='',completionCourtesy=false,completionClubCoverage=false,completionCourtesyReason='',completionLoyaltyFree=null,completionDiscount=null,completionStyle=null,completionStylePrefill='',completionDueDate=null,completionProfessional=null,completionSplit=null;
    if(status==='completed'){
      const booking=allBookings.find(x=>x.id===id);
      const choice=await choosePaymentMethod(booking||{});
      if(!choice)return;
      paymentMethod=choice.payment;
      completionSplit=choice.payment_split||null;
      completionDueDate=choice.payment_due_date||null;
      completionDiscount=choice.discount||null;
      completionLoyaltyFree=choice.loyalty_free_service||null;
      completionProducts=choice.products;
      completionService=choice.service;
      completionProductsPayment=choice.products_payment_method;
      completionRequestGoogleReview=choice.request_google_review;
      completionMarkGoogleReviewed=Boolean(choice.mark_google_reviewed);
      completionLoyaltyDelta=choice.loyalty_delta||0;
      completionVisitNumber=choice.visit_number||0;
      completionTipAmount=choice.tip_amount||0;
      completionCreditAmount=choice.credit_amount||0;
      completionClientNote=choice.client_note||'';
      completionCourtesy=Boolean(choice.courtesy);
      completionClubCoverage=Boolean(choice.club_coverage);
      completionCourtesyReason=choice.courtesy_reason||'';
      completionStyle=typeof choice.style_notes==='string'?choice.style_notes:null;
      completionStylePrefill=choice.style_prefill||'';
      completionProfessional=choice.professional_id||null;
    }else{
      const alvoFalta=allBookings.find(x=>x.id===id);
      const prompts={no_show:semTelefone(alvoFalta?.customer_phone)?'Registrar ausência?':'Registrar ausência? Em cerca de 10 minutos o cliente recebe no WhatsApp um convite para remarcar.',cancelled:'Cancelar e liberar o horário? O cliente receberá um e-mail de aviso caso tenha e-mail cadastrado.'};
      if(prompts[status]&&!await BDJ_UX.confirm(prompts[status]))return;
    }
    const booking=allBookings.find(x=>x.id===id),button=trigger||document.querySelector(`[data-status="${status}"][data-id="${id}"]`),oldText=button?.textContent;
    if(button){button.disabled=true;button.textContent=({cancelled:'Cancelando…',completed:'Concluindo…',no_show:'Salvando…',confirmed:'Confirmando…'})[status]||'Salvando…'}
    try{
      const body={booking_id:id,status};
      if(completionSplit)body.payment_split=completionSplit;
      else if(paymentMethod)body.payment_method=paymentMethod;
      if(completionProfessional&&completionProfessional!==booking?.professional_id)body.professional_id=completionProfessional;
      if(paymentMethod==='prazo'&&completionDueDate)body.payment_due_date=completionDueDate;
      if(completionLoyaltyFree)body.loyalty_free_service=completionLoyaltyFree;
      if(completionProductsPayment)body.products_payment_method=completionProductsPayment;
      if(completionProducts)body.selected_products=completionProducts;
      if(completionService)body.service=completionService;
      if(typeof completionRequestGoogleReview==='boolean')body.request_google_review=completionRequestGoogleReview;
      // v29.65.0 — "já avaliou no Google": grava no cadastro (function) e atualiza o cache local
      // na hora, pra próxima conclusão deste cliente já abrir sem a opção de pedir avaliação.
      if(completionMarkGoogleReviewed){
        body.mark_google_reviewed=true;
        const prof=(typeof customerProfiles!=='undefined'?customerProfiles:[]).find(p=>p.phone&&booking?.customer_phone&&phoneKey(p.phone)===phoneKey(booking.customer_phone));
        if(prof){prof.google_reviewed=true;prof.google_review_declared_at=prof.google_review_declared_at||new Date().toISOString()}
      }
      // v29.12.0: extras (pontos antigos + cliente recorrente) vão JUNTO no mesmo pedido.
      // Antes eram um sb.rpc separado daqui do navegador, e em 11/08/2026 falharam calados
      // em 3 conclusões seguidas. Agora quem chama a RPC é a própria function, com o JWT de
      // admin já validado, e devolve em data.extras se aplicou ou o motivo da recusa.
      if(completionLoyaltyDelta)body.loyalty_delta=completionLoyaltyDelta;
      if(completionVisitNumber>=1)body.visit_number=completionVisitNumber;
      // v29.20.0: caixinha (fora do faturamento) e cortesia (serviço por conta da casa)
      if(completionTipAmount>0)body.tip_amount=completionTipAmount;
      // v29.335.0 — crédito pago a mais e observação para o cliente (saem no comprovante)
      if(completionCreditAmount>0)body.credit_amount=completionCreditAmount;
      if(completionClientNote)body.client_note=completionClientNote;
      if(completionCourtesy){body.courtesy=true;if(completionCourtesyReason)body.courtesy_reason=completionCourtesyReason}
      if(completionClubCoverage)body.club_coverage=true;
      // v29.162.0: desconto manual (vai sempre na conclusão; amount 0 = sem desconto)
      if(completionDiscount)body.discount=completionDiscount;
      const {data,error}=await sb.functions.invoke('admin-booking-status',{body});
      if(error||data?.error){alert(await motivoDaRecusa(data,error)||'Não foi possível concluir esta ação. Atualize a página e tente novamente.');return}
      if(data?.extras?.attempted&&!data.extras.applied){alert(`Atendimento concluído, mas os extras (pontos de fidelidade / nº da visita) NÃO foram salvos: ${data.extras.error||'motivo desconhecido'}`)}
      // v29.195.0 — "Como foi feito": só grava se ele mudou o texto (apagar tudo também conta).
      if(status==='completed'&&completionStyle!==null&&completionStyle!==completionStylePrefill&&booking?.customer_phone){
        const {data:styleRes,error:styleErr}=await sb.rpc('admin_set_customer_style',{p_phone:booking.customer_phone,p_style:completionStyle,p_name:booking.customer_name||null});
        if(styleErr||styleRes?.ok===false)alert(`Atendimento concluído, mas o "Como foi feito" NÃO foi salvo no cadastro: ${styleErr?.message||styleRes?.error||'motivo desconhecido'}`);
      }
      await loadBaseData();if(page==='atendimento')renderServiceMode();else if(page==='dashboard')renderDashboard();else{renderCalendar();await loadAgendaDay()}
      if(status==='cancelled'){
        if(data?.email?.skipped)alert('Agendamento cancelado. O cliente não recebeu e-mail porque não há e-mail cadastrado.');
        else if(data?.email?.attempted&&!data?.email?.sent)alert(`Agendamento cancelado, mas o e-mail não pôde ser enviado.

${data?.email?.error||'Verifique os registros da função.'}`);
        else if(data?.email?.sent)alert('Agendamento cancelado e e-mail enviado ao cliente.')
      }
      // v29.12.0: o texto antigo dizia "em aproximadamente 2 horas" e que sem e-mail não
      // haveria pesquisa — as duas coisas ficaram falsas: a pesquisa sai pelo WhatsApp e
      // agora é disparada na hora da conclusão (o cron de 15 min virou só rede de segurança).
      if(status==='completed'&&booking){if(button&&button.isConnected){button.disabled=false;button.textContent=oldText}await offerReturnInChair(id,completionCourtesy)}
    }finally{if(button&&button.isConnected){button.disabled=false;button.textContent=oldText}}
  }
  // v29.210.0 — Retorno marcado NA CADEIRA. Depois do Concluir, em vez do alerta seco, o painel
  // mostra até 3 opções reais de terça a quinta perto do retorno típico do cliente (regra em
  // assets/js/retorno-cadeira.js, a mesma da JuIA). O Juliano pergunta ali mesmo, com o cliente
  // ainda sentado, e um toque reserva. Motivo: 53% marcam no mesmo dia e quarta/quinta são os
  // dias fracos; a oferta pelo WhatsApp (v29.193.0) chega depois que o cliente já foi embora.
  // Não oferece quando: atendimento não é de hoje, cortesia, cliente já tem horário futuro,
  // telefone inválido. Se já marcou aqui, a oferta do WhatsApp se cala sozinha (horário futuro).
  // Qualquer falha cai no aviso antigo: nunca atrapalha o Concluir, que já foi gravado.
  async function offerReturnInChair(id,courtesy){
    let avisoPesquisa='A pesquisa de satisfação já foi disparada pelo WhatsApp do cliente.';
    const b=allBookings.find(x=>x.id===id),hoje=isoLocal(new Date());
    if(semTelefone(b?.customer_phone))avisoPesquisa='Cliente sem telefone: nenhuma mensagem foi enviada.';
    const key=phoneKey(b?.customer_phone||'');
    const temFuturo=b&&allBookings.some(x=>x.id!==id&&['pending','confirmed'].includes(x.status)&&x.booking_date>=hoje&&phoneKey(x.customer_phone||'')===key);
    if(!b||courtesy||b.booking_date!==hoje||key.length<10||temFuturo||!b.service_name||!(Number(b.duration_minutes)>0)){
      alert(`Atendimento concluído. ${avisoPesquisa}${temFuturo?' Ele já tem o próximo horário marcado.':''}`);return;
    }
    let opcoes=[],R=null;
    try{
      R=await import('./assets/js/retorno-cadeira.js?v=29.210.0');
      const datas=allBookings.filter(x=>x.status==='completed'&&phoneKey(x.customer_phone||'')===key).map(x=>x.booking_date);
      const cand=R.candidatosRetorno(b.booking_date,R.retornoTipicoDias(R.cadenciaDias(datas),b.service_name),hoje).slice(0,6);
      const slotsPorDia={};
      await Promise.all(cand.map(async d=>{const {data}=await sb.rpc('get_available_slots_excluding',{p_date:d,p_duration_minutes:Number(b.duration_minutes),p_exclude_booking_id:null});slotsPorDia[d]=(data||[]).map(r=>String(r.slot_time||'').slice(0,5)).filter(Boolean)}));
      opcoes=R.opcoesRetorno(cand,slotsPorDia,b.start_time);
    }catch(err){console.warn('retorno na cadeira',err)}
    if(!opcoes.length){alert(`Atendimento concluído. ${avisoPesquisa}`);return}
    const primeiro=String(b.customer_name||'').trim().split(/\s+/)[0]||'O cliente';
    const escolha=await new Promise(resolve=>{
      const wrap=document.createElement('div');wrap.className='admin-modal admin-dialog';
      wrap.innerHTML=`<div class="admin-modal-backdrop" data-rc-cancel></div><section class="admin-modal-card admin-dialog-card" role="dialog" aria-modal="true" aria-labelledby="rc-title"><h2 id="rc-title">Concluído ✓ Já deixa o retorno marcado?</h2><p class="admin-dialog-text">${esc(primeiro)} já quer deixar o próximo marcado? Opções de terça a quinta, perto do retorno de costume, para ${esc(b.service_name)}:</p><div class="payment-method-grid rc-opcoes">${opcoes.map((o,i)=>`<button type="button" data-rc-pick="${i}">${esc(R.rotuloOpcao(o))}</button>`).join('')}<button type="button" data-rc-outro>Outro dia ou horário</button></div><p class="field-help">${esc(avisoPesquisa)} Se marcar aqui, a JuIA não oferece retorno de novo.</p><div class="admin-modal-actions"><button type="button" data-rc-cancel>Agora não</button></div></section>`;
      document.body.appendChild(wrap);
      const finish=v=>{document.removeEventListener('keydown',onKey,true);wrap.remove();resolve(v)};
      const onKey=e=>{if(e.key==='Escape'){e.preventDefault();finish(null)}};
      wrap.querySelectorAll('[data-rc-cancel]').forEach(x=>x.onclick=()=>finish(null));
      wrap.querySelectorAll('[data-rc-pick]').forEach(x=>x.onclick=()=>finish(opcoes[Number(x.dataset.rcPick)]));
      wrap.querySelector('[data-rc-outro]').onclick=()=>finish('outro');
      document.addEventListener('keydown',onKey,true);
      wrap.querySelector('[data-rc-pick]').focus();
    });
    if(!escolha)return;
    if(escolha==='outro'){prefillReturnStorage(b);location.href='admin-agendamento.html?modo=retorno';return}
    const {error}=await sb.rpc('admin_create_booking',{p_customer_name:b.customer_name,p_customer_phone:b.customer_phone,p_service_name:b.service_name,p_service_price:Number(b.service_price||0),p_duration_minutes:Number(b.duration_minutes),p_booking_date:escolha.date,p_start_time:escolha.time,p_notes:'Retorno marcado na cadeira',p_allow_outside_hours:false,p_allow_overlap:false});
    if(error){alert(`O retorno NÃO foi marcado: ${friendlyDb(error.message)}. Use "Novo retorno" no cartão dele.`);return}
    await loadBaseData();if(page==='atendimento')renderServiceMode();else if(page==='dashboard')renderDashboard();else{renderCalendar();await loadAgendaDay()}
    BDJ_UX.toast(`Retorno marcado: ${R.rotuloOpcao(escolha)}. A confirmação sai sozinha na véspera.`,'success',6000);
  }
  async function loadBlocks(){const box=$('agenda-block-list'),{data,error}=await sb.from('schedule_blocks').select('*').eq('block_date',selectedDate).order('start_time',{ascending:true,nullsFirst:true});if(error){box.innerHTML=`${BDJ_UX.falha(error)}`;return []}box.innerHTML=(data||[]).length?data.map(x=>`<div class="admin-block-row"><div><strong>${x.all_day?'Dia inteiro':`${x.start_time.slice(0,5)}–${x.end_time.slice(0,5)}`}</strong><small>${esc(x.reason||'Bloqueio administrativo')}</small></div><button data-delete-block="${x.id}">Liberar</button></div>`).join(''):'<div class="admin-empty">Nenhum bloqueio nesta data.</div>';box.querySelectorAll('[data-delete-block]').forEach(b=>b.onclick=()=>deleteBlock(b.dataset.deleteBlock));return data||[]}
  // v28.31.1: bloqueio em INTERVALO de dias (pedido do Juliano, 31/07/2026, depois de uma
  // viagem em que ele teve que bloquear dia a dia) — só disponível com "Fechar o dia
  // inteiro" marcado (bloqueio parcial de horário não faz sentido replicado por vários
  // dias). Cria uma linha por dia, cada uma "dia inteiro", mesmo motivo em todas — e é
  // exatamente essa lista (schedule_blocks all_day=true) que a JuIA agora lê pra saber
  // que está fechada excepcionalmente (ver ju-ia-site/index.ts).
  async function saveBlock(){
   const allDay=$('block-all-day').checked,start=$('block-start').value,end=$('block-end').value,rangeEnd=$('block-range-end').value,msg=$('block-message')
   if(!allDay&&(!start||!end||start>=end)){msg.textContent='Informe um intervalo válido.';return}
   const reason=$('block-reason').value.trim()||null
   let dates=[selectedDate]
   if(allDay&&rangeEnd){
    if(rangeEnd<selectedDate){msg.textContent='A data final precisa ser depois da inicial.';return}
    dates=[]
    const cursor=new Date(selectedDate+'T12:00:00'),last=new Date(rangeEnd+'T12:00:00')
    while(cursor<=last){dates.push(isoLocal(cursor));cursor.setDate(cursor.getDate()+1)}
    if(dates.length>60){msg.textContent='Intervalo grande demais (máximo 60 dias). Confira as datas.';return}
   }
   msg.textContent='Salvando...'
   const rows=dates.map(d=>({block_date:d,all_day:allDay,start_time:allDay?null:start,end_time:allDay?null:end,reason}))
   const {error}=await sb.from('schedule_blocks').insert(rows)
   msg.textContent=error?error.message:(dates.length>1?`${dates.length} dias bloqueados.`:'Bloqueio criado.')
   if(!error){$('block-reason').value='';$('block-range-end').value='';await refreshCalendar();await loadAgendaDay()}
  }
  async function deleteBlock(id){if(!await BDJ_UX.confirm('Liberar este bloqueio?'))return;const {error}=await sb.from('schedule_blocks').delete().eq('id',id);if(error)alert(error.message);else loadAgendaDay()}
