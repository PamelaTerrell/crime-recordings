"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUnsolvedAdministrator } from "./access";

export type FormState = { error?: string };
const maxPhoto = 750 * 1024;
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

function photoMime(bytes: Buffer) {
  if (bytes.subarray(0, 3).equals(Buffer.from([255, 216, 255]))) return "image/jpeg";
  if (bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return "image/png";
  if (bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP") return "image/webp";
  return null;
}

export async function saveUnsolvedCase(
  record: { id: string; version: string } | null,
  _state: FormState,
  form: FormData,
): Promise<FormState> {
  const db = await requireUnsolvedAdministrator();
  const field = (name: string) => String(form.get(name) ?? "").trim();
  const intent = field("intent");
  if (record && (!uuid.test(record.id) || !uuid.test(record.version))) return { error: "Invalid case. Reopen it and try again." };
  if (intent === "delete") {
    if (!record || field("confirm_delete") !== "on") return { error: "Confirm deletion before deleting this case." };
    const { data, error } = await db.from("unsolved_cases").delete()
      .eq("id", record.id).eq("version", record.version).select("slug").maybeSingle();
    if (error || !data) return { error: "The case could not be deleted. Reopen it and try again." };
    revalidatePath("/unsolved");
    revalidatePath(`/unsolved/${data.slug}`);
    redirect("/admin/unsolved");
  }
  if (!["draft", "publish"].includes(intent)) return { error: "Choose how to save this case." };

  const name = field("name");
  const incident_date = field("incident_date");
  const date = new Date(incident_date + "T00:00:00Z");
  const location = field("location");
  const summary = field("summary");
  const narrative = field("narrative");
  const investigation_status = field("investigation_status");
  if (!/^[1-9]\d{3}-\d{2}-\d{2}$/.test(incident_date) || !Number.isFinite(date.getTime()) ||
      date.toISOString().slice(0, 10) !== incident_date) return { error: "Enter a valid incident date." };
  const requiredFields: [string, number][] = [
    [name, 150], [location, 250], [summary, 500], [narrative, 5000], [investigation_status, 200],
  ];
  if (requiredFields.some(([value, limit]) => !value.length || value.length > limit)) {
    return { error: "Complete all case fields within their length limits." };
  }

  const slug = field("slug");
  if (!record && (slug === "libby-nixon" || slug.length > 100 || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug))) {
    return { error: "Use an available URL slug with lowercase letters, numbers, and hyphens." };
  }
  const values = { name, incident_date, location, summary, narrative, investigation_status,
    published: intent === "publish", version: randomUUID() };
  const upload = form.get("photo");
  let photograph: { photo_base64: string | null; photo_type: string | null } | undefined;
  if (upload instanceof File && upload.size) {
    if (upload.size > maxPhoto) return { error: "The photograph must be 750 KB or smaller." };
    const bytes = Buffer.from(await upload.arrayBuffer());
    const type = photoMime(bytes);
    if (!type || type !== upload.type) return { error: "Upload a JPEG, PNG, or WebP photograph." };
    photograph = { photo_base64: bytes.toString("base64"), photo_type: type };
  } else if (field("remove_photo") === "on") {
    photograph = { photo_base64: null, photo_type: null };
  }

  const cases = db.from("unsolved_cases");
  const change = record
    ? cases.update({ ...values, ...photograph }).eq("id", record.id).eq("version", record.version)
    : cases.insert({ ...values, ...photograph, slug });
  const { data, error } = await change.select("id,slug").maybeSingle();
  if (error?.code === "23505") return { error: "That URL slug is already in use." };
  if (error || !data) return { error: "The case could not be saved. Reopen it and try again." };

  revalidatePath("/unsolved");
  revalidatePath(`/unsolved/${data.slug}`);
  revalidatePath(`/unsolved/${data.slug}/photo`);
  redirect(`/admin/unsolved/${data.id}?saved=1`);
}
