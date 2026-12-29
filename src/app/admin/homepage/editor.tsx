"use client";

import { useEffect, useState, useTransition } from "react";
import type { Video, currentFeature } from "@/lib/homepage";
import HomeHero from "../../home-hero";
import styles from "../../home.module.css";
import { clock, durations, legacyTiming, validTiming } from "../../homepage-preview";
import { recordingLength, saveFeature } from "./actions";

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
  const initial = current?.timing ?? legacyTiming(id);
  const [minutes, setMinutes] = useState(clock(initial.start).split(":")[0]);
  const [seconds, setSeconds] = useState(clock(initial.start).split(":")[1]);
  const [duration, setDuration] = useState(initial.duration);
  const [edited, setEdited] = useState(false);
  const [length, setLength] = useState<number | null>();
  useEffect(() => {
    if (!id) return;
    let active = true;
    recordingLength(id, caseId).catch(() => null).then(value => {
      if (active) setLength(value);
    });
    return () => { active = false; };
  }, [id, caseId]);
  const timing = { start: Number(minutes) * 60 + Number(seconds), duration };
  const valid = !!length && Number(seconds) < 60 && validTiming(timing, length);
  const preview = video && valid && { video, timing: edited ? timing : current?.timing, heading: heading.trim(), description: description.trim() };

  function changeRecording(value: string) {
    if (value === id && value) return;
    select(value);
    setLength(undefined);
    setEdited(true);
    setDuration(60);
    setMinutes("00");
    setSeconds("00");
    setHeading("");
    setDescription("");
    report("");
  }

  function save(remove: boolean) {
    if (remove && !window.confirm("Remove the featured video from the homepage?")) return;
    report("");
    start(async () => {
      try {
        const error = await saveFeature(remove ? null : { id, caseId, heading, description, timing });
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
          <label>Preview duration
            <select className={field} value={duration} onChange={event => {
              setEdited(true);
              setDuration(Number(event.target.value));
            }}>
              {durations.map(value => <option key={value} value={value}>
                {value ? `${value} seconds` : "Full public recording"}
              </option>)}
            </select>
          </label>
          <fieldset className="min-w-0" onChange={() => setEdited(true)}>
            <legend>Start time (optional)</legend>
            <div className="flex gap-3">
              <label className="min-w-0">Minutes
                <input className={field} inputMode="numeric" value={minutes} maxLength={6}
                  onFocus={e => e.target.select()} onBlur={() => setMinutes(minutes.padStart(2, "0"))}
                  onChange={e => { if (/^\d*$/.test(e.target.value)) setMinutes(e.target.value); }} />
              </label>
              <label className="min-w-0">Seconds
                <input className={field} inputMode="numeric" value={seconds} maxLength={2}
                  onFocus={e => e.target.select()} onBlur={() => setSeconds(seconds.padStart(2, "0"))}
                  onChange={e => { if (/^\d*$/.test(e.target.value)) setSeconds(e.target.value); }} />
              </label>
            </div>
          </fieldset>
          <p role="status" className="md:col-span-2 text-[#e1c58f]">
            {length === undefined ? "Checking recording length…" : length === null ?
              "Unable to verify recording length. Refresh or choose another recording." :
              `Recording length ${clock(length)}. ` + (Number(seconds) >= 60 ? "Use 00–59 for seconds." :
              !valid ? "Choose an earlier start or shorter duration." :
              `Plays from ${clock(timing.start)} to ${duration ? clock(timing.start + duration) : "the end"}.`)}
          </p>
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
