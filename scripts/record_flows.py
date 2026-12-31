"""Record core base-software feature flows for IB Agents as WebM videos (no AI agent usage).

Generates 4 subtitle-free, voiceover-free WebM recordings at 1280x720 in demo-videos/:
  1. 01_auth_flow.webm      - Login, Forgot Password modal, Register + live password policy
  2. 02_admin_flow.webm     - Admin: Dashboard, Products & Plans, Subscriptions, Invoices, Payments
  3. 03_staff_flow.webm     - Staff: Dashboard (no admin CTA), Products (view-only), Subscriptions, Invoices, Payments
  4. 04_customer_flow.webm  - Customer: My Subscriptions, My Invoices (+ preview), RBAC redirect check

All flows are non-destructive (browse, filter, sort, toggle tabs, open & close modals).
Run with: backend\\.venv\\Scripts\\python.exe scripts\\record_flows.py
"""
from __future__ import annotations

import shutil
import time
from pathlib import Path
from playwright.sync_api import sync_playwright, Page, Browser

BASE_URL = "http://localhost:5173"
VIEWPORT = {"width": 1280, "height": 720}
ROOT_DIR = Path(__file__).resolve().parent.parent
OUT_DIR = ROOT_DIR / "docs" / "videos"
TMP_DIR = OUT_DIR / "_tmp"

# Subtle animated click ripple + pointer dot injected on every navigation
CURSOR_JS = r"""
(() => {
  if (window.__demoCursorInstalled) return;
  window.__demoCursorInstalled = true;

  const style = document.createElement('style');
  style.textContent = `
    #__demo_cursor {
      position: fixed;
      width: 14px;
      height: 14px;
      border-radius: 50%;
      background: rgba(16, 185, 129, 0.85);
      border: 2px solid #ffffff;
      box-shadow: 0 2px 6px rgba(0, 0, 0, 0.35);
      pointer-events: none;
      z-index: 999999;
      transform: translate(-50%, -50%);
      transition: transform 0.08s ease;
      left: -40px;
      top: -40px;
    }
    .__demo_ripple {
      position: fixed;
      width: 16px;
      height: 16px;
      border-radius: 50%;
      border: 2.5px solid rgba(16, 185, 129, 0.9);
      pointer-events: none;
      z-index: 999998;
      transform: translate(-50%, -50%) scale(0.8);
      animation: __demo_ripple_anim 0.48s ease-out forwards;
    }
    @keyframes __demo_ripple_anim {
      0% { opacity: 0.95; transform: translate(-50%, -50%) scale(0.8); }
      100% { opacity: 0; transform: translate(-50%, -50%) scale(3.2); }
    }
  `;
  (document.head || document.documentElement).appendChild(style);

  const ensureCursor = () => {
    let dot = document.getElementById('__demo_cursor');
    if (!dot && document.body) {
      dot = document.createElement('div');
      dot.id = '__demo_cursor';
      document.body.appendChild(dot);
    }
    return dot;
  };

  document.addEventListener('mousemove', (e) => {
    const dot = ensureCursor();
    if (dot) {
      dot.style.left = e.clientX + 'px';
      dot.style.top = e.clientY + 'px';
    }
  }, true);

  document.addEventListener('mousedown', (e) => {
    const dot = ensureCursor();
    if (dot) {
      dot.style.left = e.clientX + 'px';
      dot.style.top = e.clientY + 'px';
      dot.style.transform = 'translate(-50%, -50%) scale(0.75)';
    }
    if (document.body) {
      const r = document.createElement('div');
      r.className = '__demo_ripple';
      r.style.left = e.clientX + 'px';
      r.style.top = e.clientY + 'px';
      document.body.appendChild(r);
      setTimeout(() => r.remove(), 520);
    }
  }, true);

  document.addEventListener('mouseup', () => {
    const dot = document.getElementById('__demo_cursor');
    if (dot) dot.style.transform = 'translate(-50%, -50%) scale(1)';
  }, true);

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', ensureCursor);
  } else {
    ensureCursor();
  }
})();
"""


def pause(page: Page, ms: int = 850) -> None:
    page.wait_for_timeout(ms)


def move_and_click(page: Page, locator, after_ms: int = 850) -> None:
    """Smoothly glide mouse to element center and click so the viewer sees the action."""
    locator.first.scroll_into_view_if_needed()
    box = locator.first.bounding_box()
    if box:
        x = box["x"] + box["width"] / 2
        y = box["y"] + box["height"] / 2
        page.mouse.move(x, y, steps=12)
        page.wait_for_timeout(160)
    locator.first.click()
    pause(page, after_ms)


def record_flow(browser: Browser, output_name: str, flow_fn) -> Path:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    run_tmp = TMP_DIR / output_name
    if run_tmp.exists():
        shutil.rmtree(run_tmp)
    run_tmp.mkdir(parents=True, exist_ok=True)

    context = browser.new_context(
        viewport=VIEWPORT,
        record_video_dir=str(run_tmp),
        record_video_size=VIEWPORT,
    )
    context.add_init_script(CURSOR_JS)
    page = context.new_page()
    video = page.video

    try:
        print(f"[REC] Starting {output_name} ...")
        flow_fn(page)
        pause(page, 600)
    finally:
        context.close()

    raw_path = Path(video.path())
    final_path = OUT_DIR / f"{output_name}.webm"
    if final_path.exists():
        final_path.unlink()
    shutil.move(str(raw_path), str(final_path))
    shutil.rmtree(run_tmp, ignore_errors=True)
    size_kb = final_path.stat().st_size / 1024
    print(f"[OK]  Saved {final_path.relative_to(ROOT_DIR)} ({size_kb:,.1f} KB)")
    return final_path


def login_via_ui(page: Page, email: str, password: str, demo_button_text: str | None = None) -> None:
    page.goto(f"{BASE_URL}/login", wait_until="networkidle")
    pause(page, 900)
    if demo_button_text:
        move_and_click(page, page.get_by_role("button", name=demo_button_text), after_ms=650)
    else:
        page.fill("#login-email", email)
        page.wait_for_timeout(300)
        page.fill("#login-password", password)
        page.wait_for_timeout(300)
    move_and_click(page, page.get_by_role("button", name="Sign In"), after_ms=1400)


def logout_via_ui(page: Page) -> None:
    btn = page.locator('header button[aria-label="Logout"]')
    if btn.count() > 0 and btn.first.is_visible():
        move_and_click(page, btn, after_ms=1000)


def flow_auth(page: Page) -> None:
    page.goto(f"{BASE_URL}/login", wait_until="networkidle")
    pause(page, 1000)

    # Forgot Password modal preview
    move_and_click(page, page.get_by_role("button", name="Forgot Password?"), after_ms=1000)
    page.keyboard.press("Escape")
    pause(page, 700)

    # Navigate to Register page
    move_and_click(page, page.get_by_role("link", name="Register new account"), after_ms=1000)

    # Demonstrate live password policy checks (non-destructive)
    pw_input = page.locator('input[type="password"]')
    move_and_click(page, pw_input, after_ms=250)
    pw_input.type("Pass@2026!", delay=80)
    pause(page, 1100)

    # Show role selector options
    role_select = page.locator("select")
    move_and_click(page, role_select, after_ms=350)
    role_select.select_option("staff")
    pause(page, 600)
    role_select.select_option("admin")
    pause(page, 600)
    role_select.select_option("customer")
    pause(page, 700)

    # Return to Login
    login_link = page.locator('header a[href="/login"]')
    if login_link.count() > 0 and login_link.first.is_visible():
        move_and_click(page, login_link, after_ms=900)
    else:
        page.goto(f"{BASE_URL}/login", wait_until="networkidle")
        pause(page, 900)


def flow_admin(page: Page) -> None:
    login_via_ui(page, "admin@ibauditagent.com", "Admin@1234", demo_button_text="Admin")
    pause(page, 1000)

    # Brief scroll on Dashboard
    page.mouse.wheel(0, 260)
    pause(page, 900)
    page.mouse.wheel(0, -260)
    pause(page, 700)

    # Products & Plans
    move_and_click(page, page.locator('header nav a[href="/products"]'), after_ms=1100)
    for label in ["Monthly", "Yearly", "All"]:
        btn = page.get_by_role("button", name=label, exact=False).filter(has_text=f"{label} (")
        if btn.count() > 0:
            move_and_click(page, btn, after_ms=650)

    # Switch to Products tab
    products_tab = page.get_by_role("tab").filter(has_text="Products")
    if products_tab.count() > 0:
        move_and_click(page, products_tab, after_ms=1000)
    else:
        move_and_click(page, page.get_by_role("button").filter(has_text="Products ("), after_ms=1000)

    # Open & close Add Product modal (non-destructive)
    add_prod_btn = page.get_by_role("button", name="Add Product")
    if add_prod_btn.count() > 0:
        move_and_click(page, add_prod_btn, after_ms=1000)
        page.keyboard.press("Escape")
        pause(page, 600)

    # Subscriptions
    move_and_click(page, page.locator('header nav a[href="/subscriptions"]'), after_ms=1100)
    for st in ["draft", "quotation", "confirmed", "active", "All Statuses"]:
        btn = page.get_by_role("button", name=st, exact=True)
        if btn.count() > 0 and btn.first.is_visible():
            move_and_click(page, btn, after_ms=600)

    # Open & close New Subscription modal (non-destructive)
    new_sub_btn = page.get_by_role("button", name="New Subscription")
    if new_sub_btn.count() > 0:
        move_and_click(page, new_sub_btn, after_ms=1000)
        cancel_btn = page.get_by_role("button", name="Cancel")
        if cancel_btn.count() > 0:
            move_and_click(page, cancel_btn, after_ms=600)
        else:
            page.keyboard.press("Escape")
            pause(page, 600)

    # Invoices
    move_and_click(page, page.locator('header nav a[href="/invoices"]'), after_ms=1100)
    for st in ["draft", "confirmed", "paid", "All"]:
        btn = page.get_by_role("button", name=st, exact=True)
        if btn.count() > 0 and btn.first.is_visible():
            move_and_click(page, btn, after_ms=600)
    overdue_btn = page.get_by_role("button", name="Show Overdue Invoices")
    if overdue_btn.count() > 0:
        move_and_click(page, overdue_btn, after_ms=950)
        move_and_click(page, overdue_btn, after_ms=600)

    # Open & close Generate Period Invoice modal (non-destructive)
    gen_btn = page.get_by_role("button", name="Generate Period Invoice")
    if gen_btn.count() > 0:
        move_and_click(page, gen_btn, after_ms=1000)
        page.keyboard.press("Escape")
        pause(page, 600)

    # Payments
    move_and_click(page, page.locator('header nav a[href="/payments"]'), after_ms=1100)
    pay_log_tab = page.get_by_role("tab").filter(has_text="Payments Log")
    if pay_log_tab.count() > 0:
        move_and_click(page, pay_log_tab, after_ms=1000)
    else:
        move_and_click(page, page.get_by_role("button").filter(has_text="Payments Log"), after_ms=1000)

    search_box = page.locator('input[type="search"]')
    if search_box.count() > 0:
        move_and_click(page, search_box, after_ms=250)
        search_box.type("bank_transfer", delay=70)
        pause(page, 950)
        search_box.fill("")
        pause(page, 500)

    # Toggle theme briefly on Dashboard
    move_and_click(page, page.locator('header nav a[href="/"]'), after_ms=900)
    theme_btn = page.locator('header button[aria-label="Toggle theme"]')
    if theme_btn.count() > 0:
        move_and_click(page, theme_btn, after_ms=1000)
        move_and_click(page, theme_btn, after_ms=900)

    logout_via_ui(page)


def flow_staff(page: Page) -> None:
    login_via_ui(page, "staff@ibauditagent.com", "Staff@1234", demo_button_text="Staff")
    pause(page, 1100)

    # Products (view-only for staff — no Add Plan / Add Product buttons)
    move_and_click(page, page.locator('header nav a[href="/products"]'), after_ms=1100)
    products_tab = page.get_by_role("tab").filter(has_text="Products")
    if products_tab.count() > 0:
        move_and_click(page, products_tab, after_ms=1000)

    # Subscriptions
    move_and_click(page, page.locator('header nav a[href="/subscriptions"]'), after_ms=1100)
    for st in ["confirmed", "active", "All Statuses"]:
        btn = page.get_by_role("button", name=st, exact=True)
        if btn.count() > 0 and btn.first.is_visible():
            move_and_click(page, btn, after_ms=650)

    # Invoices
    move_and_click(page, page.locator('header nav a[href="/invoices"]'), after_ms=1100)
    overdue_btn = page.get_by_role("button", name="Show Overdue Invoices")
    if overdue_btn.count() > 0:
        move_and_click(page, overdue_btn, after_ms=950)
        move_and_click(page, overdue_btn, after_ms=600)

    # Payments
    move_and_click(page, page.locator('header nav a[href="/payments"]'), after_ms=1100)
    pay_log_tab = page.get_by_role("tab").filter(has_text="Payments Log")
    if pay_log_tab.count() > 0:
        move_and_click(page, pay_log_tab, after_ms=1000)

    logout_via_ui(page)


def flow_customer(page: Page) -> None:
    login_via_ui(page, "customer@ibauditagent.com", "Customer@1234", demo_button_text="Customer")
    # Skip /ib-agent completely (no AI agent usage) — go directly to base customer portal pages
    page.goto(f"{BASE_URL}/subscriptions", wait_until="networkidle")
    pause(page, 1200)

    active_btn = page.get_by_role("button", name="active", exact=True)
    if active_btn.count() > 0 and active_btn.first.is_visible():
        move_and_click(page, active_btn, after_ms=900)
    all_btn = page.get_by_role("button", name="All Statuses", exact=True)
    if all_btn.count() > 0 and all_btn.first.is_visible():
        move_and_click(page, all_btn, after_ms=750)

    # My Invoices + Invoice preview modal
    page.goto(f"{BASE_URL}/invoices", wait_until="networkidle")
    pause(page, 1200)
    view_btn = page.get_by_role("button", name="View").first
    if view_btn.count() > 0 and view_btn.is_visible():
        move_and_click(page, view_btn, after_ms=1400)
        page.keyboard.press("Escape")
        pause(page, 700)

    # RBAC guard check: customer blocked from /payments
    page.goto(f"{BASE_URL}/payments", wait_until="networkidle")
    pause(page, 900)
    # Return to /subscriptions before logout
    page.goto(f"{BASE_URL}/subscriptions", wait_until="networkidle")
    pause(page, 800)

    logout_via_ui(page)


def main() -> None:
    start = time.time()
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        try:
            record_flow(browser, "01_auth_flow", flow_auth)
            record_flow(browser, "02_admin_flow", flow_admin)
            record_flow(browser, "03_staff_flow", flow_staff)
            record_flow(browser, "04_customer_flow", flow_customer)
        finally:
            browser.close()
    shutil.rmtree(TMP_DIR, ignore_errors=True)
    print(f"[DONE] All 4 WebM recordings finished in {time.time() - start:.1f}s")


if __name__ == "__main__":
    main()
