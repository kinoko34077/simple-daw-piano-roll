# Data Plan

No external data sources: the artifact is populated by user input and its own actions. If that changes, finalize the plan again with a `data_plan` object carrying the `markdown` body.

Build-time asset provenance: UI icons are inline SVG components in `client/src/icons.tsx`, using path data from Lucide (https://lucide.dev, ISC License, free/open-source). The metronome icon is an original drawing in the same stroke style (Lucide has no metronome glyph). No remote icon files are fetched at runtime; a credit line is shown in the in-app help.
