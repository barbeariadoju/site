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
  const linha = page.locator('[data-auto="taxa"]');
  await expect(linha).toContainText(/R\$\s?6,73/);
  await expect(linha.locator('button')).toHaveCount(0);
  await expect(page.locator('#fin-fees')).toContainText('No mês');

  // na semana o quadro diz "Na semana" (dizia "No mês" e parecia menor que os últimos 7 dias)
  await page.locator('[data-fin-mode="semana"]').click();
  await expect(page.locator('#fin-fees')).toContainText('Na semana');
  await expect(page.locator('#fin-fees')).not.toContainText('No mês');
});

test('comissão do parceiro desconta do lucro sozinha, com reembolso e consumo à parte', async ({ page }) => {
  await page.clock.setFixedTime(new Date(2026, 11, 12, 18, 0, 0));
  await mockAdmin(page, {
    tables: { bookings: [{ ...base, id: 'c1', customer_name: 'No Pix', booking_date: '2026-12-12', service_price: 500, payment_method: 'pix' }], finance_entries: [] },
    rpcs: {
      admin_list_professionals: () => [{ id: 'dono', name: 'Dono', display_name: 'Dono', is_owner: true }, { id: 'parc', name: 'Parceiro', display_name: 'Parceiro', is_owner: false }],
      admin_professional_statement: () => [
        { id: 'l1', kind: 'cota_servico', amount: 180 }, { id: 'l2', kind: 'cota_produto', amount: 2.35 },
        { id: 'l3', kind: 'ajuste', amount: 40 }, { id: 'l4', kind: 'consumo', amount: -5.89 },
      ],
    },
  });
  await page.goto('/admin-financeiro.html');
  await expect(page.locator('[data-auto="comissao"]')).toContainText(/Parceiro[\s\S]*R\$\s?182,35/);
  await expect(page.locator('[data-auto="parceiro-outros"]')).toContainText(/R\$\s?34,11/);
  await expect(page.locator('#fin-metric-expense')).toHaveText(/R\$\s?216,46/);
  await expect(page.locator('#fin-metric-profit')).toHaveText(/R\$\s?283,54/);
});
