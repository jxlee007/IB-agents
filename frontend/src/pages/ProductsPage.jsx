import React, { useEffect, useState } from "react";
import {
  getProducts,
  createProduct,
  getPlans,
  createPlan,
  getCurrentUser,
} from "../services/api";
import notify from "../services/notify";
import { SkeletonCardGrid } from "../components/Skeleton";
import SegmentedTabs from "../components/SegmentedTabs";
import SortableHeader from "../components/SortableHeader";
import { useSort } from "../utils/useSort";
import { Package, Plus, Calendar } from "lucide-react";

export default function ProductsPage() {
  const [products, setProducts] = useState([]);
  const [plans, setPlans] = useState([]);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState("plans");
  const [periodFilter, setPeriodFilter] = useState("");
  const user = getCurrentUser();
  const { sortedItems: sortedProducts, sortKey: prodSortKey, sortDir: prodSortDir, toggleSort: toggleProdSort } = useSort(products, "id", "asc");
  const filteredPlans = periodFilter
    ? plans.filter((p) => p.billing_period === periodFilter)
    : plans;

  // Create Product Form State
  const [showProductModal, setShowProductModal] = useState(false);
  const [newProductName, setNewProductName] = useState("");
  const [newProductType, setNewProductType] = useState("service");
  const [newSalesPrice, setNewSalesPrice] = useState("");
  const [newCostPrice, setNewCostPrice] = useState("");

  // Create Plan Form State
  const [showPlanModal, setShowPlanModal] = useState(false);
  const [selectedProductId, setSelectedProductId] = useState("");
  const [newPlanName, setNewPlanName] = useState("");
  const [newPlanPrice, setNewPlanPrice] = useState("");
  const [newBillingPeriod, setNewBillingPeriod] = useState("monthly");

  const fetchData = async () => {
    setLoading(true);
    const [pRes, plRes] = await Promise.all([getProducts(), getPlans()]);
    setLoading(false);

    if (pRes.success) setProducts(pRes.data || []);
    else notify.error(pRes.error || "Failed to fetch products");

    if (plRes.success) {
      setPlans(plRes.data || []);
      if (pRes.data?.length > 0 && !selectedProductId) {
        setSelectedProductId(pRes.data[0].id);
      }
    }
  };

  const resetProductForm = () => {
    setNewProductName("");
    setNewProductType("service");
    setNewSalesPrice("0");
  };

  const resetPlanForm = () => {
    setNewPlanName("");
    setNewPlanPrice("");
    setNewBillingPeriod("monthly");
  };

  useEffect(() => {
    const onKeyDown = (e) => {
      if (e.key === "Escape") {
        if (showProductModal) {
          setShowProductModal(false);
          resetProductForm();
        }
        if (showPlanModal) {
          setShowPlanModal(false);
          resetPlanForm();
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [showProductModal, showPlanModal]);

  useEffect(() => {
    fetchData();
  }, []);

  const handleCreateProduct = async (e) => {
    e.preventDefault();
    if (!newProductName.trim()) {
      notify.error("Product name cannot be empty.");
      return;
    }
    const salesPriceNum = parseFloat(newSalesPrice);
    if (isNaN(salesPriceNum) || salesPriceNum < 0) {
      notify.error("Sales price must be a non-negative number.");
      return;
    }

    const res = await createProduct({
      name: newProductName.trim(),
      product_type: newProductType,
      sales_price: salesPriceNum,
      cost_price: parseFloat(newCostPrice) || 0,
    });

    if (res.success) {
      notify.success(`Product "${newProductName}" created successfully.`);
      setShowProductModal(false);
      setNewProductName("");
      setNewSalesPrice("");
      setNewCostPrice("");
      fetchData();
    } else {
      const errMsg = res.message || res.error || "Failed to create product.";
      notify.error(errMsg);
    }
  };

  const handleCreatePlan = async (e) => {
    e.preventDefault();
    if (!newPlanName.trim()) {
      notify.error("Plan name cannot be empty.");
      return;
    }
    const priceNum = parseFloat(newPlanPrice);
    if (isNaN(priceNum) || priceNum < 0) {
      notify.error("Plan price must be a non-negative number.");
      return;
    }

    const res = await createPlan({
      product_id: parseInt(selectedProductId),
      name: newPlanName.trim(),
      price: priceNum,
      billing_period: newBillingPeriod,
    });

    if (res.success) {
      notify.success(`Plan "${newPlanName}" created successfully.`);
      setShowPlanModal(false);
      setNewPlanName("");
      setNewPlanPrice("");
      fetchData();
    } else {
      const errMsg = res.message || res.error || "Failed to create plan.";
      notify.error(errMsg);
    }
  };

  return (
    <div className="max-w-7xl mx-auto w-full px-4 sm:px-6 lg:px-8 py-5 sm:py-6 flex flex-col gap-5 md:h-[calc(100vh-4rem-49px)] md:overflow-hidden">
      {/* Header */}
      <div className="shrink-0 flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4 pb-5 border-b border-[var(--border-subtle)]">
        <div>
          <h1 className="font-display text-3xl sm:text-[34px] font-semibold text-[var(--ink-primary)] tracking-tight leading-tight">
            Products & Plans
          </h1>
          <p className="text-xs sm:text-sm text-neutral-600 dark:text-neutral-500 mt-1">
            Configure catalog items, subscription pricing, and billing
            recurrence periods
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <SegmentedTabs
            ariaLabel="Plans and Products view switch"
            activeTab={activeTab}
            onChange={setActiveTab}
            tabs={[
              { id: "plans", label: `Plans (${plans.length})`, icon: Calendar },
              {
                id: "products",
                label: `Products (${products.length})`,
                icon: Package,
              },
            ]}
          />
        </div>
      </div>

      {/* Plans Section */}
      {activeTab === 'plans' && (
      <div className="flex-1 min-h-0 flex flex-col gap-4">
        <div className="shrink-0 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg font-bold text-[var(--ink-primary)] flex items-center gap-2">
            <Calendar className="w-5 h-5 text-black dark:text-[var(--accent-primary)]" />
            <span>Available Subscription Plans</span>
            <span className="text-sm font-semibold text-[var(--ink-muted)] tabular-nums">
              ({filteredPlans.length})
            </span>
          </h2>
          {user?.role === "admin" && (
            <button
              onClick={() => setShowPlanModal(true)}
              className="flex items-center justify-center gap-1.5 h-9 px-4 text-xs font-semibold btn-theme-primary whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add Plan</span>
            </button>
          )}
        </div>

        {/* Quick billing-period filter chips */}
        <div className="shrink-0 flex flex-wrap items-center gap-2">
          {[
            { id: "", label: "All" },
            { id: "daily", label: "Daily" },
            { id: "weekly", label: "Weekly" },
            { id: "monthly", label: "Monthly" },
            { id: "yearly", label: "Yearly" },
          ].map((opt) => {
            const count = opt.id
              ? plans.filter((p) => p.billing_period === opt.id).length
              : plans.length;
            const active = periodFilter === opt.id;
            return (
              <button
                key={opt.id || "all"}
                type="button"
                onClick={() => setPeriodFilter(opt.id)}
                className={
                  active
                    ? "btn-theme-primary h-8 px-3.5 text-xs tabular-nums"
                    : "btn-theme-secondary h-8 px-3.5 text-xs tabular-nums"
                }
              >
                {opt.label} ({count})
              </button>
            );
          })}
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto pr-1">
        {loading && plans.length === 0 ? (
          <SkeletonCardGrid count={3} colsClass="grid-cols-1 sm:grid-cols-2 lg:grid-cols-3" />
        ) : filteredPlans.length === 0 ? (
          <div className="card-brutal-flat p-8 text-center text-sm text-[var(--ink-secondary)]">
            No {periodFilter} plans found.
          </div>
        ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 pb-2">
          {filteredPlans.map((plan) => {
            const product = products.find((p) => p.id === plan.product_id);
            return (
              <div
                key={plan.id}
                className="bg-[var(--surface-card)] p-5 rounded-[var(--radius-inner)] border-2 border-[var(--border-subtle)] shadow-theme-control flex flex-col justify-between hover:border-black dark:hover:border-[var(--accent-primary)] transition"
              >
                <div>
                  <div className="flex items-center justify-between mb-2">
                    <span className="text-xs font-semibold px-2.5 py-0.5 rounded-[var(--radius-pill)] bg-[var(--surface-sage-tint)] dark:bg-[var(--surface-sage-tint)] text-black dark:text-[var(--accent-primary)] border-2 border-black dark:border-[var(--accent-primary)] uppercase tracking-wide">
                      {plan.billing_period}
                    </span>
                    <span className="text-xs text-neutral-500 dark:text-neutral-600">ID #{plan.id}</span>
                  </div>
                  <h3 className="text-base font-bold text-[var(--ink-primary)] truncate">{plan.name}</h3>
                  <p className="text-xs text-neutral-600 dark:text-neutral-500 mt-1 truncate">
                    Product: <strong className="text-neutral-800 dark:text-neutral-300">{product?.name || `Product #${plan.product_id}`}</strong>
                  </p>
                </div>
                <div className="mt-5 pt-4 border-t-2 border-black/20 dark:border-[#2e2e2e] flex flex-wrap items-baseline justify-between gap-2">
                  <div className="text-xl sm:text-2xl font-extrabold text-[var(--ink-primary)] whitespace-nowrap">
                    ₹{Number(plan.price).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                  </div>
                  <span className="text-xs text-neutral-600 dark:text-neutral-500 whitespace-nowrap">
                    Per {{ daily: 'Day', weekly: 'Week', monthly: 'Month', yearly: 'Year' }[plan.billing_period] || plan.billing_period}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
        )}
        </div>
      </div>
      )}

      {/* Products Section */}
      {activeTab === 'products' && (
      <div className="flex-1 min-h-0 flex flex-col gap-4">
        <div className="shrink-0 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg font-bold text-[var(--ink-primary)] flex items-center gap-2">
            <Package className="w-5 h-5 text-black dark:text-[var(--accent-primary)]" />
            <span>Base Catalog Products</span>
            <span className="text-sm font-semibold text-[var(--ink-muted)] tabular-nums">
              ({products.length})
            </span>
          </h2>
          {user?.role === "admin" && (
            <button
              onClick={() => setShowProductModal(true)}
              className="flex items-center justify-center gap-1.5 h-9 px-4 text-xs font-semibold btn-theme-primary whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add Product</span>
            </button>
          )}
        </div>

        {/* Structured Div Grid for md (>= 768px) and lg (>= 1280px) */}
        <div className="hidden md:flex md:flex-col flex-1 min-h-0 bg-[var(--surface-card)] rounded-[var(--radius-inner)] border-2 border-[var(--border-subtle)] shadow-theme-control overflow-hidden transition-colors">
          <div className="shrink-0 grid grid-cols-12 gap-4 px-5 py-3.5 bg-[var(--surface-muted)] border-b-2 border-[var(--border-subtle)] text-xs font-semibold uppercase text-neutral-600 dark:text-neutral-500">
            <div className="col-span-1"><SortableHeader label="ID" columnKey="id" sortKey={prodSortKey} sortDir={prodSortDir} onSort={toggleProdSort} /></div>
            <div className="col-span-5"><SortableHeader label="Product Name" columnKey="name" sortKey={prodSortKey} sortDir={prodSortDir} onSort={toggleProdSort} /></div>
            <div className="col-span-2"><SortableHeader label="Type" columnKey="product_type" sortKey={prodSortKey} sortDir={prodSortDir} onSort={toggleProdSort} /></div>
            <div className="col-span-2 text-right"><SortableHeader label="Price" columnKey="sales_price" sortKey={prodSortKey} sortDir={prodSortDir} onSort={toggleProdSort} align="right" /></div>
            <div className="col-span-2 text-right"><SortableHeader label="Status" columnKey="is_active" sortKey={prodSortKey} sortDir={prodSortDir} onSort={toggleProdSort} align="right" /></div>
          </div>
          <div className="flex-1 min-h-0 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
            {sortedProducts.map((p) => (
              <div key={p.id} className="grid grid-cols-12 gap-4 px-5 py-3.5 items-center hover:bg-neutral-50 dark:hover:bg-[#1a1a1a] transition">
                <div className="col-span-1 font-mono text-xs text-neutral-500 dark:text-neutral-600">#{p.id}</div>
                <div className="col-span-5 font-semibold text-[var(--ink-primary)] truncate">{p.name}</div>
                <div className="col-span-2">
                  <span className="px-2.5 py-0.5 rounded-[var(--radius-inner)] bg-[var(--surface-empty)] text-neutral-800 dark:text-neutral-300 font-medium text-xs capitalize">
                    {p.product_type}
                  </span>
                </div>
                <div className="col-span-2 text-right font-medium text-[var(--ink-primary)]">
                  ₹{Number(p.sales_price).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                </div>
                <div className="col-span-2 text-right">
                  <span className="inline-flex items-center px-2.5 py-0.5 rounded-[var(--radius-pill)] text-xs font-medium bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border-2 border-emerald-100 dark:border-emerald-900">
                    Active
                  </span>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Card View below md (< 768px) */}
        <div className="md:hidden space-y-3 overflow-y-auto">
          {products.map((p) => (
            <div
              key={p.id}
              className="bg-[var(--surface-card)] p-4 rounded-[var(--radius-inner)] border-2 border-[var(--border-subtle)] shadow-theme-control space-y-2.5 transition-colors"
            >
              <div className="flex justify-between items-start gap-2">
                <div className="font-bold text-[var(--ink-primary)] break-words min-w-0">
                  {p.name}
                </div>
                <span className="text-xs font-mono text-neutral-500 dark:text-neutral-600 shrink-0">
                  #{p.id}
                </span>
              </div>
              <div className="flex items-center justify-between text-xs text-neutral-600 dark:text-neutral-500 pt-2 border-t-2 border-black/20 dark:border-[#2e2e2e]">
                <span className="capitalize px-2 py-0.5 rounded-[var(--radius-inner)] bg-[var(--surface-empty)] text-neutral-800 dark:text-neutral-300">
                  {p.product_type}
                </span>
                <span className="font-bold text-[var(--ink-primary)] text-base">
                  ₹{Number(p.sales_price).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                </span>
              </div>
            </div>
          ))}
        </div>
      </div>
      )}

      {/* Add Product Modal (Single column mobile, two column md+) */}
      {showProductModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Create new product"
          className="fixed inset-0 z-50 bg-black/80 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto"
          onClick={() => {
            setShowProductModal(false);
            resetProductForm();
          }}
        >
          <div
            className="bg-[var(--surface-card)] rounded-[var(--radius-inner)] max-w-lg w-full p-5 sm:p-6 shadow-theme-card border-2 border-[var(--border-subtle)] my-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-lg font-bold text-[var(--ink-primary)] mb-4">
              Create New Product
            </h3>
            <form onSubmit={handleCreateProduct} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-neutral-800 dark:text-neutral-300 uppercase mb-1.5">
                  Product Name
                </label>
                <input
                  type="text"
                  required
                  value={newProductName}
                  onChange={(e) => setNewProductName(e.target.value)}
                  placeholder="e.g. Cloud Storage Plus"
                  className="w-full px-3.5 py-2.5 min-h-[44px] text-sm bg-[var(--surface-muted)] border-2 border-[var(--border-control)] rounded-[var(--radius-inner)] text-[var(--ink-primary)] focus:outline-none focus:border-[var(--brand-primary)]"
                />
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-neutral-800 dark:text-neutral-300 uppercase mb-1.5">
                    Product Type
                  </label>
                  <select
                    value={newProductType}
                    onChange={(e) => setNewProductType(e.target.value)}
                    className="w-full px-3.5 py-2.5 min-h-[44px] text-sm bg-[var(--surface-muted)] border-2 border-[var(--border-control)] rounded-[var(--radius-inner)] text-[var(--ink-primary)]"
                  >
                    <option value="service">Service</option>
                    <option value="software">Software License</option>
                    <option value="addon">Add-on Feature</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-neutral-800 dark:text-neutral-300 uppercase mb-1.5">
                    Standard Sales Price (₹)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    required
                    value={newSalesPrice}
                    onChange={(e) => setNewSalesPrice(e.target.value)}
                    placeholder="999.00"
                    className="w-full px-3.5 py-2.5 min-h-[44px] text-sm bg-[var(--surface-muted)] border-2 border-[var(--border-control)] rounded-[var(--radius-inner)] text-[var(--ink-primary)] focus:outline-none focus:border-[var(--brand-primary)]"
                  />
                </div>
              </div>

              <div className="flex flex-col-reverse sm:flex-row justify-end gap-2 pt-3 border-t-2 border-black/20 dark:border-[#2e2e2e]">
                <button
                  type="button"
                  onClick={() => {
                    setShowProductModal(false);
                    resetProductForm();
                  }}
                  className="w-full sm:w-auto px-4 py-2.5 min-h-[44px] text-sm font-medium text-neutral-700 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-[#1a1a1a] rounded-[var(--radius-inner)] transition"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="w-full sm:w-auto px-4 py-2.5 min-h-[44px] text-sm font-medium btn-theme-primary rounded-[var(--radius-pill)] shadow-theme-control transition"
                >
                  Save Product
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Add Plan Modal (Single column mobile, two column md+) */}
      {showPlanModal && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-[var(--surface-card)] rounded-[var(--radius-inner)] max-w-lg w-full p-5 sm:p-6 shadow-theme-card border-2 border-[var(--border-subtle)] my-auto">
            <h3 className="text-lg font-bold text-[var(--ink-primary)] mb-4">
              Create Subscription Plan
            </h3>
            <form onSubmit={handleCreatePlan} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-neutral-800 dark:text-neutral-300 uppercase mb-1.5">
                  Linked Product
                </label>
                <select
                  value={selectedProductId}
                  onChange={(e) => setSelectedProductId(e.target.value)}
                  className="w-full px-3.5 py-2.5 min-h-[44px] text-sm bg-[var(--surface-muted)] border-2 border-[var(--border-control)] rounded-[var(--radius-inner)] text-[var(--ink-primary)] font-medium"
                >
                  {products.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} (₹{Number(p.sales_price).toLocaleString("en-IN")}
                      )
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-neutral-800 dark:text-neutral-300 uppercase mb-1.5">
                  Plan Display Name
                </label>
                <input
                  type="text"
                  required
                  value={newPlanName}
                  onChange={(e) => setNewPlanName(e.target.value)}
                  placeholder="e.g. Business Pro Annual"
                  className="w-full px-3.5 py-2.5 min-h-[44px] text-sm bg-[var(--surface-muted)] border-2 border-[var(--border-control)] rounded-[var(--radius-inner)] text-[var(--ink-primary)]"
                />
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-neutral-800 dark:text-neutral-300 uppercase mb-1.5">
                    Plan Price (₹)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    required
                    value={newPlanPrice}
                    onChange={(e) => setNewPlanPrice(e.target.value)}
                    placeholder="1200.00"
                    className="w-full px-3.5 py-2.5 min-h-[44px] text-sm bg-[var(--surface-muted)] border-2 border-[var(--border-control)] rounded-[var(--radius-inner)] text-[var(--ink-primary)]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-neutral-800 dark:text-neutral-300 uppercase mb-1.5">
                    Billing Period
                  </label>
                  <select
                    value={newBillingPeriod}
                    onChange={(e) => setNewBillingPeriod(e.target.value)}
                    className="w-full px-3.5 py-2.5 min-h-[44px] text-sm bg-[var(--surface-muted)] border-2 border-[var(--border-control)] rounded-[var(--radius-inner)] text-[var(--ink-primary)] font-medium"
                  >
                    <option value="daily">Daily</option>
                    <option value="weekly">Weekly</option>
                    <option value="monthly">Monthly</option>
                    <option value="yearly">Yearly</option>
                  </select>
                </div>
              </div>

              <div className="flex flex-col-reverse sm:flex-row justify-end gap-2 pt-3 border-t-2 border-black/20 dark:border-[#2e2e2e]">
                <button
                  type="button"
                  onClick={() => setShowPlanModal(false)}
                  className="w-full sm:w-auto px-4 py-2.5 min-h-[44px] text-sm font-medium text-neutral-700 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-[#1a1a1a] rounded-[var(--radius-pill)] transition"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="w-full sm:w-auto px-4 py-2.5 min-h-[44px] text-sm font-medium btn-theme-primary rounded-[var(--radius-pill)] shadow-theme-control transition"
                >
                  Save Plan
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
