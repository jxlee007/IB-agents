"""RBAC-scoped tool bridge for IB Agent (Selling Agent)."""
from decimal import Decimal, ROUND_HALF_UP
from typing import Any, Optional
from sqlalchemy.orm import Session

from backend.app.models.invoice import Invoice
from backend.app.models.plan import Plan
from backend.app.models.product import Product
from backend.app.models.subscription import Subscription
from backend.app.models.user import User
from backend.app.models.variant import ProductVariant
from backend.app.services.discount_service import get_and_lock_discount_rule
from backend.app.services.plan_service import list_plans
from backend.app.services.product_service import list_products

DEFAULT_TAX_RATE = Decimal("18.00")


def _money(val: Decimal) -> Decimal:
    return val.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)


def tool_list_catalog(
    db: Session,
    product_query: Optional[str] = None,
    billing_period: Optional[str] = None,
    region: Optional[str] = None,
    limit: int = 12,
) -> dict[str, Any]:
    """Return active catalog products, plans, and region variants with optional filtering to keep tokens small."""
    products = list_products(db, active_only=True)
    plans = list_plans(db, active_only=True)
    variants = db.query(ProductVariant).filter(ProductVariant.is_active.is_(True)).all()

    if product_query:
        q_low = product_query.strip().lower()
        products = [p for p in products if q_low in p.name.lower() or (p.notes and q_low in p.notes.lower())]
        matched_ids = {p.id for p in products}
        plans = [pl for pl in plans if pl.product_id in matched_ids or q_low in pl.name.lower()]
        variants = [v for v in variants if v.product_id in matched_ids or q_low in v.name.lower() or q_low in v.sku.lower()]

    if billing_period:
        bp = billing_period.strip().lower()
        plans = [pl for pl in plans if pl.billing_period.lower() == bp]

    if region:
        reg = region.strip().upper()
        variants = [v for v in variants if f"-{reg}" in v.sku.upper() or reg in v.name.upper()]

    product_map = {p.id: p.name for p in list_products(db, active_only=False)}
    return {
        "products": [
            {
                "id": p.id,
                "name": p.name,
                "product_type": p.product_type,
                "sales_price": float(p.sales_price),
            }
            for p in products[:limit]
        ],
        "plans": [
            {
                "id": pl.id,
                "name": pl.name,
                "product_id": pl.product_id,
                "product_name": product_map.get(pl.product_id, f"Product #{pl.product_id}"),
                "price": float(pl.price),
                "billing_period": pl.billing_period,
            }
            for pl in plans[:limit]
        ],
        "variants": [
            {
                "id": v.id,
                "product_id": v.product_id,
                "sku": v.sku,
                "name": v.name,
                "price_delta": float(v.price_delta),
            }
            for v in variants[:limit]
        ],
    }


def tool_calculate_quote(
    db: Session,
    product_query: Optional[str] = None,
    billing_period: str = "monthly",
    region: Optional[str] = None,
    discount_code: Optional[str] = None,
    quantity: int = 1,
    tax_rate: Decimal = DEFAULT_TAX_RATE,
) -> dict[str, Any]:
    """Deterministic Python quote calculator: (base_plan + variant_delta) * qty - discount + tax."""
    qty = max(1, int(quantity))
    bp = billing_period.strip().lower() if billing_period else "monthly"

    plans = db.query(Plan).filter(Plan.is_active.is_(True), Plan.billing_period == bp).all()
    if not plans:
        plans = db.query(Plan).filter(Plan.is_active.is_(True)).all()

    matched_plan: Optional[Plan] = None
    if product_query:
        q_low = product_query.strip().lower()
        for pl in plans:
            prod = db.query(Product).filter(Product.id == pl.product_id).first()
            if q_low in pl.name.lower() or (prod and q_low in prod.name.lower()):
                matched_plan = pl
                break

    if not matched_plan:
        return {"ok": False, "reason": f"No active {bp} plan matched '{product_query or 'catalog'}'."}

    product = db.query(Product).filter(Product.id == matched_plan.product_id).first()
    base_price = _money(Decimal(str(matched_plan.price)))

    variant_delta = Decimal("0.00")
    variant_sku = None
    variant_name = None
    if region:
        reg = region.strip().upper()
        variants = (
            db.query(ProductVariant)
            .filter(ProductVariant.product_id == matched_plan.product_id, ProductVariant.is_active.is_(True))
            .all()
        )
        for v in variants:
            if v.sku.upper().endswith(f"-{reg}") or f"-{reg}" in v.sku.upper() or reg in v.name.upper():
                variant_delta = _money(Decimal(str(v.price_delta)))
                variant_sku = v.sku
                variant_name = v.name
                break

    unit_subtotal = _money(base_price + variant_delta)
    subtotal = _money(unit_subtotal * qty)

    discount_amount = Decimal("0.00")
    applied_discount = None
    discount_note = None
    if discount_code:
        disc = tool_validate_discount(discount_code, db)
        if disc.get("valid"):
            applied_discount = disc["code"]
            if disc["rule_type"] == "percent":
                discount_amount = _money(subtotal * (Decimal(str(disc["discount_value"])) / Decimal("100")))
            else:
                discount_amount = _money(min(subtotal, Decimal(str(disc["discount_value"]))))
        else:
            discount_note = disc.get("reason", "Invalid discount code")

    taxable = _money(max(Decimal("0.00"), subtotal - discount_amount))
    tax_amount = _money(taxable * (Decimal(str(tax_rate)) / Decimal("100")))
    total = _money(taxable + tax_amount)

    return {
        "ok": True,
        "product_name": product.name if product else matched_plan.name,
        "plan_name": matched_plan.name,
        "billing_period": matched_plan.billing_period,
        "quantity": qty,
        "region": region.upper() if region else None,
        "variant_sku": variant_sku,
        "variant_name": variant_name,
        "base_price": float(base_price),
        "price_delta": float(variant_delta),
        "subtotal": float(subtotal),
        "discount_code": applied_discount,
        "discount_amount": float(discount_amount),
        "discount_note": discount_note,
        "tax_rate": float(tax_rate),
        "tax_amount": float(tax_amount),
        "total": float(total),
    }


def tool_list_subscriptions(user: User, db: Session) -> list[dict[str, Any]]:
    """Return subscriptions scoped to the user (all for admin/staff, own for customer)."""
    q = db.query(Subscription)
    if user.role not in ("admin", "staff"):
        q = q.filter(Subscription.customer_id == user.id)
    subs = q.order_by(Subscription.id.desc()).limit(25).all()
    return [
        {
            "id": s.id,
            "number": s.number,
            "plan_name": s.plan.name if s.plan else f"Plan #{s.plan_id}",
            "status": s.status,
            "start_date": str(s.start_date),
            "expiry_date": str(s.expiry_date) if s.expiry_date else None,
        }
        for s in subs
    ]


def tool_list_invoices(user: User, db: Session) -> list[dict[str, Any]]:
    """Return invoices scoped to the user (all for admin/staff, own for customer)."""
    q = db.query(Invoice)
    if user.role not in ("admin", "staff"):
        q = q.filter(Invoice.customer_id == user.id)
    invoices = q.order_by(Invoice.id.desc()).limit(25).all()
    return [
        {
            "id": inv.id,
            "subscription_id": inv.subscription_id,
            "billing_period_key": inv.billing_period_key,
            "total": float(inv.total),
            "status": inv.status,
            "due_date": str(inv.due_date) if inv.due_date else None,
        }
        for inv in invoices
    ]


def tool_validate_discount(code: str, db: Session) -> dict[str, Any]:
    """Validate a promo code safely against DB rules (pure read-only check — no FOR UPDATE outer-join lock)."""
    from datetime import date as _date
    from backend.app.models.discount import DiscountRule

    normalized = code.strip().upper()
    try:
        rule = db.query(DiscountRule).filter(DiscountRule.code == normalized).first()
        if not rule:
            return {"valid": False, "code": normalized, "reason": f"Discount code '{normalized}' not found."}
        if not rule.is_active:
            return {"valid": False, "code": rule.code, "reason": f"Discount code '{rule.code}' is inactive."}
        today = _date.today()
        if rule.valid_from and today < rule.valid_from:
            return {"valid": False, "code": rule.code, "reason": f"Discount code '{rule.code}' is not valid until {rule.valid_from}."}
        if rule.valid_to and today > rule.valid_to:
            return {"valid": False, "code": rule.code, "reason": f"Discount code '{rule.code}' expired on {rule.valid_to}."}
        if rule.usage_limit is not None and rule.times_used >= rule.usage_limit:
            return {
                "valid": False,
                "code": rule.code,
                "reason": f"Discount code '{rule.code}' has reached its usage limit ({rule.times_used}/{rule.usage_limit}).",
            }
        return {
            "valid": True,
            "code": rule.code,
            "rule_type": rule.rule_type,
            "discount_value": float(rule.discount_value),
            "usage_limit": rule.usage_limit,
            "times_used": rule.times_used,
            "valid_to": str(rule.valid_to),
        }
    except Exception as exc:
        import logging
        logging.getLogger(__name__).warning("tool_validate_discount failed for %s: %s", normalized, exc)
        db.rollback()
        return {"valid": False, "code": normalized, "reason": "Could not validate discount code right now."}


def tool_create_draft_subscription(
    user: User,
    db: Session,
    product_query: str,
    billing_period: str = "monthly",
    region: Optional[str] = None,
    quantity: int = 1,
    tax_rate: Decimal = DEFAULT_TAX_RATE,
) -> dict[str, Any]:
    """Create a real DRAFT subscription in PostgreSQL using the existing subscription_service contract.

    Safe for live demos: always creates in 'draft' status (never auto-confirms or charges).
    """
    from datetime import date as _date
    from backend.app.schemas.subscription import SubscriptionCreate, SubscriptionLineCreate
    from backend.app.services.subscription_service import create_subscription

    bp = billing_period.strip().lower() if billing_period else "monthly"
    q_low = (product_query or "").strip().lower()
    if not q_low:
        return {"ok": False, "reason": "Please specify which plan you want to subscribe to."}

    plans = db.query(Plan).filter(Plan.is_active.is_(True), Plan.billing_period == bp).all()
    if not plans:
        plans = db.query(Plan).filter(Plan.is_active.is_(True)).all()

    matched_plan: Optional[Plan] = None
    matched_product: Optional[Product] = None
    for pl in plans:
        prod = db.query(Product).filter(Product.id == pl.product_id).first()
        if q_low in pl.name.lower() or (prod and q_low in prod.name.lower()):
            matched_plan = pl
            matched_product = prod
            break

    if not matched_plan or not matched_product:
        return {"ok": False, "reason": f"No active {bp} plan matched '{product_query}'."}

    variant_id: Optional[int] = None
    unit_price = _money(Decimal(str(matched_plan.price)))
    if region:
        reg = region.strip().upper()
        variant = (
            db.query(ProductVariant)
            .filter(ProductVariant.product_id == matched_product.id, ProductVariant.is_active.is_(True))
            .all()
        )
        for v in variant:
            if f"-{reg}" in v.sku.upper() or reg in v.name.upper():
                variant_id = v.id
                unit_price = _money(unit_price + Decimal(str(v.price_delta)))
                break

    qty = max(1, int(quantity))
    try:
        payload = SubscriptionCreate(
            customer_id=user.id,
            plan_id=matched_plan.id,
            start_date=_date.today(),
            payment_terms="Net 15",
            notes=f"Created via IB Sales Agent (draft, region={region or 'default'}, qty={qty})",
            lines=[
                SubscriptionLineCreate(
                    product_id=matched_product.id,
                    variant_id=variant_id,
                    quantity=qty,
                    unit_price=unit_price,
                    tax_rate=tax_rate,
                )
            ],
        )
        sub = create_subscription(payload, db)
        return {
            "ok": True,
            "subscription_id": sub.id,
            "number": sub.number,
            "status": sub.status,
            "plan_name": matched_plan.name,
            "product_name": matched_product.name,
            "billing_period": matched_plan.billing_period,
            "region": region,
            "quantity": qty,
            "unit_price": float(unit_price),
        }
    except Exception as exc:
        import logging
        logging.getLogger(__name__).warning("tool_create_draft_subscription failed: %s", exc)
        db.rollback()
        return {"ok": False, "reason": "Could not create the draft subscription right now."}
