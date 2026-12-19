import { requirePurchaseAdmin, operationsEnabled } from "@/lib/purchase-admin";
import PurchaseWorkbench from "./purchase-workbench";
export const dynamic = "force-dynamic";
export default async function PurchasesPage() {
  await requirePurchaseAdmin();
  return <section><h1 className="text-3xl font-serif">Case purchases</h1>
    <p>Administrator operations affect only the selected case payment. Independent archive membership is unchanged.</p>
    {operationsEnabled() ? <PurchaseWorkbench /> : <p>Purchase operations are paused.</p>}
  </section>;
}
