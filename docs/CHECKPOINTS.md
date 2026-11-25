# Checkpoint documentation map

Evidence map for completed website checkpoints. Implementation lives in git; this file only records **where** each area is documented so operators do not re-discover gaps.

Verified local heads for the CP-A05.25–32 line (confirm with `git rev-parse` before staging):

| Repo | Branch | SHA |
| --- | --- | --- |
| Website | `docs/cp-a05-30-staging-preflight` | `6f089eb` (main reconciled; 36 docs tip may be newer) |
| PMS | `feat/cp-a05-26-website-pricing-reconcile` | `e4e0ab5` (compat + CP-SEC-01 docs; `backup-gh` may lag until green browser) |
| PMS production (Vercel READY) | `main` | `97ea21f` (verified CP-A05.32) |
| Website production (Vercel READY) | `main` | `cf35d311` (verified CP-A05.32) |

Production website feature flags remain `legacy,legacy` until an explicit dual-gate flip.

## Ops and inventory (pre–PMS quote contract)

| Checkpoint | Status | Canonical record |
| --- | --- | --- |
| CP-A02 inventory / occupancy concurrency | Hosted applied; local harnesses exist | [`CP-A02_INVENTORY.md`](./CP-A02_INVENTORY.md); migrations `20261007120*` + `20261015120000_*` |
| CP-A03.1 atomic admin booking updates | Implemented in SQL | Migration `20261007130000_admin_update_booking_atomic.sql`; ops in [`RUNBOOKS.md`](./RUNBOOKS.md) |
| CP-A03.3 property media consistency | Implemented in SQL | Migration `20261007140000_property_media_consistency.sql` |
| CP-A03.4 amenity replace | Implemented in SQL | Migration `20261007150000_replace_property_amenities.sql` |
| CP-A03.6 pricing / approval audit | Documented | [`CP-A03.6_PRICING_AUDIT.md`](./CP-A03.6_PRICING_AUDIT.md) |
| CP-A03.7 review stats / ops metrics | Implemented in SQL | Migration `20261007170000_review_stats_and_ops_metrics.sql` |
| Paystack hold / refund recovery | Deferred Instant Book; recovery procedure ready | [`PAYSTACK_REFUND_RECOVERY.md`](./PAYSTACK_REFUND_RECOVERY.md); migrations `20261007130*` |

## Website ↔ PMS integration (CP-A05)

| Checkpoint | Status | Canonical record |
| --- | --- | --- |
| CP-A05.25 architecture audit | Completed (read-only) | Findings folded into [`ARCHITECTURE.md`](./ARCHITECTURE.md) and [`PMS_INTEGRATION.md`](./PMS_INTEGRATION.md) |
| CP-A05.26 PMS pricing reconcile | PMS branch locally complete | PMS repo `feat/cp-a05-26-website-pricing-reconcile`; contract in [`PMS_INTEGRATION.md`](./PMS_INTEGRATION.md) |
| CP-A05.27 website annual compatibility | Local migration + proposal; **not** hosted-applied | [`proposals/CP-A05.27_ANNUAL_MIGRATIONS.md`](./proposals/CP-A05.27_ANNUAL_MIGRATIONS.md); `20261124120000_annual_rate_compatibility.sql` |
| CP-A05.28 isolated E2E harness | Local scripts; no hosted migrate | `scripts/cp-a05-28-*.sh` / `*.ts` / `*.mjs`; staging sequence in [`proposals/CP-A05.30_STAGING_RUNBOOK.md`](./proposals/CP-A05.30_STAGING_RUNBOOK.md) |
| CP-A05.29 annual plan + approval lifecycle + staging readiness | Local complete | [`proposals/CP-A05.29_ANNUAL_RATE_PLAN_POLICY.md`](./proposals/CP-A05.29_ANNUAL_RATE_PLAN_POLICY.md), [`proposals/CP-A05.29_STAGING_READINESS.md`](./proposals/CP-A05.29_STAGING_READINESS.md), `scripts/cp-a05-29-*` |
| CP-A05.30 staging preflight / docs | Documentation + runbook only; **no** provision/deploy | [`proposals/CP-A05.30_STAGING_PREFLIGHT.md`](./proposals/CP-A05.30_STAGING_PREFLIGHT.md), [`proposals/CP-A05.30_STAGING_RUNBOOK.md`](./proposals/CP-A05.30_STAGING_RUNBOOK.md), plus architecture/security/contract/migration docs in this pass |
| CP-A05.31 hosted staging provision | **Stopped** — $0 Supabase Free quota unverified; nothing hosted created | Evidence in [`proposals/CP-A05.30_STAGING_RUNBOOK.md`](./proposals/CP-A05.30_STAGING_RUNBOOK.md) §CP-A05.31 |
| CP-A05.31A zero-cost local real-app browser E2E | Local **GO** (14/14); hosted staging still **NO-GO** | `scripts/cp-a05-31a-*`, `e2e/cp-a05-31a/`; results §CP-A05.31A in the staging runbook |
| CP-A05.31B zero-cost local hardening | Local **GO** (16/16 browser + 4/4 units); hosted staging still **NO-GO**; feature-branch push **NO-GO** without preview approval | §CP-A05.31B in [`proposals/CP-A05.30_STAGING_RUNBOOK.md`](./proposals/CP-A05.30_STAGING_RUNBOOK.md) |
| CP-A05.31C offline Git backup + release review | Bundles verified; docs updated; **no** push/provision | §CP-A05.31C in [`proposals/CP-A05.30_STAGING_RUNBOOK.md`](./proposals/CP-A05.30_STAGING_RUNBOOK.md); backup dir outside repos |
| CP-A05.31D GitHub backup + Preview isolation review | Read-only; feature-branch push still **NO-GO** on linked repos | §CP-A05.31D in [`proposals/CP-A05.30_STAGING_RUNBOOK.md`](./proposals/CP-A05.30_STAGING_RUNBOOK.md) |
| CP-A05.31E safe remote Git backup | Private unlinked repos + refreshed bundles; **no** origin push / deploy | §CP-A05.31E in [`proposals/CP-A05.30_STAGING_RUNBOOK.md`](./proposals/CP-A05.30_STAGING_RUNBOOK.md) |
| CP-A05.32 live PMS production impact | Assessment only; amended by 33 | [`proposals/CP-A05.32_PRODUCTION_IMPACT.md`](./proposals/CP-A05.32_PRODUCTION_IMPACT.md); §CP-A05.32 in staging runbook |
| CP-A05.33 PMS transition RPC compatibility | Local harden; dormant PMS → **Conditional GO**; migrate/activate still **NO-GO** | Impact doc §11; §CP-A05.33 in staging runbook; PMS commits `8dfa925` / `7120d34` |
| CP-A05.34 read-only prod compatibility audit | Live DB/env **UNVERIFIED**; health ok / ready 503; dormant still **Conditional GO** | Impact doc §12; §CP-A05.34 in staging runbook |
| CP-A05.35 owner-assisted evidence pack | SQL + Vercel + ready log checklist for owner; **no** new hosted findings | [`proposals/CP-A05.35_OWNER_EVIDENCE_PACK.md`](./proposals/CP-A05.35_OWNER_EVIDENCE_PACK.md); impact §13 |
| CP-SEC-01 transition RPC execute lockdown | Privileges verified on prod; **release-prep treats staff smoke pending** | PMS `docs/proposals/CP-SEC-01_TRANSITION_RPC_LOCKDOWN.md`; SQL @ `ebd4996` |
| CP-A05.36 website/PMS branch reconcile | Merge **GO**; triage **16/16**; backup resume **GO** (not pushed in triage) | [`proposals/CP-A05.36_BRANCH_RECONCILE.md`](./proposals/CP-A05.36_BRANCH_RECONCILE.md) |

## Earlier listing / pricing harnesses (supporting)

Scripts under `scripts/cp-a05-4-*`, `cp-a05-17-*`, `cp-a05-18-*`, `cp-a05-20-*` exercise listing maps and pricing HTTP against disposable databases. They are verification aids, not production deploy steps.

## Documentation gaps closed by this pass

Previously missing or only implied in code:

- Documentation index → [`README.md`](./README.md)
- Architecture decisions → [`ARCHITECTURE.md`](./ARCHITECTURE.md)
- Security boundaries → [`SECURITY_BOUNDARIES.md`](./SECURITY_BOUNDARIES.md)
- Integration contract → [`PMS_INTEGRATION.md`](./PMS_INTEGRATION.md)
- Full migration procedure → [`MIGRATIONS.md`](./MIGRATIONS.md)
- Staging deploy/rollback runbook → [`proposals/CP-A05.30_STAGING_RUNBOOK.md`](./proposals/CP-A05.30_STAGING_RUNBOOK.md) (already present; not rewritten)

Still intentionally deferred (not missing for launch): Instant Book UI enablement, production `pms,pms` flag flip, shared-database cutover ([`SHARED_DB_IDENTITY_PLAN.md`](./SHARED_DB_IDENTITY_PLAN.md)).
