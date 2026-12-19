"use client";

import { useActionState, useState } from "react";
import { saveUnsolvedCase } from "./actions";
import type { ManagedUnsolvedCase } from "@/lib/unsolved-cases";

const fields = [
  { key: "name", label: "Victim’s name", limit: 150 },
  { key: "incident_date", label: "Incident date", type: "date" },
  { key: "location", label: "Public location", limit: 250 },
  { key: "investigation_status", label: "Investigation status", limit: 200 },
  { key: "summary", label: "Case card summary", limit: 500, rows: 3 },
  { key: "narrative", label: "Case description", limit: 5000, rows: 7 },
] as const;

export default function UnsolvedCaseForm({ record }: { record?: ManagedUnsolvedCase }) {
  const [state, action, pending] = useActionState(
    saveUnsolvedCase.bind(null, record ? { id: record.id, version: record.version } : null),
    {},
  );
  const [values, setValues] = useState(() => Object.fromEntries(
    fields.map(({ key }) => [key, record?.[key] ?? ""]),
  ));
  const [slug, setSlug] = useState("");
  const [deleteConfirmed, setDeleteConfirmed] = useState(false);

  return (
    <form action={action} className="admin-form">
      <div className="admin-form-section">
        <div className="admin-form-grid">
          {!record && (
            <div className="admin-field admin-field-full">
              <label htmlFor="slug">Public URL slug</label>
              <input id="slug" name="slug" placeholder="victim-name" required pattern="[a-z0-9]+(-[a-z0-9]+)*"
                maxLength={100} value={slug} onChange={(event) => setSlug(event.target.value)} />
              <small>Use lowercase letters, numbers, and hyphens. The slug stays fixed after creation.</small>
            </div>
          )}
          {fields.map((field) => {
            const { key, label } = field;
            const props = {
              id: key, name: key, required: true, value: values[key],
              maxLength: "limit" in field ? field.limit : undefined,
              onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
                setValues({ ...values, [key]: event.target.value }),
            };
            return (
              <div key={key} className={`admin-field ${"rows" in field ? "admin-field-full" : ""}`}>
                <label htmlFor={key}>{label}</label>
                {"rows" in field ? <textarea {...props} rows={field.rows} />
                  : <input {...props} type={"type" in field ? field.type : "text"} />}
              </div>
            );
          })}
          <div className="admin-field admin-field-full">
            <label htmlFor="photo">{record?.photo_type ? "Replace photograph" : "Victim’s photograph"}</label>
            <input id="photo" name="photo" type="file" accept="image/jpeg,image/png,image/webp" />
            <small>Optional. JPEG, PNG, or WebP, up to 750 KB.</small>
            {record?.photo_type && (
              <label className="flex items-center gap-2">
                <input type="checkbox" name="remove_photo" className="!w-auto" /> Remove current photograph
              </label>
            )}
          </div>
        </div>
        {state.error && <p role="alert" className="mt-4 text-red-300">{state.error}</p>}
        <div className="admin-page-actions mt-5">
          <button type="submit" name="intent" value="publish" className="admin-button admin-button-primary" disabled={pending}>
            {record?.published ? "Save published case" : "Publish case"}
          </button>
          <button type="submit" name="intent" value="draft" className="admin-button" disabled={pending}>
            {record?.published ? "Save and unpublish" : "Save draft"}
          </button>
        </div>
      </div>
      {record && (
        <div className="admin-form-section">
          <h2 className="text-lg font-semibold">Delete case</h2>
          <p className="mt-2">Deleting removes the case and its photograph permanently.</p>
          <label className="my-4 flex min-h-11 items-center gap-3">
            <input type="checkbox" name="confirm_delete" checked={deleteConfirmed}
              onChange={(event) => setDeleteConfirmed(event.target.checked)} /> I confirm deletion
          </label>
          <button type="submit" name="intent" value="delete" formNoValidate
            className="admin-button" disabled={pending || !deleteConfirmed}>Delete case</button>
        </div>
      )}
    </form>
  );
}
