"use client";

import { fmt } from "@/lib/format";
import { byRelevance, resultText, type TargetResult } from "@/lib/targets";

// This design against the city limits on file. The limit, its document and
// section sit in the row's tip; the source link opens the city's page.

interface Props {
  results: TargetResult[];
  jurisdiction: string;
}

export function TargetsTable({ results, jurisdiction }: Props) {
  const { local, other } = byRelevance(results, jurisdiction);
  const rows = [...local, ...other];
  return (
    <section id="limits">
      <h2>Carbon limits</h2>
      <table className="plain targets">
        <thead>
          <tr>
            <th>Limit</th>
            <th>Stages</th>
            <th className="r">Limit, kgCO₂e/m²</th>
            <th className="r">This design</th>
            <th className="r">Result</th>
            <th>Source</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const t = r.target;
            return (
              <tr key={t.id} className={local.length && !local.includes(r) ? "off" : ""}>
                <td>
                  <span tabIndex={0} className="tip" data-tip={[`Floor area: ${t.area}.`, t.note].filter(Boolean).join(" ")}>
                    <b>{t.place}</b>
                    <span className="muted small block">{t.name}</span>
                  </span>
                </td>
                <td className="code">{t.scope.replace("-", "–")}</td>
                <td className="r num">
                  {t.limit}
                  {t.benchmark != null && <span className="muted small block">benchmark {t.benchmark}</span>}
                </td>
                <td className="r num">
                  {r.value == null ? "–" : fmt(r.value)}
                  {r.belowBenchmark != null && (
                    <span className="muted small block nowrap">
                      {r.belowBenchmark >= 0 ? `${fmt(r.belowBenchmark)}% under` : `${fmt(-r.belowBenchmark)}% over`} benchmark
                    </span>
                  )}
                </td>
                <td className={`r nowrap ${r.meets == null ? "muted" : r.meets ? "good" : "bad"}`}>{resultText(r)}</td>
                <td className="small">
                  {t.own ? (
                    <a className="link" href={t.source.url}>Your limit</a>
                  ) : (
                    <a href={t.source.url} target="_blank" rel="noopener noreferrer" className="tip tip-below" data-tip={`${t.source.title}. Read ${t.source.checked}.`}>
                      {t.source.section}
                    </a>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="muted small">
        {local.length === 0 && jurisdiction ? `No limit on file for ${jurisdiction}; these are shown for reference. ` : ""}
        Cities divide by heated floor area: set Floor area above if yours differs. <a className="link" href="/settings#limits">Add your own limit</a> for any city, country or client.
      </p>
    </section>
  );
}
