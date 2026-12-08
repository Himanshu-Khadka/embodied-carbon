---
version: 1
slug: "app-page-tsx"
primary_target: "app/page.tsx"
related_targets: ["app/settings/page.tsx","app/login/page.tsx","components/Results.tsx","components/Start.tsx","components/TopBar.tsx"]
---

# App surfaces: sign-in, start, report, drawings panel, settings

Scope: every working screen of the web app. Mode: Operate.

Audience and job: a builder's estimator or a carbon consultant reads the result of a drawing set, confirms what the drawings leave open, checks limits, and hands on a report.

Constraints: plain CSS with tokens in app/globals.css; every existing function and state kept; 1440, 1024, 768 and 390 px; keyboard, focus, AA contrast, reduced motion; meaning never by colour alone.

Memorable moment: confirming an open value moves its share from "to confirm" to "yours" on the vouch bar.

Unresolved: product name (working title), imperial units, other languages.

## Direction contract

THESIS: The report is the site board at the gate: what this job is, who vouches for each number, and what still needs a signature. It refuses the document-on-a-page look and the green card dashboard this category ships.

OWN-WORLD: Asphalt-dark rail, white work surface on a cool grey ground. A condensed signage sans carries headings and tabular figures; its regular width carries body text. Three sign classes mark provenance everywhere: square for the drawings (ink), circle for the builder's own answers (sign blue), triangle for values still to confirm (high-visibility yellow, the only loud colour). Green and red appear only for meeting or missing a limit. Square corners, firm rule bands, compact rows.

STORY: The visitor sees the total and what backs it, confirms the open values, checks the limits, and exports a report they can hand to an authority or client.

FIRST VIEWPORT: At 1440 by 900: a 208 px dark rail on the left (product mark, Reports, API, Settings, account). Work area: project name with its file and actions; four headline figures in condensed type at about 40 px; directly under them the full-width vouch bar in three segments with their sign markers and percentages; the "to confirm" list begins above the fold. Drawings panel on the right. Primary action: Confirm on the first open value.

SIGNATURE: the vouch bar and the three sign markers; confirming a value animates its share from the triangle segment to the circle segment.

FORM: Site Board, candidate 5 of 7 on the grounded list; seed:db5d919a664c24e8.

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance
