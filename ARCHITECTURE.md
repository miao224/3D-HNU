# 3D-HNU · Integration guide

The browser runs one Three.js scene, one WebGL 2 renderer and one animation loop.
The lobby becomes interactive after the three campus chunks, physics and player
systems are ready. The simulation starts when the player enters the campus.

## Working from main

Use Node 24 and run `npm ci` in each new worktree. Use `npm run dev` locally.
Run `npm run typecheck`, `npm test` and `npm run build` before returning a branch.
Preview the generated `dist/` with `npm run preview`.

| Worktree | Owned paths | Required named factories in the corresponding index.ts |
| --- | --- | --- |
| `wt-v2-interiors-world` | `src/world/**`, `public/assets/campus/manifest.json` | `createWorldSystem(bus): IWorldSystem`. Every non-protected modern campus building across all extracted chunks gets an enterable, AI-designed multi-floor interior with stairs, doors and Hide-and-Seek props. Exclude Mao's statue, Yuelu Mountain, Red Hall, Grand Auditorium, Yuelu Academy, Old Library/Special Collections, Zibei Pavilion and every protected early HNU heritage building. |
| `wt-v2-physics-controls-avatar` | `src/physics/**`, `src/controls/**`, `src/avatar/**` | `createPhysicsWorld(bus): IPhysicsWorld`, `createAvatarSystem(bus): IAvatarSystem`, `createControls(bus): IControls` |
| `wt-v2-demolition-pvp-audio` | `src/gameplay/**`, `src/audio/**` | `createGameplaySystem(bus): IGameplaySystem`, `createSoundEngine(bus): ISoundEngine` |
| `wt-v2-network-ui` | `src/network/**`, `src/ui/**`, `src/styles/**` | `createNetworkManager(bus, transport?: ITransport): INetworkManager`, `createUI(bus): IUI` |

The coordinator owns `src/types/**`, `src/core/**`, `src/main.ts`, `index.html`,
the root package and build files, `tests/**` and root documentation. The four
Wave 3.1 workers must stay strictly inside the owned paths in the table above.
Keep feature tests beside their implementation (`*.test.ts`) and coordinate
shared contract changes before splitting work across worktrees. A worker must
not edit another worker's directory or shared contracts while Wave 3.1 is in
progress.

Every factory takes an `IEventBus` and returns a synchronous object. Keep the
export names and interfaces intact. Use type-only imports from `src/types` for
other features. The shared composition root in [App.ts](src/core/App.ts) is
responsible for importing concrete feature factories and passing dependencies.

## Contract index

| File | Shared exports |
| --- | --- |
| [world.ts](src/types/world.ts) | `Vec3`, `TimeOfDay`, `QualityTier`, `SurfaceMaterial`, `InteriorArchetype`, `LandmarkId`, `LandmarkInfo`, `CampusChunkManifest`, `CampusChunkEntry`, `DestructibleTargetSpec`, `DestructibleTreeSpec`, `InteriorZoneSpec`, `PropCatalogItem`, `LoadProgress`, `IWorldSystem` |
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
