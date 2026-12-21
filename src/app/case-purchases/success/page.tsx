import SiteHeader from "@/app/_components/site-header";
import SiteFooter from "@/app/_components/site-footer";
import Link from "next/link";
import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { publishedCaseIsAvailable } from "@/lib/case-document-access";
import PurchaseControls from "../purchase-controls";
export const metadata = { robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";
export default async function PurchaseSuccess({ searchParams }: { searchParams: Promise<{ caseId?: string }> }) {
  if (process.env.CASE_PURCHASE_ACCESS_ENABLED !== "true") notFound();
  const { caseId } = await searchParams;
  if (!caseId || !/^[0-9a-f-]{36}$/i.test(caseId)) notFound();
  const { data: parent, error } = await supabaseAdmin.from("cases").select("id,slug,case_status,published_at").eq("id", caseId).maybeSingle();
  if (error || !parent || !publishedCaseIsAvailable(parent)) notFound();
  const session = await createClient();
  const { data: { user }, error: authError } = await session.auth.getUser();
  return (
    <>
      <SiteHeader user={authError ? null : user} showOffer={!user && !authError} />
      <main className="mx-auto max-w-4xl px-6 py-16">
        <h1 className="font-serif text-4xl">Case purchase status</h1>
        <PurchaseControls caseId={parent.id} signedIn={Boolean(user && !authError)} success />
        <Link href={`/cases/${encodeURIComponent(parent.slug)}`}>Return to the case →</Link>
      </main>
      <SiteFooter isSignedIn={Boolean(user && !authError)} />
    </>
  );
}
