import { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  ExternalLink,
  Package,
  Plus,
  RefreshCw,
  Save,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { money } from "@/data/commerce";
import { commerceApi } from "@/lib/commerce-api";
import type { ComboPackage } from "@/lib/combo-packages";
import { Link } from "@/lib/navigation";
import "@/combo-packages.css";

type Component = { variantId: string; quantity: number };
type ComboDetails = {
  name: string;
  description: string;
  status: "DRAFT" | "ACTIVE" | "ARCHIVED";
  couponCode: string;
  components: Component[];
};
type Draft = ComboDetails & {
  fixedPrice: string;
  image: string;
  imageAlt: string;
};
type SavedCombo = ComboDetails & {
  fixedPrice?: number | null;
  image?: string;
  imageAlt?: string;
  id: string;
  updatedAt: string;
  preview: ComboPackage;
};
type CatalogProduct = {
  id: string;
  name: string;
  status: string;
  taxRate: number;
  variants: Array<{
    id: string;
    title: string;
    price: number;
    available: number;
  }>;
};
type Coupon = {
  code: string;
  enabled: boolean;
  startsAt: number;
  endsAt: number;
};
const emptyDraft = (): Draft => ({
  name: "",
  description: "",
  status: "DRAFT",
  couponCode: "",
  fixedPrice: "",
  image: "",
  imageAlt: "",
  components: [
    { variantId: "", quantity: 1 },
    { variantId: "", quantity: 1 },
  ],
});

export function AdminCombosWorkspace({
  canCreate = false,
  canUpdate = false,
}: {
  canCreate?: boolean;
  canUpdate?: boolean;
}) {
  const [combos, setCombos] = useState<SavedCombo[]>([]);
  const [catalog, setCatalog] = useState<CatalogProduct[]>([]);
  const [coupons, setCoupons] = useState<Coupon[]>([]);
  const [draft, setDraft] = useState<Draft>(emptyDraft);
  const [selected, setSelected] = useState("");
  const [loading, setLoading] = useState(true);
  const [ready, setReady] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const load = useCallback(async () => {
    setLoading(true);
    setReady(false);
    setLoadError("");
    setError("");
    try {
      const [items, products, offers] = await Promise.all([
        commerceApi<SavedCombo[]>("/api/v1/admin/combos"),
        commerceApi<CatalogProduct[]>("/api/v1/admin/combos/catalog"),
        commerceApi<Coupon[]>("/api/v1/admin/combos/coupons"),
      ]);
      setCombos(items);
      setCatalog(products);
      setCoupons(offers);
      setReady(true);
    } catch (reason) {
      setLoadError(
        reason instanceof Error
          ? reason.message
          : "Combo packages could not be loaded.",
      );
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);
  const options = useMemo(
    () =>
      catalog.flatMap((product) =>
        product.variants.map((variant) => ({
          ...variant,
          productId: product.id,
          product: product.name,
          productStatus: product.status,
          taxRate: product.taxRate,
          unitPrice:
            Math.round(variant.price * (1 + product.taxRate / 100) * 100) / 100,
        })),
      ),
    [catalog],
  );
  const included = draft.components.map((component) => ({
    ...component,
    option: options.find((item) => item.id === component.variantId),
  }));
  const distinctProducts = new Set(
    included.map((item) => item.option?.productId).filter(Boolean),
  );
  const duplicatePack =
    new Set(draft.components.map((item) => item.variantId).filter(Boolean))
      .size !== draft.components.filter((item) => item.variantId).length;
  const archiving = Boolean(selected) && draft.status === "ARCHIVED";
  const completeSelection =
    included.every(
      (item) =>
        item.option &&
        Number.isInteger(item.quantity) &&
        item.quantity >= 1 &&
        item.quantity <= 20,
    ) &&
    distinctProducts.size >= 2 &&
    !duplicatePack;
  const productsPublished = included.every(
    (item) => item.option?.productStatus === "ACTIVE",
  );
  const invalidComposition =
    draft.name.trim().length < 2 ||
    (!archiving &&
      (!completeSelection ||
        (draft.status === "ACTIVE" && !productsPublished)));
  const priceText = draft.fixedPrice.trim();
  const fixedPrice = priceText ? Number(priceText) : null;
  const invalidPrice =
    fixedPrice !== null &&
    (!/^\d+(?:\.\d{1,2})?$/.test(priceText) ||
      !Number.isFinite(fixedPrice) ||
      fixedPrice <= 0);
  const conflictingCoupon = fixedPrice !== null && Boolean(draft.couponCode);
  const invalid = invalidComposition || invalidPrice || conflictingCoupon;
  const subtotal = included.reduce(
    (sum, item) => sum + (item.option?.price || 0) * (item.quantity || 0),
    0,
  );
  const tax = included.reduce(
    (sum, item) =>
      sum +
      ((item.option?.price || 0) *
        (item.quantity || 0) *
        (item.option?.taxRate || 0)) /
        100,
    0,
  );
  const total =
    Math.round((subtotal + Math.round(tax * 100) / 100) * 100) / 100;
  const available =
    !completeSelection || !productsPublished
      ? 0
      : Math.min(
          ...included.map((item) =>
            Math.floor(item.option!.available / item.quantity),
          ),
        );
  const select = (combo?: SavedCombo) => {
    setError("");
    setSelected(combo?.id || "");
    const editor = document.getElementById("combo-package-editor");
    editor?.scrollTo({ top: 0 });
    if (window.matchMedia("(max-width: 950px)").matches) editor?.scrollIntoView({ block: "start" });
    setDraft(
      combo
        ? {
            name: combo.name,
            description: combo.description,
            status: combo.status,
            couponCode: combo.couponCode,
            fixedPrice:
              combo.fixedPrice == null ? "" : String(combo.fixedPrice),
            image: combo.image || "",
            imageAlt: combo.imageAlt || "",
            components: combo.components.map((item) => ({ ...item })),
          }
        : emptyDraft(),
    );
  };
  const changeStatus = (status: Draft["status"]) => {
    const saved =
      status === "ARCHIVED"
        ? combos.find((combo) => combo.id === selected)
        : undefined;
    setDraft((current) => ({
      ...current,
      status,
      ...(saved
        ? {
            components: saved.components.map((item) => ({ ...item })),
            couponCode: saved.couponCode,
            fixedPrice:
              saved.fixedPrice == null ? "" : String(saved.fixedPrice),
            image: saved.image || "",
            imageAlt: saved.imageAlt || "",
          }
        : {}),
    }));
  };
  const component = (index: number, patch: Partial<Component>) =>
    setDraft((current) => ({
      ...current,
      components: current.components.map((item, position) =>
        position === index ? { ...item, ...patch } : item,
      ),
    }));
  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    if (
      invalid ||
      busy ||
      loading ||
      !ready ||
      (selected ? !canUpdate : !canCreate)
    )
      return;
    setBusy(true);
    setError("");
    try {
      const saved = await commerceApi<SavedCombo>(
        selected ? `/api/v1/admin/combos/${selected}` : "/api/v1/admin/combos",
        {
          method: selected ? "PUT" : "POST",
          body: JSON.stringify({
            ...draft,
            fixedPrice,
            image: draft.image.trim(),
            imageAlt: draft.imageAlt.trim(),
          }),
        },
      );
      setCombos((current) => [
        saved,
        ...current.filter((item) => item.id !== saved.id),
      ]);
      select(saved);
      toast.success(
        draft.status === "ACTIVE"
          ? "Combo package published"
          : "Combo package saved",
      );
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : "The package could not be saved.",
      );
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="combo-admin">
      <div className="combo-admin-heading">
        <div className="combo-admin-actions">
          <Link to="/combos" target="_blank" rel="noreferrer">
            View combo page <ExternalLink size={16} />
          </Link>
          <button
            type="button"
            onClick={() => void load()}
            disabled={loading || busy}
          >
            <RefreshCw size={17} /> Refresh
          </button>
        </div>
      </div>
      {loadError && (
        <div className="settings-error combo-load-error" role="alert">
          <AlertTriangle size={18} />
          <div>
            <strong>Combo configuration could not be loaded</strong>
            <p>{loadError}</p>
            <p>Reload successfully before creating or saving a package.</p>
          </div>
          <button
            type="button"
            onClick={() => void load()}
            disabled={loading || busy}
          >
            Try again
          </button>
        </div>
      )}
      {error && (
        <p className="settings-error" role="alert">
          <AlertTriangle size={18} />
          {error}
        </p>
      )}
      <div className="combo-admin-layout">
        <section
          className="panel combo-admin-list"
          aria-label="Saved combo packages" tabIndex={0}
        >
          <button
            type="button"
            className="combo-new"
            onClick={() => select()}
            disabled={!canCreate || busy || loading || !ready}
          >
            <Plus size={18} /> Create combo
          </button>
          {loading ? (
            <p role="status">Loading packages…</p>
          ) : !ready ? (
            <p>
              Packages are unavailable until configuration reloads successfully.
            </p>
          ) : !combos.length ? (
            <div className="combo-admin-empty">
              <Package size={28} />
              <p>
                No packages yet. Create one with products from your catalogue.
              </p>
            </div>
          ) : (
            combos.map((combo) => (
              <button
                type="button"
                className={selected === combo.id ? "combo-selected" : ""}
                key={combo.id}
                onClick={() => select(combo)}
                disabled={busy || loading || !ready}
              >
                <strong>{combo.name}</strong>
                <span>
                  {combo.status.toLowerCase()} · {combo.components.length} packs
                </span>
                <small>
                  {money(combo.preview.total)} ·{" "}
                  {combo.preview.available > 0
                    ? "Available"
                    : "Sold out or unpublished items"}
                </small>
              </button>
            ))
          )}
        </section>
        <form
          id="combo-package-editor" aria-label="Combo editor" tabIndex={0}
          className="panel combo-editor"
          onSubmit={(event) => void save(event)}
        >
          <header>
            <h3>
              {selected ? "Edit combo package" : "Create a combo package"}
            </h3>
            <p>
              Add at least two different products. Publishing never changes
              their prices or inventory.
            </p>
          </header>
          <fieldset
            disabled={
              busy || loading || !ready || (selected ? !canUpdate : !canCreate)
            }
          >
            <div className="combo-editor-fields">
              <label>
                Package name
                <input
                  value={draft.name}
                  maxLength={120}
                  required
                  minLength={2}
                  onChange={(event) =>
                    setDraft((current) => ({
                      ...current,
                      name: event.target.value,
                    }))
                  }
                  placeholder="Name your product selection"
                />
              </label>
              <label>
                Status
                <select
                  value={draft.status}
                  onChange={(event) =>
                    changeStatus(event.target.value as Draft["status"])
                  }
                >
                  <option value="DRAFT">Draft</option>
                  <option value="ACTIVE">Published</option>
                  <option value="ARCHIVED" disabled={!selected}>
                    Archived
                  </option>
                </select>
                <small>
                  {draft.status === "ACTIVE"
                    ? "Published packages appear on the combo page. Customers can add them only when all included packs have stock."
                    : draft.status === "ARCHIVED"
                      ? "Hidden from customers. Select Draft to edit the included packs, pricing, or image."
                      : "Draft packages are saved for administrators and hidden from customers."}
                </small>
              </label>
            </div>
            <label>
              Description
              <textarea
                value={draft.description}
                maxLength={1000}
                onChange={(event) =>
                  setDraft((current) => ({
                    ...current,
                    description: event.target.value,
                  }))
                }
                placeholder="Describe the included flavours or occasion"
              />
            </label>
            <fieldset className="combo-editor-fields" disabled={archiving}>
              <label>
                Combo image URL or path
                <input
                  value={draft.image}
                  inputMode="url"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  maxLength={2000}
                  placeholder="/images/combos/pickle-duo.webp"
                  aria-describedby="combo-image-help"
                  onChange={(event) =>
                    setDraft((current) => ({
                      ...current,
                      image: event.target.value,
                    }))
                  }
                />
                <small id="combo-image-help">
                  Use a website image path or a public HTTPS image URL. A 4:3
                  image fits the combo card.
                </small>
              </label>
              <label>
                Image description
                <input
                  value={draft.imageAlt}
                  maxLength={200}
                  placeholder="Mango and tomato pickle jars"
                  onChange={(event) =>
                    setDraft((current) => ({
                      ...current,
                      imageAlt: event.target.value,
                    }))
                  }
                />
              </label>
            </fieldset>
            <fieldset className="combo-composition" disabled={archiving}>
              <h4>Included product packs</h4>
              {draft.components.map((item, index) => (
                <div className="combo-component-editor" key={index}>
                  <label>
                    Product and pack
                    <select
                      aria-label={`Product pack ${index + 1}`}
                      value={item.variantId}
                      onChange={(event) =>
                        component(index, { variantId: event.target.value })
                      }
                      required
                    >
                      <option value="">Choose a product pack</option>
                      {item.variantId &&
                        !options.some(
                          (option) => option.id === item.variantId,
                        ) && (
                          <option value={item.variantId}>
                            Unavailable pack — choose a replacement
                          </option>
                        )}
                      {options.map((option) => (
                        <option
                          key={option.id}
                          value={option.id}
                          disabled={draft.components.some(
                            (entry, other) =>
                              other !== index && entry.variantId === option.id,
                          )}
                        >
                          {option.product} · {option.title} ·{" "}
                          {money(option.unitPrice)} · {option.available}{" "}
                          available
                          {option.productStatus !== "ACTIVE"
                            ? " · Draft product"
                            : ""}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Quantity
                    <input
                      type="number"
                      min={1}
                      max={20}
                      step={1}
                      required
                      aria-label={`Pack quantity ${index + 1}`}
                      value={item.quantity}
                      onChange={(event) =>
                        component(index, {
                          quantity: Number(event.target.value),
                        })
                      }
                    />
                  </label>
                  <button
                    type="button"
                    aria-label={`Remove pack ${index + 1}`}
                    disabled={draft.components.length <= 2}
                    onClick={() =>
                      setDraft((current) => ({
                        ...current,
                        components: current.components.filter(
                          (_, position) => position !== index,
                        ),
                      }))
                    }
                  >
                    <X size={17} />
                  </button>
                </div>
              ))}
              <button
                type="button"
                className="combo-add-component"
                disabled={draft.components.length >= 10}
                onClick={() =>
                  setDraft((current) => ({
                    ...current,
                    components: [
                      ...current.components,
                      { variantId: "", quantity: 1 },
                    ],
                  }))
                }
              >
                <Plus size={17} /> Add another product pack
              </button>
              <label>
                Fixed combo price (₹)
                <input
                  value={draft.fixedPrice}
                  inputMode="decimal"
                  placeholder="Sum of included pack prices"
                  aria-invalid={invalidPrice || conflictingCoupon}
                  aria-describedby="combo-price-help"
                  onChange={(event) =>
                    setDraft((current) => ({
                      ...current,
                      fixedPrice: event.target.value,
                    }))
                  }
                />
                <small id="combo-price-help">
                  {invalidPrice
                    ? "Enter a positive rupee amount with up to two decimal places."
                    : conflictingCoupon
                      ? "Remove the offer code to use a fixed price."
                      : "Enter the final price including applicable GST, or leave blank to use the included pack prices."}
                </small>
              </label>
              <label>
                Optional existing offer code
                <select
                  value={draft.couponCode}
                  disabled={fixedPrice !== null && !draft.couponCode}
                  onChange={(event) =>
                    setDraft((current) => ({
                      ...current,
                      couponCode: event.target.value,
                    }))
                  }
                >
                  <option value="">No offer code</option>
                  {draft.couponCode &&
                    !coupons.some(
                      (coupon) => coupon.code === draft.couponCode,
                    ) && (
                      <option value={draft.couponCode}>
                        {draft.couponCode} — unavailable, remove or replace
                      </option>
                    )}
                  {coupons.map((coupon) => (
                    <option value={coupon.code} key={coupon.code}>
                      {coupon.code}
                      {!coupon.enabled || coupon.endsAt < Date.now()
                        ? " · Inactive"
                        : coupon.startsAt > Date.now()
                          ? " · Scheduled"
                          : ""}
                    </option>
                  ))}
                </select>
                <small>
                  {fixedPrice === null
                    ? "Manage codes under Marketing → Coupons. Checkout checks code eligibility."
                    : "Offer codes can be attached to combos priced by their included packs."}
                </small>
              </label>
            </fieldset>
            <div
              className="combo-editor-preview"
              aria-label="Combo package preview"
            >
              <h4>Package preview</h4>
              {completeSelection ? (
                <>
                  <ul>
                    {included.map((item, index) => (
                      <li key={`${item.variantId}-${index}`}>
                        <span>
                          {item.option!.product}
                          <small>
                            {item.option!.title} × {item.quantity}
                          </small>
                        </span>
                        <b>{money(item.option!.unitPrice * item.quantity)}</b>
                      </li>
                    ))}
                  </ul>
                  {!invalidPrice && (
                    <strong>Combo total {money(fixedPrice ?? total)}</strong>
                  )}
                  <span>
                    {!productsPublished
                      ? "Contains unpublished products"
                      : available > 0
                        ? `${available} complete packages available`
                        : "Currently sold out"}
                  </span>
                </>
              ) : (
                <p>
                  Select valid packs from at least two different products to
                  preview the package total and availability.
                </p>
              )}
              <small>
                Prices include applicable GST. Availability is based on stock of
                the included packs.
              </small>
            </div>
            {invalidComposition && (
              <p className="combo-editor-help">
                Enter a name and select packs from at least two different
                products. Each quantity must be 1–20. Published packages require
                published products.
              </p>
            )}
            <button className="primary" type="submit" disabled={invalid}>
              <Save size={17} />
              {busy
                ? "Saving…"
                : draft.status === "ACTIVE"
                  ? "Save and publish"
                  : draft.status === "ARCHIVED"
                    ? "Archive package"
                    : "Save draft"}
            </button>
          </fieldset>
        </form>
      </div>
    </div>
  );
}
