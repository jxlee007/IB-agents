"""Idempotent demo seed script for IB Sales Agent, Audit Agent & Education Labs.

Seeds (safe to re-run — adds +0 rows on subsequent runs):
- Demo users: admin, staff, customer, customer2 (for cross-user RBAC isolation demo)
- 5 software products × Monthly/Yearly plans (10 plans) + 1 non-renewable plan
- Regional ProductVariants (IN, US, EU) with price_delta for each product
- Valid DiscountRules (`SAVE20`, `FLAT500`) + 2 anomaly DiscountRules (`EXPIRED15`, `OVERUSE30`)
- Healthy reference subscription (`SUB-DEMO-ACTIVE`) + paid immutable invoice (`2026-09`)
- Intentionally seeded anomalies covering ALL 5 Audit Agent rules:
  1. EXPIRED_DISCOUNT_ACTIVE      (discount `EXPIRED15`)
  2. DISCOUNT_LIMIT_EXCEEDED      (discount `OVERUSE30`)
  3. EXPIRED_SUBSCRIPTION_ACTIVE  (subscription `SUB-DEMO-NONRENEW`)
  4. OVERDUE_UNPAID_INVOICE       (invoice `2026-10` on `SUB-DEMO-ACTIVE`)
  5. INVOICE_TOTAL_MISMATCH       (invoice `2026-11` on `SUB-DEMO-ACTIVE`)
"""
import sys
from datetime import date, timedelta
from decimal import Decimal
from pathlib import Path

sys.path.append(str(Path(__file__).resolve().parent.parent.parent))

from backend.app.core.config import settings
from backend.app.core.database import SessionLocal, create_tables
from backend.app.core.security import hash_password
from backend.app.models.discount import DiscountRule
from backend.app.models.invoice import Invoice, InvoiceLine
from backend.app.models.payment import Payment
from backend.app.models.plan import Plan
from backend.app.models.product import Product
from backend.app.models.subscription import Subscription, SubscriptionLine
from backend.app.models.user import User
from backend.app.models.variant import ProductAttribute, ProductAttributeValue, ProductVariant

DEMO_PRODUCTS = [
    {
        "name": "IB Billing Core",
        "sku_prefix": "IBC",
        "product_type": "software",
        "monthly_price": Decimal("999.00"),
        "yearly_price": Decimal("9990.00"),
        "cost_price": Decimal("300.00"),
        "notes": "Core subscription billing, invoicing, and payment tracking engine.",
        "deltas": {"IN": Decimal("0.00"), "US": Decimal("250.00"), "EU": Decimal("300.00")},
    },
    {
        "name": "IB Revenue Analytics",
        "sku_prefix": "IRA",
        "product_type": "software",
        "monthly_price": Decimal("1499.00"),
        "yearly_price": Decimal("14990.00"),
        "cost_price": Decimal("450.00"),
        "notes": "MRR/ARR dashboards, churn cohorts, and forecasting suite.",
        "deltas": {"IN": Decimal("0.00"), "US": Decimal("350.00"), "EU": Decimal("400.00")},
    },
    {
        "name": "IB Audit Shield",
        "sku_prefix": "IAS",
        "product_type": "software",
        "monthly_price": Decimal("1999.00"),
        "yearly_price": Decimal("19990.00"),
        "cost_price": Decimal("600.00"),
        "notes": "Automated anomaly detection, invoice math verification, and compliance flags.",
        "deltas": {"IN": Decimal("0.00"), "US": Decimal("500.00"), "EU": Decimal("600.00")},
    },
    {
        "name": "IB Usage Metering",
        "sku_prefix": "IUM",
        "product_type": "software",
        "monthly_price": Decimal("799.00"),
        "yearly_price": Decimal("7990.00"),
        "cost_price": Decimal("220.00"),
        "notes": "Real-time API and seat usage metering with overage rules.",
        "deltas": {"IN": Decimal("0.00"), "US": Decimal("200.00"), "EU": Decimal("220.00")},
    },
    {
        "name": "IB Enterprise Sync",
        "sku_prefix": "IES",
        "product_type": "software",
        "monthly_price": Decimal("2999.00"),
        "yearly_price": Decimal("29990.00"),
        "cost_price": Decimal("900.00"),
        "notes": "ERP/CRM webhooks, SSO, and dedicated multi-region data residency.",
        "deltas": {"IN": Decimal("0.00"), "US": Decimal("750.00"), "EU": Decimal("850.00")},
    },
]

REGION_LABELS = {
    "IN": "India (AP-South)",
    "US": "United States (US-East)",
    "EU": "Europe (EU-Central · GDPR)",
}


def _ensure_user(db, email: str, password: str, full_name: str, role: str) -> tuple[User, bool]:
    user = db.query(User).filter(User.email == email).first()
    if user:
        return user, False
    user = User(
        email=email,
        hashed_password=hash_password(password),
        full_name=full_name,
        role=role,
    )
    db.add(user)
    db.flush()
    return user, True


def seed_demo_catalog():
    create_tables()
    db = SessionLocal()
    try:
        today = date.today()
        counts = {"users": 0, "products": 0, "plans": 0, "variants": 0, "discounts": 0, "subs": 0, "invoices": 0}

        # 1. Users (admin, staff, customer, customer2 for RBAC isolation demo)
        _, c = _ensure_user(db, "admin@ibauditagent.com", "Admin@1234", "Admin Director", "admin")
        counts["users"] += int(c)
        _, c = _ensure_user(db, "staff@ibauditagent.com", "Staff@1234", "Staff Verifier", "staff")
        counts["users"] += int(c)
        customer, c = _ensure_user(db, "customer@ibauditagent.com", "Customer@1234", "Acme Enterprise", "customer")
        counts["users"] += int(c)
        customer2, c = _ensure_user(db, "customer2@ibauditagent.com", "Customer@1234", "Northwind Labs", "customer")
        counts["users"] += int(c)
        db.commit()

        # 2. Region attribute and values
        region_attr = db.query(ProductAttribute).filter(ProductAttribute.name == "Region").first()
        if not region_attr:
            region_attr = ProductAttribute(name="Region")
            db.add(region_attr)
            db.flush()
        existing_vals = {
            v.value for v in db.query(ProductAttributeValue).filter(ProductAttributeValue.attribute_id == region_attr.id).all()
        }
        for code in ("IN", "US", "EU"):
            if code not in existing_vals:
                db.add(ProductAttributeValue(attribute_id=region_attr.id, value=code))
        db.commit()

        # 3. 5 products × 2 plans × 3 region variants
        billing_core_product = None
        billing_core_monthly = None
        audit_shield_product = None

        for item in DEMO_PRODUCTS:
            product = db.query(Product).filter(Product.name == item["name"]).first()
            if not product:
                product = Product(
                    name=item["name"],
                    product_type=item["product_type"],
                    sales_price=item["monthly_price"],
                    cost_price=item["cost_price"],
                    notes=item["notes"],
                    is_active=True,
                )
                db.add(product)
                db.flush()
                counts["products"] += 1

            if item["name"] == "IB Billing Core":
                billing_core_product = product
            if item["name"] == "IB Audit Shield":
                audit_shield_product = product

            for period, price, suffix in (
                ("monthly", item["monthly_price"], "Monthly"),
                ("yearly", item["yearly_price"], "Yearly"),
            ):
                plan_name = f"{item['name']} {suffix}"
                plan = db.query(Plan).filter(Plan.name == plan_name).first()
                if not plan:
                    plan = Plan(
                        product_id=product.id,
                        name=plan_name,
                        price=price,
                        billing_period=period,
                        min_quantity=1,
                        auto_close=False,
                        can_pause=(period == "monthly"),
                        can_renew=True,
                        is_active=True,
                    )
                    db.add(plan)
                    db.flush()
                    counts["plans"] += 1
                if plan_name == "IB Billing Core Monthly":
                    billing_core_monthly = plan

            for region_code, delta in item["deltas"].items():
                sku = f"{item['sku_prefix']}-{region_code}"
                variant = db.query(ProductVariant).filter(ProductVariant.sku == sku).first()
                if not variant:
                    db.add(
                        ProductVariant(
                            product_id=product.id,
                            sku=sku,
                            name=f"{item['name']} — {REGION_LABELS[region_code]}",
                            price_delta=delta,
                            is_active=True,
                        )
                    )
                    counts["variants"] += 1

        # Non-renewable plan for EXPIRED_SUBSCRIPTION_ACTIVE demo
        legacy_plan = db.query(Plan).filter(Plan.name == "IB Audit Shield Legacy Term").first()
        if not legacy_plan and audit_shield_product:
            legacy_plan = Plan(
                product_id=audit_shield_product.id,
                name="IB Audit Shield Legacy Term",
                price=Decimal("1999.00"),
                billing_period="yearly",
                min_quantity=1,
                auto_close=True,
                can_pause=False,
                can_renew=False,
                is_active=True,
            )
            db.add(legacy_plan)
            db.flush()
            counts["plans"] += 1

        db.commit()

        # 4. DiscountRules (2 valid + 2 Audit Agent anomalies)
        demo_discounts = [
            {
                "code": "SAVE20",
                "name": "Demo 20% Launch Offer",
                "rule_type": "percent",
                "discount_value": Decimal("20.00"),
                "valid_from": today - timedelta(days=30),
                "valid_to": today + timedelta(days=180),
                "usage_limit": 200,
                "times_used": 12,
                "is_active": True,
            },
            {
                "code": "FLAT500",
                "name": "Flat ₹500 Annual Credit",
                "rule_type": "fixed",
                "discount_value": Decimal("500.00"),
                "valid_from": today - timedelta(days=15),
                "valid_to": today + timedelta(days=120),
                "usage_limit": 50,
                "times_used": 4,
                "is_active": True,
            },
            # Rule 1: EXPIRED_DISCOUNT_ACTIVE
            {
                "code": "EXPIRED15",
                "name": "Old Holiday Promo (Expired But Active)",
                "rule_type": "percent",
                "discount_value": Decimal("15.00"),
                "valid_from": today - timedelta(days=120),
                "valid_to": today - timedelta(days=10),
                "usage_limit": 100,
                "times_used": 18,
                "is_active": True,
            },
            # Rule 2: DISCOUNT_LIMIT_EXCEEDED
            {
                "code": "OVERUSE30",
                "name": "Beta Cap Promo (Limit Exceeded)",
                "rule_type": "percent",
                "discount_value": Decimal("30.00"),
                "valid_from": today - timedelta(days=60),
                "valid_to": today + timedelta(days=60),
                "usage_limit": 5,
                "times_used": 9,
                "is_active": True,
            },
        ]
        for d in demo_discounts:
            if not db.query(DiscountRule).filter(DiscountRule.code == d["code"]).first():
                db.add(DiscountRule(applies_to="subscription", **d))
                counts["discounts"] += 1
        db.commit()

        # 5. Subscriptions (healthy + expired non-renewable anomaly + customer2 isolation)
        sub_active = db.query(Subscription).filter(Subscription.number == "SUB-DEMO-ACTIVE").first()
        if not sub_active and billing_core_monthly and billing_core_product:
            sub_active = Subscription(
                number="SUB-DEMO-ACTIVE",
                customer_id=customer.id,
                plan_id=billing_core_monthly.id,
                start_date=today - timedelta(days=90),
                expiry_date=today + timedelta(days=275),
                payment_terms="Net 15",
                status="active",
                notes="Healthy reference subscription for customer@ibauditagent.com",
            )
            db.add(sub_active)
            db.flush()
            db.add(
                SubscriptionLine(
                    subscription_id=sub_active.id,
                    product_id=billing_core_product.id,
                    description="IB Billing Core - Base Seat",
                    quantity=1,
                    unit_price=Decimal("999.00"),
                    tax_rate=Decimal("18.00"),
                    amount=Decimal("999.00"),
                )
            )
            counts["subs"] += 1

        # Rule 3: EXPIRED_SUBSCRIPTION_ACTIVE (non-renewable, active past expiry)
        sub_nonrenew = db.query(Subscription).filter(Subscription.number == "SUB-DEMO-NONRENEW").first()
        if not sub_nonrenew and legacy_plan:
            sub_nonrenew = Subscription(
                number="SUB-DEMO-NONRENEW",
                customer_id=customer.id,
                plan_id=legacy_plan.id,
                start_date=today - timedelta(days=400),
                expiry_date=today - timedelta(days=30),
                payment_terms="Net 15",
                status="active",
                notes="Demo anomaly: non-renewable plan still active past expiry.",
            )
            db.add(sub_nonrenew)
            counts["subs"] += 1

        # Second customer subscription for cross-user RBAC isolation demo
        sub_c2 = db.query(Subscription).filter(Subscription.number == "SUB-DEMO-C2").first()
        if not sub_c2 and billing_core_monthly:
            sub_c2 = Subscription(
                number="SUB-DEMO-C2",
                customer_id=customer2.id,
                plan_id=billing_core_monthly.id,
                start_date=today - timedelta(days=20),
                expiry_date=today + timedelta(days=345),
                payment_terms="Net 15",
                status="active",
                notes="Isolated subscription owned by customer2@ibauditagent.com",
            )
            db.add(sub_c2)
            counts["subs"] += 1
        db.commit()

        # 6. Invoices (1 paid immutable + OVERDUE_UNPAID_INVOICE + INVOICE_TOTAL_MISMATCH)
        if sub_active and billing_core_product:
            # Healthy paid immutable invoice
            inv_paid = db.query(Invoice).filter(
                Invoice.subscription_id == sub_active.id,
                Invoice.billing_period_key == "2026-09",
            ).first()
            if not inv_paid:
                inv_paid = Invoice(
                    subscription_id=sub_active.id,
                    customer_id=customer.id,
                    billing_period_key="2026-09",
                    subtotal=Decimal("999.00"),
                    tax_amount=Decimal("179.82"),
                    total=Decimal("1178.82"),
                    due_date=today - timedelta(days=45),
                    status="confirmed",
                    notes="Paid reference invoice (immutable via DB trigger).",
                )
                db.add(inv_paid)
                db.flush()
                db.add(
                    InvoiceLine(
                        invoice_id=inv_paid.id,
                        product_id=billing_core_product.id,
                        description="IB Billing Core - Base Seat",
                        quantity=1,
                        unit_price=Decimal("999.00"),
                        tax_rate=Decimal("18.00"),
                        net_amount=Decimal("999.00"),
                        tax_amount=Decimal("179.82"),
                        amount=Decimal("1178.82"),
                    )
                )
                db.add(
                    Payment(
                        invoice_id=inv_paid.id,
                        amount=Decimal("1178.82"),
                        method="bank_transfer",
                        payment_date=today - timedelta(days=40),
                        reference="TXN-DEMO-PAID-001",
                        notes="Full settlement for immutability demo",
                    )
                )
                inv_paid.status = "paid"
                counts["invoices"] += 1

            # Rule 4: OVERDUE_UNPAID_INVOICE
            inv_overdue = db.query(Invoice).filter(
                Invoice.subscription_id == sub_active.id,
                Invoice.billing_period_key == "2026-10",
            ).first()
            if not inv_overdue:
                db.add(
                    Invoice(
                        subscription_id=sub_active.id,
                        customer_id=customer.id,
                        billing_period_key="2026-10",
                        subtotal=Decimal("999.00"),
                        tax_amount=Decimal("179.82"),
                        total=Decimal("1178.82"),
                        due_date=today - timedelta(days=14),
                        status="confirmed",
                        notes="Demo anomaly: confirmed invoice overdue by 14 days.",
                    )
                )
                counts["invoices"] += 1

            # Rule 5: INVOICE_TOTAL_MISMATCH (1000 + 180 = 1180 != 1100)
            inv_mismatch = db.query(Invoice).filter(
                Invoice.subscription_id == sub_active.id,
                Invoice.billing_period_key == "2026-11",
            ).first()
            if not inv_mismatch:
                db.add(
                    Invoice(
                        subscription_id=sub_active.id,
                        customer_id=customer.id,
                        billing_period_key="2026-11",
                        subtotal=Decimal("1000.00"),
                        tax_amount=Decimal("180.00"),
                        total=Decimal("1100.00"),
                        due_date=today + timedelta(days=15),
                        status="confirmed",
                        notes="Demo anomaly: intentional math mismatch (expected 1180.00).",
                    )
                )
                counts["invoices"] += 1

        db.commit()
        db_name = settings.DATABASE_URL.rsplit("/", 1)[-1].split("?")[0]
        print(
            f"[OK] Demo dataset ready in {db_name}: "
            f"+{counts['users']} users, +{counts['products']} products, +{counts['plans']} plans, "
            f"+{counts['variants']} region variants, +{counts['discounts']} discounts, "
            f"+{counts['subs']} subscriptions, +{counts['invoices']} invoices."
        )
        print("[OK] Expected Audit Flags on 'Run Audit Scan': 5 distinct rule codes.")
    finally:
        db.close()


if __name__ == "__main__":
    seed_demo_catalog()
