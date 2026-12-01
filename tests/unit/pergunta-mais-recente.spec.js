import { describe, it, expect } from 'vitest';
import { pesquisaEhMaisRecente } from '../../supabase/functions/_shared/pergunta-mais-recente.ts';

// v29.386.0 — caso Matheus (01/12/2026): o "1" do menu de serviço da JuIA virou "satisfeito" da pesquisa
// de 28/11 porque a conversa inteira durou menos de 90 s.
describe('pesquisaEhMaisRecente', () => {
  const pesquisa = '2026-11-28T12:26:27Z';
  it('caso Matheus: JuIA perguntou depois da pesquisa → o número é da JuIA', () => {
    expect(pesquisaEhMaisRecente({ pesquisaEnviadaEm: pesquisa, perguntaJuiaEmMs: Date.parse('2026-12-01T12:22:58Z'), mensagensClienteDepoisDaPesquisa: 0 })).toBe(false);
  });
  it('caso Walter: pergunta da JuIA é de antes da pesquisa e o cliente não escreveu → pesquisa', () => {
    expect(pesquisaEhMaisRecente({ pesquisaEnviadaEm: pesquisa, perguntaJuiaEmMs: Date.parse('2026-11-27T20:00:00Z'), mensagensClienteDepoisDaPesquisa: 0 })).toBe(true);
  });
  it('cliente já tinha escrito depois da pesquisa → não é a pesquisa', () => {
    expect(pesquisaEhMaisRecente({ pesquisaEnviadaEm: pesquisa, perguntaJuiaEmMs: NaN, mensagensClienteDepoisDaPesquisa: 2 })).toBe(false);
  });
  it('sem data de envio da pesquisa → não é a pesquisa', () => {
    expect(pesquisaEhMaisRecente({ pesquisaEnviadaEm: null, perguntaJuiaEmMs: NaN, mensagensClienteDepoisDaPesquisa: 0 })).toBe(false);
  });
});
