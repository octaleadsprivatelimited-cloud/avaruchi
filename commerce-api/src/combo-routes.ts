import crypto from "node:crypto";
import type express from "express";
import type { CommerceStore, StoredCoupon, StoredProduct } from "./store.js";
import { comboOfferProductDto } from "./admin-products.js";
import { isComboOfferProduct } from "./bundle-offers.js";
import type { PrismaPersistence } from "./persistence.js";
import { validate } from "./validate.js";
import { AppError } from "./errors.js";
import { couponBenefit } from "./coupon-policy.js";
import { isSampleProduct } from "./catalog-discovery.js";
import { assertComboCartBaseline, comboCartLines, comboCartSchema, comboPackageSchema, comboPackagesSchema, normalizeCombo, resolveCombo, type ComboPackage } from "./combo-packages.js";

type Dependencies = {
  app: express.Express;
  store: CommerceStore;
  persistence: PrismaPersistence | null;
  auth: express.RequestHandler;
  optionalAuth: express.RequestHandler;
  authorize: (permission: string) => express.RequestHandler;
  hostname: (req: express.Request) => string;
  cartKey: (req: express.Request, res: express.Response) => string;
  readCoupons: (codes?: string[]) => Promise<StoredCoupon[]>;
};

export function registerComboRoutes({ app, store, persistence, auth, optionalAuth, authorize, hostname, cartKey, readCoupons }: Dependencies) {
  const development = new Map<string, ComboPackage[]>();
  const key = (req: express.Request) => `combos:${hostname(req)}`;
  const read = async (req: express.Request) => comboPackagesSchema.parse(
    persistence ? await persistence.getSetting(key(req)) || [] : development.get(key(req)) || [],
  );
  // Serialize each settings write so two editors cannot lose another package.
  let writes = Promise.resolve();
  const write = async (req: express.Request, change: (items: ComboPackage[]) => ComboPackage[]) => {
    const operation = writes.then(async () => {
      const previous = await read(req);
      const changed = change(previous);
      const backings: StoredProduct[] = [];
      const next = changed.map(combo => {
        if (combo === previous.find(item => item.id === combo.id)) return combo;
        if (combo.fixedPrice === undefined && !combo.offerVariantId) return combo;
        const current = combo.offerVariantId ? store.listProducts().find(product => product.variants.some(variant => variant.id === combo.offerVariantId)) : undefined;
        if (combo.offerVariantId && (!current?.comboOffer || current.comboOffer.packageId !== combo.id)) throw new AppError(422, "COMBO_OFFER_INVALID", "The offer SKU does not belong to this package");
        const variantId = combo.offerVariantId || crypto.randomUUID();
        const existingVariant = current?.variants.find(variant => variant.id === variantId);
        const price = combo.fixedPrice ?? existingVariant?.price;
        if (price === undefined) return combo;
        const active = combo.fixedPrice !== null && combo.status === "ACTIVE";
        const media = combo.image ? [{ id: current?.media[0]?.id || crypto.randomUUID(), url: combo.image, alt: combo.imageAlt || combo.name, type: "IMAGE" as const, position: 0 }] : combo.image === "" ? [] : current?.media || [];
        const product: StoredProduct = {
          id: current?.id || crypto.randomUUID(), name: combo.name, slug: current?.slug || `combo-${combo.id}`,
          description: combo.description || `${combo.name} combo package. See the included product packs.`, category: "Combos", brand: current?.brand || "Aavaruchi",
          status: active ? "ACTIVE" : combo.status === "DRAFT" && combo.fixedPrice !== null ? "DRAFT" : "ARCHIVED", taxRate: 0,
          specifications: { "Catalog purpose": "Combo offer" }, comboOffer: { packageId: combo.id, components: combo.components }, media,
          variants: [{ id: variantId, sku: existingVariant?.sku || `AVA-COMBO-${combo.id}`, title: "Complete package", active, price, mrp: price, stock: 0, reserved: 0, attributes: { Package: "Complete package" }, weightGrams: 1 }],
          createdAt: current?.createdAt || new Date().toISOString(), updatedAt: new Date().toISOString(),
        };
        backings.push(product);
        return { ...combo, offerVariantId: variantId };
      });
      comboPackagesSchema.parse(next);
      if (persistence) await persistence.saveComboOffers(key(req), next, backings);
      else development.set(key(req), next);
      backings.forEach(product => store.products.set(product.id, product));
      store.auditLogs.unshift({ id: crypto.randomUUID(), action: "combos.updated", resource: "Setting", resourceId: key(req), actorId: req.principal!.sub, createdAt: new Date().toISOString() });
      return next;
    });
    writes = operation.then(() => undefined, () => undefined);
    return operation;
  };
  const comboCoupons = async (combos: Pick<ComboPackage, "couponCode">[]) => new Map(
    (await readCoupons([...new Set(combos.map(combo => combo.couponCode).filter(Boolean))])).map(coupon => [coupon.code, coupon]),
  );
  const dto = (combo: ComboPackage, coupon?: StoredCoupon) => {
    const result = resolveCombo(combo, store.listProducts());
    let couponOffer: { code: string; discount: number; minimumSpend: number; expiresAt: string; freeShipping: boolean } | null = null;
    if (coupon && !result.issues.length) {
      try {
        const benefit = couponBenefit(coupon, combo.components.map(item => {
          const { product, variant } = store.getVariant(item.variantId);
          return { productId: product.id, unitPrice: variant.price, quantity: item.quantity };
        }));
        couponOffer = { code: coupon.code, discount: benefit.discount, minimumSpend: coupon.minimumSpend, expiresAt: new Date(coupon.endsAt).toISOString(), freeShipping: benefit.freeShipping };
      } catch { /* Expired/ineligible offers are not advertised. Checkout revalidates customer eligibility. */ }
    }
    return { ...result, couponOffer: result.fixedPrice !== null ? null : couponOffer };
  };
  const respond = (res: express.Response, data: unknown, status = 200) => res.status(status).json({ success: true, data, message: "Success" });

  app.get("/api/v1/combos", async (req, res) => {
    const items = (await read(req)).filter(item => item.status === "ACTIVE");
    const coupons = await comboCoupons(items);
    return respond(res, items.map(item => dto(item, coupons.get(item.couponCode))).filter(item => !item.issues.length));
  });
  app.get("/api/v1/admin/combos", auth, authorize("products:read"), async (req, res) => {
    const items = await read(req);
    const coupons = await comboCoupons(items);
    return respond(res, items.map(item => ({ ...item, fixedPrice: item.fixedPrice === null || !item.offerVariantId ? null : store.listProducts().flatMap(product => product.variants).find(variant => variant.id === item.offerVariantId)?.price ?? null, preview: dto(item, coupons.get(item.couponCode)) })));
  });
  app.get("/api/v1/admin/combos/catalog", auth, authorize("products:read"), (_req, res) => respond(res, store.listProducts().filter(product => product.status !== "ARCHIVED" && !isSampleProduct(product) && !isComboOfferProduct(product)).map(product => ({
    id: product.id, name: product.name, status: product.status, taxRate: product.taxRate,
    variants: product.variants.filter(variant => variant.active).map(variant => ({ id: variant.id, title: variant.title, price: variant.price, available: Math.max(0, variant.stock - variant.reserved) })),
  }))));
  app.get("/api/v1/admin/combos/coupons", auth, authorize("products:read"), async (_req, res) => respond(res, (await readCoupons()).map(coupon => ({ code: coupon.code, enabled: coupon.enabled, startsAt: coupon.startsAt, endsAt: coupon.endsAt }))));
  const input = (requested: ReturnType<typeof comboPackageSchema.parse>, coupons: Map<string, StoredCoupon>, existing?: ComboPackage) => {
    const archiving = requested.status === "ARCHIVED" && Boolean(existing);
    // Archiving an existing package preserves its stored composition even if a
    // pack has since disappeared. It cannot create or replace invalid links.
    if (!existing && requested.offerVariantId) throw new AppError(422, "COMBO_OFFER_INVALID", "Offer SKUs are created by the package editor");
    const currentPrice = existing?.offerVariantId && existing.fixedPrice !== null ? store.listProducts().flatMap(product => product.variants).find(variant => variant.id === existing.offerVariantId)?.price : undefined;
    const preserved = { ...requested, offerVariantId: existing?.offerVariantId, fixedPrice: requested.fixedPrice === undefined ? currentPrice ?? existing?.fixedPrice : requested.fixedPrice, image: requested.image === undefined ? existing?.image : requested.image, imageAlt: requested.imageAlt === undefined ? existing?.imageAlt : requested.imageAlt };
    const value = archiving ? { ...preserved, components: existing!.components, couponCode: existing!.couponCode, fixedPrice: currentPrice ?? existing!.fixedPrice, image: existing!.image, imageAlt: existing!.imageAlt } : preserved;
    const parsed = normalizeCombo(value, store.listProducts(), archiving);
    if (parsed.fixedPrice !== undefined && parsed.fixedPrice !== null && parsed.couponCode) throw new AppError(422, "COMBO_PRICING_CONFLICT", "Fixed-price packages cannot also include an offer code");
    if (!archiving && parsed.couponCode && !coupons.has(parsed.couponCode)) throw new AppError(422, "COMBO_COUPON_INVALID", "Choose an existing coupon or leave the offer code empty");
    return parsed;
  };
  app.post("/api/v1/admin/combos", auth, authorize("products:create"), validate(comboPackageSchema), async (req, res) => {
    const requested = comboPackageSchema.parse(req.body);
    const coupons = await comboCoupons([requested]);
    const combo = { ...input(requested, coupons), id: crypto.randomUUID(), updatedAt: new Date().toISOString() };
    const items = await write(req, items => [...items, combo]);
    const saved = items.find(item => item.id === combo.id)!;
    return respond(res, { ...saved, preview: dto(saved, coupons.get(saved.couponCode)) }, 201);
  });
  app.put("/api/v1/admin/combos/:id", auth, authorize("products:update"), validate(comboPackageSchema), async (req, res) => {
    const requested = comboPackageSchema.parse(req.body);
    const coupons = await comboCoupons([requested]);
    const items = await write(req, current => {
      const existing = current.find(item => item.id === req.params.id);
      if (!existing) throw new AppError(404, "COMBO_NOT_FOUND", "Combo package not found");
      const parsed = input(requested, coupons, existing);
      return current.map(item => item.id === req.params.id ? { ...parsed, id: item.id, updatedAt: new Date().toISOString() } : item);
    });
    const combo = items.find(item => item.id === req.params.id)!;
    return respond(res, { ...combo, preview: dto(combo, coupons.get(combo.couponCode)) });
  });
  app.put("/api/v1/cart/combos/:id", optionalAuth, validate(comboCartSchema), async (req, res) => {
    const combo = (await read(req)).find(item => item.id === req.params.id && item.status === "ACTIVE");
    if (!combo) throw new AppError(404, "COMBO_NOT_FOUND", "This combo package is not available");
    const coupons = await comboCoupons([combo]);
    const lines = comboCartLines(combo, req.body.lines, store.listProducts());
    const owner = cartKey(req, res);
    // Persist the whole cart in one transaction before updating the in-memory
    // cart. A failed component or database operation cannot add half a combo.
    if (persistence) await persistence.replaceCartItems(owner, lines, req.body.lines);
    else assertComboCartBaseline([...(store.carts.get(owner) || [])].map(([variantId, quantity]) => ({ variantId, quantity })), req.body.lines, lines);
    store.carts.set(owner, new Map(lines.map(item => [item.variantId, item.quantity])));
    const backing = combo.offerVariantId && combo.fixedPrice !== null ? store.listProducts().find(product => product.variants.some(variant => variant.id === combo.offerVariantId)) : undefined;
    return respond(res, { lines, combo: dto(combo, coupons.get(combo.couponCode)), ...(backing ? { product: comboOfferProductDto(backing, store.listProducts()) } : {}) });
  });
}
