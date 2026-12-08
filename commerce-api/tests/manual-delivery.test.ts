import crypto from "node:crypto";
import type { Server } from "node:http";
import { afterEach, beforeEach, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import { signAccessToken } from "../src/security.js";
import { defaultStorefrontConfig } from "../src/storefront-config.js";
import { seedStore, type CommerceStore } from "../src/store.js";
import { ManualShippingProvider } from "../src/providers.js";

let server: Server, base: string, store: CommerceStore, adminToken: string, variantId: string;
const config = loadConfig({ NODE_ENV: "production", DATABASE_URL: "mysql://unused:unused@localhost/test", USE_DATABASE: "true", JWT_SECRET: "manual-delivery-access-secret-32-characters", JWT_REFRESH_SECRET: "manual-delivery-refresh-secret-32-characters", INTEGRATION_ENCRYPTION_KEY: "manual-delivery-encryption-secret-32-characters", CORS_ORIGINS: "https://shop.example.com", PUBLIC_UPLOAD_BASE_URL: "https://shop.example.com/uploads" });
async function call(path: string, method = "GET", body?: unknown, authenticated = false, key?: string) {
  const response = await fetch(base + path, { method, headers: { "content-type": "application/json", ...(authenticated ? { authorization: `Bearer ${adminToken}` } : {}), ...(key ? { "idempotency-key": key } : {}) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  return { status: response.status, body: await response.json() };
}
async function setPolicy(charge = 59, threshold = 999, enabled = true) {
  return call("/api/v1/admin/storefront-config", "PUT", { ...defaultStorefrontConfig, manualDeliveryEnabled: enabled, deliveryCharge: charge, freeShippingThreshold: threshold, deliveryMinDays: 3, deliveryMaxDays: 6, deliveryEstimateBasis: "DISPATCH", announcement: "Free delivery on orders above ₹999" }, true);
}
const quoteInput = (quantity = 1) => ({ lines: [{ variantId, quantity }], postalCode: "500081", paymentProvider: "cod" });
const checkoutInput = (expectedTotal?: number) => ({ ...quoteInput(), shippingService: "MANUAL", expectedTotal, contact: { name: "Delivery fixture", email: "fixture@example.com", phone: "9876543210" }, shippingAddress: { line1: "Fixture Street", city: "Hyderabad", state: "Telangana", country: "IN" } });
beforeEach(async () => {
  const result = await createApp({ config, persistence: null }); store = result.store;
  seedStore(store);
  const admin = [...store.users.values()].find(user => user.email === "avaruchi.admin.fixture@gmail.com") || store.createUser({ name: "Admin fixture", email: "avaruchi.admin.fixture@gmail.com", role: "ADMIN", permissions: ["*"] });
  adminToken = signAccessToken({ sub: admin.id, role: "ADMIN", permissions: ["*"], authVersion: admin.authVersion || 0 }, config.JWT_SECRET);
  const variant = store.listProducts()[0]!.variants[0]!; variantId = variant.id; variant.price = 500; variant.stock = 50; variant.reserved = 0;
  server = result.app.listen(0, "127.0.0.1"); await new Promise<void>(resolve => server.once("listening", resolve));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});
afterEach(async () => { await new Promise<void>(resolve => server.close(() => resolve())); });

it("opens production COD checkout only after the admin enables a valid delivery policy", async () => {
  expect((await call("/api/v1/payments/providers")).body.data.checkout.enabled).toBe(false);
  expect((await call("/api/v1/admin/storefront-config", "PUT", { ...defaultStorefrontConfig, manualDeliveryEnabled: true })).status).toBe(401);
  expect((await setPolicy()).status).toBe(200);
  expect((await call("/api/v1/payments/providers")).body.data).toMatchObject({ checkout: { enabled: true }, cod: { enabled: true }, cashfree: { enabled: false } });
  const quote = await call("/api/v1/checkout/quote", "POST", quoteInput());
  expect(quote.status).toBe(200); expect(quote.body.data).toMatchObject({ provider: "manual", shipping: 59, selectedShipping: { service: "MANUAL", etaMinDays: 3, etaDays: 6 } });
  expect((await call("/api/v1/storefront/config")).body.data.announcement).toBe("");
});
it("replaces current charges, applies the free threshold, and rejects stale totals before reserving stock", async () => {
  await setPolicy(); const before = await call("/api/v1/checkout/quote", "POST", quoteInput());
  await setPolicy(89);
  const current = await call("/api/v1/checkout/quote", "POST", quoteInput()); expect(current.body.data.shipping).toBe(89);
  const stale = await call("/api/v1/checkout", "POST", checkoutInput(before.body.data.total), false, crypto.randomUUID());
  expect(stale.status).toBe(409); expect(stale.body.error.code).toBe("CHECKOUT_PRICE_CHANGED"); expect(store.orders.size).toBe(0); expect(store.getVariant(variantId).variant.reserved).toBe(0);
  expect((await call("/api/v1/checkout/quote", "POST", quoteInput(2))).body.data.shipping).toBe(0);
  await setPolicy(89, 0); expect((await call("/api/v1/checkout/quote", "POST", quoteInput())).body.data.shipping).toBe(0);
});
it("creates an idempotent COD order with confirmed charges and keeps old orders unchanged after a price update", async () => {
  await setPolicy(); const quote = (await call("/api/v1/checkout/quote", "POST", quoteInput())).body.data, input = checkoutInput(quote.total), key = crypto.randomUUID();
  const placed = await call("/api/v1/checkout", "POST", input, false, key);
  expect(placed.status).toBe(201); expect(placed.body.data.order).toMatchObject({ status: "CONFIRMED", shipping: 59, total: quote.total });
  await setPolicy(89);
  const repeat = await call("/api/v1/checkout", "POST", input, false, key); expect(repeat.status).toBe(200); expect(repeat.body.data.order.shipping).toBe(59);
  expect(store.orders.size).toBe(1); expect((await call("/api/v1/checkout/quote", "POST", quoteInput())).body.data.shipping).toBe(89);
});
it("records actual manual dispatch details even if current delivery settings changed", async () => {
  await setPolicy(); const placed = await call("/api/v1/checkout", "POST", checkoutInput(), false, crypto.randomUUID()), id = placed.body.data.order.id;
  for (const status of ["PROCESSING", "PACKED"]) expect((await call(`/api/v1/admin/orders/${id}/status`, "PATCH", { status }, true)).status).toBe(200);
  await setPolicy(89, 999, false);
  expect((await call(`/api/v1/admin/orders/${id}/shipment`, "POST", { service: "MANUAL" }, true)).status).toBe(422);
  const dispatch = await call(`/api/v1/admin/orders/${id}/shipment`, "POST", { courier: "Fixture delivery partner", service: "MANUAL" }, true);
  expect(dispatch.status).toBe(201); expect(store.orders.get(id)?.status).toBe("SHIPPED"); expect(store.orders.get(id)?.shipment?.courier).toBe("Fixture delivery partner"); expect(store.orders.get(id)?.shipment?.awb).toBeUndefined();
  const track = await call("/api/v1/orders/track", "POST", { orderNumber: placed.body.data.order.number, contact: "fixture@example.com" });
  expect(track.body.data).toMatchObject({ status: "SHIPPED", shipment: { courier: "Fixture delivery partner" } });
  expect(JSON.stringify(track.body)).not.toMatch(/fixture@example|9876543210|Fixture Street/);
  for (const status of ["OUT_FOR_DELIVERY", "DELIVERED"]) expect((await call(`/api/v1/admin/orders/${id}/status`, "PATCH", { status }, true)).status).toBe(200);
  const delivered = await call("/api/v1/orders/track", "POST", { orderNumber: placed.body.data.order.number, contact: "fixture@example.com" });
  expect(delivered.body.data).toMatchObject({ status: "DELIVERED", shipment: { status: "DELIVERED" } });
});
it("rejects overseas delivery and invalid price configurations without creating orders", async () => {
  await setPolicy(); const input = checkoutInput(); input.shippingAddress.country = "US";
  expect((await call("/api/v1/checkout", "POST", input, false, crypto.randomUUID())).status).toBe(422); expect(store.orders.size).toBe(0);
  expect((await setPolicy(-1)).status).toBe(400);
});
it("offers free India delivery below the old threshold and retains the promised delivery basis on the order", async () => {
  await call("/api/v1/admin/storefront-config", "PUT", { ...defaultStorefrontConfig, manualDeliveryEnabled: true, deliveryCharge: 0, freeShippingThreshold: 0, deliveryMinDays: 4, deliveryMaxDays: 5, deliveryEstimateBasis: "ORDER" }, true);
  const quote = (await call("/api/v1/checkout/quote", "POST", quoteInput())).body.data;
  expect(quote).toMatchObject({ shipping: 0, rates: [{ shipping: 0, etaMinDays: 4, etaDays: 5, etaBasis: "ORDER" }], selectedShipping: { etaBasis: "ORDER" } });
  const placed = await call("/api/v1/checkout", "POST", checkoutInput(quote.total), false, crypto.randomUUID());
  expect(placed.status).toBe(201);
  expect(store.orders.get(placed.body.data.order.id)?.shippingSelection).toMatchObject({ chargedAmount: 0, etaMinDays: 4, etaDays: 5, etaBasis: "ORDER" });
});

const tierPolicy = { ...defaultStorefrontConfig, manualDeliveryEnabled: true, deliveryCharge: 59, freeShippingThreshold: 0, weightBasedDelivery: { threshold: 1000, chargePerKg: 49 } };
it("requires the server subtotal and real weight for weighted manual quotes without changing legacy provider inputs", async () => {
  const provider = new ManualShippingProvider(tierPolicy);
  await expect(provider.rates({ destination: "500081" })).rejects.toMatchObject({ code: "DELIVERY_QUOTE_INPUT_INVALID" });
  await expect(provider.rates({ destination: "500081", subtotal: 1000, weightGrams: 0 })).rejects.toMatchObject({ code: "DELIVERY_QUOTE_INPUT_INVALID" });
  expect((await provider.rates({ destination: "500081", subtotal: 1000, weightGrams: 500 }))[0]?.amount.amount).toBe(24.5);
  expect((await new ManualShippingProvider({ ...tierPolicy, weightBasedDelivery: null }).rates({ destination: "500081" }))[0]?.amount.amount).toBe(59);
});

it("uses pre-GST item subtotal at ₹999/₹1000 and persists the weighted rate without repricing old orders", async () => {
  await call("/api/v1/admin/storefront-config", "PUT", tierPolicy, true);
  const { product, variant } = store.getVariant(variantId);
  variant.weightGrams = 500; variant.price = 999; product.taxRate = 18;
  const below = (await call("/api/v1/checkout/quote", "POST", quoteInput())).body.data;
  expect(below).toMatchObject({ subtotal: 999, tax: 179.82, shipping: 59, freeShipping: false });
  variant.price = 1000;
  const quote = (await call("/api/v1/checkout/quote", "POST", quoteInput())).body.data;
  expect(quote).toMatchObject({ subtotal: 1000, tax: 180, shipping: 24.5, freeShipping: false, rates: [{ baseAmount: 24.5, shipping: 24.5 }], selectedShipping: { quotedAmount: 24.5, chargedAmount: 24.5 } });
  const input = checkoutInput(quote.total), key = crypto.randomUUID();
  const placed = await call("/api/v1/checkout", "POST", input, false, key);
  expect(placed.status).toBe(201);
  const order = store.orders.get(placed.body.data.order.id)!;
  expect(order.shippingSelection).toMatchObject({ quotedAmount: 24.5, chargedAmount: 24.5 });
  await setPolicy(89);
  const replay = await call("/api/v1/checkout", "POST", input, false, key);
  expect(replay.status).toBe(200);
  expect(replay.body.data.order.shipping).toBe(24.5);
});

it("uses the sum of component pack weights for a fixed combo instead of the backing SKU weight", async () => {
  await call("/api/v1/admin/storefront-config", "PUT", tierPolicy, true);
  const first = store.getVariant(variantId), secondProduct = store.listProducts().find(item => item.id !== first.product.id)!;
  const second = secondProduct.variants[0]!;
  first.variant.price = 500; first.variant.weightGrams = 500; first.product.taxRate = 0;
  second.price = 1000; second.weightGrams = 2000; second.stock = 50; second.reserved = 0; secondProduct.taxRate = 0;
  const packageId = crypto.randomUUID(), offerVariantId = crypto.randomUUID();
  store.saveProduct({ name: "Weighted package", slug: `weighted-${packageId}`, description: "Two existing product packs with a fixed package price", category: "Combos", status: "ACTIVE", taxRate: 0, specifications: { "Catalog purpose": "Combo offer" }, comboOffer: { packageId, components: [{ variantId, quantity: 1 }, { variantId: second.id, quantity: 1 }] }, media: [], variants: [{ id: offerVariantId, sku: `WEIGHTED-${packageId}`, title: "Complete package", price: 1500, mrp: 1500, active: true, stock: 0, reserved: 0, weightGrams: 1, attributes: { Package: "Complete package" } }] });
  const bundle = await call("/api/v1/checkout/quote", "POST", { ...quoteInput(), lines: [{ variantId: offerVariantId, quantity: 1 }] });
  expect(bundle.status).toBe(200);
  expect(bundle.body.data).toMatchObject({ subtotal: 1500, shipping: 122.5, freeShipping: false });
  const mixed = await call("/api/v1/checkout/quote", "POST", { ...quoteInput(), lines: [{ variantId: offerVariantId, quantity: 1 }, { variantId, quantity: 2 }] });
  expect(mixed.status).toBe(200);
  expect(mixed.body.data).toMatchObject({ subtotal: 2500, shipping: 171.5 });
});

it("chooses the weight tier before coupons and preserves an eligible free-shipping coupon", async () => {
  await call("/api/v1/admin/storefront-config", "PUT", tierPolicy, true);
  const variant = store.getVariant(variantId).variant;
  variant.price = 1000; variant.weightGrams = 500;
  const coupon = { code: "TIER200", type: "FIXED_AMOUNT" as const, value: 200, minimumSpend: 0, enabled: true, startsAt: Date.now() - 1000, endsAt: Date.now() + 100000, perUserLimit: 1, used: 0 };
  store.coupons.set(coupon.code, coupon);
  const discounted = (await call("/api/v1/checkout/quote", "POST", { ...quoteInput(), couponCode: coupon.code })).body.data;
  expect(discounted).toMatchObject({ subtotal: 1000, couponDiscount: 200, shipping: 24.5, freeShipping: false });
  store.coupons.set("TIERSHIP", { ...coupon, code: "TIERSHIP", type: "FREE_SHIPPING", value: 0 });
  const free = (await call("/api/v1/checkout/quote", "POST", { ...quoteInput(), couponCode: "TIERSHIP" })).body.data;
  expect(free).toMatchObject({ shipping: 0, freeShipping: true, rates: [{ baseAmount: 24.5, shipping: 0 }], selectedShipping: { quotedAmount: 24.5, chargedAmount: 0 } });
});
