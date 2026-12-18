// v29.432.0 — Mensagem que chega com o código interno do WhatsApp (LID) no lugar do telefone (caso Pedro, 18/12/2026).
//
// De vez em quando a Evolution entrega a mesma mensagem duas vezes: uma com o telefone e, uns 9 segundos depois, outra
// com um código de 15 dígitos ("...@lid"). O webhook tratava o código como um cliente novo, e a JuIA abria uma segunda
// conversa. Nos três casos de texto do histórico (05/08, 15/08 e 18/12) havia a gêmea com o telefone certo 8 a 9 s antes,
// e nenhuma resposta enviada ao código voltou com id de envio.

const soDigitos = (v: unknown) => String(v ?? '').split('@')[0].split(':')[0].replace(/\D/g, '')

/** Código interno: termina em @lid, ou tem 14+ dígitos (telefone do Brasil tem no máximo 13). */
export const ehCodigoInterno = (jid: string): boolean => {
  const j = String(jid || '')
  return /@lid$/i.test(j) || soDigitos(j).length >= 14
}

/** Telefone de verdade, quando a Evolution manda junto do código (o nome do campo muda com a versão). '' se não veio. */
export const telefoneJuntoDoCodigo = (data: any): string => {
  for (const c of [data?.key?.remoteJidAlt, data?.key?.senderPn, data?.remoteJidAlt, data?.senderPn]) {
    const d = soDigitos(c)
    if (c && !ehCodigoInterno(String(c)) && d.length >= 10) return d
  }
  return ''
}

const limpo = (t: unknown) => String(t ?? '').toLowerCase().replace(/\s+/g, ' ').trim()

/** A mesma mensagem já chegou com o telefone? `recentes` = entradas do último minuto. */
export const gemeaComTelefone = (
  texto: string,
  recentes: Array<{ phone: string; body: string }>,
  telefone = '',
): string | null => {
  const alvo = limpo(texto)
  if (!alvo) return null
  const achada = recentes.find((m) =>
    !ehCodigoInterno(m.phone) && (!telefone || m.phone === telefone) && limpo(m.body) === alvo)
  return achada ? achada.phone : null
}
