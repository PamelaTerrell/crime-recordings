import Link from "next/link";
import { notFound } from "next/navigation";
import { unsolvedCaseFields, type ManagedUnsolvedCase } from "@/lib/unsolved-cases";
import { requireUnsolvedAdministrator } from "../access";
import UnsolvedCaseForm from "../case-form";

export default async function EditUnsolvedCase({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ saved?: string }>;
}) {
  const db = await requireUnsolvedAdministrator();
  const { id } = await params;
  const creating = id === "new";
  if (!creating && !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)) notFound();
  let record: ManagedUnsolvedCase | undefined;

  if (!creating) {
    const { data, error } = await db.from("unsolved_cases").select(unsolvedCaseFields).eq("id", id)
      .maybeSingle<ManagedUnsolvedCase>();
    if (error) throw new Error("Unable to load this case.");
    if (!data) notFound();
    record = data;
  }
  const { saved } = await searchParams;
  return (
    <section>
      <div className="admin-page-heading">
        <div className="min-w-0 [overflow-wrap:anywhere]">
          <Link href="/admin/unsolved" className="admin-back-link">Back to Unsolved Cases</Link>
          <h1>{creating ? "Add an unsolved case" : `Edit ${record?.name}`}</h1>
          {record && <p>{record.published ? "Published" : "Draft"} · /unsolved/{record.slug}</p>}
          {saved === "1" && <p role="status">Case saved.</p>}
        </div>
      </div>
      <UnsolvedCaseForm key={record?.version} record={record} />
    </section>
  );
}
