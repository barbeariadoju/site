// v29.415.0 — pedido do Juliano (12/12/2026): toda taxa de maquininha sai do lucro sozinha, sem lançamento manual.
// Nada sai para a internet (ver _supabase-mock.js).

import { test, expect } from '@playwright/test';
import { mockAdmin } from './_supabase-mock.js';

const base = { customer_phone: '11999990001', status: 'completed', service_name: 'Corte', products_price: 0, start_time: '10:00:00', end_time: '10:40:00' };
// débito 2,12% e crédito 4,61% (fixtures)
const bookings = [
  { ...base, id: 't1', customer_name: 'Sem Marca', booking_date: '2026-12-10', service_price: 100, payment_method: 'debito' }, // 2,12
  { ...base, id: 't2', customer_name: 'Dividido', booking_date: '2026-12-12', service_price: 300, payment_method: 'misto',
    payment_split: [{ method: 'credito', amount: 100 }, { method: 'pix', amount: 100 }, { method: 'dinheiro', amount: 100 }] }, // 4,61
  { ...base, id: 't3', customer_name: 'Repassada', booking_date: '2026-12-02', service_price: 100, payment_method: 'credito', fee_passed_to_customer: true }, // fora
];

test('taxa da maquininha desconta do lucro sozinha e aparece nas despesas', async ({ page }) => {
  await page.clock.setFixedTime(new Date(2026, 11, 12, 18, 0, 0));
  await mockAdmin(page, { tables: { bookings, finance_entries: [] } });
  await page.goto('/admin-financeiro.html');
  await expect(page.locator('#admin-app')).toBeVisible();

  await expect(page.locator('#fin-metric-expense')).toHaveText(/R\$\s?6,73/);
  await expect(page.locator('#fin-metric-profit')).toHaveText(/R\$\s?493,27/);
  const linha = page.locator('[data-taxa-linha]');
  await expect(linha).toContainText(/R\$\s?6,73/);
  await expect(linha.locator('button')).toHaveCount(0);
  await expect(page.locator('#fin-fees')).toContainText('No mês');

  // na semana o quadro diz "Na semana" (dizia "No mês" e parecia menor que os últimos 7 dias)
  await page.locator('[data-fin-mode="semana"]').click();
  await expect(page.locator('#fin-fees')).toContainText('Na semana');
  await expect(page.locator('#fin-fees')).not.toContainText('No mês');
});
