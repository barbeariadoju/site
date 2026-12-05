import { primeiroNome } from './primeiro-nome.ts'

// v29.396.0 — aviso do barbeiro parceiro (pedido do Juliano, 04/12/2026). Quem JÁ é cliente e marca na faixa do
// Dwight (ter-sex a partir das 16h30, sábado à tarde) recebe UMA vez na vida um aviso de que quem atende é ele,
// para não chegar esperando o Juliano e se sentir enganado. Cliente de primeira vez não recebe (não tem com quem
// comparar). Remetente do WhatsApp é o Juliano: fala em primeira pessoa, sem emoji, sem comparar os dois.

const DIAS = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado']

const somarDias = (iso: string, n: number) => {
  const d = new Date(`${String(iso).slice(0, 10)}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}

/** "18h", "18h30" */
export const horaFalada = (hhmm: string) => {
  const [h, m] = String(hhmm || '').slice(0, 5).split(':')
  const hh = String(Number(h))
  return !m || m === '00' ? `${hh}h` : `${hh}h${m}`
}

/** "hoje às 18h", "amanhã às 17h", "quarta, 09/12, às 17h" */
export const quandoFalado = (data: string, hora: string, hoje: string) => {
  const iso = String(data).slice(0, 10)
  const h = horaFalada(hora)
  if (iso === hoje) return `hoje às ${h}`
  if (iso === somarDias(hoje, 1)) return `amanhã às ${h}`
  const dia = DIAS[new Date(`${iso}T12:00:00Z`).getUTCDay()]
  return `${dia}, ${iso.slice(8, 10)}/${iso.slice(5, 7)}, às ${h}`
}

// v29.402.0 — caso Anderson (05/12/2026, 08h45): o aviso prometeu "eu encontro um horário mais cedo", ele pediu a manhã
// e a manhã do Juliano estava cheia; a JuIA só tinha horários do Dwight para oferecer. Pedido do Juliano: quando ele
// não tem vaga antes do horário do cliente, o aviso não promete "mais cedo" — oferece ver outro dia com ele.
export const textoAvisoParceiro = (a: { nome?: string | null; parceiro: string; data: string; hora: string; hoje: string; julianoTemMaisCedo?: boolean }) => {
  const nome = primeiroNome(a.nome)
  const ola = nome ? `Olá, ${nome}, tudo bem?` : 'Olá, tudo bem?'
  return `${ola} Aqui é o Juliano, da Barbearia do Ju. Quero te avisar com antecedência: agora a barbearia conta com o ${a.parceiro}, barbeiro parceiro que atende no fim da tarde e aos sábados. No seu horário de ${quandoFalado(a.data, a.hora, a.hoje)}, quem vai te atender é ele.\n\n`
    + `O ${a.parceiro} é de minha total confiança, um excelente profissional, e trabalha com o mesmo cuidado de sempre. Se preferir ser atendido por mim, é só responder aqui que ${a.julianoTemMaisCedo === false ? 'eu vejo com você outro dia em que eu tenha horário' : 'eu encontro um horário mais cedo para você'}.`
}
