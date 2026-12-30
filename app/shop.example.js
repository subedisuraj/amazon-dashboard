// Your store and products. Copy this file to shop.js and edit it: cp shop.example.js shop.js
// shop.js is ignored by git, so your product list stays private. Restart the app after a change.
export default {
  // Shown in page titles and on the sign-in page.
  brand: "My Store",

  // One plain sentence that tells Chat what you sell.
  about: "Desk lamp in white and black, and a cable organizer",

  // One entry per product. Sizes and colours of the same thing belong in one entry.
  //   id     short name with no spaces, never shown
  //   label  the name on every page
  //   sku    which of your SKUs belong here: /^LAMP/ means "starts with LAMP"
  //   name   words that identify the product in your ad campaign names (the i ignores upper and lower case)
  //   asins  every ASIN of the product, so ads can be matched when the campaign name does not say
  products: [
    { id: "desk-lamp", label: "Desk lamp", sku: /^LAMP/, name: /desk lamp/i, asins: ["B000000001", "B000000002"] },
    { id: "cable-organizer", label: "Cable organizer", sku: /^CABLE/, name: /cable organizer/i, asins: ["B000000003"] },
  ],

  // Optional: short names for single SKUs, because Amazon titles are too long for a phone. The first match wins.
  shortNames: [
    [/^LAMP-W/, "Desk lamp, white"],
    [/^LAMP-B/, "Desk lamp, black"],
  ],
};
