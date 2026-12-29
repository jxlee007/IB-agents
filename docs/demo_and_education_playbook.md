# Invoice Billing — Demo Data, Testing Strategy & Educational Playbook

## 1. Demo Accounts & Quick Setup

Run the idempotent seed script (safe to run multiple times; subsequent runs add `+0` rows):

```powershell
backend\.venv\Scripts\python.exe backend/scripts/seed_demo.py
```

| Role | Email | Password | Lands On / Sees |
| :--- | :--- | :--- | :--- |
| **Admin** | `admin@ibauditagent.com` | `Admin@1234` | Full platform + `/audit` (**Audit Flags** + read-only **DB Viewer**) |
| **Staff** | `staff@ibauditagent.com` | `Staff@1234` | Full platform + `/audit` (**Audit Flags** only, human verifier) |
| **Customer A** | `customer@ibauditagent.com` | `Customer@1234` | `/ib-agent`, **My Subscriptions**, **My Invoices** |
| **Customer B** | `customer2@ibauditagent.com` | `Customer@1234` | Isolated customer for cross-user RBAC / IDOR demo |

### Verbose Logging & System Tracing Env Flags (`backend/.env`)

```dotenv
LOG_LEVEL=DEBUG
VERBOSE_TRACING=true
ENABLE_SCHEDULER=true   # single instance only
```

Every HTTP request and WebSocket turn propagates an `X-Trace-ID` header/field via `ContextVar`, injects `[trace=<id>]` into every log line, and emits `SPAN START / END / FAIL` entries with `duration_ms` (automatically redacting `password`, `token`, `secret`, `api_key`, and `authorization` attributes).

---

## 2. Testing Pyramid (Zero Voice Credits for Tiers 0–2)

| Layer | Command / Suite | What It Verifies |
| :--- | :--- | :--- |
| **Unit** | `test_voice_router.py`, `test_voice_adapters_and_quote.py`, `test_audit_rules_unit.py`, `test_tracing_and_logging.py` | Pure logic: `Decimal` quote math, spoken-vs-visual split, 60s circuit breaker, mocked `httpx` (`429`/`500`/timeout/empty audio), all 5 Audit rules, `trace_id` & redaction |
| **Data Conflicts & DB Kernel** | `test_data_conflicts.py`, `test_raw_constraints.py`, `test_ordering_and_nulls.py` | Double-billing `UniqueConstraint`, duplicate email/SKU/code, FK `RESTRICT`, `CheckConstraint`, paid-invoice trigger immutability, invalid state transitions (`409`), audit idempotency, cross-user `403` |
| **SIT (System Integration)** | `test_sit_billing_to_audit.py`, `test_agents.py`, `test_db_viewer.py` | Catalog → `IB Sales Agent` quote → Subscription → Invoice → RBAC isolation → Audit scan/resolve → Paid trigger |
| **Legacy API Route Suite** | Pin `httpx==0.27.2` then run `pytest` | Full `TestClient` suite (`test_auth.py`, `test_invoices.py`, `test_payments.py`, `test_products.py`, etc.) |
| **Frontend Build** | `Push-Location frontend; npm.cmd run build; Pop-Location` | Production bundle + JSX compilation |
| **Live Voice Smoke (Demo)** | `/ib-agent` with **Text only** first (`0` TTS credits), then 1 short audio turn | Keep Cartesia usage `< 100` chars per smoke check (`20,000 chars/mo` free tier) |

Run the core suite:

```powershell
backend\.venv\Scripts\pytest.exe backend/tests/test_agents.py backend/tests/test_voice_router.py backend/tests/test_db_viewer.py backend/tests/test_voice_adapters_and_quote.py backend/tests/test_audit_rules_unit.py backend/tests/test_sit_billing_to_audit.py backend/tests/test_data_conflicts.py backend/tests/test_tracing_and_logging.py -v
```

---

## 3. All 12 Educational Scenarios (Hands-On Labs)

### Scenario 1 — 3NF Catalog vs. Denormalized Invoice Snapshots
- **Concept:** Normalization (`Product → Plan → ProductVariant`) vs. historical pricing snapshots on `InvoiceLine`.
- **Action:** Log in as **Admin** → `/audit` → **DB Viewer** → inspect `products`, `plans`, `product_variants`, and `invoice_lines`.
- **Expected:** `Plan` holds cadence (`monthly`/`yearly`), `ProductVariant` holds regional `price_delta` (`IN`/`US`/`EU`), and `InvoiceLine` stores frozen unit price/tax snapshot.
- **Study Question:** *Why must `InvoiceLine` copy `unit_price` instead of joining `Product.sales_price` at render time?*

### Scenario 2 — Deterministic AI Quoting (No LLM Math)
- **Concept:** Tool-grounded AI (`Decimal` Python math) + spoken-vs-visual split (`spoken_reply` ≤ 160 chars).
- **Action:** Log in as **Customer A** → `/ib-agent` (**Text only**) → send `"Quote IB Billing Core yearly US discount SAVE20"`.
- **Expected:** Tool badge shows `calculate_quote`; exact total `₹9,666.56` (`(9990 + 250) − 20% + 18% GST`).
- **Study Question:** *Why should an LLM never compute taxes or discounts directly?*

### Scenario 3 — RBAC & Cross-User Isolation (IDOR Defense)
- **Concept:** Server-side scoping & secret exclusion.
- **Action:** Compare **Customer A** (`SUB-DEMO-ACTIVE`), **Customer B** (`SUB-DEMO-C2`), **Staff** (`/audit` flags only, no DB Viewer), and **Admin** (`/audit` + DB Viewer `users` table without `hashed_password`).
- **Stress Test:** `test_conflict_audit_idempotency_and_cross_user_403` verifies `403 Forbidden` when Customer B opens Customer A's `AgentSession`.

### Scenario 4 — Maker-Checker Billing Audit (All 5 Rules Live)
- **Concept:** Automated anomaly detection + idempotent flagging + human verification.
- **Action:** Log in as **Staff** → `/audit` → click **Run Audit Scan**.
- **Expected:** **5 distinct open flags** appear:
  1. `EXPIRED_DISCOUNT_ACTIVE` (`EXPIRED15`, medium)
  2. `DISCOUNT_LIMIT_EXCEEDED` (`OVERUSE30`, critical)
  3. `EXPIRED_SUBSCRIPTION_ACTIVE` (`SUB-DEMO-NONRENEW`, high)
  4. `OVERDUE_UNPAID_INVOICE` (invoice `2026-10`, high)
  5. `INVOICE_TOTAL_MISMATCH` (invoice `2026-11`: `1000 + 180 != 1100`, critical)
- **Idempotency Check:** Click **Run Audit Scan** again → `0` new flags created.

### Scenario 5 — State Machines vs. `CheckConstraint`
- **Concept:** Valid transitions (`409 Conflict`) vs. static row invariants.
- **Stress Test:** `test_conflict_invalid_state_transitions_raise_409` (`active → draft`, `paid → draft`) and `test_conflict_check_constraints_reject_bad_rows` (`percent > 100`, `billing_period='century'`).

### Scenario 6 — Double-Billing Guard (Composite UniqueConstraint)
- **Concept:** Idempotent billing keys (`subscription_id`, `billing_period_key`).
- **Stress Test:** `test_conflict_double_billing_unique_period_key`.

### Scenario 7 — Database Kernel Immutability (Triggers)
- **Concept:** Defense-in-depth at the DB engine layer.
- **Data:** Paid invoice `2026-09` on `SUB-DEMO-ACTIVE`.
- **Stress Test:** `test_conflict_paid_invoice_update_and_delete_blocked_by_trigger` proves raw SQL `UPDATE`/`DELETE` is aborted.

### Scenario 8 — Referential Integrity (`RESTRICT` vs. `CASCADE`)
- **Concept:** Preventing orphan billing history.
- **Stress Test:** `test_conflict_fk_restrict_blocks_referenced_delete`.

### Scenario 9 — Discount Race Conditions & Row Locking
- **Concept:** `SELECT ... FOR UPDATE` (`get_and_lock_discount_rule`) and expiry/limit enforcement.
- **Stress Test:** `test_conflict_discount_expired_and_over_limit` + `OVERUSE30` audit flag.

### Scenario 10 — In-Memory JWT Auth & WebSocket Guard
- **Concept:** Zero `localStorage` tokens, `httpOnly` refresh cookie, WS `?token=` close code `1008`.
- **Stress Test:** `test_ws_agent_rejects_bad_jwt_with_1008` + DevTools Application tab inspection.

### Scenario 11 — 2-Option Voice Failover & Circuit Breaker
- **Concept:** Per-layer resilience (`deepgram → sarvam`, `gemini → local-tools`, `cartesia → sarvam`) with 60s cooldown.
- **Action:** Check `GET /api/voice/status` and run `test_voice_router.py` + `test_voice_adapters_and_quote.py`.

### Scenario 12 — Distributed Tracing & Verbose Logging
- **Concept:** Request correlation IDs (`X-Trace-ID`), `ContextVar` propagation, timed spans, and secret redaction.
- **Action:** Send any request with header `X-Trace-ID: demo-001` (or set `LOG_LEVEL=DEBUG`, `VERBOSE_TRACING=true`) and inspect backend logs for `[trace=demo-001]` and `SPAN END ... duration_ms=...`.
