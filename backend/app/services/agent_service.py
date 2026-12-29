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
    tool_list_catalog,
    tool_list_invoices,
    tool_list_subscriptions,
    tool_validate_discount,
)

logger = logging.getLogger(__name__)

MAX_HISTORY_TURNS = 8
MAX_SPOKEN_CHARS = 160

SYSTEM_PROMPT = (
    "You are IB Sales Agent for IB Agents. Be warm, brief, and consultative.\n"
    "Flow: 1) If needs are unclear, ask 1-2 short questions first (use case, seats, region IN/US/EU, monthly/yearly)—don't dump the catalog. "
    "2) Pitch only 1-2 best-fit plans from tool results. "
    "3) Use quote tool totals verbatim; never invent prices or math. End with one next step.\n"
    'Return JSON only: {"spoken":"1-2 plain sentences, <=130 chars for TTS","visual":"brief markdown"}.'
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


def _extract_product_hint(low: str) -> Optional[str]:
    hints = [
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
        "enterprise",
    ]
    for h in hints:
        if h in low:
            return h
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


def _run_rule_based_tools(message: str, user: User, db: Session) -> tuple[str, str, list[dict]]:
    """Deterministic local router used both as context gatherer and fallback when GOOGLE_API_KEY is unset."""
    low = message.lower()
    tool_calls: list[dict] = []
    parts: list[str] = []
    spoken_parts: list[str] = []

    region = _extract_region(low)
    billing_period = _extract_period(low)
    product_hint = _extract_product_hint(low)
    code_match = re.search(r"\b(?:discount|promo|code|coupon)\s+([A-Za-z0-9_-]{3,24})", message, re.IGNORECASE)
    discount_code = code_match.group(1).upper() if code_match else None
    wants_quote = any(k in low for k in ("quote", "total", "estimate", "cost", "how much", "with code", "with promo"))

    if wants_quote and (product_hint or region or discount_code or billing_period):
        qty_match = re.search(r"\b(\d{1,3})\s*(?:seat|seats|user|users|unit|units|qty)?\b", low)
        quantity = int(qty_match.group(1)) if qty_match and int(qty_match.group(1)) > 0 else 1
        q_res = tool_calculate_quote(
            db,
            product_query=product_hint or "billing",
            billing_period=billing_period or "monthly",
            region=region,
            discount_code=discount_code,
            quantity=quantity,
        )
        if q_res.get("ok"):
            tool_calls.append(
                {
                    "tool_name": "calculate_quote",
                    "summary": f"{q_res['plan_name']} total ₹{q_res['total']:,.2f}",
                    "data": q_res,
                }
            )
            lines = [
                f"Quote for **{q_res['plan_name']}** (qty {q_res['quantity']}{', ' + q_res['region'] if q_res['region'] else ''}):",
                f"- Base price: ₹{q_res['base_price']:,.2f}",
            ]
            if q_res["price_delta"]:
                lines.append(f"- Region delta ({q_res['variant_sku']}): +₹{q_res['price_delta']:,.2f}")
            lines.append(f"- Subtotal: ₹{q_res['subtotal']:,.2f}")
            if q_res["applied_discount"] if "applied_discount" in q_res else q_res.get("discount_code"):
                lines.append(f"- Discount ({q_res['discount_code']}): −₹{q_res['discount_amount']:,.2f}")
            elif q_res.get("discount_note"):
                lines.append(f"- Discount note: {q_res['discount_note']}")
            lines.append(f"- Tax ({q_res['tax_rate']:.0f}%): ₹{q_res['tax_amount']:,.2f}")
            lines.append(f"- **Total: ₹{q_res['total']:,.2f}**")
            parts.append("\n".join(lines))
            spoken_parts.append(
                f"{q_res['plan_name']} comes to ₹{q_res['total']:,.0f} including tax. I've put the full breakdown on screen."
            )
        else:
            parts.append(q_res.get("reason", "Could not calculate quote."))
            spoken_parts.append("I couldn't match a plan for that quote. Try naming a product like IB Billing Core.")

    if any(k in low for k in ("plan", "product", "catalog", "price", "tier", "compare")) and not (wants_quote and tool_calls):
        data = tool_list_catalog(db, product_query=product_hint, billing_period=billing_period, region=region)
        tool_calls.append(
            {
                "tool_name": "list_catalog",
                "summary": f"{len(data['products'])} products, {len(data['plans'])} plans, {len(data['variants'])} variants",
                "data": data,
            }
        )
        if data["plans"]:
            lines = [f"- {p['name']} ({p['billing_period']}): ₹{p['price']:,.2f} — {p['product_name']}" for p in data["plans"][:8]]
            parts.append("Available plans:\n" + "\n".join(lines))
            first = data["plans"][0]
            spoken_parts.append(
                f"I found {len(data['plans'])} active plans, starting with {first['name']} at ₹{first['price']:,.0f}. Full list is on screen."
            )
        else:
            parts.append("No active plans matched that filter.")
            spoken_parts.append("No active plans matched that filter.")

    if any(k in low for k in ("subscription", "sub ", "subs", "my sub")):
        subs = tool_list_subscriptions(user, db)
        tool_calls.append({"tool_name": "list_subscriptions", "summary": f"{len(subs)} subscriptions", "data": subs})
        if subs:
            lines = [f"- {s['number']} ({s['plan_name']}): {s['status'].upper()}" for s in subs[:8]]
            parts.append("Subscriptions:\n" + "\n".join(lines))
            spoken_parts.append(f"You have {len(subs)} subscription{'s' if len(subs) != 1 else ''}, shown on screen.")
        else:
            parts.append("No subscriptions found for your account.")
            spoken_parts.append("You don't have any subscriptions yet.")

    if re.search(r"\b(?:invoice|invoices|bill|bills|due|overdue|owe)\b", low):
        invoices = tool_list_invoices(user, db)
        tool_calls.append({"tool_name": "list_invoices", "summary": f"{len(invoices)} invoices", "data": invoices})
        if invoices:
            lines = [f"- Invoice #{i['id']} ({i['billing_period_key']}): ₹{i['total']:,.2f} — {i['status'].upper()}" for i in invoices[:8]]
            parts.append("Invoices:\n" + "\n".join(lines))
            spoken_parts.append(f"You have {len(invoices)} invoice{'s' if len(invoices) != 1 else ''}, listed on screen.")
        else:
            parts.append("No invoices found for your account.")
            spoken_parts.append("No invoices found for your account.")

    if (code_match or any(k in low for k in ("discount", "promo", "coupon"))) and not any(
        tc["tool_name"] == "calculate_quote" for tc in tool_calls
    ):
        if code_match:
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
            parts.append("Share a promo code (for example: `check discount SAVE20`) and I'll validate it against live database rules.")
            spoken_parts.append("Share a promo code like SAVE20 and I'll validate it for you.")

    if not parts:
        parts.append(
            "I'd love to recommend the best plan for you! To keep it short:\n"
            "- What are you looking for (**billing**, **analytics**, **audit**, or **metering**)?\n"
            "- Roughly how many **seats**, which **region** (`IN` / `US` / `EU`), and **monthly** or **yearly**?\n\n"
            "Or ask directly for **my subscriptions**, **my invoices**, or a **promo code** check."
        )
        spoken_parts.append(
            "Tell me your goal, team size, and region, and I'll recommend the best plan for you."
        )

    visual_reply = "\n\n".join(parts)
    spoken_reply = " ".join(spoken_parts[:1]) if spoken_parts else _make_spoken_summary(visual_reply)
    return visual_reply, spoken_reply, tool_calls


def _try_gemini_reply(
    message: str,
    history: list[dict[str, str]],
    tool_calls: list[dict],
    fallback_visual: str,
    fallback_spoken: str,
) -> tuple[str, str, str]:
    """Optionally polish/answer with Gemini using sliding window + JSON spoken/visual split."""
    if not settings.GOOGLE_API_KEY:
        return fallback_visual, fallback_spoken, "local-tools"

    try:
        from google import genai  # type: ignore
        from google.genai import types  # type: ignore

        client = genai.Client(api_key=settings.GOOGLE_API_KEY)
        context = json.dumps(tool_calls, default=str)[:5000]
        history_text = json.dumps(history[-MAX_HISTORY_TURNS:], default=str)[:2500]
        prompt = (
            f"Recent conversation (last {MAX_HISTORY_TURNS} turns): {history_text}\n"
            f"User message: {message}\n"
            f"Verified database tool results (JSON): {context}\n\n"
            'Return ONLY valid JSON: {"spoken": "...", "visual": "..."}'
        )
        response = client.models.generate_content(
            model=settings.GEMINI_MODEL,
            contents=prompt,
            config=types.GenerateContentConfig(system_instruction=SYSTEM_PROMPT),
        )
        raw = (getattr(response, "text", None) or "").strip()
        if raw:
            # Strip optional markdown code fences
            cleaned = re.sub(r"^```(?:json)?\s*|\s*```$", "", raw, flags=re.IGNORECASE).strip()
            try:
                parsed = json.loads(cleaned)
                visual = str(parsed.get("visual") or "").strip()
                spoken = str(parsed.get("spoken") or "").strip()
                if visual:
                    return visual, _make_spoken_summary(spoken or visual, fallback_spoken), "gemini"
            except Exception:
                return raw, _make_spoken_summary(raw, fallback_spoken), "gemini"
    except Exception as exc:
        logger.warning("Gemini call skipped, using local tool reply: %s", exc)

    return fallback_visual, fallback_spoken, "local-tools"


def _log_langfuse(user: User, message: str, reply: str, mode: str, tool_calls: list[dict]) -> None:
    if not (settings.LANGFUSE_PUBLIC_KEY and settings.LANGFUSE_SECRET_KEY):
        return
    try:
        from langfuse import Langfuse  # type: ignore

        lf = Langfuse(
            public_key=settings.LANGFUSE_PUBLIC_KEY,
            secret_key=settings.LANGFUSE_SECRET_KEY,
            host=settings.LANGFUSE_HOST,
        )
        trace = lf.trace(
            id=current_trace_id() if current_trace_id() != "-" else None,
            name="ib-agent-chat",
            user_id=str(user.id),
            metadata={"mode": mode, "tools": [t["tool_name"] for t in tool_calls], "trace_id": current_trace_id()},
        )
        trace.update(input=message, output=reply)
        lf.flush()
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

    user_msg = AgentMessage(session_id=session.id, role="user", content=message.strip())
    db.add(user_msg)
    db.commit()
    db.refresh(user_msg)

    with trace_span("agent.chat", user_id=user.id, role=user.role, session_id=session.id):
        with trace_span("agent.tools", session_id=session.id):
            fallback_visual, fallback_spoken, tool_calls = _run_rule_based_tools(message, user, db)
        with trace_span("agent.llm", session_id=session.id, tool_count=len(tool_calls)):
            reply_text, spoken_reply, mode = _try_gemini_reply(
                message, history, tool_calls, fallback_visual, fallback_spoken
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
