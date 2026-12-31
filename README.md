# Invoice Billing — Subscription ERP, Sales Agent & Audit Platform

![FastAPI](https://img.shields.io/badge/FastAPI-0.104-009688?style=flat-square&logo=fastapi&logoColor=white)
![React](https://img.shields.io/badge/React-19-2f4539?style=flat-square&logo=react&logoColor=white)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-SQLAlchemy_2-336791?style=flat-square&logo=postgresql&logoColor=white)
![TailwindCSS](https://img.shields.io/badge/Tailwind_CSS-3.4-b35f3b?style=flat-square&logo=tailwindcss&logoColor=white)
![Vite](https://img.shields.io/badge/Vite-8-646CFF?style=flat-square&logo=vite&logoColor=white)

A full-stack **Invoice & Billing (`IB`) Subscription ERP** *(not investment banking)* — extended with an **RBAC-scoped `IB Sales Agent`** (text, live DB tools, and streaming voice fallback) and a deterministic **Maker–Checker `Audit Agent`**.

> **One-line architecture:** `React 19 (Vite) → FastAPI (Routes → Schemas → Services → Models) → PostgreSQL`, with a streaming `/ws/agent` voice bridge and an advisory-locked billing/audit worker.

---

## Key Features

- **Subscription & Billing ERP:** 3NF catalog (`products`, `plans`, `product_variants`, `quotation_templates`), strict lifecycle state machines (`STATUS_TRANSITIONS`, `INVOICE_STATUS_TRANSITIONS` with `409 Conflict` guards), double-billing prevention (`UNIQUE(subscription_id, billing_period_key)`), row-level discount locking (`SELECT ... FOR UPDATE`), paid-invoice immutability trigger (`protect_paid_invoices`), ReportLab PDF generation, and `APScheduler` recurring billing.
- **`IB Sales Agent` (Customer-facing):** Persisted conversation sessions (`agent_sessions`, `agent_messages`) backed by RBAC-scoped tools (`list_catalog`, `list_subscriptions`, `list_invoices`, `validate_discount`). Uses Gemini Flash when `GOOGLE_API_KEY` is configured and gracefully falls back to verified local tool responses (`local-tools`) when unset.
- **2-Option Per-Layer Voice Fallback Router:** Independent `LayerRouter` with 60s circuit-breaker cooldown (`VOICE_COOLDOWN_SECONDS`) exposing `GET /api/voice/status` and `WS /ws/agent` (JWT access-token auth):
  - **STT:** `Deepgram` (Nova-3) → `Sarvam` (`saarika:v2.5`)
  - **LLM:** `Gemini Flash` → `local-tools`
  - **TTS:** `Cartesia` (`sonic-latest`) → `Sarvam` (`bulbul:v3`)
- **Maker–Checker `Audit Agent` (`admin` & `staff`):** Deterministic, idempotent integrity scans (`OVERDUE_UNPAID_INVOICE`, `INVOICE_TOTAL_MISMATCH`, `DISCOUNT_LIMIT_EXCEEDED`, `EXPIRED_DISCOUNT_ACTIVE`, `EXPIRED_SUBSCRIPTION_ACTIVE`) hooked into `APScheduler` and manageable via `/audit` (`Audit Flags` tab).
- **Admin-Only Read-Only DB Viewer:** Built into `/audit` as a grouped `Audit Flags | DB Viewer` switch using an explicit table whitelist that excludes sensitive tables and columns (`password_reset_tokens`, `hashed_password`).
- **Dual CSS-Variable Theme:** Toggle seamlessly between a warm forest/sage/terracotta light theme on `#FFFFFF` and an **AMOLED `#000000`** dark mirror (`Source Serif 4` + `Inter`).
- **Secure Auth:** Short-lived in-memory JWT access tokens (zero `localStorage` tokens) + `httpOnly` refresh cookie session hydration + `bcrypt` password hashing + strict frontend & backend RBAC.

---

## Role-Based Access Matrix

| Role | Default Landing | Accessible Views |
|---|---|---|
| **Admin** | `/` (Operations Dashboard) | Dashboard, Products & Plans, Subscriptions, Invoices, Payments, **Audit Flags**, **DB Viewer** (read-only) |
| **Staff** | `/` (Operations Dashboard) | Dashboard, Products & Plans (read/API write), Subscriptions, Invoices, Payments, **Audit Flags** |
| **Customer** | `/ib-agent` (`IB Sales Agent`) | **IB Sales Agent**, **My Subscriptions** (cancel request), **My Invoices** (demo pay + inline preview) |

---

## Architecture

```mermaid
flowchart LR
    UI["React 19 + Vite UI<br/>Light #FFF / AMOLED #000"] -->|"/api/* (JWT + httpOnly Cookie)"| API["FastAPI Backend<br/>Routes → Schemas → Services → Models"]
    UI -->|"/ws/agent (Voice Ready)"| Voice["2-Option LayerRouter<br/>STT · LLM · TTS"]
    API --> Services["Billing & Catalog Services"]
    API --> Agent["IB Sales Agent<br/>Gemini / local-tools"]
    API --> Audit["Audit Agent<br/>Deterministic Checks"]
    Voice --> Agent
    Sched["APScheduler<br/>(ENABLE_SCHEDULER)"] --> Services
    Sched --> Audit
    Services --> DB[("PostgreSQL")]
    Agent --> DB
    Audit --> DB
    Agent -.->|"Optional traces"| LF["Langfuse"]
```

---

## Base Software Feature Flow Videos (`.webm`)

Subtitle-free walkthroughs of the core base software, recorded at `1280×720` VP9 via Playwright (`scripts/record_flows.py`).

| Video | Role / Scope | Flow Covered |
|---|---|---|
| [01_auth_flow.webm](docs/videos/01_auth_flow.webm) | **Public / Auth** | Login page, Forgot Password modal, Register page with live password policy checks & role selector |
| [02_admin_flow.webm](docs/videos/02_admin_flow.webm) | **Admin** (`admin@ibauditagent.com`) | Dashboard KPIs, Products & Plans, Subscriptions, Invoices (overdue + generate), Payments Log, Theme toggle |
| [03_staff_flow.webm](docs/videos/03_staff_flow.webm) | **Staff** (`staff@ibauditagent.com`) | Dashboard, Products (view-only), Subscriptions, Invoices (overdue filter), Payments Log |
| [04_customer_flow.webm](docs/videos/04_customer_flow.webm) | **Customer** (`customer@ibauditagent.com`) | My Subscriptions, My Invoices (+ preview modal), RBAC redirect check from `/payments` |

> **Re-record anytime** (with backend on `8000` and frontend on `5173`):
> ```bat
> backend\.venv\Scripts\python.exe scripts\record_flows.py
> ```

---

## Project Structure

```text
IB-audit-agent/
├── backend/
│   ├── app/
│   │   ├── core/          # config.py, database.py (triggers), security.py
│   │   ├── models/        # 3NF SQLAlchemy models (product, plan, variant, subscription,
│   │   │                  # invoice, payment, discount, quotation_template, user, agent, audit)
│   │   ├── schemas/       # Pydantic v2 request/response envelopes
│   │   ├── routes/        # FastAPI routers (REST + /ws/agent)
│   │   ├── services/      # Billing logic, scheduler, PDF, email, agent, audit
│   │   │   └── voice/     # Per-layer fallback router & STT/TTS adapters
│   │   └── main.py        # App entrypoint, CORS, exception handlers, lifespan
│   ├── tests/             # pytest suite (agents, audit, DB viewer, voice router, ERP)
│   ├── .env.example
│   └── requirements.txt
├── frontend/
│   ├── src/
│   │   ├── components/    # Navbar, AlertBanner
│   │   ├── pages/         # Dashboard, Products, Subscriptions, Invoices, Payments,
│   │   │                  # IBAgentPage, AuditFlagsPage (+ DB Viewer), Login, Register
│   │   ├── services/      # api.js (in-memory JWT + cookie refresh), notify.js
│   │   ├── utils/         # theme.js (Light / AMOLED Dark toggle)
│   │   └── index.css      # Unified CSS-variable design tokens
│   └── package.json
├── docs/                  # Study notes, recordings & architecture docs
└── start.bat              # One-click local stack launcher (Windows)
```

---

## Quick Start (Local Development)

### 1. Environment Variables
Copy `backend/.env.example` to `backend/.env` and configure:

```env
DATABASE_URL=postgresql://postgres:postgres@localhost:5432/oh_db
SECRET_KEY=replace-with-strong-random-secret
ENABLE_SCHEDULER=False

# Optional AI & Observability (IB Sales Agent works locally in fallback mode without these)
GOOGLE_API_KEY=
GEMINI_MODEL=gemini-2.5-flash
LANGFUSE_PUBLIC_KEY=
LANGFUSE_SECRET_KEY=
LANGFUSE_HOST=https://cloud.langfuse.com

# Optional Voice Fallback Keys (2 providers per layer)
DEEPGRAM_API_KEY=
CARTESIA_API_KEY=
SARVAM_API_KEY=
VOICE_COOLDOWN_SECONDS=60
```

### 2. Run Locally
- **One-click (Windows):** run `start.bat`
- **Or manually:**
  ```powershell
  # Backend (http://127.0.0.1:8000 | Docs: /docs)
  backend\.venv\Scripts\python.exe -m uvicorn backend.app.main:app --reload --host 127.0.0.1 --port 8000

  # Frontend (http://localhost:5173)
  Set-Location frontend; npm.cmd install; npm.cmd run dev
  ```

### 3. Tests & Checks
```powershell
# Frontend production build & lint
Set-Location frontend; npm.cmd run build; npm.cmd run lint

# Backend agent, audit, DB viewer & voice router unit tests
backend\.venv\Scripts\pytest.exe backend\tests\test_agents.py backend\tests\test_db_viewer.py backend\tests\test_voice_router.py -v
```
*(Note: for legacy `TestClient` tests with `fastapi==0.104.1`, pin `httpx==0.27.2`.)*

---

## Deployment Summary

- **Frontend (`frontend/`):** **Vercel** (static React/Vite build) with `/api/*` rewrite to the backend so `httpOnly` `SameSite=Lax` cookies remain same-origin.
- **Backend (`backend/`):** **Render Web Service** (or Railway / Fly.io for always-on WebSockets) running `uvicorn backend.app.main:app --host 0.0.0.0 --port $PORT`.
- **Database:** **Render Postgres** or **Neon Serverless Postgres** with `ENABLE_SCHEDULER=True` on a single instance only.
- **Required Prod Env Vars:** `DEBUG=False`, strong `SECRET_KEY` (≥ 32 chars), `DATABASE_URL`, `COOKIE_SECURE=True`, `CORS_ORIGINS`, `AUTO_CREATE_TABLES=False` (use Alembic).

---

## Open Design Question

**Hybrid deterministic + LLM slot extraction vs. full tool-calling:** Right now, `IB Sales Agent` runs zero-token regex slot extraction first (`goal`, `period`, `seats`, with `region` pre-seeded from `user.region`) and falls back to a tiny structured Gemini call only on a miss. This keeps free-tier latency and TTS/LLM token costs low while guaranteeing exact DB math — *the open question is at what product/intent complexity switching to native multi-step tool-calling (with a Redis-backed `RateLimitBackend` for multi-instance scale) becomes cleaner than maintaining regex guards.*

---

## License

See [LICENSE](LICENSE).
