-- v29.401.0 — "Primeiro acesso" na tela de entrada do /admin (pedido do Juliano, 04/12/2026): o parceiro digita o
-- e-mail, recebe um código de 6 dígitos no WhatsApp do cadastro da Equipe (professionals.phone) e cria a própria
-- senha. Só o hash do código fica guardado; vale 10 minutos e 5 tentativas. Só a function (service_role) acessa.
create table if not exists public.partner_access_codes (
  id bigint generated always as identity primary key,
  email text not null,
  user_id uuid not null references auth.users(id) on delete cascade,
  code_hash text not null,
  attempts int not null default 0,
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists partner_access_codes_email_idx on public.partner_access_codes (email, created_at desc);
alter table public.partner_access_codes enable row level security;
revoke all on public.partner_access_codes from anon, authenticated;
grant select, insert, update, delete on public.partner_access_codes to service_role;
