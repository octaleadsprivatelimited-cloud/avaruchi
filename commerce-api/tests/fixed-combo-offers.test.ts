import crypto from "node:crypto";
import type { Server } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { CommerceStore, type StoredProduct } from "../src/store.js";
import type { AppConfig } from "../src/config.js";
import { signAccessToken } from "../src/security.js";
import { aggregateInventoryLines, checkoutSelectionLines, comboOfferAvailable, validateFixedOfferOrder } from "../src/bundle-offers.js";
import { buildMerchantFeed, buildSitemap } from "../src/catalog-discovery.js";

const product = (name: string, price: number): StoredProduct => ({
  id: crypto.randomUUID(), name, slug: name.toLowerCase().replaceAll(" ", "-"), description: `${name} pack details`, category: "Pickles", brand: "Aavaruchi", status: "ACTIVE", taxRate: 0, specifications: {}, media: [], createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
  variants: [{ id: crypto.randomUUID(), sku: `PACK-${crypto.randomUUID()}`, title: "1 kg", active: true, price, mrp: price, stock: 50, reserved: 0, weightGrams: 1000, attributes: { "Pack size": "1 kg" } }],
});
const offer = (name: string, price: number, components: StoredProduct[]): StoredProduct => ({
  ...product(name, price), category: "Combos", specifications: { "Catalog purpose": "Combo offer" },
  comboOffer: { packageId: crypto.randomUUID(), components: components.map(item => ({ variantId: item.variants[0]!.id, quantity: 1 })) },
});

it("keeps two prices for identical component packs and derives all availability from the shared packs", () => {
  const packs = [product("Chicken", 1000), product("Boneless chicken", 1500)];
  const first = offer("Chicken combo A", 2000, packs), second = offer("Chicken combo B", 2300, packs);
  first.variants[0]!.stock = 0; second.variants[0]!.stock = 999999;
  const products = [...packs, first, second];
  const one = checkoutSelectionLines([{ variantId: first.variants[0]!.id, quantity: 1 }], products);
  const two = checkoutSelectionLines([{ variantId: second.variants[0]!.id, quantity: 1 }], products);
  expect(one.subtotal + one.tax).toBe(2000);
  expect(two.subtotal + two.tax).toBe(2300);
  expect(one.weight).toBe(2000);
  expect(one.lines.map(line => line.variantId)).toEqual(two.lines.map(line => line.variantId));
  expect(one.lines.map(line => line.unitPrice)).not.toEqual(two.lines.map(line => line.unitPrice));
  expect(comboOfferAvailable(first, products)).toBe(50);
  packs[1]!.variants[0]!.reserved = 50;
  expect(comboOfferAvailable(second, products)).toBe(0);
  expect(() => checkoutSelectionLines([{ variantId: second.variants[0]!.id, quantity: 1 }], products)).toThrow("Insufficient stock");
});

it("preserves exact inclusive package paise across component tax rates and quantities", () => {
  const packs = [product("Taxed mango", 475.25), product("Taxed gongura", 399.99)];
  packs[0]!.taxRate = 18; packs[1]!.taxRate = 5;
  const packageProduct = offer("Taxed package", 799.37, packs);
  packageProduct.comboOffer!.components[0]!.quantity = 2;
  const products = [...packs, packageProduct];
  const selections = [{ variantId: packageProduct.variants[0]!.id, quantity: 3 }];
  const quote = checkoutSelectionLines(selections, products);
  expect(Math.round((quote.subtotal + quote.tax) * 100)).toBe(79937 * 3);
  expect(quote.lines.every(line => Math.abs(line.unitPrice * 100 - Math.round(line.unitPrice * 100)) < 0.000001)).toBe(true);
  expect(aggregateInventoryLines(quote.lines).map(line => line.quantity)).toEqual([6, 3]);
  validateFixedOfferOrder(selections, products, quote.lines);
  expect(() => validateFixedOfferOrder(selections, products, quote.lines.map((line, index) => index ? line : { ...line, unitPrice: line.unitPrice - 0.01 }))).toThrow("pricing");
  packageProduct.variants[0]!.price += 1;
  expect(() => validateFixedOfferOrder(selections, products, quote.lines)).toThrow("pricing");
});

it("checks offer/individual overlap before reserving and rejects nested virtual components", () => {
  const packs = [product("Mango", 475), product("Gongura", 400)];
  const first = offer("Pair one", 800, packs), second = offer("Pair two", 825, packs);
  packs[0]!.variants[0]!.stock = 2;
  const products = [...packs, first, second];
  const selections = [first, second].map(item => ({ variantId: item.variants[0]!.id, quantity: 1 }));
  expect(checkoutSelectionLines(selections, products).subtotal).toBe(1625);
  expect(() => checkoutSelectionLines([...selections, { variantId: packs[0]!.variants[0]!.id, quantity: 1 }], products)).toThrow("Insufficient stock");
  second.comboOffer!.components[0]!.variantId = first.variants[0]!.id;
  expect(() => checkoutSelectionLines([{ variantId: second.variants[0]!.id, quantity: 1 }], products)).toThrow("included product");
});

describe("fixed-price package API", () => {
  let server: Server, base: string, store: CommerceStore, token: string;
  let packs: StoredProduct[], first: any, second: any;
  const config: AppConfig = {
    NODE_ENV: "test", PORT: 4010, USE_DATABASE: false, DATABASE_URL: "mysql://test:test@localhost/test",
    JWT_SECRET: "test-access-secret-that-is-at-least-32-chars", JWT_REFRESH_SECRET: "test-refresh-secret-that-is-at-least-32-chars", INTEGRATION_ENCRYPTION_KEY: "test-encryption-key-that-is-at-least-32-chars",
    CORS_ORIGINS: "http://localhost:5180", TRUST_PROXY: "", UPLOAD_DIR: "uploads", PUBLIC_UPLOAD_BASE_URL: "http://localhost:4010/uploads",
  };
  const request = async (path: string, method = "GET", body?: unknown, headers: Record<string, string> = {}) => {
    const response = await fetch(`${base}${path}`, { method, headers: { "content-type": "application/json", ...headers }, ...(body ? { body: JSON.stringify(body) } : {}) });
    return { status: response.status, body: await response.json() };
  };
  const admin = () => ({ authorization: `Bearer ${token}` });
  const input = (name: string, fixedPrice: number | null = 2000) => ({ name, description: "Two included chicken packs", status: "ACTIVE", couponCode: "", fixedPrice, image: "/images/combos/chicken.webp", imageAlt: `${name} package`, components: packs.map(item => ({ variantId: item.variants[0]!.id, quantity: 1 })) });
  beforeAll(async () => {
    store = new CommerceStore();
    const created = await createApp({ config, store });
    const user = store.createUser({ name: "Admin", email: "avaruchi.admin.fixture@gmail.com", role: "ADMIN", permissions: ["*"] });
    token = signAccessToken({ sub: user.id, role: user.role, permissions: user.permissions }, config.JWT_SECRET);
    packs = [product("Chicken pack", 1000), product("Boneless chicken pack", 1500)];
    packs.forEach(item => store.products.set(item.id, item));
    server = created.app.listen(0);
    await new Promise<void>(resolve => server.once("listening", resolve));
    const address = server.address(); if (!address || typeof address === "string") throw new Error("No test port");
    base = `http://127.0.0.1:${address.port}`;
    first = (await request("/api/v1/admin/combos", "POST", input("Chicken package one", 2000), admin())).body.data;
    second = (await request("/api/v1/admin/combos", "POST", input("Chicken package two", 2300), admin())).body.data;
  });
  afterAll(async () => { if (server) await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())); });

  it("publishes distinct authoritative offers and hides backing products from normal discovery", async () => {
    expect(first.offerVariantId).toEqual(expect.any(String));
    expect(first.offerVariantId).not.toBe(second.offerVariantId);
    const combos = (await request("/api/v1/combos")).body.data;
    expect(combos).toContainEqual(expect.objectContaining({ id: first.id, total: 2000, regularTotal: 2500, image: "/images/combos/chicken.webp" }));
    expect(combos).toContainEqual(expect.objectContaining({ id: second.id, total: 2300 }));
    const backing = store.listProducts().find(item => item.variants.some(variant => variant.id === first.offerVariantId))!;
    expect(backing.variants[0]!.stock).toBe(0);
    expect((await request("/api/v1/products")).body.data.some((item: any) => item.id === backing.id)).toBe(false);
    expect((await request(`/api/v1/products/${backing.id}`)).status).toBe(404);
    expect((await request("/api/v1/search/suggestions?q=Chicken%20package")).body.data).toEqual([]);
    expect((await request("/api/v1/admin/products", "GET", undefined, admin())).body.data.items.some((item: any) => item.id === backing.id)).toBe(false);
    expect(buildSitemap(store.products.values(), "https://store.example")).not.toContain(backing.slug);
    expect(buildMerchantFeed(store.products.values(), "https://store.example").xml).not.toContain(first.offerVariantId);
  });

  it("keeps two distinct native cart entries and exposes current shared availability", async () => {
    const headers = { "x-cart-token": crypto.randomUUID() };
    const one = await request(`/api/v1/cart/combos/${first.id}`, "PUT", { lines: [] }, headers);
    expect(one.status).toBe(200);
    expect(one.body.data.product).toMatchObject({ category: "Combos", specifications: { "Catalog purpose": "Combo offer" }, variants: [expect.objectContaining({ id: first.offerVariantId, price: 2000, stock: 50, reserved: 0 })] });
    const two = await request(`/api/v1/cart/combos/${second.id}`, "PUT", { lines: one.body.data.lines.map(({ variantId, quantity }: any) => ({ variantId, quantity })) }, headers);
    expect(two.status).toBe(200);
    const cart = (await request("/api/v1/cart", "GET", undefined, headers)).body.data;
    expect(cart).toHaveLength(2);
    expect(cart.map((item: any) => item.variant.price)).toEqual([2000, 2300]);
  });

  it("creates physical component orders and releases every shared reservation once after cancellation", async () => {
    const lines = [{ variantId: first.offerVariantId, quantity: 1 }, { variantId: second.offerVariantId, quantity: 1 }, { variantId: packs[0]!.variants[0]!.id, quantity: 1 }];
    const quote = await request("/api/v1/checkout/quote", "POST", { lines, postalCode: "500013", paymentProvider: "development" });
    expect(quote.status).toBe(200);
    expect(quote.body.data.subtotal + quote.body.data.tax).toBe(5300);
    const created = await request("/api/v1/checkout", "POST", { lines, postalCode: "500013", paymentProvider: "development", expectedTotal: quote.body.data.total, contact: { name: "Combo Customer", email: "combo@example.com", phone: "9876543210" }, shippingAddress: { line1: "Test address", city: "Hyderabad", state: "Telangana", country: "IN" } }, { "idempotency-key": crypto.randomUUID() });
    expect(created.status).toBe(201);
    expect(created.body.data.order.lines.every((line: any) => packs.some(item => item.variants[0]!.id === line.variantId))).toBe(true);
    expect(packs.map(item => item.variants[0]!.reserved)).toEqual([3, 2]);
    const cancel = { orderNumber: created.body.data.order.number, providerOrderId: created.body.data.payment.externalId, attemptToken: created.body.data.paymentAttemptToken, type: "CANCELLED" };
    expect((await request("/api/v1/payments/client-events", "POST", cancel)).status).toBe(200);
    expect((await request("/api/v1/payments/client-events", "POST", cancel)).status).toBe(200);
    expect(packs.map(item => item.variants[0]!.reserved)).toEqual([0, 0]);
    expect(packs.map(item => item.variants[0]!.stock)).toEqual([50, 50]);
  });

  it("preserves IDs while editing prices and exposes archived native cart items for removal", async () => {
    const headers = { "x-cart-token": crypto.randomUUID() };
    await request(`/api/v1/cart/combos/${first.id}`, "PUT", { lines: [] }, headers);
    const updated = await request(`/api/v1/admin/combos/${first.id}`, "PUT", { ...input(first.name, 2100), image: "", imageAlt: "" }, admin());
    expect(updated.status).toBe(200);
    expect(updated.body.data).toMatchObject({ offerVariantId: first.offerVariantId, fixedPrice: 2100 });
    const archive = await request(`/api/v1/admin/combos/${first.id}`, "PUT", { ...input(first.name, 1), status: "ARCHIVED" }, admin());
    expect(archive.status).toBe(200);
    expect(archive.body.data.fixedPrice).toBe(2100);
    const cart = (await request("/api/v1/cart", "GET", undefined, headers)).body.data;
    expect(cart).toHaveLength(1);
    expect(cart[0].variant).toMatchObject({ id: first.offerVariantId, stock: 0 });
    expect((await request("/api/v1/cart/items", "PUT", { variantId: first.offerVariantId, quantity: 0 }, headers)).status).toBe(200);
  });

  it("rejects fixed-price/coupon stacking and supports explicit reset to legacy component pricing", async () => {
    expect((await request("/api/v1/admin/combos", "POST", { ...input("Invalid stacked package"), couponCode: "SOMECODE" }, admin())).status).toBe(422);
    const coupon = await request("/api/v1/coupons/validate", "POST", { code: "SOMECODE", lines: [{ variantId: second.offerVariantId, quantity: 1 }] });
    expect(coupon.status).toBe(422);
    const reset = await request(`/api/v1/admin/combos/${second.id}`, "PUT", input(second.name, null), admin());
    expect(reset.status).toBe(200);
    expect(reset.body.data).toMatchObject({ offerVariantId: second.offerVariantId, fixedPrice: null, preview: { total: 2500 } });
    const added = await request(`/api/v1/cart/combos/${second.id}`, "PUT", { lines: [] }, { "x-cart-token": crypto.randomUUID() });
    expect(added.status).toBe(200);
    expect(added.body.data.lines.map((line: any) => line.variantId)).toEqual(packs.map(item => item.variants[0]!.id));
  });
});
