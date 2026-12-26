# Campus extraction and world verification

Verified on 26 December 2026 in `3D-HNU/wt-blender-campus`. The [rebuild instructions](README.md) and [source credits](../../public/assets/credits/README.md) accompany the files. The commit containing this report can be identified with `git log -1 --format=%H -- scripts/blender/VERIFICATION.md`.

## Asset inventory

The seven optimized GLBs total **16,292,464 bytes**. The [manifest](../../public/assets/campus/manifest.json) is **7,079 bytes**. A complete rebuild reproduced every asset byte for byte, verified with SHA-256 before and after the run.

| File in public/assets | Bytes | glTF meshes | Mesh primitives | Stored triangles | Triangles with all instances | WebP images |
|---|---:|---:|---:|---:|---:|---:|
| campus/chunk_dongfanghong.glb | 4,060,324 | 84 | 149 | 308,190 | 508,538 | 5 |
| campus/chunk_yuelu_gate.glb | 4,863,844 | 37 | 67 | 304,445 | 351,439 | 5 |
| campus/chunk_south_landmarks.glb | 7,017,208 | 93 | 186 | 511,317 | 766,373 | 7 |
| props/prop_bike.glb | 229,504 | 1 | 2 | 9,580 | 9,580 | 1 |
| props/prop_bench.glb | 4,240 | 1 | 1 | 156 | 156 | 0 |
| props/prop_stall.glb | 96,276 | 1 | 1 | 10,258 | 10,258 | 0 |
| props/prop_planter.glb | 21,068 | 1 | 1 | 784 | 784 | 0 |

Stored counts sum the glTF index accessor lengths divided by three. The expanded column multiplies each primitive by its instance count before runtime culling, without shadow passes. All GLBs use Meshopt. The bench, stall and planter use baked colours. Their files need no image texture. Each prop’s horizontal centre and ground pivot are within 2 mm of its local origin. The catalogue includes procedural cone and trashbin entries alongside the four extracts.

## Extraction measurements

One Blender 5.3.1 process per slice, factory startup and no audio. The highest measured Blender peak was **789,192,704 bytes**. These measurements use the Windows process peak working set, sampled every 100 ms. They exclude the subsequent Node optimizer’s memory. Total seconds include Blender startup, extraction, glTF Transform 4.5.1 optimization and validation. The final manifest check runs separately.

| Slice | Blender peak MiB | Blender seconds | Total seconds |
|---|---:|---:|---:|
| dongfanghong | 581.82 | 6.30 | 8.30 |
| yuelu_gate | 549.45 | 5.33 | 7.35 |
| south_landmarks | 752.63 | 7.99 | 10.35 |
| prop_bike | 355.55 | 2.72 | 4.22 |
| prop_bench | 277.93 | 2.49 | 3.84 |
| prop_stall | 289.09 | 2.47 | 3.89 |
| prop_planter | 277.66 | 2.43 | 3.83 |
| Serial total | — | 29.73 | 41.78 |

The importer never invoked the upstream full builder. Fonts used by these slices resolved to STKAITI.TTF, Noto Sans SC Medium (TrueType).otf, NotoSerifSC-VF.ttf and Blender’s built-in font. Optimizer image conversion succeeded without fallback.

## Ground and clearances

All campus chunks subtract the same source XYZ origin `[-549.25, 329, 0.11999999731779099]`. The centre of the plinth is occupied by the monument, so the square landing is 20.5 m east, facing west. The actual riverside 书院牌坊 is about 987 m east of the origin.

The table gives Three.js metre coordinates after Meshopt decoding. Ground Y comes from the centre ray. Feet Y includes 0.024 m of clearance. Spread is the elevation range across a 1.2 × 1.2 m footprint sampled on a 3 × 3 grid. Each point also passed a 2.45 m tall clearance box test against the visible meshes and every overlapping instance.

| Landmark ID | X | Ground Y | Feet Y | Z | Spread | Support |
|---|---:|---:|---:|---:|---:|---|
| dongfanghong_square | 20.5 | 0.000 | 0.024 | -0.5 | 0.000 | S_Square_1 |
| yuelu_gate | -187 | 3.508 | 3.532 | -85 | 0.016 | S_Paths_612_2 |
| school_arch | 975 | -15.538 | -15.514 | 53 | 0.091 | S_Paths_1211_2 |
| south_campus_lawn | 37 | -0.196 | -0.172 | 37 | 0.000 | S_Terrain_810 |
| grand_auditorium | -185 | 3.468 | 3.492 | -70 | 0.016 | S_Paths_611_2 |
| name_stone | 891 | -11.584 | -11.560 | 74 | 0.005 | S_Paths_1111_2 |
| zibei_pavilion | 83 | -0.969 | -0.945 | -15 | 0.040 | B_Zibei_2 |
| main_library | 46 | -0.041 | -0.017 | -29 | 0.019 | S_Paths_711_2 |
| red_hall | 15 | -0.017 | 0.007 | 37 | 0.000 | S_Square_1 |
| fulin_hall | 139 | -2.196 | -2.172 | 116 | 0.033 | S_Terrain_810 |

Target box centres use the highest footprint sample plus half the object height. The deepest variation is 0.160 m under the food cart on the riverbank.

| Target | Centre XYZ | Ground maximum Y | Spread |
|---|---|---:|---:|
| 广场纪念岗亭 | [25, 1.529, 11] | 0.029 | 0.023 |
| 湖大文化宣传墙 | [24, 1.279, -12] | 0.029 | 0.147 |
| 麓山夜摊美食车 | [974, -14.092, 46] | -15.352 | 0.160 |
| 旧实验副楼 | [902, -9.516, 87] | -11.816 | 0.035 |
| 书院前坪休憩亭 | [-186, 5.079, -100] | 3.329 | 0.046 |
| 单车停放棚 | [-179, 4.718, -77] | 3.418 | 0.068 |

## Verification results

- `npm ci`, `npm run typecheck`, `npm run build` and `npm test` exited 0. The production build transformed 32 modules. Vitest passed 18 tests in 3 files, including 13 world tests.
- `gltf-transform validate` found zero severity 0 or 1 issues across all seven files. The validator reports informational messages for unsupported extensions. `node scripts/blender/manifest.mjs` independently decoded the real files with Three.js and Meshopt, verified indices, bounds, budgets and placements, and matched the committed manifest.
- The integration test registered 304 unique static meshes comprising 482,557 triangles in Rapier 0.21.0. Downward rays matched the centre elevations. A capsule of radius 0.34 m and total height 1.76 m fit at all ten landings. The six target boxes passed clearance checks.
- `node scripts/blender/check_browser.mjs` passed. Chromium loaded the built app under `/hnu/` in the expected priority order. The isolated WebGL check decoded all 17 campus images, rendered every landmark and four props, and exercised all three quality settings and four lighting presets. On teardown, the world left zero children and restored the renderer’s initial memory counts. Disposing the renderer left zero tracked geometries and textures.
- Low quality at the square submitted 99 calls and 509,438 triangles at 1,200 × 690. The 390 × 844 portrait check submitted 83 calls and 408,138 triangles. The medium noon view submitted 205 calls and 1,202,623 triangles including shadows. These are headless Chromium draw counts. No physical-phone frame rate was measured.

## Captures

These are direct browser frames from the optional check. The prop image uses an isolated display stage. Source attribution applies to the images as well as the GLBs.

| Morning at the riverside arch | Sunset at 东方红广场 |
|---|---|
| ![Morning arch](evidence/school_arch_morning_high_0.14.jpg) | ![Plaza at sunset](evidence/dongfanghong_square_sunset_medium.jpg) |
| ![Yuelu Academy entrance](evidence/yuelu_gate.jpg) | ![Auditorium lattice windows](evidence/grand_auditorium.jpg) |
| ![University name stone](evidence/name_stone.jpg) | ![Evening lamps at the red hall](evidence/red_hall_night_medium.jpg) |

[View the four props](evidence/props.jpg) · [View the portrait check](evidence/portrait.jpg)
