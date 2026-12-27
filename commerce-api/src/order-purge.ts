import crypto from "node:crypto";
import { AppError } from "./errors.js";

type Candidate = {
  id: string;
  status: string;
  hasFulfillment: boolean;
  payments: Array<{
    status?: string;
    externalId?: string | null;
    hasRefund: boolean;
    verified: boolean;
  }>;
};

export type PurgeConfirmation = { count: number; snapshot: string; confirm: "DELETE" };

function eligible(order: Candidate) {
  if (order.hasFulfillment || !["CANCELLED", "FAILED", "PAYMENT_PENDING"].includes(order.status)) return false;
  return order.payments.every(payment => {
    if (payment.hasRefund || payment.verified) return false;
    const gatewayOrder = payment.externalId && !payment.externalId.startsWith("unavailable:");
    // A pending gateway checkout can still accept payment after the admin closes the page.
    if (gatewayOrder && order.status === "PAYMENT_PENDING") return false;
    return payment.status === "FAILED" || payment.status === "CANCELLED"
      || (payment.status === "CREATED" && !gatewayOrder);
  });
}

export function purgeSelection(rows: Candidate[], confirmation?: PurgeConfirmation) {
  const selection = rows.map(row => [row.id, row.status, eligible(row)] as const)
    .sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
  const ids = selection.filter(row => row[2]).map(row => row[0]);
  const snapshot = crypto.createHash("sha256").update(JSON.stringify(["purge", selection])).digest("hex");
  if (confirmation && (confirmation.count !== ids.length || confirmation.snapshot !== snapshot))
    throw new AppError(409, "ORDER_SELECTION_CHANGED", "Deleted orders changed. Select them again to review the count.");
  return { ids, snapshot, count: ids.length, protectedCount: rows.length - ids.length };
}
