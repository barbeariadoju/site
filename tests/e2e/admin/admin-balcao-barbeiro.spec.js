// v29.436.0 — "Quem atendeu" no Balcão (pedido do Juliano, 22/12/2026): conta no fechamento do Dwight.
import { test, expect } from '@playwright/test';
import { mockAdmin } from './_supabase-mock.js';

const equipe = [
  { id: 'prof-ju', name: 'Juliano', display_name: 'Juliano', is_owner: true, status: 'ativo' },
  { id: 'prof-dw', name: 'Dwight', display_name: 'Dwight', is_owner: false, status: 'ativo' },
];

async function abrir(page, enviados) {
  await mockAdmin(page, { rpcs: {
    admin_list_professionals: equipe,
    professional_for_slot: 'prof-ju',
    admin_register_walkin_visit: (body) => { enviados.push(body); return [{ booking_id: 'mock-bk', is_new_customer: false }]; },
  } });
  await page.goto('/admin-balcao.html');
  await expect(page.locator('[data-prof-option="prof-ju"]')).toHaveClass(/is-selected/);
}
async function registrar(page) {
  await page.fill('#balcao-name', 'Cliente Fictício');
  await page.fill('#balcao-phone', '11999990000');
  await page.locator('#balcao-services .lista-bloco[data-bloco="Cortes e combos"] > summary').click();
  await page.locator('#balcao-services label.service-btn', { has: page.locator('input[value="Corte de cabelo"]') }).click();
  await page.click('#balcao-save');
}

test('Balcão: escolher o Dwight vai no registro e volta à escala depois', async ({ page }) => {
  const enviados = [];
  await abrir(page, enviados);
  await page.click('[data-prof-option="prof-dw"]');
  await page.screenshot({ path: 'test-results/balcao-barbeiro.png' });
  // Mudar a hora depois do toque manual não desfaz a escolha.
  await page.locator('[data-balcao-mais] > summary').click();
  await page.fill('#balcao-time', '10:00');
  await registrar(page);
  await expect(page.locator('#balcao-pagar-prof')).toHaveText('Quem atendeu: Dwight');
  await page.click('[data-payment-option="pix"]');
  await page.click('#balcao-confirm');
  await expect(page.locator('#balcao-message')).toContainText('Atendimento registrado.');
  expect(enviados).toHaveLength(1);
  expect(enviados[0].p_professional_id).toBe('prof-dw');
  await expect(page.locator('[data-prof-option="prof-ju"]')).toHaveClass(/is-selected/);
});

test('Balcão: sem tocar, vai o barbeiro da escala', async ({ page }) => {
  const enviados = [];
  await abrir(page, enviados);
  await registrar(page);
  await page.click('[data-payment-option="pix"]');
  await page.click('#balcao-confirm');
  await expect(page.locator('#balcao-message')).toContainText('Atendimento registrado.');
  expect(enviados[0].p_professional_id).toBe('prof-ju');
});
