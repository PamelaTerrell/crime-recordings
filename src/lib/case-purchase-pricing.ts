// Prices are integer USD cents. Historical rows are explicitly migrated to exclusive.
export type PurchasePricingModel = "inclusive" | "exclusive";
export function purchaseTotal(model: unknown, tax: number): number | null {
  if (!Number.isSafeInteger(tax) || tax < 0) return null;
  if (model === "inclusive") return tax <= 1499 ? 1499 : null;
  if (model === "exclusive") return tax <= 2147482148 ? 1499 + tax : null;
  return null;
}
