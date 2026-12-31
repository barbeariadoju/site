import { describe, it, expect } from 'vitest';
import { terceiroDoCancelamento, mesmoNome, telefoneInformado, naoSabeONumero, contatoParaTexto } from '../../supabase/functions/_shared/cancelar-terceiro.ts';

describe('cancelar o horário de outra pessoa (v29.448.0, caso Kelvin)', () => {
  it.each([
    ['oi, dwight, bom dia, tudo bem? dwight, voce consegue cancelar o do nicolas hoje? a gente ta muito atarifado', 'nicolas'],
    ['o nicolas pediu pra mim cancelar o cabelo dele porque a gente nao vai conseguir', 'nicolas'],
    ['cancela o corte da maria por favor', 'maria'],
    ['desmarcar o horario do meu irmao pedro', 'pedro'],
    ['cancela o corte do meu filho', ''],
    ['pode cancelar o horario dela', ''],
  ])('%s', (q, nome) => expect(terceiroDoCancelamento(q)?.nome).toBe(nome));
  it.each([
    'quero cancelar meu horario', 'cancela o do dia 5', 'cancelar o da sexta', 'cancelar o corte de cabelo', 'cancela o das 8h',
    'favor cancelar', 'nao quero cancelar o do nicolas', 'cancela o da tarde', 'corte do nicolas amanha', 'cancelar o horario do dwight',
    'qual a regra do cancelamento?',
  ])('não é de outra pessoa: %s', (q) => expect(terceiroDoCancelamento(q)).toBe(null));
  it('nome ouvido no áudio x nome da reserva', () => {
    expect(mesmoNome('nicolas', 'Nícholas Moreira')).toBe(true);
    expect(mesmoNome('felipe', 'Fhilippe')).toBe(true);
    expect(mesmoNome('roberta', 'Roberto')).toBe(false);
    expect(mesmoNome('maria', 'Mario Souza')).toBe(false);
    expect(mesmoNome('', 'Mario')).toBe(false);
  });
  it('telefone', () => {
    expect(telefoneInformado('é o (35) 90000-0002')).toBe('5535900000002');
    expect(telefoneInformado('+55 11 99999-0000')).toBe('5511999990000');
    expect(telefoneInformado('99999-0000')).toBe('5511999990000');
    expect(telefoneInformado('hoje às 14:45')).toBe('');
    expect(telefoneInformado('O do nicholas')).toBe('');
  });
  it('não sabe o número', () => {
    expect(naoSabeONumero('nao tenho o numero dele')).toBe(true);
    expect(naoSabeONumero('ja te mando')).toBe(false);
  });
  it('contato compartilhado', () => {
    const vcard = 'BEGIN:VCARD\nFN:Nicolas\nitem1.TEL;waid=5535900000002:+55 35 90000-0002\nEND:VCARD';
    expect(telefoneInformado(contatoParaTexto({ contactMessage: { displayName: 'Nicolas', vcard } }))).toBe('5535900000002');
    expect(contatoParaTexto({ conversation: 'oi' })).toBe('');
  });
});
