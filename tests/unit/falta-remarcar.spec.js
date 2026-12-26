import { describe, it, expect } from 'vitest';
import { textoFaltaRemarcar, quandoFoi, ehTextoFaltaRemarcar, respostaFaltaRemarcar } from '../../supabase/functions/_shared/falta-remarcar.ts';

const norm = (t) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const base = { nome: 'ANGELO EDUARDO', data: '2026-12-26', horario: '10:40:00', hoje: '2026-12-26' };

describe('convite para remarcar depois da falta (v29.442.0)', () => {
  it('texto: nome, horário, convite, sem emoji e sem número', () => {
    const t = textoFaltaRemarcar(base);
    expect(t).toMatch(/^Oi, Angelo\. Registramos a sua ausência no horário de hoje, às 10:40\./);
    expect(t).toContain('Quer remarcar para outro horário?');
    expect(t).not.toMatch(/\p{Extended_Pictographic}|\*1\*|Pix/u);
    expect(ehTextoFaltaRemarcar(t)).toBe(true);
    expect(textoFaltaRemarcar({ ...base, soComPix: true })).toContain('pagamento antecipado pelo Pix');
    expect(textoFaltaRemarcar({ ...base, nome: null })).toMatch(/^Oi\. /);
  });
  it('dia da falta', () => {
    expect(quandoFoi('2026-12-26', '2026-12-27')).toBe('de ontem');
    expect(quandoFoi('2026-12-26', '2026-12-28')).toBe('de sábado (26/12)');
  });
  it.each([
    ['Sim', 'sim'], ['Quero', 'sim'], ['Bom dia, quero sim', 'sim'], ['Boa tarde! Pode ser', 'sim'], ['Desculpa, esqueci hoje, quero remarcar', 'sim'],
    ['Pode ser amanhã à tarde?', 'quando'], ['Tem sábado às 10h?', 'quando'], ['Hoje não, pode ser amanhã?', 'quando'], ['Não consegui ir hoje, pode ser terça?', 'quando'],
    ['🎙️ Fala Ju, tudo bem? Viu, consegui cortar agora, não consegui aquela hora, começou a lotar a loja aqui.', 'quando'],
    ['Consigo ir agora não consegui antes', 'quando'], ['Posso ir daqui a pouco?', 'quando'], ['Não consigo agora', null], ['Não posso ir agora', null],
    ['Não', 'nao'], ['Não, obrigado', 'nao'], ['Agora não', 'nao'], ['Não quero remarcar', 'nao'], ['Depois eu marco', 'nao'],
    ['Desculpa, não consegui ir hoje', null], ['Tive um imprevisto', null], ['Bom dia', null], ['Não consegui ir', null],
  ])('%s → %s', (msg, esperado) => { expect(respostaFaltaRemarcar(norm(msg))).toBe(esperado); });
});
