// Settings for the reorder reminder tool. Copy this file to config.mjs (ignored by git), edit the products and the values
// marked SET ME, then run `node fetch.mjs`.
export default {
  // Marketplaces included in the dashboard (Amazon.com, Amazon.ca, Amazon.com.mx).
  marketplaces: {
    US: 'ATVPDKIKX0DER',
    CA: 'A2EUQ1WTGCTBG2',
    MX: 'A1AM78C64UM0Y8',
  },
  // Day boundaries for "daily" numbers. Matches Seller Central's US reporting.
  timeZone: 'America/Los_Angeles',
  // First day of history to pull. Further back makes the first run slower (~2s per day).
  historyStart: '2025-11-01',

  // Reorder notifications fire this many days before the order-by date.
  alertLeadDays: 14,
  // Sales velocity used for forecasting = weighted blend of recent averages.
  velocityWeights: { d7: 0.5, d30: 0.3, d90: 0.2 },

  // Include the ad charges Amazon bills you (from the Finances API). These are account-level
  // invoice totals, not per-product spend. Per-product ad spend needs Amazon Ads API access.
  includeBilledAdCharges: true,

  // Parent listings. Each gets one daily-sales chart; its child ASINs can be toggled on and off.
  // A standalone listing (no variations) uses its own ASIN.
  parents: [
    { key: 'lamp', name: 'Desk lamp', asin: 'B000000000' },
  ],

  // Child ASINs (the variations you actually stock and reorder).
  products: [
    {
      key: 'lampwhite',
      parent: 'lamp',
      variant: 'White',
      name: 'Desk lamp, white',
      asins: ['B000000001'],
      unitCost: 0,          // SET ME: landed cost per unit in USD (product + freight + duty + prep)
      leadTimeDays: 70,     // SET ME: order when stock drops below this many days
      safetyDays: 0,        // extra buffer on top
      reorderCoverDays: 90, // suggested order size = this many days of sales
      extraStock: 0,        // units held outside Amazon (3PL, your garage); AWD is read from Amazon
      onOrder: 0,           // units already ordered but not yet shipped to Amazon
    },
  ],

  // Expenses outside Amazon. Recurring ones are spread evenly across each day of the month.
  //   { name: 'Helium 10', amount: 99, every: 'month' }
  //   { name: 'Product photos', amount: 450, date: '2026-03-14' }
  otherExpenses: [],
};
