// v29.442.0 — cliente sem telefone (Juliano, 26/12/2026, caso Sr. Aurélio). Põe a caixa "Cliente sem telefone" embaixo do
// campo de WhatsApp do Balcão e do Novo agendamento. Marcada, o banco cria uma ficha com código interno (009…) no lugar
// do número: histórico normal e nenhuma mensagem. As telas continuam lendo e escrevendo o .value do campo; com um código
// interno, a caixa se marca sozinha. O número entra depois em Clientes > Editar.
(function(){
  const digitos=s=>String(s||'').replace(/\D/g,'');
  const interno=s=>/^(55)?0090\d{7}$/.test(digitos(s));
  // (11) 99999-9999, 11 11111-1111, 11 98765-4321/12345678: número de enfeite
  const inventado=s=>{const d=digitos(s).replace(/^55(?=\d{10,11}$)/,'').slice(2);return d.length>=8&&(/^9?(\d)\1{7}$/.test(d)||/12345678$/.test(d))};
  const nativo=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value');
  const montados={};
  function montar(foneId,nomeId){
    const el=document.getElementById(foneId);if(!el||montados[foneId])return;
    const label=el.closest('label'),bloco=document.createElement('div'),caixa=document.createElement('label');
    bloco.className='sem-telefone-bloco';caixa.className='sem-telefone-caixa';
    caixa.innerHTML=`<input type="checkbox" id="${foneId}-sem"><span>Cliente sem telefone</span>`;
    const dica=document.createElement('small');dica.className='field-help';dica.hidden=true;dica.textContent='Fica no histórico normalmente e não recebe nenhuma mensagem. Se um dia ele passar o número, é só editar em Clientes.';
    label.replaceWith(bloco);bloco.append(label,caixa,dica);
    const chk=caixa.querySelector('input'),holder=el.placeholder,m=montados[foneId]={codigo:'',chk,nomeId};
    const pintar=()=>{el.readOnly=chk.checked;el.placeholder=chk.checked?'Sem telefone':holder;dica.hidden=!chk.checked;bloco.classList.toggle('is-marcado',chk.checked)};
    Object.defineProperty(el,'value',{configurable:true,
      get(){return chk.checked?m.codigo:nativo.get.call(el)},
      set(v){if(interno(v)){m.codigo=digitos(v);chk.checked=true;nativo.set.call(el,'')}else{m.codigo='';chk.checked=false;nativo.set.call(el,v)}pintar()}});
    chk.addEventListener('change',()=>{m.codigo='';nativo.set.call(el,'');pintar();el.removeAttribute('aria-invalid');if(!chk.checked)el.focus()});
    // Trocou o nome depois de escolher alguém: não gruda o atendimento na ficha do anterior.
    document.getElementById(nomeId)?.addEventListener('input',()=>{m.codigo=''});
  }
  // Motivo para não aceitar o campo, ou '' se está certo.
  function problema(foneId){
    const m=montados[foneId],v=document.getElementById(foneId).value;
    if(m?.chk.checked)return '';
    if(digitos(v).length<10)return 'Informe o WhatsApp com DDD ou marque "Cliente sem telefone".';
    if(inventado(v))return 'Esse número parece inventado. Se ele não tem telefone, marque "Cliente sem telefone".';
    return '';
  }
  // Número a gravar. Cria (ou reaproveita) a ficha sem telefone; null = desistiu.
  async function resolver(sb,foneId){
    const m=montados[foneId],el=document.getElementById(foneId);
    if(!m?.chk.checked||m.codigo)return el.value;
    const nome=document.getElementById(m.nomeId).value.trim();
    const pedir=async novo=>{const {data,error}=await sb.rpc('admin_cliente_sem_telefone',{p_name:nome,p_novo:novo});if(error)throw new Error(error.message);return Array.isArray(data)?data[0]:data};
    let r=await pedir(false);
    if(r?.ja_existia){
      const visita=r.ultima_visita?`, última visita em ${r.ultima_visita.split('-').reverse().join('/')}`:'';
      const mesmo=await BDJ_UX.confirm(`Já existe ${r.name} sem telefone no cadastro${visita}. É a mesma pessoa?`,{ok:'Sim, é ele',cancel:'Não, é outro'});
      if(!mesmo)r=await pedir(true);
    }
    if(!r?.phone)throw new Error('Não consegui criar a ficha sem telefone. Tente de novo.');
    el.value=r.phone;return r.phone;
  }
  window.BDJ_SEM_TEL={interno,inventado,montar,problema,resolver,marcado:id=>Boolean(montados[id]?.chk.checked)};
})();
