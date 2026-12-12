// v29.411.0 — caso Pedro (12/12/2026): 3 luzes, um pagou no Pix, um no crédito, um em dinheiro.
import { test, expect } from '@playwright/test';
import { mockAdmin } from './_supabase-mock.js';

const hoje = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const reserva = (o = {}) => ({
  id: 'mock-bk-grupo', customer_name: 'Grupo Fictício', customer_phone: '11955550088', customer_email: null,
  service_name: 'Corte de cabelo + Corte de cabelo + Corte de cabelo', service_price: 150, products_price: 0, selected_products: [], duration_minutes: 120,
  booking_date: hoje(), start_time: '12:00:00', end_time: '14:00:00', status: 'confirmed', channel: 'site',
  notes: null, payment_method: null, products_payment_method: null, payment_split: null,
  created_at: new Date().toISOString(), updated_at: new Date().toISOString(), ...o,
});

async function abrir(page, booking, botao, modalId, resposta = { ok: true }) {
  const enviados = [];
  await mockAdmin(page, { tables: { bookings: [booking] }, functions: { 'admin-booking-status': (b) => { enviados.push(b); return resposta; } } });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/admin-agenda.html');
  await expect(page.locator('#admin-app')).toBeVisible();
  await page.waitForFunction(() => !!window.BDJ_SERVICE_RULES?.applyToPicker);
  const card = page.locator('.admin-booking-card', { hasText: 'Grupo Fictício' });
  await card.locator('[data-toggle-card]').click();
  const alvo = card.locator(botao).first();
  if (!await alvo.isVisible()) await card.getByText('Mais ações').click();
  await alvo.click();
  const modal = page.locator(modalId);
  await expect(modal).toBeVisible();
  return { modal, enviados, card };
}
const soma = (p) => Math.round(p.reduce((a, x) => a + x.amount, 0) * 100) / 100;

test('Concluir: 3 pessoas, 3 formas; reparte igual e manda a divisão', async ({ page }) => {
  const { modal, enviados } = await abrir(page, reserva(), '[data-status="completed"]', '#payment-method-modal');
  const avisos = [];
  page.on('dialog', (d) => { avisos.push(d.message()); d.accept(); });
  await modal.locator('[data-split-open]').click();
  await expect(modal.locator('[data-split-valor]')).toHaveCount(3);
  const total = Number((await modal.locator('.checkout-total strong').textContent()).replace(/[^\d,]/g, '').replace(',', '.'));
  await expect(modal.locator('[data-split-status]')).toContainText('Fecha');
  await expect(modal.locator('[data-payment-confirm]')).toHaveText('Concluir ✓');
  await modal.locator('[data-split-forma="0"]').selectOption('pix');
  await modal.locator('[data-split-forma="1"]').selectOption('credito');
  await modal.locator('[data-split-forma="2"]').selectOption('dinheiro');
  // valor digitado fica preso; o resto se ajusta nas outras duas
  await modal.locator('[data-split-valor="0"]').fill('70');
  await expect(modal.locator('[data-split-valor="0"]')).toHaveValue('70');
  await expect(modal.locator('[data-split-status]')).toContainText('Fecha');
  await modal.locator('[data-split-pay]').scrollIntoViewIfNeeded();
  await page.screenshot({ path: 'test-results/admin-screens/pagamento-dividido.png' });
  await modal.locator('[data-payment-confirm]').click();
  await expect.poll(() => enviados.length).toBe(1);
  expect(enviados[0].payment_split.map((p) => p.method)).toEqual(['pix', 'credito', 'dinheiro']);
  expect(enviados[0].payment_split[0].amount).toBe(70);
  expect(soma(enviados[0].payment_split)).toBe(total);
  expect(enviados[0].payment_method).toBeUndefined();
});

test('Concluir: divisão que não fecha é acusada; escolher uma forma desfaz a divisão', async ({ page }) => {
  const { modal, enviados } = await abrir(page, reserva(), '[data-status="completed"]', '#payment-method-modal');
  await modal.locator('[data-split-open]').click();
  for (const i of [0, 1, 2]) await modal.locator(`[data-split-valor="${i}"]`).fill('10');
  await expect(modal.locator('[data-split-status]')).toContainText('Faltam');
  await modal.locator('[data-split-valor="0"]').fill('900');
  await expect(modal.locator('[data-split-status]')).toContainText('Passou');
  await modal.locator('[data-payment-slot] [data-payment-option="pix"]').first().click();
  await expect(modal.locator('[data-split-valor]')).toHaveCount(0);
  await modal.locator('[data-payment-confirm]').click();
  await expect.poll(() => enviados.length).toBe(1);
  expect(enviados[0].payment_method).toBe('pix');
  expect(enviados[0].payment_split).toBeUndefined();
});

test('Concluir: sem escolher a forma de cada parte, não envia', async ({ page }) => {
  const { modal, enviados } = await abrir(page, reserva(), '[data-status="completed"]', '#payment-method-modal');
  await modal.locator('[data-split-open]').click();
  await modal.locator('[data-payment-confirm]').click();
  await page.waitForTimeout(400);
  expect(enviados.length).toBe(0);
  await expect(modal).toBeVisible();
});

test('Editar: abre com a divisão gravada e troca para uma forma só', async ({ page }) => {
  const partes = [{ method: 'pix', amount: 100 }, { method: 'dinheiro', amount: 50 }];
  const { modal, enviados, card } = await abrir(page, reserva({ status: 'completed', payment_method: 'pix', payment_split: partes }), '[data-edit]', '#booking-edit-modal');
  await expect(card).toContainText('Dinheiro');
  await expect(modal.locator('[data-split-valor="0"]')).toHaveValue('100.00');
  await expect(modal.locator('[data-payment-option].is-selected')).toHaveCount(0);
  await modal.locator('[data-payment-slot] [data-payment-option="debito"]').first().click();
  await expect(modal.locator('[data-split-valor]')).toHaveCount(0);
  await modal.locator('[data-edit-save]').click();
  await expect.poll(() => enviados.length).toBe(1);
  expect(enviados[0].payment_method).toBe('debito');
  expect(enviados[0].payment_split).toBeUndefined();
});
