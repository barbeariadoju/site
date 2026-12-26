import { describe, it, expect } from 'vitest';
import { julianoAtende, setExcecoesEscala, pedeJuliano, perguntaQuemAtende, mantemComParceiro } from '../../supabase/functions/_shared/quem-atende.ts';

// v29.404.0 — casos Caue (08/12) e Douglas (09/12). Textos já normalizados (sem acento, minúsculos).

describe('quem atende', () => {
  it('"não conheço" só vale para pessoa (casos Emerson 26/12 e Frei 22/12)', () => {
    for (const t of ['eu nao conheco muito braganca', 'nao conheco a cidade', 'nao conheco esse corte']) expect(pedeJuliano(t)).toBe(false);
    for (const t of ['ola ju, nao o conheco, vc estara qual horario?', 'nao conheco o dwight', 'nao conheco ele', 'nao conheco']) expect(pedeJuliano(t)).toBe(true);
  });
  it('escala do Juliano: ter-sex até 16h30, sábado até 12h', () => {
    expect(julianoAtende('2026-12-10', '16:15')).toBe(true); // quinta
    expect(julianoAtende('2026-12-10', '16:30')).toBe(false);
    expect(julianoAtende('2026-12-12', '11:45')).toBe(true); // sábado
    expect(julianoAtende('2026-12-12', '12:00')).toBe(false);
    expect(julianoAtende('2026-12-07', '10:00')).toBe(false); // segunda aberta = Dwight
    expect(julianoAtende('2026-12-19', '09:00')).toBe(false); // v29.425.0: sábado inteiro do Dwight desde 19/12
    expect(julianoAtende('2026-12-26', '11:45')).toBe(false);
  });
  it('pedido do Juliano (caso Caue)', () => {
    expect(pedeJuliano('nao tem com o juliano?')).toBe(true);
    expect(pedeJuliano('sim, com o juliano')).toBe(true);
    expect(pedeJuliano('prefiro o ju')).toBe(true);
    expect(pedeJuliano('quero falar com o juliano')).toBe(false);
    expect(pedeJuliano('boa tarde ju')).toBe(false);
  });
  it('pergunta de quem atende', () => {
    expect(perguntaQuemAtende('quem vai me atender?')).toBe(true);
    expect(perguntaQuemAtende('quem corta?')).toBe(true);
    expect(perguntaQuemAtende('qual o horario?')).toBe(false);
  });
  it('aceitar o parceiro mantém o horário (caso Douglas)', () => {
    expect(mantemComParceiro('ola ju, nao consigo ir mais cedo, infelizmente. vamos tentar seguir com o dwight entao...')).toBe(true);
    expect(mantemComParceiro('eu nao quero remarcar, vou seguir da forma que esta.')).toBe(true);
    expect(mantemComParceiro('pode ser com ele sim')).toBe(true);
    expect(mantemComParceiro('prefiro com voce')).toBe(false);
  });
  it('troca de escala do dia (v29.405.0, 10/12: Juliano sai ao meio-dia)', () => {
    setExcecoesEscala([{ dia: '2026-12-10', ini: '12:00', fim: '20:00', juliano: false }]);
    expect(julianoAtende('2026-12-10', '11:30')).toBe(true);
    expect(julianoAtende('2026-12-10', '12:00')).toBe(false);
    expect(julianoAtende('2026-12-10', '15:00')).toBe(false);
    expect(julianoAtende('2026-12-11', '15:00')).toBe(true); // sexta segue a escala
    setExcecoesEscala([]);
    expect(julianoAtende('2026-12-10', '15:00')).toBe(true);
  });
});
