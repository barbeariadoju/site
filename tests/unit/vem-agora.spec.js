import { describe, it, expect } from 'vitest';
import { textoVemAgora, horaDoAceiteAgora } from '../../supabase/functions/_shared/vem-agora.ts';

describe('"consigo cortar agora?" (v29.443.0, caso Angelo)', () => {
  it('convite: diz para vir, com hora e serviço, sem emoji', () => {
    const t = textoVemAgora('Angelo', '12:05', 'Corte de cabelo');
    expect(t).toMatch(/^Consigo sim, Angelo\. Pode vir agora: deixo reservado às 12:05 para Corte de cabelo\./);
    expect(t).not.toMatch(/\p{Extended_Pictographic}|livre|vazi/u);
  });
  // oferecido 12:05; agora = 11:57 (717) ou 12:07 (727)
  it.each([
    ['sim', 717, '12:05'], ['Pode confirmar', 717, '12:05'], ['to indo', 717, '12:05'], ['12:05', 717, '12:05'], ['👍', 717, '12:05'],
    ['sim', 727, '12:10'], ['chego em 20 minutos', 717, '12:20'], ['uns 5 min', 717, '12:05'], ['sim, chego em meia hora', 717, '12:30'],
    ['nao, obrigado', 717, null], ['pode ser amanha?', 717, null], ['pode ser as 15h?', 717, null], ['quanto custa?', 717, null],
    ['mais tarde eu vou', 717, null], ['chego em 90 minutos', 717, null], ['bom dia', 717, null],
  ])('%s (%i) → %s', (msg, agora, esperado) => { expect(horaDoAceiteAgora(msg, '12:05', agora)).toBe(esperado); });
});
