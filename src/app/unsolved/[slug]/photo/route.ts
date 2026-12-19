import { createClient } from "@/lib/supabase/server";

export async function GET(_request: Request, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const db = await createClient();
  const { data, error } = await db.from("unsolved_cases").select("photo_base64,photo_type")
    .eq("slug", slug).eq("published", true).maybeSingle();
  const headers = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };
  if (error || !data?.photo_base64 || !["image/jpeg", "image/png", "image/webp"].includes(data.photo_type)) {
    return new Response(null, { status: error ? 503 : 404, headers });
  }
  return new Response(new Uint8Array(Buffer.from(data.photo_base64, "base64")), {
    headers: { ...headers, "Content-Type": data.photo_type },
  });
}
