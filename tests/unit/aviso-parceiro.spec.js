import { describe, it, expect } from 'vitest';
import { textoAvisoParceiro, quandoFalado, horaFalada } from '../../supabase/functions/_shared/aviso-parceiro.ts';

// v29.396.0 — aviso único do barbeiro parceiro para quem já é cliente. Nomes fictícios.

describe('aviso do barbeiro parceiro', () => {
  it('hora falada sem ":00"', () => {
    expect(horaFalada('18:00:00')).toBe('18h');
    expect(horaFalada('16:30')).toBe('16h30');
    expect(horaFalada('09:15')).toBe('9h15');
  });
  it('quando: hoje, amanhã e dia da semana com data', () => {
    expect(quandoFalado('2026-12-04', '18:00:00', '2026-12-04')).toBe('hoje às 18h');
    expect(quandoFalado('2026-12-05', '15:30:00', '2026-12-04')).toBe('amanhã às 15h30');
    expect(quandoFalado('2026-12-09', '17:00:00', '2026-12-04')).toBe('quarta, 09/12, às 17h');
  });
  it('texto: primeira pessoa do Juliano, nome do parceiro, horário, saída para o Juliano, sem emoji', () => {
    const t = textoAvisoParceiro({ nome: 'Fulano nutrição', parceiro: 'Dwight', data: '2026-12-09', hora: '17:00:00', hoje: '2026-12-04' });
    expect(t.startsWith('Olá, Fulano, tudo bem? Aqui é o Juliano')).toBe(true);
    expect(t).toContain('No seu horário de quarta, 09/12, às 17h, quem vai te atender é ele.');
    expect(t).toContain('O Dwight é de minha total confiança');
    expect(t).toContain('Se preferir ser atendido por mim');
    expect(/\p{Extended_Pictographic}/u.test(t)).toBe(false);
    expect(t.length).toBeLessThan(520);
  });
  it('sem nome, cumprimenta sem nome', () => {
    expect(textoAvisoParceiro({ nome: '', parceiro: 'Dwight', data: '2026-12-04', hora: '19:15', hoje: '2026-12-04' }).startsWith('Olá, tudo bem? Aqui é o Juliano')).toBe(true);
  });
  it('v29.402.0 (caso Anderson): sem vaga do Juliano antes, não promete "mais cedo"', () => {
    const base = { nome: 'Fulano', parceiro: 'Dwight', data: '2026-12-05', hora: '11:50:00', hoje: '2026-12-05' };
    expect(textoAvisoParceiro({ ...base, julianoTemMaisCedo: false })).not.toContain('mais cedo');
    expect(textoAvisoParceiro({ ...base, julianoTemMaisCedo: false })).toContain('outro dia em que eu tenha horário');
    expect(textoAvisoParceiro({ ...base, julianoTemMaisCedo: true })).toContain('um horário mais cedo');
  });
});
