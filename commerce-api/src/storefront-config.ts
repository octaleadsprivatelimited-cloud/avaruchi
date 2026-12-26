import { z } from "zod";
import { additionalAnnouncement } from "./delivery-policy.js";
import { whatsappChatHref } from "./whatsapp-link.js";

const optionalUrl = z.union([
  z.string().url().max(1000).refine(value => /^https?:\/\//i.test(value), "Use an HTTP or HTTPS image URL"),
  z.string().regex(/^\/(?!\/).*/).max(1000),
  z.literal(""),
]);

export const storefrontConfigSchema = z.object({
  storeName: z.string().trim().min(2).max(100),
  legalName: z.string().trim().max(160).default(""),
  businessGstin: z.union([z.string().trim().toUpperCase().regex(/^\d{2}[A-Z]{5}\d{4}[A-Z][A-Z\d]Z[A-Z\d]$/),z.literal("")]).default(""),
  businessAddress: z.string().trim().max(500).default(""),
  logoUrl: optionalUrl.default(""),
  footerLogoUrl: optionalUrl.default(""),
  faviconUrl: optionalUrl.default(""),
  heroImageUrl: optionalUrl.default(""),
  heroImageAlt: z.string().trim().max(240).default(""),
  fssaiLicense: z.union([z.string().regex(/^\d{14}$/), z.literal("")]).default(""),
  analyticsPromptEnabled: z.boolean().default(false),
  primaryColor: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  accentColor: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  backgroundColor: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  currency: z.string().regex(/^[A-Z]{3}$/),
  locale: z.string().regex(/^[a-z]{2,3}(?:-[A-Z]{2})?$/),
  showSupportEmail: z.boolean().default(true),
  showSupportPhone: z.boolean().default(true),
  showWhatsApp: z.boolean().default(true),
  primaryContact: z.enum(["email", "phone", "whatsapp"]).default("email"),
  supportEmail: z.union([z.string().email().max(254), z.literal("")]).default(""),
  supportPhone: z.string().trim().max(30).default(""),
  whatsappUrl: z.string().trim().refine(value => !value || Boolean(whatsappChatHref(value)), "Enter a valid https://wa.me/ link").transform(whatsappChatHref).default(""),
  freeShippingThreshold: z.number().min(0).max(100000000).multipleOf(0.01).default(0),
  manualDeliveryEnabled: z.boolean().default(false),
  codEnabled: z.boolean().default(true),
  onlinePaymentDiscountEnabled: z.boolean().default(false),
  onlinePaymentDiscountType: z.enum(["PERCENTAGE", "FIXED_AMOUNT"]).default("PERCENTAGE"),
  onlinePaymentDiscountValue: z.number().min(0).max(100000).multipleOf(0.01).default(0),
  deliveryCharge: z.number().min(0).max(100000).multipleOf(0.01).default(0),
  weightBasedDelivery: z.object({
    threshold: z.number().positive().max(100000000).multipleOf(0.01),
    chargePerKg: z.number().positive().max(100000).multipleOf(0.01),
  }).strict().nullable().default(null),
  deliveryMinDays: z.number().int().min(1).max(60).default(4),
  deliveryMaxDays: z.number().int().min(1).max(60).default(5),
  deliveryEstimateBasis: z.enum(["ORDER", "DISPATCH"]).default("ORDER"),
  announcement: z.string().trim().max(180).default("").transform(additionalAnnouncement),
  footerTagline: z.string().trim().max(240).default(""),
  seoTitle: z.string().trim().max(70).default(""),
  seoDescription: z.string().trim().max(170).default(""),
  primaryDomain: z.string().trim().toLowerCase().max(253).refine(value => !value || /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)*[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(value), "Enter a valid hostname").default(""),
}).refine(value => value.deliveryMaxDays >= value.deliveryMinDays, { path: ["deliveryMaxDays"], message: "Latest delivery day must be on or after the earliest day" })
  .refine(value => value.onlinePaymentDiscountType !== "PERCENTAGE" || value.onlinePaymentDiscountValue <= 100, { path: ["onlinePaymentDiscountValue"], message: "Percentage discount cannot exceed 100%" });

export type StorefrontConfig = z.infer<typeof storefrontConfigSchema>;

export const defaultStorefrontConfig: StorefrontConfig = {
  storeName: "Aavaruchi", legalName: "LAKSHMI'S TAPASI TREATS", businessGstin:"", businessAddress:"", logoUrl: "/favicon.svg", footerLogoUrl: "", faviconUrl: "/favicon.svg", heroImageUrl: "", heroImageAlt: "", fssaiLicense: "", analyticsPromptEnabled: false,
  primaryColor: "#173f2b", accentColor: "#dc6b32", backgroundColor: "#fbf7ec",
  currency: "INR", locale: "en-IN", supportEmail: "contact@aavaruchi.in",
  showSupportEmail: true, showSupportPhone: true, showWhatsApp: true, primaryContact: "email",
  supportPhone: "", whatsappUrl: "", freeShippingThreshold: 0, manualDeliveryEnabled: false, deliveryCharge: 0, weightBasedDelivery: null, deliveryMinDays: 4, deliveryMaxDays: 5, deliveryEstimateBasis: "ORDER", announcement: "",
  codEnabled: true, onlinePaymentDiscountEnabled: false, onlinePaymentDiscountType: "PERCENTAGE", onlinePaymentDiscountValue: 0,
  footerTagline: "Traditional Andhra pickles, made with love.", seoTitle: "Aavaruchi | Authentic Andhra Pickles",
  seoDescription: "Discover traditional Andhra pickles, powders and fryums from Aavaruchi. Choose your favourite flavours and available pack sizes.", primaryDomain: "",
};

export function normalizeHostname(value: string | undefined) {
  const hostname = ((value || "localhost").split(",")[0] || "localhost").trim().toLowerCase().replace(/:\d+$/, "");
  return /^(?:[a-z0-9-]+\.)*[a-z0-9-]+$/.test(hostname) ? hostname : "localhost";
}

export function storefrontSettingKey(hostname: string) {
  return `storefront:${normalizeHostname(hostname)}`;
}
