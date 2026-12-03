-- 024_invoice_line_packs.sql
-- Pack breakdown and fixed-unit totals for invoice lines, plus a memory
-- of confirmed pack sizes per product and vendor.
--
--   pack_count / pack_size / pack_unit: what one purchased unit contains,
--     e.g. "1 ea" of garlic 4/5 = 1 × 5 lb; "1 case" of yogurt = 4 × 1 lb.
--   fixed_qty / fixed_unit: the total in the fixed unit for this
--     restaurant's reports (lb for weight, fl oz for liquid, ct for count).
--   product_packs: the confirmed pack per (restaurant, vendor, product name),
--     so the next invoice from that vendor fills in automatically.
--
-- Apply in the Supabase SQL editor. Idempotent. Run after sql/020-022.

alter table public.invoice_lines
  add column if not exists pack_count numeric(12,4),
  add column if not exists pack_size  numeric(12,4),
  add column if not exists pack_unit  text,
  add column if not exists fixed_qty  numeric(14,3),
  add column if not exists fixed_unit text;

alter table public.invoice_lines
  drop constraint if exists invoice_lines_pack_unit_check;
alter table public.invoice_lines
  add constraint invoice_lines_pack_unit_check check (
    pack_unit is null or pack_unit in ('lb', 'oz', 'g', 'kg', 'gal', 'floz', 'l', 'ml', 'each')
  );

create table if not exists public.product_packs (
  id                uuid          primary key default gen_random_uuid(),
  restaurant_id     uuid          not null references public.restaurants(id) on delete cascade,
  vendor_key        text          not null,
  item_key          text          not null,
  canonical_item_id uuid          references public.canonical_items(id) on delete set null,
  pack_count        numeric(12,4) not null default 1 check (pack_count > 0),
  pack_size         numeric(12,4) not null check (pack_size > 0),
  pack_unit         text          not null
                      check (pack_unit in ('lb', 'oz', 'g', 'kg', 'gal', 'floz', 'l', 'ml', 'each')),
  updated_at        timestamptz   not null default now(),
  unique (restaurant_id, vendor_key, item_key)
);

create index if not exists idx_product_packs_restaurant
  on public.product_packs (restaurant_id);

alter table public.product_packs enable row level security;

drop policy if exists "Members see their product packs"   on public.product_packs;
drop policy if exists "Members write their product packs" on public.product_packs;

create policy "Members see their product packs"
  on public.product_packs for select
  using (
    restaurant_id in (
      select restaurant_id from public.user_restaurants where user_id = auth.uid()
    )
  );

create policy "Members write their product packs"
  on public.product_packs for all
  using (
    restaurant_id in (
      select restaurant_id from public.user_restaurants where user_id = auth.uid()
    )
  )
  with check (
    restaurant_id in (
      select restaurant_id from public.user_restaurants where user_id = auth.uid()
    )
  );

grant all on public.product_packs to service_role;
