# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Two people sit at the screen, about equally (confirmed by the owner, 2026-12-08):

- **A home builder's estimator or project manager.** Prices and plans jobs. Reads drawings and knows materials; does not know carbon accounting.
- **An energy or carbon consultant.** Produces carbon reports for several builders. Knows the A1 to C4 stages and EPDs, and will check every number.

Their builders work in Canada first, then the United States and Europe.

## Product Purpose

Reads a residential drawing set (PDF) and estimates the building's embodied carbon, with every number traced to the sheet and page it came from. The report serves three jobs about equally (confirmed): meeting a city, national or funding limit; finding the biggest sources and swapping materials while the design can still change; and a credible document to put in front of clients and lenders.

Success: a builder or consultant trusts the number enough to hand the report to an authority or a client.

## Positioning

The takeoff comes from the drawings themselves, not from a typed bill of materials, and nothing is hidden: each row is marked as read from the drawings, confirmed by the builder, or assumed, and opens the drawing page with its source marked.

## Operating Context

- Input: a drawing set as one PDF, 20 to 80 MB, vector or scanned.
- A new set takes about 20 seconds to read; big sets longer.
- Drawings leave some things open (screw pile length set by the piling supplier, "ROOFING PLACEHOLDER", window frame material). The builder confirms or changes those; a usual build can be saved in Settings.
- Outputs: on-screen report, two-page final report (print to PDF), Excel workbook, CSV, a 3D model of the building.
- Limits: city limits on file for Vancouver and Toronto; the builder can add their own for any city, country or client.

## Capabilities and Constraints

- Carbon factors are Canadian today (EPDs with source, region and expiry). United States and European factors are not on file yet.
- Units are metric only. The interface is English only.
- Stages: A1 to A3 always; A4 and A5 counted by default; B4 and C1 to C4 can be ticked.
- Accounts keep each customer's projects and drawings; only the owner can open them.
- Terms used in the product: embodied carbon, kgCO₂e, A1–A3, drawing set, sheet, takeoff, EPD, screw piles, assembly (W2, R1), swap.
- Undecided: pricing, plan names, and the product name.

## Brand Commitments

- "Carbon Ledger" is a working title (confirmed). Do not build the identity around the word "ledger".
- Plain, exact language. No claims the engine cannot back with a page.

## Evidence on Hand

- Seven CMHC Housing Design Catalogue sample sets (licensed for testing, never redistributed): ADU, fourplex, rowhouse and sixplex.
- Measured floor area is within 1.5% of the area each of those sets states.
- No customers, testimonials, pricing or benchmarks exist yet. Do not invent any.

## Product Principles

1. Every number shows where it came from.
2. Say "not on the drawings" plainly; never dress an assumption as a reading.
3. The builder's own answer beats our guess, and is labelled as theirs.
4. A report must stand on its own in front of an authority or a client.
5. One screen should be enough for an estimator who has ten minutes.

## Accessibility & Inclusion

Keyboard use throughout, visible focus, AA contrast, reduced-motion respected, meaning never carried by colour alone.
