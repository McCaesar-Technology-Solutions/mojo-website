# MOJO website documentation

Entry point for operators and engineers. Prefer linking here instead of restating content that already lives in a focused doc.

## Start here

| Need | Doc |
| --- | --- |
| Product intent | [`PRODUCT.md`](../PRODUCT.md) |
| Agent / production rules | [`AGENTS.md`](../AGENTS.md) |
| Visual system | [`DESIGN.md`](../DESIGN.md) |
| Launch (Request to Book) | [`LAUNCH_CHECKLIST.md`](./LAUNCH_CHECKLIST.md) |
| Deploy to Vercel | [`VERCEL.md`](./VERCEL.md) |
| Production env & smoke | [`PRODUCTION.md`](./PRODUCTION.md) |
| Day-to-day ops | [`RUNBOOKS.md`](./RUNBOOKS.md) |

## Architecture, security, and contracts

| Topic | Doc |
| --- | --- |
| System architecture & decisions | [`ARCHITECTURE.md`](./ARCHITECTURE.md) |
| Security boundaries | [`SECURITY_BOUNDARIES.md`](./SECURITY_BOUNDARIES.md) |
| Website ↔ PMS integration contract | [`PMS_INTEGRATION.md`](./PMS_INTEGRATION.md) |
| RLS penetration checks | [`RLS_CHECKLIST.md`](./RLS_CHECKLIST.md) |

## Database and migrations

| Topic | Doc |
| --- | --- |
| Migration order, apply rules, rollback notes | [`MIGRATIONS.md`](./MIGRATIONS.md) |
| CP-A02 inventory / concurrency (hosted status) | [`CP-A02_INVENTORY.md`](./CP-A02_INVENTORY.md) |
| CP-A03.6 pricing audit model | [`CP-A03.6_PRICING_AUDIT.md`](./CP-A03.6_PRICING_AUDIT.md) |
| Paystack refund recovery | [`PAYSTACK_REFUND_RECOVERY.md`](./PAYSTACK_REFUND_RECOVERY.md) |
| Local seed reset outline | [`../scripts/seed-reset.md`](../scripts/seed-reset.md) |

## Staging and PMS rollout

| Topic | Doc |
| --- | --- |
| Staging preflight (SHAs, isolation, costs, GO/NO-GO) | [`proposals/CP-A05.30_STAGING_PREFLIGHT.md`](./proposals/CP-A05.30_STAGING_PREFLIGHT.md) |
| Staging deploy / rollback runbook | [`proposals/CP-A05.30_STAGING_RUNBOOK.md`](./proposals/CP-A05.30_STAGING_RUNBOOK.md) |
| Dedicated staging readiness (earlier draft) | [`proposals/CP-A05.29_STAGING_READINESS.md`](./proposals/CP-A05.29_STAGING_READINESS.md) |
| Annual rate-plan policy | [`proposals/CP-A05.29_ANNUAL_RATE_PLAN_POLICY.md`](./proposals/CP-A05.29_ANNUAL_RATE_PLAN_POLICY.md) |
| Annual migration proposal (not hosted-applied) | [`proposals/CP-A05.27_ANNUAL_MIGRATIONS.md`](./proposals/CP-A05.27_ANNUAL_MIGRATIONS.md) |
| Shared-DB identity design (local only) | [`SHARED_DB_IDENTITY_PLAN.md`](./SHARED_DB_IDENTITY_PLAN.md) |

## Checkpoint map

Completed work and which document (or code) records it: [`CHECKPOINTS.md`](./CHECKPOINTS.md).

## Design-only (do not apply to hosted)

- `supabase/design/shared-identity/` — website identities alongside PMS staff profiles
- `supabase/design/shared-inventory/` — category inventory allocation sketches

These are disposable designs. Hosted databases keep the migration files under `supabase/migrations/` only.
