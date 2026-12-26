import type { RoomStateSnapshot } from '../types/network'

export const MIGRATION_NOTICE = '原房主已离开，房主已自动移交给你，对局继续！'

/** Use UTF-16 code units, independent of the locale on each peer's device. */
export function electHost(
  current: string | null,
  localId: string,
  peers: Iterable<string>,
): string {
  if (current === localId) return localId
  let candidate = localId
  for (const id of peers) {
    if (id === current) return id
    if (id && id < candidate) candidate = id
  }
  return candidate
}

/** Only the elected successor publishes this revision. The input remains immutable. */
export function migrateHost(snapshot: RoomStateSnapshot, localId: string, peers: Iterable<string>) {
  const hostId = electHost(snapshot.hostId, localId, peers)
  const migrated = hostId !== snapshot.hostId
  return {
    hostId,
    migrated,
    snapshot: migrated ? { ...snapshot, hostId, revision: snapshot.revision + 1 } : snapshot,
  }
}
