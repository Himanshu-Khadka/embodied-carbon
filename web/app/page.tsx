"use client";

import { useEffect, useRef, useState } from "react";
import { Results } from "@/components/Results";
import { Loading } from "@/components/Loading";
import { type SavedProject, type Stage, Start } from "@/components/Start";
import type { Report } from "@/lib/types";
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
  const [jurisdiction, setJurisdiction] = useState(""); // account default for new reports
  const [projects, setProjects] = useState<SavedProject[]>([]);
  const [compare, setCompare] = useState<{ ids: [string, string]; a: Report; b: Report } | null>(null);
  const [listing, setListing] = useState(false); // the material list page (no drawing set)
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
      .then((d) => setJurisdiction(d.prefs?.jurisdiction ?? ""))
      .catch(() => {});
    fetch("/api/samples")
      .then((r) => (r.ok ? r.json() : []))
      .then(setSamples)
      .catch(() => setSamples([]));
  }, []);

  async function finish(res: Response) {
    const data = await res.json().catch(() => ({ detail: `The server answered ${res.status}.` }));
    if (!res.ok) throw new Error(data.detail || `The server answered ${res.status}.`);
    setReport(data);
    setCompare(null);
    setListing(false);
    setLoads((n) => n + 1);
    if (data.project_id) loadProjects();
    setStage({ kind: "idle" });
    window.scrollTo({ top: 0 });
  }

  async function analyze(file: File) {
    if (!file.name.toLowerCase().endsWith(".pdf")) {
      setReport(null);
      return setStage({ kind: "error", message: `${file.name} is not a PDF. Upload the drawing set as one PDF file.` });
    }
    if (file.size > MAX_BYTES) {
      setReport(null);
      return setStage({ kind: "error", message: "This PDF is over 150 MB. Split the set and upload the architectural and structural sheets." });
    }
    setReport(null);
    const base = { file: file.name, size: file.size };
    setStage({ kind: "uploading", ...base, fraction: 0 });
    try {
      const res = await uploadPdf(file, (fraction) =>
        setStage(fraction < 1 ? { kind: "uploading", ...base, fraction } : { kind: "reading", ...base, since: Date.now() }),
      );
      await finish(res);
    } catch (e) {
      setStage({ kind: "error", message: e instanceof Error ? e.message : String(e) });
    }
  }

  async function openProject(id: string) {
    setReport(null);
    setStage({ kind: "reading", file: "saved project", size: 0, since: Date.now() });
    try {
      await finish(await fetch(`/api/projects/${encodeURIComponent(id)}`));
    } catch (e) {
      setStage({ kind: "error", message: e instanceof Error ? e.message : String(e) });
    }
  }

  async function compareProjects(a: string, b: string) {
    setReport(null);
    setStage({ kind: "reading", file: "two saved projects", size: 0, since: Date.now() });
    try {
      const [ra, rb] = await Promise.all(
        [a, b].map(async (id) => {
          const res = await fetch(`/api/projects/${encodeURIComponent(id)}`);
          const data = await res.json().catch(() => ({ detail: `The server answered ${res.status}.` }));
          if (!res.ok) throw new Error(data.detail || `The server answered ${res.status}.`);
          return data as Report;
        }),
      );
      setCompare({ ids: [a, b], a: ra, b: rb });
      setStage({ kind: "idle" });
      window.scrollTo({ top: 0 });
    } catch (e) {
      setStage({ kind: "error", message: e instanceof Error ? e.message : String(e) });
    }
  }

  async function deleteProject(id: string) {
    const res = await fetch(`/api/projects/${encodeURIComponent(id)}`, { method: "DELETE" }).catch(() => null);
    if (res?.ok) setProjects((all) => all.filter((p) => p.id !== id));
  }

  async function openSample(name: string) {
    if (!name) return;
    setReport(null);
    setStage({ kind: "reading", file: name, size: 0, since: Date.now() });
    try {
      await finish(await fetch(`/api/samples/${encodeURIComponent(name)}`));
    } catch (e) {
      setStage({ kind: "error", message: e instanceof Error ? e.message : String(e) });
    }
  }

  return (
    <>
      <TopBar place="reports" user={user}>
        {report && <span className="file" title={report.name}>{report.name}</span>}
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
              accept="application/pdf,.pdf"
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
            <button className="btn tip tip-below" data-tip="Read another drawing set. Edits on this one are lost." onClick={() => picker.current?.click()}>
              New PDF
            </button>
          </>
        )}
      </TopBar>
      <main>
        {report ? (
          <Results key={loads} report={report} jurisdiction={jurisdiction} />
        ) : stage.kind === "uploading" || stage.kind === "reading" ? (
          <Loading stage={stage} />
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
