// v29.413.0 — caso Pedro (12/12/2026): painel aberto no iPhone seguiu mostrando R$ 120 depois de o atendimento
// já estar com 3 luzes e R$ 360. Ao voltar para a tela, busca de novo.
import { test, expect } from '@playwright/test';
import { mockAdmin } from './_supabase-mock.js';

const hoje = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const reserva = () => ({
  id: 'mock-bk-volta', customer_name: 'Grupo Volta', customer_phone: '11955550099', customer_email: null,
  service_name: 'Luzes', service_price: 120, products_price: 0, selected_products: [], duration_minutes: 100,
  booking_date: hoje(), start_time: '12:00:00', end_time: '13:40:00', status: 'completed', channel: 'site',
  notes: null, payment_method: 'pix', products_payment_method: null, payment_split: null,
  created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
});
const voltar = (page) => page.evaluate(() => {
  if (!window.__adiantou) { const real = Date.now.bind(Date); Date.now = () => real() + 120000; window.__adiantou = true; }
  document.dispatchEvent(new Event('visibilitychange'));
});

for (const tela of ['admin.html', 'admin-agenda.html']) {
  test(`${tela}: ao voltar, mostra o valor novo e mantém o cartão aberto`, async ({ page }) => {
    const b = reserva();
    await mockAdmin(page, { tables: { bookings: [b] } });
    await page.goto(`/${tela}`);
    const card = page.locator('.admin-booking-card', { hasText: 'Grupo Volta' }).first();
    await expect(card).toContainText('120,00');
    await card.locator('[data-toggle-card]').click();
    Object.assign(b, { service_name: 'Luzes + Luzes + Luzes', service_price: 360, payment_split: ['pix', 'credito', 'dinheiro'].map((method) => ({ method, amount: 120 })) });
    await voltar(page);
    await expect(card).toContainText('360,00');
    await expect(card).toContainText('Dinheiro');
    await expect(card.locator('[data-toggle-card]')).toHaveAttribute('aria-expanded', 'true');
  });
}

test('com janela aberta, não redesenha por cima', async ({ page }) => {
  const b = reserva();
  await mockAdmin(page, { tables: { bookings: [b] } });
  await page.goto('/admin-agenda.html');
  await page.waitForFunction(() => !!window.BDJ_SERVICE_RULES?.applyToPicker);
  const card = page.locator('.admin-booking-card', { hasText: 'Grupo Volta' }).first();
  await card.locator('[data-toggle-card]').click();
  await card.locator('[data-edit]').first().click();
  await expect(page.locator('#booking-edit-modal')).toBeVisible();
  b.service_price = 360;
  await voltar(page);
  await page.waitForTimeout(800);
  await expect(page.locator('#booking-edit-modal')).toBeVisible();
  await expect(card).toContainText('120,00');
});
