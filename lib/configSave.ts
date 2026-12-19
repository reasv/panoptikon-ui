// PUT /api/jobs/config stores the whole config it is given. Every config
// save on the page goes through one queue, and each reads the config only
// after the previous save has settled, so none writes back a stale copy.
let queue: Promise<unknown> = Promise.resolve()
// Saves queued or running. Counted from the call, so a launch in the same
// event as an edit already sees it.
let pending = 0
const listeners = new Set<() => void>()
const changed = () => listeners.forEach((listener) => listener())
export const configSavesPending = () => pending
export function subscribeConfigSaves(listener: () => void) {
    listeners.add(listener)
    return () => { listeners.delete(listener) }
}
export function serializeConfigSave<T>(save: () => Promise<T>): Promise<T> {
    pending++
    changed()
    const next = queue.then(save, save)
    // Registered before the caller's own await, so the count is down
    // by the time the caller resumes.
    const done = () => { pending--; changed() }
    queue = next.then(done, done)
    return next
}

/**
 * Whether a job started now would run with the settings on screen: no save
 * is queued or running, and the shown config is the stored one, read without
 * error and not being read again. A save invalidates the config it wrote, so
 * until that refetch lands the screen may still show an edit the server
 * refused, or a draft it has not stored yet. `state` is the TanStack query
 * state of the selected database's config; none means it was never read.
 * `saves` is `configSavesPending()`, passed in rather than read here: the
 * React Compiler caches this call on its arguments only.
 */
export function configSettled(state: { status: string, fetchStatus: string } | undefined, saves: number) {
    return saves === 0 && state?.status === "success" && state.fetchStatus === "idle"
}

export type ConfigSaveResult = "saved" | "read-failed" | "write-failed"

/**
 * Read, change and write one database's config, queued behind every other
 * config save. `read` and `write` must be bound to the database the edit was
 * made in, not to whichever one is selected when the queued save runs. A
 * failed read writes nothing. Never rejects.
 */
export function saveConfig<C>(
    read: () => Promise<C>,
    modify: (config: C) => C,
    write: (config: C) => Promise<unknown>,
): Promise<ConfigSaveResult> {
    return serializeConfigSave(async (): Promise<ConfigSaveResult> => {
        let current: C
        try {
            current = await read()
        } catch {
            return "read-failed"
        }
        try {
            await write(modify(current))
            return "saved"
        } catch {
            return "write-failed"
        }
    })
}
