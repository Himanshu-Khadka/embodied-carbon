# Carbon Ledger design

**Theme:** site board (chosen by the owner on 2026-12-08, replacing the report-sheet look). A dark asphalt rail, a white work surface on a cool grey ground, and the sign code builders read every day: a square for what the drawings give (hollow when worked out from them), a circle for the builder's own answer, a triangle for what is still to confirm (`components/Sign.tsx`). One bar under the headline figures, the vouch bar, shows those three shares for the whole building. Square corners, firm rule bands over sections, compact rows. No eyebrow labels over headings.
bold sans headings, label/value facts, ruled tables, two donuts. Data first, copy short.
**Brand:** rail `--rail` #16202A; actions, focus and selection in sign blue `--brand` #175E9C; high-visibility yellow `--sign-open` #F2C200 means "still to confirm" and nothing else. The mark is the three signs (`components/TopBar.tsx`). "Carbon Ledger" is a working title: do not build the identity on the word "ledger".
Green is for the mark, the one primary action on a view, focus, selected states and the current place. Never a gradient.
**Type:** Barlow (a signage grotesque): Semi Condensed 500-700 for headings and figures (`--display`), regular width 400-600 for reading (`--sans`), tabular numbers; IBM Plex Mono for sheet codes and code. SIL Open Font License, bundled with @fontsource so the CSP stays `font-src 'self'`.
bundled with @fontsource so the CSP keeps `font-src 'self'`. Scale: 12 / 13 / 14 body / 16 / 20 section / 28 form title / 36 page title.
**Controls:** one button family (`.btn` secondary, `.btn.primary`, `.btn.quiet`, `.btn.danger`), 36 px high, 4 px radius.
One input look (`.field`, and every input in `.auth-card` / `.set-form`): 36-40 px, focus = green border plus a soft green halo.
**States:** errors are a red-tinted box with a red border; warnings (gaps) the same in the yellow of "to confirm"; empty lists say what will
appear there; loading shows the steps and the report's outline.
**Flow:** sign in (one centred card) → Reports (upload panel, then saved projects; first visit shows what the report gives)
→ loading steps → report. The rail is the same on every signed-in page: Reports, API, Settings, then name and Sign out; a page's own actions sit in the work bar over its content. Under 1200 px the rail lies across the top.
Settings is one sheet with a section list on the left and one topic per row.
**Palette:** tokens in `app/globals.css`, light only.
**Screen sizes:** built for a desktop, usable on a tablet and a phone. Under 1640 px the drawings open as a drawer over the report;
under 1200 px the app bar wraps; under 900 px the sheet loses its side margins and each table scrolls sideways in its own section.
**Keeping your place:** the open project or sample is in the address (`/?project=7`), so refresh, Back and a shared link land on it.
Edits to a saved project are kept on the device; "Start over from the drawings" clears them. Deleting a project asks first.
**Chart colours:** building elements use a warm ramp (`--el-1..6`, as the CMHC embodied carbon donut does);
material families use a blue ramp (`--mat-1..7`). Identity is never colour alone: every slice has a legend
row with label and %, and the materials table names both.
**Adjectives:** exact, traceable, plain.

## Rules
- The report opens with a row of headline figures (total, intensity, share read from drawings, whole life), then the facts table.
- No cards, no shadows inside the sheet; sections are split by a 2 px rule under the heading.
- Hover a slice or legend row to preview, click to filter the materials table; the right donut follows the left.
- One line of copy at most per section.
- Assumed numbers are always labelled; gaps are shown above the results, never hidden.
- Once the headline figures scroll away, a totals bar pins to the top so every edit and swap shows its effect in view.
- Materials are grouped by building element (subtotal, row count, assumed count); groups fold. Search, chart filters and print open them all.
- The drawings sit in a panel beside the report (hideable). Every measured wall is drawn on the plan: outside walls in the warm element colour, interior walls in blue, the picked wall in the accent with its length beside it. A changed wall is dashed, a removed one grey and dotted.
- The drawings panel has a Plan / 3D switch. The 3D model is built from the measured plans (outline, walls, storey heights, roof slope), uses the same wall colours, and picks the same wall as the plan. Floors stack where the sheets place them (best overlap when a sheet holds several plans); the roof follows the top floor's outline plus overhang. Clicking any part (wall, slab, roof) picks it and filters the charts to its element; a donut slice, floor bar or row of the parts table lights those parts in the model. Everything else fades; the roof goes see-through. What is not drawn is listed under the model.
- City limits sit under the charts: one row per limit with stages, limit, this design, result and the city document's section as a link. The chosen jurisdiction's limits come first; the rest are greyed, for reference. A limit is never shown without its source.
- Multi-unit sets show a per-dwelling line under Intensity; the count comes from the file name (labelled) or is typed under Dwellings.
- Compare: tick two saved projects, Compare. One sheet: headline, by element and by material (pale bar A, full bar B), city limits. Lower carbon is green, higher red. Saved readings only, no edits.
- Excel workbook (finish bar and materials toolbar): Summary with limits and sources, Contribution, Materials, Alternatives, Assumptions.
- Material list (no drawing set): linked under the upload panel. Templates turn a few dimensions into rows that say how they were counted; rows that can't be counted go to the amber "Not counted" line with what to enter. The report is the normal report with the user's groups in place of building elements; floors, piles, sheets and dwellings are hidden; existing rows sit under "Kept, not counted".
- Source links: every cited page in a row's trail has "Show page N" (the page replaces the plan in the drawings panel, click or "Zoom in" to read it) and "Open in PDF" (the kept file in a new tab, at that page). No link is shown when the PDF is not on file.
- Drawing labels show in sentence case; the exact label stays in the row's source trail ("As drawn").

## Taste gate log
| Date | Screen | Findings | Fixed |
|---|---|---|---|
| 2026-10-29 | Start, results, dark, 390 px | slop_scan 0/0/0. Manual: mono numerals read as typewriter; status legend showed 0% items; bar labels cut off on phones; table squashed on phones; "0.0 MB" shown for samples | Sans tabular numerals; hide empty statuses; bar name above bar on phones; table min-width with its own scroll; size hidden when unknown |
| 2026-11-10 | Results on ON Sixplex | 81-row table made a 9,100 px page; swaps buried under it; totals out of view while editing; capitals wrapped to 4 lines | Totals bar, swaps above materials, grouped table (page now 3,900 px), sentence case |
| 2026-11-13 | Drawing panel on ON Sixplex | Plan picture was cropped wrong on rotated sheets (outline ran off the image); 0.1 m wall stubs cluttered the plan; "+0%" product option read as a change | Clip in shown space; stubs under 250 mm not drawn (still counted); "same carbon" label |
| 2026-11-14 | Screw pile types | Pipe select clipped to "219." in a 56 px cell; assumed sizes shown by colour only | Select sized to its text; a Sizes column names what is assumed |
| 2026-11-14 | City limits, compare, per dwelling | Five headline figures wrapped one onto its own row; per-dwelling sub-line wrapped; same-named projects gave "X and X"; "−4 −0%" diffs; ticked rows went bold | Per dwelling under Intensity; "X, two readings"; % hidden under 0.5; no bold on ticked rows |
| 2026-12-07 | Start, report, drawings, 3D at 1440 / 1024 / 768 / 390 px | slop_scan 4 blockers: 3 false (inputs swap the outline for a green border and halo), 1 real (quantity field focus was a grey underline). Manual: under 1400 px the drawings panel crushed the report to a strip; app bar ran off the screen under 1200 px; hidden hover tips widened the page; tips could not be reached by keyboard; 3D canvas had no keyboard control or label; source list ran sheets together | Drawer under 1400 px, wrapping app bar, sheet and tables reflow, tips laid out only when shown and focusable, quantity focus in brand green, 3D keys and Reset view, one source per line |
| 2026-10-29 | Report redo | User: "AI slop, too much text". Card dashboard, long copy, custom bar chart | Rebuilt as CMHC-style report sheet: facts table, two linked donuts, plain tables, copy cut to labels |
| 2026-11-14 | Every screen, design pass | Brand green unused (orange accent); app bar floated and misaligned with the drawings panel; buttons and inputs differed per page; headline facts wrapped units onto new lines; donut legends collided with %; settings one long column; saved projects under marketing copy; no empty state | IBM Plex, green brand, shared app bar and controls, headline figure row, legends sized, settings sections, projects list with empty state |
| 2026-12-08 | Redesign to Site Board: shell, report, start, sign-in at 1440 and 390 px | impeccable detector: 0 findings. Manual: vouch bar segments clashed with the `.drawings` panel class; headline grid kept a stray divider when it wrapped; the facts grid was crushed beside the docked panel; sign-in wordmark was light on light | Segment classes renamed; hairline over every figure; facts go to one column by container width; panel docks from 1640 px; sign-in sits on the rail colour |
