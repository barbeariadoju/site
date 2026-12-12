// Encaixe da Lista de espera em cima de outro atendimento (v29.409.0, caso de 12/12/2026).
import { test, expect } from '@playwright/test';
import { mockAdmin } from './_supabase-mock.js';

const hoje = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

test('horário ocupado: diz com quem bate e deixa encaixar por cima', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const dia = hoje();
  await mockAdmin(page, {
    tables: {
      waitlist: [{ id: 'wl-enc', customer_name: 'Beto Fictício', customer_phone: '11933332222', customer_email: null, service_name: 'Corte + Barba Express', service_price: 80, duration_minutes: 65, preferred_date: dia, preferred_weekdays: [], preferred_period: 'qualquer', notes: null, source: 'site', status: 'esperando', booking_id: null, created_at: new Date().toISOString() }],
      bookings: [
        { id: 'a', customer_name: 'Antes Fictício', booking_date: dia, start_time: '14:20:00', end_time: '15:15:00', status: 'confirmed' },
        { id: 'b', customer_name: 'Tomás Fictício', booking_date: dia, start_time: '16:00:00', end_time: '16:40:00', status: 'confirmed' },
      ],
    },
  });
  const chamadas = [];
  await page.route('**/rest/v1/rpc/admin_create_booking', async (route) => {
    const body = route.request().postDataJSON();
    chamadas.push(body);
    if (body.p_allow_overlap) return route.fulfill({ status: 200, contentType: 'application/json', body: '"bk-1"' });
    return route.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ code: 'P0001', message: 'Este período está indisponível.' }) });
  });

  await page.goto('/admin-espera.html');
  const card = page.locator('.espera-card', { hasText: 'Beto Fictício' });
  await card.locator('[data-toggle-card]').click();
  await card.locator('[data-fit]').click();
  await card.locator('[data-fit-field="start_time"]').fill('15:15');
  await card.locator('[data-fit-confirm]').click();

  const msg = card.locator('[data-fit-message]');
  await expect(msg).toContainText('das 15:15 às 16:20');
  await expect(msg).toContainText('Tomás Fictício (16:00 às 16:40)');
  await expect(msg).not.toContainText('Antes Fictício');
  await card.screenshot({ path: 'test-results/admin-screens/espera-encaixe.png' });

  await card.locator('[data-fit-field="allow_overlap"]').check();
  await card.locator('[data-fit-confirm]').click();
  await expect.poll(() => chamadas.length).toBe(2);
  expect(chamadas.map((c) => c.p_allow_overlap)).toEqual([false, true]);
});
