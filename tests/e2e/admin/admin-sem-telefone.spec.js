// v29.442.0 — cliente sem telefone (Juliano, 26/12/2026, caso Sr. Aurélio, salvo com um número inventado).
import { test, expect } from '@playwright/test';
import { mockAdmin } from './_supabase-mock.js';

const CODIGO = '00900000007';
const preparar = async (page, { existe = false } = {}) => {
  const chamadas = [], funcoes = [];
  const reg = (nome, r) => (b) => { chamadas.push([nome, b]); return typeof r === 'function' ? r(b) : r; };
  await mockAdmin(page, {
    rpcs: {
      admin_cliente_sem_telefone: reg('ficha', (b) => [{ phone: b.p_novo || !existe ? CODIGO : '00900000001', name: b.p_name, ja_existia: existe && !b.p_novo, ultima_visita: existe ? '2026-12-26' : null }]),
      admin_register_walkin_visit: reg('balcao', [{ booking_id: 'b1', is_new_customer: false }]),
      admin_create_booking: reg('agenda', 'b2'),
      get_available_slots_excluding: () => [],
    },
    functions: { 'send-walkin-welcome': () => { funcoes.push('welcome'); return { sent: true }; }, 'satisfaction-dispatch': () => { funcoes.push('comprovante'); return { ok: true }; } },
  });
  return { chamadas, funcoes };
};
const registrarNoBalcao = async (page) => {
  await page.locator('#balcao-services .lista-bloco[data-bloco="Cortes e combos"] > summary').click();
  await page.locator('#balcao-services label.service-btn', { has: page.locator('input[value="Corte de cabelo"]') }).click();
  await page.click('#balcao-save');
  await page.click('#balcao-payment-grid [data-payment-option="dinheiro"]');
  await page.click('#balcao-confirm');
};

test('Balcão: sem telefone cria a ficha e não manda mensagem', async ({ page }) => {
  const { chamadas, funcoes } = await preparar(page);
  await page.goto('/admin-balcao.html');
  await expect(page.locator('#admin-app')).toBeVisible();
  await page.fill('#balcao-name', 'Aurélio');
  await page.locator('.sem-telefone-caixa').click();
  await expect(page.locator('#balcao-phone')).toHaveAttribute('placeholder', 'Sem telefone');
  await page.screenshot({ path: 'test-results/sem-telefone-balcao.png' });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: 'test-results/sem-telefone-celular.png' });
  await registrarNoBalcao(page);
  await expect(page.locator('#balcao-message')).toContainText('nenhuma mensagem foi enviada');
  expect(chamadas.find((c) => c[0] === 'balcao')[1].p_customer_phone).toBe(CODIGO);
  expect(funcoes).toEqual([]);
  await expect(page.locator('#balcao-phone-sem')).not.toBeChecked();
});

test('Balcão: mesmo nome sem telefone pergunta se é a mesma pessoa', async ({ page }) => {
  const { chamadas } = await preparar(page, { existe: true });
  await page.goto('/admin-balcao.html');
  await page.fill('#balcao-name', 'Aurélio');
  await page.locator('.sem-telefone-caixa').click();
  await registrarNoBalcao(page);
  await expect(page.locator('.admin-dialog-text')).toContainText('Já existe Aurélio sem telefone no cadastro, última visita em 26/12/2026');
  await page.click('[data-dialog-ok]');
  await expect(page.locator('#balcao-message')).toContainText('Atendimento registrado');
  expect(chamadas.find((c) => c[0] === 'balcao')[1].p_customer_phone).toBe('00900000001');
});

test('Balcão: número inventado é recusado', async ({ page }) => {
  await preparar(page);
  await page.goto('/admin-balcao.html');
  await page.fill('#balcao-name', 'Aurélio');
  await page.fill('#balcao-phone', '11999999999');
  await page.click('#balcao-save');
  await expect(page.locator('#balcao-message')).toContainText('parece inventado');
  await expect(page.locator('#balcao-pagar')).toBeHidden();
});

test('Novo agendamento: sem telefone', async ({ page }) => {
  const { chamadas } = await preparar(page);
  await page.goto('/admin-agendamento.html');
  await expect(page.locator('#admin-app')).toBeVisible();
  await page.fill('#booking-name', 'Aurélio');
  await page.locator('.sem-telefone-caixa').click();
  await page.locator('input[name="booking-service"][value="Corte de cabelo"]').evaluate((i) => { i.checked = true; i.dispatchEvent(new Event('change', { bubbles: true })); });
  await page.fill('#booking-time', '11:00');
  await page.locator('.sem-telefone-bloco').scrollIntoViewIfNeeded();
  // A caixinha fica ao lado do texto e o campo do nome não estica junto com o bloco do telefone.
  const [caixa, texto, nome, fone] = await Promise.all(['.sem-telefone-caixa input', '.sem-telefone-caixa span', '#booking-name', '#booking-phone'].map((s) => page.locator(s).boundingBox()));
  expect(texto.x - (caixa.x + caixa.width)).toBeLessThan(20);
  expect(Math.abs(caixa.y + caixa.height / 2 - (texto.y + texto.height / 2))).toBeLessThan(6);
  expect(Math.abs(nome.height - fone.height)).toBeLessThan(4);
  expect(Math.abs(nome.y - fone.y)).toBeLessThan(4);
  await page.screenshot({ path: 'test-results/sem-telefone-agendamento.png' });
  await page.click('#booking-save');
  await expect.poll(() => chamadas.find((c) => c[0] === 'agenda')?.[1].p_customer_phone).toBe(CODIGO);
});
