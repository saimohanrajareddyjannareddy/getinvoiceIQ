-- 025_invoice_lines_update_policy.sql
-- Lets members save the pack on their own invoice lines (Confirm on the
-- invoice page). Without an UPDATE policy the update matches no rows and
-- Supabase returns no error, so the pack silently fails to save.
--
-- Apply in the Supabase SQL editor. Idempotent. Run after sql/024.

alter table public.invoice_lines enable row level security;

drop policy if exists "Members update their invoice lines" on public.invoice_lines;

create policy "Members update their invoice lines"
  on public.invoice_lines for update
  using (
    header_id in (
      select h.id
      from public.invoice_headers h
      where h.restaurant_id in (
        select restaurant_id from public.user_restaurants where user_id = auth.uid()
      )
    )
  )
  with check (
    header_id in (
      select h.id
      from public.invoice_headers h
      where h.restaurant_id in (
        select restaurant_id from public.user_restaurants where user_id = auth.uid()
      )
    )
  );
