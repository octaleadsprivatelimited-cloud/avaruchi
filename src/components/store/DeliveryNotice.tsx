import { useEffect, useRef, useState } from "react";
import { useLocation } from "react-router";
import "./delivery-notice.css";

const seenKey = "aavaruchi.us-delivery.v1";

async function isUSVisitor() {
  try {
    const response = await fetch("/delivery-region", {
      cache: "no-store",
      signal: AbortSignal.timeout(5000),
    });
    return response.ok && (await response.json()).us === true;
  } catch {
    return false;
  }
}

export function DeliveryNotice() {
  const { pathname } = useLocation();
  const eligible = !/^\/(admin|account|transaction|track|login)(\/|$)/i.test(pathname);
  const dialog = useRef<HTMLDialogElement>(null);
  const [visible, setVisible] = useState(false);
  const dismissed = useRef(false);

  useEffect(() => {
    if (!eligible || dismissed.current) return;
    try { if (sessionStorage.getItem(seenKey)) return; } catch { /* Storage blocked */ }
    let active = true;
    void isUSVisitor().then(us => { if (active && us) setVisible(true); });
    return () => { active = false; };
  }, [eligible]);

  useEffect(() => {
    const node = dialog.current;
    if (!eligible || !visible || !node) return;
    node.showModal();
    return () => node.close();
  }, [eligible, visible]);

  function dismiss() {
    dismissed.current = true;
    setVisible(false);
    try { sessionStorage.setItem(seenKey, "1"); } catch { /* Keep in-memory dismissal */ }
  }

  if (!eligible || !visible) return null;
  return (
    <dialog ref={dialog} className="us-delivery" aria-labelledby="us-title"
      aria-describedby="us-cost us-help" onCancel={dismiss}
      onKeyDown={event => { if (event.key === "Escape") event.stopPropagation(); }}>
      <button type="button" className="us-close" aria-label="Close delivery notice" onClick={dismiss}>×</button>
      <h2 id="us-title">Shipping to the USA</h2>
      <p id="us-cost">Shipping is separate from the product price. You pay the courier on delivery (To-Pay) at the applicable parcel tariff.</p>
      <p id="us-help">Please <a href="/contact" onClick={dismiss}>contact us</a> before ordering to confirm the rate and arrange U.S. delivery.</p>
      <button type="button" className="us-ok" onClick={dismiss}>Got it</button>
    </dialog>
  );
}
