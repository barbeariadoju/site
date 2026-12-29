import { describe, it, expect } from 'vitest';
import {
  tetoDeInicio, pisoDeHorario, pedeFalarComJuliano, pedeRemedio, encomendaPorFoto, avisoDeChegada, aceitaAvisoDeVaga,
  horarioParaOutraPessoa, querRemarcar, trechosDePerguntaDeExistencia, falarNoMasculino,
  tirarVocativoInicial, prometeRecado, servicoSoPerguntado, perguntaDeCatalogoComAlternativa, falaDoProprioExpediente,
} from '../../supabase/functions/_shared/leitura-cliente.ts';
import { primeiroNome } from '../../supabase/functions/_shared/primeiro-nome.ts';

// v29.212.0 — análise de erros da JuIA (19/09/2026). Cada bloco é um caso real que continuava
// aberto no código. Os textos chegam normalizados (sem acento, minúsculos), como no ju-ia-site.

describe('tetoDeInicio (caso Rossano, 18/09)', () => {
  it('"antes das 11:00 h" é teto, não pedido das 11h', () => {
    expect(tetoDeInicio('como vc esta de horarios , hoje ou amanha cedo, antes das 11:00 h')).toEqual({ hora: '11:00', inclusivo: false });
  });
  it('"até 17h30" é teto inclusivo', () => {
    expect(tetoDeInicio('consigo ate 17h30')).toEqual({ hora: '17:30', inclusivo: true });
    expect(tetoDeInicio('tem algo ate as 16?')).toEqual({ hora: '16:00', inclusivo: true });
  });
  it('pergunta de funcionamento não é teto', () => {
    expect(tetoDeInicio('voces atendem ate as 19h?')).toBeNull();
    expect(tetoDeInicio('fecha ate que horas')).toBeNull();
  });
  it('sem horário, nada', () => {
    expect(tetoDeInicio('ate amanha')).toBeNull();
    expect(tetoDeInicio('ate sabado as 10h')).toBeNull();
  });
});

describe('pisoDeHorario (caso Rodrigo, 17/09)', () => {
  it('lê o piso nas formas reais', () => {
    expect(pisoDeHorario('tem ser depois das 18:00, vc nao tem ?')).toBe('18:00');
    expect(pisoDeHorario('so a partir das 17')).toBe('17:00');
    expect(pisoDeHorario('apos as 19h')).toBe('19:00');
  });
  it('sem horário, vazio', () => {
    expect(pisoDeHorario('depois eu vejo')).toBe('');
  });
});

describe('pedeRemedio (caso Fernando, 28/10)', () => {
  it('pedido de remédio vai para o Juliano', () => {
    expect(pedeRemedio('consegue me mandar 2 caixas de depacote 500 er com 60 comprimidos')).toBe(true);
    expect(pedeRemedio('ju tem dipirona 500 mg?')).toBe(true);
    expect(pedeRemedio('preciso de um remedio pra dor de cabeca')).toBe(true);
  });
  it('referência de lugar e conversa comum não contam', () => {
    expect(pedeRemedio('fica perto da farmacia?')).toBe(false);
    expect(pedeRemedio('quero marcar um corte amanha')).toBe(false);
  });
});

describe('pedeRemedio e encomendaPorFoto (casos Maiko 11/11 e Fernando 12/11)', () => {
  const foto = '[foto recebida, sem relação com corte/barba/cor identificada]';
  it('"medicação" conta como pedido de remédio', () => {
    expect(pedeRemedio('precisava ver se vc tem uma medicacao')).toBe(true);
  });
  it('quantidade solta depois de foto sem relação com corte é encomenda', () => {
    expect(encomendaPorFoto('2 de cada', ['posso te incomodar', foto])).toBe(true);
    expect(encomendaPorFoto(foto + ' 2 caixas', [])).toBe(true);
  });
  it('sem a foto, "um de cada" não é encomenda', () => {
    expect(encomendaPorFoto('um de cada', ['oi'])).toBe(false);
    expect(encomendaPorFoto('quero cortar o cabelo', [foto])).toBe(false);
  });
});

describe('pedeFalarComJuliano (caso Rafael, 17/09)', () => {
  it('"falo direto com o Juliano?" é pedido de gente', () => {
    expect(pedeFalarComJuliano('tudo bom tbm, falo direto com o juliano?')).toBe(true);
  });
  it('"queria falar com ele" só depois de a gente citar o Juliano', () => {
    expect(pedeFalarComJuliano('queria falar com ele', true)).toBe(true);
    expect(pedeFalarComJuliano('queria falar com ele', false)).toBe(false);
  });
  it('não pega conversa comum', () => {
    expect(pedeFalarComJuliano('quero cortar com o juliano amanha')).toBe(false);
  });
});

describe('avisoDeChegada (caso Moisés, 18/09)', () => {
  it('reconhece quem está chegando', () => {
    expect(avisoDeChegada('estou na rua de baixo')).toBe(true);
    expect(avisoDeChegada('to chegando')).toBe(true);
    expect(avisoDeChegada('chego em 5 minutos')).toBe(true);
    expect(avisoDeChegada('cheguei')).toBe(true);
  });
  it('trânsito e "chego" sem número (caso Américo, 24/09)', () => {
    expect(avisoDeChegada('bom dia ju..estou em transito...chego em instantes')).toBe(true);
    expect(avisoDeChegada('to no transito')).toBe(true);
    expect(avisoDeChegada('ja chego')).toBe(true);
    expect(avisoDeChegada('chego rapidinho')).toBe(true);
    expect(avisoDeChegada('a caminho')).toBe(true);
    expect(avisoDeChegada('to indo')).toBe(true);
  });
  it('pedido de remarcar não é chegada', () => {
    expect(avisoDeChegada('to saindo agora, da pra remarcar pra outro dia?')).toBe(false);
    expect(avisoDeChegada('tem horario amanha?')).toBe(false);
  });
});

describe('aceitaAvisoDeVaga (caso Moisés, 18/09)', () => {
  it('a palavra solta aceita a oferta', () => {
    expect(aceitaAvisoDeVaga('avisar')).toBe(true);
    expect(aceitaAvisoDeVaga('pode avisar sim')).toBe(true);
    expect(aceitaAvisoDeVaga('sim, me avisa por favor')).toBe(true);
    expect(aceitaAvisoDeVaga('lista de espera')).toBe(true);
  });
  it('frase com outro pedido não é aceite seco', () => {
    expect(aceitaAvisoDeVaga('avisar o juliano que vou atrasar')).toBe(false);
    expect(aceitaAvisoDeVaga('quero terca as 15h')).toBe(false);
  });
});

describe('horarioParaOutraPessoa (caso Amanda, 11/09)', () => {
  it('reconhece horário pra outra pessoa', () => {
    expect(horarioParaOutraPessoa('queria marcar um corte pro meu namorado')).toBe(true);
    expect(horarioParaOutraPessoa('e pro meu filho, corte infantil')).toBe(true);
    expect(horarioParaOutraPessoa('o horario e pra ele')).toBe(true);
  });
  it('grupo com quem chama não conta', () => {
    expect(horarioParaOutraPessoa('eu e meu filho, dois cortes')).toBe(false);
    expect(horarioParaOutraPessoa('pra mim e pro meu filho')).toBe(false);
    expect(horarioParaOutraPessoa('quero cortar amanha')).toBe(false);
  });
});

describe('querRemarcar (caso de 10/09, exame de sangue)', () => {
  it('pedido de outro horário é remarcação', () => {
    expect(querRemarcar('conseguimos marcar mais tarde, desculpa tinha esquecido')).toBe(true);
    expect(querRemarcar('da pra passar pra sexta?')).toBe(true);
    expect(querRemarcar('outro horario')).toBe(true);
  });
  it('cancelamento puro não é', () => {
    expect(querRemarcar('pode cancelar')).toBe(false);
  });
});

describe('trechosDePerguntaDeExistencia (caso Sr. Magno, 16/09)', () => {
  it('separa a pergunta do pedido', () => {
    const t = trechosDePerguntaDeExistencia('2 limpeza de pelos das orelhas e nas narinas  pergunto? voce faz pintura nos cabelos ?');
    expect(t.some((x) => x.includes('pintura'))).toBe(true);
    expect(t.some((x) => x.includes('orelhas'))).toBe(false);
  });
  it('pedido com "quero" não é pergunta de existência', () => {
    // o "quero fazer pintura" fica fora dos trechos de pergunta — a pintura foi pedida
    expect(trechosDePerguntaDeExistencia('quero fazer pintura, voces fazem?').some((x) => x.includes('pintura'))).toBe(false);
  });
});

describe('servicoSoPerguntado (caso Sr. Magno, 16/09)', () => {
  const msg = '2 limpeza de pelos das orelhas e nas narinas  pergunto? voce faz pintura nos cabelos ?';
  const trechos = trechosDePerguntaDeExistencia(msg);
  let resto = msg; for (const t of trechos) resto = resto.replace(t, ' ');
  it('a pintura só foi perguntada: sai', () => {
    expect(servicoSoPerguntado('Pigmentação Capilar (Tintura)', trechos, resto)).toBe(true);
  });
  it('as depilações foram pedidas: ficam', () => {
    expect(servicoSoPerguntado('Depilação orelhas (cera quente)', trechos, resto)).toBe(false);
    expect(servicoSoPerguntado('Depilação nasal (cera quente)', trechos, resto)).toBe(false);
  });
  it('sem pergunta na mensagem, nada sai', () => {
    expect(servicoSoPerguntado('Pigmentação Capilar (Tintura)', [], 'quero pintar o cabelo')).toBe(false);
  });
});

describe('falarNoMasculino (caso Nuno, 17/09)', () => {
  it('troca o gênero de quem fala', () => {
    expect(falarNoMasculino('Obrigada pelo carinho!')).toBe('Obrigado pelo carinho!');
    expect(falarNoMasculino('Fico muito grata, obrigada.')).toBe('Fico muito grato, obrigado.');
  });
});

describe('tirarVocativoInicial (caso Julião, 17/09)', () => {
  it('tira o vocativo que sobrou da saudação', () => {
    expect(tirarVocativoInicial('meu amigo! Que bom falar com você novamente.')).toBe('Que bom falar com você novamente.');
    expect(tirarVocativoInicial(', meu amigo! Como posso ajudar?')).toBe('Como posso ajudar?');
  });
  it('não mexe no resto', () => {
    expect(tirarVocativoInicial('Amanhã tenho 8h.')).toBe('Amanhã tenho 8h.');
  });
});

describe('prometeRecado (caso Nuno, 17/09)', () => {
  it('reconhece promessa de levar ao Juliano', () => {
    expect(prometeRecado('Obrigado pela sugestão; vou registrar para avaliação do Juliano.')).toBe(true);
    expect(prometeRecado('Vou considerar essa melhoria nas próximas confirmações.')).toBe(true);
  });
  it('resposta comum não é recado', () => {
    expect(prometeRecado('Amanhã tenho 8h ou 9h. Qual prefere?')).toBe(false);
  });
});

describe('primeiroNome (caso Sr. Magno)', () => {
  it('tratamento não é nome', () => {
    expect(primeiroNome('Sr Magno')).toBe('Magno');
    expect(primeiroNome('Dr. Paulo Souza')).toBe('Paulo');
    expect(primeiroNome('Dona Maria')).toBe('Maria');
  });
  it('maiúsculas viram nome', () => {
    expect(primeiroNome('MOISES')).toBe('Moises');
  });
  it('emoji não é nome; padrão entra', () => {
    expect(primeiroNome('🤓', 'cliente')).toBe('cliente');
    expect(primeiroNome('', 'Cliente')).toBe('Cliente');
  });
  it('só tratamento: padrão', () => {
    expect(primeiroNome('Sr', '')).toBe('');
  });
});

// v29.215.0 — aviso de ausência (casos Newton 19/09, Rafael 21/09, Maurício 16/09).
import { avisoDeAusencia } from '../../supabase/functions/_shared/leitura-cliente.ts';
describe('avisoDeAusencia (Newton, Rafael, Maurício)', () => {
  it('"estou saindo de viagem amanhã cedo" é ausência sem prazo', () => {
    expect(avisoDeAusencia('estou saindo de viagem amanha cedo')).toEqual({ dias: null, ferias: false });
  });
  it('"vou ficar uma semana fora de Bragança" é ausência de 7 dias', () => {
    expect(avisoDeAusencia('vou ficar uma semana fora de braganca paulista')).toEqual({ dias: 7, ferias: false });
  });
  it('"EU VIAJO AMANHA CEDO" (já normalizado) é ausência', () => {
    expect(avisoDeAusencia('eu viajo amanha cedo, achei q era na quarta q eu viajava')).toEqual({ dias: null, ferias: false });
  });
  it('"volto de viagem de férias em 1 mês e marcamos" é férias de 30 dias', () => {
    expect(avisoDeAusencia('como disse , volto de viagem de ferias em 1 mes e marcamos novamente... muito obrigado')).toEqual({ dias: 30, ferias: true });
    expect(avisoDeAusencia('bom dia ! daqui um mes marcamos... estou saindo de ferias... obrigado')).toEqual({ dias: 30, ferias: true });
  });
  it('quem pede horário na mesma frase não é ausência', () => {
    expect(avisoDeAusencia('viajo sexta, tem horario quinta?')).toBeNull();
    expect(avisoDeAusencia('vou viajar amanha, consegue me atender hoje?')).toBeNull();
    expect(avisoDeAusencia('quero marcar antes de viajar')).toBeNull();
  });
  it('quem já voltou ou só conta da viagem não é ausência', () => {
    expect(avisoDeAusencia('voltei de viagem, quero marcar')).toBeNull();
    expect(avisoDeAusencia('fiz a barba na viagem')).toBeNull();
    expect(avisoDeAusencia('boa viagem pra voce tambem')).toBeNull();
  });
  it('frase comum não é ausência', () => {
    expect(avisoDeAusencia('tem horario hoje?')).toBeNull();
    expect(avisoDeAusencia('nao. obrigado.')).toBeNull();
  });
});

// v29.276.0 — caso Samuel (07/10/2026): "pintar o cabelo de preto" é a Tintura; a trava não reconhecia.
import { pinturaPedida, semTrechoDePintura } from '../../supabase/functions/_shared/leitura-cliente.ts';
describe('pinturaPedida (caso Samuel, 07/10)', () => {
  it('pintar o cabelo / de preto / tintura = Tintura', () => {
    expect(pinturaPedida('e, mas voces vao ter que pintar o cabelo preto tambem.')).toBe('Pigmentação Capilar (Tintura)');
    expect(pinturaPedida('para pintar de preto')).toBe('Pigmentação Capilar (Tintura)');
    expect(pinturaPedida('quero fazer a tintura')).toBe('Pigmentação Capilar (Tintura)');
  });
  it('barba e sobrancelha vão para a pigmentação certa', () => {
    expect(pinturaPedida('queria pintar a barba')).toBe('Pigmentação de Barba');
    expect(pinturaPedida('pintar a sobrancelha')).toBe('Pigmentação de Sobrancelha');
  });
  it('passado e negação não são pedido', () => {
    expect(pinturaPedida('ja pintei em casa')).toBeNull();
    expect(pinturaPedida('meu cabelo e pintado')).toBeNull();
    expect(pinturaPedida('sem pintar dessa vez')).toBeNull();
    expect(pinturaPedida('so o corte')).toBeNull();
  });
  it('"pintar o cabelo" não conta como pedido de corte', () => {
    expect(semTrechoDePintura('vao ter que pintar o cabelo preto')).not.toMatch(/cabelo/);
    expect(semTrechoDePintura('vou cortar o cabelo tambem')).toMatch(/cabelo/);
  });
});

// v29.276.1 — Juliano (07/10/2026): "pintar cabelo tintura é igual pigmentação".
describe('pigmentação = tintura (Juliano, 07/10)', () => {
  it('"pigmentação" sozinha é a do cabelo', () => {
    expect(pinturaPedida('quero fazer pigmentacao')).toBe('Pigmentação Capilar (Tintura)');
    expect(pinturaPedida('corte e pigmentacao')).toBe('Pigmentação Capilar (Tintura)');
  });
  it('com barba ou sobrancelha continua sendo a delas', () => {
    expect(pinturaPedida('pigmentacao de barba')).toBe('Pigmentação de Barba');
    expect(pinturaPedida('pigmentacao da sobrancelha')).toBe('Pigmentação de Sobrancelha');
  });
});

// v29.276.1 — regra do Juliano (07/10/2026): só o bigode é cortesia da casa.
import { soBigode } from '../../supabase/functions/_shared/leitura-cliente.ts';
describe('soBigode (caso Samuel, 07/10)', () => {
  it('"tou só bigode para fazer" é só o bigode', () => {
    expect(soBigode('eu tou so bigode para fazer')).toBe(true);
    expect(soBigode('tem o bigode pra fazer fininho, retocar')).toBe(true);
  });
  it('barba ou pigmentação do bigode não são "só o bigode"', () => {
    expect(soBigode('barba e bigode')).toBe(false);
    expect(soBigode('pintar o bigode')).toBe(false);
    expect(soBigode('corte de cabelo')).toBe(false);
  });
});

import { noticiaDificil } from '../../supabase/functions/_shared/leitura-cliente.ts';
describe('noticiaDificil (caso Adriana, 23/10)', () => {
  it('"Meu pai está internado" é notícia difícil', () => {
    expect(noticiaDificil('Meu pai está internado')).toBe(true);
    expect(noticiaDificil('ola meu pai esta internado')).toBe(true);
  });
  it('luto, doença e hospital contam', () => {
    expect(noticiaDificil('minha mae faleceu semana passada')).toBe(true);
    expect(noticiaDificil('estou no hospital com meu filho')).toBe(true);
    expect(noticiaDificil('to doente, depois eu vejo')).toBe(true);
  });
  it('quem pede horário na mesma mensagem segue o atendimento', () => {
    expect(noticiaDificil('ele saiu do hospital, tem horario sabado?')).toBe(false);
    expect(noticiaDificil('meu pai ta internado mas queria marcar quinta')).toBe(false);
  });
  it('frase comum não é notícia difícil', () => {
    expect(noticiaDificil('tem horario hoje?')).toBe(false);
    expect(noticiaDificil('morri de rir kkk')).toBe(false);
    expect(noticiaDificil('1')).toBe(false);
  });
});

import { respostaSolidaria } from '../../supabase/functions/_shared/leitura-cliente.ts';
describe('machucado e doença do dia a dia (caso Anderson, 24/10)', () => {
  const anderson = 'Bom dia estou mandando msg para avisar que hoje não vou conseguir ir eu acabei machucando no trabalho ontem não estou nem andando e peço desculpas deixa para a próxima';
  it('a frase real do Anderson é notícia difícil', () => {
    expect(noticiaDificil(anderson)).toBe(true);
  });
  it('outras formas de machucado e doença', () => {
    expect(noticiaDificil('me machuquei no futebol, nao vou conseguir ir')).toBe(true);
    expect(noticiaDificil('quebrei o pe ontem')).toBe(true);
    expect(noticiaDificil('to com febre desde ontem')).toBe(true);
    expect(noticiaDificil('estou gripado, deixa pra semana que vem')).toBe(true);
    expect(noticiaDificil('tive um acidente de moto')).toBe(true);
  });
  it('reclamação do serviço não é acidente', () => {
    expect(noticiaDificil('a navalha machucou um pouco')).toBe(false);
    expect(noticiaDificil('me machuquei, tem horario sabado?')).toBe(false);
  });
  it('resposta ao Anderson: solidária, sem horário, sem emoji', () => {
    const r = respostaSolidaria(anderson, 'Anderson', true);
    expect(r).toBe('Sinto muito, Anderson. Não precisa pedir desculpas. Já liberei seu horário, não se preocupe com isso. Desejo uma boa recuperação. Quando estiver melhor, é só me chamar por aqui que eu vejo um horário para você.');
    expect(r).not.toMatch(/\d{2}:\d{2}|terça|quer já deixar/i);
    expect(r).not.toMatch(/\p{Extended_Pictographic}/u);
  });
  it('doença de outra pessoa e luto', () => {
    expect(respostaSolidaria('meu pai esta internado', 'Adriana')).toMatch(/força para vocês/);
    expect(respostaSolidaria('minha mae faleceu', '', true)).toMatch(/^Sinto muito\. Meus sentimentos.*Já liberei seu horário.*Quando for o momento/);
  });
});

import { servicoDispensado, avisaAtraso } from '../../supabase/functions/_shared/leitura-cliente.ts';
describe('v29.333.0 — caso Thiago: atraso + tirar a lavagem', () => {
  const thiago = 'oi, irmao. eu to chegando ja, ta? ta um transito lascado, ta bom? se atrasar no maximo, eu vou atrasar uns 10 minutos, mas ai nao precisa nem fazer a lavagem no meu cabelo, ta bom? ai eu so faco o corte mesmo, pra nao atrapalhar voce tambem, ta bom, irmao?';
  it('lê o serviço dispensado e o atraso', () => {
    expect(servicoDispensado(thiago)).toBe('lavagem');
    expect(avisaAtraso(thiago)).toBe(true);
    expect(servicoDispensado('pode tirar a barba')).toBe('barba');
    expect(servicoDispensado('sem a lavagem por favor')).toBe('lavagem');
  });
  it('pedido de incluir não é dispensa', () => {
    expect(servicoDispensado('quero incluir a lavagem tambem')).toBe('');
    expect(servicoDispensado('tem sobrancelha tambem?')).toBe('');
    expect(avisaAtraso('to chegando')).toBe(false);
  });
});

describe('perguntaDeCatalogoComAlternativa (caso Fábio, 18/11/2026)', () => {
  it('"vocês fazem X ou é somente corte e barba?" é pergunta do que a casa faz', () => {
    expect(perguntaDeCatalogoComAlternativa('boa tarde, jo. me fala uma coisa, nessa barbeira de voces, voces fazem desondulacao, botox, esses tratamentos ai, ou e somente corte tradicional e barba?')).toBe(true);
    expect(perguntaDeCatalogoComAlternativa('voces fazem luzes ou so corte?')).toBe(true);
  });
  it('com pedido ou sem a alternativa, não é', () => {
    expect(perguntaDeCatalogoComAlternativa('voces fazem luzes ou so corte? queria marcar amanha')).toBe(false);
    expect(perguntaDeCatalogoComAlternativa('seria somente o corte')).toBe(false);
    expect(perguntaDeCatalogoComAlternativa('voces fazem progressiva?')).toBe(false);
  });
});

// v29.389.0 — caso Augusto (01/12/2026, 21h47-21h50): retorno depois do atendimento virou oferta de horário.
import { retornoDoAtendimento, negaPedidoDeHorario } from '../../supabase/functions/_shared/leitura-cliente.ts';
describe('retorno depois do atendimento (caso Augusto, 01/12)', () => {
  it('"gostei muito do resultado" do matizador é retorno, não pedido', () => {
    expect(retornoDoAtendimento('boa noite, ju, tudo bem? eu comprei um matizador ruivo e, cara, eu gostei muito do resultado')).toBe(true);
    expect(retornoDoAtendimento('ficou muito bom o corte, obrigado')).toBe(true);
  });
  it('retorno com pedido de horário segue pro atendimento', () => {
    expect(retornoDoAtendimento('gostei muito, quero marcar o proximo')).toBe(false);
    expect(retornoDoAtendimento('ficou top, tem horario sabado?')).toBe(false);
  });
  it('"não agendei nada, só mandei um feedback" é recusa', () => {
    expect(negaPedidoDeHorario('nao agendei nada, so mandei um feedback')).toBe(true);
    expect(negaPedidoDeHorario('nao quero agendar nada')).toBe(true);
    expect(negaPedidoDeHorario('quero agendar pra sexta')).toBe(false);
  });
  it('"Falar com um atendente" é pedido de gente', () => {
    expect(pedeFalarComJuliano('falar com um atendente')).toBe(true);
    expect(pedeFalarComJuliano('quero falar com uma pessoa')).toBe(true);
  });
});

describe('falaDoProprioExpediente (caso João, 09/12)', () => {
  it('"trabalho adicional" é serviço a mais, não o emprego', () => {
    expect(falaDoProprioExpediente('nao precisa mais nenhum trabalho adicional nao, agradeco')).toBe(false);
    expect(falaDoProprioExpediente('trabalho das 6 da manha as 6 da tarde')).toBe(true);
  });
});

import { afirmaReserva } from '../../supabase/functions/_shared/leitura-cliente.ts';
describe('afirmaReserva (caso Marcio, 12/12/2026)', () => {
  it.each([
    ['boa tarde so pra confirmar hoje tenho corte e sombrancelha pra fazer as 14:30', 'hoje'],
    ['queria confirmar meu horario de amanha', 'amanha'],
    ['agendei pelo site para hoje as 15h', 'hoje'],
    ['hoje tenho barba marcada as 10:00', 'hoje'],
  ])('%s', (t, dia) => expect(afirmaReserva(t)).toBe(dia));
  it.each([
    'pode confirmar', 'quero marcar corte hoje as 14:30', 'tem horario hoje as 14:30?', 'pode confirmar 11:50 entao no sabado',
    'ja agendei corte para o dia 23, ai pode incluir junto entao?', 'nao agendei nada, so mandei um feedback',
    'marquei so a barba pra sabado, mas no agendamento ta barba e cabelo', 'pode mudar meu horario para as 16:00',
    'vou cancelar o horario que marquei hoje as 17h', 'hoje tenho que trabalhar ate as 18h', 'tenho horario livre hoje depois das 15h, consegue?',
  ])('não é afirmação de reserva: %s', (t) => expect(afirmaReserva(t)).toBeNull());
});

import { estacionandoCarro, clienteAtrasado, minutosDeAtraso } from '../../supabase/functions/_shared/leitura-cliente.ts';
describe('estacionando e atrasado (caso Andre, 23/12)', () => {
  it('vaga de carro não é vaga na agenda', () => {
    for (const q of ['to procurando vaga', 'to procurando vaga\ndesculpe o atrasado', 'estou procurando uma vaga aqui', 'nao acho vaga', 'to estacionando', 'ja estacionei']) expect(estacionandoCarro(q), q).toBe(true);
    for (const q of ['tem vaga hoje?', 'to procurando vaga pra corte', 'to procurando vaga de horario', 'procurando vaga pra amanha', 'onde posso estacionar?', 'nao tem vaga?']) expect(estacionandoCarro(q), q).toBe(false);
  });
  it('atraso do cliente', () => {
    for (const q of ['desculpe o atrasado', 'desculpa a demora', 'vou me atrasar um pouco', 'to um pouco atrasado', 'vou atrasar 10 min', '5 minutos de atraso']) expect(clienteAtrasado(q), q).toBe(true);
    for (const q of ['desculpa a demora em responder', 'desculpa a demora pra te responder', 'voces estao atrasados?', 'vou atrasar, da pra remarcar?', 'vou demorar quanto ai?', 'dois horarios um atras do outro']) expect(clienteAtrasado(q), q).toBe(false);
  });
  it('minutos anunciados', () => {
    expect(minutosDeAtraso('vou atrasar uns 20 min')).toBe(20);
    expect(minutosDeAtraso('vou atrasar meia hora')).toBe(30);
    expect(minutosDeAtraso('desculpe o atraso')).toBe(0);
  });
});

import { adicionaisRecusados, pedeExplicacaoDe } from '../../supabase/functions/_shared/leitura-cliente.ts';
describe('adicional recusado e pergunta sobre o serviço (caso Rogério, 23/12)', () => {
  it('recusas', () => {
    for (const q of ['sobrancelha nao tem interesse, o que que e barba express', 'nao, eu nao preciso de sobrancelha', 'corte sem sobrancelha', 'nao quero fazer a sobrancelha']) expect(adicionaisRecusados(q), q).toEqual(['sobrancelha']);
    for (const q of ['quero sobrancelha', 'sobrancelha nao tem horario?', 'nao, so a sobrancelha', 'voces fazem sobrancelha?', 'nao quero so corte, quero sobrancelha tambem']) expect(adicionaisRecusados(q), q).toEqual([]);
  });
  it('pede explicação', () => {
    expect(pedeExplicacaoDe('o que que e barba express, nao sei o que e', 'barb\\w* express')).toBe(true);
    expect(pedeExplicacaoDe('eu quero saber o que e a barbie express', 'barb\\w* express')).toBe(true);
    expect(pedeExplicacaoDe('quero barba express', 'barb\\w* express')).toBe(false);
  });
  it('atraso contado por outra pessoa (caso Angelo, 23/12)', () => {
    for (const q of ['o angelo vai atrasar um pouco tudo bem?', 'meu marido vai se atrasar', 'ele vai atrasar 5 min']) expect(clienteAtrasado(q), q).toBe(true);
    for (const q of ['o juliano vai atrasar?', 'vai atrasar um pouco ai?', 'o senhor vai atrasar?', 'o horario ta atrasado?']) expect(clienteAtrasado(q), q).toBe(false);
  });
});

import { recusaEducada, semHoraRecusada } from '../../supabase/functions/_shared/leitura-cliente.ts';
describe('recusa educada e hora recusada (caso Gabriel, 24/12)', () => {
  it('é recusa', () => {
    for (const q of ['ola tudo bem?\nobrigado pelo retorno, nao precisa por hora 🙌', 'agradeco o retorno, mas por enquanto nao vai precisar', 'obrigado, por ora nao', 'no momento nao preciso, obrigado', 'nao precisa mais, ele ja cortou', 'nao quero, obrigado']) expect(recusaEducada(q), q).toBe(true);
  });
  it('não é recusa', () => {
    for (const q of ['nao precisa ser de manha, tem 12:30?', 'nao preciso de sobrancelha', 'nao precisa lavar', 'nao quero de manha, pode ser a tarde', 'nao precisa, pode ser no sabado', 'nao precisa? entao marca', 'por enquanto nao tenho dia certo', 'nao quero barba, so o corte']) expect(recusaEducada(q), q).toBe(false);
  });
  it('tira só a hora recusada', () => {
    for (const q of ['11:15 não dá, tem outro horário?', '11:15 não dá tem outro horário?', 'às 11h não consigo', '16h nao posso']) expect(semHoraRecusada(q), q).not.toMatch(/\d/);
    expect(semHoraRecusada('11:15 não consigo, tem 12:30?')).toMatch(/12:30/);
    for (const q of ['16h não dá?', 'às 11:15 não dá pra encaixar?', 'pode ser 11:15', 'não dá 10:00, só 11:15']) expect(semHoraRecusada(q), q).toBe(q);
  });
});

import {
  barbaNoLugarDaExpress, soBarbaDita, semFalaCortada, aceitaIndoAi, umaPessoaDesistiu, metadeDoGrupo, perguntaQuandoAbre, soCumprimento,
} from '../../supabase/functions/_shared/leitura-cliente.ts';
describe('v29.445.0 — conversas de 26 a 29/12', () => {
  it('barba no lugar da Express (caso Fabio)', () => {
    for (const q of ['prefiro na navalha\npode ser ?', 'quero tudo isto com a barba na navalha', 'com toalha quente por favor']) expect(barbaNoLugarDaExpress(q), q).toBe('navalha');
    expect(barbaNoLugarDaExpress('pode ser com vaporizador')).toBe('ozonio');
    for (const q of ['nao quero navalha', 'qual a diferenca da navalha?', 'sem navalha', 'pode ser as 17h']) expect(barbaNoLugarDaExpress(q), q).toBeNull();
  });
  it('só a barba (caso Alves)', () => {
    for (const q of ['🎙️ pra fazer barba, viu? e esse valor mesmo? fazer barba? me diga ai!', 'e so a barba', 'so barba']) expect(soBarbaDita(q), q).toBe(true);
    for (const q of ['quero barba e cabelo', 'corte e so a barba na maquina', 'so a barba tambem', 'quanto e a barba?']) expect(soBarbaDita(q), q).toBe(false);
    expect(semFalaCortada('Eu quero cortar minha... fazer minha barba com você')).toBe('Eu quero fazer minha barba com você');
    expect(semFalaCortada('quero cortar o cabelo, fazer minha barba')).toBe('quero cortar o cabelo, fazer minha barba');
  });
  it('"aí eu vou aí" é aceite', () => {
    expect(aceitaIndoAi('nao ta marcado, viu? nao fecha nao, viu? que eu to aqui no carro, fazendo o ultimo corte, ai eu vou ai, ta bom?')).toBe(true);
    for (const q of ['nao vou ai hoje', 'amanha eu vou ai', 'vou ver e te falo', 'obrigado']) expect(aceitaIndoAi(q), q).toBe(false);
  });
  it('uma pessoa desistiu (caso Guilherme)', () => {
    for (const q of ['somente o meu filho, a outra crianca nao vai poder ir', 'meu amigo nao vai mais', 'agora e so uma pessoa']) expect(umaPessoaDesistiu(q), q).toBe(true);
    for (const q of ['so o corte', 'eu nao vou poder ir', 'e so uma hora?', 'para duas pessoas']) expect(umaPessoaDesistiu(q), q).toBe(false);
    expect(metadeDoGrupo(['Corte', 'Corte'])).toEqual(['Corte']);
    expect(metadeDoGrupo(['Corte', 'Barba Express'])).toBeNull();
  });
  it('quando abre (caso Alessio) e cumprimento puro (caso Tadeu)', () => {
    expect(perguntaQuandoAbre('gostaria de saber quando a barbearia vai abrir apos o natal?')).toBe(true);
    for (const q of ['me avisa quando abrir vaga', 'que dia tem horario aberto?', 'quando abrir a agenda']) expect(perguntaQuandoAbre(q), q).toBe(false);
    for (const q of ['bom dia', 'oi, bom dia!', 'boa tarde tudo bem?']) expect(soCumprimento(q), q).toBe(true);
    for (const q of ['bom dia, 1', 'bom dia vou atrasar', '']) expect(soCumprimento(q), q).toBe(false);
  });
});
