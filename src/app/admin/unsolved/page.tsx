import Link from "next/link";
import { requireUnsolvedAdministrator } from "./access";

export const metadata = { title: "Unsolved Cases" };

export default async function AdminUnsolvedCases() {
  const db = await requireUnsolvedAdministrator();
  const { data, error } = await db.from("unsolved_cases").select("id,name,slug,published").order("name");
  if (error) throw new Error("Unable to load unsolved cases for management.");

  return (
    <section>
      <div className="admin-page-heading">
        <div><h1>Unsolved Cases</h1><p>Manage the public case directory.</p></div>
        <div className="admin-page-actions">
          <Link href="/admin/unsolved/new" className="admin-primary-link">Add unsolved case</Link>
        </div>
      </div>
      <ul className="admin-panel space-y-5">
        <li className="flex flex-wrap justify-between gap-3 border-b border-white/10 pb-4">
          <div><h2 className="font-semibold">Libby Nixon</h2><p>Published · Permanent memorial case</p></div>
          <Link href="/unsolved/libby-nixon" className="admin-secondary-link">View case</Link>
        </li>
        {data.map((record) => (
          <li key={record.id} className="flex flex-wrap justify-between gap-3 border-b border-white/10 pb-4 [overflow-wrap:anywhere]">
            <div><h2 className="font-semibold">{record.name}</h2><p>{record.published ? "Published" : "Draft"}</p></div>
            <div className="flex flex-wrap gap-2">
              {record.published && <Link href={`/unsolved/${record.slug}`} className="admin-secondary-link">View case</Link>}
              <Link href={`/admin/unsolved/${record.id}`} className="admin-secondary-link">Edit case</Link>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
