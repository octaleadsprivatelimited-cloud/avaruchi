import { useCallback, useEffect, useState } from "react";
import { ArrowRight, RefreshCw, ShoppingBag } from "lucide-react";
import { toast } from "sonner";
import { money } from "@/data/commerce";
import type { ComboPackage } from "@/lib/combo-packages";
import { commerceApi } from "@/lib/commerce-api";
import { useCommerceCart } from "@/lib/commerce-cart";
import { Link, useNavigate } from "@/lib/navigation";
import { CatalogImage } from "./CatalogImage";
import { StorePage } from "./StoreHeader";
import "@/combo-packages.css";

function ComboCard({
  combo,
  eagerImage,
  adding,
  disabled,
  onAdd,
}: {
  combo: ComboPackage;
  eagerImage: boolean;
  adding: boolean;
  disabled: boolean;
  onAdd: () => void;
}) {
  const soldOut = combo.available < 1;
  const fallbackPhotos = combo.image
    ? []
    : combo.components.filter((item) => item.image).slice(0, 2);

  return (
    <article className="combo-store-card">
      <div className="combo-card-photo">
        {fallbackPhotos.length ? (
          fallbackPhotos.map((item) => (
            <CatalogImage
              key={item.variantId}
              src={item.image}
              alt={item.imageAlt || item.name}
              width={640}
              height={480}
              loading={eagerImage ? "eager" : "lazy"}
            />
          ))
        ) : (
          <CatalogImage
            src={combo.image}
            alt={combo.imageAlt || combo.name}
            width={640}
            height={480}
            loading={eagerImage ? "eager" : "lazy"}
          />
        )}
      </div>
      <div className="combo-card-body">
        <header>
          <h2>{combo.name}</h2>
          {combo.description && <p>{combo.description}</p>}
        </header>
        <ul className="combo-components" aria-label="Included products">
          {combo.components.map((item) => (
            <li key={item.variantId}>
              <Link to="/product/$id" params={{ id: item.slug }}>
                {item.name}
              </Link>
              <span>
                {item.quantity > 1 ? `${item.quantity} × ` : ""}
                {item.pack}
              </span>
            </li>
          ))}
        </ul>
        {combo.couponOffer && (
          <p className="combo-offer-code">
            Offer code <strong>{combo.couponOffer.code}</strong> · subject to
            eligibility at checkout
          </p>
        )}
        <div className="combo-card-bottom">
          <div className="combo-card-price">
            <strong>{money(combo.total)}</strong>
            <span>Incl. applicable taxes</span>
          </div>
          <button
            type="button"
            className="button"
            disabled={disabled || soldOut}
            onClick={onAdd}
          >
            <ShoppingBag size={17} aria-hidden="true" />
            {adding ? "Adding…" : soldOut ? "Sold out" : "Add to bag"}
          </button>
        </div>
      </div>
    </article>
  );
}

export function CombosPage() {
  const [combos, setCombos] = useState<ComboPackage[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [adding, setAdding] = useState("");
  const cart = useCommerceCart();
  const navigate = useNavigate();

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      setCombos(await commerceApi<ComboPackage[]>("/api/v1/combos"));
    } catch (reason) {
      setError(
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

  async function add(combo: ComboPackage) {
    setAdding(combo.id);
    try {
      await cart.addCombo(combo.id);
      toast.success(`${combo.name} added to your bag`);
      void navigate({ to: "/cart" });
    } catch (reason) {
      toast.error(
        reason instanceof Error
          ? reason.message
          : "This combo could not be added. Your bag has not changed.",
      );
      void load();
    } finally {
      setAdding("");
    }
  }

  return (
    <StorePage>
      <main id="main" className="combo-store wrap">
        <header className="combo-page-intro">
          <h1>Combos</h1>
          <p>Find your favourite flavours together in one pack.</p>
        </header>
        {!loading && !error && combos.length > 0 && !cart.hydrated && (
          <div
            className="combo-bag-status"
            role={cart.syncError ? "alert" : "status"}
          >
            <p>
              {cart.syncError
                ? `Your saved bag could not be connected: ${cart.syncError}`
                : "Connecting your saved bag…"}
            </p>
            {cart.syncError && (
              <button
                type="button"
                className="button"
                disabled={cart.busy}
                onClick={() =>
                  void cart.retryHydration().catch(() => undefined)
                }
              >
                Retry bag connection
              </button>
            )}
            <Link to="/cart">Review your bag</Link>
          </div>
        )}
        {loading ? (
          <p role="status" className="combo-empty">
            Loading combos…
          </p>
        ) : error ? (
          <div className="combo-empty" role="alert">
            <p>{error}</p>
            <button
              type="button"
              className="button"
              onClick={() => void load()}
            >
              <RefreshCw size={16} aria-hidden="true" /> Try again
            </button>
          </div>
        ) : combos.length ? (
          <div className="combo-store-grid">
            {combos.map((combo, index) => (
              <ComboCard
                key={combo.id}
                combo={combo}
                eagerImage={index < 3}
                adding={adding === combo.id}
                disabled={Boolean(adding) || !cart.hydrated || cart.busy}
                onAdd={() => void add(combo)}
              />
            ))}
          </div>
        ) : (
          <div className="combo-empty">
            <p>There are no combos available right now.</p>
            <Link className="button" to="/shop">
              Shop products <ArrowRight size={16} aria-hidden="true" />
            </Link>
          </div>
        )}
      </main>
    </StorePage>
  );
}
