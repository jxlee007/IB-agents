"""IB Agent service — Gemini tool-calling loop with sliding window, spoken split, and deterministic fallback."""
import json
import logging
import re
from typing import Optional
from fastapi import HTTPException, status
from sqlalchemy.orm import Session

from backend.app.core.config import settings
from backend.app.core.tracing import current_trace_id, trace_span
from backend.app.models.agent import AgentMessage, AgentSession
from backend.app.models.user import User
from backend.app.services.agent_tools import (
    tool_calculate_quote,
    tool_create_draft_subscription,
    tool_list_catalog,
    tool_list_invoices,
    tool_list_subscriptions,
    tool_validate_discount,
)

logger = logging.getLogger(__name__)
_genai_client = None
_langfuse_client = None

MAX_HISTORY_TURNS = 8
MAX_SPOKEN_CHARS = 160

SYSTEM_PROMPT = (
    "You are IB Sales Agent for IB Agents, an Invoice & Billing SaaS platform (NOT stock trading / NOT Interactive Brokers). "
    "Be warm, brief, and consultative.\n"
    "Flow: 1) If goal, seats, or period are unclear, ask 1-2 short questions before pitching. "
    "2) When multiple plans match, pitch only 1-2 best fits (keep full lists in visual only). "
    "3) Use quote tool totals verbatim; never invent prices. End with one next step.\n"
    'Return JSON only: {"spoken":"Headline only, 1-2 plain sentences, <=130 chars—NEVER read lists aloud; state count/region and refer to screen","visual":"must include what you say in spoken plus brief scannable markdown details"}.'
)


def create_session(user: User, db: Session, title: str = "New IB Agent Session", channel: str = "text") -> AgentSession:
    session = AgentSession(user_id=user.id, title=title, channel=channel, status="active")
    db.add(session)
    db.commit()
    db.refresh(session)
    return session


def list_sessions(user: User, db: Session) -> list[AgentSession]:
    q = db.query(AgentSession).filter(AgentSession.user_id == user.id)
    return q.order_by(AgentSession.updated_at.desc()).limit(30).all()


def get_session_for_user(session_id: int, user: User, db: Session) -> AgentSession:
    session = db.query(AgentSession).filter(AgentSession.id == session_id).first()
    if not session:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Agent session not found.")
    if session.user_id != user.id and user.role not in ("admin", "staff"):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Not allowed to access this session.")
    return session


def _extract_region(low: str) -> Optional[str]:
    if re.search(r"\b(india|ap-south|in)\b", low):
        return "IN"
    if re.search(r"\b(us|usa|united states|us-east)\b", low):
        return "US"
    if re.search(r"\b(eu|europe|eu-central|gdpr)\b", low):
        return "EU"
    return None


def _extract_period(low: str) -> Optional[str]:
    if any(w in low for w in ("yearly", "annual", "annually", "year")):
        return "yearly"
    if any(w in low for w in ("monthly", "month")):
        return "monthly"
    return None


def _currency_symbol(region: Optional[str]) -> str:
    """Return display currency symbol for the customer's selected region."""
    return {"US": "$", "EU": "€", "IN": "₹"}.get((region or "").upper(), "₹")


def _extract_product_hint(low: str) -> Optional[str]:
    hints = [
        "whatsapp invoice bot",
        "whatsapp invoice",
        "whatsapp",
        "white-label pdf",
        "sms alert",
        "sso / saml",
        "sso",
        "saml",
        "dedicated ip",
        "priority sla",
        "erp connector",
        "payroll sync",
        "migration engineering",
        "extra 100gb",
        "archive",
        "billing core",
        "revenue analytics",
        "audit shield",
        "usage metering",
        "enterprise sync",
        "business suite",
        "analytics pro",
        "audit",
        "analytics",
        "metering",
        "billing",
        "belling",
        "enterprise",
    ]
    for h in hints:
        if h in low:
            return "billing" if h == "belling" else h
    return None


def _make_spoken_summary(text: str, fallback: str = "Here are the latest details on your screen.") -> str:
    """Distill markdown/multi-line text into 1-2 short voice-friendly sentences."""
    clean = re.sub(r"[*_`#>-]+", " ", text)
    clean = re.sub(r"\s+", " ", clean).strip()
    if not clean:
        return fallback
    sentences = re.split(r"(?<=[.!?])\s+", clean)
    spoken = " ".join(sentences[:2]).strip()
    if len(spoken) > MAX_SPOKEN_CHARS:
        spoken = spoken[: MAX_SPOKEN_CHARS - 1].rsplit(" ", 1)[0].rstrip(",;:") + "."
    return spoken or fallback


def _build_sliding_window(session_id: int, db: Session, limit: int = MAX_HISTORY_TURNS) -> list[dict[str, str]]:
    """Return only the last `limit` user/assistant messages for low-token LLM calls."""
    rows = (
        db.query(AgentMessage)
        .filter(
            AgentMessage.session_id == session_id,
            AgentMessage.role.in_(("user", "assistant")),
        )
        .order_by(AgentMessage.id.desc())
        .limit(limit)
        .all()
    )
    rows.reverse()
    return [{"role": r.role, "content": r.content[:400]} for r in rows]


_NUMBER_WORDS = {
    "one": 1, "two": 2, "three": 3, "four": 4, "five": 5,
    "six": 6, "seven": 7, "eight": 8, "nine": 9, "ten": 10,
    "eleven": 11, "twelve": 12, "thirteen": 13, "fourteen": 14, "fifteen": 15,
    "sixteen": 16, "seventeen": 17, "eighteen": 18, "nineteen": 19,
    "twenty": 20, "thirty": 30, "forty": 40, "fifty": 50,
    "sixty": 60, "seventy": 70, "eighty": 80, "ninety": 90, "hundred": 100,
}


def _extract_seats(low: str, expect_seats: bool = False) -> Optional[int]:
    m = re.search(r"\b(\d{1,3})\s*(?:seat|seats|user|users|unit|units|member|members|people|qty)\b", low)
    if m and int(m.group(1)) > 0:
        return int(m.group(1))
    # Word-number + seat keyword (e.g. "two seats", "five users")
    word_pat = "|".join(_NUMBER_WORDS.keys())
    wm = re.search(rf"\b({word_pat})\s*(?:seat|seats|user|users|unit|units|member|members|people|qty)\b", low)
    if wm:
        return _NUMBER_WORDS[wm.group(1)]
    # Natural spoken lead-ins (e.g. "around three", "I said three", "about 5", "make it ten")
    lead_pat = r"(?:around|about|roughly|maybe|probably|just|only|like|say|said|need|want|make it|we have|team of|group of|for|get|is|be)"
    lm = re.search(rf"\b{lead_pat}\s+(?:around|about|roughly|like)?\s*(\d{{1,3}}|{word_pat})\b", low)
    if lm:
        raw = lm.group(1)
        val = int(raw) if raw.isdigit() else _NUMBER_WORDS.get(raw, 0)
        if val > 0:
            return val
    # Common spoken phrases
    if re.search(r"\b(?:a\s+)?couple\b", low) and expect_seats:
        return 2
    if re.search(r"\b(?:a\s+)?few\b", low) and expect_seats:
        return 3
    # Bare digit or bare word-number answer (handles trailing punctuation from STT like "Two.")
    cleaned = re.sub(r"[^a-z0-9]", "", low)
    if re.fullmatch(r"\d{1,3}", cleaned):
        val = int(cleaned)
        if val > 0:
            return val
    if cleaned in _NUMBER_WORDS:
        return _NUMBER_WORDS[cleaned]
    # When the agent specifically just asked for seats, accept any standalone number/word (e.g. "I think three please")
    if expect_seats:
        dm = re.search(r"\b(\d{1,3})\b", low)
        if dm and int(dm.group(1)) > 0:
            return int(dm.group(1))
        em = re.search(rf"\b({word_pat})\b", low)
        if em:
            return _NUMBER_WORDS[em.group(1)]
    return None


def _extract_sales_slots(
    history: list[dict[str, str]],
    message: str,
    default_region: Optional[str] = None,
) -> dict:
    """Zero-token deterministic slot extractor merging user.region default + past turns + current message."""
    norm_region = (default_region or "").upper()
    slots: dict = {
        "goal": None,
        "region": norm_region if norm_region in ("IN", "US", "EU") else None,
        "period": None,
        "seats": None,
    }
    for h in history:
        if h.get("role") != "user":
            continue
        low = (h.get("content") or "").lower()
        goal = _extract_product_hint(low)
        if goal:
            slots["goal"] = goal
        region = _extract_region(low)
        if region:
            slots["region"] = region
        period = _extract_period(low)
        if period:
            slots["period"] = period
        seats = _extract_seats(low)
        if seats is not None:
            slots["seats"] = seats

    # Current message: if the previous assistant turn asked for seats, relax matching
    last_assistant = next(
        (h.get("content", "").lower() for h in reversed(history) if h.get("role") == "assistant"),
        "",
    )
    expect_seats = "seat" in last_assistant or "how many" in last_assistant
    low = (message or "").lower()
    goal = _extract_product_hint(low)
    if goal:
        slots["goal"] = goal
    region = _extract_region(low)
    if region:
        slots["region"] = region
    period = _extract_period(low)
    if period:
        slots["period"] = period
    seats = _extract_seats(low, expect_seats=expect_seats)
    if seats is not None:
        slots["seats"] = seats
    return slots


def _next_slot_question(slots: dict) -> tuple[Optional[str], str, str]:
    """Return (next_missing_slot, spoken_question, visual_question) for guided discovery."""
    region_label = {"IN": "India", "US": "the US", "EU": "Europe"}.get(slots.get("region"), "")
    prefix = f"Got it — {region_label}. " if region_label else ""
    if not slots.get("goal"):
        return (
            "goal",
            f"{prefix}Which goal matters most: billing, analytics, audit, or metering?",
            "Which goal matters most: **billing**, **analytics**, **audit**, or **metering**?",
        )
    if not slots.get("region"):
        return (
            "region",
            f"Great, {slots['goal']}. Which region are you in: India, US, or EU?",
            "Which region are you in: **India (IN)**, **US**, or **EU**?",
        )
    if not slots.get("period"):
        return (
            "period",
            f"{slots['goal'].title()} for {region_label or slots['region']} — monthly or yearly?",
            "Do you prefer **monthly** or **yearly** billing?",
        )
    if slots.get("seats") is None:
        return (
            "seats",
            "Almost there — roughly how many seats do you need?",
            "Roughly how many **seats** do you need? (Reply with a number, e.g. 5.)",
        )
    return (None, "", "")


def _format_slots_hint(slots: dict, next_slot: Optional[str]) -> str:
    compact = {k: (v if v is not None else "?") for k, v in slots.items()}
    return f"Slots: {json.dumps(compact)} | Ask next: {next_slot or 'READY_TO_QUOTE'}"


def _format_quote_reply(q_res: dict) -> tuple[str, str]:
    sym = _currency_symbol(q_res.get("region"))
    lines = [
        f"Quote for **{q_res['plan_name']}** (qty {q_res['quantity']}{', ' + q_res['region'] if q_res['region'] else ''}):",
        f"- Base price: {sym}{q_res['base_price']:,.2f}",
    ]
    if q_res["price_delta"]:
        lines.append(f"- Region delta ({q_res['variant_sku']}): +{sym}{q_res['price_delta']:,.2f}")
    lines.append(f"- Subtotal: {sym}{q_res['subtotal']:,.2f}")
    if q_res.get("discount_code"):
        lines.append(f"- Discount ({q_res['discount_code']}): −{sym}{q_res['discount_amount']:,.2f}")
    elif q_res.get("discount_note"):
        lines.append(f"- Discount note: {q_res['discount_note']}")
    lines.append(f"- Tax ({q_res['tax_rate']:.0f}%): {sym}{q_res['tax_amount']:,.2f}")
    lines.append(f"- **Total: {sym}{q_res['total']:,.2f}**")
    lines.append("\nHave a promo code like **SAVE20**? Share it, or ask me to **create a draft subscription**.")
    spoken = (
        f"{q_res['plan_name']} for {q_res['quantity']} comes to {sym}{q_res['total']:,.0f} with tax. "
        "Have a promo code, or want me to create a draft subscription?"
    )
    return "\n".join(lines), spoken


def _try_gemini_extract_slot(message: str, missing_slot: str) -> Optional[object]:
    """Layer 2 fallback: ask Gemini to extract one missing slot ONLY when regex misses."""
    if not settings.GOOGLE_API_KEY or not missing_slot:
        return None
    low = (message or "").strip().lower()
    if len(low) < 2 or re.fullmatch(r"(?:hi|hello|hey|thanks|thank you|ok|okay|yo|bye)[!.?]*", low):
        return None

    slot_specs = {
        "seats": 'integer seat count (1-500) or null. Examples: "me and two teammates" -> 3, "half a dozen" -> 6, "a handful" -> 5.',
        "region": 'one of "IN", "US", "EU", or null. Examples: "Berlin" -> "EU", "Mumbai" -> "IN", "New York" -> "US".',
        "period": 'one of "monthly", "yearly", or null. Examples: "once a year" -> "yearly", "every month" -> "monthly".',
        "goal": 'one of "billing", "analytics", "audit", "metering", or null.',
    }
    spec = slot_specs.get(missing_slot)
    if not spec:
        return None

    try:
        from google import genai  # type: ignore
        from google.genai import types  # type: ignore

        global _genai_client
        if _genai_client is None:
            _genai_client = genai.Client(api_key=settings.GOOGLE_API_KEY)

        prompt = (
            f'Extract the "{missing_slot}" slot from the user reply as JSON {{"{missing_slot}": <value>}}.\n'
            f"Allowed value: {spec}\n"
            f'User reply: "{message.strip()[:200]}"\n'
            "Return JSON only. If unclear, return null."
        )
        response = _genai_client.models.generate_content(
            model=settings.GEMINI_MODEL,
            contents=prompt,
            config=types.GenerateContentConfig(
                response_mime_type="application/json",
                temperature=0.0,
                max_output_tokens=64,
                automatic_function_calling=types.AutomaticFunctionCallingConfig(disable=True),
            ),
        )
        raw = (getattr(response, "text", None) or "").strip()
        if not raw:
            return None
        parsed = json.loads(raw)
        val = parsed.get(missing_slot) if isinstance(parsed, dict) else None
        if missing_slot == "seats" and isinstance(val, (int, float)) and not isinstance(val, bool):
            ival = int(val)
            return ival if 1 <= ival <= 500 else None
        if missing_slot == "region" and isinstance(val, str) and val.upper() in ("IN", "US", "EU"):
            return val.upper()
        if missing_slot == "period" and isinstance(val, str) and val.lower() in ("monthly", "yearly"):
            return val.lower()
        if missing_slot == "goal" and isinstance(val, str) and val.lower() in ("billing", "analytics", "audit", "metering"):
            return val.lower()
    except Exception as exc:
        logger.debug("Layer 2 slot extractor skipped: %s", exc)
    return None


def _run_rule_based_tools(
    message: str,
    user: User,
    db: Session,
    history: Optional[list[dict[str, str]]] = None,
) -> tuple[str, str, list[dict], str]:
    """Deterministic local router with 4-slot guided sales discovery."""
    low = message.lower()
    tool_calls: list[dict] = []
    parts: list[str] = []
    spoken_parts: list[str] = []

    slots = _extract_sales_slots(history or [], message, default_region=getattr(user, "region", None))
    next_slot, next_spoken, next_visual = _next_slot_question(slots)
    slots_hint = _format_slots_hint(slots, next_slot)

    region = _extract_region(low) or slots["region"]
    billing_period = _extract_period(low) or slots["period"]
    product_hint = _extract_product_hint(low) or slots["goal"]
    code_match = re.search(r"\b(?:discount|promo|code|coupon)\s+([A-Za-z0-9_-]{3,24})", message, re.IGNORECASE)
    spoken_code_match = re.search(r"\b(save|flat|expired|overuse)[\s-]*(\d{1,4})\b", message, re.IGNORECASE)
    if code_match:
        discount_code = code_match.group(1).upper()
    elif spoken_code_match:
        discount_code = f"{spoken_code_match.group(1).upper()}{spoken_code_match.group(2)}"
    else:
        discount_code = None
    wants_quote = any(k in low for k in ("quote", "total", "estimate", "cost", "how much", "with code", "with promo"))
    wants_catalog = any(k in low for k in ("plan", "product", "catalog", "price", "tier", "compare"))
    # Strict account-lookup regexes so sales phrases like "bill monthly", "WhatsApp Invoice Bot",
    # or "subscribe for" never accidentally dump existing invoices/subscriptions mid-pitch.
    wants_subs = bool(
        re.search(
            r"\b(?:my|show|list|view|check|existing|active|current)\s+(?:sub|subs|subscription|subscriptions)\b",
            low,
        )
    )
    wants_invoices = bool(
        re.search(
            r"\b(?:my|show|list|view|check|unpaid|paid|overdue|due)\s+(?:invoice|invoices|bill|bills)\b|\b(?:overdue|what do i owe|how much do i owe)\b",
            low,
        )
    )
    wants_create_draft = bool(
        re.search(
            r"\b(?:create|start|place|book|confirm|make)\s+(?:a\s+|an\s+|one\s+|the\s+|my\s+|this\s+)?(?:draft|subscription|order)\b"
            r"|\b(?:subscribe me|want to subscribe|would like to subscribe|go ahead and subscribe|yes[,\s]+subscribe)\b"
            r"|^\s*(?:create|create it|go ahead|yes[,\s]*create)\s*[.!?]*\s*$",
            low,
        )
    )
    wants_discount = bool(discount_code or any(k in low for k in ("discount", "promo", "coupon")))

    # Detect if current turn is answering one of the guided discovery slots
    last_assistant_low = next(
        (h.get("content", "").lower() for h in reversed(history) if h.get("role") == "assistant"),
        "",
    )
    expect_seats_now = "seat" in last_assistant_low or "how many" in last_assistant_low
    is_slot_answer = bool(
        not (wants_subs or wants_invoices or wants_discount or wants_create_draft)
        and (
            _extract_product_hint(low)
            or _extract_region(low)
            or _extract_period(low)
            or _extract_seats(low, expect_seats=expect_seats_now) is not None
        )
    )

    # Layer 2 fallback: only call Gemini slot extractor when regex missed and we are awaiting a slot
    if (
        not is_slot_answer
        and next_slot is not None
        and not (wants_subs or wants_invoices or wants_discount or wants_create_draft or wants_quote or wants_catalog)
    ):
        recovered = _try_gemini_extract_slot(message, next_slot)
        if recovered is not None:
            slots[next_slot] = recovered
            region = slots["region"]
            billing_period = slots["period"]
            product_hint = slots["goal"]
            next_slot, next_spoken, next_visual = _next_slot_question(slots)
            slots_hint = _format_slots_hint(slots, next_slot)
            is_slot_answer = True

    # Explicit confirmation to create a real DRAFT subscription in PostgreSQL
    if wants_create_draft and product_hint and not wants_subs and not wants_invoices:
        sub_res = tool_create_draft_subscription(
            user=user,
            db=db,
            product_query=product_hint,
            billing_period=billing_period or "monthly",
            region=region,
            quantity=slots["seats"] or 1,
        )
        if sub_res.get("ok"):
            sym = _currency_symbol(sub_res.get("region"))
            tool_calls.append(
                {
                    "tool_name": "create_draft_subscription",
                    "summary": f"Created {sub_res['number']} (DRAFT) — {sub_res['plan_name']}",
                    "data": sub_res,
                }
            )
            parts.append(
                f"Done! I created draft subscription **{sub_res['number']}** for **{sub_res['plan_name']}**:\n"
                f"- Status: **DRAFT** (no charge made)\n"
                f"- Quantity: {sub_res['quantity']}{', Region: ' + sub_res['region'] if sub_res['region'] else ''}\n"
                f"- Unit price: {sym}{sub_res['unit_price']:,.2f} / {sub_res['billing_period']}\n\n"
                "You can view it right now in **My Subscriptions** — our billing team can confirm it when you're ready."
            )
            spoken_parts.append(
                f"Done! I created draft subscription {sub_res['number']} for {sub_res['plan_name']}. Check My Subscriptions on screen."
            )
        else:
            parts.append(sub_res.get("reason", "Could not create draft subscription."))
            spoken_parts.append("Tell me which plan you want first, and I'll create the draft subscription.")

    # All 4 slots filled (or explicit quote request with enough context) -> compute exact DB quote
    all_slots_ready = next_slot is None
    if not tool_calls and (
        (wants_quote and (product_hint or region or discount_code or billing_period))
        or (all_slots_ready and is_slot_answer and not wants_subs and not wants_invoices)
    ):
        quantity = slots["seats"] or 1
        q_res = tool_calculate_quote(
            db,
            product_query=product_hint or "billing",
            billing_period=billing_period or "monthly",
            region=region,
            discount_code=discount_code,
            quantity=quantity,
        )
        if q_res.get("ok"):
            sym = _currency_symbol(q_res.get("region"))
            tool_calls.append(
                {
                    "tool_name": "calculate_quote",
                    "summary": f"{q_res['plan_name']} total {sym}{q_res['total']:,.2f}",
                    "data": q_res,
                }
            )
            q_visual, q_spoken = _format_quote_reply(q_res)
            parts.append(q_visual)
            spoken_parts.append(q_spoken)
        else:
            parts.append(q_res.get("reason", "Could not calculate quote."))
            spoken_parts.append("I couldn't match a plan for that quote. Try naming a product like IB Billing Core.")

    if (wants_catalog or (is_slot_answer and next_slot is not None)) and not tool_calls and not wants_subs and not wants_invoices and not wants_discount:
        data = tool_list_catalog(db, product_query=product_hint, billing_period=billing_period, region=region)
        tool_calls.append(
            {
                "tool_name": "list_catalog",
                "summary": f"{len(data['products'])} products, {len(data['plans'])} plans, {len(data['variants'])} variants",
                "data": data,
            }
        )
        if data["plans"]:
            sym = _currency_symbol(region)
            region_label = {"IN": "India", "US": "US", "EU": "EU"}.get(region, "")
            scope = f" for {region_label}" if region_label else ""
            count = len(data["plans"])
            explicit_list_all = any(k in low for k in ("list plan", "all plan", "show plan", "show catalog", "list catalog"))
            # Ask region BEFORE printing prices so customers never see wrong currency (₹ before US/EU)
            if not region and not explicit_list_all:
                parts.append(
                    f"Great! I found **{count} matching plan{'s' if count != 1 else ''}**.\n\n"
                    "**Next step:** Which region are you in — **India (IN)**, **US**, or **EU** — so I can show prices in your currency?"
                )
                spoken_parts.append(
                    f"I found {count} matching plans. Which region are you in — India, US, or EU — so I can show prices in your currency?"
                )
            else:
                lines = [f"- **{p['name']}** ({p['billing_period']}): {sym}{p['price']:,.2f}" for p in data["plans"][:8]]
                heading = f"I found **{count} matching plans{scope}** (showing top {len(lines)}):"
                if next_slot:
                    parts.append(heading + "\n" + "\n".join(lines) + f"\n\n**Next step:** {next_visual}")
                    spoken_parts.append(f"I found {count} plans{scope} on screen. {next_spoken}")
                else:
                    parts.append(heading + "\n" + "\n".join(lines) + "\n\nWant an exact quote for one of these?")
                    spoken_parts.append(f"I found {count} matching plans{scope} on screen. Want an exact quote?")
        elif next_slot:
            parts.append(f"Got it! Let's narrow down the best option.\n\n{next_visual}")
            spoken_parts.append(next_spoken)
        else:
            parts.append("No active plans matched that filter.")
            spoken_parts.append("No active plans matched that filter.")

    if wants_subs:
        subs = tool_list_subscriptions(user, db)
        tool_calls.append({"tool_name": "list_subscriptions", "summary": f"{len(subs)} subscriptions", "data": subs})
        if subs:
            lines = [f"- {s['number']} ({s['plan_name']}): {s['status'].upper()}" for s in subs[:8]]
            parts.append("Subscriptions:\n" + "\n".join(lines))
            spoken_parts.append(f"You have {len(subs)} subscription{'s' if len(subs) != 1 else ''}, shown on screen.")
        else:
            parts.append("No subscriptions found for your account.")
            spoken_parts.append("You don't have any subscriptions yet.")

    if wants_invoices:
        invoices = tool_list_invoices(user, db)
        tool_calls.append({"tool_name": "list_invoices", "summary": f"{len(invoices)} invoices", "data": invoices})
        if invoices:
            lines = [f"- Invoice #{i['id']} ({i['billing_period_key']}): ₹{i['total']:,.2f} — {i['status'].upper()}" for i in invoices[:8]]
            parts.append("Invoices:\n" + "\n".join(lines))
            spoken_parts.append(f"You have {len(invoices)} invoice{'s' if len(invoices) != 1 else ''}, listed on screen.")
        else:
            parts.append("No invoices found for your account.")
            spoken_parts.append("No invoices found for your account.")

    if wants_discount and not any(tc["tool_name"] == "calculate_quote" for tc in tool_calls):
        if discount_code:
            res = tool_validate_discount(discount_code, db)
            tool_calls.append({"tool_name": "validate_discount", "summary": f"Checked {res['code']}", "data": res})
            if res.get("valid"):
                parts.append(
                    f"Code {res['code']} is valid: {res['discount_value']} ({res['rule_type']}), "
                    f"used {res['times_used']}/{res['usage_limit'] if res['usage_limit'] is not None else '∞'}, valid until {res['valid_to']}."
                )
                spoken_parts.append(f"Code {res['code']} is valid for {res['discount_value']} {res['rule_type']} off.")
            else:
                parts.append(f"Code {res['code']} is not valid: {res.get('reason')}")
                spoken_parts.append(f"Sorry, code {res['code']} is not valid.")
        else:
            parts.append("Share a promo code (for example: check discount SAVE20) and I'll validate it against live database rules.")
            spoken_parts.append("Share a promo code like SAVE20 and I'll validate it for you.")

    if not parts:
        wants_greeting = bool(re.search(r"\b(?:hi|hello|hey|how are you|good morning|good afternoon|good evening)\b", low))
        wants_services = bool(re.search(r"\b(?:what services|what do you offer|features|included|what would i get|what will i get|benefits)\b", low))
        if wants_services:
            if product_hint:
                parts.append(
                    f"With **{product_hint.title()}** on **IB Agents**, you get:\n"
                    "- Automated recurring billing & tax-accurate PDF invoices\n"
                    "- Strict subscription lifecycle controls & double-billing defense\n"
                    "- Region-specific variants (**IN**, **US**, **EU**) & promo code rules\n"
                    "- Maker-checker **Audit Flags** & customer resolution visibility\n\n"
                    "Want me to apply a promo code or **create a draft subscription**?"
                )
                spoken_parts.append(
                    f"With {product_hint}, you get automated billing, PDF invoices, promo codes, and audit checks. Want to create a draft subscription?"
                )
            else:
                parts.append(
                    "**IB Agents** is an Invoice & Billing SaaS platform offering:\n"
                    "- **Automated Invoicing:** Recurring cycles, tax math, and PDF invoices\n"
                    "- **Subscriptions & Add-ons:** WhatsApp Invoice Bot, SMS Alerts, SSO/SAML, Priority SLA\n"
                    "- **Discounts & Quotes:** Real-time promo validation & region pricing (IN / US / EU)\n"
                    "- **Audit & Governance:** Automated maker-checker anomaly detection\n\n"
                    f"**Next step:** {next_visual if next_slot else 'Ask for a quote on any plan!'}"
                )
                spoken_parts.append(
                    "We offer automated invoicing, subscriptions, discounts, and audit checks. Details are on screen — which goal matters most?"
                )
        elif wants_greeting:
            parts.append(
                "Doing great, thanks for asking! I'm **IB Sales Agent**.\n\n"
                f"{next_visual if next_slot else 'How can I help with your billing plans today?'}"
            )
            spoken_parts.append(
                f"Doing great, thanks for asking! {next_spoken if next_slot else 'How can I help with your billing plans today?'}"
            )
        elif next_slot:
            parts.append(
                f"I'd love to recommend the best plan for you! To keep it short:\n\n{next_visual}\n\n"
                "Or ask directly for **my subscriptions**, **my invoices**, or a **promo code** check."
            )
            spoken_parts.append(next_spoken)
        else:
            # All 4 slots are already known — show the customer's exact quote instead of a generic prompt
            q_res = tool_calculate_quote(
                db,
                product_query=product_hint or "billing",
                billing_period=billing_period or "monthly",
                region=region,
                discount_code=discount_code,
                quantity=slots["seats"] or 1,
            )
            if q_res.get("ok"):
                sym = _currency_symbol(q_res.get("region"))
                tool_calls.append(
                    {
                        "tool_name": "calculate_quote",
                        "summary": f"{q_res['plan_name']} total {sym}{q_res['total']:,.2f}",
                        "data": q_res,
                    }
                )
                q_visual, q_spoken = _format_quote_reply(q_res)
                parts.append(q_visual)
                spoken_parts.append(q_spoken)
            else:
                parts.append("Ask me about plans, quotes, subscriptions, invoices, or promo codes.")
                spoken_parts.append("Ask me about plans, quotes, subscriptions, invoices, or promo codes.")

    visual_reply = "\n\n".join(parts)
    spoken_reply = " ".join(spoken_parts[:1]) if spoken_parts else _make_spoken_summary(visual_reply)
    return visual_reply, spoken_reply, tool_calls, slots_hint


def _try_gemini_reply(
    message: str,
    history: list[dict[str, str]],
    tool_calls: list[dict],
    fallback_visual: str,
    fallback_spoken: str,
    slots_hint: str = "",
) -> tuple[str, str, str]:
    """Optionally polish/answer with Gemini using sliding window + JSON spoken/visual split."""
    if not settings.GOOGLE_API_KEY:
        return fallback_visual, fallback_spoken, "local-tools"

    try:
        from google import genai  # type: ignore
        from google.genai import types  # type: ignore

        global _genai_client
        if _genai_client is None:
            _genai_client = genai.Client(api_key=settings.GOOGLE_API_KEY)
        context = json.dumps(tool_calls, default=str)[:5000]
        history_text = json.dumps(history[-MAX_HISTORY_TURNS:], default=str)[:2500]
        prompt = (
            f"{slots_hint}\n"
            f"Recent conversation (last {MAX_HISTORY_TURNS} turns): {history_text}\n"
            f"User message: {message}\n"
            f"Verified database tool results (JSON): {context}\n\n"
            'Return ONLY valid JSON: {"spoken": "...", "visual": "..."}'
        )
        cfg_kwargs = {
            "system_instruction": SYSTEM_PROMPT,
            "response_mime_type": "application/json",
            "temperature": 0.3,
            "max_output_tokens": 2048,
            "automatic_function_calling": types.AutomaticFunctionCallingConfig(disable=True),
        }

        response = _genai_client.models.generate_content(
            model=settings.GEMINI_MODEL,
            contents=prompt,
            config=types.GenerateContentConfig(**cfg_kwargs),
        )
        raw = ""
        try:
            candidates = getattr(response, "candidates", None) or []
            if candidates and getattr(candidates[0], "content", None):
                parts = getattr(candidates[0].content, "parts", None) or []
                non_thought = [
                    p.text for p in parts if getattr(p, "text", None) and not getattr(p, "thought", False)
                ]
                raw = "".join(non_thought).strip()
        except Exception:
            raw = ""
        if not raw:
            raw = (getattr(response, "text", None) or "").strip()

        if raw:
            cleaned = re.sub(r"^```(?:json)?\s*|\s*```$", "", raw, flags=re.IGNORECASE).strip()
            try:
                parsed = json.loads(cleaned)
                visual = str(parsed.get("visual") or "").strip()
                spoken = str(parsed.get("spoken") or "").strip()
                if spoken or visual:
                    spoken_clean = _make_spoken_summary(spoken or visual, fallback_spoken)
                    # Always ensure whatever the agent spoke aloud also appears in the UI transcript
                    norm_spoken = re.sub(r"[^a-z0-9]+", "", spoken_clean[:28].lower())
                    norm_visual = re.sub(r"[^a-z0-9]+", "", visual.lower())
                    if not visual:
                        ui_reply = spoken_clean
                    elif norm_spoken and norm_spoken not in norm_visual:
                        ui_reply = f"{spoken_clean}\n\n{visual}"
                    else:
                        ui_reply = visual
                    return ui_reply, spoken_clean, "gemini"
            except Exception as parse_exc:
                logger.warning("Gemini JSON parse failed, using local fallback: %s", parse_exc)
                # Never leak raw JSON or model thought fragments into the chat UI
                return fallback_visual, fallback_spoken, "local-tools"
    except Exception as exc:
        logger.warning("Gemini call skipped, using local tool reply: %s", exc)

    return fallback_visual, fallback_spoken, "local-tools"


def _get_langfuse_client():
    """Return a lazily initialized singleton Langfuse client (or None if disabled)."""
    global _langfuse_client
    if not (settings.LANGFUSE_PUBLIC_KEY and settings.LANGFUSE_SECRET_KEY):
        return None
    if _langfuse_client is None:
        try:
            from langfuse import Langfuse  # type: ignore

            _langfuse_client = Langfuse(
                public_key=settings.LANGFUSE_PUBLIC_KEY,
                secret_key=settings.LANGFUSE_SECRET_KEY,
                host=settings.LANGFUSE_HOST,
            )
        except Exception as exc:
            logger.debug("Langfuse init skipped: %s", exc)
            return None
    return _langfuse_client


def flush_langfuse() -> None:
    """Flush buffered Langfuse traces once during graceful shutdown."""
    if _langfuse_client is not None:
        try:
            _langfuse_client.flush()
        except Exception as exc:
            logger.debug("Langfuse flush skipped: %s", exc)


def _log_langfuse(user: User, message: str, reply: str, mode: str, tool_calls: list[dict]) -> None:
    lf = _get_langfuse_client()
    if lf is None:
        return
    try:
        trace = lf.trace(
            id=current_trace_id() if current_trace_id() != "-" else None,
            name="ib-agent-chat",
            user_id=str(user.id),
            metadata={"mode": mode, "tools": [t["tool_name"] for t in tool_calls], "trace_id": current_trace_id()},
        )
        trace.update(input=message, output=reply)
    except Exception as exc:
        logger.debug("Langfuse trace skipped: %s", exc)


def chat_with_agent(
    message: str,
    user: User,
    db: Session,
    session_id: Optional[int] = None,
) -> dict:
    """Persists user message, runs scoped tools (+ optional Gemini sliding window), returns visual + spoken reply."""
    if session_id is not None:
        session = get_session_for_user(session_id, user, db)
    else:
        short_title = (message.strip()[:48] + "...") if len(message.strip()) > 48 else message.strip()
        session = create_session(user, db, title=short_title or "New IB Agent Session")

    history = _build_sliding_window(session.id, db, limit=MAX_HISTORY_TURNS)
    # Wider window strictly for zero-token Python slot memory so long chats never forget earlier slots
    slot_history = _build_sliding_window(session.id, db, limit=40)

    user_msg = AgentMessage(session_id=session.id, role="user", content=message.strip())
    db.add(user_msg)
    db.commit()
    db.refresh(user_msg)

    with trace_span("agent.chat", user_id=user.id, role=user.role, session_id=session.id):
        with trace_span("agent.tools", session_id=session.id):
            fallback_visual, fallback_spoken, tool_calls, slots_hint = _run_rule_based_tools(
                message, user, db, history=slot_history
            )
        with trace_span("agent.llm", session_id=session.id, tool_count=len(tool_calls)):
            reply_text, spoken_reply, mode = _try_gemini_reply(
                message, history, tool_calls, fallback_visual, fallback_spoken, slots_hint=slots_hint
            )

    for tc in tool_calls:
        db.add(
            AgentMessage(
                session_id=session.id,
                role="tool",
                content=tc["summary"],
                tool_name=tc["tool_name"],
                tool_payload_json=json.dumps(tc.get("data"), default=str)[:4000],
            )
        )

    assistant_msg = AgentMessage(session_id=session.id, role="assistant", content=reply_text)
    db.add(assistant_msg)
    db.commit()
    db.refresh(assistant_msg)

    _log_langfuse(user, message, reply_text, mode, tool_calls)

    return {
        "session_id": session.id,
        "user_message": user_msg,
        "assistant_message": assistant_msg,
        "spoken_reply": spoken_reply,
        "tool_calls": tool_calls,
        "mode": mode,
    }
