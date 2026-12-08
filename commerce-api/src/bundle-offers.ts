import { z } from "zod";
import { AppError } from "./errors.js";
import type { StoredProduct } from "./store.js";

export const comboOfferSchema = z.object({
  packageId: z.string().uuid(),
  components: z.array(z.object({ variantId: z.string().uuid(), quantity: z.number().int().min(1).max(20) }).strict()).min(2).max(10),
}).strict();
export type ComboOffer = z.infer<typeof comboOfferSchema>;
export type Selection = { variantId: string; quantity: number };
export const isComboOfferProduct = (product: Pick<StoredProduct, "specifications" | "comboOffer">) =>
  Boolean(product.comboOffer) || Object.entries(product.specifications).some(([key, value]) => key.trim().toLowerCase() === "catalog purpose" && value.trim().toLowerCase() === "combo offer");
export function comboOfferFromMetadata(metadata: unknown) {
  if (typeof metadata === "string") { try { metadata = JSON.parse(metadata); } catch { return undefined; } }
  const value = metadata && typeof metadata === "object" && !Array.isArray(metadata) ? (metadata as Record<string, unknown>).comboOffer : undefined;
  const parsed = comboOfferSchema.safeParse(value);
  return parsed.success ? parsed.data : undefined;
}
const fail = (message: string): never => { throw new AppError(409, "COMBO_UNAVAILABLE", message); };
const find = (products: StoredProduct[], variantId: string) => {
  for (const product of products) {
    const variant = product.variants.find(item => item.id === variantId);
    if (variant) return { product, variant };
  }
  throw new AppError(409, "PRODUCT_UNAVAILABLE", "A selected product pack is no longer available");
};
export function offerComponents(product: StoredProduct, products: StoredProduct[], requireActive = true) {
  const offer = product.comboOffer || fail("This package configuration is unavailable. Please contact the store.");
  if (requireActive && product.status !== "ACTIVE") fail("This combo is no longer published");
  const quantities = new Map<string, number>();
  for (const component of offer.components) quantities.set(component.variantId, (quantities.get(component.variantId) || 0) + component.quantity);
  return [...quantities].map(([variantId, quantity]) => {
    const entry = find(products, variantId);
    if (isComboOfferProduct(entry.product) || entry.product.status !== "ACTIVE" || !entry.variant.active || quantity > 20)
      fail("An included product pack is no longer available");
    return { ...entry, quantity };
  });
}
export function comboOfferAvailable(product: StoredProduct, products: StoredProduct[]) {
  try {
    const components = offerComponents(product, products);
    return Math.max(0, Math.min(...components.map(item => Math.floor((item.variant.stock - item.variant.reserved) / item.quantity))));
  } catch { return 0; }
}
export type CheckoutLine = { variantId: string; name: string; sku: string; quantity: number; unitPrice: number; tax: number; pack: string; hsnCode: string; taxRate: number };

/** Expand virtual offers to real packs. Each allocated unit uses whole paise;
 * the component net values plus recorded tax equal the exact offer gross. */
export function checkoutSelectionLines(selections: Selection[], products: StoredProduct[], checkStock = true) {
  const sourceQuantities = new Map<string, number>();
  for (const line of selections) {
    if (!Number.isInteger(line.quantity) || line.quantity < 1 || line.quantity > 20) throw new AppError(422, "VARIANT_QUANTITY_LIMIT", "Each product option must contain 1–20 units");
    sourceQuantities.set(line.variantId, (sourceQuantities.get(line.variantId) || 0) + line.quantity);
  }
  if ([...sourceQuantities.values()].some(quantity => quantity > 20)) throw new AppError(422, "VARIANT_QUANTITY_LIMIT", "A single product option cannot exceed 20 units");
  const lines: CheckoutLine[] = [];
  let weight = 0, containsOffers = false;
  for (const [variantId, quantity] of sourceQuantities) {
    const { product, variant } = find(products, variantId);
    if (product.status !== "ACTIVE" || !variant.active) throw new AppError(409, "PRODUCT_UNAVAILABLE", `${product.name} is no longer available`);
    if (!isComboOfferProduct(product)) {
      lines.push({ variantId, name: product.name, sku: variant.sku, quantity, unitPrice: variant.price, tax: variant.price * quantity * product.taxRate / 100, pack: variant.title, hsnCode: product.hsnCode || "", taxRate: product.taxRate });
      weight += variant.weightGrams * quantity;
      continue;
    }
    containsOffers = true;
    const components = offerComponents(product, products);
    const units = components.flatMap(item => Array.from({ length: item.quantity }, () => ({ ...item, gross: item.variant.price * (1 + item.product.taxRate / 100) })));
    const grossWeight = units.reduce((sum, item) => sum + item.gross, 0);
    const totalPaise = Math.round(variant.price * 100);
    if (product.taxRate !== 0 || totalPaise < 1 || !Number.isFinite(grossWeight) || grossWeight <= 0) fail("The package price configuration is invalid");
    const allocations = units.map((item, index) => {
      const exact = totalPaise * item.gross / grossWeight;
      return { item, index, paise: Math.floor(exact), fraction: exact - Math.floor(exact) };
    });
    let remaining = totalPaise - allocations.reduce((sum, item) => sum + item.paise, 0);
    for (const allocation of [...allocations].sort((a, b) => b.fraction - a.fraction || a.index - b.index)) {
      if (remaining-- <= 0) break;
      allocation.paise++;
    }
    const groups = new Map<string, CheckoutLine>();
    for (const allocation of allocations) {
      const item = allocation.item, netPaise = Math.round(allocation.paise / (1 + item.product.taxRate / 100));
      const taxPaise = allocation.paise - netPaise;
      const key = `${item.variant.id}:${netPaise}:${taxPaise}`;
      const current = groups.get(key);
      if (current) { current.quantity += quantity; current.tax += taxPaise * quantity / 100; }
      else groups.set(key, { variantId: item.variant.id, name: `${item.product.name} — ${product.name}`, sku: item.variant.sku, quantity, unitPrice: netPaise / 100, tax: taxPaise * quantity / 100, pack: item.variant.title, hsnCode: item.product.hsnCode || "", taxRate: item.product.taxRate });
      weight += item.variant.weightGrams * quantity;
    }
    lines.push(...groups.values());
  }
  if (lines.length > 100) throw new AppError(422, "CART_LIMIT", "This selection contains too many separate packs. Please place a smaller order.");
  const physical = aggregateInventoryLines(lines);
  for (const item of physical) {
    if (item.quantity > 20) throw new AppError(422, "VARIANT_QUANTITY_LIMIT", "Combined individual items and packages cannot exceed 20 of the same pack");
    if (checkStock) {
      const { variant } = find(products, item.variantId);
      if (variant.stock - variant.reserved < item.quantity) throw new AppError(409, "INSUFFICIENT_STOCK", `Insufficient stock for ${variant.sku}`);
    }
  }
  return { lines, weight, containsOffers, subtotal: Math.round(lines.reduce((sum, line) => sum + line.unitPrice * line.quantity, 0) * 100) / 100, tax: lines.reduce((sum, line) => sum + line.tax, 0) };
}
export function aggregateInventoryLines<T extends Selection>(lines: T[]) {
  const totals = new Map<string, T>();
  for (const line of lines) {
    const current = totals.get(line.variantId);
    totals.set(line.variantId, current ? { ...current, quantity: current.quantity + line.quantity } : { ...line });
  }
  return [...totals.values()];
}

export function validateFixedOfferOrder(selections: Selection[], products: StoredProduct[], quoted: Array<{ variantId: string; quantity: number; unitPrice: number; tax: number }>) {
  const expected = checkoutSelectionLines(selections, products, false).lines;
  if (expected.length !== quoted.length || expected.some((line, index) => {
    const saved = quoted[index]!;
    return line.variantId !== saved.variantId || line.quantity !== saved.quantity || Math.abs(line.unitPrice - saved.unitPrice) > 0.000001 || Math.round(line.tax * 100) !== Math.round(saved.tax * 100);
  })) throw new AppError(409, "CHECKOUT_PRICE_CHANGED", "Package pricing or included packs changed. Review your bag before placing the order.");
}
