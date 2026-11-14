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
- Once the headline figures scroll away, a totals bar pins to the top so every edit and swap shows its effect in view.
- Materials are grouped by building element (subtotal, row count, assumed count); groups fold. Search, chart filters and print open them all.
- The drawings sit in a panel beside the report (hideable). Every measured wall is drawn on the plan: outside walls in the warm element colour, interior walls in blue, the picked wall in the accent with its length beside it. A changed wall is dashed, a removed one grey and dotted.
- The drawings panel has a Plan / 3D switch. The 3D model is built from the measured plans (outline, walls, storey heights, roof slope), uses the same wall colours, and picks the same wall as the plan. Floors stack where the sheets place them (best overlap when a sheet holds several plans); the roof follows the top floor's outline plus overhang. Clicking any part (wall, slab, roof) picks it and filters the charts to its element; a donut slice, floor bar or row of the parts table lights those parts in the model. Everything else fades; the roof goes see-through. What is not drawn is listed under the model.
- Drawing labels show in sentence case; the exact label stays in the row's source trail ("As drawn").

## Taste gate log
| Date | Screen | Findings | Fixed |
|---|---|---|---|
| 2026-10-29 | Start, results, dark, 390 px | slop_scan 0/0/0. Manual: mono numerals read as typewriter; status legend showed 0% items; bar labels cut off on phones; table squashed on phones; "0.0 MB" shown for samples | Sans tabular numerals; hide empty statuses; bar name above bar on phones; table min-width with its own scroll; size hidden when unknown |
| 2026-11-10 | Results on ON Sixplex | 81-row table made a 9,100 px page; swaps buried under it; totals out of view while editing; capitals wrapped to 4 lines | Totals bar, swaps above materials, grouped table (page now 3,900 px), sentence case |
| 2026-11-13 | Drawing panel on ON Sixplex | Plan picture was cropped wrong on rotated sheets (outline ran off the image); 0.1 m wall stubs cluttered the plan; "+0%" product option read as a change | Clip in shown space; stubs under 250 mm not drawn (still counted); "same carbon" label |
| 2026-11-14 | Screw pile types | Pipe select clipped to "219." in a 56 px cell; assumed sizes shown by colour only | Select sized to its text; a Sizes column names what is assumed |
| 2026-10-29 | Report redo | User: "AI slop, too much text". Card dashboard, long copy, custom bar chart | Rebuilt as CMHC-style report sheet: facts table, two linked donuts, plain tables, copy cut to labels |
