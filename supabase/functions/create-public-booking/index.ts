import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { normalizeServiceSet, splitServiceNames } from '../_shared/service-rules.ts'

const corsHeaders={
  'Access-Control-Allow-Origin':'*',
  'Access-Control-Allow-Headers':'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods':'POST, OPTIONS',
  'Content-Type':'application/json; charset=utf-8'
}
const json=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers:corsHeaders})
const hash=async(value:string)=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value)))).map(b=>b.toString(16).padStart(2,'0')).join('')
const token=()=>Array.from(crypto.getRandomValues(new Uint8Array(24))).map(b=>b.toString(16).padStart(2,'0')).join('')
const code=()=>`BJ-${new Date().toISOString().slice(2,10).replace(/-/g,'')}-${Math.random().toString(36).slice(2,7).toUpperCase()}`

Deno.serve(async(req:Request)=>{
  if(req.method==='OPTIONS')return new Response('ok',{headers:corsHeaders})
  if(req.method!=='POST')return json({error:'Método não permitido.'},405)

  try{
    const body=await req.json()
    // v29.307.0 — rastro anti-trote (Juliano, 24/10/2026: "pode vir da mesma pessoa com dados diferentes
    // porém mesmo IP"). IP e navegador de toda tentativa, criada ou barrada, vão pra booking_trail (90 dias,
    // descrito na política de privacidade). O banco (trote_alerta) compara com faltas, bloqueados e
    // tentativas barradas. Nunca derruba nem bloqueia o agendamento: IP de celular é compartilhado.
    const ipCliente=String(req.headers.get('x-real-ip')||req.headers.get('cf-connecting-ip')||String(req.headers.get('x-forwarded-for')||'').split(',')[0]||'').trim().slice(0,64)
    const navegador=String(req.headers.get('user-agent')||'').slice(0,400)
    const rastrearBarrado=async(resultado:'bloqueado'|'numero_inventado')=>{
      try{
        const a=createClient(Deno.env.get('SUPABASE_URL')!,Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)
        const {error}=await a.from('booking_trail').insert({ip:ipCliente||null,user_agent:navegador||null,resultado,nome:String(body?.customer_name||'').slice(0,120),telefone:String(body?.customer_phone||'').replace(/\D/g,'').slice(0,20),email:String(body?.customer_email||'').trim().toLowerCase().slice(0,120)||null})
        if(error)console.error('[create-public-booking] rastro barrado',error)
      }catch(e){console.error('[create-public-booking] rastro barrado exception',e)}
    }
    const required=['customer_name','customer_phone','service_name','service_price','duration_minutes','booking_date','start_time']
    for(const key of required){
      if(body?.[key]===undefined||body?.[key]===null||body?.[key]===''){
        return json({error:`Campo obrigatório ausente: ${key}`},400)
      }
    }

    // v29.301.0 — caso Douglas (21/10/2026): (11) 9581-1438, celular sem um dígito. O navegador já barra
    // (agenda-v15.js); aqui pega cache velho do site. Dez dígitos com 6-9 depois do DDD não é fixo.
    {
     const tel=String(body.customer_phone).replace(/\D/g,'').replace(/^55(?=\d{10,11}$)/,'')
     if(tel.length===10&&/[6-9]/.test(tel[2]))return json({error:'Faltou um dígito no WhatsApp: o celular tem 9 números depois do DDD, ex.: (11) 91234-5678.'},400)
     // v29.306.0 — anti-trote (caso Miguel, 24/10/2026: (11) 99999-9966, barba de R$ 50 guardada 8 dias e
     // ninguém veio). Sete ou mais dígitos iguais depois do DDD, ou os oito últimos em sequência. Mesma regra
     // do agenda-v15.js (numeroInventado).
     const loc=tel.slice(2),cont:Record<string,number>={}
     for(const c of loc)cont[c]=(cont[c]||0)+1
     const fim=loc.slice(-8)
     if(loc.length>=8&&(Math.max(...Object.values(cont))>=7||'0123456789'.includes(fim)||'9876543210'.includes(fim))){await rastrearBarrado('numero_inventado');return json({error:'Confira o número: é pelo seu WhatsApp que a gente confirma o horário.'},400)}
    }
    // v29.302.0 — caso Marcio (convite de 22/10 saiu "Oi, Marciopaulavicius@hotmail."): o e-mail
    // digitado no campo do nome virava o nome do cadastro e de toda mensagem automática.
    if(String(body.customer_name||'').includes('@'))return json({error:'Aqui vai o seu nome. O e-mail tem campo próprio, logo abaixo.'},400)

    const url=Deno.env.get('SUPABASE_URL')!
    const service=Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
    const pushSecret=Deno.env.get('PUSH_WEBHOOK_SECRET')
    const emailSecret=Deno.env.get('EMAIL_WEBHOOK_SECRET')
    const admin=createClient(url,service)

    // v29.62.0 — rede de segurança da regra das famílias (1 corte + 1 barba por atendimento;
    // ver supabase/functions/_shared/service-rules.ts). O carrinho e a etapa de horário já
    // impedem no navegador; aqui pega cache velho, aba antiga ou chamada direta. Caso real:
    // Augusto Monteiro (22/08/2026) chegou com "Corte + Barboterapia + Barba Express".
    // Se a lista de serviços não carregar, não bloqueia (melhor um agendamento estranho do
    // que nenhum) — a JuIA e o admin enxergam e corrigem na cadeira.
    // v29.274.3 — caso João Vitor (02/10/2026): "Corte de cabelo" chegou com 30 min (o catálogo diz 45) e a
    // agenda deixou o próximo cliente às 17:30, em cima do corte. A duração era calculada no navegador e
    // aceita como veio: a página de Produtos usa 30 quando não consegue ler o texto do tempo, e página
    // velha em cache manda o que tinha. A duração agora vem do catálogo do banco (soma de cada serviço);
    // o número do navegador só vale se for MAIOR (nunca encurta) ou se algum serviço não for reconhecido.
    let duracaoFinal=Number(body.duration_minutes)
    try{
      const {data:svc}=await admin.from('services').select('name,duration_minutes').eq('active',true)
      const known=(svc||[]).map((s:any)=>String(s.name))
      if(known.length){
        const partes=splitServiceNames(String(body.service_name),known)
        const check=normalizeServiceSet(partes)
        const r=check.removed.find((x:any)=>x.name!==x.keptBy)
        if(r)return json({error:`«${r.keptBy}» e «${r.name}» não entram no mesmo horário: a Barboterapia já inclui a barba e todo corte já inclui o acabamento. Vale 1 serviço de corte e 1 de barba por atendimento (exceção: corte adulto + corte infantil). Ajuste a lista e tente de novo.`},400)
        const durDe=(n:string)=>Number((svc||[]).find((s:any)=>String(s.name)===n)?.duration_minutes||0)
        const nomes=partes.map((p:any)=>typeof p==='string'?p:String(p?.name||''))
        const doCatalogo=nomes.reduce((a:number,n:string)=>a+durDe(n),0)
        if(doCatalogo>0&&doCatalogo>duracaoFinal){
          console.log('[create-public-booking] duração corrigida pelo catálogo',JSON.stringify({servico:body.service_name,navegador:body.duration_minutes,catalogo:doCatalogo}))
          duracaoFinal=doCatalogo
        }
      }
    }catch(ruleError){console.error('[create-public-booking] service rule',ruleError)}

    const {data:id,error:createError}=await admin.rpc('create_public_booking_v15',{
      p_customer_name:String(body.customer_name).trim(),
      p_customer_phone:String(body.customer_phone).replace(/\D/g,''),
      p_customer_email:body.customer_email?String(body.customer_email).trim().toLowerCase():null,
      p_service_name:String(body.service_name),
      p_service_price:Number(body.service_price),
      p_duration_minutes:duracaoFinal,
      p_booking_date:String(body.booking_date),
      p_start_time:String(body.start_time),
      p_notes:body.notes?String(body.notes).trim():null,
      p_selected_products:Array.isArray(body.selected_products)?body.selected_products:[]
    })
    // v29.52.0 — cliente bloqueado por furo repetido (trigger bookings_block_guard):
    // mensagem neutra, sem expor o bloqueio; encaixe só na conversa com o Juliano.
    if(createError&&String(createError.message||'').includes('cliente_bloqueado')){await rastrearBarrado('bloqueado');return json({error:'Não foi possível concluir o agendamento online para este horário. Fale com a gente pelo WhatsApp que encontramos juntos um horário pra você.'},400)}
    // v29.436.0 — cliente que o Juliano não quer mais atender (blocked_customers.agenda_cheia): ouve só que a
    // agenda está cheia. Vai com status 200 porque a tela só mostra o texto de respostas 200 com "indisponível".
    if(createError&&String(createError.message||'').includes('agenda_cheia'))return json({ok:false,error:'Horário indisponível: a agenda está cheia no momento.'})
    if(createError)return json({error:createError.message},400)

    const managementToken=token()
    const tokenHash=await hash(managementToken)
    let bookingCode=''
    let record:any=null
    let lastError:any=null

    for(let attempt=0;attempt<5;attempt++){
      bookingCode=code()
      const {data,error}=await admin.rpc('attach_booking_management_v25',{
        p_booking_id:id,
        p_booking_code:bookingCode,
        p_management_token_hash:tokenHash
      })
      if(!error&&data){record=data;break}
      lastError=error
      console.error('[create-public-booking] attach attempt',attempt+1,error)
      if(!String(error?.message||'').toLowerCase().includes('duplicate'))break
    }

    if(!record){
      console.error('[create-public-booking] management link not persisted',lastError)
      return json({error:'O agendamento foi criado, mas não foi possível gerar o link de gerenciamento. Entre em contato com a Barbearia do Ju.',booking_id:id},500)
    }

    const {error:actionError}=await admin.from('booking_customer_actions').insert({booking_id:id,action:'created_link'})
    if(actionError)console.error('[create-public-booking] action log',actionError)

    // Coleta opcional da data de nascimento para a mensagem de aniversário.
    const birthDate=String(body.birth_date||'').trim()
    if(/^\d{4}-\d{2}-\d{2}$/.test(birthDate)){
      try{
        await admin.rpc('upsert_customer_birthday',{p_phone:String(body.customer_phone).replace(/\D/g,''),p_name:String(body.customer_name).trim(),p_birth_date:birthDate})
      }catch(birthError){console.error('[create-public-booking] birthday',birthError)}
    }

    // v29.209.0 — programa de indicação: quem chega por /agendar/?indicacao=CODIGO traz o código
    // até aqui. register_referral confere (código existe, não é autoindicação, a pessoa nunca foi
    // atendida, não foi indicada antes) e cria o benefício do indicado. Nunca derruba o agendamento.
    let referral=''
    const referralCode=String(body.referral_code||'').trim().toUpperCase()
    if(/^[A-Z0-9]{4,10}$/.test(referralCode)){
      try{
        const {data:ref,error:refError}=await admin.rpc('register_referral',{p_booking_id:id,p_code:referralCode})
        if(refError)console.error('[create-public-booking] indicacao',refError)
        referral=String(ref||'')
      }catch(refErr){console.error('[create-public-booking] indicacao exception',refErr)}
    }

    // v29.237.0 — clique do Google Ads (gclid/wbraid/gbraid) que o site guardou quando a pessoa chegou pelo
    // anúncio. Vai pra booking_ad_clicks e, quando o atendimento é CONCLUÍDO, sai no CSV de conversões
    // offline (view google_ads_offline_conversions). Cada tipo no seu campo: wbraid no campo de gclid faz o
    // Google descartar a linha. Nunca derruba o agendamento.
    try{
      const click=body.click_id&&typeof body.click_id==='object'?body.click_id:null
      const tipo=['gclid','wbraid','gbraid'].includes(String(click?.k))?String(click.k):'gclid'
      const valor=String(click?.v||'').trim()
      if(/^[A-Za-z0-9_\-.~]{10,512}$/.test(valor)){
        const t=Number(click?.t)
        const clickedAt=Number.isFinite(t)&&t>Date.now()-91*864e5&&t<=Date.now()+6e5?new Date(t).toISOString():null
        const {error:clickError}=await admin.from('booking_ad_clicks').insert({booking_id:id,[tipo]:valor,clicked_at:clickedAt})
        if(clickError)console.error('[create-public-booking] clique do anuncio',clickError)
      }
    }catch(clickErr){console.error('[create-public-booking] clique do anuncio exception',clickErr)}

    // v29.307.0 — rastro anti-trote: grava IP/navegador e, se bater com falta, bloqueado ou tentativa
    // barrada de OUTRO telefone, marca o agendamento (o cartão do painel mostra) e avisa o Juliano.
    try{
      const {data:alerta}=await admin.rpc('trote_alerta',{p_ip:ipCliente||null,p_user_agent:navegador||null,p_phone:String(body.customer_phone)})
      const {error:trailError}=await admin.from('booking_trail').insert({booking_id:id,ip:ipCliente||null,user_agent:navegador||null,resultado:'criado'})
      if(trailError)console.error('[create-public-booking] rastro',trailError)
      if(alerta){
        await admin.from('bookings').update({alerta_trote:String(alerta)}).eq('id',id)
        if(pushSecret)await fetch(`${url}/functions/v1/send-push`,{method:'POST',headers:{'Content-Type':'application/json','x-webhook-secret':pushSecret},body:JSON.stringify({custom:{title:'Possível trote no agendamento',body:`${String(body.customer_name).trim().slice(0,40)} · ${String(body.booking_date).split('-').reverse().join('/')} ${String(body.start_time).slice(0,5)}. ${String(alerta)}`,url:'/admin-agenda.html?app=1',tag:`trote-${id}`}})}).catch((e)=>console.error('[create-public-booking] push trote',e))
      }
    }catch(trailErr){console.error('[create-public-booking] rastro exception',trailErr)}

    // v29.240.0 — sinal de 50% depois de dois cancelamentos em cima da hora (regra do Juliano, 26/09/2026).
    // O banco decide (sinal_cancelamentos_ativo). Igual ao da JuIA: o horário fica reservado, o sinal vai
    // pro agendamento com prazo de 1 h (o prepay-deadline libera se não cair), e as instruções saem na
    // confirmação do WhatsApp (booking-email) e na tela. Nunca derruba o agendamento.
    let sinal=0,sinalFixo=false
    try{
      const {data:ativo}=await admin.rpc('sinal_cancelamentos_ativo',{p_phone:String(body.customer_phone)})
      if(ativo===true){
        // v29.381.0 — sinal fixo por decisão do Juliano: outro texto (sem "dois cancelamentos").
        try{const {data:sf}=await admin.rpc('sinal_fixo_ativo',{p_phone:String(body.customer_phone)});sinalFixo=sf===true}catch(_e){}
        const {data:clube}=await admin.from('bookings').select('club_subscription_id').eq('id',id).maybeSingle()
        if(!clube?.club_subscription_id){
          sinal=Math.round(Number(body.service_price||0)*0.5*100)/100
          if(sinal>0){
            const prazo=new Date(Date.now()+60*60*1000).toISOString()
            await admin.from('bookings').update({prepay_key:'picpay',prepay_amount:sinal,prepay_deadline_at:prazo,updated_at:new Date().toISOString()}).eq('id',id).is('prepay_confirmed_at',null)
            if(pushSecret)await fetch(`${url}/functions/v1/send-push`,{method:'POST',headers:{'Content-Type':'application/json','x-webhook-secret':pushSecret},body:JSON.stringify({custom:{title:`Pedi sinal de ${sinal.toLocaleString('pt-BR',{style:'currency',currency:'BRL'})} (${sinalFixo?'sinal fixo, decisão sua':'2 cancelamentos em cima da hora'})`,body:`${String(body.customer_name).trim()} agendou pelo site ${String(body.booking_date).split('-').reverse().join('/')} às ${String(body.start_time).slice(0,5)}. Sem Pix em 1h, o horário é liberado sozinho. Para dispensar este cliente da regra: CRM, card dele.`,url:'/admin-agenda.html?app=1',tag:`sinal-${id}`}})}).catch(()=>{})
          }
        }
      }
    }catch(sinalErr){console.error('[create-public-booking] sinal',sinalErr)}

    let push={sent:0,failed:0}
    if(pushSecret){
      try{
        const response=await fetch(`${url}/functions/v1/send-push`,{
          method:'POST',
          headers:{'Content-Type':'application/json','x-webhook-secret':pushSecret},
          body:JSON.stringify({record})
        })
        const result=await response.json().catch(()=>({}))
        push={sent:Number(result.sent||0),failed:Number(result.failed||0)}
        if(!response.ok)console.error('[create-public-booking] push',response.status,result)
      }catch(error){console.error('[create-public-booking] push exception',error)}
    }

    let email={requested:false,ok:false}
    if(emailSecret){
      email.requested=true
      try{
        const response=await fetch(`${url}/functions/v1/booking-email`,{
          method:'POST',
          headers:{'Content-Type':'application/json','x-webhook-secret':emailSecret},
          body:JSON.stringify({booking_id:id,event_type:'booking_confirmed',management_token:managementToken})
        })
        email.ok=response.ok
        if(!response.ok)console.error('[create-public-booking] email',response.status,await response.text())
      }catch(error){console.error('[create-public-booking] email exception',error)}
    }

    return json({
      ok:true,
      id,
      record,
      push,
      email,
      booking_code:record.booking_code,
      management_token:managementToken,
      referral,
      sinal,
      sinal_fixo:sinalFixo,
      manage_url:`/meu-agendamento.html?code=${encodeURIComponent(record.booking_code)}&token=${encodeURIComponent(managementToken)}`
    })
  }catch(error){
    console.error('[create-public-booking]',error)
    return json({error:'Não foi possível concluir o agendamento.'},500)
  }
})
