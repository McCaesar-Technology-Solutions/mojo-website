# Website database migrations

Apply files in `supabase/migrations/` in **filename order**. Prefer additive migrations. Never edit a migration that has already been applied on a hosted project ([`AGENTS.md`](../AGENTS.md)).

Do **not** use `supabase db push` as a blind shortcut against production or a shared staging project when selective application or history drift is possible. Prefer explicit `psql -f` (or SQL Editor) of reviewed files, one transaction at a time where the file expects it.

## Hosted vs disposable

| Environment | Rule |
| --- | --- |
| Production website Supabase | Apply only after explicit authorization. CP-A02 inventory objects are **already applied** — do not reapply ([`CP-A02_INVENTORY.md`](./CP-A02_INVENTORY.md)). Annual / PMS quote migrations through `20261124120000_*` are **not** production-activated until staging signs off. |
| Dedicated staging | Apply full ordered sequence for the chosen release SHA on a **new** empty project (or confirm history first). Keep `website_pricing_settings` at `legacy,legacy` until the dual-gate flip in [`proposals/CP-A05.30_STAGING_RUNBOOK.md`](./proposals/CP-A05.30_STAGING_RUNBOOK.md). |
| Local / CI disposable | `scripts/verify-migration-sequence.sh` and occupancy harnesses create throwaway clusters. Safe to re-run. |

Design SQL under `supabase/design/` is **not** part of the hosted sequence.

## Ordered inventory (repository)

| File | Notes |
| --- | --- |
| `20260803220000_init_mojo.sql` | Base schema |
| `20260805120000_enquiry_server_reprice.sql` | Server reprice |
| `20260805130000_request_only_launch.sql` | Force `booking_mode=request` |
| `20260806150000_reviews_admin_delete.sql` | Admin review delete policy |
| `20260818100000_pms_enquiry_link.sql` | Enquiry ↔ PMS reservation link |
| `20260926000000_pms_occupancy_blocks.sql` | `reason=pms` blocks |
| `20261007120000` … `20261007120300` + `20261015120000_*` | CP-A02 inventory — **hosted already applied** |
| `20261007130000` … `20261007130400` | Booking / payment hold / refund recovery |
| `20261007140000` … `20261007170000` | Media, amenities, pricing audit, review metrics |
| `20261021140000` … `20261021170000` | PMS cover / aggregate occupancy / quote audit restore |
| `20261111120000` … `20261111130000` | Category inventory foundation + capacity |
| `20261114100000` … `20261114130000` | List prices, authoritative quotes (gated), quote identity |
| `20261124120000_annual_rate_compatibility.sql` | Annual columns — proposal: [`proposals/CP-A05.27_ANNUAL_MIGRATIONS.md`](./proposals/CP-A05.27_ANNUAL_MIGRATIONS.md) |

Launch-oriented shorter list (production Request-to-Book without PMS quote activation): [`LAUNCH_CHECKLIST.md`](./LAUNCH_CHECKLIST.md).

## Preflight checks (selected)

- **CP-A02 exclusion**: run the overlap census in [`CP-A02_INVENTORY.md`](./CP-A02_INVENTORY.md); stop if non-zero before adding `availability_blocks_no_overlap`.
- **Media consistency** (`20261007140000`): migration header requires zero-row read-only checks before apply.
- **Annual / PMS quote files**: additive; do not flip `website_pricing_settings`. Confirm app commit expects the columns before applying to a shared environment.

## Rollback posture

| Change class | Rollback approach |
| --- | --- |
| Additive columns / tables (quote identity, annual_rate) | Leave columns in place if any rows use them; fix forward. Drop only when unused and authorized. |
| Replaced functions (`approve_enquiry`, payment helpers) | Restore prior function body from the previous migration file in a new additive migration — do not rewrite history. |
| Feature flags | Dual update back to `legacy,legacy` (no schema rollback required). |
| CP-A02 exclusion constraint | Do not drop on production without an incident plan; overlaps would be unconstrained. |

Paystack-specific rollback notes: [`PAYSTACK_REFUND_RECOVERY.md`](./PAYSTACK_REFUND_RECOVERY.md).

## Seed and admin bootstrap

1. Apply migrations for the target environment.
2. Run `supabase/seed.sql` only on non-production or when explicitly seeding inventory.
3. First Auth signup → promote admin:

```sql
update public.profiles set role = 'admin' where id = '<auth-user-uuid>';
```

## Verification commands

```bash
bash scripts/verify-migration-sequence.sh
bash scripts/verify-occupancy-final-migrations.sh   # CP-A02 suite on disposable PG
```

Record hosted apply evidence (version, time, operator) outside git if the change is production-facing.
