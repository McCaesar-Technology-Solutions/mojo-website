# Staging seed reset

For **disposable or dedicated staging** databases only — not production.

1. Reset the target DB (Supabase dashboard → Database → Reset, or local `supabase db reset`).
2. Apply migrations in filename order ([`docs/MIGRATIONS.md`](../docs/MIGRATIONS.md)). Prefer explicit reviewed applies over an unreviewed `db push` on drifted hosted history.
3. Run `supabase/seed.sql` when you need the sample catalog.
4. Create a test guest + admin user via Auth signup (synthetic emails such as `*@example.test` on staging).
5. Promote admin:

```sql
update public.profiles set role = 'admin' where id = '<uuid>';
```

6. Smoke (Request to Book): publish property → enquiry → approve → guest trips. Keep Instant Book / Paystack off unless that path is intentionally under test.

PMS quote activation after seed: [docs/proposals/CP-A05.30_STAGING_RUNBOOK.md](../docs/proposals/CP-A05.30_STAGING_RUNBOOK.md).
