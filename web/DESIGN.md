# Carbon Ledger design

**Theme:** ledger: solid, accountable, quiet. The numbers do the talking.
**Palette:** forest-ledger (tokens in `app/globals.css`), light and dark.
**Type:** IBM Plex Sans (400/500/600) with tabular numbers; IBM Plex Mono only for sheet codes and assembly tags.
**Chart colours:** the 7-slot categorical order from the dataviz reference palette, one slot per material
family (`lib/families.ts`). It was validated light on #FFFFFF and dark on #131E1A. The light-mode contrast
WARN for aqua, yellow and magenta is covered by the legend labels and the materials table. "Rough estimate"
uses neutral grey with a hatch, so it never looks like a measured material.
**Adjectives:** exact, traceable, calm.

## Rules
- Cards only for the summary strip, the detail panel and the table; everything else uses spacing and rules.
- Every value shown on hover is also in the detail panel or the table.
- Assumed numbers are always labelled; gaps are shown above the results, never hidden.

## Taste gate log
| Date | Screen | Findings | Fixed |
|---|---|---|---|
| 2026-10-29 | Start, results, dark, 390 px | slop_scan 0/0/0. Manual: mono numerals read as typewriter; status legend showed 0% items; bar labels cut off on phones; table squashed on phones; "0.0 MB" shown for samples | Sans tabular numerals; hide empty statuses; bar name above bar on phones; table min-width with its own scroll; size hidden when unknown |
