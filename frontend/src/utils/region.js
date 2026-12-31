export const REGION_META = {
  IN: {
    code: 'IN',
    label: 'India',
    currency: 'INR',
    symbol: '₹',
    locale: 'en-IN',
    taxLabel: 'GST',
    sellerTaxIdLabel: 'GSTIN',
    sellerTaxId: '09AAACB1234F1Z5',
    customerTaxIdLabel: 'Customer GSTIN',
    note: 'Includes applicable CGST/SGST.',
  },
  US: {
    code: 'US',
    label: 'United States',
    currency: 'USD',
    symbol: '$',
    locale: 'en-US',
    taxLabel: 'Sales Tax',
    sellerTaxIdLabel: 'EIN',
    sellerTaxId: '12-3456789',
    customerTaxIdLabel: 'Customer Tax ID / EIN',
    note: 'Sales tax calculated per applicable US state rules.',
  },
  EU: {
    code: 'EU',
    label: 'European Union',
    currency: 'EUR',
    symbol: '€',
    locale: 'de-DE',
    taxLabel: 'VAT',
    sellerTaxIdLabel: 'VAT ID',
    sellerTaxId: 'EU372012345',
    customerTaxIdLabel: 'Customer VAT ID',
    note: 'EU VAT-compliant invoice / reverse charge where applicable.',
  },
};

export function getRegionMeta(regionCode) {
  const key = String(regionCode || 'IN').toUpperCase();
  return REGION_META[key] || REGION_META.IN;
}

export function formatMoney(amount, regionCode = 'IN') {
  const meta = getRegionMeta(regionCode);
  const num = Number(amount || 0);
  return `${meta.symbol}${num.toLocaleString(meta.locale, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}
