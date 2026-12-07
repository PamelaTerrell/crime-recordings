import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { publishedCaseIsAvailable } from "@/lib/case-document-access";

export type CaseSection = "recordings" | "photographs" | "documents";
export type CaseIntent = { slug: string; section?: CaseSection };
type Destination = "/cases" | "/account" | "/membership" | "case";
export type Continuation = { next: Destination; caseIntent?: CaseIntent };

const fallback: Continuation = { next: "/cases" };
const continuationFields = ["next", "case", "section"];
type Query = URLSearchParams | Record<string, string | string[] | undefined>;

export function parseCaseIntent(slug: unknown, section?: unknown): CaseIntent | undefined {
  if (typeof slug !== "string" || slug.length > 200 || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) return;
  if (section === undefined) return { slug };
  if (section === "recordings" || section === "photographs" || section === "documents") return { slug, section };
}

export function parseContinuation(query: Query, extraFields: string[] = []): Continuation {
  const values = query instanceof URLSearchParams
    ? Object.fromEntries([...query.keys()].map(key => [key, query.getAll(key)]))
    : query;
  if (Object.entries(values).some(([key, value]) =>
    !continuationFields.includes(key) && !extraFields.includes(key) ||
    Array.isArray(value) && value.length !== 1
  )) return fallback;

  const read = (key: string) => {
    const value = values[key];
    return Array.isArray(value) ? value[0] : value;
  };
  const slug = read("case");
  const section = read("section");
  const caseIntent = parseCaseIntent(slug, section);
  if ((slug !== undefined || section !== undefined) && !caseIntent) return fallback;

  const next = read("next") ?? "/cases";
  if ((next === "case" && caseIntent) || next === "/membership") return { next, caseIntent };
  if (!caseIntent && (next === "/account" || next === "/cases")) return { next };
  return fallback;
}

export async function publishedCaseIntent(
  supabase: SupabaseClient,
  intent: CaseIntent | undefined,
): Promise<CaseIntent | undefined> {
  if (!intent) return;
  const { data, error } = await supabase.from("cases")
    .select("slug,case_status,published_at")
    .eq("slug", intent.slug)
    .eq("case_status", "published")
    .maybeSingle();
  if (!error && data?.slug === intent.slug && publishedCaseIsAvailable(data)) return intent;
}

export async function resolveContinuation(supabase: SupabaseClient, continuation: Continuation): Promise<Continuation> {
  if (!continuation.caseIntent) return continuation;
  const caseIntent = await publishedCaseIntent(supabase, continuation.caseIntent);
  if (caseIntent) return { ...continuation, caseIntent };
  return continuation.next === "/membership" ? { next: "/membership" } : fallback;
}

export function caseHref({ slug, section }: CaseIntent) {
  return `/cases/${slug}${section ? `#case-${section}` : ""}`;
}

export function continuationFieldsFor(intent: Continuation) {
  const fields = new URLSearchParams({ next: intent.next });
  if (intent.caseIntent) {
    fields.set("case", intent.caseIntent.slug);
    if (intent.caseIntent.section) fields.set("section", intent.caseIntent.section);
  }
  return fields;
}

export function signInHref(intent: Continuation, failed = false) {
  const fields = continuationFieldsFor(intent);
  if (failed) fields.set("error", "invalid-link");
  return `/login?${fields}`;
}

export function membershipHref(intent?: CaseIntent, canceled = false) {
  const fields = new URLSearchParams();
  if (intent) {
    fields.set("case", intent.slug);
    if (intent.section) fields.set("section", intent.section);
  }
  if (canceled) fields.set("checkout", "canceled");
  return fields.size ? `/membership?${fields}` : "/membership";
}

export function continuationHref({ next, caseIntent }: Continuation) {
  if (next === "case") return caseIntent ? caseHref(caseIntent) : "/cases";
  return next === "/membership" ? membershipHref(caseIntent) : next;
}

export function caseContinuationLinks(slug: string, section: CaseSection) {
  const caseIntent = parseCaseIntent(slug, section);
  return {
    signIn: caseIntent ? signInHref({ next: "case", caseIntent }) : "/login",
    membership: membershipHref(caseIntent),
  };
}

export function siteOrigin() {
  return new URL(process.env.NEXT_PUBLIC_SITE_URL ??
    (process.env.NODE_ENV === "production" ? "https://www.crimerecordings.com" : "http://localhost:3000")).origin;
}

export function authRedirectUrl(path: string) {
  const url = new URL(path, siteOrigin());
  // Stop the browser from inheriting an untrusted fragment from the callback.
  if (!url.hash) url.hash = "#";
  return url;
}
