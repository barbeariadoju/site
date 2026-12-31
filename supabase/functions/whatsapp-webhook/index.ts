import '../_shared/sem-contato.ts' // v29.317.0: nunca contatar (no_contact_at)
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { semEmoji } from '../_shared/sem-emoji.ts'
import { primeiroNome } from '../_shared/comprovante.ts'
import { telefoneCanonicoWhatsapp } from '../_shared/telefone-whatsapp.ts'
import { contatoParaTexto } from '../_shared/cancelar-terceiro.ts'
import { ehCodigoInterno, telefoneJuntoDoCodigo, gemeaComTelefone } from '../_shared/codigo-interno.ts'
import { diasPedidos, pediuLembrete, dataDoLembrete } from '../_shared/adiar-convite.ts'
import { mensagemPrazo, diasDaOpcao, linhaValor, somarDiasIso, retornoTipicoDias, mensagemServicoConvite, servicoDaResposta, recusaDoConvite, aceiteTrazDiaOuHora, pedeOutroDiaSemDizer, PERGUNTA_OUTRO_DIA } from '../_shared/convite-retorno.ts'
import { noticiaDificil, respostaSolidaria } from '../_shared/leitura-cliente.ts'
import { pesquisaEhMaisRecente } from '../_shared/pergunta-mais-recente.ts'
import { localizacaoNoSilencio } from '../_shared/localizacao.ts'
// v29.193.0 — terça, quarta e quinta (dias fracos): retorno sugerido na saída e prioridade na oferta.
import { candidatosRetorno, horarioMaisProximo, diaDaSemana, diasFracosPrimeiro } from '../_shared/dias-fracos.ts'
// v29.195.1 — resposta ao pedido de confirmação de presença (caso Sr. Magno): número na frente
// decide; negação sobre serviço não cancela; serviço tirado na mesma frase é ajustado na reserva.
import { soCumprimento } from '../_shared/leitura-cliente.ts'
import { duvidaDeMudanca, lerRespostaConfirmacao, servicosNegados } from '../_shared/confirmacao-presenca.ts'

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json; charset=utf-8' } })

const requiredSecret = (name: string) => {
  const value = Deno.env.get(name)?.trim()
  if (!value) throw new Error(`Secret ausente: ${name}`)
  return value
}

const fetchWithTimeout = async (url: string | URL, init: RequestInit, timeoutMs = 15000) => {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), timeoutMs)
  try {
    return await fetch(url, { ...init, signal: controller.signal })
  } finally {
    clearTimeout(timeout)
  }
}

const normalize = (s = '') => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
const formatDateBR = (value: any) => {
  const iso = String(value || '').slice(0, 10)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return ''
  const [y, m, d] = iso.split('-')
  return `${d}/${m}/${y}`
}

// Saudação pelo horário de Brasília — mesmo cálculo do ju-ia-site, duplicado aqui (funções
// não compartilham módulo neste projeto) só pro caso de fallback de áudio não transcrito.
const greetingNow = () => {
  const hour = Number(new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', hour: '2-digit', hour12: false }).format(new Date()))
  return hour < 12 ? 'Bom dia' : hour < 18 ? 'Boa tarde' : 'Boa noite'
}

// v28.38.0 (item 6): meia-noite de hoje em Brasília, usada como início da janela de
// histórico enviada ao modelo (ver HISTORY_LIMIT/recentMessages abaixo) — "o dia
// inteiro", não um número fixo de horas pra trás.
const startOfTodaySP = () => {
  const todayISO = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
  return new Date(`${todayISO}T00:00:00-03:00`).toISOString()
}

// Cliente manda áudio (mensagem de voz) em vez de texto — sem isso, a JuIA ficava em
// silêncio total (bug real relatado pelo Juliano). Baixa o áudio via Evolution API
// (getBase64FromMediaMessage, que já devolve descriptografado) e transcreve com o Whisper
// da OpenAI (mesma chave já usada pela JuIA em ju-ia-site). Falha graciosamente (string
// vazia) em qualquer etapa — quem chama decide o fallback educado pro cliente.
const transcribeAudioMessage = async (
  key: unknown,
  evolutionApiUrl: string,
  evolutionApiKey: string,
  evolutionInstance: string,
): Promise<string> => {
  try {
    const mediaResponse = await fetchWithTimeout(`${evolutionApiUrl}/chat/getBase64FromMediaMessage/${evolutionInstance}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', apikey: evolutionApiKey },
      body: JSON.stringify({ message: { key } }),
    }, 20000)
    if (!mediaResponse.ok) return ''
    const mediaData = await mediaResponse.json().catch(() => ({}))
    const base64 = String(mediaData?.base64 || '')
    if (!base64) return ''

    const openaiKey = Deno.env.get('OPENAI_API_KEY')?.trim()
    if (!openaiKey) return ''

    const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))
    const form = new FormData()
    form.append('file', new Blob([bytes], { type: 'audio/ogg' }), 'audio.ogg')
    form.append('model', 'whisper-1')
    // v29.62.2 (caso Marcelo, 21/08/2026): sem o idioma fixo, o Whisper "ouviu" lituano num
    // áudio em português ("Paldys visi, azuiti mėjim."). Travado em pt.
    form.append('language', 'pt')

    const transcriptionResponse = await fetchWithTimeout('https://api.openai.com/v1/audio/transcriptions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${openaiKey}` },
      body: form,
    }, 30000)
    if (!transcriptionResponse.ok) return ''
    const transcriptionData = await transcriptionResponse.json().catch(() => ({}))
    return String(transcriptionData?.text || '').trim()
  } catch (error) {
    console.error('[whatsapp-webhook] transcribe_audio', error instanceof Error ? error.message : error)
    return ''
  }
}

// v28.35.0: cliente manda uma FOTO de referência (corte, barba, cor) em vez de descrever
// com palavras — antes disso a JuIA ficava em silêncio total (pior que "recusa
// educadamente": nem chegava a responder, porque a legenda da imagem [imageMessage.caption]
// nunca era lida e a mensagem caía direto no skip de "mídia sem texto"). Baixa a imagem via
// Evolution API (mesmo endpoint getBase64FromMediaMessage já usado pro áudio) e manda pro
// modelo com visão (mesmo gpt-5.6-luna da JuIA, Responses API aceita input multimodal).
// Se a imagem não mostrar claramente um corte/barba/coloração, o modelo devolve o token
// NAO_RELACIONADO e a função responde educadamente sem inventar nada. Se a análise falhar
// por qualquer motivo, cai num fallback educado (mesmo padrão do áudio) em vez de silêncio.
const describeReferenceImage = async (
  key: unknown,
  mimetype: string | undefined,
  evolutionApiUrl: string,
  evolutionApiKey: string,
  evolutionInstance: string,
): Promise<string> => {
  try {
    const mediaResponse = await fetchWithTimeout(`${evolutionApiUrl}/chat/getBase64FromMediaMessage/${evolutionInstance}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', apikey: evolutionApiKey },
      body: JSON.stringify({ message: { key } }),
    }, 20000)
    if (!mediaResponse.ok) return ''
    const mediaData = await mediaResponse.json().catch(() => ({}))
    const base64 = String(mediaData?.base64 || '')
    if (!base64) return ''

    const openaiKey = Deno.env.get('OPENAI_API_KEY')?.trim()
    if (!openaiKey) return ''

    // v29.122.0 — o analisador agora reconhece COMPROVANTE DE PAGAMENTO, não só corte.
    // Caso Israel Paula (02/09/2026): às 19h45 a JuIA mandou o comprovante do atendimento
    // (R$ 95,00) e às 19h50 ele respondeu PAGANDO — print do Pix, mesmo valor. A JuIA
    // respondeu "não consegui identificar nela um corte, barba ou coloração", porque a
    // detecção de comprovante era por METADADO (nome do arquivo, legenda, ou a chave Pix ter
    // saído nos últimos 60 min) e nenhum dos três existia: ele já tinha a chave e mandou a
    // imagem sem legenda. Um comprovante de Pix é visualmente inconfundível — quem tem que
    // reconhecer isso é quem olha a imagem, não o nome do arquivo.
    const visionPrompt = 'Você ajuda uma barbearia a entender imagens enviadas por clientes no WhatsApp. Primeiro classifique a imagem. (1) Se for um COMPROVANTE ou RECIBO DE PAGAMENTO (Pix, transferência, TED, cartão, print de aplicativo de banco, com valor pago, nome do pagador ou do recebedor), responda SOMENTE "COMPROVANTE_PAGAMENTO" seguido do valor pago quando ele estiver legível, no formato COMPROVANTE_PAGAMENTO|95,00 — sem mais nada, sem explicação. Se o valor não estiver legível, responda só COMPROVANTE_PAGAMENTO. (2) Se for uma foto de referência mostrando claramente um corte de cabelo, barba ou coloração capilar em uma pessoa, descreva em português do Brasil, em até 2 frases objetivas, com detalhes úteis pra um barbeiro entender o que o cliente quer (comprimento, tipo de degradê, risco, formato da barba, técnica de cor etc.) — não sugira nome de serviço nem preço. (3) Em qualquer outro caso, responda SOMENTE o texto NAO_RELACIONADO, sem mais nada.'
    const r = await fetchWithTimeout('https://api.openai.com/v1/responses', {
      method: 'POST',
      headers: { Authorization: `Bearer ${openaiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: 'gpt-5.6-luna',
        reasoning: { effort: 'low' },
        max_output_tokens: 250,
        instructions: visionPrompt,
        input: [{ role: 'user', content: [{ type: 'input_image', image_url: `data:${mimetype || 'image/jpeg'};base64,${base64}` }] }],
      }),
    }, 25000)
    if (!r.ok) return ''
    const d = await r.json().catch(() => ({}))
    const textOut = typeof d?.output_text === 'string'
      ? d.output_text.trim()
      : (d?.output || []).flatMap((x: any) => x.content || []).filter((x: any) => x.type === 'output_text').map((x: any) => x.text).join('\n').trim()
    return textOut
  } catch (error) {
    console.error('[whatsapp-webhook] describe_image', error instanceof Error ? error.message : error)
    return ''
  }
}

// v28.38.0 (item 6): antes só as últimas 10 mensagens dentro de 6h iam pro prompt do
// modelo — uma conversa de manhã e outra à tarde no MESMO dia (comum: cliente pergunta
// preço de manhã, some, volta à tarde pra agendar) perdia o contexto da parte da manhã,
// arriscando uma resposta fora de contexto (ex.: repetir uma pergunta já respondida, ou
// não reconhecer que já é a segunda vez que ele pergunta). Limite maior comporta o
// volume normal de mensagens de um dia inteiro sem custo desproporcional (mensagens de
// cliente são capadas em 500 caracteres).
const HISTORY_LIMIT = 40
// v28.30.0: human_takeover nunca expirava sozinho — depois de QUALQUER handoff (mesmo um
// pedido simples "quero falar com o Juliano"), o cliente ficava em silêncio permanente,
// sem nenhuma tela de admin pra limpar isso. Expira sozinho depois de 3h — tempo razoável
// pro Juliano assumir a conversa pessoalmente, sem deixar clientes ignorados pra sempre.
const HUMAN_TAKEOVER_WINDOW_MS = 3 * 60 * 60 * 1000
// v28.30.0: se o cliente manda várias mensagens picadas em sequência rápida (ex.: "oi" /
// "quero cortar" / "sexta de tarde"), espera um pouco e junta tudo numa única chamada à
// JuIA em vez de responder cada uma isoladamente — conversa mais natural, menos respostas
// fragmentadas/contraditórias.
const DEBOUNCE_MS = 6000
// v28.30.3: conversa parada há mais de 6h = conversa NOVA. Sem isso, o state (data/serviço
// escolhidos) e o histórico de dias atrás contaminavam a conversa de hoje — caso real
// (Nicole, 31/07/2026): "Quero agendar" respondido com "A data escolhida já passou" porque
// o state ainda guardava a data do agendamento dela de 23/07, e o upsell pulou etapas
// porque o serviço antigo continuava preenchido.
const STALE_CONVERSATION_MS = 6 * 60 * 60 * 1000

// v29.12.0: intervalo mínimo entre dois pushes de "cliente escreveu durante o takeover"
// para o MESMO telefone. 10 min é curto o bastante pra não perder uma pergunta e longo
// o bastante pra uma conversa de várias mensagens não virar chuva de notificação.
const TAKEOVER_PUSH_COOLDOWN_MS = 10 * 60 * 1000

const isTakeoverActive = (row: { human_takeover?: boolean; human_takeover_at?: string | null } | null | undefined) => {
  if (!row?.human_takeover) return false
  if (!row.human_takeover_at) return true // registro antigo sem timestamp — trata como ativo, expira na próxima vez que for setado de novo
  return Date.now() - new Date(row.human_takeover_at).getTime() < HUMAN_TAKEOVER_WINDOW_MS
}

// Trava de processamento por telefone (lease com expiração): evita que duas mensagens
// do mesmo cliente, chegando quase ao mesmo tempo, sejam respondidas em paralelo com
// estado desatualizado (uma delas via ver o resultado da outra antes de responder).
// Se a trava expirar (função anterior travou/caiu), libera sozinha depois de leaseMs.
// ---------------------------------------------------------------------------
// v29.92.0 — CARRINHO E PRODUTO DO CATÁLOGO DO WHATSAPP
//
// Achado em 29/08/2026: quando o cliente monta um carrinho no catálogo e envia,
// a mensagem chega SEM texto (`conversation` e `extendedTextMessage.text` vazios).
// Ela caía no `if (!text)` lá embaixo, virava "[mídia ou mensagem sem texto]" e a
// função RETORNAVA — o cliente recebia silêncio absoluto. Esse beco disparou 66
// vezes nos últimos 30 dias (~2/dia, contando também figurinha, contato e
// localização). Com anúncio pago apontando pro catálogo seria pagar pra perder o
// cliente no momento de MAIOR intenção que existe: ele já escolheu o serviço.
//
// Agora o carrinho vira texto que a JuIA entende e ela só precisa fechar o
// horário. O prefixo "[pedido pelo catálogo]" mantém o histórico honesto pro
// Juliano no admin: fica claro que veio do catálogo, não foi digitado pelo cliente.
//
// Baileys/Evolution entregam dois formatos:
//   productMessage — cliente mandou UM item (traz título e preço)
//   orderMessage   — carrinho fechado (traz contagem e total; os nomes dos itens
//                    dependem de consulta extra que nem toda versão expõe)
// Por isso a leitura é defensiva: aproveita o que vier e nunca quebra.
// ---------------------------------------------------------------------------
// v29.93.0 — DE QUAL ANÚNCIO VEIO ESTE CLIENTE (clique-para-WhatsApp)
//
// Sem isto, o Meta informa "X conversas iniciadas" e a conta para aí: não dá pra
// ligar um agendamento ao anúncio, então não se sabe o custo por CLIENTE — só o
// custo por conversa, que é vaidade. Foi exatamente o que faltou pra entender os
// R$ 219 queimados no anúncio anterior.
//
// Quando alguém clica num anúncio de clique-para-WhatsApp, a PRIMEIRA mensagem
// dela carrega um bloco com o id do anúncio. A Evolution/Baileys entrega isso em
// lugares diferentes conforme a versão, então a busca varre os caminhos conhecidos.
// O carimbo é gravado uma vez por telefone+anúncio; depois o relatório cruza com
// bookings por telefone e data pra dizer quantos viraram cliente de verdade.
const extrairOrigemAnuncio = (data: any): Record<string, unknown> | null => {
  const msg = data?.message || {}
  const candidatos: any[] = []
  // O bloco pode vir no contextInfo de qualquer tipo de mensagem (texto, imagem...).
  for (const valor of Object.values(msg)) {
    const ctx = (valor as any)?.contextInfo
    if (ctx?.externalAdReply) candidatos.push(ctx.externalAdReply)
    if (ctx?.ctwaContext) candidatos.push(ctx.ctwaContext)
  }
  // ...e algumas versões colocam direto na raiz do evento.
  for (const raiz of [data?.contextInfo, msg?.contextInfo]) {
    if (raiz?.externalAdReply) candidatos.push(raiz.externalAdReply)
    if (raiz?.ctwaContext) candidatos.push(raiz.ctwaContext)
  }
  const ad = candidatos.find(Boolean)
  if (!ad) return null

  const txt = (v: unknown) => {
    const s = typeof v === 'string' ? v.trim() : ''
    return s ? s.slice(0, 500) : null
  }
  const sourceId = txt(ad.sourceId ?? ad.source_id ?? ad.adId ?? ad.ad_id)
  const clid = txt(ad.ctwaClid ?? ad.ctwa_clid)
  // Sem id de anúncio nem clid não é clique de anúncio — pode ser link comum com preview.
  if (!sourceId && !clid) return null
  return {
    source_id: sourceId,
    source_type: txt(ad.sourceType ?? ad.source_type),
    source_url: txt(ad.sourceUrl ?? ad.source_url),
    title: txt(ad.title),
    body: txt(ad.body),
    ctwa_clid: clid,
  }
}

const catalogoParaTexto = (msg: any): string => {
  if (!msg) return ''
  const moeda = (n: number) => `R$ ${n.toFixed(2).replace('.', ',')}`

  // Um item só: o título vem junto, é o caso mais rico.
  const p = msg.productMessage?.product || msg.productMessage
  const titulo = String(p?.title || p?.productTitle || '').trim()
  if (titulo) {
    const preco = Number(p?.priceAmount1000 || 0) / 1000
    return `[pedido pelo catálogo] ${titulo}${preco > 0 ? ` — ${moeda(preco)}` : ''}`
  }

  const o = msg.orderMessage
  if (!o) return ''

  // Algumas versões mandam os itens junto; se vierem, os nomes valem mais que tudo.
  const itens: string[] = []
  for (const lista of [o.items, o.products, o.orderItems]) {
    if (!Array.isArray(lista)) continue
    for (const it of lista) {
      const nome = String(it?.name || it?.title || it?.product?.title || '').trim()
      if (nome) itens.push(nome)
    }
  }
  const total = Number(o.totalAmount1000 || 0) / 1000
  const qtd = Number(o.itemCount || itens.length || 0)

  if (itens.length) {
    return `[pedido pelo catálogo] ${itens.join(' + ')}${total > 0 ? ` — total ${moeda(total)}` : ''}`
  }
  // Sem os nomes: informa o que dá e deixa a JuIA confirmar com o cliente.
  const partes = [`[pedido pelo catálogo] carrinho com ${qtd || 'alguns'} ${qtd === 1 ? 'item' : 'itens'}`]
  if (total > 0) partes.push(`total ${moeda(total)}`)
  partes.push('os itens não vieram detalhados, então confirme com o cliente o que ele escolheu antes de fechar o horário')
  return partes.join(' — ')
}

async function acquireLock(admin: any, phone: string, leaseMs = 20000, maxWaitMs = 18000, pollMs = 400): Promise<boolean> {
  const deadline = Date.now() + maxWaitMs
  while (true) {
    const now = new Date()
    const lockUntil = new Date(now.getTime() + leaseMs).toISOString()
    const { data } = await admin
      .from('whatsapp_conversations')
      .update({ processing_locked_until: lockUntil })
      .eq('phone', phone)
      .or(`processing_locked_until.is.null,processing_locked_until.lt.${now.toISOString()}`)
      .select('phone')
      .maybeSingle()
    if (data) return true
    if (Date.now() >= deadline) return false
    await new Promise((r) => setTimeout(r, pollMs))
  }
}
async function releaseLock(admin: any, phone: string) {
  await admin.from('whatsapp_conversations').update({ processing_locked_until: null }).eq('phone', phone)
}

Deno.serve(async (request: Request) => {
  if (request.method === 'OPTIONS') return new Response('ok')
  if (request.method !== 'POST') return json({ error: 'Método não permitido.' }, 405)

  const expected = Deno.env.get('WHATSAPP_WEBHOOK_SECRET')?.trim() || ''
  const url = new URL(request.url)
  const provided = request.headers.get('x-webhook-secret') || url.searchParams.get('token') || ''
  if (!expected || provided !== expected) return json({ error: 'Não autorizado.' }, 401)

  const supabaseUrl = requiredSecret('SUPABASE_URL')
  const serviceRoleKey = requiredSecret('SUPABASE_SERVICE_ROLE_KEY')
  const admin = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  })

  try {
    const payload = await request.json().catch(() => ({}))
    if (payload?.event !== 'messages.upsert') return json({ ok: true, skipped: 'event' })

    const data = payload?.data || {}
    const remoteJid = String(data?.key?.remoteJid || '')
    if (!remoteJid || remoteJid.endsWith('@g.us') || remoteJid.startsWith('status@')) {
      return json({ ok: true, skipped: 'not_direct_chat' })
    }

    // v29.149.0 (caso Pedro, 08/09/2026): o JID de quem criou a conta antes do nono dígito
    // chega com 12 dígitos (554688887777), e TUDO que gravamos e enviamos usa 13
    // (5546988887777). As 40+ buscas por telefone literal abaixo (convite de retorno, última
    // mensagem enviada, estado da conversa) não achavam nada pra 1 em cada 8 clientes.
    // Canonizado uma vez aqui; ver _shared/telefone-whatsapp.ts.
    let phone = telefoneCanonicoWhatsapp(remoteJid.split('@')[0])
    if (phone.length < 10) return json({ ok: true, skipped: 'invalid_phone' })

    // Nome do contato como salvo no WhatsApp dele — usado pela JuIA pra saudação
    // personalizada (ex.: "Bom dia, Alexandre!") quando o telefone ainda não tem
    // cadastro confirmado no CRM. Pode vir null (ex.: mensagem de anúncio).
    // v29.138.0 (caso "~Gabriel", 04/09/2026): o WhatsApp prefixa com "~" o nome de quem não
    // está na agenda do aparelho, e a saudação saiu "Boa tarde, ~Gabriel!". Tira o prefixo.
    const pushName = String(data?.pushName || '').trim().replace(/^[~\s]+/, '').trim()

    const fromMe = data?.key?.fromMe === true
    const messageId = String(data?.key?.id || '')
    let text = String(data?.message?.conversation || data?.message?.extendedTextMessage?.text || '').trim()
    // v29.394.0 — caso Julião (03/12/2026): "01" em resposta a lista numerada. Zero à esquerda em número
    // sozinho vale o número (lembrete, convite, pesquisa e a JuIA leem "1").
    if (!fromMe) text = text.replace(/^0([1-9])([\s!.,]*)$/, '$1$2')

    // v29.432.0 — caso Pedro (18/12/2026, 13h49): "Só corte" chegou pelo telefone e, 9 s depois, de novo com o código
    // interno do WhatsApp no lugar do número. A JuIA abriu uma segunda conversa com o código. Ver _shared/codigo-interno.ts.
    //   gêmea já registrada com o telefone → ignora;  telefone veio junto → segue a conversa no telefone;
    //   nenhum dos dois → registra e avisa o Juliano (resposta para o código não é entregue).
    if (ehCodigoInterno(remoteJid)) {
      const telefoneReal = telefoneCanonicoWhatsapp(telefoneJuntoDoCodigo(data))
      console.log(JSON.stringify({ tag: 'codigo_interno', phone, telefone_junto: Boolean(telefoneReal), fromMe, campos: Object.keys(data?.key || {}) }))
      if (fromMe) {
        if (!telefoneReal) return json({ ok: true, skipped: 'lid_from_me' })
      } else {
        // Se as duas cópias chegarem quase juntas, dá tempo de a do telefone ser gravada primeiro.
        await new Promise((r) => setTimeout(r, 3000))
        const { data: recentes } = await admin.from('whatsapp_messages').select('phone, body').eq('direction', 'in')
          .gte('created_at', new Date(Date.now() - 60 * 1000).toISOString()).limit(100)
        if (gemeaComTelefone(text, recentes || [], telefoneReal)) return json({ ok: true, skipped: 'lid_duplicate' })
        if (!telefoneReal || !text) {
          await admin.from('whatsapp_messages').insert({ phone: telefoneReal || phone, direction: 'in', body: text || '[mídia ou mensagem sem texto]', sent_by: 'bot', evolution_message_id: messageId || null })
          const pushLid = Deno.env.get('PUSH_WEBHOOK_SECRET')
          if (pushLid) await fetch(`${supabaseUrl}/functions/v1/send-push`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-webhook-secret': pushLid },
            body: JSON.stringify({ custom: { title: 'Mensagem sem telefone', body: `${pushName || 'Um cliente'}: ${text ? text.slice(0, 120) : 'foto, áudio ou arquivo'}\nO WhatsApp não informou o número. Veja no celular se já foi respondido.`, url: '/admin-mensagens.html?app=1', tag: `lid-${phone}` } }) }).catch(() => {})
          return json({ ok: true, skipped: 'lid_sem_telefone' })
        }
      }
      phone = telefoneReal
    }

    // v29.274.2 — reconexão depois da restrição do WhatsApp (01-02/10/2026): ao ler o QR de novo, a
    // Evolution pode reentregar o que chegou enquanto estava desconectada (desde 13h15 de 01/10), e a JuIA
    // responderia conversa de ontem que o Juliano já atendeu à mão. Mensagem com mais de 15 min fica
    // REGISTRADA (o histórico continua completo) e não recebe resposta automática.
    {
      const ts = Number(data?.messageTimestamp || 0)
      const idadeMin = ts > 0 ? (Date.now() / 1000 - ts) / 60 : 0
      if (idadeMin > 15) {
        if (!fromMe && text) {
          await admin.from('whatsapp_messages').insert({ phone, direction: 'in', body: text, sent_by: 'bot', evolution_message_id: messageId || null }).then(() => {}, () => {})
        }
        console.log('[whatsapp-webhook] mensagem antiga, sem resposta automática', phone, Math.round(idadeMin), 'min')
        return json({ ok: true, skipped: 'stale_message', age_min: Math.round(idadeMin) })
      }
    }

    // v29.17.0 — caso Robson (13/08/2026): o cliente respondeu CITANDO (reply do WhatsApp)
    // a pergunta específica — "Sim" citando o "quer cancelar? responda sim ou não" e "1"
    // citando a pesquisa de satisfação — e nós ignorávamos a citação: o "Sim" foi engolido
    // pela pesquisa pendente ("Não entendi 🙂") e o cancelamento nunca rodou, deixando um
    // agendamento errado de pé. A citação diz EXATAMENTE a qual pergunta o cliente está
    // respondendo, então ela roteia a resposta: cada interceptador abaixo só age se a
    // mensagem não citar a pergunta de OUTRO fluxo. Citação de pergunta da JuIA
    // ("Responda sim ou não"/"Confirmando:") derruba todos os interceptadores e deixa a
    // mensagem chegar nela. Mensagem sem citação segue o comportamento de sempre.
    const quotedRaw = data?.message?.extendedTextMessage?.contextInfo?.quotedMessage
    const quotedText = String(quotedRaw?.conversation || quotedRaw?.extendedTextMessage?.text || '').trim()
    let quotedTarget: string | null = !quotedText
      ? null
      : (/satisfeito/i.test(quotedText) && /insatisfeito/i.test(quotedText))
        ? 'survey'
        : /deixar seu retorno reservado|Pode reservar|retorno está reservado/i.test(quotedText)
          ? 'invite'
          : /Confirmo presen|vaga foi liberada|Confirmo presença/i.test(quotedText)
            ? 'presence'
            : /lista de espera|abriu uma vaga|vaga aberta/i.test(quotedText)
              ? 'waitlist'
              : /Responda sim ou não|Confirmando:|Só confirmando/i.test(quotedText)
                ? 'juia'
                : null

    // v29.58.0 — pedido do Juliano (21/08/2026, caso Dr. Pedro): ele REAGIU com 👍 ao
    // comprovante em vez de digitar "1". Reação não é mensagem de texto — chegava vazia,
    // virava "[mídia ou mensagem sem texto]" e morria ali: a pesquisa ficava pendente pra
    // sempre, o pedido de avaliação no Google nunca saía, e ainda travava a fila única
    // (convite de retorno, follow-up) esperando uma resposta que, pro cliente, já tinha sido
    // dada. Agora reação positiva na pergunta da pesquisa vale como "1 — satisfeito" e
    // negativa como "2", entrando no MESMO caminho de sempre (inclusive o ask do Google).
    // Reação em qualquer outra mensagem é ignorada em silêncio — é só um carinho, não pede
    // resposta, e responder a um 👍 solto é exatamente o tipo de robô chato que não queremos.
    const reactionRaw = (data?.message as any)?.reactionMessage
    const reactionEmoji = String(reactionRaw?.text || '').trim()
    if (reactionEmoji && !fromMe) {
      const reactedId = String(reactionRaw?.key?.id || '')
      let alvoBody = ''
      if (reactedId) {
        const { data: alvoRow } = await admin
          .from('whatsapp_messages')
          .select('body')
          .eq('evolution_message_id', reactedId)
          .eq('direction', 'out')
          .maybeSingle()
        alvoBody = String(alvoRow?.body || '')
      }
      const reagiuNaPesquisa = /satisfeito/i.test(alvoBody) && /insatisfeito/i.test(alvoBody)
      const positivo = /[\u{1F44D}\u{1F44F}\u{2764}\u{2665}\u{1F49B}\u{1F49C}\u{1F49A}\u{1F60D}\u{1F929}\u{1F525}\u{1F91D}\u{1F60A}\u{1F600}\u{1F603}\u{1F604}\u{1F606}\u{1F64F}\u{2705}\u{1F4AF}\u{1F31F}]/u.test(reactionEmoji)
      const negativo = /[\u{1F44E}\u{1F621}\u{1F620}\u{1F612}\u{1F61E}\u{1F622}\u{1F62D}\u{1F92C}]/u.test(reactionEmoji)
      if (reagiuNaPesquisa && (positivo || negativo)) {
        text = positivo ? '1' : '2'
        // Roteia explicitamente pra pesquisa: sem isso um "1" solto poderia ser capturado
        // antes pelo convite de retorno (que roda primeiro na fila de interceptadores).
        quotedTarget = 'survey'
      } else {
        return json({ ok: true, skipped: 'reaction_ignored' })
      }
    }

    const evolutionApiUrl = requiredSecret('EVOLUTION_API_URL')
    const evolutionApiKey = requiredSecret('EVOLUTION_API_KEY')
    const evolutionInstance = requiredSecret('EVOLUTION_INSTANCE_NAME')

    // v29.93.0 — carimba de qual anuncio veio ANTES de qualquer outro tratamento, pra
    // valer inclusive quando a 1a mensagem do anuncio for carrinho, figurinha ou audio
    // (ver extrairOrigemAnuncio no topo). Grava 1x por telefone+anuncio: se a pessoa
    // voltar pelo mesmo anuncio depois, nao duplica; se vier por OUTRO anuncio, registra
    // de novo, porque ai e outra origem. Falha aqui nunca derruba o atendimento.
    if (!fromMe) {
      try {
        const origem = extrairOrigemAnuncio(data)
        if (origem) {
          const { data: jaTem } = await admin
            .from('whatsapp_ad_clicks')
            .select('id')
            .eq('phone', phone)
            .eq('source_id', origem.source_id ?? '')
            .maybeSingle()
          if (!jaTem) {
            await admin.from('whatsapp_ad_clicks').insert({ phone, ...origem, raw: origem })
            console.log(JSON.stringify({ tag: 'anuncio_clique', phone, origem }))
          }
        }
      } catch (e) {
        console.log(JSON.stringify({ tag: 'anuncio_clique_erro', erro: String(e) }))
      }
    }

    if (fromMe) {
      if (messageId) {
        const { data: ownMessage } = await admin
          .from('whatsapp_messages')
          .select('id')
          .eq('phone', phone)
          .eq('direction', 'out')
          .eq('evolution_message_id', messageId)
          .maybeSingle()
        if (ownMessage) return json({ ok: true, skipped: 'own_echo' })
      }

      await admin.from('whatsapp_conversations').upsert({
        phone,
        human_takeover: true,
        human_takeover_at: new Date().toISOString(),
        last_message_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      }, { onConflict: 'phone' })

      await admin.from('whatsapp_messages').insert({
        phone,
        direction: 'out',
        body: text || '[mensagem sem texto]',
        sent_by: 'human',
        evolution_message_id: messageId || null,
      })

      return json({ ok: true, human_takeover: true })
    }

    // v28.69.1 — caso Walter (07/08/2026): ele mandou "Oi bom dia", "Consegue cortar meu
    // cabelo hj as 19:30" e "?" em 3 segundos. A JuIA já estava gerando resposta para o "oi"
    // quando o pedido real chegou, e mandou "Bom dia! Como posso ajudar?" — ignorando a
    // pergunta que ele acabara de fazer. Ele teve de repetir 40 minutos depois.
    // Antes de enviar, conferimos se o cliente falou de novo depois da mensagem que gerou
    // esta resposta. Se falou, a resposta nasceu velha: descartamos, e quem processa a
    // mensagem nova responde o conjunto (o buffer junta os textos).
    let obsoleteCutoffMs = 0
    const respostaFicouObsoleta = async () => {
      if (!obsoleteCutoffMs) return false
      const { data } = await admin
        .from('whatsapp_messages')
        .select('id')
        .eq('phone', phone)
        .eq('direction', 'in')
        // v29.309.1 — caso Tatiane (27/10/2026, 10h23): "Olá bom dia!" + "Tem horário hoje as 12:30" e, 14 s
        // depois, uma mídia sem texto. As duas respostas da JuIA foram descartadas por causa da mídia, e a
        // mídia não gera resposta nenhuma (linha ~832): ninguém respondeu até o Juliano, 11 min depois.
        // Mídia sem texto não torna a resposta velha.
        .neq('body', '[mídia ou mensagem sem texto]')
        .gt('created_at', new Date(obsoleteCutoffMs).toISOString())
        .limit(1)
      return !!(data && data.length > 0)
    }
    // v29.314.0 — caso Kelvin (28/10/2026, 11h09): "bom dia", "tudo bem por aí?" e, 11 s depois, "pode me
    // dizer quais são os horários disponíveis hoje". O turno do "bom dia / tudo bem" teve a resposta
    // descartada (o cliente escreveu de novo), mas o processed_until da v29.276.0 já marcava esse texto
    // como "tem dono" — e o turno seguinte respondeu só os horários, sem cumprimento nem "tudo bem por
    // aqui". Resposta descartada nunca sai, então o texto volta: o processed_until retorna ao que era,
    // se nenhum turno mais novo já o mudou. Resposta que confirma reserva não é descartada (caso
    // Samuel segue protegido).
    let processadoAntes: string | null = null
    let processadoPorEste: string | null = null
    const devolverTurno = async () => {
      if (!processadoPorEste) return
      await admin.from('whatsapp_conversations').update({ processed_until: processadoAntes }).eq('phone', phone).eq('processed_until', processadoPorEste)
    }

    // v29.138.0 (caso João, 05/09/2026, 14h30): ele respondeu "1" à pesquisa e, segundos
    // depois, "Vc é top demais" e "Parabéns e q Deus te abençoe". A pesquisa foi registrada
    // (satisfeito) mas o agradecimento foi DESCARTADO pela trava abaixo, e a rajada seguinte
    // — já sem pesquisa pendente — caiu na IA, que respondeu agenda a um elogio. Resposta que
    // confirma uma AÇÃO já gravada (pesquisa respondida, cancelamento feito) nunca nasce
    // velha: sai sempre (force=true). A trava continua valendo pra resposta de conversa.
    const sendWhatsapp = async (to: string, body: string, force = false) => {
      // v29.102.0 (regra do Juliano, 01/09/2026): nenhuma mensagem nossa sai com emoji —
      // o semEmoji() no corpo do POST, logo abaixo, vale para TODAS as mensagens deste
      // arquivo, inclusive as escritas à mão. Ver supabase/functions/_shared/sem-emoji.ts.
      if (!force && await respostaFicouObsoleta()) {
        console.warn('[whatsapp-webhook] resposta descartada: cliente escreveu de novo antes do envio', to)
        return true
      }
      const sendResponse = await fetchWithTimeout(`${evolutionApiUrl}/message/sendText/${evolutionInstance}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', apikey: evolutionApiKey },
        body: JSON.stringify({ number: to, text: semEmoji(body) }),
      })
      const sendData = await sendResponse.json().catch(() => ({}))
      const sentMessageId = String(sendData?.key?.id || '') || null
      await admin.from('whatsapp_messages').insert({ phone: to, direction: 'out', body: semEmoji(body), sent_by: 'bot', evolution_message_id: sentMessageId })
      return sendResponse.ok
    }

    // Cliente mandou áudio em vez de texto — tenta transcrever (ver transcribeAudioMessage
    // acima); se não der certo por qualquer motivo, avisa educadamente em vez de ficar em
    // silêncio (bug real: cliente mandava áudio e nunca recebia resposta nenhuma).
    let audioTranscribed = false
    if (!text && data?.message?.audioMessage) {
      const transcribed = await transcribeAudioMessage(data?.key, evolutionApiUrl, evolutionApiKey, evolutionInstance)
      // v29.62.2 (caso Marcelo, 21/08/2026, 15h50): o 2º áudio virou "Paldys visi, azuiti
      // mėjim." e a JuIA seguiu como se fosse resposta — confirmou 08:30 sem o cliente ter
      // dito isso de forma legível. Se a transcrição não tem cara de português (letras de
      // outros alfabetos latinos, nenhuma vogal, nada legível), pede pra repetir em vez de
      // adivinhar. Mesma saída educada do áudio não transcrito, com texto próprio.
      const pareceIlegivel = (t: string) => /[ąčęėįšųūžășțłńśźżćđ]/i.test(t) || !/[aeiouáéíóúâêôãõ]/i.test(t) || t.replace(/[^a-zà-ú]/gi, '').length < 2
      if (transcribed && pareceIlegivel(transcribed)) {
        await sendWhatsapp(phone, 'Não consegui entender bem o seu áudio 🙉 Pode escrever ou mandar de novo, por gentileza?')
        await admin.from('whatsapp_messages').insert({ phone, direction: 'in', body: `[áudio recebido, transcrição ilegível: ${transcribed.slice(0, 80)}]` })
        return json({ ok: true, skipped: 'audio_gibberish' })
      }
      if (transcribed) {
        text = transcribed
        audioTranscribed = true
      } else {
        // v29.82.0 (caso Rodrigo/número do Juliano, 26-27/08): o texto antigo ("por aqui
        // ainda não consigo ouvir mensagens de voz") era FALSO — a JuIA transcreve áudio
        // normalmente; cair aqui é falha pontual de download/Whisper. Agora: verdade +
        // caminho real (o áudio está no WhatsApp e o Juliano ouve) + push pra ele saber.
        const fallback = 'Recebi seu áudio! Não consegui escutar direitinho por aqui, mas o Juliano vai ouvir e já te responde. Se quiser adiantar, pode me escrever 😉'
        await sendWhatsapp(phone, fallback)
        await admin.from('whatsapp_messages').insert({ phone, direction: 'in', body: '[áudio recebido, não foi possível transcrever]' })
        const pushSecret = Deno.env.get('PUSH_WEBHOOK_SECRET')
        if (pushSecret) await fetch(`${supabaseUrl}/functions/v1/send-push`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-webhook-secret': pushSecret },
          body: JSON.stringify({ custom: { title: '🎙️ Áudio não transcrito', body: `${pushName || phone} mandou um áudio que não consegui ouvir — escuta no WhatsApp e responde por lá.`, url: '/admin-mensagens.html?app=1', tag: `audio-fail-${phone}` } }) }).catch(() => {})
        return json({ ok: true, skipped: 'audio_not_transcribed' })
      }
    }

    // v29.434.0 — conversa Juliano ↔ Dwight (19/12/2026, 10h50): o comprovante que o Juliano mandou pelo celular dele
    // recebeu "Recebi seu comprovante de R$ 414,42. Vou passar pro Juliano conferir" — a trava da equipe (v29.399.0) só
    // vinha DEPOIS do bloco de comprovante e de foto. Telefone de professionals é guardado e fica sem resposta aqui, antes
    // de qualquer leitura de imagem.
    if (!fromMe) {
      const k8eq = String(phone).replace(/\D/g, '').slice(-8)
      if (k8eq.length === 8) {
        const { data: equipeCedo } = await admin.from('professionals').select('id').like('phone', `%${k8eq}`).limit(1)
        if (equipeCedo && equipeCedo.length) {
          await admin.from('whatsapp_messages').insert({ phone, direction: 'in', body: text || '[mídia ou mensagem sem texto]', sent_by: 'bot', evolution_message_id: messageId || null }).then(() => {}, () => {})
          console.log('[whatsapp-webhook] telefone da equipe (antes do comprovante): guardado sem resposta', phone)
          return json({ ok: true, muted: true, equipe: true })
        }
      }
    }

    // v29.47.0 — caso Frei Bartolomeu (19/08/2026, 13:12): pediu a chave, pagou e mandou o
    // COMPROVANTE em PDF — e a JuIA ficou muda (PDF caía em "mídia sem texto"). Fluxo agora:
    // comprovante (PDF/imagem) ou "já paguei" de um número com agendamento futuro →
    //   1. marca prepay_declared_at no agendamento (mesmo caminho do site: flag 💸 na Agenda),
    //   2. responde "recebi, o Juliano confere e te confirmo aqui",
    //   3. push pro Juliano com valor — ele confirma na Agenda e o prepay-confirm manda o
    //      "Pagamento confirmado ✅" pro cliente.
    // Heurística pra imagem/PDF: nome do arquivo/legenda fala em comprovante/pix/pagamento,
    // OU a JuIA passou a chave Pix pra esse número nos últimos 60 min (aí foto sem legenda é
    // comprovante, não referência de corte).
    // v29.122.0 — a análise da imagem passou a ser feita UMA vez e compartilhada entre os
    // dois fluxos que precisam dela (comprovante de pagamento e foto de referência). Antes
    // só o segundo olhava a imagem, e por isso um comprovante sem legenda era analisado
    // como se fosse foto de corte.
    let analiseImagem = ''
    let analiseImagemFeita = false
    {
      const docMsg = data?.message?.documentMessage || data?.message?.documentWithCaptionMessage?.message?.documentMessage
      const imgMsg = data?.message?.imageMessage
      const hint = `${docMsg?.fileName || ''} ${docMsg?.caption || ''} ${imgMsg?.caption || ''} ${text || ''}`.toLowerCase()
      const saysPaid = /\b(paguei|ja paguei|fiz o pix|pix feito|pix realizado|transferi|ta pago|esta pago|pagamento (feito|realizado|efetuado)|segue (o )?comprovante|comprovante)\b/.test(normalize(hint))
      const hasMedia = !!(docMsg || imgMsg)
      if (hasMedia || saysPaid) {
        let pixRecente = false
        let cupomRecente = false
        if (hasMedia && !saysPaid) {
          const { data: ultimaChave } = await admin.from('whatsapp_messages').select('id').eq('phone', phone).eq('direction', 'out')
            .ilike('body', '%Chave Pix%').gte('created_at', new Date(Date.now() - 60 * 60 * 1000).toISOString()).limit(1)
          pixRecente = !!(ultimaChave && ultimaChave.length)
          // v29.122.0 (caso Israel, 02/09) — segundo gatilho, e o que vai ficar mais comum:
          // MANDAMOS o comprovante do atendimento e o cliente responde com uma imagem. Ele
          // está pagando a conta que acabou de receber, não mandando referência de corte.
          // A v29.121.0 fez o cupom sair na hora (inclusive depois das 20h), então esse
          // padrão — conta recebida, Pix pago em seguida — deixa de ser exceção.
          if (!pixRecente) {
            const { data: ultimoCupom } = await admin.from('whatsapp_messages').select('id').eq('phone', phone).eq('direction', 'out')
              .ilike('body', '%comprovante%').gte('created_at', new Date(Date.now() - 6 * 60 * 60 * 1000).toISOString()).limit(1)
            cupomRecente = !!(ultimoCupom && ultimoCupom.length)
          }
        }
        // Terceira rede: a própria imagem diz o que é. Só roda quando nenhum sinal de
        // contexto pegou — e não custa chamada extra, porque a mesma análise seria feita
        // logo abaixo, no fluxo de foto de referência (o resultado é reaproveitado lá).
        if (imgMsg && !saysPaid && !pixRecente && !cupomRecente) {
          analiseImagem = await describeReferenceImage(data?.key, imgMsg?.mimetype, evolutionApiUrl, evolutionApiKey, evolutionInstance)
          analiseImagemFeita = true
        }
        const ehComprovantePelaImagem = analiseImagem.startsWith('COMPROVANTE_PAGAMENTO')
        if (saysPaid || pixRecente || cupomRecente || ehComprovantePelaImagem) {
          const { data: prox } = await admin.rpc('phone_upcoming_bookings', { p_phone: phone })
          let b = Array.isArray(prox) && prox.length ? prox[0] : null
          // v29.410.0 — caso Marcio (12/12/2026, 13h38): mandou o comprovante do que JÁ tinha pago no site e ouviu "vou
          // passar pro Juliano conferir o Pix", com o horário de outra reserva. Pagamento já confirmado não volta para
          // conferência. Havendo também reserva sem pagar, o comprovante só é da já paga se a chave Pix não foi
          // passada na última hora; senão, vale a primeira sem pagar.
          if (b) {
            const { data: pagas } = await admin.from('bookings').select('id').in('id', prox.map((x: any) => x.id)).not('prepay_confirmed_at', 'is', null)
            const idsPagos = new Set((pagas || []).map((x: any) => x.id))
            if (idsPagos.size) {
              const semPagar = prox.find((x: any) => !idsPagos.has(x.id))
              const { data: chaveRecente } = semPagar
                ? await admin.from('whatsapp_messages').select('id').eq('phone', phone).eq('direction', 'out').ilike('body', '%Chave Pix%')
                  .gte('created_at', new Date(Date.now() - 60 * 60 * 1000).toISOString()).limit(1)
                : { data: null }
              if (semPagar && chaveRecente?.length) b = semPagar
              else {
                const paga = prox.find((x: any) => idsPagos.has(x.id))
                const quandoPaga = `${String(paga.booking_date).split('-').reverse().slice(0, 2).join('/')} às ${String(paga.start_time).slice(0, 5)}`
                await admin.from('whatsapp_messages').insert({ phone, direction: 'in', body: hasMedia ? `[comprovante recebido${docMsg?.fileName ? ': ' + docMsg.fileName : ''}]` : text })
                await sendWhatsapp(phone, `Recebi, obrigado. O pagamento do seu horário de ${quandoPaga} já está confirmado, não precisa fazer mais nada. Te esperamos!`)
                const pushPaga = Deno.env.get('PUSH_WEBHOOK_SECRET')
                if (pushPaga) await fetch(`${supabaseUrl}/functions/v1/send-push`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-webhook-secret': pushPaga },
                  body: JSON.stringify({ custom: { title: 'Comprovante de horário já pago', body: `${pushName || phone} · ${quandoPaga}\nEsse horário já estava pago. Se for um segundo Pix, confira no extrato.`, url: `/admin-agenda.html?data=${paga.booking_date}&app=1`, tag: `prepay-${paga.id}` } }) }).catch(() => {})
                return json({ ok: true, prepay_already_confirmed: paga.id })
              }
            }
          }
          // v29.62.1 (caso Aletéia, 21/08/2026, 09h34): marcou 09:30, pediu a chave às 08:56 e
          // mandou a foto do comprovante às 09:34 — JÁ NA CADEIRA. phone_upcoming_bookings só
          // enxerga horário futuro, então a foto caiu no fluxo de "referência de corte" ("não
          // consegui identificar um corte"). Comprovante logo depois da chave vale também pro
          // atendimento de hoje que começou há pouco (até 3h) e ainda não teve o Pix confirmado.
          if (!b) {
            const hojeSP = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' })
            const agoraSP = new Intl.DateTimeFormat('en-GB', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date())
            const agoraMin = Number(agoraSP.slice(0, 2)) * 60 + Number(agoraSP.slice(3, 5))
            const { data: recente } = await admin.from('bookings')
              .select('id, booking_date, start_time, duration_minutes, service_name, status, selected_products, service_price, products_price, prepay_declared_at, prepay_amount')
              .in('customer_phone', [phone, phone.replace(/^55/, '')]).eq('booking_date', hojeSP)
              .in('status', ['pending', 'confirmed', 'completed']).is('prepay_confirmed_at', null)
              .order('start_time', { ascending: false }).limit(3)
            b = (recente || []).find((r: any) => {
              const m = Number(String(r.start_time).slice(0, 2)) * 60 + Number(String(r.start_time).slice(3, 5))
              return agoraMin - m >= 0 && agoraMin - m <= 180
            }) || null
          }
          if (b) {
            const total = Number(b.service_price || 0) + Number(b.products_price || 0)
            const quando = `${String(b.booking_date).split('-').reverse().slice(0, 2).join('/')} às ${String(b.start_time).slice(0, 5)}`
            await admin.from('bookings').update({ prepay_declared_at: new Date().toISOString(), prepay_key: 'picpay' }).eq('id', b.id).is('prepay_confirmed_at', null)
            const { data: bk } = await admin.from('bookings').select('customer_name').eq('id', b.id).maybeSingle()
            const nome = primeiroNome(bk?.customer_name)
            // v29.122.0 — o valor lido NA IMAGEM do comprovante (quando legível) entra no
            // aviso pro Juliano. Se não bater com o total do atendimento, ele vê a diferença
            // antes de abrir o PicPay, em vez de descobrir conferindo.
            const valorLido = analiseImagem.startsWith('COMPROVANTE_PAGAMENTO|')
              ? analiseImagem.split('|')[1]?.trim().replace(/[^\d,.]/g, '') || ''
              : ''
            // v29.199.1 — SINAL (caso Murillo, 17/09/2026): pagou R$ 50 de sinal de um platinado de
            // R$ 190 e a resposta foi "conferir o Pix de R$ 190,00". O valor esperado é o do sinal
            // quando o agendamento tem prepay_amount (JuIA/Juliano pediram sinal) ou quando o
            // comprovante mostra um valor claramente parcial (entre R$ 20 e o total) — aí o sinal
            // fica gravado no agendamento pro Concluir e pro cupom baterem.
            let sinalReserva = 0
            try {
              const { data: bSinal } = await admin.from('bookings').select('prepay_amount').eq('id', b.id).maybeSingle()
              sinalReserva = Number(bSinal?.prepay_amount || 0) > 0 ? Number(bSinal?.prepay_amount) : 0
            } catch { sinalReserva = 0 }
            const valorLidoNum = valorLido ? Number(valorLido.replace(/\./g, '').replace(',', '.')) : 0
            const valorPix = sinalReserva > 0 ? sinalReserva : (valorLidoNum >= 20 && valorLidoNum < total ? valorLidoNum : total)
            const ehSinal = valorPix > 0 && valorPix < total
            if (ehSinal && sinalReserva === 0) await admin.from('bookings').update({ prepay_amount: valorPix }).eq('id', b.id).is('prepay_amount', null)
            const totalFmt = valorPix.toFixed(2).replace('.', ',')
            const restanteFmt = Math.max(0, total - valorPix).toFixed(2).replace('.', ',')
            // v29.212.0 — caso Marcelo (09/09/2026, 17h33): mandou um segundo comprovante, de R$ 35 (o balm),
            // e ouviu "vou conferir o Pix de R$ 25,00" — o valor ESPERADO do atendimento, não o que ele
            // pagou. Pro cliente vale o valor lido no comprovante; a diferença vai pro Juliano no push.
            const valorAoClienteFmt = valorLidoNum > 0 ? valorLidoNum.toFixed(2).replace('.', ',') : totalFmt
            const divergencia = valorLido && valorLido.replace(/\./g, '') !== totalFmt.replace(/\./g, '')
              ? `\n⚠️ O comprovante mostra R$ ${valorLido}, e o valor esperado é R$ ${totalFmt}${ehSinal ? ' (sinal)' : ''}.`
              : ''
            await admin.from('whatsapp_messages').insert({ phone, direction: 'in', body: hasMedia ? `[comprovante recebido${docMsg?.fileName ? ': ' + docMsg.fileName : ''}${valorLido ? ` — R$ ${valorLido}` : ''}]` : text })
            // v29.122.0 (caso Israel, 02/09) — atendimento JÁ CONCLUÍDO não tem horário a
            // reservar: ele acabou de sair da cadeira e está quitando a conta. Dizer "seu
            // horário segue reservado" pra quem já foi atendido soa como se não tivéssemos
            // entendido nada do que aconteceu.
            // v29.443.0 (caso Jose, 24/12): pagou na cadeira, às 14h51, e ouviu que o horário das 14:05 "segue reservado".
            const agoraPix = new Date().toLocaleString('sv-SE', { timeZone: 'America/Sao_Paulo' }).slice(0, 16)
            const jaAtendido = String(b.status) === 'completed' || `${b.booking_date} ${String(b.start_time).slice(0, 5)}` <= agoraPix
            // v29.448.0 (caso Giovane, 30/12): o cupom já dizia "pago no Pix" e o cliente ouviu "te confirmo assim que ele
            // validar", confirmação que nunca vem. Atendimento concluído no Pix, sem diferença de valor: agradece e encerra.
            const { data: bPago } = await admin.from('bookings').select('status, payment_method').eq('id', b.id).maybeSingle()
            const jaConcluidoPix = bPago?.status === 'completed' && String(bPago?.payment_method || '') === 'pix' && !divergencia
            await sendWhatsapp(phone, jaConcluidoPix
              ? `Recebi, ${nome}, obrigado. Está tudo certo por aqui. Até a próxima!`
              : jaAtendido
              ? `Recebi, ${nome}! Vou passar pro Juliano conferir o Pix de R$ ${valorAoClienteFmt} e te confirmo por aqui assim que ele validar. Obrigado pela visita!`
              : ehSinal
                ? `Recebi, ${nome}! Vou passar pro Juliano conferir o Pix de R$ ${valorAoClienteFmt} (sinal) e te confirmo por aqui assim que ele validar. Seu horário (${quando}) segue reservado; o restante, R$ ${restanteFmt}, você acerta no dia.`
                : `Recebi, ${nome}! Vou passar pro Juliano conferir o Pix de R$ ${valorAoClienteFmt} e te confirmo por aqui assim que ele validar. Seu horário (${quando}) segue reservado.`)
            const pushSecret = Deno.env.get('PUSH_WEBHOOK_SECRET')
            if (pushSecret) await fetch(`${supabaseUrl}/functions/v1/send-push`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-webhook-secret': pushSecret },
              body: JSON.stringify({ custom: { title: '💸 Cliente diz que pagou (Pix)', body: `${bk?.customer_name || phone} — R$ ${totalFmt}${ehSinal ? ` (sinal; restante R$ ${restanteFmt} no dia)` : ''} · ${quando}${jaAtendido ? ' (já atendido)' : ''}\n${b.service_name}${divergencia}\nConfira no PicPay e confirme na Agenda.`, url: `/admin-agenda.html?data=${b.booking_date}&app=1`, tag: `prepay-${b.id}` } }) }).catch(() => {})
            return json({ ok: true, prepay_declared: b.id })
          }
          // v29.122.0 — COMPROVANTE SEM ATENDIMENTO ENCONTRADO. Antes, quando nenhuma reserva
          // casava, o código simplesmente caía fora e a imagem seguia pro fluxo de "foto de
          // referência", que respondia "não consegui identificar nela um corte" — para alguém
          // que acabou de PAGAR. É a pior resposta possível: o cliente lê como se o dinheiro
          // dele não tivesse chegado a lugar nenhum. Acontece de verdade em compra só de
          // produto, pagamento de vale-presente, atendimento de mais de 3h atrás e telefone
          // cadastrado diferente do que ele usa no WhatsApp. Aqui não dá pra dizer a que se
          // refere o pagamento — então não inventamos: confirmamos o recebimento e passamos
          // pro Juliano, que sabe.
          if (ehComprovantePelaImagem || saysPaid) {
            const valorSolto = analiseImagem.startsWith('COMPROVANTE_PAGAMENTO|')
              ? analiseImagem.split('|')[1]?.trim().replace(/[^\d,.]/g, '') || ''
              : ''
            await admin.from('whatsapp_messages').insert({ phone, direction: 'in', body: `[comprovante recebido, sem atendimento vinculado${valorSolto ? ` — R$ ${valorSolto}` : ''}]` })
            await sendWhatsapp(phone, `Recebi seu comprovante${valorSolto ? ` de R$ ${valorSolto}` : ''}. Vou passar pro Juliano conferir e ele te confirma por aqui.`)
            const pushSecret = Deno.env.get('PUSH_WEBHOOK_SECRET')
            if (pushSecret) await fetch(`${supabaseUrl}/functions/v1/send-push`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-webhook-secret': pushSecret },
              body: JSON.stringify({ custom: { title: '💸 Comprovante sem atendimento vinculado', body: `${pushName || phone}${valorSolto ? ` — R$ ${valorSolto}` : ''}\nNão achei reserva pra esse telefone. Confere no PicPay e vê a que se refere.`, url: '/admin-mensagens.html?app=1', tag: `prepay-solto-${phone}` } }) }).catch(() => {})
            return json({ ok: true, prepay_orphan: true })
          }
        }
      }
    }

    // Cliente mandou uma FOTO de referência (corte/barba/cor) em vez de texto — ver
    // describeReferenceImage acima. A legenda (imageMessage.caption) nunca era lida antes
    // disso, então mesmo uma foto COM legenda caía direto no skip de "mídia sem texto"
    // (silêncio total, pior que uma recusa educada).
    let imageDescribed = false
    if (!text && data?.message?.imageMessage) {
      const caption = String(data.message.imageMessage.caption || '').trim()
      // v29.122.0 — reusa a análise que o bloco de comprovante já fez (uma chamada de visão
      // por imagem, não duas). Só chama aqui quando aquele bloco não precisou olhar.
      const description = analiseImagemFeita
        ? analiseImagem
        : await describeReferenceImage(data?.key, data.message.imageMessage?.mimetype, evolutionApiUrl, evolutionApiKey, evolutionInstance)
      // Comprovante que chegou até aqui já foi tratado e respondido no bloco acima; se ainda
      // assim cair neste ponto (ex.: falha ao gravar), registra e cala — nunca responder a um
      // comprovante com o aviso de "não identifiquei um corte".
      if (description.startsWith('COMPROVANTE_PAGAMENTO')) {
        console.log('[whatsapp-webhook] comprovante identificado na imagem mas não vinculado — silêncio em vez do aviso de referência', phone)
        await admin.from('whatsapp_messages').insert({ phone, direction: 'in', body: '[comprovante recebido]' })
        return json({ ok: true, skipped: 'receipt_image' })
      }
      if (description === 'NAO_RELACIONADO') {
        // v29.43.0 — o aviso "nao consegui identificar sua foto" saiu 5x para o mesmo numero
        // em 24h e, no caso Guilherme Silva (18/08, 09:19), chegou entre o "1" da pesquisa e
        // o agradecimento — o cliente satisfeito leu uma frase sem pe nem cabeca. Regra:
        // se o cliente mandou TEXTO nos ultimos 2 minutos (a foto e um aparte de uma conversa
        // que ja anda), ou se esse mesmo aviso ja saiu ha menos de 30 minutos, registra a
        // foto e fica quieto. O aviso continua valendo para quem manda SO a foto, do nada.
        const [{ data: textoRecente }, { data: avisoRecente }] = await Promise.all([
          admin.from('whatsapp_messages').select('id').eq('phone', phone).eq('direction', 'in')
            .not('body', 'like', '[%').gte('created_at', new Date(Date.now() - 2 * 60 * 1000).toISOString()).limit(1),
          admin.from('whatsapp_messages').select('id').eq('phone', phone).eq('direction', 'out')
            .like('body', '%não consegui identificar nela um corte%').gte('created_at', new Date(Date.now() - 30 * 60 * 1000).toISOString()).limit(1),
        ])
        // v29.293.0 — caso Rafael (13/10/2026, 15h27): três fotos no mesmo segundo, três avisos iguais —
        // as três chamadas checaram o "aviso recente" antes de qualquer uma ter enviado. Agora cada foto se
        // registra ANTES e só a primeira do lote (90 s) pode responder.
        const { data: fotoMinha } = await admin.from('whatsapp_messages')
          .insert({ phone, direction: 'in', body: '[foto recebida, sem relação com corte/barba/cor identificada]' }).select('id').single()
        const { data: fotosDoLote } = await admin.from('whatsapp_messages').select('id')
          .eq('phone', phone).eq('direction', 'in').like('body', '[foto recebida, sem relação%')
          .gte('created_at', new Date(Date.now() - 90 * 1000).toISOString())
          .order('created_at', { ascending: true }).order('id', { ascending: true }).limit(1)
        const primeiraDoLote = !fotoMinha?.id || !fotosDoLote?.length || fotosDoLote[0].id === fotoMinha.id
        // v29.319.0 — caso Thiago (29/10/2026, 11h09): o Juliano estava conversando com ele pelo celular, chegou uma
        // foto e a JuIA respondeu "Bom dia! Recebi sua foto, mas não consegui identificar…" no meio da conversa dos
        // dois. Com o Juliano na conversa (takeover ativo ou mensagem dele nos últimos 15 min), a foto fica registrada
        // e ninguém responde por ele.
        const [{ data: convFoto }, { data: juliaoRecente }] = await Promise.all([
          admin.from('whatsapp_conversations').select('human_takeover,human_takeover_at').eq('phone', phone).maybeSingle(),
          admin.from('whatsapp_messages').select('id').eq('phone', phone).eq('direction', 'out').eq('sent_by', 'human')
            .gte('created_at', new Date(Date.now() - 15 * 60 * 1000).toISOString()).limit(1),
        ])
        const julianoNaConversa = isTakeoverActive(convFoto) || Boolean(juliaoRecente?.length)
        const silencioso = julianoNaConversa || !primeiraDoLote || (textoRecente && textoRecente.length > 0) || (avisoRecente && avisoRecente.length > 0)
        if (!silencioso) {
          await sendWhatsapp(phone, `${greetingNow()}! 😊 Recebi sua foto, mas não consegui identificar nela um corte, barba ou coloração. Pode me contar com palavras o que você gostaria?`)
        } else {
          console.log('[whatsapp-webhook] foto nao relacionada: aviso suprimido (conversa em andamento, aviso recente ou outra foto do mesmo lote)', phone)
        }
        return json({ ok: true, skipped: 'image_not_related' })
      } else if (description) {
        // v29.82.0 (caso Rodrigo, 27/08 12h35): cliente COM horário marcado mandou selfie
        // de referência e a JuIA respondeu com o MENU de barba (venda) — sendo que a barba
        // já estava no agendamento dele; o áudio seguinte repetiu o menu e caiu no "me
        // embolei". Foto de referência de quem já tem horário não é intenção de compra: é
        // material pro atendimento. Guarda no agendamento, agradece e avisa o Juliano —
        // sem menu, sem passar pelo modelo.
        const { data: proxRef } = await admin.rpc('phone_upcoming_bookings', { p_phone: phone })
        const bRef = Array.isArray(proxRef) && proxRef.length ? proxRef[0] : null
        if (bRef) {
          const quandoRef = `${String(bRef.booking_date).split('-').reverse().slice(0, 2).join('/')} às ${String(bRef.start_time).slice(0, 5)}`
          await admin.from('whatsapp_messages').insert({ phone, direction: 'in', body: `[foto de referência recebida: ${description.slice(0, 140)}]` })
          const { data: bNota } = await admin.from('bookings').select('notes').eq('id', bRef.id).maybeSingle()
          const notaRef = `Foto de referência no WhatsApp (${new Date().toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' })}): ${description.slice(0, 160)}${caption ? ` — legenda do cliente: "${caption.slice(0, 80)}"` : ''}`
          await admin.from('bookings').update({ notes: `${String(bNota?.notes || '').trim()} [${notaRef}]`.trim() }).eq('id', bRef.id)
          await sendWhatsapp(phone, `Boa! 📸 Recebi sua foto e já deixei guardada como referência pro seu horário de ${quandoRef}. O Juliano vai dar uma olhada antes de te atender 😉`)
          const pushSecret = Deno.env.get('PUSH_WEBHOOK_SECRET')
          if (pushSecret) await fetch(`${supabaseUrl}/functions/v1/send-push`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-webhook-secret': pushSecret },
            body: JSON.stringify({ custom: { title: '📸 Foto de referência recebida', body: `${pushName || phone} mandou foto pro atendimento de ${quandoRef} — dá uma olhada no WhatsApp.`, url: `/admin-agenda.html?data=${bRef.booking_date}&app=1`, tag: `ref-photo-${bRef.id}` } }) }).catch(() => {})
          return json({ ok: true, reference_saved: bRef.id })
        }
        // v29.294.0 (caso Bruno): sem "corte/barba/cor" aqui — o "barba" do cabeçalho virava Barba Express.
        text = `Cliente enviou uma foto de referência. Descrição da imagem: ${description}${caption ? ` Legenda que o cliente escreveu junto: "${caption}"` : ''}`
        imageDescribed = true
      } else {
        const fallback = `${greetingNow()}! 😊 Recebi sua foto, mas no momento não consigo analisar imagens de referência por aqui — poderia descrever com palavras o que você gostaria? Assim já te ajudo certinho.`
        await sendWhatsapp(phone, fallback)
        await admin.from('whatsapp_messages').insert({ phone, direction: 'in', body: '[foto recebida, não foi possível analisar]' })
        return json({ ok: true, skipped: 'image_not_analyzed' })
      }
    }

    // v29.92.0 — carrinho/produto do catalogo vira texto ANTES do beco sem saida abaixo
    // (ver catalogoParaTexto no topo). O console.log guarda o formato cru que a Evolution
    // mandou: no primeiro carrinho real da pra conferir nos logs se os nomes dos itens vem
    // junto e, se vierem, afinar a leitura com dado de verdade em vez de suposicao.
    // v29.448.0: contato compartilhado (número pedido para cancelar o horário de outra pessoa) vira texto.
    if (!text) text = contatoParaTexto(data?.message)

    if (!text) {
      const doCatalogo = catalogoParaTexto(data?.message)
      if (doCatalogo) {
        text = doCatalogo
        console.log(JSON.stringify({ tag: 'catalogo_pedido', phone, tipos: Object.keys(data?.message || {}), order: data?.message?.orderMessage ?? null, product: data?.message?.productMessage ?? null }))
      }
    }

    if (!text) {
      await admin.from('whatsapp_messages').insert({ phone, direction: 'in', body: '[mídia ou mensagem sem texto]' })
      return json({ ok: true, skipped: 'no_text' })
    }

    // Registra a mensagem individual no histórico ANTES de agrupar — o histórico mostra
    // cada mensagem real como o cliente mandou, mesmo que a IA processe várias juntas.
    // v29.74.0: o created_at do BANCO desta mensagem vira a régua de obsolescência (ver
    // comentário no processBuffered) — por isso o .select() aqui.
    const { data: inboundRow } = await admin
      .from('whatsapp_messages')
      .insert({ phone, direction: 'in', body: imageDescribed ? `📷 ${text}` : audioTranscribed ? `🎙️ ${text}` : text })
      .select('created_at')
      .single()
    // O +1 é obrigatório: o created_at do Postgres tem MICROssegundos e o Date do JS trunca
    // pra milissegundos — sem o ajuste, a régua fica fração de ms ANTES da própria mensagem
    // e a resposta é descartada como obsoleta pela mensagem que a gerou (pego no teste de
    // produção de 26/08: "resposta descartada" com uma única mensagem na conversa).
    const inboundStampMs = inboundRow?.created_at ? new Date(inboundRow.created_at).getTime() + 1 : Date.now()

    // Buffer/debounce: junta esta mensagem com qualquer outra que ainda esteja "fresca"
    // (chegou nos últimos DEBOUNCE_MS) pro mesmo telefone, espera um pouco, e só a
    // invocação que continuar sendo "a mais recente" depois da espera de fato processa
    // o texto combinado — as outras (mensagens que já foram superadas por uma mais nova)
    // saem silenciosamente, sem responder nada (a próxima que vencer responde por todas).
    const { data: beforeBuffer } = await admin.from('whatsapp_conversations').select('buffer_text, last_message_at').eq('phone', phone).maybeSingle()
    // Conversa parada há mais de STALE_CONVERSATION_MS: zera o state ANTES de processar,
    // pra JuIA começar do zero (sem data/serviço de uma conversa de dias atrás). A decisão
    // é tomada aqui (antes do upsert tocar last_message_at) — mensagens picadas em sequência
    // não re-zeram, porque a partir da primeira o last_message_at já fica recente.
    const staleConversation = beforeBuffer?.last_message_at
      ? Date.now() - new Date(beforeBuffer.last_message_at).getTime() > STALE_CONVERSATION_MS
      : false
    const combinedSoFar = beforeBuffer?.buffer_text && !staleConversation ? `${beforeBuffer.buffer_text}\n${text}` : text
    const myStamp = new Date().toISOString()
    await admin.from('whatsapp_conversations').upsert({
      phone,
      buffer_text: combinedSoFar,
      buffer_updated_at: myStamp,
      last_message_at: myStamp,
      updated_at: myStamp,
      ...(staleConversation ? { state: {} } : {}),
    }, { onConflict: 'phone' })

    // v28.30.1: o debounce (espera de DEBOUNCE_MS) e todo o processamento que vem depois
    // (IA + envio da resposta) agora rodam em segundo plano via EdgeRuntime.waitUntil, DEPOIS
    // de já termos respondido "ok" pro Evolution API. Motivo: manter a requisição HTTP presa
    // por 6s+ (debounce sozinho já são 6s, fora IA e envio) arriscava ser cortada pelo lado
    // de quem chama o webhook antes de terminar — a mensagem já tinha sido gravada (linha
    // acima), mas a função nunca chegava a responder, e por fora parecia silêncio total.
    // Foi exatamente o que aconteceu na madrugada/manhã de 31/07/2026: várias conversas
    // (inclusive uma resposta simples de "Satisfeito") ficaram sem resposta nenhuma por
    // horas, até o Juliano assumir na mão. Com o ack imediato abaixo, o debounce continua
    // esperando os 6s pra juntar mensagens picadas — só não trava mais a conexão do webhook.
    const processBuffered = async () => {
      try {
        await new Promise((r) => setTimeout(r, DEBOUNCE_MS))

        const { data: afterWait } = await admin.from('whatsapp_conversations').select('buffer_updated_at, buffer_text, human_takeover, human_takeover_at').eq('phone', phone).maybeSingle()
        // BUG CORRIGIDO (v28.30.2): comparar as duas datas como TEXTO nunca batia — o JS grava
        // "...207Z" e o PostgREST devolve "...207+00:00" — então TODA invocação se achava
        // "superada" e ninguém nunca respondia (silêncio total de 31/07/2026, o dia inteiro).
        // Compara como instante numérico (epoch ms), que é imune ao formato.
        const stampMs = new Date(myStamp).getTime()
        const bufferVazio = !afterWait?.buffer_updated_at
        const storedMs = bufferVazio ? NaN : new Date(afterWait!.buffer_updated_at).getTime()

        if (!bufferVazio && storedMs !== stampMs) {
          // Uma mensagem mais nova chegou enquanto esperávamos — ela (ou a próxima depois
          // dela) é responsável por processar o texto combinado. Esta invocação não responde.
          return
        }

        // v28.69.0 — BURACO REAL (caso Walter, 07/08/2026): o buffer podia estar NULO aqui,
        // porque outra invocação em voo já tinha limpado. `storedMs` virava NaN, o teste
        // `storedMs !== stampMs` dava true e esta invocação desistia em SILÊNCIO — mas quem
        // limpou o buffer processou o texto ANTERIOR, não este. Resultado: a mensagem do
        // cliente morria sem resposta e sem erro em log nenhum (o cliente mandou "Corte +
        // lavagem" e ficou 1h esperando).
        // Regra nova: buffer vazio NÃO é motivo pra desistir. Só desiste se já saiu uma
        // resposta DEPOIS desta mensagem — aí sim alguém cobriu por nós. Sem isso, responde,
        // porque silêncio é pior que uma eventual mensagem repetida.
        if (bufferVazio) {
          const { data: jaRespondido } = await admin
            .from('whatsapp_messages')
            .select('id')
            .eq('phone', phone)
            .eq('direction', 'out')
            .gte('created_at', new Date(stampMs).toISOString())
            .limit(1)
          if (jaRespondido && jaRespondido.length > 0) return
          console.warn('[whatsapp-webhook] buffer vazio sem resposta enviada — assumindo o processamento', phone)
        }

        // Somos a mensagem "mais recente" depois da espera — reivindica o buffer completo
        // (pode ter crescido mais do que só esta mensagem, se chegaram picadas antes) e limpa.
        text = afterWait?.buffer_text || text
        // v29.45.0 — caso Leticia (18/08/2026, 18:59): ela mandou "amanhã por volta das 19h",
        // 7s depois "ele chega do trabalho...", 12s depois "até um pouco antes dá certo". Cada
        // uma chegou DEPOIS do buffer anterior já ter sido reivindicado e limpo, então as duas
        // primeiras respostas foram descartadas como obsoletas (certo) — mas a terceira
        // processou SÓ "até um pouco antes dá certo" e perguntou "manhã, tarde ou fim do dia?"
        // ignorando o 19h que ela já tinha dito. "Quem processa a nova responde por todas" só
        // é verdade se a nova carregar o texto das que ficaram sem resposta. Aqui junta as
        // mensagens de entrada que chegaram depois da última saída (bot ou humano) nos
        // últimos 3 min. Número solto (1/2/3) fica sozinho: é resposta a pergunta numerada.
        try {
          const bareNumber = /^\s*\d{1,2}\s*$/.test(text)
          if (!bareNumber) {
            const { data: lastOutRow } = await admin
              .from('whatsapp_messages')
              .select('created_at')
              .eq('phone', phone)
              .eq('direction', 'out')
              .order('created_at', { ascending: false })
              .limit(1)
              .maybeSingle()
            // v29.276.0 — caso Samuel (07/10/2026, 06h26): o "Sim" que reservou o horário foi juntado de
            // novo à mensagem seguinte ("Fica quanto tudo"), porque a resposta da reserva ainda não tinha
            // saído — e virou "sim" à oferta da lavagem. O que outro turno já processou não volta.
            const { data: convProc } = await admin.from('whatsapp_conversations').select('processed_until').eq('phone', phone).maybeSingle()
            const processadoMs = convProc?.processed_until ? new Date(convProc.processed_until).getTime() : 0
            const desdeMs = Math.max(lastOutRow ? new Date(lastOutRow.created_at).getTime() : 0, processadoMs, Date.now() - 3 * 60 * 1000)
            const { data: semResposta } = await admin
              .from('whatsapp_messages')
              .select('body, created_at')
              .eq('phone', phone)
              .eq('direction', 'in')
              .gt('created_at', new Date(desdeMs).toISOString())
              .lt('created_at', new Date(stampMs).toISOString())
              .order('created_at', { ascending: true })
              .limit(6)
            const jaNoTexto = new Set(text.split('\n').map((s) => s.trim()))
            const extras = (semResposta || [])
              .map((m) => String(m.body || '').replace(/^(📷|🎙️)\s*/, '').trim())
              .filter((b) => b && !b.startsWith('[') && !jaNoTexto.has(b))
            if (extras.length) {
              text = `${extras.join('\n')}\n${text}`
              console.log('[whatsapp-webhook] juntando mensagens sem resposta ao texto atual', phone, extras.length)
            }
          }
        } catch (_e) { /* melhor responder só a atual do que não responder */ }
        // A partir daqui, qualquer mensagem NOVA do cliente torna esta resposta obsoleta.
        // v29.74.0 (caso Michele, 25/08/2026, 10h37): a régua era Date.now() DESTE instante —
        // mas entre o carimbo da mensagem processada e este ponto passam ~6s (debounce +
        // leituras). "Qual o valor?" chegou DENTRO dessa janela, ficou aquém da régua, e a
        // resposta da mensagem anterior (nascida velha, sem o preço) foi enviada mesmo assim —
        // duas respostas simultâneas e a pergunta do preço engolida. A régua certa é o
        // created_at (do banco) da última mensagem coberta por este processamento: tudo que
        // chegar depois DELA torna esta resposta obsoleta. O texto combinado nunca contém
        // mensagem mais nova que a própria (uma mais nova teria stamp maior e este turno
        // desistiria no teste do buffer acima), então a régua é exatamente inboundStampMs.
        obsoleteCutoffMs = inboundStampMs
        // processed_until (v29.276.0): tudo que entrou até a última mensagem deste turno já tem dono.
        const { data: procAntes } = await admin.from('whatsapp_conversations').select('processed_until').eq('phone', phone).maybeSingle()
        processadoAntes = procAntes?.processed_until ?? null
        processadoPorEste = new Date(inboundStampMs).toISOString()
        await admin.from('whatsapp_conversations').update({ buffer_text: null, buffer_updated_at: null, processed_until: processadoPorEste }).eq('phone', phone)
        // v29.17.1 — caso Helder (13/08/2026): mensagem morreu em silêncio total entre o ack e a
        // chamada da IA, sem UM log sequer pra dizer onde. Marcos de log baratos no caminho feliz:
        // se o silêncio se repetir, o último marco presente diz exatamente onde parou.
        console.log('[whatsapp-webhook] marco:processando', phone, 'chars', String(text || '').length)

        // v28.31.1: checagem de human_takeover MOVIDA pra cá, antes de tudo — bug real
        // (Lucas, 31/07/2026): o Juliano assumiu a conversa pessoalmente (respondeu do
        // próprio WhatsApp), mas as mensagens seguintes do cliente ainda caíam na pesquisa
        // de satisfação pendente ("Não entendi... satisfeito ou insatisfeito?"), porque essa
        // checagem só rodava DEPOIS da pesquisa/lead — um "Isso", "kkkk" ou qualquer resposta
        // curta do cliente disparava a pesquisa por cima da conversa que o Juliano já estava
        // conduzindo. Agora, se o Juliano está no controle, a JuIA nem olha pra pesquisa,
        // lead ou IA — só atualiza o carimbo de hora e sai, em silêncio.
        const { data: conversation } = await admin
          .from('whatsapp_conversations')
          .select('state, human_takeover, human_takeover_at')
          .eq('phone', phone)
          .maybeSingle()

        // v29.17.0 — caso Robson: a pergunta mais recente do PRÓPRIO bot tem prioridade.
        // Se a JuIA está no meio de uma confirmação crítica (cancelar/remarcar/trocar
        // serviço/produtos — os pending_* do state dela), a resposta curta do cliente
        // ("sim"/"não") pertence a ELA: a pesquisa de satisfação, o convite de retorno,
        // a lista de espera e a pesquisa de lead não podem atropelar. Sem isso, o "Sim"
        // do cancelamento caiu na pesquisa pendente e o agendamento errado ficou de pé.
        const aiState = (conversation?.state || {}) as Record<string, unknown>
        // v29.191.0 — número pessoal do Juliano (pedido dele, 15/09/2026): ele usa o WhatsApp da
        // barbearia como bloco de notas (manda pra si links, fotos, telefones) e a JuIA respondia a
        // tudo — até marcou um corte de teste e respondeu em espanhol a um link. state.juia_muted=true
        // = a mensagem fica guardada e a JuIA fica quieta: sem resposta, sem push, sem lead, sem
        // pesquisa. Liga/desliga direto no state da conversa (whatsapp_conversations).
        if (aiState.juia_muted === true) {
          console.log('[whatsapp-webhook] juia_muted: guardado sem resposta', phone)
          return json({ ok: true, muted: true })
        }
        // v29.399.0 — o juia_muted de 15/09 do celular particular do Juliano sumiu: o state da conversa é regravado
        // por vários caminhos e a flag se perdeu. Segunda trava, que não depende do state: telefone cadastrado em
        // professionals (Juliano e Dwight) nunca é tratado como cliente pela JuIA (pedido do Juliano, 04/12/2026).
        {
          const k8 = String(phone).replace(/\D/g, '').slice(-8)
          const { data: equipe } = await admin.from('professionals').select('id').like('phone', `%${k8}`).limit(1)
          if (k8.length === 8 && equipe && equipe.length) {
            console.log('[whatsapp-webhook] telefone da equipe: guardado sem resposta', phone)
            return json({ ok: true, muted: true, equipe: true })
          }
        }
        // v29.141.0 — registro único da JuIA (state.last_question, ver PERGUNTAS em ju-ia-site):
        // qualquer pergunta aberta dela — confirmação do serviço de sempre, oferta 1/2, escolha
        // de encaixe, lista de espera — tem a mesma prioridade que cancelar/remarcar tinham
        // aqui. Sem isso o "1" da oferta pós-reserva caía numa pesquisa de ontem. O Pix fica
        // de fora (é oferta passiva, não pergunta).
        // v29.262.0 — caso Mauricio (29/09/2026, 13h05): a pergunta "Quer já deixar o próximo
        // reservado?" de 17/09 ficou aberta no estado (ele nunca respondeu) e, doze dias depois, o
        // "2" ("Agora não") do convite de retorno de hoje foi tratado como resposta a ELA — o
        // interceptador do convite foi pulado e a JuIA ofereceu horário a quem disse não. Pergunta
        // aberta vale por 24 h; depois disso, e sempre que um convite mais novo saiu depois dela,
        // a pergunta mais recente é a que manda.
        const lqAtMs = aiState.last_question && typeof aiState.last_question === 'object'
          ? Date.parse(String((aiState.last_question as Record<string, unknown>).at || ''))
          : NaN
        const lqVencida = Number.isFinite(lqAtMs) && Date.now() - lqAtMs > 24 * 3600 * 1000
        const perguntaAbertaJuIA = aiState.last_question && typeof aiState.last_question === 'object' && !lqVencida
          ? String((aiState.last_question as Record<string, unknown>).kind || '')
          : ''
        const juiaAwaitingAnswer = !!(
          aiState.pending_cancel_booking_id ||
          (Array.isArray(aiState.pending_cancel_options) && (aiState.pending_cancel_options as unknown[]).length > 0) || // v29.45.0 lista "qual cancelar?"
          aiState.pending_reschedule_booking_id ||
          aiState.pending_reschedule_new_date ||
          aiState.pending_products_summary ||
          aiState.pending_change_service_new_name ||
          (perguntaAbertaJuIA && perguntaAbertaJuIA !== 'pix')
        )
        // v29.262.0 (caso Mauricio) — a única trava da JuIA é a pergunta aberta (last_question), e o
        // convite de retorno saiu DEPOIS dela: o número responde ao convite, que é a pergunta mais nova.
        // Cancelar/remarcar/produtos/troca de serviço pendentes continuam travando sempre.
        const juiaBloqueiaConvite = (inv: any) => {
          if (!juiaAwaitingAnswer) return false
          const soPerguntaAberta = !(aiState.pending_cancel_booking_id ||
            (Array.isArray(aiState.pending_cancel_options) && (aiState.pending_cancel_options as unknown[]).length > 0) ||
            aiState.pending_reschedule_booking_id || aiState.pending_reschedule_new_date ||
            aiState.pending_products_summary || aiState.pending_change_service_new_name)
          const conviteDepois = Number.isFinite(lqAtMs) && Date.parse(String(inv?.sent_at || '')) > lqAtMs
          return !(soPerguntaAberta && conviteDepois)
        }

        // v29.43.4 — caso Adriano (17/08): convite de retorno e recuperacao da pesquisa sairam
        // com 1 segundo de diferenca; o "1" dele foi lido como convite (reservou 11/09) quando
        // era da pesquisa. Quando um numero solto chega com as DUAS perguntas em aberto, a JuIA
        // pergunta "pesquisa ou retorno?" (ver bloco antes do interceptador do convite) e guarda
        // o numero. Aqui trata a resposta: a palavra escolhida vira o alvo e o numero guardado
        // volta a ser o texto — como se o cliente tivesse citado a pergunta certa.
        const disamb = aiState.pending_disambiguation as { number?: string; at?: string } | undefined
        if (disamb && disamb.number && !quotedTarget) {
          const dn = normalize(text).trim()
          const escolheuPesquisa = /pesquis|satisf|atendimento|avalia/.test(dn)
          const escolheuRetorno = /retorn|reserv|agend|horari|marcar/.test(dn)
          const fresh = disamb.at ? Date.now() - new Date(disamb.at).getTime() < 24 * 3600 * 1000 : false
          const { pending_disambiguation: _pd, ...restState } = aiState as Record<string, unknown>
          await admin.from('whatsapp_conversations').update({ state: restState, updated_at: new Date().toISOString() }).eq('phone', phone)
          if (fresh && (escolheuPesquisa || escolheuRetorno)) {
            quotedTarget = escolheuPesquisa ? 'survey' : 'invite'
            text = String(disamb.number)
            console.log('[whatsapp-webhook] desambiguacao resolvida', phone, quotedTarget, text)
          }
        }

        // v29.233.0 — "SAIR" (mensagem de lançamento do Clube do Ju e qualquer novidade): a pessoa sai da
        // lista de marketing na hora (customer_profiles.marketing_opt_out_at) e recebe a confirmação.
        // Mensagem do próprio agendamento (confirmação, lembrete, comprovante) continua: é serviço, não
        // novidade. Só a palavra sozinha conta — "vou sair mais cedo" não é pedido de descadastro.
        if (/^\s*(sair|parar|pare|descadastrar|remover|nao quero (mais )?receber( mais)?( mensagens| novidades)?)\s*[.!]*\s*$/.test(normalize(String(text || '')))) {
          const agoraOptOut = new Date().toISOString()
          const chave8 = String(phone).replace(/\D/g, '').slice(-8)
          await admin.from('whatsapp_messages').insert({ phone, direction: 'in', body: String(text || '') })
          await admin.from('customer_profiles').update({ marketing_opt_out_at: agoraOptOut }).eq('phone_key', chave8).is('marketing_opt_out_at', null)
          const { data: mkOpt } = await admin.rpc('phone_match_key', { p_phone: phone })
          if (mkOpt) await admin.from('club_announcements').update({ status: 'pulada', sent_at: agoraOptOut, error: 'pediu SAIR' }).eq('phone_mkey', String(mkOpt)).eq('status', 'fila')
          await sendWhatsapp(phone, 'Pronto, você não vai mais receber novidades da barbearia. As mensagens dos seus agendamentos, como confirmação e lembrete, continuam chegando normalmente.', true)
          return json({ ok: true, opt_out: true })
        }

        // v29.339.0 — caso seu José (03/11/2026): o Juliano respondeu pelo celular às 15h04 e, às 19h04, a JuIA
        // voltou a responder ("Não encontrei nenhum agendamento...") porque o silêncio vencia em 3 h. Pedido do
        // Juliano (04/11): se ele falou com o cliente HOJE, a JuIA fica calada até o fim do dia (o push continua
        // avisando ele). Só vale com a bandeira ainda ligada: o comprovante, o aniversário e as outras mensagens
        // automáticas desligam a bandeira ao sair, e aí a resposta do cliente (o "1" da pesquisa) é da JuIA.
        let stillActive = isTakeoverActive(conversation)
        if (!stillActive && conversation?.human_takeover) {
          const { data: humanoHoje } = await admin.from('whatsapp_messages').select('id').eq('phone', phone)
            .eq('direction', 'out').eq('sent_by', 'human').gte('created_at', startOfTodaySP()).limit(1)
          stillActive = Boolean(humanoHoje?.length)
          if (stillActive) console.log('[whatsapp-webhook] Juliano falou hoje: JuIA segue calada', phone)
        }
        await admin.from('whatsapp_conversations').upsert({
          phone,
          state: conversation?.state || {},
          human_takeover: stillActive,
          human_takeover_at: stillActive ? (conversation?.human_takeover_at || new Date().toISOString()) : null,
          last_message_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        }, { onConflict: 'phone' })

        // v29.12.0 — caso Deisler (11/08/2026): o Juliano mandou o pedido de avaliação do
        // próprio celular (o que liga o human_takeover por 3h) e, 1 minuto depois, o cliente
        // perguntou quantos cortes faltavam pro corte grátis. A JuIA sabe responder isso
        // (intent 'loyalty'), mas ficou calada por causa do takeover — CORRETO, porque quem
        // está conduzindo é o Juliano — só que ninguém avisou ele, e a pergunta morreu ali.
        // Silêncio continua sendo a regra (a JuIA nunca fala por cima dele), mas agora ele
        // recebe um push com a pergunta pra decidir se responde. Deduplicado por 10 min em
        // integration_alerts pra uma conversa animada não virar chuva de notificação.
        // v29.63.0 — caso Plinio (22/08/2026, sábado, 08h48): "quero falar com o barbeiro" →
        // handoff (JuIA muda) → ele emendou "2 cortes masculinos e 1 infantil / hoje à tarde /
        // tem disponibilidade?" e ficou 25 MINUTOS no vácuo, porque o Juliano estava na
        // cadeira (Augusto, 9h). Só o watchdog das 9h15 destravou, com um texto genérico.
        // Regra nova: se o takeover nasceu do handoff da PRÓPRIA JuIA e o Juliano ainda não
        // escreveu nada desde então, pergunta de agenda/preço do cliente é respondida pela
        // JuIA na hora (com a ressalva de que o Juliano está atendendo) — e o takeover é
        // liberado. Takeover que nasceu de mensagem do Juliano (caso Deisler) continua mudo.
        let takeoverAssumidoPelaJuia = false
        if (stillActive) {
          const perguntaDeAgenda = /horari|dispon|agend|marcar|vaga|encaix|pre[c]o|valor|quanto|hoje|amanha|cort|barb/.test(normalize(text || ''))
          if (perguntaDeAgenda && conversation?.human_takeover_at) {
            const { data: humanOut } = await admin.from('whatsapp_messages').select('id').eq('phone', phone).eq('direction', 'out').eq('sent_by', 'human')
              .gte('created_at', conversation.human_takeover_at).limit(1)
            if (!humanOut || !humanOut.length) {
              takeoverAssumidoPelaJuia = true
              await admin.from('whatsapp_conversations').update({ human_takeover: false, human_takeover_at: null, updated_at: new Date().toISOString() }).eq('phone', phone)
              console.log('[whatsapp-webhook] takeover sem resposta humana: JuIA assume a pergunta de agenda', phone)
            }
          }
        }
        // v29.190.0 — caso Matheus (14/09/2026, 12h05): o "2" da pesquisa liga o human_takeover e
        // manda o menu (1 reparo · 2 ressarcimento · 3 sugestão). A resposta dele ("Boa tarde, 1" e,
        // um minuto depois, "Foi satisfeito.") caía AQUI, no silêncio do takeover — o interceptador
        // do menu, mais abaixo, nunca rodava. Ele ficou sem resposta nenhuma por um dia. Com
        // pending_unsat em aberto, a mensagem é resposta ao menu: não silencia.
        const unsatPendente = !!((aiState.pending_unsat as { token?: string } | undefined)?.token)
        if (stillActive && !takeoverAssumidoPelaJuia && !unsatPendente) {
          // v29.359.0 — pergunta de endereço fura o silêncio (decisão do Juliano, 13/11/2026; ver
          // _shared/localizacao.ts). Só a localização, uma vez por dia; o silêncio e o push continuam.
          try {
            const { data: locHoje } = await admin.from('whatsapp_messages').select('id').eq('phone', phone)
              .eq('direction', 'out').like('body', '%maps.app.goo.gl%').gte('created_at', startOfTodaySP()).limit(1)
            const blocoLoc = localizacaoNoSilencio(normalize(String(text || '')), Boolean(locHoje?.length))
            if (blocoLoc) {
              await sendWhatsapp(phone, blocoLoc, true)
              console.log('[whatsapp-webhook] endereço respondido durante o silêncio', phone)
            }
          } catch (locError) {
            console.error('[whatsapp-webhook] localizacao no silencio', locError)
          }
          try {
            const alertKey = `takeover_msg_${phone}`
            const { data: lastAlert } = await admin
              .from('integration_alerts')
              .select('last_alerted_at')
              .eq('alert_key', alertKey)
              .maybeSingle()
            const lastAlertMs = lastAlert?.last_alerted_at ? new Date(lastAlert.last_alerted_at).getTime() : 0
            const pushSecret = Deno.env.get('PUSH_WEBHOOK_SECRET')
            if (pushSecret && Date.now() - lastAlertMs > TAKEOVER_PUSH_COOLDOWN_MS) {
              const { data: profile } = await admin.rpc('get_customer_commercial_context', { p_phone: phone }).then(
                (r: any) => ({ data: Array.isArray(r?.data) ? r.data[0] : r?.data }),
                () => ({ data: null }),
              )
              const who = profile?.customer_name || phone
              await fetchWithTimeout(`${supabaseUrl}/functions/v1/send-push`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'x-webhook-secret': pushSecret },
                body: JSON.stringify({
                  custom: {
                    title: '💬 Cliente te escreveu (você assumiu a conversa)',
                    body: `${who}: "${String(text || '[mensagem sem texto]').slice(0, 120)}" — a JuIA está em silêncio porque você respondeu por último.`,
                    url: '/admin-atendimento.html?app=1',
                    tag: `takeover-msg-${phone}`,
                  },
                }),
              }).catch((error) => console.error('[whatsapp-webhook] takeover push', error))
              await admin.from('integration_alerts').upsert({
                alert_key: alertKey,
                last_value: { phone, text: String(text || '').slice(0, 200) },
                last_checked_at: new Date().toISOString(),
                last_alerted_at: new Date().toISOString(),
                updated_at: new Date().toISOString(),
              }, { onConflict: 'alert_key' })
            }
          } catch (takeoverPushError) {
            console.error('[whatsapp-webhook] takeover push', takeoverPushError)
          }
          return
        }

        // v28.32.0: confirmação de presença automática (pedido do Juliano, 31/07/2026 à
        // noite) — checada ANTES da pesquisa de satisfação, mesmo raciocínio do fix do
        // human_takeover: uma resposta curta e transacional como essa não pode ser
        // atropelada por outra checagem. O pedido em si (texto + confirmation_requested_at)
        // é mandado pelo cron whatsapp-booking-confirmation; aqui só interpretamos a
        // resposta do cliente.
        const { data: pendingConfirmationRows } = await admin.rpc('find_pending_confirmation_by_phone', { p_phone: phone })
        const pendingConfirmation = Array.isArray(pendingConfirmationRows) ? pendingConfirmationRows[0] : pendingConfirmationRows

        // v29.86.0: o interceptador de presença também respeita juiaAwaitingAnswer (regra da
        // v29.17 — pergunta em aberto da PRÓPRIA JuIA tem prioridade). Pego no teste do caso
        // Walter: a JuIA perguntou "remarcar pra hoje às 18:30, certo? Responda sim" e o "Sim"
        // caiu aqui, confirmando presença no horário VELHO em vez de remarcar.
        if (pendingConfirmation && !juiaAwaitingAnswer && (!quotedTarget || quotedTarget === 'presence')) {
          const normalizedReply = normalize(text)
          const trimmedNormalized = normalizedReply.trim()
          // v29.428.0 — caso Marcelo (18/12/2026, 08h31): "tem alguma vaga hoje as 17:30?" levou o 1/2/3 de volta. Pedido de
          // vaga ou horário é pedido, não resposta torta ao lembrete: desce pra JuIA.
          const pedeVaga = /\b(vagas?|encaixe)\b|\b(tem|teria|tera|consegue|da pra|daria)\b.{0,25}\b(horarios?|hora|hoje|hj|amanha)\b/.test(trimmedNormalized)
          const ambiguousShortReply = trimmedNormalized.length <= 40 && !pedeVaga && !duvidaDeMudanca(trimmedNormalized)
          // v28.59.0 — menu numérico (1 confirmo / 2 remarcar / 3 cancelar), sugestão do
          // Juliano (caso Graziela). Números exatos seguem o mesmo padrão da pesquisa de
          // satisfação (^N com pontuação opcional); as palavras continuam valendo por
          // compatibilidade com quem responde por texto.
          // Remarcar checado PRIMEIRO: "não consigo nesse horário, quero remarcar" tem
          // negação E intenção de remarcar — cancelar aqui seria perder o cliente.
          // v29.86.0 (caso Walter, 28/08 11h40): "Consegue mudar para hj as 19:30?" não casava
          // (o regex exigia "mudar horário" literal), caía no re-ask do menu e forçou o cliente
          // no 3-cancelar. "mudar"/"trocar"/"passar pra" soltos dentro da confirmação de
          // presença são sempre remarcação.
          // v29.90.0 (caso Pedro, "1111!!"): dígito repetido conta como o dígito em TODOS os
          // menus numerados — cliente animado repete a tecla.
          // v29.195.1 — caso Sr. Magno (16/09/2026, 15h09): "1.  Mas qto o cabelo so vou cortar nao vou
          // pintar depilacao nas orelhas e depilacao nasal ok podemos fazer" = CONFIRMO, e tirem a
          // Pigmentação. Cancelar era checado antes de confirmar e o regex casava o "nao vou" de
          // "nao vou pintar": horário de amanhã cancelado, oferta de outro horário COM a Pigmentação,
          // e "não encontrei nenhum agendamento" quando ele reclamou. Agora a leitura mora em
          // _shared/confirmacao-presenca.ts (testada): número na frente decide; sem número, remarcar
          // antes de cancelar, e negação sobre SERVIÇO ("nao vou pintar", "sem barba", "so vou cortar")
          // nunca cancela — só negação sobre VIR.
          // v29.274.11 (caso Tony): o dia do horário entra na leitura — "amanhã eu vou aí" confirma o de
          // amanhã, mas sobre um horário de hoje é outra conversa (vai pra JuIA).
          const hojeConfSP = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date())
          const acaoConfirmacao = lerRespostaConfirmacao(normalizedReply, String(pendingConfirmation.booking_date).slice(0, 10) === hojeConfSP ? 'hoje' : 'amanha')
          const isReschedule = acaoConfirmacao === 'reschedule'
          const isDecline = acaoConfirmacao === 'decline'
          const isConfirm = acaoConfirmacao === 'confirm'

          if (isReschedule) {
            // v29.86.0: se a mensagem JÁ traz o dia/horário novo ("mudar para hoje às 19:30"),
            // não pede de novo — deixa descer pro fluxo da JuIA, que remarca com o dado que
            // veio (o agendamento continua confirmado até a remarcação acontecer). Só quando
            // falta o destino é que a resposta curta de orientação faz sentido.
            const jaTrouxeDiaOuHora = /\d{1,2}[:h]\d{0,2}\b/.test(normalizedReply) || /\b(hoje|amanha|segunda|terca|quarta|quinta|sexta|sabado|domingo)\b/.test(normalizedReply)
            if (!jaTrouxeDiaOuHora) {
              // Só orienta e devolve pro fluxo normal da JuIA — ela já sabe remarcar
              // (intent reschedule + phone_reschedule_booking, que desde a migration 090
              // marca o horário novo como confirmado).
              // v29.239.0 (caso Guilherme, 26/09/2026, 07h39): ele mandou "2", recebeu este pedido e
              // respondeu "15:00" — que caiu de novo AQUI (a confirmação continuava pendente) e voltou o
              // menu 1/2/3. Mandou "2" outra vez, mesma coisa; o Juliano remarcou na mão. Deixando o
              // pending_reschedule no estado, juiaAwaitingAnswer fica verdadeiro e a próxima fala vai
              // pra JuIA, que remarca (hora solta = mesmo dia do horário dele).
              try {
                const { data: convRow } = await admin.from('whatsapp_conversations').select('state').eq('phone', phone).maybeSingle()
                const st = (convRow?.state && typeof convRow.state === 'object') ? convRow.state as Record<string, unknown> : {}
                await admin.from('whatsapp_conversations').update({ state: { ...st, pending_reschedule_booking_id: pendingConfirmation.id, date: String(pendingConfirmation.booking_date).slice(0, 10), time: null, completed: false, last_question: { kind: 'reschedule', at: new Date().toISOString(), reply: 'Me diz o dia e o horário que ficam melhores' } }, updated_at: new Date().toISOString() }).eq('phone', phone)
              } catch (e) { console.error('[whatsapp-webhook] pending_reschedule da confirmação', e) }
              await sendWhatsapp(phone, 'Sem problema! 🔄 Me diz o dia e o horário que ficam melhores pra você que eu já remarco por aqui mesmo.')
              return
            }
          }

          if (isDecline) {
            const { data: cancelledRows, error: cancelError } = await admin.rpc('whatsapp_cancel_booking', { p_phone: phone, p_booking_id: pendingConfirmation.id })
            const cancelled = Array.isArray(cancelledRows) ? cancelledRows[0] : cancelledRows
            if (!cancelError && cancelled) {
              // v29.186.0 (caso Helder, 11/09/2026, 13h43): "3 — Preciso cancelar" recebia "se quiser
              // remarcar outro dia, é só me chamar" e a conversa morria — a mesma lição da v29.181.0
              // (JuIA conduz a remarcação), agora também neste caminho. A oferta vai pro estado da
              // JuIA (pending_rebook), então "sim", horário ou dia na resposta caem no bloco dela.
              // v29.304.0 (caso Anderson, 24/10/2026): quem avisa que se machucou ou adoeceu não recebe
              // oferta de horário. Solidariedade, horário liberado, e o Juliano fica sabendo pelo push.
              const declineNoticia = noticiaDificil(text)
              let ofertaTxt = ''
              if (!declineNoticia) try {
                const nomesServ = String(cancelled.service_name || '').split(/\s*\+\s*/).map((s: string) => s.trim()).filter(Boolean)
                const { data: svcRows } = await admin.from('services').select('name, duration_minutes').in('name', nomesServ)
                const durTotal = (svcRows || []).reduce((a: number, s: any) => a + Number(s.duration_minutes || 0), 0) || Number(cancelled.duration_minutes) || 40
                const hojeSP = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date())
                const cancelISO = String(cancelled.booking_date).slice(0, 10)
                let oferta: { date: string, slots: string[] } | null = null
                const dcur = new Date(hojeSP + 'T12:00:00-03:00')
                for (let i = 0; i < 21 && !oferta; i++) {
                  const iso = dcur.toISOString().slice(0, 10)
                  if (iso !== cancelISO) {
                    const { data: slotRows } = await admin.rpc('get_available_slots', { p_date: iso, p_duration_minutes: durTotal })
                    const slots = (slotRows || []).map((x: any) => String(x.slot_time).slice(0, 5))
                    if (slots.length) oferta = { date: iso, slots }
                  }
                  dcur.setDate(dcur.getDate() + 1)
                }
                if (oferta && nomesServ.length) {
                  const sl = oferta.slots
                  const amostra = [sl[0], sl[Math.floor(sl.length / 3)], sl[Math.floor(sl.length * 2 / 3)], sl[sl.length - 1]].filter((v, i, a) => !!v && a.indexOf(v) === i)
                  const ou = (xs: string[]) => xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} ou ${xs[xs.length - 1]}`
                  const tenho = sl.length <= 4 ? `tenho ${ou(sl)}` : `tenho alguns horários entre ${sl[0]} e ${sl[sl.length - 1]} (por exemplo ${ou(amostra)})`
                  const amanhaSP = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date(Date.now() + 86400000))
                  const wd = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'][new Date(oferta.date + 'T12:00:00-03:00').getUTCDay()]
                  const dia = oferta.date === hojeSP ? 'Hoje' : oferta.date === amanhaSP ? 'Amanhã' : `${wd === 'sábado' ? 'No' : 'Na'} ${wd} (${oferta.date.slice(8, 10)}/${oferta.date.slice(5, 7)})`
                  ofertaTxt = ` Quer já deixar outro horário marcado para ${nomesServ.join(' + ')}? ${dia} ${tenho}. Se preferir outro dia, é só me dizer qual.`
                  const { data: convRow } = await admin.from('whatsapp_conversations').select('state').eq('phone', phone).maybeSingle()
                  const st = (convRow?.state && typeof convRow.state === 'object') ? convRow.state as Record<string, unknown> : {}
                  await admin.from('whatsapp_conversations').update({ state: { ...st, services: nomesServ, date: oferta.date, time: null, period: null, completed: false, pending_rebook: { date: oferta.date, services: nomesServ, cancelled_date: cancelISO }, last_question: { kind: 'rebook', at: new Date().toISOString(), reply: 'Quer já deixar outro horário marcado' } }, updated_at: new Date().toISOString() }).eq('phone', phone)
                }
              } catch (e) { console.error('[whatsapp-webhook] oferta de remarcação pós-cancelamento', e) }
              const declineNome = String(cancelled.customer_name || '').trim().split(/\s+/)[0] || ''
              await sendWhatsapp(phone, declineNoticia
                ? respostaSolidaria(text, declineNome, true)
                : `Tudo bem, obrigado por avisar! 🙏 Já liberei seu horário.${ofertaTxt || ' Se quiser remarcar outro dia, é só me chamar.'}`)
              const pushSecret = Deno.env.get('PUSH_WEBHOOK_SECRET')
              if (pushSecret) {
                await fetchWithTimeout(`${supabaseUrl}/functions/v1/send-push`, {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json', 'x-webhook-secret': pushSecret },
                  body: JSON.stringify({
                    custom: {
                      title: '❌ Cliente avisou que não vai',
                      body: declineNoticia
                        ? `${cancelled.customer_name || phone} cancelou ${formatDateBR(cancelled.booking_date)} às ${String(cancelled.start_time).slice(0, 5)}: "${String(text).slice(0, 120)}". A JuIA respondeu com solidariedade, sem oferecer horário.`
                        : `${cancelled.customer_name || phone} cancelou ${formatDateBR(cancelled.booking_date)} às ${String(cancelled.start_time).slice(0, 5)} — respondeu que não confirma presença.`,
                      url: '/admin-agenda.html?app=1',
                      tag: `booking-confirmation-declined-${cancelled.id}`,
                    },
                  }),
                }).catch((error) => console.error('[whatsapp-webhook] push confirmation decline', error))
              }
              return
            }
            // Erro (ex.: já passou do horário) — cai pro fluxo normal abaixo, sem travar o cliente.
          } else if (isConfirm) {
            const { data: confirmedRows, error: confirmError } = await admin.rpc('phone_confirm_booking', { p_phone: phone, p_booking_id: pendingConfirmation.id })
            const confirmed = Array.isArray(confirmedRows) ? confirmedRows[0] : confirmedRows
            if (!confirmError && confirmed) {
              // v28.59.0: a janela do pedido é de 24h — o horário pode ser hoje OU amanhã,
              // não dá pra cravar "hoje" (bug de texto herdado da janela antiga de 3h).
              const confirmedTodaySP = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
              const confirmedDayWord = String(confirmed.booking_date) === confirmedTodaySP ? 'hoje' : 'amanhã'
              // v29.195.1 — serviço tirado na mesma frase do "1" ("nao vou pintar") é ajustado na
              // reserva na hora (phone_change_booking_service, a mesma RPC da troca pela JuIA), e a
              // confirmação já sai com o que fica e o valor. Se não der pra ajustar, o Juliano recebe
              // push pra fazer na mão — a confirmação sai do mesmo jeito.
              let ajusteTxt = ''
              try {
                const nomeReserva = String(confirmed.service_name || pendingConfirmation.service_name || '')
                const negados = servicosNegados(nomeReserva, normalizedReply)
                if (negados.length) {
                  const ficam = nomeReserva.split(/\s*\+\s*/).map((s: string) => s.trim()).filter((s: string) => s && !negados.includes(s))
                  const { data: svcRows } = await admin.from('services').select('name,price,duration_minutes').in('name', ficam)
                  const brl = (v: number) => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(v)
                  let ok = false
                  if (ficam.length && (svcRows || []).length === ficam.length) {
                    const preco = (svcRows || []).reduce((a: number, s: any) => a + Number(s.price || 0), 0)
                    const dur = (svcRows || []).reduce((a: number, s: any) => a + Number(s.duration_minutes || 0), 0)
                    const { data: changedRows, error: changeErr } = await admin.rpc('phone_change_booking_service', { p_phone: phone, p_booking_id: pendingConfirmation.id, p_service_name: ficam.join(' + '), p_service_price: preco, p_duration_minutes: dur })
                    const changed = Array.isArray(changedRows) ? changedRows[0] : changedRows
                    if (!changeErr && changed) { ok = true; ajusteTxt = ` Anotei: fica ${ficam.join(' + ')} (${brl(Number(changed.service_price ?? preco))}), sem ${negados.join(' e ')}.` }
                    else console.error('[whatsapp-webhook] ajuste de serviço na confirmação', changeErr)
                  }
                  const pushSecretAj = Deno.env.get('PUSH_WEBHOOK_SECRET')
                  if (pushSecretAj) {
                    await fetchWithTimeout(`${supabaseUrl}/functions/v1/send-push`, {
                      method: 'POST', headers: { 'Content-Type': 'application/json', 'x-webhook-secret': pushSecretAj },
                      body: JSON.stringify({ custom: { title: ok ? '✂️ Cliente confirmou e tirou serviço' : '⚠️ Cliente confirmou e quer tirar serviço', body: `${confirmed.customer_name || phone} — ${formatDateBR(confirmed.booking_date)} às ${String(confirmed.start_time).slice(0, 5)}: sem ${negados.join(' e ')}${ok ? ` (ajustado: ${ficam.join(' + ')})` : ' — não consegui ajustar, confira na Agenda'}`, url: '/admin-agenda.html?app=1', tag: `confirm-adjust-${pendingConfirmation.id}` } }),
                    }).catch((e) => console.error('[whatsapp-webhook] push ajuste confirmação', e))
                  }
                }
              } catch (e) { console.error('[whatsapp-webhook] servicosNegados', e) }
              await sendWhatsapp(phone, `Confirmado! ✅ Te esperamos ${confirmedDayWord} às ${String(confirmed.start_time).slice(0, 5)}.${ajusteTxt} Qualquer imprevisto, é só me chamar por aqui. 😊`)
              return
            }
          } else if (soCumprimento(trimmedNormalized) && (() => {
            // v29.445.0 — caso Tadeu (29/12/2026, 08h25): "BOM DIA" cinco minutos antes do horário levou o menu 1/2/3.
            const falta = Date.parse(`${String(pendingConfirmation.booking_date).slice(0, 10)}T${String(pendingConfirmation.start_time).slice(0, 5)}:00-03:00`) - Date.now()
            return falta > -30 * 60000 && falta <= 2 * 3600000
          })()) {
            const hSP = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'America/Sao_Paulo', hour: '2-digit', hourCycle: 'h23' }).format(new Date()))
            const nomeC = String(pendingConfirmation.customer_name || '').trim().split(/\s+/)[0] || ''
            await sendWhatsapp(phone, `${hSP < 12 ? 'Bom dia' : hSP < 18 ? 'Boa tarde' : 'Boa noite'}${nomeC ? `, ${nomeC}` : ''}! Te esperamos hoje às ${String(pendingConfirmation.start_time).slice(0, 5)}.`)
            return
          } else if (ambiguousShortReply && !isReschedule) {
            const pendingTodaySP = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
            const pendingDayWord = String(pendingConfirmation.booking_date) === pendingTodaySP ? 'hoje' : 'amanhã'
            await sendWhatsapp(phone, `Só pra eu não te perder na agenda: sobre o seu horário de ${pendingDayWord} às ${String(pendingConfirmation.start_time).slice(0, 5)} (${pendingConfirmation.service_name}), me responde com um número?\n*1* — Confirmo presença ✅\n*2* — Quero remarcar 🔄\n*3* — Preciso cancelar ❌`)
            return
          }
          // Mensagem longa/claramente sobre outro assunto — cai pro fluxo normal da JuIA.
        }

        // v28.60.0 — caso Kelvin (06/08/2026): o cancelamento automático liberou a vaga
        // às 12:00 e o cliente confirmou às 12:01 — e não existia caminho de volta, a
        // resposta dele caía no fluxo genérico. Agora, se o cliente manda uma mensagem
        // de confirmação e existe um cancelamento AUTOMÁTICO recente (últimas 3h, com
        // pedido de confirmação pendente, horário ainda futuro), o horário é reativado
        // na hora — desde que ninguém tenha ocupado (a RPC valida colisão e bloqueio).
        // v29.86.0 (caso Walter, 28/08 11h44): o "Sim" que respondia à pergunta da PRÓPRIA JuIA
        // ("consigo te encaixar às 19:30, posso confirmar?") foi engolido por este bloco, que
        // REATIVOU o agendamento que o cliente tinha acabado de cancelar de propósito no menu
        // (a RPC não distingue cancelamento automático de escolha do cliente — e o cancelamento
        // automático nem existe mais desde a v28.66). Agora: (1) respeita juiaAwaitingAnswer;
        // (2) só palavras EXPLÍCITAS de arrependimento reativam — "sim"/"1"/"confirmo" soltos
        // nunca mais, porque quase sempre respondem a outra pergunta em aberto.
        if (!pendingConfirmation && !juiaAwaitingAnswer && (!quotedTarget || quotedTarget === 'presence')) {
          const reactivateReply = normalize(text)
          const wantsBack = /\bainda (quero|vou)\b|\bconsigo ir\b|\bvou conseguir\b|\bpode manter\b|\breativa|\bquero de volta\b|\bvolta(r)? (o |meu )?horari/.test(reactivateReply) && !/\bnao\b/.test(reactivateReply)
          if (wantsBack) {
            const { data: reactivatedRows, error: reactivateError } = await admin.rpc('phone_reactivate_recent_booking', { p_phone: phone })
            const reactivated = Array.isArray(reactivatedRows) ? reactivatedRows[0] : reactivatedRows
            if (reactivateError && String(reactivateError.message || '').includes('horario_ocupado')) {
              await sendWhatsapp(phone, 'Poxa, esse horário acabou de ser preenchido por outro cliente 😔 Me diz outro dia e horário que ficam bons pra você que eu encaixo por aqui mesmo.')
              return
            }
            if (!reactivateError && reactivated) {
              const reactTodaySP = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
              const reactTomorrowSP = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(Date.now() + 86400000))
              // v29.86.0: "dia 29/08/2026" é formato de sistema — datas em linguagem humana.
              const reactDayWord = String(reactivated.booking_date) === reactTodaySP ? 'hoje' : String(reactivated.booking_date) === reactTomorrowSP ? 'amanhã' : `dia ${formatDateBR(reactivated.booking_date)}`
              await sendWhatsapp(phone, `Prontinho! ✅ Reativei seu horário de ${reactDayWord} às ${String(reactivated.start_time).slice(0, 5)} (${reactivated.service_name}). Te esperamos! 💈`)
              const pushSecret = Deno.env.get('PUSH_WEBHOOK_SECRET')
              if (pushSecret) {
                await fetchWithTimeout(`${supabaseUrl}/functions/v1/send-push`, {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json', 'x-webhook-secret': pushSecret },
                  body: JSON.stringify({
                    custom: {
                      title: '↩️ Horário reativado pelo cliente',
                      body: `${reactivated.customer_name || phone} confirmou depois do cancelamento automático — ${formatDateBR(reactivated.booking_date)} às ${String(reactivated.start_time).slice(0, 5)} está confirmado de novo.`,
                      url: '/admin-agenda.html?app=1',
                      tag: `booking-reactivated-${reactivated.id}`,
                    },
                  }),
                }).catch((error) => console.error('[whatsapp-webhook] push reactivate', error))
              }
              return
            }
            // Sem cancelamento recente reativável — segue o fluxo normal (JuIA).
          }
        }

        // v28.40.0 (item 1, fechar o loop da lista de espera): resposta à oferta
        // proativa de vaga (mandada pelo whatsapp-lead-followup quando o trigger
        // bookings_notify_waitlist_slot_reopened marca um horário compatível). Mesmo
        // padrão de sim/não do bloco de confirmação de presença acima — checado
        // ANTES do fluxo normal da JuIA pra não deixar a resposta cair no lugar errado.
        const { data: pendingWaitlistOfferRows } = await admin.rpc('find_pending_waitlist_offer_by_phone', { p_phone: phone })
        const pendingWaitlistOffer = Array.isArray(pendingWaitlistOfferRows) ? pendingWaitlistOfferRows[0] : pendingWaitlistOfferRows

        // v29.289.0 — caso Frei (09/10/2026, 13h45): a vaga das 16:45 saiu 23 min DEPOIS de uma pergunta
        // aberta da JuIA ("Quer que eu reserve um?"), e o "Sim" dele foi tratado como resposta a ela: em vez
        // de confirmar o corte, a JuIA mandou o menu de serviços e ele acabou não vindo. Mesma regra do
        // convite de retorno (caso Mauricio): a oferta mais nova que a pergunta aberta é a que manda.
        if (pendingWaitlistOffer && !juiaBloqueiaConvite({ sent_at: pendingWaitlistOffer.notified_at }) && (!quotedTarget || quotedTarget === 'waitlist')) {
          const normalizedReply = normalize(text)
          const trimmedNormalized = normalizedReply.trim()
          // v29.290.0 — caso Frei (13/10): "Terça ou quarta tem vaga" e "Paz e bem!" recebiam o "Só confirmando"
          // de novo. Pedido de outro dia/horário e cumprimento não são resposta à oferta: vão pra JuIA.
          const outroAssunto = /\b(segunda|terca|quarta|quinta|sexta|sabado|domingo|hoje|hj|amanha|semana|vaga|horario)\b|\?|^(oi|ola|opa|bom dia|boa tarde|boa noite|paz e bem)\b/.test(trimmedNormalized)
          const ambiguousShortReply = trimmedNormalized.length <= 40 && !outroAssunto
          const isDecline = /\bnao\b|nao vou|nao posso|nao quero|nao consigo|infelizmente/.test(normalizedReply)
          const isConfirm = !isDecline && /\bsim\b|confirmo|confirmado|\bpode ser\b|\bcerto\b|\bquero\b|^ok$/.test(normalizedReply)
          const dateLabel = formatDateBR(pendingWaitlistOffer.offered_date)
          const timeLabel = String(pendingWaitlistOffer.offered_start_time).slice(0, 5)

          if (isConfirm) {
            const { data: confirmedRows, error: confirmError } = await admin.rpc('phone_confirm_waitlist_booking', { p_phone: phone, p_waitlist_id: pendingWaitlistOffer.id })
            const confirmed = Array.isArray(confirmedRows) ? confirmedRows[0] : confirmedRows
            if (!confirmError && confirmed) {
              // v29.289.0 (caso Frei): a pergunta velha da JuIA morre aqui — senão a próxima mensagem
              // ainda seria lida como resposta a ela.
              if (conversation) {
                await admin.from('whatsapp_conversations').update({ state: { ...aiState, last_question: null, pending_waitlist: null, date: null, time: null, completed: true }, updated_at: new Date().toISOString() }).eq('phone', phone)
              }
              await sendWhatsapp(phone, `Prontinho! ✅ Confirmado pra ${formatDateBR(confirmed.booking_date)} às ${String(confirmed.start_time).slice(0, 5)} (${confirmed.service_name}). Te esperamos!`)
              const pushSecret = Deno.env.get('PUSH_WEBHOOK_SECRET')
              if (pushSecret) {
                await fetchWithTimeout(`${supabaseUrl}/functions/v1/send-push`, {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json', 'x-webhook-secret': pushSecret },
                  body: JSON.stringify({
                    custom: {
                      title: '🎉 Vaga da lista de espera confirmada',
                      body: `${confirmed.customer_name || phone} confirmou ${formatDateBR(confirmed.booking_date)} às ${String(confirmed.start_time).slice(0, 5)} (${confirmed.service_name}).`,
                      url: '/admin-agenda.html?app=1',
                      tag: `waitlist-confirmed-${confirmed.id}`,
                    },
                  }),
                }).catch((error) => console.error('[whatsapp-webhook] push waitlist confirm', error))
              }
              return
            }
            // Erro (ex.: alguém confirmou primeiro e o horário já foi ocupado) — devolve
            // a pessoa pra fila de espera em vez de deixá-la achando que agendou.
            await admin.from('waitlist').update({ status: 'esperando', offered_date: null, offered_start_time: null, notified_at: null, updated_at: new Date().toISOString() }).eq('id', pendingWaitlistOffer.id)
            await sendWhatsapp(phone, 'Poxa, esse horário acabou de ser ocupado por outra pessoa 😕 Continuo te avisando assim que abrir outra vaga.')
            return
          } else if (isDecline) {
            await admin.from('waitlist').update({ status: 'esperando', offered_date: null, offered_start_time: null, notified_at: null, updated_at: new Date().toISOString() }).eq('id', pendingWaitlistOffer.id)
            await sendWhatsapp(phone, 'Tudo bem, sem problemas! Você continua na lista de espera — aviso assim que abrir outra vaga.')
            return
          } else if (ambiguousShortReply) {
            await sendWhatsapp(phone, `Só confirmando: você ainda quer o horário de ${dateLabel} às ${timeLabel}${pendingWaitlistOffer.service_name ? ` (${pendingWaitlistOffer.service_name})` : ''}? Responda *sim* ou *não*.`)
            return
          }
          // Mensagem longa/claramente sobre outro assunto — cai pro fluxo normal da JuIA.
        }

        // v29.60.0 — resposta ao menu do cliente insatisfeito (1 reparo · 2 ressarcimento ·
        // 3 sugestão). Roda ANTES de qualquer outro interceptador: insatisfação é sempre a
        // pergunta mais urgente da conversa. Texto livre também resolve (palavras-chave ou,
        // no fim, vira relato registrado) — ninguém insatisfeito pode cair em "Não entendi".
        // O ressarcimento NUNCA é executado pelo robô: registra o pedido e o Juliano decide.
        {
          const { data: unsatConvRow } = await admin.from('whatsapp_conversations').select('state').eq('phone', phone).maybeSingle()
          const unsatState = (unsatConvRow?.state || {}) as Record<string, any>
          const pendUnsat = unsatState.pending_unsat as any
          if (pendUnsat?.token && !juiaAwaitingAnswer && (!quotedTarget || quotedTarget === 'survey')) {
            // v29.190.0 — "Boa tarde, Juliano\n\n2" / "Boa tarde,\n\n1": a saudação na frente do número
            // não pode virar "relato registrado". E "Foi satisfeito." depois do 2 é correção: o cliente
            // apertou errado — registra satisfeito, solta o takeover e avisa o Juliano.
            const rawUnsat = normalize(text).replace(/^(?:(?:oi|ola|opa|bom dia|boa tarde|boa noite|juliano|ju|tudo bem)[\s,.!]*)+/, '').trim()
            const nUnsat = /^([123])\1*[\s!.,]*$/.test(rawUnsat) ? Number(rawUnsat[0]) : 0
            // v29.310.0 — caso Monique (27/10/2026, 14h51): "2", "Ops", "1" e depois "Sempre satisfeita Ju, muito obrigada"
            // virou "relato do cliente insatisfeito". "Satisfeito" em qualquer lugar da frase (sem "in"/"não" na frente) e o
            // "ops" de quem apertou errado são correção.
            const corrigiuSatisfeito = !/insatisfeit|\bnao (?:fiquei |estou |to |fui |sai )?satisfeit/.test(rawUnsat) && (/\bsatisfeit[oa]s?\b/.test(rawUnsat) || /^(ops|opa errei|opss+)\b/.test(rawUnsat) || /\b(errei|foi engano|me enganei|apertei errado|cliquei errado|era (o )?1\b|queria (o )?1\b)/.test(rawUnsat))
            const clearUnsat = async () => {
              await admin.from('whatsapp_conversations').update({ state: { ...unsatState, pending_unsat: null }, updated_at: new Date().toISOString() }).eq('phone', phone)
            }
            const pushUnsat = async (title: string, body: string) => {
              const s = Deno.env.get('PUSH_WEBHOOK_SECRET')
              if (!s) return
              await fetchWithTimeout(`${supabaseUrl}/functions/v1/send-push`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'x-webhook-secret': s },
                body: JSON.stringify({ custom: { title, body, url: 'https://wa.me/' + phone, tag: `unsat-choice-${phone}` } }),
              }).catch((error) => console.error('[whatsapp-webhook] push unsat choice', error))
            }
            const nomeUnsat = pendUnsat.customer_name || phone
            if (corrigiuSatisfeito) {
              await clearUnsat()
              await admin.from('experience_requests').update({ status: 'satisfied', answer: 'satisfied', updated_at: new Date().toISOString() }).eq('token', pendUnsat.token)
              await admin.from('whatsapp_conversations').update({ human_takeover: false, human_takeover_at: null, updated_at: new Date().toISOString() }).eq('phone', phone)
              await sendWhatsapp(phone, `Que bom! Então fica registrado como satisfeito${pendUnsat.customer_name ? `, ${primeiroNome(pendUnsat.customer_name)}` : ''}. Obrigado pelo retorno, e até a próxima. 🙏`)
              await pushUnsat('✅ Cliente corrigiu: ficou SATISFEITO', `${nomeUnsat} respondeu 2 por engano e corrigiu pra satisfeito. Nada a fazer.`)
              return
            }
            if (nUnsat === 1 || /reparo|retoque|ajust|reagend|remarc|corrigir|arrumar/.test(rawUnsat)) {
              await clearUnsat()
              await sendWhatsapp(phone, 'Claro! Me diz o dia e o horário que ficam melhores pra você que o Juliano confirma o reparo por aqui — sem nenhum custo, e com prioridade 😊')
              await pushUnsat('🔧 Insatisfeito quer REPARO sem custo', `${nomeUnsat} escolheu reagendar pra reparo/ajuste. Combine o horário — ele responde por aqui.`)
              return
            } else if (nUnsat === 2 || /ressarc|reembols|devolu|estorno|dinheiro de volta/.test(rawUnsat)) {
              await clearUnsat()
              await sendWhatsapp(phone, 'Entendido. Já passei agora pro Juliano providenciar o ressarcimento — ele confirma com você por aqui em breve. E mais uma vez: me desculpe por não termos acertado dessa vez.')
              await pushUnsat('💸 Insatisfeito pediu RESSARCIMENTO', `${nomeUnsat} pediu o valor de volta. Falar com ele e providenciar — o robô só registrou, não devolveu nada.`)
              return
            } else if (nUnsat === 3) {
              await clearUnsat()
              await sendWhatsapp(phone, 'Pode contar. Estou lendo, e o Juliano também vai ler pessoalmente cada palavra. O que aconteceu?')
              return
            } else {
              // Texto livre = o próprio relato. Registra como feedback da pesquisa e
              // encaminha — o cliente não precisa se encaixar em número nenhum.
              await clearUnsat()
              await admin.from('experience_requests').update({ feedback: String(text).slice(0, 2000), updated_at: new Date().toISOString() }).eq('token', pendUnsat.token).is('feedback', null)
              await sendWhatsapp(phone, 'Obrigado por me contar 🙏 O Juliano vai ler pessoalmente e te responde por aqui.')
              await pushUnsat('💬 Relato do cliente insatisfeito', `${nomeUnsat}: "${String(text).slice(0, 180)}"`)
              return
            }
          }
        }

        // v29.56.0 — ETAPAS 2 e 3 do convite de retorno (pedido do Juliano, 21/08/2026).
        // O convite não crava mais data: pergunta se quer reservar (1/2), depois PRA QUANDO
        // (1 semana / 15 dias / 30 dias) e só então oferece alguns horários daquele dia.
        // O estado da conversa guarda o passo; o return_invites continua 'sent' até resolver,
        // então a fila única (juia_pending_numeric_question) segue segurando os outros robôs.
        // Nunca dizemos QUANTOS horários existem — só uma amostra (regra de 20/08).
        {
          const { data: invConvRow } = await admin.from('whatsapp_conversations').select('state').eq('phone', phone).maybeSingle()
          const invState = (invConvRow?.state || {}) as Record<string, any>
          const pendInvite = invState.pending_invite as any
          const saveInviteState = async (value: any) => {
            await admin.from('whatsapp_conversations').update({ state: { ...invState, pending_invite: value }, updated_at: new Date().toISOString() }).eq('phone', phone)
          }
          // v29.328.0 — caso Ana (30/10/2026, 16h27): respondeu "1 — Corte", depois "Amanhã" em vez de 1/2/3; o convite
          // saiu do caminho e a JuIA, sem saber do corte, perguntou "É corte ou corte + barba?" de novo depois do horário.
          // O serviço que ele já escolheu no convite fica no estado quando a JuIA assume.
          const dropInvite = async (inviteId: string, status: string) => {
            const servEscolhido = pendInvite?.stage !== 'servico' && pendInvite?.service_name ? String(pendInvite.service_name) : ''
            if (servEscolhido) await admin.from('whatsapp_conversations').update({ state: { ...invState, pending_invite: null, services: [servEscolhido], servicos_escolhidos: [servEscolhido] }, updated_at: new Date().toISOString() }).eq('phone', phone)
            else await saveInviteState(null)
            await admin.from('return_invites').update({ status, responded_at: new Date().toISOString(), updated_at: new Date().toISOString() }).eq('id', inviteId)
          }
          if (pendInvite?.invite_id && !juiaAwaitingAnswer && (!quotedTarget || quotedTarget === 'invite')) {
            const raw = normalize(text).trim()
            const soNumero = /^[1-9][\s!.,]*$/.test(raw) ? Number(raw[0]) : 0
            const duracao = Number(pendInvite.duration_minutes) || 30
            // Amostra espalhada: até 4 horários bem distribuídos no dia, sem revelar o total.
            const amostra = (lista: string[]) => {
              if (lista.length <= 4) return lista
              const passo = (lista.length - 1) / 3
              return [0, 1, 2, 3].map((i) => lista[Math.round(i * passo)]).filter((v, i, a) => a.indexOf(v) === i)
            }
            const buscarDia = async (isoBase: string) => {
              // v29.193.0 — na semana pedida, terça/quarta/quinta primeiro (dias fracos, ver
              // _shared/dias-fracos.ts); sem dia fraco com horário, o primeiro dia que tiver.
              const comVaga: { date: string, lista: string[] }[] = []
              for (let d = 0; d <= 6; d++) {
                const iso = new Date(new Date(`${isoBase}T12:00:00Z`).getTime() + d * 24 * 3600 * 1000).toISOString().slice(0, 10)
                const { data: slots } = await admin.rpc('get_available_slots', { p_date: iso, p_duration_minutes: duracao })
                const lista = (slots || []).map((x: any) => String(x.slot_time).slice(0, 5))
                if (lista.length) comVaga.push({ date: iso, lista })
              }
              const melhor = diasFracosPrimeiro(comVaga)[0]
              return melhor ? { iso: melhor.date, lista: melhor.lista } : null
            }
            if (pendInvite.stage === 'servico') {
              // v29.274.0 — resposta a "Qual serviço vai ser?": número da lista (ou "corte" sozinho).
              // Qualquer outra coisa ("corte e sobrancelha", "a de sempre", uma pergunta): o convite sai do
              // caminho e a JuIA assume, sem presumir nada.
              const nomeServ = servicoDaResposta(raw)
              const { data: servRow } = nomeServ ? await admin.from('services').select('name, price, duration_minutes').eq('name', nomeServ).eq('active', true).maybeSingle() : { data: null }
              if (!servRow) {
                await dropInvite(String(pendInvite.invite_id), 'counter')
              } else {
                await saveInviteState({ ...pendInvite, stage: 'interval', service_name: servRow.name, service_price: Number(servRow.price || 0), duration_minutes: Number(servRow.duration_minutes) || 30, at: new Date().toISOString() })
                await admin.from('return_invites').update({ service_name: servRow.name, service_price: Number(servRow.price || 0), duration_minutes: Number(servRow.duration_minutes) || 30, updated_at: new Date().toISOString() }).eq('id', pendInvite.invite_id)
                await sendWhatsapp(phone, mensagemPrazo())
                return
              }
            } else if (pendInvite.stage === 'defer') {
              // v29.149.0 — resposta a "daqui a quantos dias você quer que eu te chame?".
              const dias = diasPedidos(raw) || (/^\d{1,3}[\s!.,]*$/.test(raw) ? Number(raw.replace(/\D/g, '')) : 0)
              if (!dias) {
                await dropInvite(String(pendInvite.invite_id), 'counter')
              } else {
                const hojeSP = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
                const remindAt = dataDoLembrete(hojeSP, dias)
                await saveInviteState(null)
                await admin.from('return_invites').update({ status: 'deferred', remind_at: remindAt, responded_at: new Date().toISOString(), updated_at: new Date().toISOString() }).eq('id', pendInvite.invite_id)
                console.log('[whatsapp-webhook] convite adiado (etapa defer)', phone, pendInvite.invite_id, remindAt)
                await sendWhatsapp(phone, `Combinado. Em ${formatDateBR(remindAt)} eu te chamo por aqui pra deixarmos seu próximo horário reservado. Se quiser marcar antes, é só me chamar.`)
                return
              }
            } else if (pendInvite.stage === 'interval') {
              // v29.149.0 — além de 1/2/3, aceita o prazo escrito ("daqui 2 semanas", "20 dias").
              // v29.154.0 — as opções contam A PARTIR DE HOJE (nos próximos dias / semana que vem /
              // 15 dias): o convite agora chega perto do retorno, não no dia seguinte ao corte.
              const dias = diasDaOpcao(soNumero) || diasPedidos(raw) || 0
              if (!dias) {
                // Qualquer outra coisa ("dia 5", "só em setembro", uma pergunta): o convite sai
                // do caminho e a JuIA assume a conversa normalmente. Nunca insistir.
                await dropInvite(String(pendInvite.invite_id), 'counter')
              } else {
                const hojeSPInv = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
                const base = somarDiasIso(hojeSPInv, dias)
                const achado = await buscarDia(base)
                if (!achado) {
                  await dropInvite(String(pendInvite.invite_id), 'counter')
                  await sendWhatsapp(phone, 'Nessa semana eu não consigo encaixar. Me diz outro dia que fica bom pra você que eu confiro por aqui.')
                  return
                }
                const opcoes = amostra(achado.lista)
                const linhas = opcoes.map((t, i) => `*${i + 1}* — ${t}`).join('\n')
                const diaSemana = new Date(achado.iso + 'T12:00:00-03:00').toLocaleDateString('pt-BR', { weekday: 'long' })
                // v29.154.0 — preço VIGENTE NA DATA (reajuste de 01/10/2026 e os próximos). O cliente
                // escolhe o horário já sabendo o valor; o agendamento nasce com esse preço, e não com
                // o que ele pagou da última vez. service_price_on: migration 144.
                // v29.155.0 — o valor vai dito de forma NEUTRA (serviço: R$ X), sem "a partir de…"
                // nem comparação com o que ele pagou: regra do Juliano de 03/09 (nunca anunciar
                // reajuste por conta própria). Sem preço da data, cai no valor pago da última vez.
                let precoNaData: number | null = null
                try {
                  const { data: precoRows } = await admin.rpc('service_price_on', { p_service_name: String(pendInvite.service_name || ''), p_date: achado.iso })
                  const precoRow = Array.isArray(precoRows) ? precoRows[0] : precoRows
                  if (precoRow && Number(precoRow.price) > 0) precoNaData = Number(precoRow.price)
                } catch (precoError) { console.error('[whatsapp-webhook] service_price_on', precoError) }
                const valorLinha = linhaValor(String(pendInvite.service_name || ''), precoNaData ?? Number(pendInvite.service_price || 0))
                await saveInviteState({ ...pendInvite, stage: 'slot', date: achado.iso, options: opcoes, price_on_date: precoNaData, at: new Date().toISOString() })
                await sendWhatsapp(phone, `Olhando ${diaSemana}, ${formatDateBR(achado.iso)}, qual horário fica melhor?\n${linhas}\n\n${valorLinha ? `${valorLinha} ` : ''}Se preferir outro dia ou horário, é só me dizer.`)
                return
              }
            } else if (pendInvite.stage === 'slot') {
              const opcoes: string[] = Array.isArray(pendInvite.options) ? pendInvite.options : []
              const porHora = raw.match(/\b([01]?\d|2[0-3])[:h]([0-5]\d)?\b/)
              const escolhido = soNumero >= 1 && soNumero <= opcoes.length
                ? opcoes[soNumero - 1]
                : porHora
                  ? opcoes.find((t) => t.startsWith(String(porHora[1]).padStart(2, '0') + ':') && (!porHora[2] || t.endsWith(porHora[2]))) || ''
                  : ''
              if (!escolhido && pedeOutroDiaSemDizer(raw)) {
                // v29.417.0 (caso Paulo, 14/12): "outro dia" sem dizer qual — pergunta o dia, serviço anotado.
                await dropInvite(String(pendInvite.invite_id), 'counter')
                await sendWhatsapp(phone, PERGUNTA_OUTRO_DIA)
                return
              } else if (!escolhido) {
                await dropInvite(String(pendInvite.invite_id), 'counter')
              } else {
                // v29.154.0 — preço da data escolhida (price_on_date, calculado na etapa anterior);
                // sem ele, o valor pago da última vez, e o trigger trg_bookings_preco_vigente corrige.
                const precoReserva = Number(pendInvite.price_on_date) > 0 ? Number(pendInvite.price_on_date) : Number(pendInvite.service_price || 0)
                const { data: novoId, error: erroBook } = await admin.rpc('create_public_booking_v15', {
                  p_customer_name: pendInvite.customer_name || 'Cliente',
                  p_customer_phone: phone,
                  p_customer_email: null,
                  p_service_name: pendInvite.service_name,
                  p_service_price: precoReserva,
                  p_duration_minutes: duracao,
                  p_booking_date: pendInvite.date,
                  p_start_time: escolhido,
                  p_notes: 'Retorno pré-agendado pelo convite da JuIA',
                  p_selected_products: [],
                })
                if (erroBook || !novoId) {
                  console.error('[whatsapp-webhook] convite retorno book v2', erroBook)
                  await dropInvite(String(pendInvite.invite_id), 'counter')
                  await sendWhatsapp(phone, 'Poxa, esse horário acabou de ser ocupado 😔 Me diz outro dia e horário que ficam bons pra você que eu encaixo por aqui mesmo.')
                  return
                }
                await admin.from('bookings').update({ channel: 'juia_whatsapp' }).eq('id', novoId)
                await saveInviteState(null)
                await admin.from('return_invites').update({ status: 'accepted', result_booking_id: novoId, suggested_date: pendInvite.date, suggested_time: escolhido, responded_at: new Date().toISOString(), updated_at: new Date().toISOString() }).eq('id', pendInvite.invite_id)
                // v29.155.0 — o valor sai sempre, neutro, como em qualquer confirmação da JuIA.
                const valorTxt = precoReserva > 0 ? ` (${new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(precoReserva)})` : ''
                // v29.395.0 — horário do Dwight (barbeiro parceiro): a confirmação diz quem atende.
                let parceiroTxt = ''
                try {
                  const { data: prRow } = await admin.from('bookings').select('professionals(display_name,is_owner)').eq('id', novoId).maybeSingle()
                  const pr: any = (prRow as any)?.professionals
                  // v29.435.0 — pedido do Juliano (22/12/2026): a confirmação não cita mais quem atende.
                  if (false && pr && pr.is_owner === false && pr.display_name) parceiroTxt = ` Nesse horário quem te atende é o ${pr.display_name}, barbeiro parceiro da casa.`
                } catch (prErr) { console.error('[whatsapp-webhook] profissional do retorno', prErr) }
                await sendWhatsapp(phone, `Prontinho. Seu retorno está reservado: ${pendInvite.service_name} em ${formatDateBR(pendInvite.date)} às ${escolhido}${valorTxt}.${parceiroTxt} ${parceiroTxt ? 'Te esperamos' : 'Te espero'}. Qualquer imprevisto, é só me chamar por aqui.`)
                const pushSecretRet = Deno.env.get('PUSH_WEBHOOK_SECRET')
                if (pushSecretRet) {
                  await fetchWithTimeout(`${supabaseUrl}/functions/v1/send-push`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json', 'x-webhook-secret': pushSecretRet },
                    body: JSON.stringify({
                      custom: {
                        title: '🔁 Retorno pré-agendado pelo convite',
                        body: `${pendInvite.customer_name || phone} escolheu ${formatDateBR(pendInvite.date)} às ${escolhido} (${pendInvite.service_name}).`,
                        url: '/admin-agenda.html?app=1',
                        tag: `return-invite-${pendInvite.invite_id}`,
                      },
                    }),
                  }).catch((error) => console.error('[whatsapp-webhook] push convite retorno v2', error))
                }
                return
              }
            }
          }
        }

        // v29.16.0 — resposta ao convite de retorno pós-atendimento (mandado pelo cron
        // return-invite-dispatch na manhã seguinte ao atendimento). Checado ANTES da
        // pesquisa de satisfação de propósito: o convite é sempre a pergunta mais RECENTE
        // (a pesquisa sai no mesmo dia do atendimento, o convite só no dia seguinte), então
        // um "1"/"sim" solto aqui é resposta ao convite, não à pesquisa. Regra do Juliano:
        // nunca insistir — qualquer resposta que não seja 1/2/3 (ou sim/não claro) tira o
        // convite do caminho na hora e deixa a mensagem seguir o fluxo normal da JuIA.
        const { data: returnInviteRows } = await admin
          .from('return_invites')
          .select('*')
          .eq('phone', phone)
          .eq('status', 'sent')
          .gte('sent_at', new Date(Date.now() - 48 * 3600 * 1000).toISOString())
          .order('sent_at', { ascending: false })
          .limit(1)
        let returnInvite = returnInviteRows && returnInviteRows.length ? returnInviteRows[0] : null
        // v29.144.0 — caso Sabrino (06/09/2026, 14h36): respondeu "1" ao convite de retorno de
        // 28/08, nove dias depois. O convite já estava 'expired' (o cron expira em 72h) e a janela
        // acima é de 48h, então o "1" caiu no fluxo normal e virou "Como posso ajudar?". Um número
        // solto só faz sentido como resposta à última pergunta numerada — e se a ÚLTIMA mensagem
        // que mandamos a esse telefone foi o próprio convite, é dele que o "1" fala, faça 2 dias
        // ou 30. Regra "nunca insistir" continua: quem responde é o cliente; a JuIA só não finge
        // que não entendeu. Texto livre fora das 48h segue como antes.
        if (!returnInvite && !juiaAwaitingAnswer && !quotedTarget && /^([12])\1*[\s!.,]*$/.test(normalize(text).trim())) {
          const { data: lastOutRows } = await admin.from('whatsapp_messages').select('body').eq('phone', phone).eq('direction', 'out').order('created_at', { ascending: false }).limit(1)
          const lastOut = normalize(String(lastOutRows?.[0]?.body || ''))
          if (/proximo horario reservado|quero sim/.test(lastOut)) {
            const { data: lateRows } = await admin
              .from('return_invites')
              .select('*')
              .eq('phone', phone)
              .in('status', ['sent', 'expired'])
              .gte('sent_at', new Date(Date.now() - 30 * 24 * 3600 * 1000).toISOString())
              .order('sent_at', { ascending: false })
              .limit(1)
            returnInvite = lateRows && lateRows.length ? lateRows[0] : null
            if (returnInvite) console.log('[whatsapp-webhook] convite tardio', phone, returnInvite.id, returnInvite.status)
          }
        }
        // v29.43.4 — caso Adriano: numero solto (1/2/3) com convite E pesquisa pendentes ao mesmo
        // tempo e ambiguo. Em vez de chutar (antes ganhava o convite, por ser "mais recente"), a
        // JuIA pergunta a qual dos dois o numero se refere e guarda o numero pra proxima mensagem.
        // v29.90.0 — dígito repetido ("1111!!") também conta como número solto aqui.
        // v29.352.0 — caso Jessica (09/11/2026, 10h26): respondeu "2" (Agora não) ao convite de retorno e ouviu "Não
        // encontrei mais esse agendamento — pode já ter sido cancelado". O estado dela ainda guardava uma remarcação
        // pendente de 27/10 (o atendimento já tinha sido feito), e pendência de remarcar/cancelar/trocar trava o
        // convite sem prazo. Mesma régua do caso Sabrino: número solto responde à ÚLTIMA pergunta numerada — se a
        // última mensagem que mandamos foi o próprio convite, o número é dele, e a pendência velha sai do estado.
        let conviteVence = false
        if (returnInvite && juiaBloqueiaConvite(returnInvite) && !quotedTarget && /^([12])\1*[\s!.,]*$/.test(normalize(text).trim())) {
          const { data: ultSaidaRows } = await admin.from('whatsapp_messages').select('body').eq('phone', phone).eq('direction', 'out').order('created_at', { ascending: false }).limit(1)
          if (/proximo horario reservado|quero sim/.test(normalize(String(ultSaidaRows?.[0]?.body || '')))) {
            conviteVence = true
            const { pending_cancel_booking_id: _c1, pending_cancel_options: _c2, pending_reschedule_booking_id: _r1, pending_reschedule_new_date: _r2, pending_reschedule_new_time: _r3, pending_products_summary: _p1, pending_change_service_booking_id: _s1, pending_change_service_new_name: _s2, pending_change_service_composed: _s3, last_question: _lq, ...estadoLimpo } = aiState
            await admin.from('whatsapp_conversations').update({ state: estadoLimpo, updated_at: new Date().toISOString() }).eq('phone', phone)
            console.log('[whatsapp-webhook] convite vence pendência velha', phone, returnInvite.id)
          }
        }
        if (returnInvite && (conviteVence || !juiaBloqueiaConvite(returnInvite)) && !quotedTarget && /^([123])\1*[\s!.,]*$/.test(normalize(text).trim())) {
          const { data: pendSurveyRows } = await admin.rpc('find_pending_experience_by_phone', { p_phone: phone })
          const pendSurvey = Array.isArray(pendSurveyRows) ? pendSurveyRows[0] : pendSurveyRows
          if (pendSurvey) {
            const numero = normalize(text).trim()[0]
            const { data: convRow } = await admin.from('whatsapp_conversations').select('state').eq('phone', phone).maybeSingle()
            const st = (convRow?.state || {}) as Record<string, unknown>
            await admin.from('whatsapp_conversations').update({ state: { ...st, pending_disambiguation: { number: numero, invite_id: returnInvite.id, survey_token: pendSurvey.token, at: new Date().toISOString() } }, updated_at: new Date().toISOString() }).eq('phone', phone)
            await sendWhatsapp(phone, `Só pra eu não confundir 😊 Esse *${numero}* é a resposta da *pesquisa* (como foi o atendimento) ou do *retorno* (reservar o próximo horário)? Me responde *pesquisa* ou *retorno*.`)
            return
          }
        }
        if (returnInvite && (conviteVence || !juiaBloqueiaConvite(returnInvite)) && (!quotedTarget || quotedTarget === 'invite')) {
          const inviteReply = normalize(text)
          const inviteTrimmed = inviteReply.trim()
          // Ordem importa: "não, prefiro outro dia" tem negação E pedido de outro horário —
          // outro-dia primeiro; "agora não" é recusa; só então o sim.
          // v29.56.0: a pergunta agora é só "quer reservar?" — *1* sim, *2* não.
          // COMPATIBILIDADE: os convites disparados ANTES deste deploy usavam 1/2/3, onde o
          // "2" era "prefiro outro dia" e o "3" era a recusa. Responder "tudo bem, quando
          // quiser me chama" a quem quis outro dia seria perder a venda por detalhe de versão.
          // Os convites antigos expiram sozinhos em 48h e esta trava sai junto.
          const inviteV2 = Date.parse(String(returnInvite.sent_at || '')) >= Date.parse('2026-08-21T13:30:00Z')
          const inviteOtherDay = (!inviteV2 && /^2+[\s!.,]*$/.test(inviteTrimmed)) || /outro dia|outro horari|prefiro outr|remarc|mudar o dia|mudar o horari/.test(inviteReply)
          // v29.149.0 (caso Pedro, 08/09/2026): "Decidir depois, me chama daqui 14 dias" é a
          // terceira resposta possível — nem sim, nem não: "me procura no dia X". Antes caía na
          // IA livre, que respondeu que não consegue. Checado ANTES da recusa porque a frase
          // costuma trazer as duas coisas ("agora não, me chama daqui 2 semanas").
          // Prazo sem aceite ("só daqui 15 dias", "não, só mês que vem") também é adiamento.
          // Com aceite ("quero sim, daqui 2 semanas") o prazo é a data da reserva, não do
          // lembrete — segue pro aceite, e a etapa 'interval' entende o prazo escrito.
          const inviteAcceptWords = /^1+[\s!.,]*$/.test(inviteTrimmed) || /\bsim\b|\bquero\b|pode reservar|pode marcar|\breserva\b|confirmo|confirmado|fechou|fechado|\bbora\b|\bpode ser\b/.test(inviteReply)
          const inviteDeferDays = !inviteOtherDay && (pediuLembrete(inviteReply) || !inviteAcceptWords) ? diasPedidos(inviteReply) : null
          const inviteDeferAsk = !inviteDeferDays && !inviteOtherDay && pediuLembrete(inviteReply)
          // v29.303.0 (casos Antony e Adriana, 23/10): recusa sem "não" ("mais pra frente", "ainda tá
          // curto") e notícia difícil ("meu pai está internado") também tiram o convite do caminho.
          const inviteNoticiaDificil = noticiaDificil(text)
          const inviteDecline = !inviteOtherDay && !inviteDeferDays && !inviteDeferAsk && ((inviteV2 ? /^2+[\s!.,]*$/.test(inviteTrimmed) : /^3+[\s!.,]*$/.test(inviteTrimmed)) || /\bnao\b|agora nao|deixa pra depois|sem interesse|nao precisa/.test(inviteReply) || recusaDoConvite(inviteReply) || inviteNoticiaDificil)
          const inviteAccept = !inviteOtherDay && !inviteDecline && !inviteDeferDays && !inviteDeferAsk && inviteAcceptWords
          const canonInvitePhone = (v: unknown) => {
            const d = String(v || '').replace(/\D/g, '')
            return d.length === 10 || d.length === 11 ? `55${d}` : d
          }
          const inviteFirstName = String(returnInvite.customer_name || '').trim().split(/\s+/)[0] || ''
          const adiarConvite = async (dias: number) => {
            const hojeSP = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
            const remindAt = dataDoLembrete(hojeSP, dias)
            await admin.from('return_invites').update({ status: 'deferred', remind_at: remindAt, responded_at: new Date().toISOString(), updated_at: new Date().toISOString() }).eq('id', returnInvite.id)
            console.log('[whatsapp-webhook] convite adiado', phone, returnInvite.id, remindAt)
            await sendWhatsapp(phone, `Combinado${inviteFirstName ? `, ${inviteFirstName}` : ''}. Em ${formatDateBR(remindAt)} eu te chamo por aqui pra deixarmos seu próximo horário reservado. Se quiser marcar antes, é só me chamar.`)
          }
          if (inviteDeferDays) {
            await adiarConvite(inviteDeferDays)
            return
          } else if (inviteDeferAsk) {
            // Pediu pra ser chamado, sem dizer quando: uma pergunta só, e a resposta é tratada
            // na etapa 'defer' do bloco pending_invite acima. Sem resposta clara, o convite sai
            // do caminho (nunca insistir).
            const { data: convDefRow } = await admin.from('whatsapp_conversations').select('state').eq('phone', phone).maybeSingle()
            const stDef = (convDefRow?.state || {}) as Record<string, unknown>
            await admin.from('whatsapp_conversations').update({
              state: { ...stDef, pending_invite: { invite_id: returnInvite.id, stage: 'defer', customer_name: returnInvite.customer_name, at: new Date().toISOString() } },
              updated_at: new Date().toISOString(),
            }).eq('phone', phone)
            await sendWhatsapp(phone, `Claro${inviteFirstName ? `, ${inviteFirstName}` : ''}. Daqui a quantos dias você quer que eu te chame? Pode responder, por exemplo, "10 dias" ou "2 semanas".`)
            return
          }
          // v29.352.0 — caso Marcelo (09/11): "quero sim dia 16/11 as 18 horas" não entra no roteiro (serviço, prazo);
          // segue para a JuIA com o dia e a hora que ele já disse (ver aceiteTrazDiaOuHora).
          if (inviteAccept && !aceiteTrazDiaOuHora(inviteReply)) {
            // Segurança: se nesse meio-tempo o cliente já marcou por outro caminho, não duplica.
            const inviteTodaySP = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
            const { data: futureRows } = await admin.from('bookings').select('id,customer_phone,booking_date,start_time').gte('booking_date', inviteTodaySP).in('status', ['pending', 'confirmed'])
            const alreadyBooked = (futureRows || []).find((fb: any) => canonInvitePhone(fb.customer_phone) === phone)
            if (alreadyBooked) {
              await admin.from('return_invites').update({ status: 'expired', responded_at: new Date().toISOString(), updated_at: new Date().toISOString() }).eq('id', returnInvite.id)
              await sendWhatsapp(phone, `Você já está com horário marcado pra ${formatDateBR(alreadyBooked.booking_date)} às ${String(alreadyBooked.start_time).slice(0, 5)} 😊 Te espero! Se quiser mudar, é só me falar.`)
              return
            }
            // v29.56.0 — ETAPA 2: em vez de reservar uma data que NÓS escolhemos, perguntamos
            // pra quando ele quer. O intervalo é do cliente, não do robô.
            // v29.154.0 — o convite agora chega perto do retorno (dia 12 pra corte, 5 pra barba, ou a
            // cadência do cliente), então as opções contam a partir de HOJE: nos próximos dias /
            // semana que vem / 15 dias. Texto e prazos em _shared/convite-retorno.ts.
            const { data: convInvRow } = await admin.from('whatsapp_conversations').select('state').eq('phone', phone).maybeSingle()
            const stInv = (convInvRow?.state || {}) as Record<string, unknown>
            await admin.from('whatsapp_conversations').update({
              state: {
                ...stInv,
                pending_invite: {
                  invite_id: returnInvite.id,
                  // v29.274.0 — primeiro o SERVIÇO (perguntado), depois o prazo. O serviço da última
                  // visita não é mais copiado: service_name/price/duration só existem depois da resposta.
                  stage: 'servico',
                  customer_name: returnInvite.customer_name,
                  base_date: new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date()),
                  at: new Date().toISOString(),
                },
              },
              updated_at: new Date().toISOString(),
            }).eq('phone', phone)
            await sendWhatsapp(phone, mensagemServicoConvite())
            return
          } else if (inviteOtherDay) {
            await admin.from('return_invites').update({ status: 'counter', responded_at: new Date().toISOString(), updated_at: new Date().toISOString() }).eq('id', returnInvite.id)
            await sendWhatsapp(phone, 'Claro! Me diz o dia e o horário que ficam melhores pra você que eu já confiro por aqui 😊')
            return
          } else if (inviteDecline) {
            await admin.from('return_invites').update({ status: 'declined', responded_at: new Date().toISOString(), updated_at: new Date().toISOString() }).eq('id', returnInvite.id)
            // v29.264.0 (caso Mauricio): "agora não" encerra qualquer cobrança de horário pendente.
            await admin.from('conversation_leads').delete().eq('phone', phone)
            // Notícia difícil segue pra JuIA, que responde com solidariedade e avisa o Juliano —
            // "obrigado de novo pela visita" aqui soaria frio.
            if (!inviteNoticiaDificil) {
              await sendWhatsapp(phone, `Tudo bem${inviteFirstName ? `, ${inviteFirstName}` : ''}! Quando quiser marcar, é só me chamar por aqui.`)
              return
            }
          }
          // Outro assunto: convite sai do caminho (não intercepta mais nada) e a mensagem
          // segue pro fluxo normal da JuIA, que vê o convite no histórico da conversa.
          if (!inviteNoticiaDificil) await admin.from('return_invites').update({ status: 'counter', responded_at: new Date().toISOString(), updated_at: new Date().toISOString() }).eq('id', returnInvite.id)
        }

        // v29.445.0 — caso Alves (28/12/2026, 19h46): mandou "1" duas vezes seguidas. O segundo, 15 s depois do "Que ótimo saber
        // disso!", foi para a JuIA, que respondeu "a agenda já está cheia" e o pôs na lista de espera. Nota repetida: silêncio.
        if (/^[12]+[\s!.,]*$/.test(String(text || '').trim())) {
          const { data: ultSaida } = await admin.from('whatsapp_messages').select('body, created_at').eq('phone', phone).eq('direction', 'out').order('created_at', { ascending: false }).limit(1)
          const corpoUlt = String(ultSaida?.[0]?.body || '')
          if (/^Que ótimo saber disso!/.test(corpoUlt) && !/\*[12]\*/.test(corpoUlt) && Date.now() - Date.parse(String(ultSaida?.[0]?.created_at)) < 5 * 60000) {
            console.log('[whatsapp-webhook] nota repetida depois do obrigado: silêncio', phone)
            return
          }
        }

        // v29.29.0 — ETAPA 2 da avaliação: o cliente já respondeu a pesquisa (1 = satisfeito),
        // recebeu o pedido de avaliação no Google e agora responde. "1" aqui significa
        // *já avaliei, não peça mais* — e vale para sempre, em todos os atendimentos futuros.
        // Checado ANTES da pesquisa de satisfação porque é a pergunta mais recente que a JuIA
        // fez a este cliente (mesmo raciocínio dos outros interceptadores).
        if (!juiaAwaitingAnswer && (!quotedTarget || quotedTarget === 'survey')) {
          const { data: openAskRows } = await admin.rpc('find_open_google_ask_by_phone', { p_phone: phone })
          const openAsk = Array.isArray(openAskRows) ? openAskRows[0] : openAskRows
          if (openAsk) {
            const askReply = normalize(text).trim()
            const jaAvaliou = /^1+[\s!.,]*$/.test(askReply)
              || /ja avaliei|ja fiz a avaliacao|ja deixei a avaliacao|ja tinha avaliado|ja avaliamos|avaliei voces|ja fiz/.test(askReply)
            if (jaAvaliou) {
              await admin.rpc('declare_already_reviewed', { p_token: openAsk.token })
              await sendWhatsapp(phone, 'Muito obrigado mesmo! 🙏 Já anotei aqui e não peço mais. Sua avaliação ajuda demais a gente a crescer. Até a próxima! 💈')
              return
            }
            // Qualquer outra coisa (sugestão, novo pedido, agradecimento) segue o fluxo normal.
          }
        }

        const { data: pendingExperience } = await admin.rpc('find_pending_experience_by_phone', { p_phone: phone })
        let pending = Array.isArray(pendingExperience) ? pendingExperience[0] : pendingExperience
        // v29.443.0 — caso Michel (25/12/2026): respondeu "1" ao comprovante 99 h depois (a pesquisa fecha em 96 h) e ouviu
        // "Você quis dizer o número 1 como alguma opção?". Nota seca vale por 15 dias se a pesquisa foi a nossa última fala.
        if (!pending && !juiaAwaitingAnswer && /^[12][\s!.,]*$/.test(String(text || '').trim())) {
          const { data: ultimaSaida } = await admin.from('whatsapp_messages').select('body').eq('phone', phone).eq('direction', 'out').order('created_at', { ascending: false }).limit(1)
          if (/\*1\* Satisfeito/.test(String(ultimaSaida?.[0]?.body || ''))) {
            const { data: tardia } = await admin.rpc('find_late_experience_by_phone', { p_phone: phone })
            pending = Array.isArray(tardia) ? tardia[0] : tardia
          }
        }

        // v29.90.0 — caso Walter (29/08): o comprovante adiado pelo horário de silêncio saiu
        // às 8h e o "1" dele caiu no pending_reschedule de ONTEM ("não encontrei mais esse
        // agendamento"), porque juiaAwaitingAnswer segurava a prioridade. O reset de 6h do
        // state não socorre: o próprio satisfaction-dispatch carimba last_message_at ao
        // enviar. A regra da v29.17 levada a sério ("a pergunta mais recente do PRÓPRIO bot
        // tem prioridade"): se o cliente NÃO mandou nada entre o envio da pesquisa e esta
        // mensagem, a pesquisa é a pergunta mais recente e leva a resposta — o pending_*
        // velho não intercepta. A janela de 90s exclui a própria rajada atual (picadas do
        // debounce e sequências de áudio já estão gravadas como 'in' quando chegamos aqui).
        let surveyEhMaisRecente = false
        if (pending?.sent_at && juiaAwaitingAnswer) {
          const { count: inboundsAposPesquisa } = await admin
            .from('whatsapp_messages')
            .select('id', { count: 'exact', head: true })
            .eq('phone', phone)
            .eq('direction', 'in')
            .gte('created_at', String(pending.sent_at))
            .lt('created_at', new Date(Date.now() - 90 * 1000).toISOString())
          // v29.386.0 (caso Matheus): pergunta da JuIA feita DEPOIS da pesquisa ganha sempre.
          surveyEhMaisRecente = pesquisaEhMaisRecente({ pesquisaEnviadaEm: String(pending.sent_at), perguntaJuiaEmMs: lqAtMs, mensagensClienteDepoisDaPesquisa: inboundsAposPesquisa ?? 0 })
          if (surveyEhMaisRecente) {
            console.log('[whatsapp-webhook] pesquisa é mais recente que o pending_* da JuIA — pesquisa leva a resposta', phone)
            // O pending_* que perdeu a vez é zumbi (o cliente nunca respondeu e uma pesquisa
            // chegou depois): limpa pra ele não devorar a PRÓXIMA mensagem também.
            const semPendencias = { ...aiState }
            for (const k of ['pending_cancel_booking_id', 'pending_cancel_options', 'pending_reschedule_booking_id', 'pending_reschedule_new_date', 'pending_products_summary', 'pending_change_service_new_name']) delete semPendencias[k]
            await admin.from('whatsapp_conversations').update({ state: semPendencias, updated_at: new Date().toISOString() }).eq('phone', phone)
          }
        }

        if (pending && (!juiaAwaitingAnswer || surveyEhMaisRecente) && (!quotedTarget || quotedTarget === 'survey')) {
          // v29.223.0 (caso Tiago): se a JuIA já conversou com o cliente DEPOIS que a pesquisa saiu, a
          // conversa é outra. Resposta que não é claramente da pesquisa (1/2, elogio, reclamação) vai pra
          // JuIA, em vez do "Não entendi" que interrompia o agendamento a cada mensagem.
          const juiaFalouDepoisDaPesquisa = async (): Promise<boolean> => {
            if (!pending.sent_at) return false
            const { count } = await admin
              .from('whatsapp_messages')
              .select('id', { count: 'exact', head: true })
              .eq('phone', phone)
              .eq('direction', 'out')
              .gte('created_at', new Date(new Date(String(pending.sent_at)).getTime() + 2 * 60 * 1000).toISOString())
              .not('body', 'ilike', '%se ficou satisfeito%')
            return (count ?? 0) > 0
          }
          const normalizedReply = normalize(text)
          const trimmedNormalized = normalizedReply.trim()
          // Emoji de satisfação/insatisfação: cobre a família toda de reações comuns, não só o
          // 😊/🙁 exato oferecido no menu — caso real (Adalton, 30/07/2026): cliente respondeu
          // 😂 e depois 😄, a JuIA não reconheceu nenhum dos dois e ficou repetindo "não entendi".
          // Caso real 2 (04/08/2026): cliente respondeu ☺️ — visualmente parecida com 😊, mas é
          // de um bloco Unicode totalmente diferente (carinhas "clássicas" tipo ☺/☹, não o bloco
          // moderno 😀-🥰) e não estava coberta. Alternação de emoji literal (não classe [...])
          // porque char class sem flag /u quebra com emoji fora do BMP (par substituto vira 2
          // "caracteres" errados).
          // v28.52.1 (04/08/2026, pedido do Juliano): lista ampliada de vez pra cobrir "qualquer
          // emoji que sinalize positivo/negativo" — não só carinhas, também joia/joia-pra-baixo
          // e variações de coração.
          const positiveEmoji = /😀|😁|😂|😃|😄|😅|😆|🙂|😊|☺|🥰|😍|🤩|😌|🥲|😇|😻|🤗|🥳|👍|🙌|👏|💪|✅|❤|💛|💚|💙|💜|🧡|🖤|🤍|🤎|💕|💖|💗|💓|💞|✨|🎉|💯/
          const negativeEmoji = /🙁|☹|😕|😞|😟|😢|😭|😡|🤬|😠|😤|😩|😫|🤮|💩|❌|👎|💔/
          // v28.54.2 (05/08/2026, pedido do Juliano): pergunta agora pede "digite 1 ou 2" em vez
          // de emoji (mais confiável de digitar/entender que carinha) — número puro, com ou sem
          // pontuação solta ("1", "1.", "1!"), conta como resposta. Emoji/palavra continuam
          // funcionando também (compatibilidade com pesquisas já enviadas antes dessa mudança).
          // v28.67.0 (caso Vaz, 06/08/2026): a mensagem "Me manda o Pix que já faço 😄" foi
          // lida como resposta da pesquisa SÓ por causa do emoji — a JuIA respondeu o texto
          // de "satisfeito" e ignorou o pedido de Pix, que o Juliano teve que atender na mão.
          // Quando a mensagem traz um pedido concreto, ela não é resposta de pesquisa, tenha
          // o emoji que tiver: cai pro fluxo normal da JuIA, que sabe resolver.
          // v29.223.0 — caso Tiago (23/09/2026, 10h43): com a pesquisa de ontem sem resposta, ele marcou
          // horário com a JuIA e cada resposta de agenda ("Sexta-feira dia 25", "Final do dia") virou
          // "Não entendi. Digite 1 se ficou satisfeito". Dia da semana, data, hora e período também são
          // assunto de agenda, não resposta de pesquisa.
          const asksSomethingElse = /\bpix\b|pagar|pagamento|transferir|chave|agendar|marcar|remarcar|cancelar|horario|hora marcada|amanha|quanto custa|pre[cç]o|valor|aberto|abre|funciona/.test(normalizedReply)
            || /\b(segunda|terca|quarta|quinta|sexta|sabado|domingo)(-feira)?\b|\bdia \d{1,2}\b|\b\d{1,2}\/\d{1,2}\b|\b\d{1,2}\s*(h|hs|hrs|horas)\b|\b\d{1,2}:\d{2}\b|\b(de|pela|a|na) (manha|tarde|noite)\b|\bfinal do dia\b|\b(fim|comeco|inicio) da (tarde|manha)\b/.test(normalizedReply)
            // v29.297.0 — caso seu Zé (20/10/2026, 14h38): depois do comprovante, "Favor enviar o email" e
            // "Email seu" levaram dois "Não entendi. Digite 1 se ficou satisfeito". Pedido de contato,
            // documento ou envio — e qualquer pergunta que não comece pela nota — é outro assunto: vai pra JuIA.
            || /e-?mail|\bendereco\b|\btelefone\b|\bcontato\b|\bnota fiscal\b|\brecibo\b|\bcupom\b|\b(favor|por favor|pfv|pf)\b|\b(envia|enviar|envie)\b|\bme (manda|mande|passa|passe)\b/.test(normalizedReply)
            || (/\?/.test(text) && !/^[12]\b/.test(normalizedReply.trim()))
            // v29.366.0 — caso João (18/11/2026, 19h18): depois do comprovante, chamou "Ju" e ouviu "Não entendi. Digite 1 se
            // ficou satisfeito". Chamar o Juliano pelo nome ou cumprimentar é começo de conversa, não nota: vai pra JuIA.
            || /^(oi|ola|opa|ei|e ai|eai|fala|salve)?[\s,!.]*(ju+|juliano|jo)[\s,!.?]*$|^(oi|ola|opa|bom dia|boa tarde|boa noite|e ai|eai|fala)\b[\s,!.]*(ju+|juliano|jo|tudo bem|blz|beleza)?[\s,!.?]*$/.test(trimmedNormalized)
          // v28.67.0 (caso Marcelo, 06/08/2026): cliente mandou áudio elogiando e depois
          // escreveu "só elogios hein" — a JuIA respondeu "não entendi" e NÃO disparou o
          // pedido de avaliação no Google. Cliente satisfeito que avaliaria, não avaliou:
          // prejuízo direto. Elogio em texto livre agora conta como satisfeito.
          // v29.52.1 — caso Leticia (20/08): "1 Meu marido gostou bastante" não casava nada
          // (o ^1$ exige número sozinho e "gostou" faltava no dicionário) e caiu no modelo,
          // sem registrar a pesquisa nem disparar o pedido do Google. Dois reparos: elogio
          // em 3ª pessoa (gostou/adorou/aprovou/amou) e "1"/"2" no INÍCIO seguido de
          // comentário contam como resposta da pesquisa.
          const praise = /elogi|gost(ei|amos|ou|aram)|am(ei|ou)|ador(ei|ou)|aprov(ou|ei|ado)|perfeit|excelent|maravilh|sensacional|nota ?10|recomend|parabens|caprichad|impec|top\b|show\b|massa\b|daora|curti|melhor|satisfeit|otimo|otima|muito bo[am]|ficou bo[am]|arrasou|show de bola|gratid/.test(normalizedReply)
          const leadingOne = /^1[\s!.,:;-]/.test(trimmedNormalized)
          const leadingTwo = /^2[\s!.,:;-]/.test(trimmedNormalized)
          // v29.17.0 — caso Robson: "O 1 é relativo a pesquisa." é metafala SOBRE a pesquisa
          // e caía no "não entendi". Quem cita a pesquisa/avaliação e diz 1 ou 2 no meio da
          // frase está respondendo a ela, mesmo sem o número vir sozinho no início.
          const refersToSurvey = /pesquis|avaliacao/.test(normalizedReply)
          // v29.90.0 — caso Pedro (28/08): respondeu "1111!!" (entusiasmo) e levou "não
          // entendi". Dígito REPETIDO com pontuação/exclamação conta como o dígito ("1111!!",
          // "22...", "1!"). Nunca mistura: "12" continua não casando nada.
          // v29.125.0 — caso Kelvin (03/09/2026, 12h43): mandou "obrigado meu amigo" e, TRÊS
          // segundos depois, "1". O debounce juntou as duas numa mensagem só, separadas por \n
          // (linha 794), e o texto virou "obrigado meu amigo\n1" — que não casa com nada: o
          // dígito não está no início nem sozinho na mensagem. Caiu na gentileza e a JuIA pediu
          // a nota que ele ACABOU de dar. Ele teve que responder duas vezes a mesma pergunta.
          // Dígito numa LINHA PRÓPRIA é resposta da pesquisa. É preciso o bastante pra não
          // confundir com pedido ("quero 1 corte" tem o 1 no meio da frase, nunca sozinho numa
          // linha), e cobre exatamente o que o debounce produz quando o cliente manda a
          // gentileza e a nota em mensagens separadas — que é o caminho natural de quem é
          // educado.
          const linhaSoDigito = (d: string) => new RegExp(`(^|\\n)\\s*${d}+\\s*[!.,]*\\s*(\\n|$)`).test(trimmedNormalized)
          const linhaSoUm = linhaSoDigito('1')
          const linhaSoDois = linhaSoDigito('2')
          const isUnsatisfied = /insatisfeit|ruim|pessimo|horrivel|nao gostei|nao curti|nao amei|nao recomendo/.test(normalizedReply) || negativeEmoji.test(text) || /^2+[\s!.,]*$/.test(trimmedNormalized) || leadingTwo
            || (linhaSoDois && !linhaSoUm)
            || (refersToSurvey && /\b2\b/.test(normalizedReply) && !/\b1\b/.test(normalizedReply))
          // v29.51.0 — caso Vivian/Theo (19/08): "O Theo tá muito inquieto com o cabelo…😁"
          // caiu como SATISFEITO só por causa do emoji, e a JuIA respondeu "Que ótimo saber
          // disso!" pra uma mãe descrevendo problema. Duas guardas: (1) menção a problema/
          // ajuste nunca vira "satisfeito" — avisa o Juliano por push e deixa a conversa
          // seguir no fluxo normal; (2) emoji positivo sozinho só vale em mensagem CURTA
          // (mensagem longa precisa de palavra de elogio).
          const mentionsProblem = /inquiet|incomod|ajust|retoc|retoque|arrum|corrig|reclam|nao ficou|nao gostou|cocando|coceira|pinic|machuc|desconfort|problema|estranho|torto|falhad/.test(normalizedReply)
          // `&& !isUnsatisfied` é essencial: "não gostei" contém "gostei" e cairia como
          // elogio, mandando pedido de avaliação pra quem reclamou.
          const isSatisfied = !isUnsatisfied && !asksSomethingElse && !mentionsProblem
            && (praise || (positiveEmoji.test(text) && trimmedNormalized.length <= 40) || /^bo[am]!?$/.test(trimmedNormalized) || /^1+[\s!.,]*$/.test(trimmedNormalized) || leadingOne
              || linhaSoUm
              || (refersToSurvey && /\b1\b/.test(normalizedReply)))
          if (mentionsProblem && !isUnsatisfied) {
            const pushSecret = Deno.env.get('PUSH_WEBHOOK_SECRET')
            if (pushSecret) {
              await fetchWithTimeout(`${supabaseUrl}/functions/v1/send-push`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'x-webhook-secret': pushSecret },
                body: JSON.stringify({
                  custom: {
                    title: '⚠️ Cliente mencionou possível ajuste',
                    body: `${pending.customer_name || phone}: ${text}`.slice(0, 180),
                    url: 'https://wa.me/' + phone,
                    tag: `whatsapp-adjust-${phone}`,
                  },
                }),
              }).catch((error) => console.error('[whatsapp-webhook] push adjust', error))
            }
          }
          // Mensagem claramente NÃO é resposta à pesquisa (pedido de agendamento, pergunta longa,
          // áudio transcrito sobre outro assunto etc.) — sem isso, qualquer cliente com pesquisa
          // pendente ficava travado num "não entendi, satisfeito ou insatisfeito?" repetido pra
          // sempre, mesmo tentando marcar um horário novo. Caso real (Lucas, 30/07/2026): tentou
          // agendar por texto e por áudio com uma pesquisa pendente, os dois caíram na armadilha.
          // Respostas de satisfação são sempre curtas (emoji, "bom", "satisfeito" etc.) — só
          // aplica o gate de "não entendi" pra mensagens curtas; o resto cai pro fluxo normal.
          // Pedido concreto nunca fica preso no "não entendi" da pesquisa.
          const ambiguousShortReply = trimmedNormalized.length <= 40 && !asksSomethingElse

          if (pending.status === 'feedback') {
            const { data: submitResult } = await admin.rpc('submit_experience_response', { p_token: pending.token, p_response: 'feedback', p_feedback: text })
            if (submitResult?.ok) {
              const reply = 'Muito obrigado pela sua sinceridade! 🙏 Já anotei aqui e o Juliano vai entrar em contato pra combinar seu retoque sem custo. Qualquer coisa, estou por aqui.'
              await sendWhatsapp(phone, reply, true)
              const pushSecret = Deno.env.get('PUSH_WEBHOOK_SECRET')
              if (pushSecret) {
                await fetchWithTimeout(`${supabaseUrl}/functions/v1/send-push`, {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json', 'x-webhook-secret': pushSecret },
                  body: JSON.stringify({
                    custom: {
                      title: '📝 Sugestão de cliente insatisfeito',
                      body: `${pending.customer_name || phone}: ${text}`.slice(0, 180),
                      url: 'https://wa.me/' + phone,
                      tag: `whatsapp-feedback-${phone}`,
                    },
                  }),
                }).catch((error) => console.error('[whatsapp-webhook] push feedback', error))
              }
              return
            }
          } else if (isSatisfied) {
            const { data: submitResult } = await admin.rpc('submit_experience_response', { p_token: pending.token, p_response: 'satisfied', p_feedback: null })
            if (submitResult?.ok) {
              const { data: alreadyReviewed } = await admin.rpc('customer_already_reviewed', { p_customer_id: pending.customer_id })
              // v28.25.0: o Juliano controla por atendimento (checkbox no "Concluir") se quer
              // pedir avaliação no Google — desmarcado quando já sabe que aquele cliente já
              // avaliou (a checagem automática abaixo só cobre quem clicou no nosso link antes).
              const skipGoogleAsk = alreadyReviewed || pending.request_google_review === false
              // v29.29.0 — ETAPA 2 (correção do Juliano, 16/08/2026): a pesquisa de satisfação
              // é 1/2 e termina aqui. O pedido de avaliação no Google é um segundo momento,
              // com sua própria saída: "1 = já avaliei, não peça mais". Antes eu tinha jogado
              // essa opção dentro da pesquisa — confunde o cliente e polui a medição de
              // satisfação, que é outra coisa.
              //
              // O link agora é RASTREADO (go-review): em 60 dias, 65 clientes disseram
              // "satisfeito" e o sistema registrou zero cliques — porque o link direto nunca
              // deu pra medir. Quem clica é marcado como avaliado e nunca mais é cobrado.
              // v29.125.0 (caso Kelvin, 03/09) — o link passou a ser do domínio da casa. Antes
              // ia a URL da function direto, e a pré-visualização do WhatsApp seguia o
              // redirecionamento até uma tela de login do Google: o cliente via um card
              // "Sign in - Google Accounts" com "supabase.co" embaixo, que parece golpe. A
              // /avaliar/ repassa o mesmo token pra mesma function, então o rastreio de cliques
              // da v29.29.0 continua idêntico — só a cara do link mudou.
              const trackedReviewLink = `https://www.barbeariadoju.com.br/avaliar/?t=${pending.token}`
              // v29.193.0 — RETORNO NA SAÍDA. Pedido do Juliano (16/09/2026): "ao invés de perguntar
              // se foi satisfeito, por que não perguntamos se o cliente já deseja remarcar o retorno
              // e sugerimos sempre de terça a quinta?". A pesquisa fica (é o que protege a avaliação
              // no Google e pega o insatisfeito) e a oferta entra AQUI, no "satisfeito": 157 respostas
              // satisfeitas até hoje, contra 2 aceites em ~110 convites de retorno no dia 12
              // (return_invites) — o momento de boa vontade é este, não duas semanas depois.
              // Mecânica reaproveitada da remarcação pós-cancelamento (state.pending_rebook +
              // last_question 'rebook', ju-ia-site v29.181.0): "sim" reserva direto o horário
              // oferecido (ju-ia-site v29.193.0), dia/horário/período segue o fluxo normal, "não"
              // encerra sem insistir. Dia: terça, quarta ou quinta mais perto da cadência do cliente
              // (customer_visit_cadence_days) ou do retorno típico do serviço; horário: o mais próximo
              // do que ele acabou de vir. Sem oferta quando já existe agendamento futuro, quando o
              // serviço não está no catálogo ou quando nenhum candidato tem horário — aí a resposta
              // é a de sempre. A oferta tira da mensagem o "responda 1 se já avaliou" (um "1" com a
              // oferta aberta iria pra JuIA) e a linha da sugestão: uma pergunta por mensagem.
              // v29.234.0 (caso Otavio, 24/09/2026): cliente de primeira vez ouvia "Pela sua rotina" — sem
              // cadência medida, não existe rotina; a frase sai só quando customer_visit_cadence_days responde.
              // v29.354.0 — OFERTA DESLIGADA (ordem do Juliano, 11/11/2026: "pare de oferecer pra
              // remarcar, tá dando muito erro e zero conversões; só pergunta se ficou satisfeito,
              // agradece e pede avaliação"). Caso Lucas (10/11, 19h23): respondeu ao pedido com um
              // elogio ("saí extremamente satisfeito, voltarei mais vezes e irei indicar") e, com a
              // oferta aberta, a JuIA leu como aceite e perguntou "manhã, tarde ou final do dia?".
              // O código fica inerte atrás da chave; não religar sem o Juliano pedir.
              const OFERTA_RETORNO_NA_SAIDA = false
              let ofertaRetorno = ''
              if (OFERTA_RETORNO_NA_SAIDA) try {
                const { data: visita } = await admin.from('bookings').select('service_name, duration_minutes, booking_date, start_time').eq('id', pending.booking_id).maybeSingle()
                const hojeISO = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date())
                const { count: futuros } = await admin.from('bookings').select('id', { count: 'exact', head: true }).eq('phone_key', phone.slice(-8)).gte('booking_date', hojeISO).in('status', ['confirmed', 'pending']).neq('id', pending.booking_id)
                if (visita && !(futuros ?? 0)) {
                  const nomesServ = String(visita.service_name || '').split(/\s*\+\s*/).map((s: string) => s.trim()).filter(Boolean)
                  const { data: svcRows } = await admin.from('services').select('name, duration_minutes').in('name', nomesServ)
                  if (nomesServ.length && (svcRows || []).length === nomesServ.length) {
                    const duracao = (svcRows || []).reduce((a: number, s: any) => a + Number(s.duration_minutes || 0), 0) || Number(visita.duration_minutes) || 40
                    const { data: cadencia } = await admin.rpc('customer_visit_cadence_days', { p_phone: phone })
                    const retorno = retornoTipicoDias(typeof cadencia === 'number' ? cadencia : null, nomesServ[0])
                    let escolhido: { date: string, time: string } | null = null
                    for (const iso of candidatosRetorno(String(visita.booking_date).slice(0, 10), retorno, hojeISO).slice(0, 4)) {
                      const { data: slotRows } = await admin.rpc('get_available_slots', { p_date: iso, p_duration_minutes: duracao })
                      const t = horarioMaisProximo((slotRows || []).map((x: any) => String(x.slot_time).slice(0, 5)), String(visita.start_time || '').slice(0, 5))
                      if (t) { escolhido = { date: iso, time: t }; break }
                    }
                    if (escolhido) {
                      const wd = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'][diaDaSemana(escolhido.date)]
                      ofertaRetorno = `Quer já deixar o próximo reservado? ${typeof cadencia === 'number' ? `Pela sua rotina, ${wd}` : wd.charAt(0).toUpperCase() + wd.slice(1)} (${escolhido.date.slice(8, 10)}/${escolhido.date.slice(5, 7)}) às ${escolhido.time} fica bom — ${nomesServ.join(' + ')}. Me responde *sim* que eu reservo, ou me diz outro dia.`
                      const { data: convRow } = await admin.from('whatsapp_conversations').select('state').eq('phone', phone).maybeSingle()
                      const st = (convRow?.state && typeof convRow.state === 'object') ? convRow.state as Record<string, unknown> : {}
                      await admin.from('whatsapp_conversations').update({ state: { ...st, services: nomesServ, date: escolhido.date, time: null, period: null, completed: false, pending_rebook: { date: escolhido.date, time: escolhido.time, services: nomesServ, after_booking_id: pending.booking_id }, last_question: { kind: 'rebook', at: new Date().toISOString(), reply: 'Quer já deixar o próximo reservado' } }, updated_at: new Date().toISOString() }).eq('phone', phone)
                      console.log('[whatsapp-webhook] oferta de retorno na saída', phone, escolhido.date, escolhido.time, `cadencia=${cadencia ?? 'padrao'}`)
                    }
                  }
                }
              } catch (e) { console.error('[whatsapp-webhook] oferta de retorno na saída', e) }
              // v29.376.0 (Juliano, 25/11/2026, caso Edgard: menos palavras): agradece e um pedido só; saíram
              // "já nos avaliou? responda 1" e o convite de sugestão. O "1" de quem já avaliou continua entendido.
              const PROXIMO_HORARIO_TXT = 'Quando quiser o próximo, é só escolher o horário por aqui, leva menos de um minuto:\nhttps://www.barbeariadoju.com.br/agendar/?utm_source=whatsapp&utm_medium=pesquisa&utm_campaign=proximo_horario'
              const reply = ofertaRetorno
                ? (alreadyReviewed
                  ? `Que bom saber disso! Obrigado pela preferência.\n\n${ofertaRetorno}\n\nSe postar no Instagram, marque o *@barbeariadoju_* (com o _ no final).`
                  : skipGoogleAsk
                    ? `Que ótimo saber disso! Obrigado pela preferência.\n\n${ofertaRetorno}`
                    : `Que ótimo saber disso! Obrigado pela preferência.\n\n${ofertaRetorno}\n\nSe puder, deixe sua avaliação no Google (leva menos de um minuto):\n${trackedReviewLink}`)
                : alreadyReviewed
                // v29.83.0 (plano de crescimento do IG, 27/08): quem JÁ avaliou no Google
                // ganha o convite de marcar a barbearia no Instagram — alcance emprestado
                // da rede do cliente. Quem ainda não avaliou continua recebendo SÓ o pedido
                // de avaliação (um CTA por mensagem; o Google vale mais pro SEO local).
                // ATENÇÃO: existe uma conta homônima @barbeariadoju (SEM underline) — cliente
                // real já marcou a errada. O underline no fim faz parte do nosso handle.
                // v29.427.0 (Juliano, 17/12/2026): quem já avaliou (ou não recebe o pedido do Google) ganha o link
                // da agenda para o próximo horário, no lugar do convite do Instagram. Curto: mostra que é simples.
                ? `Que bom saber disso! Obrigado pela preferência.\n\n${PROXIMO_HORARIO_TXT}`
                : skipGoogleAsk
                  ? `Que ótimo saber disso! Obrigado pela preferência.\n\n${PROXIMO_HORARIO_TXT}`
                  : `Que ótimo saber disso! Obrigado pela preferência.\n\nSe puder, deixe sua avaliação no Google (leva menos de um minuto):\n${trackedReviewLink}`
              await sendWhatsapp(phone, reply, true)
              // Marca que a etapa 2 saiu — é isso que permite interpretar um "1" seguinte
              // como "já avaliei" em vez de resposta solta.
              if (!alreadyReviewed && !skipGoogleAsk) {
                await admin.rpc('mark_google_ask_sent', { p_token: pending.token })
              }
              return
            }
          } else if (isUnsatisfied) {
            const { data: submitResult } = await admin.rpc('submit_experience_response', { p_token: pending.token, p_response: 'feedback', p_feedback: null })
            if (submitResult?.ok) {
              // v29.60.0 — pedido do Juliano (21/08/2026): o "2" não pode cair num "o que
              // podemos fazer?" genérico. O cliente insatisfeito recebe um menu CONCRETO de
              // reparação: reparo sem custo, ressarcimento, ou desabafo/sugestão. O estado
              // pending_unsat roteia a resposta (número ou texto livre) mesmo com o
              // human_takeover ligado — os interceptadores rodam antes da JuIA.
              const reply = `Poxa, sinto muito que não tenha sido como esperávamos. Quero resolver isso da melhor forma pra você. Como prefere?\n*1* — Reagendar um novo atendimento, sem nenhum custo, pra fazermos o reparo/ajuste\n*2* — Ressarcimento do valor pago\n*3* — Deixar uma sugestão ou contar o que aconteceu\n\nPode responder com o número ou escrever à vontade — o Juliano também vai ler esta conversa pessoalmente.`
              await sendWhatsapp(phone, reply, true)
              const { data: unsatConvRow } = await admin.from('whatsapp_conversations').select('state').eq('phone', phone).maybeSingle()
              const unsatStateNow = (unsatConvRow?.state || {}) as Record<string, unknown>
              await admin.from('whatsapp_conversations').upsert({ phone, state: { ...unsatStateNow, pending_unsat: { token: pending.token, customer_name: pending.customer_name || null, at: new Date().toISOString() } }, human_takeover: true, human_takeover_at: new Date().toISOString(), last_message_at: new Date().toISOString(), updated_at: new Date().toISOString() }, { onConflict: 'phone' })
              const pushSecret = Deno.env.get('PUSH_WEBHOOK_SECRET')
              if (pushSecret) {
                await fetchWithTimeout(`${supabaseUrl}/functions/v1/send-push`, {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json', 'x-webhook-secret': pushSecret },
                  body: JSON.stringify({
                    custom: {
                      title: '😕 Cliente insatisfeito',
                      body: `${pending.customer_name || phone} ficou insatisfeito. Mandei o menu (1 reparo · 2 ressarcimento · 3 sugestão) — a escolha dele chega em outro push.`,
                      url: 'https://wa.me/' + phone,
                      tag: `whatsapp-unsatisfied-${phone}`,
                    },
                  }),
                }).catch((error) => console.error('[whatsapp-webhook] push unsatisfied', error))
              }
              return
            }
          } else if (ambiguousShortReply && !(await juiaFalouDepoisDaPesquisa())) {
            // v29.51.0 — caso Frei (19/08): "Eu que agradeço" levou um seco "Não entendi".
            // Gentileza recebe gentileza; o lembrete da pesquisa vai junto, mas acolhendo.
            const courtesy = /eu que agradeco|obrigad|valeu|de nada|disponha|abraco|amem|\bamen\b|tmj|por nada/.test(trimmedNormalized)
            const reply = courtesy
              ? `Nós que agradecemos${pending.customer_name ? `, ${primeiroNome(pending.customer_name)}` : ''}! 🙏 Quando puder, me conta como foi o atendimento: digite *1* se ficou satisfeito, ou *2* se ficou insatisfeito. 😊`
              : 'Não entendi 🙂 Digite *1* se ficou satisfeito, ou *2* se ficou insatisfeito.'
            await sendWhatsapp(phone, reply)
            return
          }
          // Mensagem longa/claramente sobre outro assunto (não curta e ambígua) ou
          // submitResult veio ok:false (ex: token expirado após 30 dias) — cai pro fluxo
          // normal da JuIA abaixo, sem travar o cliente na pesquisa.
        }

        // v28.31.0: resposta à pesquisa "por que você não agendou?" (mandada pelo
        // whatsapp-lead-followup no dia seguinte ao 1º nudge sem resposta). Só intercepta
        // mensagem CURTA (<=60 caracteres) — igual ao gate da pesquisa de satisfação — pra
        // não sequestrar um pedido novo de verdade ("quero agendar amanhã às 15h" não devia
        // virar "motivo: outro"). Mensagem longa ou sem lead pendente cai pro fluxo normal.
        const trimmedText = text.trim()
        if (trimmedText.length <= 60 && !juiaAwaitingAnswer && !quotedTarget) {
          const { data: pendingLead } = await admin
            .from('conversation_leads')
            .select('phone, updated_at')
            .eq('phone', phone)
            .eq('followup_stage', 2)
            .is('reason', null)
            .maybeSingle()
          // v29.215.0 — caso Otavio (sábado 19/09, 10h57): dias depois da pesquisa de motivo, ele abriu
          // conversa nova com "Ola" e recebeu "Entendido, muito obrigado pelo retorno!" — a saudação foi
          // lida como resposta livre da pesquisa. Saudação ou pedido novo não é motivo: a pesquisa velha
          // morre em silêncio e a mensagem segue pro fluxo normal da JuIA.
          // v29.349.0 — caso Marcello (06/11/2026, 10h31): "Bom diaa" ouviu "Entendido, muito obrigado pelo retorno!" —
          // a pesquisa era de 08/10 (um mês antes) e o "diaa" com letra repetida escapou da saudação. Saudação aceita
          // letra esticada ("oii", "bom diaaa", "boa tardee"), e pesquisa com mais de 3 dias também morre em silêncio.
          const pesquisaVelha = pendingLead && (Date.now() - new Date(String((pendingLead as any).updated_at || 0)).getTime()) > 3 * 24 * 3600 * 1000
          // v29.365.0 — caso Raphael (17/11/2026, 11h19): o último recado era "Seu horário ainda não ficou reservado. Se quiser,
          // me diz qual horário que eu reservo", ele respondeu "Dia 19" e ouviu "Entendido, muito obrigado pelo retorno!" — o
          // \bdia\b do motivo 1 pegou a data. Dia com número, data, dia da semana, hoje/amanhã ou hora é PEDIDO de horário.
          const pediuDataOuHora = /\b(dia \d{1,2}|\d{1,2}\/\d{1,2}|hoje|amanha|segunda|terca|quarta|quinta|sexta|sabado|\d{1,2}(:\d{2}|h\d{0,2}))\b/.test(normalize(trimmedText))
          const abriuConversaNova = pendingLead && (pesquisaVelha || pediuDataOuHora ||/^(ola+|oi+|oie+|opa+|eai+|e ai+|bo+m dia+|boa tarde+|boa noite+|fala+|salve+)\b/.test(normalize(trimmedText)) || /\b(tem|teria|quero|queria|gostaria|preciso|marcar|agendar|horario|vaga|encaix)\b/.test(normalize(trimmedText)))
          if (abriuConversaNova) {
            await admin.from('conversation_leads').delete().eq('phone', phone)
            console.log('[whatsapp-webhook] pesquisa de motivo encerrada em silêncio: cliente abriu conversa nova', phone)
          }
          if (pendingLead && !abriuConversaNova) {
            const normalizedLeadReply = normalize(trimmedText)
            let reason: string | null = null
            if (/^1\b|horario|\bdia\b|\bdata\b/.test(normalizedLeadReply)) reason = 'sem_horario_desejado'
            else if (/^2\b|preco|caro|valor/.test(normalizedLeadReply)) reason = 'preco'
            else if (/^3\b|pesquisando|so olhando|cotando|so vendo/.test(normalizedLeadReply)) reason = 'so_pesquisando'
            else reason = 'outro'
            await admin.from('conversation_leads').update({
              reason,
              reason_detail: reason === 'outro' ? trimmedText : null,
              responded_at: new Date().toISOString(),
              updated_at: new Date().toISOString(),
            }).eq('phone', phone)
            await sendWhatsapp(phone, 'Entendido, muito obrigado pelo retorno! 🙏 Qualquer coisa, é só me chamar por aqui.')
            if (reason === 'outro') {
              const pushSecret = Deno.env.get('PUSH_WEBHOOK_SECRET')
              if (pushSecret) {
                await fetchWithTimeout(`${supabaseUrl}/functions/v1/send-push`, {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json', 'x-webhook-secret': pushSecret },
                  body: JSON.stringify({
                    custom: {
                      title: '💬 Motivo de não-agendamento',
                      body: `${phone}: ${trimmedText}`.slice(0, 180),
                      url: 'https://wa.me/' + phone,
                      tag: `lead-reason-${phone}`,
                    },
                  }),
                }).catch((error) => console.error('[whatsapp-webhook] push lead reason', error))
              }
            }
            return
          }
        }

        // A partir daqui a resposta é gerada e enviada — trava por telefone para não
        // processar duas mensagens do mesmo cliente em paralelo (ver acquireLock acima).
        console.log('[whatsapp-webhook] marco:interceptadores-ok', phone)
        const locked = await acquireLock(admin, phone)
        try {
          // Relê o estado mais recente: se esperamos pela trava, outra mensagem pode
          // ter atualizado o estado (ex.: um agendamento concluído) enquanto esperávamos.
          const { data: freshConversation } = await admin
            .from('whatsapp_conversations')
            .select('state, human_takeover, human_takeover_at')
            .eq('phone', phone)
            .maybeSingle()
          if (isTakeoverActive(freshConversation)) return
          const activeState = freshConversation?.state || conversation?.state || {}

          const { data: recentMessages } = await admin
            .from('whatsapp_messages')
            .select('direction, body, created_at')
            .eq('phone', phone)
            // v28.38.0 (item 6): janela é o DIA CALENDÁRIO atual (Brasília), não mais um
            // rolling de 6h — histórico de dias ANTERIORES continua de fora (histórico de
            // dias atrás no prompt fazia o modelo responder no contexto errado, mesmo caso
            // da Nicole), mas dentro do mesmo dia o modelo agora vê a conversa inteira,
            // mesmo com um intervalo de várias horas no meio (ex.: pergunta de manhã,
            // agendamento à tarde). Não confundir com STALE_CONVERSATION_MS (6h) abaixo,
            // que continua controlando só o reset do state ESTRUTURADO (data/serviço
            // escolhidos) — são propósitos diferentes.
            .gte('created_at', startOfTodaySP())
            .order('created_at', { ascending: false })
            .limit(HISTORY_LIMIT)

          const history = (recentMessages || [])
            .reverse()
            .slice(0, -1)
            .map((m) => ({ role: m.direction === 'in' ? 'user' : 'assistant', content: m.body }))

          console.log('[whatsapp-webhook] marco:chamando-ia', phone)
          const aiResponse = await fetchWithTimeout(`${supabaseUrl}/functions/v1/ju-ia-site`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${serviceRoleKey}` },
            body: JSON.stringify({
              message: text,
              state: activeState,
              session_id: `whatsapp:${phone}`,
              history,
              verified_phone: phone,
              whatsapp_name: pushName,
              // v29.389.0 — o texto vai sem o "🎙️"/"📷" do whatsapp_messages; sem estes dois avisos a trava do
              // áudio sem pedido (v29.385.0) nunca disparava, e a JuIA não sabia que a mensagem era uma foto.
              audio: audioTranscribed,
              foto: imageDescribed,
            }),
          // v29.170.0 — caso Venilson (10/09/2026, 21h50): a JuIA levou 16 s pra responder "Vou para
          // Bragança sábado" (consultou agenda, RESERVOU sábado 14:15 e montou a confirmação), o
          // timeout padrão de 15 s abortou a espera aqui — mas a reserva já estava no banco. O
          // cliente nunca viu o "Reservado!", e a mensagem seguinte encontrou o sábado "cheio".
          // Abortar a espera não desfaz o que a IA já fez: espera o que ela precisar (teto 45 s).
          }, 45000)

          const ai = await aiResponse.json().catch(() => ({}))
          if (!aiResponse.ok) {
            console.error('[whatsapp-webhook] ju-ia-site falhou', aiResponse.status, ai)
            return
          }
          // v29.85.0: resposta VAZIA com HTTP 200 é silêncio de propósito (despedida repetida
          // da v29.64, segunda dispensa da v29.85) — antes caía no return de "falhou" e o
          // estado da conversa se perdia sem ser salvo. Salva e sai em silêncio.
          if (!String(ai?.reply || '').trim()) {
            await admin.from('whatsapp_conversations').update({ state: ai?.state || activeState, updated_at: new Date().toISOString() }).eq('phone', phone)
            console.log('[whatsapp-webhook] JuIA em silêncio de propósito', phone)
            return
          }
          // v29.350.0 — caso Alessandra (05/11/2026, 15h29): "Tudo bem tbm!!" e, 12 s depois, "Sou Alessandra, esposa do
          // Marcelo!". A resposta da primeira saiu 0,1 s DEPOIS da segunda chegar (cruzou: o cliente digitou antes de ver) e
          // as duas foram "Que bom! Me diz o que você precisa…" e "Que bom! Como posso ajudar vocês hoje?". A trava de
          // resposta obsoleta não pega esse cruzamento (a checagem já tinha passado). Se a resposta nova é só um "como
          // posso ajudar" e a última nossa, há menos de 60 s, já era um, a nova não sai: a pergunta já está com o cliente.
          {
            const generica = (t: string) => /\b(como posso (te |lhe )?ajudar|me diz o que (voce |você )?precisa|em que posso ajudar)\b/i.test(t) && !/\d{1,2}:\d{2}|R\$/.test(t)
            if (generica(String(ai.reply))) {
              const { data: ultimaNossa } = await admin.from('whatsapp_messages').select('body, created_at').eq('phone', phone).eq('direction', 'out').order('created_at', { ascending: false }).limit(1).maybeSingle()
              if (ultimaNossa && Date.now() - new Date(ultimaNossa.created_at).getTime() < 60000 && generica(String(ultimaNossa.body || ''))) {
                await admin.from('whatsapp_conversations').update({ state: ai?.state || activeState, updated_at: new Date().toISOString() }).eq('phone', phone)
                console.log('[whatsapp-webhook] resposta genérica repetida não enviada (cruzou com a anterior)', phone)
                return
              }
            }
          }

          let reply = String(ai.reply)
          let handoff = Boolean(ai.handoff)
          // v29.63.0 (caso Plinio): a JuIA assumiu uma pergunta de agenda durante o handoff —
          // avisa que o Juliano está atendendo, mas resolve. E não volta a mudar por causa
          // de um handoff repetido do modelo na mesma resposta.
          if (takeoverAssumidoPelaJuia) {
            // v29.170.0 — caso Venilson (21h54): "está atendendo na cadeira agora" às dez da noite.
            const hSP = Number(new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', hour: '2-digit', hourCycle: 'h23' }).format(new Date()))
            const wdSP = new Date(new Date().toLocaleString('en-US', { timeZone: 'America/Sao_Paulo' })).getDay()
            const naCadeira = wdSP >= 2 && wdSP <= 5 && hSP >= 8 && hSP < 17 // v29.395.0/v29.397.0: o Juliano sai às 16h30; v29.425.0: sábado é todo do Dwight
            const sabadoAberto = wdSP === 6 && hSP >= 8 && hSP < 19
            reply = naCadeira ? `O Juliano está atendendo na cadeira agora, mas eu já te adianto: ${reply}` : sabadoAberto ? `O Juliano te responde assim que puder, mas eu já te adianto: ${reply}` : `O Juliano já encerrou por hoje, mas eu já te adianto: ${reply}`
            handoff = false
          }

          // v28.44.4: anti-papagaio — caso real (Juliano, 02/08/2026): ele encaminhou 3
          // mensagens de divulgação com a palavra "barba" (link + textos do lançamento do
          // e-book) e a JuIA respondeu o MESMO menu de barba 3 vezes em 3 minutos, uma pra
          // cada mensagem (espaçadas >6s, então o debounce não agrupa). Se a resposta
          // gerada é idêntica à última que o bot mandou pra esse telefone há menos de 10
          // minutos, fica em silêncio em vez de repetir feito robô — quem mandou a mesma
          // coisa de novo em seguida já recebeu a resposta.
          const { data: lastOut } = await admin
            .from('whatsapp_messages')
            .select('body, created_at')
            .eq('phone', phone)
            .eq('direction', 'out')
            .order('created_at', { ascending: false })
            .limit(1)
            .maybeSingle()
          // v29.346.0 — caso Vitor (05/11/2026, 09h22): a JuIA disse "me embolei... já estou vendo com o Juliano"
          // e, no "Ok" do cliente, mandou a oferta de horário que tinha acabado de se embolar. Quem só confirmou
          // que vai esperar o Juliano não pergunta nada: silêncio (o push do "me embolei" já saiu). Qualquer
          // mensagem com conteúdo (um horário, uma pergunta) segue para a JuIA como antes (v29.295.0).
          if (lastOut && /^Desculpe, me embolei aqui\./.test(String(lastOut.body || '')) && Date.now() - new Date(lastOut.created_at).getTime() < 60 * 60 * 1000) {
            const { data: entradaAck } = await admin
              .from('whatsapp_messages')
              .select('body, created_at')
              .eq('phone', phone)
              .eq('direction', 'in')
              .order('created_at', { ascending: false })
              .limit(1)
              .maybeSingle()
            const ack = String(entradaAck?.body || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[!.,]+/g, ' ').trim()
            const soConfirma = Boolean(entradaAck) && new Date(entradaAck!.created_at).getTime() > new Date(lastOut.created_at).getTime() &&
              /^(ok+|okay|blz|beleza|certo|ta|ta bom|ta certo|tudo bem|tranquilo|show|joia|perfeito|combinado|fico no aguardo|aguardo|no aguardo|obrigad[oa]|valeu|vlw|sim|👍|🙏|👍🏻|👍🏼|👍🏽)( (obrigad[oa]|valeu|aguardo|fico no aguardo))?$/u.test(ack)
            if (soConfirma) {
              console.log('[whatsapp-webhook] cliente só confirmou depois do "me embolei" — silêncio até o Juliano', phone)
              await admin.from('whatsapp_conversations').update({ state: ai.state || activeState, updated_at: new Date().toISOString() }).eq('phone', phone)
              return
            }
          }
          // v29.27.0 — BURACO REAL (caso Vitoria, 15/08/2026, 11:07): o anti-papagaio acima
          // engoliu uma resposta a uma pergunta NOVA e o cliente ficou no vácuo — perdemos a
          // venda. Ela pediu "corte + barba express", a JuIA respondeu "não encontrei
          // horário"; ela emendou "então quero somente corte / para hoje" (com 12:15, 12:30,
          // 14:15 e 14:30 livres!), a IA regerou a MESMA frase, o anti-papagaio suprimiu e
          // ninguém falou mais nada. A cliente nunca foi respondida.
          //
          // A distinção que faltava: repetir resposta para o cliente que repetiu a mensagem é
          // papagaio (suprimir é certo). Repetir resposta para quem perguntou algo NOVO é a IA
          // travada — e aí silêncio é o pior desfecho possível. Nesse caso não calamos: a
          // JuIA assume que empacou, responde curto e honesto, e chama o Juliano.
          let embolouSemTrancar = false
          if (lastOut && lastOut.body === reply && Date.now() - new Date(lastOut.created_at).getTime() < 10 * 60 * 1000) {
            const { data: ultimasEntradas } = await admin
              .from('whatsapp_messages')
              .select('body, created_at')
              .eq('phone', phone)
              .eq('direction', 'in')
              .order('created_at', { ascending: false })
              .limit(2)
            const norm = (s: string) => String(s || '').toLowerCase().replace(/\s+/g, ' ').trim()
            const clienteRepetiu =
              (ultimasEntradas?.length ?? 0) >= 2 && norm(ultimasEntradas![0].body) === norm(ultimasEntradas![1].body)
            // v29.295.0 — caso Vanessa (20/10/2026, 10h20): a JuIA mandou a lista da manhã às 10:20:50 e ela
            // perguntou "Q horario?" às 10:20:52 — as mensagens se cruzaram, ela ainda não tinha lido a lista.
            // A IA regerou a mesma lista (certo), e este bloco trocou por "me embolei" + takeover: o "11:30"
            // que ela mandou 15 s depois ficou sem resposta e o Juliano teve que ver pelo print. Pergunta que
            // chegou até 30 s depois da nossa resposta foi feita sem ter lido: a resposta já está lá, silêncio.
            const cruzou = Boolean(ultimasEntradas?.[0]?.created_at) &&
              new Date(ultimasEntradas![0].created_at).getTime() - new Date(lastOut.created_at).getTime() <= 30 * 1000

            if (clienteRepetiu || cruzou) {
              console.log('[whatsapp-webhook] anti-papagaio: resposta suprimida', cruzou ? '(mensagens cruzadas)' : '(cliente repetiu)', phone)
              await admin.from('whatsapp_conversations').update({ state: ai.state || activeState, updated_at: new Date().toISOString() }).eq('phone', phone)
              return
            }

            console.warn('[whatsapp-webhook] IA repetiu resposta para pergunta nova — contornando em vez de calar', phone)
            reply = 'Desculpe, me embolei aqui. Já estou vendo isso certinho com o Juliano e te respondo em instantes.'
            // v29.295.0 (mesmo caso): o "me embolei" avisa o Juliano, mas não tranca a conversa — a próxima
            // mensagem do cliente (um horário, um "sim") a JuIA resolve. Se o Juliano responder na mão, o eco
            // dele liga o takeover como sempre.
            embolouSemTrancar = true
          }

          // v29.43.0 — caso Guilherme Silva (17/08, 18:43): tres mensagens picadas em 14s
          // renderam DUAS respostas da JuIA com 6s de diferenca, ambas perguntando o servico.
          // A checagem "o cliente escreveu de novo depois desta mensagem?" so existia no
          // sendWhatsapp das respostas curtas — a resposta principal da IA saia por este
          // caminho direto, sem ela. Agora vale aqui tambem: se chegou mensagem nova enquanto
          // a IA pensava, esta resposta nasceu velha e quem processa a nova responde por todas.
          // v29.170.0 (mesmo caso Venilson): resposta que CONFIRMA uma reserva nunca é obsoleta —
          // a reserva existe, e o cliente precisa saber. Só o resto pode ser descartado.
          const confirmaReserva = /Reservado!|Prontinho! Mudei|Prontinho! Troquei/.test(reply)
          if (!confirmaReserva && await respostaFicouObsoleta()) {
            console.warn('[whatsapp-webhook] resposta da IA descartada: cliente escreveu de novo antes do envio', phone)
            await devolverTurno()
            return
          }
          // v29.64.0 (caso Helder): resposta VAZIA é a JuIA escolhendo silêncio de propósito
          // (ex.: segunda despedida seguida). Salva o estado e não manda nada.
          if (!String(reply || '').trim()) {
            await admin.from('whatsapp_conversations').update({ state: ai.state || activeState, updated_at: new Date().toISOString() }).eq('phone', phone)
            console.log('[whatsapp-webhook] JuIA em silêncio de propósito (despedida já respondida)', phone)
            return
          }
          // v29.85.0 — casos Rodrigo 16h07 e Lucas Bueno 17h13 (27/08): o Juliano respondeu
          // NA MÃO enquanto a IA pensava e as duas vozes saíram no mesmo segundo. Última
          // checagem antes do envio: mensagem HUMANA nesta conversa nos últimos 3 minutos =
          // a conversa é dele, a resposta da IA morre em silêncio (o eco fromMe já ligou o
          // takeover; isto aqui só fecha a janela de corrida do processamento em andamento).
          {
            // v29.343.0 — caso 04/11 (final 4356, 13h00): o Juliano respondeu às 13:00:19, o cliente respondeu
            // "Amanhã, às 17h15" às 13:00:49 e a JuIA ficou calada — a mensagem humana era ANTERIOR à do cliente.
            // Só conta a mensagem humana enviada depois da última mensagem do cliente (a corrida de verdade).
            const { data: ultimaDoCliente } = await admin.from('whatsapp_messages').select('created_at')
              .eq('phone', phone).eq('direction', 'in').order('created_at', { ascending: false }).limit(1)
            const desdeCliente = ultimaDoCliente?.[0]?.created_at || new Date(Date.now() - 3 * 60 * 1000).toISOString()
            const { data: humanRecente } = await admin.from('whatsapp_messages').select('id')
              .eq('phone', phone).eq('direction', 'out').eq('sent_by', 'human')
              .gte('created_at', new Date(Date.now() - 3 * 60 * 1000).toISOString())
              .gt('created_at', desdeCliente)
              .limit(1)
            if (humanRecente && humanRecente.length) {
              console.warn('[whatsapp-webhook] resposta da IA descartada: o Juliano respondeu enquanto a IA pensava', phone)
              return
            }
          }
          const sendResponse = await fetchWithTimeout(`${evolutionApiUrl}/message/sendText/${evolutionInstance}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', apikey: evolutionApiKey },
            body: JSON.stringify({ number: phone, text: semEmoji(reply) }),
          })
          const sendData = await sendResponse.json().catch(() => ({}))
          const sentMessageId = String(sendData?.key?.id || '') || null

          await admin.from('whatsapp_messages').insert({
            phone,
            direction: 'out',
            body: semEmoji(reply),
            sent_by: 'bot',
            evolution_message_id: sentMessageId,
          })

          await admin.from('whatsapp_conversations').update({
            state: ai.state || activeState,
            human_takeover: handoff,
            human_takeover_at: handoff ? new Date().toISOString() : null,
            updated_at: new Date().toISOString(),
          }).eq('phone', phone)

          if (handoff || embolouSemTrancar) {
            const pushSecret = Deno.env.get('PUSH_WEBHOOK_SECRET')
            if (pushSecret) {
              await fetchWithTimeout(`${supabaseUrl}/functions/v1/send-push`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'x-webhook-secret': pushSecret },
                body: JSON.stringify({
                  custom: {
                    title: '💬 WhatsApp precisa de você',
                    body: handoff
                      ? `A JuIA não conseguiu resolver com ${phone}. Continue a conversa pelo WhatsApp.`
                      : `A JuIA se embolou com ${phone}. Ela segue atendendo a próxima mensagem; confira a conversa.`,
                    url: 'https://wa.me/' + phone,
                    tag: `whatsapp-handoff-${phone}`,
                  },
                }),
              }).catch((error) => console.error('[whatsapp-webhook] push handoff', error))
            }
          }
        } finally {
          if (locked) await releaseLock(admin, phone)
        }
      } catch (error) {
        console.error('[whatsapp-webhook] background', error)
      }
    }

    // @ts-ignore — EdgeRuntime é global do runtime das Edge Functions da Supabase (não existe
    // no Deno padrão): roda a promise depois de já termos mandado a resposta HTTP abaixo.
    EdgeRuntime.waitUntil(processBuffered())

    return json({ ok: true, buffered: true })
  } catch (error) {
    console.error('[whatsapp-webhook]', error)
    return json({ error: error instanceof Error ? error.message : 'Erro interno.' }, 500)
  }
})
