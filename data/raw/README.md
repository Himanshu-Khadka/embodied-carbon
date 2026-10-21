# Raw design packages (not in git)

Everything in this folder except this README is gitignored. The CMHC Housing Design
Catalogue licence only allows redistributing the designs inside derived designs, so
each developer downloads them from https://www.housingcatalogue.cmhc-schl.gc.ca/ .

Unzip each CMHC Technical Design Package here as-is, one folder per design.
Folder names and nesting don't matter: the code finds files by pattern
(`*_Drawings*.pdf` = input; note `*Drawings*` would also match the "List of Drawings" PDF, `*_BIM/*.ifc` = ground truth,
`*_Energy and Carbon/*` = assembly/insulation reference).

Keep original file names. CAD (DWG) files are not used.
Any image of a CMHC drawing shown in a demo must carry the CMHC source notice.
