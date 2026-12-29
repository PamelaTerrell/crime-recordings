"use client";

import { useState, useTransition } from "react";
import type { Video, currentFeature } from "@/lib/homepage";
import HomeHero from "../../home-hero";
import styles from "../../home.module.css";
import { saveFeature } from "./actions";

const field = "block mt-2 w-full min-h-12 rounded border border-white/30 bg-[#101418] p-3 text-white focus:outline-[#e1c58f]";

export default function Editor({ current, cases, recordings }: {
  current: Awaited<ReturnType<typeof currentFeature>>;
  cases: { id: string; title: string }[];
  recordings: Video[];
}) {
  const [query, search] = useState("");
  const [caseId, chooseCase] = useState(current?.video?.case_id ?? "");
  const [id, select] = useState(current?.video?.id ?? "");
  const [heading, setHeading] = useState(current?.heading ?? "");
  const [description, setDescription] = useState(current?.description ?? "");
  const [message, report] = useState("");
  const [pending, start] = useTransition();
  const options = recordings.filter(item => item.case_id === caseId);
  const video = options.find(item => item.id === id);
  const preview = video && { video, heading: heading.trim(), description: description.trim() };

  function changeRecording(value: string) {
    select(value);
    setHeading("");
    setDescription("");
    report("");
  }

  function save(remove: boolean) {
    if (remove && !window.confirm("Remove the featured video from the homepage?")) return;
    report("");
    start(async () => {
      try {
        const error = await saveFeature(remove ? null : { id, caseId, heading, description });
        if (error) return report(error);
        if (remove) {
          chooseCase("");
          search("");
          changeRecording("");
        }
        report(remove ? "Recording removed." : "Published to homepage.");
      } catch {
        report("Unable to confirm changes. Refresh to check the homepage.");
      }
    });
  }

  return (
    <section className="mx-auto max-w-6xl px-4 py-10 text-[#f4f1e9] [overflow-wrap:anywhere] md:px-10">
      <h1 className="font-serif text-3xl md:text-5xl">Homepage Management</h1>
      <div className="my-8 rounded border border-[#c8a66a]/40 bg-[#15191e] p-5">
        <h2 className="text-sm font-bold uppercase tracking-widest text-[#e1c58f]">Currently featured</h2>
        <p className="mt-3">{current?.video ? `${current.video.case_title} — ${current.video.title}` :
          current ? "Selection unavailable. The homepage is showing the default introduction." : "No featured recording."}</p>
        {current && <button className="min-h-12 text-[#e1c58f] underline" disabled={pending} onClick={() => save(true)}>Remove featured recording</button>}
      </div>
      <fieldset disabled={pending} className="grid min-w-0 gap-5 md:grid-cols-2" onChange={() => report("")}>
        <label>Search published cases
          <input type="search" className={field} value={query} onChange={event => {
            search(event.target.value);
            chooseCase("");
            changeRecording("");
          }} />
        </label>
        <label>Published case
          <select className={field} value={caseId} onChange={event => {
            chooseCase(event.target.value);
            changeRecording("");
          }}>
            <option value="">Choose a case</option>
            {cases.filter(item => item.title.toLowerCase().includes(query.trim().toLowerCase()))
              .map(item => <option key={item.id} value={item.id}>{item.title}</option>)}
          </select>
        </label>
        {caseId && (options.length ? <label className="md:col-span-2">Public video
          <select className={field} value={id} onChange={event => changeRecording(event.target.value)}>
            <option value="">Choose a recording</option>
            {options.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}
          </select>
        </label> : <p role="status">This case has no eligible public videos.</p>)}
        {video && <>
          <label>Custom heading (optional)
            <input className={field} maxLength={120} value={heading} placeholder={video.case_title} onChange={event => setHeading(event.target.value)} />
          </label>
          <label>Custom description (optional)
            <textarea className={field} rows={4} maxLength={1000} value={description} placeholder={video.title} onChange={event => setDescription(event.target.value)} />
          </label>
        </>}
      </fieldset>
      {preview && <div className="my-8">
        <h2 className="mb-4 text-xl text-[#e1c58f]">Visitor preview · {preview.video.case_title}</h2>
        <div className={styles.home}><HomeHero {...preview} offer /></div>
        <button className="mt-8 min-h-12 rounded bg-[#c8a66a] px-6 font-bold text-black disabled:opacity-60" disabled={pending} onClick={() => save(false)}>Publish to Homepage</button>
      </div>}
      <p role="status" className="text-[#e1c58f]">{pending ? "Saving…" : message}</p>
    </section>
  );
}
