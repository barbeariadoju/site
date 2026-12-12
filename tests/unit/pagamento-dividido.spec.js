import { describe, it, expect } from 'vitest';
import { lerPartes, formaPrincipal, totalCobrado, erroDaDivisao, duracaoDoGrupo } from '../../supabase/functions/_shared/pagamento-dividido.ts';
import { montarCupom } from '../../supabase/functions/_shared/comprovante.ts';

// Caso Pedro, 12/12/2026: 3 luzes de R$ 120; um pagou no Pix, um no crédito, um em dinheiro.
const tres = [{ method: 'pix', amount: 120 }, { method: 'credito', amount: 120 }, { method: 'dinheiro', amount: 120 }];
const pedro = { service_price: 360, products_price: 0, loyalty_discount: 0, credit_amount: 0 };

describe('pagamento dividido', () => {
  it('aceita quando fecha com o total e recusa quando não fecha', () => {
    expect(erroDaDivisao(lerPartes(tres).partes, pedro)).toBe('');
    expect(erroDaDivisao(tres.slice(0, 2), pedro)).toBe('A divisão soma R$ 240,00, mas o total a cobrar é R$ 360,00.');
  });
  it('centavos fecham sem erro de ponto flutuante', () => {
    const p = [{ method: 'pix', amount: 33.34 }, { method: 'pix', amount: 33.33 }, { method: 'debito', amount: 33.33 }];
    expect(erroDaDivisao(p, { service_price: 100 })).toBe('');
  });
  it('recusa uma parte só, forma desconhecida, a prazo e valor zerado', () => {
    for (const raw of [[tres[0]], null, [tres[0], { method: 'prazo', amount: 1 }], [tres[0], { method: 'pix', amount: 0 }]]) expect(lerPartes(raw).erro).not.toBe('');
  });
  it('forma principal é a de maior soma', () => {
    expect(formaPrincipal([{ method: 'credito', amount: 50 }, { method: 'pix', amount: 30 }, { method: 'pix', amount: 30 }])).toBe('pix');
  });
  it('total desconta prêmio e sinal confirmado, soma produto e crédito', () => {
    expect(totalCobrado({ service_price: 100, loyalty_discount: 50, products_price: 20, credit_amount: 10, prepay_amount: 25, prepay_confirmed_at: 'x' })).toBe(55);
    expect(totalCobrado({ service_price: 100, prepay_amount: 25 })).toBe(100);
  });
  it('cortesia, vale e Pix antecipado inteiro não dividem', () => {
    for (const x of [{ courtesy: true }, { gift_card_id: 'g' }, { prepay_confirmed_at: 'x' }]) expect(erroDaDivisao(tres, { ...pedro, ...x })).not.toBe('');
  });
  it('duração do grupo: só mexe acima de 240 min, e concluído não passa do tempo real', () => {
    expect(duracaoDoGrupo(120, 40, '12:00', true, 30)).toBe(120);
    expect(duracaoDoGrupo(300, 100, '12:00', false, 0)).toBe(300);
    expect(duracaoDoGrupo(300, 100, '12:00:00', true, 150)).toBe(150);
    expect(duracaoDoGrupo(300, 100, '20:00', false, 0)).toBe(239);
  });
  it('cupom lista cada parte', () => {
    const c = montarCupom({ bookingId: 'b75f8be4-cda1', clienteNome: 'Pedro', data: '2026-12-12', hoje: '2026-12-12', hora: '12:00', servicoNome: 'Luzes + Luzes + Luzes', servicoValor: 360, produtos: [], descontoFidelidade: 0, caixinha: 0, cortesia: false, cortesiaMotivo: '', pagamentoServico: 'pix', pagamentoProdutos: '', pagamentoAntecipado: false, balcao: false, pagamentoDividido: tres.map((p) => ({ metodo: p.method, valor: p.amount })) }).replace(/\u00a0/g, ' ');
    expect(c).toContain('*Total: R$ 360,00*\nPago em partes:\nR$ 120,00 no Pix\nR$ 120,00 no crédito\nR$ 120,00 em dinheiro');
  });
});
