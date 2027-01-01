# Region map data

`sido.json` and `sgg.json` are the simplified July 2026 atlas boundaries from
[mapcn-kr](https://github.com/DevMinGeonPark/mapcn-kr), pinned at commit
`06c7a3456dd82965bd29042130441515717519ab`. That dataset credits
`vuski/admdongkor`, SGIS and the Ministry of the Interior and Safety and is
distributed under CC BY 4.0. The atlas keeps these lightweight shapes for
pan/zoom performance. `sgg-precise.json` is dissolved from the same upstream
`ver20260701/HangJeongDong_ver20260701.geojson` without simplification,
with coordinates snapped to a six-decimal WGS84 grid (about 0.1 m). It is
used only by the server and passed one district at a time to the detailed
Naver map. To reproduce it, install Shapely 2, download the pinned upstream
source, then run `python scripts/build-precise-region-boundaries.py SOURCE`.
The generator verifies the source SHA-256 and all 256 district codes.
Attribution remains visible in the regional UI. Do not substitute the older
API district reference table: its codes differ after the 2026 changes.

`counts.json`, `toilet-district.json`, `toilet-district-codes.json` and
`toilet-boundary-overrides.json` are generated from the public,
user-visible toilet API by `pnpm run regions:refresh`. Each
visible toilet coordinate is assigned to a precise district polygon. The
small override file corrects client-side detail links where the simplified
atlas polygon would classify a facility differently. Coordinates outside
every current precise polygon are excluded and counted in `unassigned`.
The source note shows the snapshot date in Korea. Live preview and indexable
builds reuse a snapshot for up to 24 hours, then refresh all four files and
regenerate the static IndexNow digests before building. An incomplete response
stops the refresh. Local development can use the committed files offline.
District totals use the streamed directory and then the same marker rows
as the map. Returning to the atlas updates the corresponding subtotal in
memory. Unvisited areas keep their build snapshot until the next refresh.

`toilet-district-codes.json` is a compact snapshot projection of
`toilet-district.json`. Facility sitemaps resolve current coordinates with
the same boundary corrections as detail canonicals. An older snapshot
assignment must not survive a move or missing coordinates.

`names.json` holds code-keyed foreign-language district labels. They remain
machine-translated until individually reviewed; missing translations fall
back to Korean. Region URLs use numeric codes and are stable across locales.

## Reviewed links outside the map

`boundary-links.json` is a server-only allowlist for a separate district directory.
The January 1 review selected 134 public records in 44 districts. Their available
addresses matched the Ministry source, current verified district and nearest
precise polygon within 100 m. Three conflicting historical coordinates were
held back. Distance alone must never add a record. The remaining 51 records
are not eligible. See [SEO review](https://github.com/toilet-project/toilet-web/issues/297).

Group the reviewed pairs by five-digit district code. Use `markerKey` and
`addressKey` in `src/server/boundaryLinkReview.ts` on the same public record.
Keep only the two digests. Recheck addresses, assignment and coordinate evidence
before replacing a changed pair. The runtime checks current visibility, location,
address and district again. A move into a precise polygon retires the supplemental
link. This file never determines a marker, count, canonical or sitemap entry.
