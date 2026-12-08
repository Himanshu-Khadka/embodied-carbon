"use client";

import { useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Results } from "@/components/Results";
import { Loading } from "@/components/Loading";
import { type SavedProject, type Stage, Start } from "@/components/Start";
import { type Place, placeOf, urlOf } from "@/lib/place";
import { pdfAt } from "@/lib/source";
import type { Report } from "@/lib/types";
import { type Prefs, readPrefs } from "@/lib/prefs";
import { uploadPdf } from "@/lib/upload";
import { TopBar } from "@/components/TopBar";
import { Compare, type Meta } from "@/components/Compare";
import { MaterialList } from "@/components/MaterialList";

const MAX_BYTES = 150 * 1024 * 1024;

export default function Home() {
  const [samples, setSamples] = useState<string[]>([]);
  const [stage, setStage] = useState<Stage>({ kind: "idle" });
  const [report, setReport] = useState<Report | null>(null);
  const [loads, setLoads] = useState(0); // new key per load resets edits
  const picker = useRef<HTMLInputElement>(null);
  const [user, setUser] = useState<string | null | undefined>(undefined);
  const [accounts, setAccounts] = useState(false); // saved projects exist only with accounts
  const [prefs, setPrefs] = useState<Prefs>({}); // account defaults for new reports, and the builder's own limits
  const [projects, setProjects] = useState<SavedProject[]>([]);
  const [compare, setCompare] = useState<{ ids: [string, string]; a: Report; b: Report } | null>(null);
  const [listing, setListing] = useState(false); // the material list page (no drawing set)
  // The open project or sample is in the address, so refresh, Back and a shared link land on it.
  const at = useSearchParams().toString();
  const shown = useRef<Place>({}); // what the screen shows now
  const loading = useRef<AbortController | null>(null); // the read in progress, so Cancel can stop it
  const go = (place: Place) => {
    shown.current = place;
    if (urlOf(place) !== window.location.pathname + window.location.search) window.history.pushState(null, "", urlOf(place));
  };
  const begin = () => {
    loading.current?.abort();
    loading.current = new AbortController();
    return loading.current.signal;
  };
  const stopped = (e: unknown) => e instanceof DOMException && e.name === "AbortError";
  const loadProjects = () =>
    fetch("/api/projects")
      .then((r) => (r.ok ? r.json() : { projects: [] }))
      .then((d) => setProjects(d.projects ?? []))
      .catch(() => setProjects([]));

  useEffect(() => {
    fetch("/api/auth/me")
      .then((r) => r.json())
      .then((d) => {
        setUser(d.mode === "open" ? null : (d.user?.name ?? null));
        setAccounts(d.mode === "accounts");
      })
      .catch(() => setUser(null));
    loadProjects();
    fetch("/api/account/prefs")
      .then((r) => (r.ok ? r.json() : { prefs: {} }))
      .then((d) => setPrefs(readPrefs(JSON.stringify(d.prefs ?? {}))))
      .catch(() => {});
    fetch("/api/samples")
      .then((r) => (r.ok ? r.json() : []))
      .then(setSamples)
      .catch(() => setSamples([]));
  }, []);

  async function finish(res: Response, place: Place = {}) {
    const data = await res.json().catch((e) => {
      if (stopped(e)) throw e; // cancelled while the report was still arriving
      return { detail: `The server answered ${res.status}.` };
    });
    // a cut-off or odd answer is an error to show, never a report to draw
    if (!res.ok || !Array.isArray(data.boq)) throw new Error(data.detail || `The server answered ${res.status}.`);
    go(data.project_id ? { project: String(data.project_id) } : place);
    setReport(data);
    setCompare(null);
    setListing(false);
    setLoads((n) => n + 1);
    if (data.project_id) loadProjects();
    setStage({ kind: "idle" });
    window.scrollTo({ top: 0 });
  }

  async function analyze(file: File) {
    if (!/\.(pdf|ifc)$/i.test(file.name)) {
      setReport(null);
      return setStage({ kind: "error", message: `${file.name} is not a PDF or an IFC model. Upload the drawing set as one PDF, or the model as one IFC file.` });
    }
    if (file.size > MAX_BYTES) {
      setReport(null);
      return setStage({ kind: "error", message: "This PDF is over 150 MB. Split the set and upload the architectural and structural sheets." });
    }
    setReport(null);
    go({});
    const signal = begin();
    const base = { file: file.name, size: file.size };
    setStage({ kind: "uploading", ...base, fraction: 0 });
    try {
      const res = await uploadPdf(
        file,
        (fraction) => setStage(fraction < 1 ? { kind: "uploading", ...base, fraction } : { kind: "reading", ...base, since: Date.now() }),
        signal,
      );
      await finish(res);
    } catch (e) {
      if (!stopped(e)) setStage({ kind: "error", message: e instanceof Error ? e.message : String(e) });
    }
  }

  async function openProject(id: string) {
    setReport(null);
    go({ project: id });
    const signal = begin();
    setStage({ kind: "reading", file: "saved project", size: 0, since: Date.now() });
    try {
      await finish(await fetch(`/api/projects/${encodeURIComponent(id)}`, { signal }), { project: id });
    } catch (e) {
      if (!stopped(e)) setStage({ kind: "error", message: e instanceof Error ? e.message : String(e) });
    }
  }

  /** Back to the start page: nothing open, nothing being read. */
  function home() {
    loading.current?.abort();
    go({});
    setReport(null);
    setCompare(null);
    setListing(false);
    setStage({ kind: "idle" });
  }

  async function compareProjects(a: string, b: string) {
    setReport(null);
    const signal = begin();
    setStage({ kind: "reading", file: "two saved projects", size: 0, since: Date.now() });
    try {
      const [ra, rb] = await Promise.all(
        [a, b].map(async (id) => {
          const res = await fetch(`/api/projects/${encodeURIComponent(id)}`, { signal });
          const data = await res.json().catch((e) => {
            if (stopped(e)) throw e;
            return { detail: `The server answered ${res.status}.` };
          });
          if (!res.ok) throw new Error(data.detail || `The server answered ${res.status}.`);
          return data as Report;
        }),
      );
      setCompare({ ids: [a, b], a: ra, b: rb });
      setStage({ kind: "idle" });
      window.scrollTo({ top: 0 });
    } catch (e) {
      if (!stopped(e)) setStage({ kind: "error", message: e instanceof Error ? e.message : String(e) });
    }
  }

  async function deleteProject(id: string) {
    const name = projects.find((p) => p.id === id)?.name ?? "this project";
    if (!window.confirm(`Delete "${name}" and its drawing set? This cannot be undone.`)) return;
    const res = await fetch(`/api/projects/${encodeURIComponent(id)}`, { method: "DELETE" }).catch(() => null);
    if (res?.ok) return setProjects((all) => all.filter((p) => p.id !== id));
    // say so: a project that stays listed still has its drawing set on file
    const detail = (await res?.json().catch(() => null))?.detail;
    setStage({ kind: "error", message: detail || "The project could not be deleted. Check your connection and try again." });
  }

  async function openSample(name: string) {
    if (!name) return;
    setReport(null);
    go({ sample: name });
    const signal = begin();
    setStage({ kind: "reading", file: name, size: 0, since: Date.now() });
    try {
      await finish(await fetch(`/api/samples/${encodeURIComponent(name)}${prefs.region ? `?region=${prefs.region}` : ""}`, { signal }), { sample: name });
    } catch (e) {
      if (!stopped(e)) setStage({ kind: "error", message: e instanceof Error ? e.message : String(e) });
    }
  }

  // The address changed (first load, Back, Forward, the Reports link): show what it names.
  useEffect(() => {
    const want = placeOf(at);
    if (want.project === shown.current.project && want.sample === shown.current.sample) return;
    const show = want.project ? () => openProject(want.project ?? "") : want.sample ? () => openSample(want.sample ?? "") : home;
    show(); // the address bar is the outside system this effect follows
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs on address changes only; the openers read fresh state
  }, [at]);

  const pdf = report && pdfAt(report); // the drawing set itself, when it is on file
  return (
    <>
      <TopBar place="reports" user={user} title={report ? undefined : "Reports"}>
        {report && pdf && (
          <a className="file link" href={pdf} target="_blank" rel="noopener" title={`Open ${report.name} (PDF)`}>
            {report.name}
          </a>
        )}
        {report && !pdf && (
          <span className="file" title={report.name}>
            {report.name}
          </span>
        )}
        {compare && !report && (
          <button className="btn" onClick={() => setCompare(null)}>
            Back to projects
          </button>
        )}
        {samples.length > 0 && (
          <select className="field sm" aria-label="Open a sample drawing set" value="" onChange={(e) => openSample(e.target.value)}>
            <option value="">Samples</option>
            {samples.map((n) => (
              <option key={n}>{n}</option>
            ))}
          </select>
        )}
        {report && (
          <>
            <input
              ref={picker}
              type="file"
              accept="application/pdf,.pdf,.ifc"
              className="sr-only"
              tabIndex={-1}
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = "";
                if (f) analyze(f);
              }}
            />
            <button className="btn tip tip-below" data-tip="The whole report as a PDF, every row with its sheet and page." onClick={() => printReport(report.name)}>
              Download PDF
            </button>
            <button className="btn tip tip-below" data-tip={report.project_id ? "Read another drawing set. Edits on this one are kept on this device." : "Read another drawing set. Edits on this one are lost."} onClick={() => picker.current?.click()}>
              New PDF
            </button>
          </>
        )}
      </TopBar>
      <main>
        {report ? (
          <Results key={loads} report={report} jurisdiction={prefs.jurisdiction ?? ""} limits={prefs.limits} countAssumed={prefs.include_assumed} onStartOver={() => setLoads((n) => n + 1)} />
        ) : stage.kind === "uploading" || stage.kind === "reading" ? (
          <Loading stage={stage} onCancel={home} />
        ) : listing ? (
          <MaterialList onResult={finish} onBack={() => setListing(false)} />
        ) : compare ? (
          <div className="desk">
            <Compare
              a={compare.a}
              b={compare.b}
              meta={compare.ids.map((id) => projects.find((p) => p.id === id) ?? { name: "" }) as [Meta, Meta]}
              onOpen={(k) => openProject(compare.ids[k])}
            />
          </div>
        ) : (
          <Start
            stage={stage}
            onFile={analyze}
            accounts={accounts}
            projects={projects}
            onOpen={openProject}
            onDelete={deleteProject}
            onCompare={compareProjects}
            onList={() => setListing(true)}
          />
        )}
      </main>
    </>
  );
}

// The browser's print dialog saves the report sheet as a PDF (see @media print in globals.css).
// The page title becomes the file name; folded sections open so the PDF has everything.
function printReport(name: string) {
  const title = document.title;
  document.title = `${name} embodied carbon report`;
  document.querySelectorAll("details").forEach((d) => (d.open = true));
  window.addEventListener("afterprint", () => (document.title = title), { once: true });
  window.print();
}
