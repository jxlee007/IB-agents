# IB Audit Agent — 2-Hour Lego Brick Study Plan

**Method:** User Story → Atomic Brick (`needs` plug → `gives` stud) → Snap Order → Stress-Test ("what breaks if…?") → Code Zoom → Own-Words Answer.

---

## Technical Concepts Checklist

- [x] **Architecture:** Layered (`Routes → Schemas → Services → Models`)
- [x] **API Contract:** Uniform `{ success, data, error, message }` envelope (`main.py`, `api.js`)
- [x] **DI & AuthZ:** FastAPI `Depends(get_db)`, `get_current_user`, `require_roles` (RBAC)
- [x] **Lifespan:** Startup table creation + background `APScheduler` start/stop
- [x] **Auth Flow:** In-memory JWT access token + `httpOnly` refresh cookie + `bcrypt`
- [ ] **3NF Modeling:** Split `products` / `plans` / `product_variants` / `*_lines` tables *(in progress)*
- [x] **Referential Integrity:** `RESTRICT` vs `CASCADE` vs `SET NULL` on foreign keys
- [x] **DB Constraints:** `CheckConstraint` for enums/positive values + `IDMixin` / `TimestampMixin`
- [x] **ORM Loading:** `lazy="joined"` vs `selectin` vs `select`
- [x] **State Machine:** `STATUS_TRANSITIONS` dict enforcing legal lifecycle jumps (`409`)
- [x] **Concurrency & Triggers:** Row locking (`get_and_lock_discount_rule`) + paid-invoice DB trigger (`database.py`)
- [x] **Extras:** ReportLab PDF generation, email service, `pytest`

---

## System Design Questions (Must Answer in Own Words)

- [ ] 1. Why split `Product`, `Plan`, and `ProductVariant` (3NF) instead of one table?
- [x] 2. Why `RESTRICT` on `subscriptions.plan_id` vs `CASCADE` on `subscription_lines.subscription_id`?
- [x] 3. Why enforce `STATUS_TRANSITIONS` (`409`) in code **and** `CheckConstraint` in the DB?
- [x] 4. Why in-memory JWT + `httpOnly` cookie instead of `localStorage`?
- [x] 5. Why lock discount rows during checkout (`get_and_lock_discount_rule`)?
- [x] 6. How do you prevent `APScheduler` from double-billing on restart or multi-instance scale?
- [x] 7. Trade-off: paid-invoice DB trigger vs doing it in Python (`payment_service.py`)?
- [x] 8. Why enforce RBAC on the backend if the UI already hides the buttons?

---

## Master Lego Brick Map (Verified So Far)

- `[User]` → **gives:** `user_id`, `role`
- `[Product]` → **gives:** `product_id`
- `[ProductVariant]` — **needs:** `product_id` → **gives:** `sku`, `price_delta`
- `[Plan]` — **needs:** `product_id` → **gives:** `plan_id`, `price`, `billing_period`
- `[QuotationTemplate]` — **needs:** optional `plan_id` → **gives:** `template_id`, `validity_days`
- `[QuotationTemplateLine]` — **needs:** `template_id` + `product_id` → **gives:** `qty`, `unit_price`, `tax_rate`
- `[Subscription]` — **needs:** `customer_id` + `plan_id` → **gives:** `subscription_id`, `number`, `status`
- `[SubscriptionLine]` — **needs:** `subscription_id` + `product_id` (+ optional `variant_id`) → **gives:** `qty`, `unit_price`, `tax_rate`, `amount`

---

## Needs More Practice (Notes)

> **Flagged question (State Machine vs DB Constraint):**
> *"If someone runs a raw SQL `UPDATE subscriptions SET status = 'banana'`, which brick catches it? What if they set `closed → active`?"*

> **Flagged concept (3NF / Normalize vs Denormalize Snapshot):**
> *"Understand the trade-off in practice: live facts (`User.email`, `Product.name`, `Plan.price`) → normalize (link by ID, 1 source of truth); historical money (`SubscriptionLine.unit_price`, `invoice_lines.unit_price`) → snapshot/copy on purpose so later price edits don't rewrite past bills. Check: should `invoice_lines` link to `plan.price` or copy `unit_price` — and why?"*

---

## 10 Fill-in-the-Blank Practice Drills (This Codebase)

1. Raw SQL `UPDATE subscriptions SET status = 'banana'` is caught by the DB **`___________`** (`ck_subscription_status`), not Python.
2. A raw SQL `UPDATE subscriptions SET status = 'active'` on a `closed` row bypasses Python's **`___________`** dict (it only checks the allowed word list).
3. In `subscription.py`, an illegal API jump like `draft → active` should return HTTP **`___________`**.
4. `subscriptions.plan_id` uses `ondelete="___________"` so deleting a used plan is blocked to protect billing history.
5. `subscription_lines.subscription_id` uses `ondelete="___________"` so line items vanish if their parent subscription is deleted.
6. `subscription_lines.variant_id` uses `ondelete="___________"` so retiring an optional variant keeps the billed line item intact.
7. In `discount_service.py`, `.with_for_update()` translates to Postgres `SELECT ... FOR ___________` so two concurrent checkouts can't exceed `usage_limit`.
8. In `database.py`, the `protect_paid_invoices` trigger runs `BEFORE ___________ OR ___________ ON invoices` and blocks edits when `OLD.status = 'paid'`.
9. In `api.js`, the JWT access token is stored in **`___________`** (RAM) while the refresh token uses an **`___________`** cookie (never `localStorage`).
10. On `POST /products`, `ProductsPage.jsx` hides the button for non-`admin` users, while `products.py` enforces `require_roles("___________", "___________")`.


---

## Cheat Notes & Practice Queue

### `ondelete` Mental Shortcut *(needs more practice)*
- Used in history / money / contracts? → **`RESTRICT`**
- Pure child piece with no life alone? → **`CASCADE`**
- Optional tag you can safely unplug? → **`SET NULL`**

