import { describe, it, expect } from 'vitest'
import { ehCodigoInterno, telefoneJuntoDoCodigo, gemeaComTelefone } from '../../supabase/functions/_shared/codigo-interno.ts'

// Números fictícios: o repositório é público.
const COD = '100000000000001'
const TEL = '5511900000001'

describe('código interno do WhatsApp (caso Pedro, 18/12/2026)', () => {
  it('reconhece o código e não confunde telefone', () => {
    expect(ehCodigoInterno(`${COD}@lid`)).toBe(true)
    expect(ehCodigoInterno(`${COD}@s.whatsapp.net`)).toBe(true)
    expect(ehCodigoInterno(`${TEL}@s.whatsapp.net`)).toBe(false)
    expect(ehCodigoInterno('551190000001@s.whatsapp.net')).toBe(false)
    expect(ehCodigoInterno('447700900000@s.whatsapp.net')).toBe(false)
  })
  it('usa o telefone quando ele vem junto', () => {
    expect(telefoneJuntoDoCodigo({ key: { remoteJidAlt: `${TEL}@s.whatsapp.net` } })).toBe(TEL)
    expect(telefoneJuntoDoCodigo({ key: { senderPn: `${TEL}:12@s.whatsapp.net` } })).toBe(TEL)
    expect(telefoneJuntoDoCodigo({ key: { remoteJidAlt: `${COD}@lid` } })).toBe('')
    expect(telefoneJuntoDoCodigo({})).toBe('')
  })
  it('acha a mensagem gêmea', () => {
    const r = [{ phone: TEL, body: 'Só  corte ' }]
    expect(gemeaComTelefone('só corte', r)).toBe(TEL)
    expect(gemeaComTelefone('só barba', r)).toBe(null)
    expect(gemeaComTelefone('só corte', r, '5511900000002')).toBe(null)
    expect(gemeaComTelefone('', [{ phone: TEL, body: '' }])).toBe(null)
    expect(gemeaComTelefone('só corte', [{ phone: COD, body: 'só corte' }])).toBe(null)
  })
})
