import { describe, it, expect } from 'vitest';
import { numeroNaFrente, negacaoDeServico, lerRespostaConfirmacao, servicosNegados, duvidaDeMudanca } from '../../supabase/functions/_shared/confirmacao-presenca.ts';

// v29.195.1 — caso Sr. Magno (16/09/2026, 15h09). Textos como o webhook entrega: normalizados.
const MAGNO = '1.  mas qto o cabelo so  vou cortar nao vou pintar  depilacao nas orelhas e depilacao nasal  ok podemos fazer';
const RESERVA_MAGNO = 'Depilação orelhas + Depilação nasal (cera quente) + Pigmentação Capilar (Tintura) + Corte de cabelo';

describe('numeroNaFrente', () => {
  it('lê o número na frente com pontuação ou texto depois', () => {
    expect(numeroNaFrente('1.  mas qto o cabelo')).toBe('1');
    expect(numeroNaFrente('2 por favor')).toBe('2');
    expect(numeroNaFrente('3')).toBe('3');
    expect(numeroNaFrente('1111!!')).toBe('1');
  });
  it('não confunde número no meio da frase nem horário', () => {
    expect(numeroNaFrente('as 13:30 confirmo')).toBeNull();
    expect(numeroNaFrente('13h')).toBeNull();
    expect(numeroNaFrente('sim')).toBeNull();
  });
});

describe('lerRespostaConfirmacao', () => {
  it('caso Sr. Magno: "1." na frente confirma, mesmo com "nao vou pintar" no meio', () => {
    expect(lerRespostaConfirmacao(MAGNO)).toBe('confirm');
  });
  it('números soltos', () => {
    expect(lerRespostaConfirmacao('1')).toBe('confirm');
    expect(lerRespostaConfirmacao('2')).toBe('reschedule');
    expect(lerRespostaConfirmacao('3.')).toBe('decline');
  });
  it('remarcar antes de cancelar (regra antiga mantida)', () => {
    expect(lerRespostaConfirmacao('nao consigo nesse horario, quero remarcar')).toBe('reschedule');
    expect(lerRespostaConfirmacao('consegue mudar para hj as 19:30?')).toBe('reschedule');
  });
  it('negação sobre VIR cancela', () => {
    expect(lerRespostaConfirmacao('nao vou poder ir, pode cancelar')).toBe('decline');
    expect(lerRespostaConfirmacao('infelizmente nao vou conseguir')).toBe('decline');
    expect(lerRespostaConfirmacao('nao')).toBe('decline');
    // caso Anderson (24/10): o cancelamento continua; o que muda é a resposta (respostaSolidaria)
    expect(lerRespostaConfirmacao('bom dia estou mandando msg para avisar que hoje nao vou conseguir ir eu acabei machucando no trabalho ontem nao estou nem andando e peco desculpas deixa para a proxima', 'hoje')).toBe('decline');
  });
  it('negação sobre SERVIÇO não cancela', () => {
    expect(lerRespostaConfirmacao('so vou cortar o cabelo, nao vou pintar')).not.toBe('decline');
    expect(lerRespostaConfirmacao('sem a barba dessa vez, so o corte')).not.toBe('decline');
    expect(lerRespostaConfirmacao('nao vou fazer a depilacao nasal')).not.toBe('decline');
  });
  it('caso Tony (05/10/2026): "amanhã eu vou aí… não caiu o pagamento" confirma o horário de amanhã', () => {
    const TONY = 'o juliana, boa tarde meu patrao, amanha eu vou ai viu, que nao caiu ainda o pagamento, amanha eu vou pagar as contas ainda, ai eu passo ai cortar ai, falou? e nois patrao.';
    expect(lerRespostaConfirmacao(TONY, 'amanha')).toBe('confirm');
    expect(lerRespostaConfirmacao(TONY)).toBe('confirm');
    // o mesmo texto sobre um horário de HOJE não confirma nem cancela: vai pra JuIA
    expect(lerRespostaConfirmacao(TONY, 'hoje')).toBeNull();
  });
  it('presença negada ou cancelamento explícito continuam cancelando', () => {
    expect(lerRespostaConfirmacao('nao vou ai amanha nao, surgiu um compromisso')).toBe('decline');
    expect(lerRespostaConfirmacao('ia passar ai mas infelizmente nao vou conseguir')).toBe('decline');
    expect(lerRespostaConfirmacao('nao vou')).toBe('decline');
    expect(lerRespostaConfirmacao('pode cancelar, depois eu passo ai')).toBe('decline');
  });
  it('"não" no meio de frase longa sem falar de vir não cancela', () => {
    expect(lerRespostaConfirmacao('boa tarde, ainda nao sei direito como vai ser o dia amanha')).toBeNull();
    expect(lerRespostaConfirmacao('to indo sim, nao esquece de separar o cafe')).toBe('confirm');
  });
  it('palavras de confirmação', () => {
    expect(lerRespostaConfirmacao('sim, confirmo')).toBe('confirm');
    expect(lerRespostaConfirmacao('ok')).toBe('confirm');
    expect(lerRespostaConfirmacao('bom dia')).toBeNull();
  });
});

describe('negacaoDeServico', () => {
  it('reconhece', () => {
    expect(negacaoDeServico('nao vou pintar')).toBe(true);
    expect(negacaoDeServico('sem barba')).toBe(true);
    expect(negacaoDeServico('so vou cortar')).toBe(true);
  });
  it('não confunde com negação de presença', () => {
    expect(negacaoDeServico('nao vou poder ir')).toBe(false);
    expect(negacaoDeServico('nao posso')).toBe(false);
  });
});

describe('servicosNegados', () => {
  it('caso Sr. Magno: tira só a Pigmentação, mantém depilações e corte', () => {
    expect(servicosNegados(RESERVA_MAGNO, MAGNO)).toEqual(['Pigmentação Capilar (Tintura)']);
  });
  it('cada negação vale pro primeiro serviço citado depois dela', () => {
    expect(servicosNegados('Corte de cabelo + Barba Express + Sobrancelha Masculina', 'sem barba e sem sobrancelha')).toEqual(['Barba Express', 'Sobrancelha Masculina']);
    expect(servicosNegados('Corte de cabelo + Depilação nasal (cera quente)', 'nao vou fazer a depilacao nasal')).toEqual(['Depilação nasal (cera quente)']);
  });
  it('"só o corte" tira tudo que não é corte', () => {
    expect(servicosNegados('Corte de cabelo + Barba na navalha com toalha quente + Pezinho (acabamento)', 'so o corte mesmo')).toEqual(['Barba na navalha com toalha quente', 'Pezinho (acabamento)']);
  });
  it('caso Luiz (24/09/2026): "só vou fazer a barba" tira o corte', () => {
    const reserva = 'Corte de cabelo + Barboterapia com vaporizador de ozônio';
    expect(lerRespostaConfirmacao('1 - mas so vou fazer a barba')).toBe('confirm');
    expect(servicosNegados(reserva, '1 - mas so vou fazer a barba')).toEqual(['Corte de cabelo']);
    expect(servicosNegados(reserva, 'confirmo so a barboterapia')).toEqual(['Corte de cabelo']);
    expect(servicosNegados('Corte de cabelo + Barba Express + Sobrancelha Masculina', 'so a sobrancelha')).toEqual(['Corte de cabelo', 'Barba Express']);
    expect(negacaoDeServico('mas so vou fazer a barba')).toBe(true);
  });
  it('"só" sem serviço depois não mexe em nada', () => {
    expect(servicosNegados('Corte de cabelo + Barba Express', '1 so pra confirmar')).toEqual([]);
    expect(servicosNegados('Corte de cabelo + Barba Express', 'confirmo, so chego 5 min atrasado')).toEqual([]);
  });
  it('não tira nada quando a negação é sobre vir, quando tiraria tudo, ou com serviço único', () => {
    expect(servicosNegados('Corte de cabelo + Barba Express', 'nao vou poder ir')).toEqual([]);
    expect(servicosNegados('Corte de cabelo + Barba Express', 'sem corte e sem barba')).toEqual([]);
    expect(servicosNegados('Corte de cabelo', 'nao vou cortar')).toEqual([]);
  });
});

// v29.294.0 — caso Juliano (cliente, 20/10/2026): "Ate" ao aviso "até já" levava o 1/2/3 de novo.
describe('lerRespostaConfirmacao — despedida curta', () => {
  it('"até", "até já", "combinado", "beleza" confirmam', () => {
    for (const t of ['ate', 'ate ja', 'ate mais!', 'combinado', 'beleza', 'blz', 'fechado', 'obrigado, ate ja']) {
      expect(lerRespostaConfirmacao(t, 'hoje')).toBe('confirm');
    }
  });
  it('frase com "até" no meio não vira confirmação', () => {
    expect(lerRespostaConfirmacao('ate que horas voces ficam', 'hoje')).toBeNull();
  });
});

// v29.336.0 — caso Vanessa (03/11/2026): "O cabelo está curto ainda" ao lembrete levou o 1/2/3 de novo.
describe('cabelo curto ao lembrete = remarcar', () => {
  it('cabelo curto / esperar crescer', () => {
    expect(lerRespostaConfirmacao('o cabelo esta curto ainda', 'amanha')).toBe('reschedule');
    expect(lerRespostaConfirmacao('o cabelo do bernardo ta curto', 'amanha')).toBe('reschedule');
    expect(lerRespostaConfirmacao('vou esperar o cabelo crescer', 'amanha')).toBe('reschedule');
  });
  it('não muda o resto', () => {
    expect(lerRespostaConfirmacao('1', 'amanha')).toBe('confirm');
    expect(lerRespostaConfirmacao('quero o cabelo bem curto', 'amanha')).not.toBe('reschedule');
  });
});

// v29.437.0 — áudio de 22/12/2026 (12h33): a dúvida sobre a mudança de dia virou "Confirmado!".
describe('dúvida se a mudança de dia foi feita não é confirmação', () => {
  const audio = 'fala, ju. fiquei na duvida aqui, cara, porque a gente ia colocar dia 24 e agora ta confirmando pra amanha. eu nao sei se deu certo a mudanca. depois da uma olhada e ce me fala.';
  it('o áudio e variações descem para a JuIA', () => {
    for (const t of [audio, 'a gente ia marcar pra quinta', 'sera que mudou o dia?', 'nao era pra quinta?', 'deu certo a mudanca?']) {
      expect(duvidaDeMudanca(t)).toBe(true);
      expect(lerRespostaConfirmacao(t, 'amanha')).toBeNull();
    }
  });
  it('confirmação, cancelamento e remarcação seguem iguais', () => {
    for (const t of ['certo', 'sim, deu certo', 'ok', 'sim, confirmo']) expect(lerRespostaConfirmacao(t, 'amanha')).toBe('confirm');
    expect(lerRespostaConfirmacao('nao vou conseguir ir', 'amanha')).toBe('decline');
    expect(lerRespostaConfirmacao('nao sei se consigo, quero remarcar', 'amanha')).toBe('reschedule');
    expect(lerRespostaConfirmacao('1 mas nao sei se mudou', 'amanha')).toBe('confirm');
  });
});
describe('v29.445.0 — cumprimento antes do número (caso Tadeu, 28/12)', () => {
  it('lê o número', () => {
    expect(lerRespostaConfirmacao('bom dia\n1', 'amanha')).toBe('confirm');
    expect(lerRespostaConfirmacao('oi, bom dia! 2', 'amanha')).toBe('reschedule');
    expect(lerRespostaConfirmacao('bom dia', 'amanha')).toBeNull();
  });
});
