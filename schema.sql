-- =====================================================================
--  Recurrente · Esquema para Supabase (PostgreSQL)
--  Pégalo completo en: Supabase > SQL Editor > New query > Run
-- =====================================================================

-- 1) Tabla de suscripciones
create table if not exists public.subscriptions (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name          text not null check (char_length(trim(name)) > 0),
  category      text not null default 'Otros',
  amount        numeric(12,2) not null check (amount >= 0),
  currency      text not null default 'MXN' check (currency in ('MXN','USD','EUR')),
  billing_cycle text not null default 'monthly'
                check (billing_cycle in ('weekly','monthly','quarterly','yearly')),
  next_payment  date not null,
  status        text not null default 'active' check (status in ('active','paused')),
  notes         text,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

-- 2) Tabla de pagos (historial)
create table if not exists public.payments (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null default auth.uid() references auth.users(id) on delete cascade,
  subscription_id uuid not null references public.subscriptions(id) on delete cascade,
  amount          numeric(12,2) not null check (amount >= 0),
  currency        text not null default 'MXN' check (currency in ('MXN','USD','EUR')),
  paid_at         date not null default current_date,
  created_at      timestamptz not null default now()
);

-- 3) Tabla de configuración del usuario (moneda base, presupuesto y alertas)
create table if not exists public.user_settings (
  user_id               uuid primary key default auth.uid() references auth.users(id) on delete cascade,
  base_currency         text not null default 'MXN' check (base_currency in ('MXN','USD','EUR')),
  monthly_budget        numeric(12,2) not null default 2500 check (monthly_budget >= 0),
  alert_days            integer not null default 5 check (alert_days between 1 and 30),
  notifications_enabled boolean not null default false,
  updated_at            timestamptz not null default now()
);

-- 4) Índices
create index if not exists idx_subs_user_next on public.subscriptions (user_id, next_payment);
create index if not exists idx_pays_user_date on public.payments (user_id, paid_at desc);
create index if not exists idx_pays_sub       on public.payments (subscription_id);

-- 5) Seguridad por fila (cada usuario solo ve y modifica lo suyo)
alter table public.subscriptions enable row level security;
alter table public.payments      enable row level security;
alter table public.user_settings enable row level security;

create policy "subs: solo el dueño" on public.subscriptions
  for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

create policy "pays: solo el dueño" on public.payments
  for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

create policy "settings: solo el dueño" on public.user_settings
  for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
