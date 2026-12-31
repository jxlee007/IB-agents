"""Idempotent seed script creating 15 multi-region demo customers (5 IN, 5 US, 5 EU).

Each customer gets region-coded email, realistic tax ID (GSTIN / EIN / VAT ID),
an active Subscription, and 2 Invoices (1 PAID for receipt testing, 1 CONFIRMED ready to pay).

Run:
    backend\\.venv\\Scripts\\python.exe -m backend.scripts.seed_regions
"""
from datetime import date, timedelta
from decimal import Decimal

from backend.app.core.database import SessionLocal, create_tables
from backend.app.core.security import hash_password
from backend.app.models.invoice import Invoice, InvoiceLine
from backend.app.models.payment import Payment
from backend.app.models.plan import Plan
from backend.app.models.product import Product
from backend.app.models.subscription import Subscription, SubscriptionLine
from backend.app.models.user import User

DEMO_PASSWORD = "Demo@1234"

SEED_CUSTOMERS = [
    # India (GSTIN)
    ("aarav.in@demo.local", "Aarav Mehta", "IN", "27AABCU9603R1ZM"),
    ("priya.in@demo.local", "Priya Sharma", "IN", "29ABCDE1234F1Z5"),
    ("rohan.in@demo.local", "Rohan Kulkarni", "IN", "07AACCK5678M1Z2"),
    ("ananya.in@demo.local", "Ananya Iyer", "IN", "33AAACA4321D1Z8"),
    ("vikram.in@demo.local", "Vikram Patel", "IN", "24AADCP8765K1Z1"),
    # United States (EIN)
    ("alex.us@demo.local", "Alex Morgan", "US", "12-3456789"),
    ("maya.us@demo.local", "Maya Lin", "US", "98-7654321"),
    ("jordan.us@demo.local", "Jordan Brooks", "US", "45-2319876"),
    ("chloe.us@demo.local", "Chloe Bennett", "US", "67-8901234"),
    ("ethan.us@demo.local", "Ethan Carter", "US", "34-5678901"),
    # European Union (VAT ID)
    ("lukas.eu@demo.local", "Lukas Weber", "EU", "DE123456789"),
    ("sofia.eu@demo.local", "Sofia Rossi", "EU", "IT12345678901"),
    ("claire.eu@demo.local", "Claire Dubois", "EU", "FR40303265045"),
    ("mikkel.eu@demo.local", "Mikkel Jensen", "EU", "DK12345678"),
    ("elena.eu@demo.local", "Elena Navarro", "EU", "ESA12345678"),
]

REGION_PRICING = {
    "IN": (Decimal("1200.00"), Decimal("18.00")),
    "US": (Decimal("49.00"), Decimal("8.00")),
    "EU": (Decimal("45.00"), Decimal("20.00")),
}


def run_seed() -> None:
    create_tables()
    db = SessionLocal()
    created_users = 0
    try:
        # Ensure at least 1 product & plan exist to attach subscriptions cleanly
        product = db.query(Product).order_by(Product.id.asc()).first()
        if not product:
            product = Product(
                name="IB Cloud Billing Suite",
                product_type="software",
                sales_price=Decimal("1200.00"),
                cost_price=Decimal("300.00"),
                is_active=True,
            )
            db.add(product)
            db.commit()
            db.refresh(product)

        plan = db.query(Plan).filter(Plan.product_id == product.id).order_by(Plan.id.asc()).first()
        if not plan:
            plan = Plan(
                product_id=product.id,
                name="IB Cloud Monthly",
                price=Decimal("1200.00"),
                billing_period="monthly",
                is_active=True,
            )
            db.add(plan)
            db.commit()
            db.refresh(plan)

        pw_hash = hash_password(DEMO_PASSWORD)
        today = date.today()
        prev_period = (today.replace(day=1) - timedelta(days=1)).strftime("%Y-%m")
        curr_period = today.strftime("%Y-%m")

        for idx, (email, full_name, region, tax_id) in enumerate(SEED_CUSTOMERS, start=1):
            user = db.query(User).filter(User.email == email).first()
            if not user:
                user = User(
                    email=email,
                    hashed_password=pw_hash,
                    full_name=full_name,
                    role="customer",
                    region=region,
                    tax_id=tax_id,
                    is_active="Y",
                )
                db.add(user)
                db.commit()
                db.refresh(user)
                created_users += 1
            elif user.region != region or not user.tax_id:
                user.region = region
                user.tax_id = tax_id
                db.commit()

            sub_number = f"SUB-{region}-{idx:03d}"
            sub = db.query(Subscription).filter(Subscription.number == sub_number).first()
            unit_price, tax_rate = REGION_PRICING[region]
            qty = 2 + (idx % 3)
            net_amount = (unit_price * qty).quantize(Decimal("0.01"))
            tax_amount = (net_amount * tax_rate / Decimal("100")).quantize(Decimal("0.01"))
            total_amount = (net_amount + tax_amount).quantize(Decimal("0.01"))

            if not sub:
                sub = Subscription(
                    number=sub_number,
                    customer_id=user.id,
                    plan_id=plan.id,
                    start_date=today - timedelta(days=35),
                    payment_terms="Net 15",
                    status="active",
                    notes=f"Seeded {region} demo subscription",
                )
                db.add(sub)
                db.flush()
                db.add(
                    SubscriptionLine(
                        subscription_id=sub.id,
                        product_id=product.id,
                        description=f"{plan.name} ({region})",
                        quantity=qty,
                        unit_price=unit_price,
                        tax_rate=tax_rate,
                        amount=net_amount,
                    )
                )
                db.commit()
                db.refresh(sub)

            # Previous period PAID invoice (for receipt download/print testing)
            if not db.query(Invoice).filter(
                Invoice.subscription_id == sub.id,
                Invoice.billing_period_key == prev_period,
            ).first():
                paid_inv = Invoice(
                    subscription_id=sub.id,
                    customer_id=user.id,
                    billing_period_key=prev_period,
                    subtotal=net_amount,
                    tax_amount=tax_amount,
                    total=total_amount,
                    due_date=today - timedelta(days=15),
                    status="confirmed",
                    notes=f"{region} tax-compliant paid invoice",
                )
                db.add(paid_inv)
                db.flush()
                db.add(
                    InvoiceLine(
                        invoice_id=paid_inv.id,
                        product_id=product.id,
                        description=f"{plan.name} ({region})",
                        quantity=qty,
                        unit_price=unit_price,
                        tax_rate=tax_rate,
                        discount_amount=Decimal("0.00"),
                        net_amount=net_amount,
                        tax_amount=tax_amount,
                        amount=total_amount,
                    )
                )
                db.add(
                    Payment(
                        invoice_id=paid_inv.id,
                        amount=total_amount,
                        payment_date=today - timedelta(days=16),
                        method="bank_transfer",
                        reference=f"SEED-{region}-{idx:03d}",
                    )
                )
                paid_inv.status = "paid"
                db.commit()

            # Current period CONFIRMED invoice (ready for live Pay Invoice demo)
            if not db.query(Invoice).filter(
                Invoice.subscription_id == sub.id,
                Invoice.billing_period_key == curr_period,
            ).first():
                curr_inv = Invoice(
                    subscription_id=sub.id,
                    customer_id=user.id,
                    billing_period_key=curr_period,
                    subtotal=net_amount,
                    tax_amount=tax_amount,
                    total=total_amount,
                    due_date=today + timedelta(days=15),
                    status="confirmed",
                    notes=f"{region} invoice ready for payment",
                )
                db.add(curr_inv)
                db.flush()
                db.add(
                    InvoiceLine(
                        invoice_id=curr_inv.id,
                        product_id=product.id,
                        description=f"{plan.name} ({region})",
                        quantity=qty,
                        unit_price=unit_price,
                        tax_rate=tax_rate,
                        discount_amount=Decimal("0.00"),
                        net_amount=net_amount,
                        tax_amount=tax_amount,
                        amount=total_amount,
                    )
                )
                db.commit()

        print(f"Seed complete: {created_users} new multi-region customer(s) created (15 total ensured: 5 IN, 5 US, 5 EU).")
        print(f"Demo password for seeded customers: {DEMO_PASSWORD}")
    finally:
        db.close()


if __name__ == "__main__":
    run_seed()
