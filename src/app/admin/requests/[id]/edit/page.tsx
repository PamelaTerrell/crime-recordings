import { readPrivilegedRole } from "@/lib/admin-content-access";
import Link from "next/link";
import { revalidatePath } from "next/cache";
import { notFound, redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";

async function requireRequestEditor() {
  const supabase = await createClient();
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user) {
    throw new Error("You must sign in to edit requests.");
  }

  const { data: roleRecord, error: roleError } = await readPrivilegedRole(supabase, user.id);

  if (roleError) {
    throw new Error(`Unable to verify request editing permission: ${roleError.message}`);
  }
  if (roleRecord?.role !== "admin" && roleRecord?.role !== "editor") {
    throw new Error("You do not have permission to edit requests.");
  }
  return supabase;
}

export default async function EditRequestPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const supabase = await requireRequestEditor();
  const { id } = await params;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
    notFound();
  }

  const { data: request, error: loadError } = await supabase
    .from("public_records_requests")
    .select("id, submitted_at, subject_name, portal_url, state, status, notes")
    .eq("id", id)
    .maybeSingle();

  if (loadError) {
    throw new Error(`Unable to load request: ${loadError.message}`);
  }
  if (!request) {
    notFound();
  }

  async function updateRequest(
    formData: FormData,
  ) {
    "use server";

    const supabase = await requireRequestEditor();

    const submittedAt = String(
      formData.get("submitted_at") ?? "",
    );

    const subjectName = String(
      formData.get("subject_name") ?? "",
    ).trim();

    const portalUrl = String(
      formData.get("portal_url") ?? "",
    ).trim();

    const state = String(
      formData.get("state") ?? "",
    )
      .trim()
      .toUpperCase();

    const status = String(
      formData.get("status") ?? "open",
    );

    const notes = String(
      formData.get("notes") ?? "",
    ).trim();

    if (!submittedAt || !subjectName) {
      throw new Error(
        "Submitted date and subject name are required.",
      );
    }

    if (status !== "open" && status !== "closed") {
      throw new Error("Invalid request status. Expected open or closed.");
    }

    const { data: updatedRequest, error } = await supabase
      .from("public_records_requests")
      .update({
        submitted_at: submittedAt,
        subject_name: subjectName,
        portal_url: portalUrl || null,
        state: state || null,
        status,
        notes: notes || null,
      })
      .eq("id", id)
      .select("id")
      .maybeSingle();

    if (error) {
      throw new Error(`Unable to update request: ${error.message}`);
    }

    if (!updatedRequest) {
      throw new Error("Request was not updated. It may have been deleted or you may no longer have permission.");
    }

    revalidatePath("/admin/requests");
    revalidatePath(`/admin/requests/${id}/edit`);
    redirect("/admin/requests");
  }

  return (
    <section className="min-w-0" style={{ colorScheme: "dark" }}>
      <div className="admin-page-heading">
        <div className="min-w-0">
          <p className="admin-eyebrow">Public records tracker</p>
          <h1>Edit Request</h1>
          <p className="admin-page-description">
            Update the details and status of this public records request.
          </p>
        </div>

        <Link
          href="/admin/requests"
          className="admin-secondary-link w-full shrink-0 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-red-400 sm:w-auto"
        >
          Back to Requests
        </Link>
      </div>

      <form action={updateRequest} className="admin-form min-w-0">
        <section className="admin-form-section min-w-0" aria-labelledby="request-details-heading">
          <div className="admin-form-section-heading">
            <span aria-hidden="true">01</span>
            <div className="min-w-0">
              <h2 id="request-details-heading">Request details</h2>
              <p>Keep the submitted date, subject, and request status up to date.</p>
            </div>
          </div>

          <div className="admin-form-grid min-w-0 [&_label]:text-xs! [&_label]:tracking-wide! [&_input]:min-w-0 [&_input]:border-zinc-700 [&_select]:min-w-0 [&_select]:border-zinc-700">
            <div className="admin-field min-w-0">
              <label htmlFor="submitted_at">Date submitted</label>
              <input
                id="submitted_at"
                name="submitted_at"
                defaultValue={request.submitted_at}
                type="date"
                required
              />
            </div>

            <div className="admin-field min-w-0">
              <label htmlFor="status">Status</label>
              <select id="status" name="status" defaultValue={request.status}>
                <option value="open">Open</option>
                <option value="closed">Closed</option>
              </select>
            </div>

            <div className="admin-field min-w-0">
              <label htmlFor="subject_name">Name of accused / criminal</label>
              <input
                id="subject_name"
                name="subject_name"
                defaultValue={request.subject_name}
                type="text"
                placeholder="Devon Arthurs"
                required
              />
            </div>

            <div className="admin-field min-w-0">
              <label htmlFor="state">State</label>
              <input
                id="state"
                name="state"
                defaultValue={request.state ?? ""}
                type="text"
                placeholder="FL"
                maxLength={2}
              />
            </div>

            <div className="admin-field admin-field-full min-w-0">
              <label htmlFor="portal_url">Portal link</label>
              <input
                id="portal_url"
                name="portal_url"
                defaultValue={request.portal_url ?? ""}
                type="url"
                placeholder="https://..."
              />
            </div>
          </div>
        </section>

        <section className="admin-form-section min-w-0" aria-labelledby="request-notes-heading">
          <div className="admin-form-section-heading">
            <span aria-hidden="true">02</span>
            <div className="min-w-0">
              <h2 id="request-notes-heading">Notes</h2>
              <p>Track what you requested and any important response details.</p>
            </div>
          </div>

          <div className="admin-field admin-field-full min-w-0">
            <label htmlFor="notes" className="text-xs! tracking-wide!">Request notes</label>
            <textarea
              id="notes"
              name="notes"
              defaultValue={request.notes ?? ""}
              rows={8}
              className="min-w-0"
              style={{ minHeight: "200px" }}
              placeholder="Requested photos, bodycam, interrogation footage, etc."
            />
          </div>
        </section>

        <div className="admin-form-actions admin-request-form-actions flex-col! items-stretch! sm:flex-row! sm:items-center!">
          <Link
            href="/admin/requests"
            className="admin-secondary-link focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-red-400"
          >
            Cancel
          </Link>
          <button
            type="submit"
            className="admin-submit focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-red-400"
          >
            Save Request
            <span aria-hidden="true">→</span>
          </button>
        </div>
      </form>
    </section>
  );
}
