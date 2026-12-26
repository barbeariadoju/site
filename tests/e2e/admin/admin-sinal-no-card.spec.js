// v29.440.0 — caso Micael (26/12/2026): sinal de R$ 25 num corte de R$ 50 aparecia como "Pix recebido e
// confirmado" e parecia tudo pago. O card diz o valor do sinal e o que falta cobrar.
import { test, expect } from '@playwright/test';
import { mockAdmin } from './_supabase-mock.js';
import { makeFixtures } from './_fixtures.js';

const p2 = (n) => String(n).padStart(2, '0');
const d = new Date();
const hoje = `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
const agora = d.toISOString();
const visita = (id, nome, hora, over) => ({
  id, customer_name: nome, customer_phone: '1195555200' + id.slice(-1), phone_key: '5555200' + id.slice(-1), customer_email: null,
  service_name: 'Corte de cabelo', service_price: 50, products_price: 0, duration_minutes: 40, status: 'confirmed',
  booking_date: hoje, start_time: `${hora}:00`, end_time: `${hora}:40`, channel: 'site', notes: null, payment_method: null,
  products_payment_method: null, created_at: agora, updated_at: agora, prepay_declared_at: agora, prepay_key: 'picpay', ...over,
});

for (const tela of ['/admin.html', '/admin-agenda.html']) {
  test(`${tela}: sinal mostra o valor pago e o que falta; Pix inteiro continua igual`, async ({ page }) => {
    const sinal = visita('mock-sinal-1', 'Sinal Declarado', '10:00', { prepay_amount: 25 });
    const bookings = [...makeFixtures().tables.bookings, sinal,
      visita('mock-sinal-2', 'Sinal Confirmado', '11:00', { prepay_amount: 25, prepay_confirmed_at: agora }),
      visita('mock-sinal-3', 'Pagou Inteiro', '12:00', { prepay_confirmed_at: agora })];
    await mockAdmin(page, { tables: { bookings }, functions: { 'prepay-confirm': () => { sinal.prepay_confirmed_at = agora; return { ok: true, avisou: true }; } } });
    await page.goto(tela);
    await expect(page.locator('#admin-app')).toBeVisible();
    const card = (nome) => page.locator('.admin-booking-card', { hasText: nome }).first();

    await expect(card('Sinal Confirmado').locator('.admin-prepay-dot')).toHaveText(/Sinal R\$\s25,00 ✓/);
    await expect(card('Sinal Confirmado').locator('.admin-prepay-flag')).toContainText(/Sinal de R\$\s25,00 recebido no Pix/);
    await expect(card('Sinal Confirmado').locator('.admin-prepay-falta')).toHaveText(/Falta cobrar R\$\s25,00/);
    await expect(card('Pagou Inteiro').locator('.admin-prepay-flag')).toHaveText('Pix recebido e confirmado');

    // confirmar atualiza o card sozinho (antes o botão continuava na tela)
    const c = card('Sinal Declarado');
    await c.locator('[data-toggle-card]').click();
    await c.locator('[data-confirm-prepay]').click();
    await page.locator('[data-dialog-ok]').click();
    await expect(c.locator('.admin-prepay-falta')).toHaveCount(1);
    await expect(c.locator('[data-confirm-prepay]')).toHaveCount(0);
  });
}
