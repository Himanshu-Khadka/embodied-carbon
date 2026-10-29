# Carbon Ledger design

**Theme:** report sheet, modelled on the CMHC Building Performance Reports: white page on a grey desk,
bold sans headings, label/value facts table, ruled tables, two donuts.
**Palette:** ink on white (tokens in `app/globals.css`), light only. Desktop only.
**Type:** Inter (400-700) with tabular numbers, as in the CMHC reports. System mono for sheet codes.
**Chart colours:** building elements use a warm ramp (`--el-1..6`, as the CMHC embodied carbon donut does);
material families use a blue ramp (`--mat-1..7`). Identity is never colour alone: every slice has a legend
row with label and %, and the materials table names both.
**Adjectives:** exact, traceable, plain.

## Rules
- No cards, no shadows inside the sheet; sections are split by a 2 px rule under the heading.
- Hover a slice or legend row to preview, click to filter the materials table; the right donut follows the left.
- One line of copy at most per section.
- Assumed numbers are always labelled; gaps are shown above the results, never hidden.

## Taste gate log
| Date | Screen | Findings | Fixed |
|---|---|---|---|
| 2026-10-29 | Start, results, dark, 390 px | slop_scan 0/0/0. Manual: mono numerals read as typewriter; status legend showed 0% items; bar labels cut off on phones; table squashed on phones; "0.0 MB" shown for samples | Sans tabular numerals; hide empty statuses; bar name above bar on phones; table min-width with its own scroll; size hidden when unknown |
| 2026-10-29 | Report redo | User: "AI slop, too much text". Card dashboard, long copy, custom bar chart | Rebuilt as CMHC-style report sheet: facts table, two linked donuts, plain tables, copy cut to labels |
