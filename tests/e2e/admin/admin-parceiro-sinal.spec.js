// v29.441.0 — pedido do Juliano (26/12/2026, caso Micael): o parceiro conclui atendimento com sinal confirmado
// e a janela diz só o que falta cobrar. O bloqueio e o caixa são do banco (migração 252).
import { test, expect } from '@playwright/test';
import { mockAdmin } from './_supabase-mock.js';

const item = (id, nome, over) => ({ id, start_time: '10:00:00', end_time: '10:40:00', status: 'confirmed', customer_first_name: nome,
  service_name: 'Corte de cabelo', service_price: 50, selected_products: [], payment_method: null, style_preferences: null,
  precisa_juliano: null, sinal_pago: null, falta_cobrar: null, ...over });

test('parceiro: sinal confirmado conclui cobrando o restante; sinal a conferir fica com o Juliano', async ({ page }) => {
  const enviados = [];
  await mockAdmin(page, {
    rpcs: {
      partner_me: [{ professional_id: 'p1', display_name: 'Parceiro', is_owner: false }],
      partner_my_bookings: [item('b1', 'Comsinal', { sinal_pago: 25, falta_cobrar: 25 }), item('b2', 'Semsinal'),
        item('b3', 'Aconferir', { precisa_juliano: 'Sinal ainda não conferido' })],
    },
    functions: { 'admin-booking-status': (b) => { enviados.push(b); return { ok: true }; } },
  });
  await page.goto('/admin-parceiro.html');
  const linha = (n) => page.locator('.parceiro-item', { hasText: n });
  await expect(linha('Comsinal')).toContainText(/Falta cobrar R\$\s25,00/);
  await expect(linha('Aconferir').locator('[data-concluir]')).toHaveCount(0);

  await linha('Semsinal').locator('[data-concluir]').click();
  await expect(page.locator('#pc-modal-sinal')).toBeHidden();
  await page.locator('#pc-modal .btn[data-pc-fechar]').click();

  await linha('Comsinal').locator('[data-concluir]').click();
  await expect(page.locator('#pc-modal-sinal')).toContainText(/Cobre só R\$\s25,00/);
  await page.locator('input[name="pc-pag"][value="dinheiro"]').check();
  await page.locator('#pc-confirmar').click();
  await expect.poll(() => enviados.length).toBe(1);
  expect(enviados[0]).toEqual({ booking_id: 'b1', status: 'completed', payment_method: 'dinheiro' });
});
