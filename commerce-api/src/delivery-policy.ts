export type DeliveryPolicy = {
  freeShippingThreshold: number;
  manualDeliveryEnabled: boolean;
  deliveryCharge: number;
  deliveryMinDays: number;
  deliveryMaxDays: number;
  deliveryEstimateBasis?: "ORDER" | "DISPATCH";
  weightBasedDelivery?: { threshold: number; chargePerKg: number } | null;
  settingsLoaded?: boolean;
};

const rupees = (amount: number) => new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: Number.isInteger(amount) ? 0 : 2 }).format(amount);
const atLeast = (subtotal: number, threshold: number) => Math.round(subtotal * 100) >= Math.round(threshold * 100);
export const usesWeightBasedDelivery = (policy: DeliveryPolicy) => policy.manualDeliveryEnabled && Boolean(policy.weightBasedDelivery);
/** Subtotal is the pre-GST merchandise value, before any offer discounts. */
export function manualDeliveryCharge(policy: DeliveryPolicy, subtotal: number, weightGrams: number) {
  const tier = policy.manualDeliveryEnabled ? policy.weightBasedDelivery : null;
  if (!tier || !atLeast(subtotal, tier.threshold)) return policy.deliveryCharge;
  return Math.round(weightGrams * Math.round(tier.chargePerKg * 100) / 1000) / 100;
}
export const freeDeliveryQualifies = (policy: DeliveryPolicy, subtotal: number) => {
  if (usesWeightBasedDelivery(policy)) return !atLeast(subtotal, policy.weightBasedDelivery!.threshold) && policy.deliveryCharge === 0;
  return policy.freeShippingThreshold === 0 || (policy.manualDeliveryEnabled && policy.deliveryCharge === 0) || atLeast(subtotal, policy.freeShippingThreshold);
};
export const deliveryEstimate = (policy: DeliveryPolicy) => `${policy.deliveryMinDays === policy.deliveryMaxDays ? policy.deliveryMaxDays : `${policy.deliveryMinDays}–${policy.deliveryMaxDays}`} ${policy.deliveryEstimateBasis === "ORDER" ? "days from placing your order" : "business days"}`;
export const deliveryRateEstimate = (rate: { etaDays: number; etaMinDays?: number; etaBasis?: "ORDER" | "DISPATCH" }) => {
  const range = rate.etaMinDays && rate.etaMinDays !== rate.etaDays ? `${rate.etaMinDays}–${rate.etaDays}` : rate.etaDays;
  return `${range} ${rate.etaBasis === "ORDER" ? `${rate.etaDays === 1 ? "day" : "days"} from placing your order` : `business ${rate.etaDays === 1 ? "day" : "days"} after dispatch`}`;
};
export function deliveryAnnouncement(policy: DeliveryPolicy) {
  if (policy.settingsLoaded === false) return "Delivery details at checkout";
  if (usesWeightBasedDelivery(policy)) {
    const tier = policy.weightBasedDelivery!;
    const below = policy.deliveryCharge === 0 ? "Free delivery" : `${rupees(policy.deliveryCharge)} delivery`;
    return `${below} below ${rupees(tier.threshold)} · ${rupees(tier.chargePerKg)} per kg delivery on ${rupees(tier.threshold)}+ item subtotal, prorated by weight`;
  }
  if (policy.freeShippingThreshold === 0 || (policy.manualDeliveryEnabled && policy.deliveryCharge === 0)) return "Free delivery on every order";
  const free = `Free delivery on ${rupees(policy.freeShippingThreshold)}+ item subtotal`;
  return policy.manualDeliveryEnabled ? `${rupees(policy.deliveryCharge)} delivery · ${free}` : free;
}
/** Delivery prices have one source: the delivery settings, never custom copy. */
export const additionalAnnouncement = (value: string) => /\b(?:free\s+(?:delivery|shipping)|(?:delivery|shipping)\s+(?:fee|charges?))\b/i.test(value) ? "" : value;
