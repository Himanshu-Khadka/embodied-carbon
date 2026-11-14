// Saved projects: each report a signed-in user gets is kept, so it opens again without re-reading the PDF.
// Every query is scoped by user_id: one user can never read or change another's project.

import { gunzipSync, gzipSync } from "node:zlib";
import { one, q, run } from "@/lib/db";
import { limitsFor } from "@/lib/plans";
import type { User } from "@/lib/session";

export interface ProjectSummary {
  id: string;
  name: string;
  total_kg: number | null;
  created_at: string;
}

const MAX_BYTES = 12 * 1024 * 1024; // gzipped; MariaDB's default packet limit is 16 MB

export async function saveProject(user: User, report: { name?: string; total_kg?: number; version?: number }): Promise<string | null> {
  const packed = gzipSync(JSON.stringify(report));
  if (packed.length > MAX_BYTES) return null;
  const res = await run(
    "INSERT INTO projects (user_id, name, total_kg, engine_version, report, report_bytes) VALUES (?, ?, ?, ?, ?, ?)",
    [
      user.id,
      String(report.name ?? "Drawing set").slice(0, 200),
      Number.isFinite(report.total_kg) ? Number(report.total_kg) : null,
      Number.isInteger(report.version) ? Number(report.version) : null,
      packed,
      packed.length,
    ],
  );
  // over the plan's limit: the oldest go first
  const keep = limitsFor(user.plan).projects;
  await run(
    `DELETE FROM projects WHERE user_id = ? AND id NOT IN (
       SELECT id FROM (SELECT id FROM projects WHERE user_id = ? ORDER BY created_at DESC, id DESC LIMIT ${keep}) newest)`,
    [user.id, user.id],
  );
  return String(res.insertId);
}

export async function listProjects(userId: string): Promise<ProjectSummary[]> {
  const rows = await q<ProjectSummary>(
    "SELECT id, name, total_kg, created_at FROM projects WHERE user_id = ? ORDER BY created_at DESC, id DESC LIMIT 200",
    [userId],
  );
  return rows.map((r) => ({ ...r, id: String(r.id) }));
}

export async function loadProject(userId: string, id: string): Promise<unknown | null> {
  if (!/^\d+$/.test(id)) return null;
  const row = await one<{ report: Buffer }>("SELECT report FROM projects WHERE id = ? AND user_id = ?", [id, userId]);
  return row ? JSON.parse(gunzipSync(row.report).toString("utf8")) : null;
}

export async function renameProject(userId: string, id: string, name: string): Promise<boolean> {
  if (!/^\d+$/.test(id)) return false;
  return (await run("UPDATE projects SET name = ? WHERE id = ? AND user_id = ?", [name.slice(0, 200), id, userId])).affectedRows === 1;
}

export async function deleteProject(userId: string, id: string): Promise<boolean> {
  if (!/^\d+$/.test(id)) return false;
  return (await run("DELETE FROM projects WHERE id = ? AND user_id = ?", [id, userId])).affectedRows === 1;
}
