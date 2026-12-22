// v29.434.0 — marketing nunca vai para a equipe (pedido do Juliano, 22/12/2026). Em 21/12 às 10h01 o convite de
// retorno ("já faz quase duas semanas do seu corte") saiu para o celular do próprio Juliano, que tinha cortado com o
// Dwight. Telefone cadastrado em `professionals` (Juliano e Dwight) não recebe convite, pesquisa, aniversário,
// reativação nem campanha.
//
// Mesmo molde do sem-contato.ts: embrulha o fetch global e barra /message/send* para esses números. NÃO entra na
// trava geral de propósito: aviso-parceiro e partner-access precisam falar com o Dwight. Importar logo depois do
// sem-contato, só nas functions de marketing: `import '../_shared/sem-equipe.ts'`.
// Se a lista não carregar (rede), o envio segue (falha aberta).

const fetchAnterior = globalThis.fetch.bind(globalThis)
let cacheEquipe: { em: number; chaves: Set<string> } | null = null

async function telefonesDaEquipe(): Promise<Set<string>> {
  if (cacheEquipe && Date.now() - cacheEquipe.em < 60_000) return cacheEquipe.chaves
  const url = Deno.env.get('SUPABASE_URL')
  const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  const chaves = new Set<string>()
  if (url && key) {
    try {
      const r = await fetchAnterior(`${url}/rest/v1/professionals?select=phone&phone=not.is.null`, {
        headers: { apikey: key, Authorization: `Bearer ${key}` },
      })
      if (r.ok) {
        for (const p of await r.json()) {
          const d = String(p?.phone || '').replace(/\D/g, '')
          if (d.length >= 8) chaves.add(d.slice(-8))
        }
      }
    } catch (_) { /* falha aberta */ }
  }
  cacheEquipe = { em: Date.now(), chaves }
  return chaves
}

// Exportado para teste.
export async function envioParaEquipe(url: string, body: unknown, equipe?: Set<string>): Promise<boolean> {
  if (!/\/message\/send/.test(url) || typeof body !== 'string') return false
  let numero = ''
  try { numero = String(JSON.parse(body)?.number || '') } catch (_) { return false }
  const k = numero.replace(/\D/g, '').slice(-8)
  return k.length === 8 && (equipe || (await telefonesDaEquipe())).has(k)
}

globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
  if (await envioParaEquipe(url, init?.body)) {
    console.log('[sem-equipe] marketing barrado para telefone da equipe, final', String(JSON.parse(String(init?.body)).number).slice(-4))
    return new Response(JSON.stringify({ key: { id: 'NAO-ENVIADO-equipe' }, bloqueado: true }), {
      status: 200, headers: { 'Content-Type': 'application/json' },
    })
  }
  return fetchAnterior(input, init)
}) as typeof fetch
