# CP-A05.36 — Website/PMS release branch reconciliation

**Date:** 2026-11-25  
**Mode:** Branch reconcile + documentation. Private backup push **held** until browser suite is green.  
**No** production deploy, migrate, origin push, PR, or flag flip.

---

## 1. Verified tips

| Surface | SHA |
| --- | --- |
| Website `origin/main` | `cf35d311be57072b497342f7db52fefe90a5b329` |
| Website integration (post-merge) | `6f089eb77932098b0a3c83f7360b2f7de11ae162` |
| Website branch | `docs/cp-a05-30-staging-preflight` |
| PMS `origin/main` | `97ea21f30854650363f0bb8ee2eddf3439556e71` |
| PMS integration tip | `e4e0ab563d52455e3291da097fd86a9873b12121` |
| PMS branch | `feat/cp-a05-26-website-pricing-reconcile` |

Website after merge: **0 behind** `origin/main`, ahead with integration history.  
Dirty/unrelated website files preserved (`supabase/config.toml`, `vite.config.ts`, harness scripts, `test-results/`).

### PMS inclusions

| Item | Present |
| --- | --- |
| `8dfa925` omit `p_room_id` unless allocate | Yes |
| `7120d34` RPC compat tests | Yes |
| `ebd4996` CP-SEC-01 lockdown SQL | Yes (do **not** reapply to hosted DB) |
| CP-SEC-01 docs through `e4e0ab5` | Yes |

### CP-SEC-01 release-gate note

Catalog privileges remain verified on production. For **release preparation**, treat **authorized staff UI smoke as still pending** — do not treat CP-SEC-01 as deploy authorization for website/PMS integration.

---

## 2. Website merge outcome

- Controlled merge of `origin/main` into the integration branch (no rebase/rewrite of backup history).
- Conflicts: `enquiry-modal.tsx`, `properties/$slug.tsx`.
- Resolution: kept **integration (ours)** to preserve StayQuoteSummary, accepted-quote fields, annual rate-plan UI, `liveProperty` guest limits.
- No architectural stop condition. `origin/main` unchanged.

---

## 3. PMS review

Fast-forward candidate onto `97ea21f` (0 behind). Contains quote/enquiry/confirm contract, compatibility fix, and CP-SEC-01 migration in-repo. No cherry-pick to production main in this checkpoint.

---

## 4. Focused tests

| Suite | Result |
| --- | --- |
| Website units (legacy, quotes, annual plan) | **23 passed** |
| Website `npm run typecheck` | **pass** |
| PMS vitest (RPC compat, quotes, authorize, migrations) | **63 passed** / 8 files |
| Playwright `e2e/cp-a05-31a` desktop+mobile | **13 passed / 3 failed** (`/tmp/cp-a05-36-playwright.log`) |

### Playwright failures (assertions not weakened)

1. Desktop — guest annual enquiry: dialog never showed `Request sent` (60s).  
2. Desktop — admin Approve: enquiry status stayed `new` (expected `approved`).  
3. Mobile — same admin Approve failure.

Likely local disposable-stack / auth-approve path flake or regression; **not** treated as green. Separate remediation if confirmed merge-related.

---

## 5. Private backup

| Check | Result |
| --- | --- |
| `mojo-website-integration-backup` | private; 0 hooks; 0 deployments |
| `mcs-pms-integration-backup` | private; 0 hooks; 0 deployments; Dependabot workflow only |
| `backup-gh` push this pass | **Not executed** — browser suite not green |

Bundles: **not refreshed** pending green browser or explicit backup-only authorization with failure recorded.

---

## 6. Remaining risks / blockers

- Browser admin/annual paths failing locally after merge.
- Website/PMS hosted migrations for booking activation incomplete.
- Feature flags / sync secrets not activated.
- Production deploy unauthorized.
- Staff UI smoke treated pending for release prep.

## GO / NO-GO

| Decision | Verdict |
| --- | --- |
| Branch reconciliation (merge complete) | **GO** (done) |
| Controlled release preparation complete | **NO-GO** until Playwright failures diagnosed or fixed |
| Private backup push | **NO-GO** this pass (held) |
| Deploy / migrate / activate | **NO-GO** |
