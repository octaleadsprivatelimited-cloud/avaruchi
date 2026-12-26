import { useStorefrontConfig, type StorefrontConfig } from "@/lib/storefront-config";
import { publicContacts } from "../../../commerce-api/src/public-contacts";
import { whatsappChatHref } from "../../../commerce-api/src/whatsapp-link";

export function contactLinks(config: StorefrontConfig) {
  const store = publicContacts(config);
  const phone = store.supportPhone?.trim().replace(/[\s().-]/g, "") || "";
  const whatsapp = whatsappChatHref(store.whatsappUrl);
  const links = [];
  if (store.supportEmail) links.push({ key: "email", label: store.supportEmail, href: "mailto:" + store.supportEmail });
  if (/^\+?[0-9]{7,15}$/.test(phone)) links.push({ key: "phone", label: store.supportPhone, href: "tel:" + phone });
  if (whatsapp) links.push({ key: "whatsapp", label: "Chat on WhatsApp", href: whatsapp });
  return links.sort((a, b) => Number(b.key === store.primaryContact) - Number(a.key === store.primaryContact));
}

export function PublicContacts({ all = false, label, className }: { all?: boolean; label?: string; className?: string }) {
  const links = contactLinks(useStorefrontConfig());
  if (all && links.length) return <>{links.map(link => (
    <span key={link.key} style={{display: "block", overflowWrap: "anywhere"}}><a href={link.href}>{link.label}</a></span>
  ))}</>;
  const preferred = links[0];
  return <a className={className} href={preferred?.href || "/account?tab=Support"}>{label || preferred?.label || "customer support"}</a>;
}
