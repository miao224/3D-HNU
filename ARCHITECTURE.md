# 3D-HNU · Integration guide

## V4 · Wave 6.1 ownership and contracts

This section governs Wave 6.1 and supersedes the V3 ownership, loading and
performance guidance below. Keep the existing factories, event bus, plain
Three.js, TypeScript and Vite. Run `npm ci` in each new worktree and run
`npm run typecheck`, `npm test` and `npm run build` before integration.

| Sole writer | Paths for Wave 6.1 | Responsibility |
| --- | --- | --- |
| `wt-v4-hd-campus-colliders` | `scripts/blender/**`, `public/assets/**` and the non-interior world files enumerated below | Own all exports, manifest generation and validation, outdoor visuals, accurate ground, exterior collision, fences, facilities, entrance cuts and signs, landmarks and chunk streaming. |
| `wt-v4-rich-interiors` | `src/world/Interior*.ts` and `src/world/interiors.test.ts` | Own the interior catalog, room design, furnishings, indoor collision, streaming, floor/room events and interior unit tests. |
| `wt-v4-physics-walkability-voidguard` | `src/physics/**`, `src/controls/**`, `src/core/**`, `src/avatar/**` | Own Rapier registration, movement, readiness checks, recovery, teleport validation, camera and avatar motion including skirt clearance. |
| `wt-v4-teleport-map-ui` | `src/ui/**`, `src/styles/**`, `src/gameplay/HideAndSeekMode.ts`, `src/gameplay/PropLayout.ts`, `src/network/**` | Own the categorized map, HUD, rescue toast and only the gameplay or network integration needed for these features. |

The world split is case-insensitive. Reserve every `src/world/Interior*` path
for rich interiors. The campus worktree owns all other `src/world/` files.

- Campus owns `AnimeAtmosphere.ts`, `CampusGround.ts`, `CampusLoader.ts`,
  `InstancedTrees.ts`, `LandmarkMarkers.ts`, `Sanctuaries.ts`, `Trees.ts`,
  `assets.test.ts`, `barriers.ts`, `colliders.ts`, `fallback.ts`, `index.ts`,
  `lampGlow.ts`, `manifest.ts`, `presentation.ts`, `sky.ts` and `world.test.ts`.
  New `CampusWorld.ts`, `CampusPresentation.ts`, `CampusChunks.ts` and
  `Landmarks.ts`, if introduced, also belong here.
- Interiors owns `InteriorCatalog.ts`, `InteriorGenerator.ts`, `InteriorMeshes.ts`,
  `InteriorFurnishings.ts`, `InteriorStreamer.ts`, `interiors.test.ts`, new
  `InteriorColliders.ts` and `Interior*.test.ts`. Campus alone updates the
  serialized interior data and the asset integration test.
- The coordinator retains everything else, including `src/types/**`,
  `src/main.ts`, `tests/**`, other gameplay files and tests, audio, root files,
  docs and build configuration. At `9e23fbc`, a case-insensitive check of all
  209 tracked paths assigned 59, 6, 37 and 43 files respectively to the four
  rows, with 64 retained by the coordinator and zero shared paths.

### Data exchanged at the boundaries

- `LandmarkSpec` aliases `LandmarkInfo`. Keep existing IDs and derive yaw with
  `atan2(x - lookAt.x, z - lookAt.z)` in radians. Supply 28–32 ground-tested
  destinations across `heritage`, `academic`, `sports-lake` and `campus-life`.
  `enterable` requires a matching `interiorId` and an unobstructed, unprotected
  entrance. `protected` always takes precedence. Missing metadata preserves V3
  behavior. Derive arena lists from usable positions inside each radius.
- Campus generates one `InteriorZoneSpec` per approved modern building. The
  manifest is authoritative. Each V4 zone names the single `chunkId` that owns
  its facade, even across seams. Pass the loaded chunk's validated zones in
  `scene.userData.interiorZones` before the existing `InteriorCatalog.inspect(scene)`
  call, including in the export verifier. Interiors consumes that array and
  retains its legacy catalog for older assets. An empty array means no zones.
  Keep `archetype` as the existing seeded prop pool. Use
  `designArchetype ?? archetype` for layout. Lecture and gymnasium use `academic`,
  canteen uses `cafe-club`, and library, lab and dorm retain their own pools.
  Keep the 6–18 validated prop anchors per zone available to all peers even
  when the local room is unloaded.
- Use the same `portal` in Blender, exterior collision and the interior plan.
  `position` equals `entrancePosition` at finished floor height, `width` equals
  `doorWidth`, and the outward normal is local +Z rotated by `entranceYaw`.
  Zone `width` and `depth` are local plan dimensions. The plan centre is the
  XZ midpoint of `bounds` at `bounds.min[1]`. Measure the door offset along
  local +X. Clip the oriented opening through every facade layer inside
  `cutoutBounds`. Target 3.6 × 3.2 m clear. Campus retains the exterior frame,
  mat and readable sign at 40 m even when the interior has streamed out.
  Interiors aligns the threshold, stairs, room floors and indoor side rails.
- Campus creates one `FenceSegmentSpec` per uninterrupted panel and builds
  the visible span and collision from the same endpoints. Split at gates,
  grade changes and turns. Preserve true heights and use 0.25–0.35 m full
  thickness for rails and wire mesh. Use oriented boxes for level spans and
  fitted prisms for slopes. `facilityColliders` contains only solid parts such
  as poles, posts or seats. Campus must validate and return both new manifest
  arrays in `src/world/manifest.ts`. The V3 parser drops unknown top-level fields.
  Include the chunk in each facility ID. Deliver boxes once via `getExtraSolidColliders`
  or `world:solid-added`, and meshes via the existing collider APIs. Core
  registers by stable ID and removes by the same ID. Never fill a gate,
  courtyard, goal mouth or court with a convex hull.
- Load the core plaza and confirm Rapier support before starting play. Stream
  the other three chunks in the background. `getChunkColliderReady` reports
  world delivery and `getGroundHeightAt(x, z, ceiling?)` samples exterior
  support, returning null when absent. Core verifies the actual registered
  floor, slope and capsule clearance before releasing gravity or accepting
  a spawn. Keep the last validated support until the destination is ready.
  Preserve legitimate negative elevations, upper floors and ghost flight.
- Interiors emits `world:interior-zone` on local building, one-based floor or
  room changes and null on exit or unload. UI displays `UIState.interiorZone`
  and listens for updates. Physics emits `physics:void-rescue` once after a
  successful recovery. UI announces it once. Both events stay local.

### Release constraints

Preserve close-up detail on every tier. Use 1°–2° planar dissolve on eligible
flat faces, preserve UV and material seams, sharp edges, windows, eaves and
inscriptions, and reject changed silhouettes or missing panels. Never use
global collapse or largest-face truncation to meet a size target. Use Meshopt,
1024 px WebP hero maps, material batching, instancing and distant LOD. Prefer
14–20 MB for the four visual and collision pairs, with a 24 MB ceiling.
Keep dedicated, watertight collision within 55,000 Rapier triangles including
active interiors. Target 15–20 draws for repeated outdoor facilities and trees,
at most 12 draws and 20,000 triangles per interior, at most two active interiors
and at most 220 total draws. Profile desktop at 60 FPS and reduce mobile DPR,
shadows and distant detail first. Verify door openings, seams, ramps, tracks,
gates and teleports with the shipped capsule. Test all skirted presets through
full movement and emote cycles, then check side and three-quarter views.

Keep every protected site and exclusion below intact. No cuts, replacement,
demolition or prop intrusion at protected buildings. Preserve the statue's
dignity, 16 m sanctuary and 55 m Dongfanghong BGM silence, first-visit 15 s
unskippable notice, lobby-only nickname editing, ghost isolation and the
multiplayer ban on manual restoration. Preserve MITNC-1.0 notices and exclusions.
Keep source models and video references read-only.

## V3 baseline and shared integration reference

The browser runs one Three.js scene, one WebGL 2 renderer and one animation loop.
The lobby becomes interactive after the three campus chunks, physics and player
systems are ready. The simulation starts when the player enters the campus.

## Working from main (V3 / Wave 5.1)

Use Node 24 and run `npm ci` in each new worktree. Use `npm run dev` locally.
Run `npm run typecheck`, `npm test` and `npm run build` before returning a branch.
Preview the generated `dist/` with `npm run preview`.

| Worktree | Owned paths | Required named factories & responsibilities |
| --- | --- | --- |
| `wt-v3-true-campus-blender` | `scripts/blender/**`, `public/assets/**`, `src/world/**` | `createWorldSystem(bus): IWorldSystem`. Full 4-chunk contiguous HNU South Campus extraction from DigitalHNU (including `A/B/C/D` districts, Stadium/Gym, full Yuelu Academy, Peach Lake, Engineering quadrangle), dedicated low-poly colliders (`< 45K` total Rapier tris), `public/assets/campus/minimap.webp` with exact 1:1 `mapBounds`, instanced real DigitalHNU trees (`setTreeVisible`, `restoreAllTreesVisual`), smooth fog-aligned culling with zero pop-in, and non-destructive interiors (never hide real DigitalHNU facades!). |
| `wt-v3-stability-physics-controls` | `src/physics/**`, `src/controls/**`, `src/avatar/**`, `src/core/**` | `createPhysicsWorld(bus): IPhysicsWorld`, `createAvatarSystem(bus): IAvatarSystem`, `createControls(bus): IControls`, `Engine`, `App`. `webglcontextlost`/`restored` recovery, DPR/VRAM safety caps, collider/trimesh allocation cleanup, `world:ready` forwarding of `minimap`/`hideSeekArenas`, smooth camera/teleport heading sync, and zero memory leaks. |
| `wt-v3-gameplay-hideseek-demolition` | `src/gameplay/**`, `src/audio/**` | `createGameplaySystem(bus): IGameplaySystem`, `createSoundEngine(bus): ISoundEngine`. Instanced real-tree demolition using `world.setTreeVisible`/`restoreAllTreesVisual` + pooled falling animation, VFX geometry/material pooling, Hide-and-Seek compact arena zones (`core-academic`, `yuelu-hall`, `full-campus`) with generous default timing (`90s` hiding / `10min` seeking; `6m / 10m / 15m` presets), and full protection enforcement. |
| `wt-v3-ui-map-polish` | `src/ui/**`, `src/styles/**`, `src/network/**` | `createNetworkManager(bus, transport?: ITransport): INetworkManager`, `createUI(bus): IUI`. 1:1 orthographic `minimap.webp` teleport map with accurate player arrow and real pin coordinates (no displaced pins), Hide-and-Seek arena & duration selector, protocol validation for `arenaId`/`set-arena`, lobby-only nickname lock, and 15s unskippable first-visit solemn notice preserved. |

The coordinator owns `src/types/**`, `src/main.ts`, `index.html`, root package/build
files, `tests/**` and root documentation. The four Wave 5.1 workers must stay
strictly inside the owned paths in the table above. Keep feature tests beside
their implementation (`*.test.ts`) and do not edit another worker's directory
or shared contracts while Wave 5.1 is in progress.

### Mandatory Protection & Integrity Rules (Invariants)
- **Protected landmarks & heritage sanctuaries** (zero demolition, zero interior replacement, zero prop/debris intrusion): Chairman Mao's statue & 16m sanctuary at Dongfanghong Square, Yuelu Mountain & Aiwanting, Red Hall (校一办公楼), Grand Auditorium (大礼堂), Yuelu Academy (岳麓书院), Zibei Pavilion (自卑亭), Old Library Ruins & Special Collections (老图书馆遗址与特藏分馆), Riverside Arch / Name Stone, and early HNU heritage buildings (七舍, 一舍, 二院, 肖劲光故居, 胜利斋).
- **First-visit solemn notice**: 15-second unskippable notice on first visit remains strictly enforced.
- **Identity & multiplayer rules**: Lobby-only nicknames (locked once entering campus/room); multiplayer mode forbids manual campus restore (automatic restore on new round/brawl only).
- **Performance & stability budgets**: `< 45K` total Rapier static collider triangles, `< 450K` visible scene triangles, `< 180` draw calls, `<= 20 MB` total compressed campus GLBs, zero WebGL OOM crashes on 16 GB PC and mobile browsers.

Every factory takes an `IEventBus` and returns a synchronous object. Keep the
export names and interfaces intact. Use type-only imports from `src/types` for
other features. The shared composition root in [App.ts](src/core/App.ts) is
responsible for importing concrete feature factories and passing dependencies.

## Contract index

| File | Shared exports |
| --- | --- |
| [world.ts](src/types/world.ts) | `Vec3`, `TimeOfDay`, `QualityTier`, `SurfaceMaterial`, `InteriorArchetype`, `HideSeekArenaId`, `MapBounds`, `MinimapConfig`, `TreePrototypeSpec`, `HideSeekArenaSpec`, `LandmarkId`, `LandmarkInfo`, `CampusChunkManifest`, `CampusChunkEntry`, `DestructibleTargetSpec`, `DestructibleTreeSpec`, `InteriorZoneSpec`, `PropCatalogItem`, `LoadProgress`, `IWorldSystem` |
| [physics.ts](src/types/physics.ts) | `MoveInput`, `PlayerPhysicsState`, `RaycastHit`, `DebrisSpawnConfig`, `IPhysicsWorld` |
| [avatar.ts](src/types/avatar.ts) | `AvatarPresetId`, `CameraMode`, `EmoteId`, `LifeState`, `SpeechBubbleData`, `AvatarPoseState`, `PlayerProfile`, `IAvatarSystem` |
| [controls.ts](src/types/controls.ts) | `ControlFrame`, `IControls` |
| [gameplay.ts](src/types/gameplay.ts) | `GameModeId`, `WeaponId`, `DemolitionEvent`, `BuildingDamageState`, `HideSeekPhase`, `HideSeekRole`, `HideSeekState`, `PlayerCombatState`, `DemolitionMatchPhase`, `DemolitionMatchState`, `RevivePromptState`, `GameplayAction`, `GameplayState`, `GameplayContext`, `IGameplaySystem`, `SoundId`, `ISoundEngine` |
| [network.ts](src/types/network.ts) | `ConnectionStatus`, `RemotePlayerState`, `ChatMessage`, `RoomStateSnapshot`, `NetworkSession`, `RoomAction`, `NetworkMessage`, `TransportHandlers`, `ITransport`, `INetworkManager` |
| [ui.ts](src/types/ui.ts) | `UISettings`, `UIState`, `ToastMessage`, `IUI` |
| [events.ts](src/types/events.ts) | `AppEventMap`, `IEventBus`, `EventHandler`, `EventArgs`, `Unsubscribe` |

[EventBus.ts](src/core/EventBus.ts) exports `EventBus`, which defaults to
`AppEventMap`. [QualityConfig.ts](src/core/QualityConfig.ts) exports
`QualityConfig`, `DeviceHints`, `QUALITY_CONFIG` and `detectQuality`.
[Engine.ts](src/core/Engine.ts) exports `Engine` and `FrameUpdate`.
[App.ts](src/core/App.ts) exports `bootstrap(canvas, root)`.

## Data and lifecycle

- Use right-handed world coordinates in metres, +Y up, yaw zero facing −Z,
  positive yaw turning left and positive pitch looking up. Angles use radians.
  Player positions are at the feet. Boxes use their centre and full dimensions
  except for `registerStaticBox`, which accepts half extents. Frame deltas and
  countdowns use seconds. Network timestamps use Unix milliseconds.
- `#game-canvas` and `#ui-root` are siblings under `#app`. UI mounts before
  asynchronous loading, so `network.getSession()` and `gameplay.getState()`
  must return solo defaults before initialization. Wait for `app:ready` before
  sending user commands. Loading progress ranges from zero to one.
- Physics, offline networking, world and avatar initialize concurrently.
  The world loads its initial chunks, then core registers each static collider by
  its unique mesh name. Gameplay owns destructible colliders and debris visuals.
  Use `world:collider-added` and `world:collider-removed` for later streaming.
- Core initializes controls and the local preset before gameplay. `world:ready`
  publishes landmarks and props. Spawn at `dongfanghong_square` when present.
  [Placement.ts](src/core/Placement.ts) separates arriving guests and finds
  a clear initial view of nearby targets on entering demolition.
  `world:teleport` accepts any manifest landmark ID.
- Each frame runs network maintenance, controls sampling, player movement,
  camera and avatar updates, gameplay, one physics step, world and audio updates,
  pose submission and rendering. The engine caps frame delta at 50 ms and resets
  its clock on visibility changes. The connected room uses a monotonic round
  clock and keeps counting while the host tab is hidden. Keep render loops and global listeners out of
  feature updates. Dispose listeners, timers and resources owned by each module,
  even after partial initialization.

## Event routing and authority

`bus.on` and `bus.once` return unsubscribe functions. Dispatch is synchronous.
Use the [event map](src/types/events.ts) for exact payloads. The following table
distinguishes existing core wiring from work that belongs to features.

| Source | Route |
| --- | --- |
| UI or controls | Core handles `ui:settings`, `ui:nickname`, `controls:enabled`, `controls:toggle-camera`, `avatar:select`, `avatar:load-vrm`, `avatar:emote`, `avatar:morph`, `world:teleport` and `audio:play`. |
| Touch UI | Controls consumes `controls:move`, `controls:look`, `controls:jump` and `controls:sprint`. Keyboard and touch share the same sampled frame. |
| Controls or UI | Gameplay consumes `controls:primary`, `controls:secondary`, `controls:interact` and `gameplay:weapon`. Send resolved requests via `room:action`. UI handles its menu, chat and toast events. |
| Room or chat UI | Core forwards `room:create`, `room:join`, `room:leave` and `chat:send`. Network emits `network:session`, `network:players`, `network:peer-left` and `chat:message`. |
| Solo or host | Core applies `room:action` locally. A guest sends it to the host. Network authenticates the sender, validates input and emits `network:action` only to the authority. The host resolves hits and mode changes. |
| Gameplay | Emit `gameplay:state` after state changes and `gameplay:demolition` once per explosion. Core forwards these to the connected host's manager for replication. |
| Replica | Network emits validated `network:snapshot` and `network:demolition`. Core applies snapshots for state and separate deduplicated events for effects. Avoid echoing received effects. |

Solo play has `isHost: true` and `status: 'offline'`. The network manager owns
pose throttling, identity, cached snapshots, host election and monotonically
increasing revisions. Accept snapshots from the elected host only. Use
`@trystero-p2p/mqtt` for the [Trystero MQTT adapter](https://github.com/dmotz/trystero/blob/main/docs/api.md)
with WSS signaling and WebRTC/STUN. Preserve `ITransport` for future adapters.
Keep chat as text and user-supplied VRM files local.

## Assets and static deployment

Publish the manifest at `public/assets/campus/manifest.json`. Load it through
`import.meta.env.BASE_URL + 'assets/campus/manifest.json'` and resolve chunk URLs
against the fetched manifest URL. Vite uses `base: './'` so a nested site path
works. Keep shaders, loaders and decoders compatible with static hosting.
Import Rapier and VRM lazily where practical. Await `RAPIER.init()` before
creating any bodies. The compat package embeds WASM. Git tracks optimized GLB
and JSON assets and ignores Blender source, backups and caches.
Review [NOTICE.md](NOTICE.md) when introducing source assets.
