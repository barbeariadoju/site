// admin-v15-4-agendamento.js - parte 6/7 de admin-v15-4.js. Modo Novo
// agendamento / remarcacao (admin-agendamento.html). Ver header de
// admin-v15-4-core.js.
  // v29.286.0 — pedido do Juliano (09/10/2026): "faz mostrar neste calendário os bloqueios pra não me
  // confundir". O calendário do <input type=date> é do navegador e não deixa marcar dia nenhum; virou o
  // mesmo calendário da Agenda: cadeado = dia inteiro bloqueado (viagem, folga), relógio = bloqueio de parte
  // do dia, "fechado" = domingo/segunda, e o motivo de cada bloqueio do mês embaixo. O #booking-date segue
  // guardando a data ISO — rascunho, remarcação e salvar continuam lendo e escrevendo o mesmo campo.
  let dateCalMonth=null
  const dateCalCache={}
  const DIA_SEM=['domingo','segunda','terça','quarta','quinta','sexta','sábado']
  function initDateCalendar(){
    const input=$('booking-date'),btn=$('booking-date-btn'),cal=$('booking-date-cal')
    if(!input||!btn||!cal)return
    // v29.324.0: o renderAuth roda duas vezes e cada vez somava mais um ouvinte de clique no calendário —
    // a seta › andava dois meses (outubro → dezembro, o Juliano não chegava em 21/11, 30/10/2026).
    if(cal.dataset.pronto){dateCalLabel();return}
    cal.dataset.pronto='1'
    // Quem escreve no campo (hoje, rascunho, remarcação, retorno) atualiza o botão sem precisar avisar.
    const nativo=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')
    Object.defineProperty(input,'value',{configurable:true,get(){return nativo.get.call(this)},set(v){nativo.set.call(this,v);dateCalLabel()}})
    btn.onclick=()=>{cal.hidden?openDateCal():closeDateCal()}
    cal.addEventListener('click',e=>{
      const nav=e.target.closest('[data-cal-nav]');if(nav){dateCalMonth.setMonth(dateCalMonth.getMonth()+Number(nav.dataset.calNav));renderDateCal();return}
      const dia=e.target.closest('[data-cal-date]');if(dia)pickDate(dia.dataset.calDate)
      if(e.target.closest('[data-cal-ir]'))digitarData()
    })
    // v29.324.0 — pedido do Juliano (30/10/2026): "tentei digitar a data manualmente, seria legal habilitar".
    cal.addEventListener('keydown',e=>{if(e.key==='Enter'&&e.target.matches('[data-cal-digitar]')){e.preventDefault();digitarData()}})
    // v29.305.0: composedPath, não e.target.closest — a seta ‹ › redesenha o calendário no meio do
    // clique, o botão sai da página e o closest() achava que o clique foi fora: o calendário fechava
    // em vez de trocar de mês (o Juliano não conseguia chegar em 07/11, 24/10/2026).
    document.addEventListener('click',e=>{if(!cal.hidden&&!e.composedPath().some(el=>el.classList?.contains('booking-date-field')))closeDateCal()})
    document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!cal.hidden){closeDateCal();btn.focus()}})
    dateCalLabel()
  }
  function blocksOfMonth(y,m){
    const key=`${y}-${m}`
    if(!dateCalCache[key])dateCalCache[key]=sb.from('schedule_blocks').select('block_date,all_day,start_time,end_time,reason').gte('block_date',isoLocal(new Date(y,m,1))).lte('block_date',isoLocal(new Date(y,m+1,0))).order('block_date').order('start_time',{nullsFirst:true}).then(({data,error})=>{if(error){console.error(error);delete dateCalCache[key];return []}return data||[]})
    return dateCalCache[key]
  }
  async function blocksOn(ds){if(!ds)return [];const d=new Date(ds+'T12:00:00');return (await blocksOfMonth(d.getFullYear(),d.getMonth())).filter(b=>b.block_date===ds)}
  const fmtBR=ds=>ds.slice(8,10)+'/'+ds.slice(5,7)
  const motivoBloqueio=b=>b.reason||'Bloqueio administrativo'
  const faixaHoras=b=>`${String(b.start_time).slice(0,5)}–${String(b.end_time).slice(0,5)}`
  async function dateCalLabel(){
    const btn=$('booking-date-btn'),ds=$('booking-date')?.value
    if(!btn)return
    btn.classList.remove('is-blocked','is-partial')
    if(!ds){btn.textContent='Escolher data';return}
    const d=new Date(ds+'T12:00:00'),base=`${DIA_SEM[d.getDay()]}, ${fmtBR(ds)}/${ds.slice(0,4)}`
    btn.textContent=base
    const bl=await blocksOn(ds)
    if($('booking-date').value!==ds)return
    const full=bl.find(b=>b.all_day)
    if(full){btn.textContent=`${base} · bloqueado (${motivoBloqueio(full)})`;btn.classList.add('is-blocked')}
    else if(bl.length){btn.textContent=`${base} · bloqueio ${bl.map(faixaHoras).join(', ')}`;btn.classList.add('is-partial')}
  }
  function openDateCal(){
    const ds=$('booking-date').value||isoLocal(new Date())
    dateCalMonth=new Date(ds+'T12:00:00');dateCalMonth.setDate(1)
    $('booking-date-cal').hidden=false;$('booking-date-btn').setAttribute('aria-expanded','true')
    renderDateCal()
  }
  function closeDateCal(){$('booking-date-cal').hidden=true;$('booking-date-btn').setAttribute('aria-expanded','false')}
  function pickDate(ds){
    const input=$('booking-date')
    input.value=ds
    input.dispatchEvent(new Event('input',{bubbles:true}));input.dispatchEvent(new Event('change',{bubbles:true}))
    closeDateCal();$('booking-date-btn').focus()
  }
  // "21/11", "21/11/26", "21/11/2026", "21-11" ou "2111". Sem ano: o ano corrente, ou o próximo se a data já passou.
  function parseDataDigitada(txt){
    const s=String(txt||'').trim(),m=s.match(/^(\d{1,2})\s*[\/.\- ]\s*(\d{1,2})(?:\s*[\/.\- ]\s*(\d{2}|\d{4}))?$/)||s.match(/^(\d{2})(\d{2})(\d{2}|\d{4})?$/)
    if(!m)return null
    const d=+m[1],mes=+m[2],hoje=new Date();hoje.setHours(0,0,0,0)
    let y=m[3]?(m[3].length===2?2000+ +m[3]:+m[3]):hoje.getFullYear()
    let dt=new Date(y,mes-1,d)
    if(dt.getMonth()!==mes-1||dt.getDate()!==d)return null
    if(!m[3]&&dt<hoje){y++;dt=new Date(y,mes-1,d)}
    return isoLocal(dt)
  }
  function digitarData(){
    const campo=$('booking-date-cal').querySelector('[data-cal-digitar]'),msg=$('booking-date-cal').querySelector('[data-cal-digitar-msg]')
    const ds=parseDataDigitada(campo?.value)
    if(!ds){if(msg)msg.textContent='Data não reconhecida. Use dia/mês, ex.: 21/11.';campo?.focus();return}
    pickDate(ds)
  }
  async function renderDateCal(){
    const cal=$('booking-date-cal'),y=dateCalMonth.getFullYear(),m=dateCalMonth.getMonth()
    const titulo=dateCalMonth.toLocaleDateString('pt-BR',{month:'long',year:'numeric'}).replace(/^./,c=>c.toUpperCase())
    const head=`<div class="booking-date-cal-head"><button type="button" data-cal-nav="-1" aria-label="Mês anterior">‹</button><strong>${titulo}</strong><button type="button" data-cal-nav="1" aria-label="Próximo mês">›</button></div>`
    cal.innerHTML=head+'<p class="field-help">Carregando bloqueios…</p>'
    const blocks=await blocksOfMonth(y,m)
    if(!window.__bdjDiasExtras){window.__bdjDiasExtras=new Set();try{const {data:dx}=await sb.rpc('dias_abertos_extra');(dx||[]).forEach(x=>window.__bdjDiasExtras.add(String(x.dia).slice(0,10)))}catch(e){}}
    if(cal.hidden||dateCalMonth.getFullYear()!==y||dateCalMonth.getMonth()!==m)return
    const sel=$('booking-date').value,hoje=isoLocal(new Date()),first=new Date(y,m,1),last=new Date(y,m+1,0),start=(first.getDay()+6)%7
    const ico=(cls,nome)=>`<i class="day-flag ${cls}" aria-hidden="true">${BDJ_SHELL.icone(nome)}</i>`
    let html=['Seg','Ter','Qua','Qui','Sex','Sáb','Dom'].map(d=>`<span class="calendar-weekday">${d}</span>`).join('')
    for(let i=0;i<start;i++)html+='<span class="calendar-day is-empty"></span>'
    for(let d=1;d<=last.getDate();d++){
      const dt=new Date(y,m,d),ds=isoLocal(dt),closed=(dt.getDay()===0||dt.getDay()===1)&&!(window.__bdjDiasExtras||new Set()).has(ds) // v29.403.0
      const dia=blocks.filter(b=>b.block_date===ds),full=dia.find(b=>b.all_day),partial=!full&&dia.length>0
      const estado=closed?'não atende':full?`bloqueado: ${motivoBloqueio(full)}`:partial?`bloqueio ${dia.map(faixaHoras).join(', ')}`:''
      const flag=closed?ico('day-flag-closed','fechado'):full?ico('day-flag-locked','cadeado'):partial?ico('day-flag-partial','espera'):''
      const cls=['calendar-day',ds===sel?'is-selected':'',ds===hoje?'is-today':'',ds<hoje?'is-past':'',closed?'is-closed':'',full?'is-blocked':'',partial?'is-partial':''].filter(Boolean).join(' ')
      html+=`<button type="button" class="${cls}" data-cal-date="${ds}"${estado?` title="${esc(estado)}"`:''} aria-label="${d} — ${esc(estado||'livre')}"${ds===sel?' aria-current="date"':''}>${flag}<span>${d}</span></button>`
    }
    // Lista do mês: dias inteiros seguidos com o mesmo motivo viram faixa ("15 a 17/10 · Viagem").
    const linhas=[]
    blocks.forEach(b=>{
      const ant=linhas[linhas.length-1],r=motivoBloqueio(b)
      if(b.all_day&&ant&&ant.all_day&&ant.reason===r){const prox=new Date(ant.fim+'T12:00:00');prox.setDate(prox.getDate()+1);if(isoLocal(prox)===b.block_date){ant.fim=b.block_date;return}}
      linhas.push({all_day:b.all_day,ini:b.block_date,fim:b.block_date,reason:r,horas:b.all_day?'dia inteiro':faixaHoras(b)})
    })
    const lista=linhas.length
      ?`<ul class="booking-date-blocks">${linhas.map(l=>`<li class="${l.all_day?'is-blocked':'is-partial'}"><strong>${l.ini===l.fim?fmtBR(l.ini):`${l.ini.slice(8,10)} a ${fmtBR(l.fim)}`}</strong> ${l.horas} · ${esc(l.reason)}</li>`).join('')}</ul>`
      :'<p class="field-help">Nenhum bloqueio neste mês.</p>'
    const legenda=`<div class="calendar-legend booking-date-legend"><span>${ico('day-flag-locked','cadeado')} Bloqueado</span><span>${ico('day-flag-partial','espera')} Parte do dia</span><span>${ico('day-flag-closed','fechado')} Não atende</span></div>`
    cal.innerHTML=`${head}<div class="calendar-grid">${html}</div>${legenda}${lista}<div class="booking-date-cal-foot"><input type="text" inputmode="numeric" autocomplete="off" placeholder="Digite: 21/11" aria-label="Digitar a data (dia/mês)" data-cal-digitar><button type="button" class="btn" data-cal-ir>Ir</button><button type="button" class="btn" data-cal-date="${hoje}">Hoje</button></div><p class="field-help" data-cal-digitar-msg aria-live="polite"></p>`
  }
  function initBookingForm(){BDJ_SEM_TEL.montar('booking-phone','booking-name');$('booking-phone-sem').onchange=saveDraft;initDateCalendar();$('booking-services').innerHTML=renderServicePicker();bindBookingServicePicker();bindCustomerSearch();bindSlotsPanel();$('booking-phone').oninput=fillKnownCustomer;$('booking-save').onclick=saveBooking;$('booking-date').value=isoLocal(new Date());$('booking-time').value='';const mode=new URLSearchParams(location.search).get('modo');if(mode==='remarcar')loadRescheduleForm();else{loadPrefillForm();bindDraftAutosave()}refreshSlots()}
  // v29.170.0 — HORÁRIOS QUE CABEM (pedido do Juliano, 11/09/2026, 08h43). Na noite anterior ele
  // foi encaixar o Venilson pelo painel e não tinha como saber quais horários comportavam
  // Alisamento + Corte no sábado — acabou abrindo o site como se fosse cliente e mandando print.
  // Agora o próprio formulário mostra, pra data e serviços escolhidos, a mesma grade que o site
  // mostra (get_available_slots_excluding: fim de cada atendimento + grade de 15 em 15, término
  // até 60 min após o fechamento). Clicar num horário preenche o campo. Na remarcação, o próprio
  // agendamento não conta como ocupado (mover 15:00 pra 14:30 é livre). O campo Horário continua
  // livre pra digitar qualquer coisa — a grade é informação, não trava.
  // v29.173.0 — ENCAIXE (pedido do Juliano, 11/09/2026, 11h47, print do celular): tentou remarcar
  // pra 17:50 num dia cheio e o painel recusou. "Me permite excepcionalmente incluir algum cliente
  // entre um e outro, eu sei que faço em menos tempo que o determinado do sistema." A caixa
  // "Permitir encaixe" manda p_allow_overlap=true (migration 151) e as funções do admin pulam só
  // a colisão com outros atendimentos. Site e JuIA continuam sem encaixe: é decisão dele, na hora.
  // Pedido dele na sequência (11h55): "deve me dar uma mensagem pra eu pensar: ambos os serviços
  // consumiriam tantos minutos e assim você terá somente X minutos, prosseguir? Assim eu reflito
  // melhor caso a caso." Antes de salvar com encaixe, o painel soma o que já está no período e
  // mostra a conta; só salva se ele confirmar.
  function encaixeAviso(date,time,duration,excludeId){
    const toMin=t=>{const [a,b]=String(t).slice(0,5).split(':').map(Number);return a*60+b}
    const fmt=x=>`${String(Math.floor(x/60)).padStart(2,'0')}:${String(x%60).padStart(2,'0')}`
    const s=toMin(time),e=s+Number(duration||0)
    const dia=allBookings.filter(b=>b.booking_date===date&&['pending','confirmed'].includes(b.status)&&b.id!==excludeId)
    const emCima=dia.filter(b=>toMin(b.start_time)<e&&toMin(b.end_time)>s).sort((a,b)=>toMin(a.start_time)-toMin(b.start_time))
    if(!emCima.length)return null
    const inicio=Math.min(s,...emCima.map(b=>toMin(b.start_time))),fim=Math.max(e,...emCima.map(b=>toMin(b.end_time)))
    const soma=Number(duration||0)+emCima.reduce((a,b)=>a+Number(b.duration_minutes||0),0)
    const proximo=dia.filter(b=>toMin(b.start_time)>=fim).sort((a,b)=>toMin(a.start_time)-toMin(b.start_time))[0]
    const lista=emCima.map(b=>`${b.customer_name} às ${String(b.start_time).slice(0,5)} (${b.service_name}, ${b.duration_minutes} min)`).join('; ')
    return `ENCAIXE

Já tem nesse período: ${lista}.

Este novo (${duration} min) mais o que já está marcado somam ${soma} min, e você terá ${fim-inicio} min (${fmt(inicio)} às ${fmt(fim)}) pra fazer tudo.${proximo?` O próximo cliente depois disso é às ${String(proximo.start_time).slice(0,5)}.`:' Depois disso não tem mais ninguém marcado.'}

Prosseguir com o encaixe?`
  }
  let slotsReq=0
  function bindSlotsPanel(){
    $('booking-date')?.addEventListener('change',refreshSlots)
    $('booking-services')?.addEventListener('change',refreshSlots)
    $('booking-time')?.addEventListener('input',markSelectedSlot)
  }
  async function refreshSlots(){
    const box=$('booking-slots'),head=$('booking-slots-count'),hint=$('booking-slots-hint')
    if(!box||!head||!hint)return
    const date=$('booking-date').value,services=selectedServices()
    const duration=services.reduce((a,s)=>a+Number(s.duration||0),0)
    const req=++slotsReq
    if(!date||!duration){box.replaceChildren();head.textContent='';hint.textContent=date?'Escolha o(s) serviço(s) pra ver os horários que cabem.':'Escolha a data.';return}
    hint.textContent='';head.textContent='Consultando…'
    const {data,error}=await sb.rpc('get_available_slots_excluding',{p_date:date,p_duration_minutes:duration,p_exclude_booking_id:$('booking-id').value||null})
    if(req!==slotsReq)return
    if(error){head.textContent='';hint.textContent='Não consegui consultar os horários agora.';console.error(error);return}
    renderAdminSlots((data||[]).map(r=>String(r.slot_time).slice(0,5)),duration)
    // v29.286.0: dia bloqueado diz por quê, em vez de só "nenhum horário livre".
    const full=(await blocksOn(date)).find(b=>b.all_day)
    if(full&&req===slotsReq){head.textContent='Dia bloqueado';hint.textContent=`Esse dia está bloqueado na agenda (${motivoBloqueio(full)}). Pra atender mesmo assim, libere o bloqueio na Agenda.`}
  }
  function renderAdminSlots(slots,duration){
    const box=$('booking-slots'),head=$('booking-slots-count'),hint=$('booking-slots-hint')
    box.replaceChildren()
    if(!slots.length){head.textContent='Nenhum horário livre';hint.textContent=`Nenhum horário livre comporta ${duration} min nessa data. Pra encaixar mesmo assim, digite o horário e marque "Permitir encaixe" lá embaixo.`;return}
    head.textContent=`${slots.length} horário${slots.length>1?'s':''} comporta${slots.length>1?'m':''} ${duration} min`
    slots.forEach(t=>{const b=document.createElement('button');b.type='button';b.className='agenda-slot';b.dataset.slot=t;b.innerHTML=`<strong>${t}</strong>`;b.onclick=()=>{$('booking-time').value=t;markSelectedSlot();saveDraft()};box.appendChild(b)})
    markSelectedSlot()
  }
  function markSelectedSlot(){const cur=$('booking-time')?.value;document.querySelectorAll('#booking-slots .agenda-slot').forEach(b=>b.classList.toggle('is-selected',b.dataset.slot===cur))}
  // Busca de cliente com dropdown próprio (nome + telefone), no lugar do <input list>+
  // <datalist> nativo — dois problemas reais: 1) o popup nativo do navegador "sequestra"
  // as setas do teclado pra navegar a lista em vez de mover o cursor no texto, impedindo
  // corrigir o que já foi digitado; 2) datalist só devolve o texto da opção escolhida, sem
  // metadado nenhum — com dois clientes de mesmo nome (ex.: "Carlos Rodrigues" duas vezes),
  // não tinha como saber qual foi escolhido, e fillKnownCustomer sempre pegava o primeiro
  // match por nome. Reaproveita o mesmo padrão/CSS já usado no Atendimento Balcão, mas
  // filtra em memória (lista de clientes já carregada) em vez de consultar o banco.
  function bindCustomerSearch(){
    const input=$('booking-name'),box=$('booking-customer-results');
    if(!input||!box)return;
    input.addEventListener('input',()=>{renderCustomerResults(input.value)});
    input.addEventListener('focus',()=>{if(box.innerHTML&&input.value.trim().length>=2)box.hidden=false});
    document.addEventListener('click',e=>{if(!e.target.closest('.balcao-customer-search'))box.hidden=true});
  }
  function renderCustomerResults(term){
    const box=$('booking-customer-results');
    if(!box)return;
    const q=normalizeSearch(term);
    if(q.length<2){box.hidden=true;box.innerHTML='';return}
    const matches=customers.filter(c=>normalizeSearch(c.name).includes(q)).slice(0,8);
    box.hidden=false;
    box.innerHTML=matches.length
      ?matches.map(c=>`<button type="button" data-pick-customer="${c.phone}"><strong>${esc(c.name)}</strong><small>${formatPhone(c.phone)}</small></button>`).join('')
      :'<div class="is-empty">Nenhum cliente encontrado — pode continuar digitando pra cadastrar um novo.</div>';
    box.querySelectorAll('[data-pick-customer]').forEach(btn=>btn.onclick=()=>{
      const c=customers.find(x=>x.phone===btn.dataset.pickCustomer);
      if(!c)return;
      $('booking-name').value=c.name;
      $('booking-phone').value=semTelefone(c.phone)?c.phone:formatPhone(c.phone);
      box.hidden=true;box.innerHTML='';
      saveDraft();
    });
  }
  // Rascunho salvo a cada mudança (sessionStorage) — caso real: Juliano preenchia data/hora
  // de um agendamento novo, navegava pra outra tela pra conferir algo e voltava, e o
  // formulário tinha voltado tudo pro padrão (hoje, 08:00), perdendo o que já tinha digitado.
  // Só ativo no fluxo normal de "novo agendamento" — remarcação/retorno já têm seu próprio
  // preenchimento e não devem ser sobrescritos por um rascunho velho.
  const DRAFT_KEY='bdj-agendamento-draft';
  function saveDraft(){
    if($('booking-id').value)return;
    sessionStorage.setItem(DRAFT_KEY,JSON.stringify({
      name:$('booking-name').value,
      phone:$('booking-phone').value,
      date:$('booking-date').value,
      time:$('booking-time').value,
      notes:$('booking-notes').value,
      services:selectedServices().map(s=>s.name),
    }));
  }
  function restoreDraft(){
    const raw=sessionStorage.getItem(DRAFT_KEY);
    if(!raw)return false;
    try{
      const d=JSON.parse(raw);
      fillForm({name:d.name,phone:d.phone,date:d.date,time:d.time,notes:d.notes,services:(d.services||[]).join(' + ')});
      return true;
    }catch{return false}
  }
  function bindDraftAutosave(){
    ['booking-name','booking-phone','booking-date','booking-time','booking-notes'].forEach(id=>$(id)?.addEventListener('input',saveDraft));
    $('booking-services')?.addEventListener('change',saveDraft);
  }

  function bindBookingServicePicker(){
    const box=$('booking-services');
    if(!box)return;
    const update=e=>{
      // v29.198.0 — regra das famílias nas caixinhas (1 corte + 1 barba; combo desmarca as partes;
      // pezinho já vem no corte). Fonte única em assets/js/service-rules.js, via admin-service-rules-v30.js.
      const clicked=e?.target?.matches?.('input[name="booking-service"]')?e.target:null;
      const rule=clicked?window.BDJ_SERVICE_RULES?.applyToPicker?.(box,clicked,i=>i.name==='booking-service'?i.value:''):null;
      const ruleMsg=box.querySelector('[data-service-rule-msg]');
      if(ruleMsg){ruleMsg.textContent=rule?.message||'';ruleMsg.hidden=!rule?.message}
      const chosen=selectedServices();
      let summary=$('booking-service-summary');
      if(!summary){
        summary=document.createElement('div');
        summary.id='booking-service-summary';
        summary.className='booking-service-summary';
        box.parentNode.insertBefore(summary,box.nextSibling);
      }
      if(!chosen.length){summary.innerHTML='<span>Nenhum serviço selecionado.</span>';return}
      const duration=chosen.reduce((a,s)=>a+Number(s.duration||0),0);
      const total=chosen.reduce((a,s)=>a+Number(s.price||0),0);
      summary.innerHTML=`<strong>${chosen.length} serviço${chosen.length>1?'s':''} selecionado${chosen.length>1?'s':''}</strong><span>${duration} min • ${money(total)}</span>`;
      summary.title=chosen.map(s=>s.name).join(' + ');
    };
    // v29.198.0 — renderAuth roda mais de uma vez (sessão inicial + evento de auth) e chamava
    // initBookingForm de novo: o innerHTML renova as caixinhas, mas o #booking-services é o mesmo
    // elemento e ganhava um segundo 'change' — a regra rodava duas vezes e a segunda apagava a
    // explicação. Liga uma vez só.
    if(!box.dataset.ruleBound){box.dataset.ruleBound='1';box.addEventListener('change',update)}
    // v29.267.0 — contador − n + no serviço marcado (mesmo serviço mais de uma vez: pai + 2 filhos).
    window.BDJ_LISTA.ligarQuantidade(box,i=>i.name==='booking-service',()=>{update();saveDraft()})
    // v29.244.0 — o botão é um <label> nativo com o checkbox dentro: o clique já alterna e dispara
    // 'change' sozinho, sem o handler de clique que a caixinha antiga precisava.
    box.classList.add('catalogo-lista');
    update();
  }

  // v29.244.0 — mesma lista do site (admin-catalogo-lista-v30.js + css/07-catalogo-lista.css).
  function renderServicePicker(){return window.BDJ_LISTA.html(catalog,{name:'booking-service',quantidade:true})+'<small class="field-help" data-service-rule-msg hidden></small>'}
  // Casa o cliente pela chave canonica do telefone (ultimos 8 digitos) e nao
  // pelos digitos exatos: assim 11 9xxxx, 55 11 9xxxx e variacoes de formato
  // caem no mesmo cadastro em vez de virar duas fichas do mesmo cliente.
  function fillKnownCustomer(){
    const digitado=$('booking-name').value.trim(),n=digitado.toLowerCase(),
      chave=phoneKeyDb($('booking-phone').value),
      porTelefone=chave?customers.find(x=>phoneKeyDb(x.phone)===chave):null,
      porNome=porTelefone?null:(n?customers.find(x=>x.name.toLowerCase()===n):null);
    if(porTelefone){
      const divergente=Boolean(digitado)&&porTelefone.name.toLowerCase()!==n;
      $('booking-name').value=porTelefone.name;$('booking-phone').value=porTelefone.phone;
      avisoTelefoneRepetido(divergente?porTelefone.name:null);return
    }
    avisoTelefoneRepetido(null);
    // Match so pelo nome: completa o telefone apenas enquanto ele ainda nao
    // comecou a digitar outro numero, para nao atropelar o que esta digitando.
    if(porNome&&phoneDigits($('booking-phone').value).length<3){$('booking-name').value=porNome.name;$('booking-phone').value=porNome.phone}
  }
  function avisoTelefoneRepetido(nomeSalvo){const el=$('booking-phone-warning');if(!el)return;if(!nomeSalvo){el.hidden=true;el.textContent='';return}el.textContent='Esse WhatsApp já está cadastrado como '+nomeSalvo+'. Usei o nome do cadastro para não criar uma segunda ficha do mesmo cliente. Se for mesmo outra pessoa, confira o número.';el.hidden=false}
  // v29.267.0 — cada serviço marcado entra tantas vezes quanto o contador (nome repetido no agendamento).
  function selectedServices(){return window.BDJ_LISTA.expandir(document.querySelectorAll('input[name="booking-service"]:checked'),i=>catalog.find(s=>s.name===i.value))}
  function selectServicesByNames(text=''){const qtd=window.BDJ_LISTA.contar(window.BDJ_LISTA.separar(text,catalog.map(s=>s.name)));document.querySelectorAll('input[name="booking-service"]').forEach(i=>{const s=catalog.find(x=>x.name===i.value);i.checked=!!s&&qtd.has(s.name);i.dispatchEvent(new Event('change',{bubbles:true}));if(i.checked)window.BDJ_LISTA.setQtd(i,qtd.get(s.name))})}
  function prefillReturnStorage(x){if(!x)return;const d=new Date(x.booking_date+'T12:00:00');d.setDate(d.getDate()+15);sessionStorage.setItem('bdj-prefill-booking',JSON.stringify({name:x.customer_name,phone:x.customer_phone,date:isoLocal(d),time:x.start_time.slice(0,5),services:x.service_name,notes:'Retorno'}))}
  // v29.332.0 — o renderAuth roda duas vezes (29.198.0) e o initBookingForm junto: a 1ª passada usava o pré-preenchimento
  // (o "Encaixar" da Agenda, o "Novo retorno") e o apagava; a 2ª zerava a hora e não achava nada. O preenchido vira
  // rascunho na hora, e a 2ª passada o recupera pelo restoreDraft.
  function loadPrefillForm(){const raw=sessionStorage.getItem('bdj-prefill-booking'),cRaw=sessionStorage.getItem('bdj-prefill-customer');if(raw){const x=JSON.parse(raw);fillForm(x);sessionStorage.removeItem('bdj-prefill-booking');saveDraft()}else if(cRaw){const c=JSON.parse(cRaw);fillForm({name:c.name,phone:c.phone,date:isoLocal(new Date()),time:'08:00',services:c.lastServices,notes:'Retorno'});sessionStorage.removeItem('bdj-prefill-customer');saveDraft()}else restoreDraft()}
  function fillForm(x){$('booking-name').value=x.name||'';$('booking-phone').value=x.phone||'';$('booking-date').value=x.date||isoLocal(new Date());$('booking-time').value=x.time||'';$('booking-notes').value=x.notes||'';selectServicesByNames(x.services||'')}
  async function loadRescheduleForm(){const id=sessionStorage.getItem('bdj-reschedule-id');if(!id)return;const x=allBookings.find(r=>r.id===id);if(!x)return;$('booking-id').value=x.id;setText('booking-page-title','Remarcar agendamento');setText('booking-save-label','Salvar remarcação');fillForm({name:x.customer_name,phone:x.customer_phone,date:x.booking_date,time:x.start_time.slice(0,5),services:x.service_name,notes:x.notes||''});$('booking-name').disabled=true;$('booking-phone').disabled=true;$('booking-phone-sem').disabled=true}
  async function saveBooking(){const services=selectedServices(),msg=$('booking-message');if(!$('booking-name').value.trim()||!services.length){msg.textContent='Informe cliente e ao menos um serviço.';return}if(!$('booking-id').value){const pf=BDJ_SEM_TEL.problema('booking-phone');if(pf){msg.textContent=pf;$('booking-phone').focus();return}}if(!$('booking-time').value){msg.textContent='Escolha o horário: toque num dos horários que cabem ou digite no campo.';$('booking-time').focus();return}const base={p_booking_date:$('booking-date').value,p_start_time:$('booking-time').value,p_service_name:services.map(s=>s.name).join(' + '),p_service_price:services.reduce((a,s)=>a+s.price,0),p_duration_minutes:services.reduce((a,s)=>a+s.duration,0),p_notes:$('booking-notes').value||null,p_allow_outside_hours:Boolean($('booking-allow-outside-hours')?.checked),p_allow_overlap:Boolean($('booking-allow-overlap')?.checked)};if(base.p_allow_overlap){const aviso=encaixeAviso(base.p_booking_date,base.p_start_time,base.p_duration_minutes,$('booking-id').value||null);if(aviso&&!await BDJ_UX.confirm(aviso)){msg.textContent='Encaixe não salvo.';return}}msg.textContent='Salvando...';let error;if($('booking-id').value)({error}=await sb.rpc('admin_reschedule_booking',{p_booking_id:$('booking-id').value,...base}));else{let fone;try{fone=await BDJ_SEM_TEL.resolver(sb,'booking-phone')}catch(e){msg.textContent=e.message;return}({error}=await sb.rpc('admin_create_booking',{p_customer_name:$('booking-name').value.trim(),p_customer_phone:fone,...base}))}if(error){msg.textContent=friendlyDb(error.message);return}sessionStorage.removeItem(DRAFT_KEY);msg.textContent=$('booking-id').value?'Agendamento remarcado.':'Agendamento criado.';setTimeout(()=>location.href=`admin-agenda.html?data=${$('booking-date').value}`,700)}
