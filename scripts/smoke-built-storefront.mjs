import assert from 'node:assert/strict';
import { createServer, get } from 'node:http';
import { storefrontDocument } from '../server/storefront.mjs';
import { defaultStorefrontConfig } from '../commerce-api/dist/src/storefront-config.js';

// Exercise the actual compiled SSR bundle while no API is listening at PORT.
// This reproduces hosted environments where same-process loopback fetch fails.
process.env.PORT = '9';
process.env.APP_URL = 'https://avaruchi.example';
let catalog = [];
const readerKey = Symbol.for('avaruchi.publicCatalogReader');
globalThis[readerKey] = () => catalog;
const settingsReaderKey = Symbol.for('avaruchi.publicStorefrontReader');
let storefrontSettings = { ...defaultStorefrontConfig, manualDeliveryEnabled: true, deliveryCharge: 62, freeShippingThreshold: 800 };
globalThis[settingsReaderKey] = async () => storefrontSettings;
const server = createServer(async (req, res) => {
  const result = await storefrontDocument({ url: req.url, origin: process.env.APP_URL, storefront: storefrontSettings, products: catalog });
  res.writeHead(result.status, result.headers);
  res.end(result.html);
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const port = server.address().port;
const request = path => new Promise((resolve, reject) => {
  get({ hostname: '127.0.0.1', port, path }, response => {
    let body = '';
    response.setEncoding('utf8');
    response.on('data', chunk => { body += chunk; });
    response.on('end', () => resolve({ status: response.statusCode, headers: response.headers, body }));
    response.on('error', reject);
  }).on('error', reject);
});

try {
  const nonces = new Set();
  const pages = ['/', '/shop', '/combos', '/cart', '/checkout', '/login', '/track', '/account', '/privacy', '/terms', '/shipping-returns', '/contact', '/our-story', '/journal', '/wishlist', '/shipping', '/returns',
    ...['overview', 'products', 'combos', 'orders', 'customers', 'returns', 'support', 'inventory', 'payments', 'shipping', 'marketing', 'analytics', 'integrations', 'settings'].map(section => `/admin/${section}`)];
  for (const path of pages) {
    const response = await request(path);
    assert.equal(response.status, 200, `${path} must render without loopback API access`);
    assert.ok(!response.body.includes('google-site-verification'), 'do not inherit another client’s verification metadata');
    assert.ok(!response.body.includes('Cold Pressed Groundnut Oil'), 'an empty live catalog must not render sample products');
    assert.ok(!response.body.includes('new Error("fetch failed")'));
    assert.equal((response.body.match(/<link\b[^>]*rel="canonical"/g) || []).length, 1, 'render one canonical URL');
    const csp = response.headers['content-security-policy'];
    const nonce = csp?.match(/'nonce-([A-Za-z0-9_-]{43})'/)?.[1];
    assert.ok(nonce, `${path}: send a document-specific CSP nonce`);
    assert.ok(!nonces.has(nonce), 'never reuse a document nonce'); nonces.add(nonce);
    assert.equal(response.headers['x-frame-options'], 'DENY');
    assert.equal(response.headers['referrer-policy'], 'no-referrer');
    assert.equal(response.headers['x-content-type-options'], 'nosniff');
    for (const script of response.body.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
      if (!script[2].trim() || /type="application\/ld\+json"/.test(script[1])) continue;
      assert.ok(script[1].includes(`nonce="${nonce}"`), `${path}: bootstrap scripts must carry the framework nonce`);
    }
  }
  const home = await request('/');
  const hero = home.body.match(/<section class="reference-hero"[\s\S]*?<\/section>/)?.[0];
  assert.ok(hero, 'render the reference pickle hero');
  assert.equal(hero.match(/<picture\b/g)?.length, 1, 'render a single hero banner');
  assert.doesNotMatch(hero, /aria-roledescription="carousel"|slide-controls|reference-slide/, 'omit hero slides and carousel controls');
  assert.ok(home.body.includes('A little jar of home.'), 'render the new homepage heading');
  for (const category of ['Pickles', 'Powders', 'Fryums']) assert.ok(home.body.includes(`Shop ${category}`), 'provide category shopping actions');
  assert.match(home.body, /<picture class="reference-hero-image"><source media="\(max-width: 700px\)" srcset="\/images\/aavaruchi-pantry-mobile\.webp"\/?><img\b/i,
    'serve the portrait hero source at narrow widths');
  assert.ok(home.body.includes('src="/images/aavaruchi-pantry-desktop.webp"') &&
    home.body.includes('/brand/avaruchi-logo-small.webp'), 'serve the landscape hero and brand artwork');
  assert.ok(home.body.includes('reference-story'), 'render the reference brand story');
  assert.ok(!home.body.includes('class="announcement"'), 'the top announcement bar is removed');
  assert.ok(home.body.includes('contact@aavaruchi.in') && !home.body.includes('tel:') && !home.body.includes('wa.me/'), 'public contact uses email without phone links');
  assert.ok(!home.body.match(/<footer\b[\s\S]*?<\/footer>/)?.[0].includes('href="/track"'), 'order tracking is omitted from the footer');
  assert.ok(!home.body.match(/<footer\b[\s\S]*?<\/footer>/)?.[0].includes('href="/journal"'), 'pairing notes are omitted from the footer');
  assert.ok((await request('/our-story')).body.includes('PRODUCT INFORMATION'), 'publish the supplied product information with the brand story');
  assert.ok(!(await request('/our-story')).body.includes('OUR STORY'), 'remove the old eyebrow without removing the story');
  assert.ok(home.body.includes('Our collection is coming together.'), 'an empty backend must stay empty in the new UI');
  assert.doesNotMatch(home.body, /₹62 delivery|Free delivery on ₹800/, 'omit delivery pricing from the homepage');
  storefrontSettings = { ...storefrontSettings, heroImageUrl: '/uploads/admin-hero.png', heroImageAlt: 'Pickles selected by the store administrator' };
  const customHero = await request('/');
  assert.ok(customHero.body.includes('src="/uploads/admin-hero.png"') && customHero.body.includes('alt="Pickles selected by the store administrator"'), 'SSR must render the published hero image and description');
  assert.ok(!customHero.body.includes('/images/aavaruchi-pantry-mobile.webp'), 'an admin hero takes precedence over the bundled source set');
  storefrontSettings = { ...storefrontSettings, heroImageUrl: '', heroImageAlt: '' };
  assert.ok((await request('/')).body.includes('src="/images/aavaruchi-pantry-desktop.webp"'), 'resetting the hero restores the bundled image');
  storefrontSettings = { ...storefrontSettings, deliveryCharge: 89, freeShippingThreshold: 799 };
  const updatedShop = await request('/shipping-returns');
  assert.ok(updatedShop.body.includes('₹89 delivery') && updatedShop.body.includes('₹799'), 'fresh SSR must read the replacement policy');
  assert.ok(!updatedShop.body.includes('₹62 delivery') && !updatedShop.body.includes('₹999'), 'old shipping prices must not remain in rendered markup');
  assert.ok(updatedShop.body.includes('Customers pay the courier charges for international orders.'), 'explain international courier charges');
  storefrontSettings = { ...storefrontSettings, deliveryCharge: 99, weightBasedDelivery: { threshold: 1000, chargePerKg: 49 } };
  const tieredShipping = await request('/shipping-returns');
  const shippingCopy = tieredShipping.body.match(/<main\b[^>]*>[\s\S]*?<\/main>/)?.[0].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ') || '';
  assert.match(shippingCopy, /Shipping &amp; Delivery Charges/, 'render the India delivery pricing section');
  assert.match(shippingCopy, /₹99(?:\.00)?\b/, 'show the flat delivery charge');
  assert.match(shippingCopy, /₹1,000(?:\.00)?\b/, 'show where weight pricing starts');
  assert.match(shippingCopy, /₹49(?:\.00)?\s+per kg/, 'show the rate per kilogram');
  assert.doesNotMatch(shippingCopy, /Free delivery across India/, 'omit the legacy free delivery offer from the tiered policy');
  assert.doesNotMatch((await request('/')).body, /₹99 delivery|₹49(?:\.00)?\s+per kg/, 'omit the delivery rates from the homepage');
  storefrontSettings = { ...storefrontSettings, whatsappUrl: 'https://wa.me/message/PREVIEW' };
  assert.match((await request('/shop')).body, /class="store-whatsapp" href="https:\/\/wa\.me\/message\/PREVIEW"/);
  assert.ok(!(await request('/checkout')).body.includes('class="store-whatsapp"'), 'keep the floating chat clear of checkout controls');
  storefrontSettings = { ...storefrontSettings, whatsappUrl: '' };
  const missing = await request('/product/not-a-real-product');
  assert.equal(missing.status, 404);
  assert.ok(missing.body.includes('We couldn’t find this page.'));
  const unknown = await request('/this-page-does-not-exist');
  assert.equal(unknown.status, 404);
  assert.ok(unknown.body.includes('Explore the shop'));
  assert.ok(unknown.body.includes('Page not found | Aavaruchi'));
  const malformed = await request('/product/%E0%A4%A');
  assert.equal(malformed.status, 404, 'malformed product encoding must not crash SSR');
  assert.ok(malformed.body.includes('noindex, nofollow'));
  assert.ok((await request('/wishlist')).body.includes('name="robots" content="noindex, nofollow"'), 'saved customer favourites must remain private after hydration');
  assert.ok((await request('/shipping')).body.includes('rel="canonical" href="https://avaruchi.example/shipping-returns"'), 'duplicate policy routes share their canonical');
  const transaction = await request('/transaction/AVA-smoke');
  assert.equal(transaction.status, 200);
  assert.ok(transaction.body.includes('noindex, nofollow'));
  assert.equal(transaction.headers['x-robots-tag'], 'noindex, nofollow');
  assert.equal(transaction.headers['cache-control'], 'private, no-store');
  catalog = [{
    id: 'smoke-groundnut-oil', name: 'Smoke test groundnut oil', category: 'Cooking oils', description: 'A local smoke-test fixture only.', status: 'ACTIVE', taxRate: 5,
    media: [{ type: 'IMAGE', url: '/uploads/groundnut-oil.jpg', alt: 'Groundnut oil', position: 0 }],
    variants: [
      { id: 'oil-500', sku: 'AVA500', title: '500 ml', price: 129, mrp: 149, stock: 5, reserved: 0, attributes: { Volume: '500 ml' } },
      { id: 'oil-1000', sku: 'AVA1000', title: '1 L', price: 279.5, mrp: 299, stock: 3, reserved: 0, attributes: { Volume: '1 L' } },
    ],
  }];
  const product = await request('/product/smoke-groundnut-oil?variant=oil-1000');
  assert.equal(product.status, 200);
  assert.match(product.body, /detail-price[^>]*>₹293\.48/);
  assert.ok(product.body.includes('"price":"293.48"'));
  assert.ok(product.body.includes('variant=oil-1000'));
  assert.ok(product.body.includes('name="description" content="A local smoke-test fixture only."'), 'use the product description in SSR metadata');
  assert.ok(product.body.includes('property="og:image" content="https://avaruchi.example/uploads/groundnut-oil.jpg"'));
  assert.ok(product.body.includes('Shop pickles') && !product.body.includes('Shop oils'), 'structured breadcrumbs use the current brand catalog');
  const legacyProduct = await request('/shop/smoke-groundnut-oil');
  assert.ok(legacyProduct.body.includes('rel="canonical" href="https://avaruchi.example/product/smoke-groundnut-oil"'), 'legacy product aliases point to the published product canonical');
  const category = await request('/shop?category=Cooking+oils');
  assert.equal(category.status, 200);
  assert.ok(category.body.includes('Smoke test groundnut oil') && category.body.includes('Cooking oils'), 'category routes render matching products');
  assert.ok(!category.body.includes('>Bold flavours</a>'), 'navigation must not send customers to hard-coded empty categories');
  const dietFixture = (id, name, category) => ({
    ...catalog[0], id, slug: id, name, category, specifications: {},
    variants: [{ ...catalog[0].variants[0], id: `${id}-500`, sku: `${id}-500` }],
  });
  const originalCatalog = catalog;
  catalog = [
    dietFixture('diet-mango', 'Diet fixture mango', 'Pickles > Avakaya'),
    dietFixture('diet-podi', 'Diet fixture podi', 'Powders > Karam podis'),
    { ...dietFixture('diet-chicken', 'Diet fixture chicken', 'Non-veg pickles > Chicken pickles'), media: [] },
    dietFixture('diet-unknown', 'Diet fixture unknown', 'Other foods'),
  ];
  // Inspect rendered cards only: bootstrap data intentionally retains the full
  // catalogue so another selection can be made without a page reload.
  const grid = response => response.body.match(/<div class="product-grid">([\s\S]*?)<\/section>/)?.[1] || '';
  const veg = await request('/shop?diet=veg');
  assert.ok(grid(veg).includes('Diet fixture mango') && grid(veg).includes('Diet fixture podi'), 'Veg includes approved vegetarian categories');
  assert.ok(!grid(veg).includes('Diet fixture chicken') && !grid(veg).includes('Diet fixture unknown'), 'Veg excludes non-veg and unclassified food');
  const nonVeg = await request('/shop?diet=non-veg');
  assert.ok(grid(nonVeg).includes('Diet fixture chicken') && !grid(nonVeg).includes('Diet fixture mango'), 'Non-Veg is separate on direct links');
  assert.ok(grid(nonVeg).includes('/images/catalog-photo-placeholder.webp') && grid(nonVeg).includes('Photo coming soon'), 'show a labelled placeholder when a product has no photo');
  assert.ok((await request('/product/diet-chicken')).body.includes('/images/catalog-photo-placeholder.webp'), 'use a placeholder on product detail too');
  const dietCategory = await request('/shop?diet=veg&category=Powders');
  assert.ok(grid(dietCategory).includes('Diet fixture podi') && !grid(dietCategory).includes('Diet fixture mango'), 'diet and category filters compose');
  const dietSearch = await request('/shop?diet=veg&q=chicken');
  assert.ok(dietSearch.body.includes('No products found.') && !grid(dietSearch), 'search cannot bypass the diet filter');
  const invalidDiet = await request('/shop?diet=unrecognised');
  assert.ok(grid(invalidDiet).includes('Diet fixture chicken') && grid(invalidDiet).includes('Diet fixture unknown'), 'unknown diet parameters safely show all');
  catalog = originalCatalog;
  const untrustedText = '</script><script>alert("storefront-xss")</script>';
  catalog[0].description = untrustedText;
  storefrontSettings = { ...storefrontSettings, storeName: `Avaruchi ${untrustedText}` };
  const escaped = await request('/product/smoke-groundnut-oil');
  assert.equal(escaped.status, 200);
  assert.ok(!escaped.body.includes(untrustedText), 'merchant text must not escape the HTML or bootstrap script');
  assert.ok(escaped.body.includes('\\u003c/script>'), 'bootstrap data must escape opening angle brackets');
  console.log(`Built SSR smoke passed: ${pages.length} storefront/account/admin pages render with security headers and distinct bootstrap nonces; real 404s, private transaction caching and variant prices verified.`);
} finally {
  delete globalThis[readerKey];
  delete globalThis[settingsReaderKey];
  await new Promise(resolve => server.close(resolve));
}
