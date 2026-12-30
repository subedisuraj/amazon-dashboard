// Loads your store settings from shop.js (private, see shop.example.js). Without it the app still runs, with every SKU on its own.
const none = { brand: "My Store", about: "", products: [], shortNames: [] };
let own = {};
try { own = (await import("./shop.js")).default; }
catch (e) {
  if (e.code !== "ERR_MODULE_NOT_FOUND") throw e;
  console.log("shop.js not found: copy shop.example.js to shop.js to name your store and products");
}
export const SHOP = { ...none, ...own };
