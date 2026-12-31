"""Invoice & Paid Receipt PDF generation service using ReportLab.
Pure presentation function supporting IN (GSTIN / INR), US (EIN / USD), and EU (VAT ID / EUR).
"""
import io
from decimal import Decimal
from typing import Optional
from reportlab.lib.pagesizes import letter
from reportlab.lib import colors
from reportlab.lib.units import inch
from reportlab.platypus import (
    SimpleDocTemplate,
    Paragraph,
    Spacer,
    Table,
    TableStyle,
)
from reportlab.lib.styles import getSampleStyleSheet, ParagraphStyle

REGION_TAX_PROFILES: dict[str, dict[str, str]] = {
    "IN": {
        "currency": "INR",
        "symbol": "Rs.",  # Helvetica built-in lacks ₹ glyph; renders reliably in all PDF viewers
        "display_currency": "INR (Rs.)",
        "tax_label": "GST",
        "seller_tax_id_label": "GSTIN",
        "seller_tax_id": "09AAACB1234F1Z5",
        "customer_tax_label": "Customer GSTIN",
        "note": "Includes applicable CGST/SGST. Indian tax-compliant invoice.",
    },
    "US": {
        "currency": "USD",
        "symbol": "$",
        "display_currency": "USD ($)",
        "tax_label": "Sales Tax",
        "seller_tax_id_label": "EIN",
        "seller_tax_id": "12-3456789",
        "customer_tax_label": "Customer Tax ID / EIN",
        "note": "Sales tax calculated per applicable US state rules.",
    },
    "EU": {
        "currency": "EUR",
        "symbol": "EUR ",
        "display_currency": "EUR",
        "tax_label": "VAT",
        "seller_tax_id_label": "VAT ID",
        "seller_tax_id": "EU372012345",
        "customer_tax_label": "Customer VAT ID",
        "note": "EU VAT-compliant invoice / reverse charge where applicable.",
    },
}


def resolve_invoice_region(invoice, override: Optional[str] = None) -> str:
    """Resolve bill region: explicit override > customer.region > variant SKU suffix > 'IN'."""
    if override and override.upper() in REGION_TAX_PROFILES:
        return override.upper()
    customer = getattr(invoice, "customer", None)
    cust_region = (getattr(customer, "region", None) or "").upper() if customer else ""
    if cust_region in REGION_TAX_PROFILES:
        return cust_region
    sub = getattr(invoice, "subscription", None)
    for line in getattr(sub, "lines", []) or []:
        variant = getattr(line, "variant", None)
        sku = (getattr(variant, "sku", "") or "").upper()
        for r in ("EU", "US", "IN"):
            if sku.endswith(f"-{r}"):
                return r
    return "IN"


def render_invoice_pdf(invoice, region: Optional[str] = None) -> bytes:
    """Render invoice or PAID RECEIPT to PDF bytes using stored DB values without recalculation."""
    reg = resolve_invoice_region(invoice, override=region)
    prof = REGION_TAX_PROFILES[reg]
    sym = prof["symbol"]

    buffer = io.BytesIO()
    doc = SimpleDocTemplate(
        buffer,
        pagesize=letter,
        leftMargin=36,
        rightMargin=36,
        topMargin=36,
        bottomMargin=36,
    )

    styles = getSampleStyleSheet()
    forest = colors.HexColor("#2f4539")
    terracotta = colors.HexColor("#b35f3b")
    sage = colors.HexColor("#dfe6de")
    ink = colors.HexColor("#161e1a")
    muted = colors.HexColor("#4a524c")

    title_style = ParagraphStyle("InvoiceTitle", parent=styles["Heading1"], fontName="Helvetica-Bold", fontSize=20, leading=24, textColor=ink)
    subtitle_style = ParagraphStyle("InvoiceSubtitle", parent=styles["Normal"], fontName="Helvetica", fontSize=9, leading=12, textColor=muted)
    header_style = ParagraphStyle("TableHeader", parent=styles["Normal"], fontName="Helvetica-Bold", fontSize=8, leading=10, textColor=colors.white)
    cell_style = ParagraphStyle("TableCell", parent=styles["Normal"], fontName="Helvetica", fontSize=8, leading=10, textColor=ink)
    cell_right_style = ParagraphStyle("TableCellRight", parent=styles["Normal"], fontName="Helvetica", fontSize=8, leading=10, alignment=2, textColor=ink)
    total_label_style = ParagraphStyle("TotalLabel", parent=styles["Normal"], fontName="Helvetica-Bold", fontSize=9, leading=12, alignment=2, textColor=muted)
    grand_total_style = ParagraphStyle("GrandTotal", parent=styles["Normal"], fontName="Helvetica-Bold", fontSize=11, leading=14, alignment=2, textColor=forest)

    story = []

    customer = getattr(invoice, "customer", None)
    customer_name = "Customer"
    customer_email = ""
    customer_tax_id = ""
    if customer:
        customer_name = getattr(customer, "full_name", "") or getattr(customer, "email", "Customer")
        customer_email = getattr(customer, "email", "")
        customer_tax_id = getattr(customer, "tax_id", "") or ""
    elif hasattr(invoice, "customer_id"):
        customer_name = f"Customer #{invoice.customer_id}"

    inv_number = f"INV-{invoice.id}"
    inv_status = (getattr(invoice, "status", "draft") or "draft").upper()
    is_paid = inv_status == "PAID"
    doc_label = "PAID RECEIPT" if is_paid else "INVOICE"
    billing_period = getattr(invoice, "billing_period_key", "N/A")
    due_date = str(getattr(invoice, "due_date", "Upon Receipt"))

    status_color = "#2f4539" if is_paid else "#b35f3b"
    cust_tax_line = (
        f"<br/>{prof['customer_tax_label']}: <b>{customer_tax_id}</b>" if customer_tax_id else ""
    )

    header_data = [
        [
            Paragraph("<b>IB Agents</b>", title_style),
            Paragraph(
                f"<b>{doc_label}: {inv_number}</b>",
                ParagraphStyle("InvNum", parent=title_style, alignment=2, fontSize=16, leading=20, textColor=colors.HexColor(status_color)),
            ),
        ],
        [
            Paragraph(
                f"IB Agents Inc. • 100 Innovation Park, Tech Hub<br/>"
                f"support@invoicebilling.local • <b>{prof['seller_tax_id_label']}: {prof['seller_tax_id']}</b>",
                subtitle_style,
            ),
            Paragraph(
                f"Status: <b>{inv_status}</b><br/>Period: <b>{billing_period}</b><br/>"
                f"Due: <b>{due_date}</b>",
                ParagraphStyle("Meta", parent=subtitle_style, alignment=2),
            ),
        ],
        [
            Paragraph(
                f"<b>Billed To ({reg}):</b><br/>{customer_name}<br/>{customer_email}{cust_tax_line}",
                subtitle_style,
            ),
            Paragraph(
                f"Currency: <b>{prof['display_currency']}</b><br/>Region Format: <b>{reg}</b>",
                ParagraphStyle("Curr", parent=subtitle_style, alignment=2),
            ),
        ],
    ]

    header_table = Table(header_data, colWidths=[3.8 * inch, 3.8 * inch])
    header_table.setStyle(TableStyle([
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
        ("TOPPADDING", (0, 0), (-1, -1), 2),
    ]))
    story.append(header_table)
    story.append(Spacer(1, 14))

    # 2. Collect line items with fallback to subscription lines / plan so Product Name is never blank
    raw_lines = list(getattr(invoice, "lines", None) or [])
    items_to_render: list[dict[str, str]] = []
    if raw_lines:
        for line in raw_lines:
            prod = getattr(line, "product", None)
            prod_name = getattr(prod, "name", "") if prod else ""
            desc = getattr(line, "description", "") or ""
            label = prod_name if not desc else (f"{prod_name} — {desc}" if prod_name and prod_name.lower() not in desc.lower() else desc)
            items_to_render.append({
                "name": label or "Subscription Service",
                "qty": str(getattr(line, "quantity", 1)),
                "unit_price": f"{sym}{Decimal(str(getattr(line, 'unit_price', 0))):.2f}",
                "discount": f"{sym}{Decimal(str(getattr(line, 'discount_amount', 0))):.2f}",
                "tax_rate": f"{Decimal(str(getattr(line, 'tax_rate', 0)))}%",
                "amount": f"{sym}{Decimal(str(getattr(line, 'amount', 0))):.2f}",
            })
    else:
        sub = getattr(invoice, "subscription", None)
        sub_lines = list(getattr(sub, "lines", None) or []) if sub else []
        if sub_lines:
            for sl in sub_lines:
                prod = getattr(sl, "product", None)
                prod_name = getattr(prod, "name", "") if prod else ""
                desc = getattr(sl, "description", "") or ""
                label = prod_name if not desc else (f"{prod_name} — {desc}" if prod_name and prod_name.lower() not in desc.lower() else desc)
                items_to_render.append({
                    "name": label or "Subscription Service",
                    "qty": str(getattr(sl, "quantity", 1)),
                    "unit_price": f"{sym}{Decimal(str(getattr(sl, 'unit_price', 0))):.2f}",
                    "discount": f"{sym}0.00",
                    "tax_rate": f"{Decimal(str(getattr(sl, 'tax_rate', 0)))}%",
                    "amount": f"{sym}{Decimal(str(getattr(sl, 'amount', 0))):.2f}",
                })
        else:
            plan = getattr(sub, "plan", None) if sub else None
            plan_prod = getattr(plan, "product", None) if plan else None
            plan_name = getattr(plan, "name", "") if plan else ""
            prod_name = getattr(plan_prod, "name", "") if plan_prod else ""
            label = " — ".join(p for p in (prod_name, plan_name) if p) or f"Subscription ({billing_period})"
            items_to_render.append({
                "name": label,
                "qty": "1",
                "unit_price": f"{sym}{Decimal(str(getattr(invoice, 'subtotal', 0))):.2f}",
                "discount": f"{sym}0.00",
                "tax_rate": "Included" if Decimal(str(getattr(invoice, "tax_amount", 0))) > 0 else "0%",
                "amount": f"{sym}{Decimal(str(getattr(invoice, 'total', 0))):.2f}",
            })

    # Render spacious line-item cards: ONLY 2 pieces of info per row
    kv_label_style = ParagraphStyle("KvLabel", parent=cell_style, fontName="Helvetica-Bold", fontSize=9, leading=13, textColor=muted)
    kv_val_style = ParagraphStyle("KvVal", parent=cell_style, fontName="Helvetica", fontSize=9.5, leading=13, textColor=ink)

    for idx, item in enumerate(items_to_render, start=1):
        block_data = [
            [
                Paragraph(f"ITEM #{idx}", header_style),
                Paragraph(f"<b>{item['amount']}</b>", ParagraphStyle("ItemAmt", parent=header_style, alignment=2)),
            ],
            [
                Paragraph("<b>Product / Service</b>", kv_label_style),
                Paragraph(f"<b>{item['name']}</b>", kv_val_style),
            ],
            [
                Paragraph(f"<b>Quantity:</b> {item['qty']}", kv_val_style),
                Paragraph(f"<b>Unit Price:</b> {item['unit_price']}", ParagraphStyle("KvR1", parent=kv_val_style, alignment=2)),
            ],
            [
                Paragraph(f"<b>Discount:</b> {item['discount']}", kv_val_style),
                Paragraph(f"<b>Tax Rate ({prof['tax_label']}):</b> {item['tax_rate']}", ParagraphStyle("KvR2", parent=kv_val_style, alignment=2)),
            ],
        ]
        item_table = Table(block_data, colWidths=[3.8 * inch, 3.8 * inch])
        item_table.setStyle(TableStyle([
            ("BACKGROUND", (0, 0), (-1, 0), forest),
            ("BACKGROUND", (0, 1), (-1, 1), colors.HexColor("#f6f6ee")),
            ("BACKGROUND", (0, 2), (-1, -1), colors.white),
            ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
            ("TOPPADDING", (0, 0), (-1, -1), 7),
            ("BOTTOMPADDING", (0, 0), (-1, -1), 7),
            ("LEFTPADDING", (0, 0), (-1, -1), 10),
            ("RIGHTPADDING", (0, 0), (-1, -1), 10),
            ("LINEBELOW", (0, 1), (-1, -2), 0.5, colors.HexColor("#e4e3dc")),
            ("BOX", (0, 0), (-1, -1), 0.6, colors.HexColor("#d8d7cf")),
        ]))
        story.append(item_table)
        story.append(Spacer(1, 10))
    story.append(Spacer(1, 6))

    subtotal_val = f"{Decimal(str(getattr(invoice, 'subtotal', 0))):.2f}"
    tax_val = f"{Decimal(str(getattr(invoice, 'tax_amount', 0))):.2f}"
    total_val = f"{Decimal(str(getattr(invoice, 'total', 0))):.2f}"
    total_heading = "Amount Paid:" if is_paid else "Grand Total:"

    totals_data = [
        [Paragraph("Subtotal:", total_label_style), Paragraph(f"{sym}{subtotal_val}", cell_right_style)],
        [Paragraph(f"Taxes ({prof['tax_label']}):", total_label_style), Paragraph(f"{sym}{tax_val}", cell_right_style)],
        [Paragraph(f"<b>{total_heading}</b>", grand_total_style), Paragraph(f"<b>{sym}{total_val}</b>", grand_total_style)],
    ]
    totals_table = Table(totals_data, colWidths=[6.2 * inch, 1.4 * inch])
    totals_table.setStyle(TableStyle([
        ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
        ("TOPPADDING", (0, 0), (-1, -1), 3),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 3),
        ("LINEABOVE", (0, 2), (-1, 2), 1, terracotta if is_paid else forest),
    ]))
    story.append(totals_table)
    story.append(Spacer(1, 16))

    if is_paid:
        badge_table = Table(
            [[Paragraph("<b>PAYMENT RECEIVED — THIS RECEIPT IS IMMUTABLE AND ARCHIVED.</b>", ParagraphStyle("PaidNote", parent=subtitle_style, textColor=forest, alignment=1))]],
            colWidths=[7.6 * inch],
        )
        badge_table.setStyle(TableStyle([
            ("BACKGROUND", (0, 0), (-1, -1), sage),
            ("BOX", (0, 0), (-1, -1), 0.75, forest),
            ("TOPPADDING", (0, 0), (-1, -1), 6),
            ("BOTTOMPADDING", (0, 0), (-1, -1), 6),
        ]))
        story.append(badge_table)
        story.append(Spacer(1, 12))

    footer_text = Paragraph(
        f"{prof['note']}<br/>"
        "Thank you for choosing IB Agents · Powered by PostgreSQL.",
        subtitle_style,
    )
    story.append(footer_text)

    doc.build(story)
    pdf_bytes = buffer.getvalue()
    buffer.close()
    return pdf_bytes
