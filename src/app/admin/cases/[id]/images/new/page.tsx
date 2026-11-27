import Link from "next/link";
import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { hasVerifiedAdministrator } from "@/lib/admin-content-access";
import BulkImageUpload from "./bulk-image-upload";
import ImageUploadForm from "./image-upload-form";

type NewImagePageProps = {
  params: Promise<{
    id: string;
  }>;
};

export default async function NewImagePage({
  params,
}: NewImagePageProps) {
  const { id } = await params;
  const supabase = await createClient();

  const { data: caseRecord, error } = await supabase
    .from("cases")
    .select(`
      id,
      title,
      victim_names,
      accused_names,
      incident_date,
      location_city,
      location_state
    `)
    .eq("id", id)
    .maybeSingle();

  if (error) {
    throw new Error(
      `Unable to load case: ${error.message}`,
    );
  }

  if (!caseRecord) {
    notFound();
  }

  const administrator = await hasVerifiedAdministrator(supabase);
  const { data: lastImage, error: orderError } = administrator ? await supabase
    .from("case_images").select("sort_order").eq("case_id", id)
    .order("sort_order", { ascending: false }).limit(1).maybeSingle() : { data: null, error: null };
  if (orderError) throw new Error("Unable to load the case image order.");

  const location = [
    caseRecord.location_city,
    caseRecord.location_state,
  ]
    .filter(Boolean)
    .join(", ");

  return (
    <main>
      <Link
        href={`/admin/cases/${caseRecord.id}`}
        className="mb-8 inline-block text-sm text-[#e1c58f] transition hover:text-[#f4f1e9]"
      >
        ← Back to case
      </Link>

      <header className="mb-12">
        <p className="mb-4 text-xs font-extrabold uppercase tracking-[0.18em] text-[#e1c58f]">
          Add case image
        </p>

        <h1 className="max-w-4xl font-serif text-5xl font-medium leading-none tracking-[-0.04em] text-[#f4f1e9] md:text-7xl">
          {caseRecord.title}
        </h1>

        <div className="mt-7 grid gap-3 border-l border-[#c8a66a]/50 pl-5 text-sm leading-6 text-[#a8adb5]">
          {caseRecord.victim_names ? (
            <p>
              <strong className="text-[#d8d9dc]">
                Victim:
              </strong>{" "}
              {caseRecord.victim_names}
            </p>
          ) : null}

          {caseRecord.accused_names ? (
            <p>
              <strong className="text-[#d8d9dc]">
                Accused:
              </strong>{" "}
              {caseRecord.accused_names}
            </p>
          ) : null}

          {caseRecord.incident_date ? (
            <p>
              <strong className="text-[#d8d9dc]">
                Incident date:
              </strong>{" "}
              {caseRecord.incident_date}
            </p>
          ) : null}

          {location ? (
            <p>
              <strong className="text-[#d8d9dc]">
                Location:
              </strong>{" "}
              {location}
            </p>
          ) : null}
        </div>
      </header>

      {administrator ? (
        <>
          <BulkImageUpload caseId={caseRecord.id} firstOrder={lastImage ? lastImage.sort_order + 1 : 0} />
          <details className="mt-8 border border-white/10 p-4">
            <summary className="min-h-11 cursor-pointer py-2 text-[#e1c58f]">Use the single-image uploader</summary>
            <ImageUploadForm caseId={caseRecord.id} />
          </details>
        </>
      ) : <ImageUploadForm caseId={caseRecord.id} />}
    </main>
  );
}