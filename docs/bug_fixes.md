# Bug Fixes Log

Complete list of bugs found and resolved across the voice pipeline, LLM/agent tools, security audit, frontend UI/UX, and test suite.

---

### Voice, Audio & Streaming Pipeline
1. **Sarvam TTS `400 Bad Request` (`bulbul:v2` deprecated):** Updated model to **`bulbul:v3`** in [adapters.py](file:///a:/SAAS/IB-audit-agent/backend/app/services/voice/adapters.py) (verified valid `105 KB` `RIFF` WAV).
2. **Cartesia TTS `400 Bad Request` (`sonic-2` sunsetted):** Updated `model_id` to **`sonic-latest`** in [adapters.py](file:///a:/SAAS/IB-audit-agent/backend/app/services/voice/adapters.py) (verified valid `RIFF` WAV).
3. **Cartesia silent playback (broken streaming WAV header):** Cartesia `/tts/bytes` returned `0xFFFFFFFF` placeholder sizes in `RIFF`/`data` chunks, causing browsers to play `0s`. Patched both chunk sizes before base64 encoding.
4. **Silent browser autoplay block on TTS:** Replaced async `new Audio().play()` with decoding/playback through the click-unlocked **`AudioContext`** (`audioCtxRef.current`), plus visible toast warnings on failure.
5. **WebSocket `ConnectionClosedOK` ASGI crash:** Guarded `websocket.send_json` / `send_bytes` when a client disconnects mid-turn.
6. **15-min JWT expiry breaking `/ws/agent` & stacked auth toasts:** Added silent `await restoreSession()` before opening `/ws/agent`, waited for `auth_ok` before activating the mic or showing live status, and deduplicated auth errors with `toastId: 'ws-auth-error'`.
7. **Every WS reconnect creating a new session:** Stopped hardcoding `session_id = None` per socket — frontend sends `session_id` on every WS frame and backend reuses it until **New session** is clicked.
8. **Blind 4-second `MediaRecorder` slicing (no silence detection):** Replaced first with Web Audio VAD (`500ms` cutoff), then upgraded to continuous **Deepgram Nova-3 WS streaming** (`linear16` @ `16kHz`, interim results, server-side endpointing) and **Cartesia WS raw PCM16 streaming** (`24kHz`, gapless Web Audio queue, `ttfb=407ms`).
9. **Fresh `httpx.AsyncClient` & blocking sync DB/LLM inside WS loop:** Reused a shared keep-alive `httpx.AsyncClient` (closed in lifespan) and offloaded `chat_with_agent()` to `asyncio.to_thread()` with a thread-safe per-turn `SessionLocal()`.
10. **Turn 2 voice freeze (`NET0001` / `1011` + blocked `_read_loop()`):**
    - Spawned `_run_turn()` via `asyncio.create_task()` in `_on_final()` so Deepgram's `_read_loop()` never blocks during LLM/TTS calls.
    - Added a 4.5s `{"type": "KeepAlive"}` loop inside `DeepgramStreamClient`.
    - Stopped triggering 60s outage cooldowns on `1011` / `NET0001` idle timeouts (transparently reconnects on next chunk).
    - Emitted a visible WS error instead of silently dropping audio when STT is unavailable.

### LLM, Agent Tools & Security
11. **`POST /api/agent/chat` HTTP 500 (`InFailedSqlTransaction`):** Removed `FOR UPDATE` from `lazy="joined"` outer-join query in `tool_validate_discount()`, added `db.rollback()`, and tightened word-boundary regex for `list_invoices`.
12. **`trace_id: "-"` lost on 500 JSON responses:** Stored `request.state.trace_id` in `trace_middleware`.
13. **Gemini 62s stall & Pydantic `ThinkingConfig` crash:** Cached `_genai_client`, disabled AFC, forced JSON output, and removed incompatible `ThinkingConfig(thinking_budget=0)` that caused every turn to silently fall back to `local-tools`.
14. **Truncated JSON & internal thought leaks into chat UI:** Raised `max_output_tokens` to `2048`, filtered out `part.thought == True` parts, and blocked raw broken JSON / thought text from ever rendering in the chat bubble.
15. **Spoken vs. visual mismatch:** Updated `_try_gemini_reply()` so whatever the agent speaks aloud always appears in the UI transcript (never dropped for a generic fallback when `visual` is empty).
16. **Interactive Brokers hallucination:** Updated `SYSTEM_PROMPT` to explicitly define **IB Agents** as an *Invoice & Billing SaaS platform (NOT stock trading / NOT Interactive Brokers)*.
17. **Raw backticks rendering in chat bubble:** Removed literal backticks from the fallback message (`(IN / US / EU)`).
18. **Multi-turn discovery dropping follow-up questions:** Added a zero-token **4-slot guided sales state machine** (`goal`, `region`, `period`, `seats` → auto-quote) with headline-only TTS (`<=130 chars`).
19. **10 security audit findings remediated:** `validate_security_settings()`, mandatory `tv` + `is_active=="Y"` JWT checks, sliding-window rate limits, `X-Trace-ID` + security headers, restricted CORS, `ProductCatalogRead` hiding `cost_price`/`notes` from customers, redacted reset tokens, `Origin` check + first-frame auth + 2 MB audio cap on `/ws/agent`, and generic tool error messages.

### Frontend UI, UX & Consistency
20. **Stuck 3-dot typing indicator & wrong STT ordering:** Added separate `transcribing` (right-aligned `YOU` dots / live interim text) vs. `sending` (left-aligned agent dots shown *only after* transcript arrives), and reset both on Stop / New session / Error.
21. **Duplicate `New session` divider vs. `History` modal flows:** Removed inline horizontal dividers so **New session** cleanly clears the chat and moves the previous session into the read-only **History** modal.
22. **Unnecessary toast notifications:** Removed toasts for **New session**, **Voice start**, and **Voice end**.
23. **Customer UI showing Operations Dashboard skeleton:** Added route-matched skeletons for every page via `RouteAwareSkeleton`.
24. **Customer UI inconsistencies & mobile clipping:** Fixed `md:h-screen md:overflow-hidden`, `My Subscriptions` / `My Invoices` headings, `Actions` column headers, `1px` soft borders, missing mobile `View Resolution Note` button, `Pay Invoice` restricted to Customer Preview modal, and footer removal (`calc(100vh-4rem)` across pages).
25. **Quick-prompt chip wrapping & `↓` button overlap:** Shortened chip label to **`Quote SAVE20`** while keeping the full prompt sent on click.
26. **Legacy UI bugs & typos fixed earlier:** `ProductsPage.jsx` JSX parse error, `resetPlanForm()` `setNewBillingPeriod` typo, `"Per Dai"` → `"Per Day"`, open-tab 401 expiry (added silent refresh interceptor in `api.js`), top-left logo overlapping `/subscriptions`, and `Audit` resolution reason modal + timestamp backfill.

### Testing & Compatibility
27. **`TestClient` incompatibility (`httpx==0.28.1` + `fastapi==0.104.1`):** Pinned `httpx==0.27.2` in `backend\.venv`.
28. **Legacy test failures after security/WS hardening:** Added `"tv"` claim and `reset_rate_limits()` in `conftest.py`, updated `test_pdf.py` branding to **`IB Agents`**, fixed `test_data_conflicts.py` imports, and updated `test_voice_adapters_and_quote.py` for instant `transcript` frame + per-turn DB session close.
