# DigitalHNU web slices

Run from the repository root on Windows. The verified setup uses Blender 5.3.1, glTF Transform CLI 4.5.1 on PATH, Node 24 and the locked npm dependencies. The source is read only. Do not launch the upstream full-scene builder on this machine.

```powershell
npm ci
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/blender/run_extract.ps1
node scripts/blender/manifest.mjs
npm run typecheck
npm run build
npm test
```

The final pavement pass requires NumPy and Shapely 2.1 or newer in the Python environment used by the extraction script. After `pack.mjs`, `streets.mjs` projects the original coloured road and sidewalk footprints onto the highest packed ground triangles. It cuts overlaps along plane intersections and leaves 6 mm of clearance above the terrain. The pass also applies the collision mesh doorway cuts to visible grass.

Run `node scripts/blender/streets.mjs`, `node scripts/blender/forecourts.mjs` and `node scripts/blender/manifest.mjs --write` in that order on freshly packed files. The forecourt pass restores the original 机械院 terrace across the automatic portal cut, removes the duplicate approach and crossing wall, and builds stair collision from the decoded stone profiles and nosings. It rewrites the core plaza pair and clips covered sidewalk fragments extending across the Peach Lake East seam. The pass checks cut counts and will reject a second run on already repaired files.

The default source root is `D:\3D校园\建模\来自httpsgithub.comRiverFloodCityDigitalHNU\DigitalHNU-main`. To use a different checkout, set `$env:DIGITALHNU_SOURCE` to the folder containing `source`. To rebuild one slice with the existing assets in place, run `.\scripts\blender\run_extract.ps1 -Slice yuelu_gate`. The driver also accepts a `-Blender` executable path. Use `-SkipManifest` only for an intermediate build, then run `node scripts/blender/manifest.mjs --write`. Keep the [asset notices](../../public/assets/credits/README.md) with the output.

## Process and limits

1. The PowerShell driver launches one background process per slice and samples its Windows peak working set at 100 ms intervals. A 3,800 MiB guard stops that process before the requested 4 GB limit. Logs, intermediate GLBs and timings go into the ignored `scripts/blender/cache/`. The first two commands for one slice expand to the following.

```powershell
& 'C:\Program Files\Blender Foundation\Blender 5.3\blender.exe' -b --factory-startup -noaudio --python-exit-code 1 -P scripts/blender/extract_digitalhnu.py -- dongfanghong scripts/blender/cache/dongfanghong.glb
gltf-transform optimize scripts/blender/cache/dongfanghong.glb scripts/blender/cache/dongfanghong.web.glb --compress meshopt --join false --palette false --simplify false --texture-compress webp --texture-size 1024
```

2. `digitalhnu.py` reads only the selected mesh blocks from the shuffled and zlib-compressed geometry archive. The importer reads static object transforms and original point fields. It never allocates the film scene, motion tracks, pedestrians, grass blades, clover or ferns. Surface polygons crossing the playable crop are clipped in source XY. The terrain crop covers X from −1,330 to 620 m and Y from −50 to 770 m. Local road detail is limited to X from −960 to 530 m and Y from 40 to 610 m. Adjacent slices share face classification to avoid duplicate surfaces.
3. The square’s central plinth determines its symmetric XY centre. The most frequent paving elevation supplies Z. Every chunk subtracts `[-549.25, 329, 0.11999999731779099]` before Blender's single Y-up conversion. The runtime point is `[X − originX, Z − originZ, originY − Y]`. The four reusable props instead have local foot pivots.
4. Blender COLLAPSE reduces connected roofs, organic detail and distant ground. Whole polygon selection preserves thin doors, windows and lettering. Source diffuse maps are baked into Principled materials with per-corner pigments and metre-based projection when there are no UVs. Windows substitutes bake the lettering to triangles. Repeated tree prototypes share geometry through `EXT_mesh_gpu_instancing`. The arch inscription, a river infill and some promenade plantings are web adaptations.
5. The optimizer preserves spatial batches and their material tints. Blender already reduced the mesh details, so a second global simplification is disabled. The driver retries with the existing image codec if WebP conversion fails. Only validated outputs within the decimal byte budgets are copied to `public/assets`. Displayed glTF validator messages about unsupported Meshopt and instancing extensions are informational. `inspect.mjs` also decodes the final files in Three.js.
6. `manifest.mjs` computes bounds, checks every instance and tests all landing and target footprints against decoded geometry. The support height comes from a downward ray cast, with each player point 24 mm above the centre sample. It generates catalogue dimensions from decoded prop bounds. `src/world/assets.test.ts` then builds the actual Rapier trimeshes and tests the full capsule and target clearances.

## Browser verification

With an existing Playwright installation and Chromium available, run `node scripts/blender/check_browser.mjs` after the build. For non-project installations, set `HNU_PLAYWRIGHT_MODULE` to the full path of `playwright-core/index.mjs` and `HNU_CHROMIUM` to the browser executable. This optional check requires no change to project dependencies. It serves the built site on loopback under `/hnu/`, checks request order and renders an isolated scene with the same world factory. It also exercises all ten landings, four times of day, three quality tiers, the prop catalogue, a portrait viewport and disposal. Captures are written under `cache/renders/`. See [measurements and examples](VERIFICATION.md).

## Runtime integration

`createWorldSystem(bus)` loads all three chunks by descending priority before core registers the colliders. It resolves both manifest-local names and the supplied `assets/...` paths. Render-only decorations and instanced vegetation are excluded from static collision. The loader expands normalized attributes into world-space floats with identity transforms and unique mesh names. Destructible bodies and interaction remain with gameplay. Beacons and shadows follow `physics:player` and `physics:teleported`. The visible ground, roof edges and distant scenery are optimized for a walking camera. The extracts cover a bounded campus region, with simplified background detail and no guarantee of navigable interiors.
