// lib/configSave.ts: every config save on the page (group controls, Add to
// Cron Schedule, and useSystemConfig's folder, cron and scan settings) runs
// read-modify-write through one queue, bound to the database it was made in.
//
// Each "control" check replays the logic the 603b636 UI used and must show
// the failure the new code removes.
import { saveConfig, serializeConfigSave } from "../lib/configSave.ts"
import { jobDefaults, scheduledJobs, updatedGroupSettings } from "../lib/jobSettings.ts"
import { createChecker } from "./harness.mjs"

const { check, finish } = createChecker()
const tick = (ms) => new Promise((r) => setTimeout(r, ms))

// The config endpoint per database: GET returns a copy, PUT replaces it whole.
function server(initial = {}) {
    const stored = new Map(Object.entries(initial))
    const empty = () => ({ job_settings: [], cron_jobs: [], included_folders: [] })
    let failReads = 0
    return {
        get: async (db, ms = 0) => {
            await tick(ms)
            if (failReads > 0) { failReads--; throw new Error("GET failed") }
            return structuredClone(stored.get(db) ?? empty())
        },
        put: async (db, body, ms = 0) => { await tick(ms); stored.set(db, structuredClone(body)) },
        read: (db) => stored.get(db) ?? empty(),
        failNextReads: (n) => { failReads = n },
    }
}
const threshold = (change) => (c) => ({ ...c, job_settings: updatedGroupSettings(c.job_settings, "clip", change) })
const group = (api, db = "a") => jobDefaults(api.read(db).job_settings, "clip")
// One save as the new code makes it, with read and write bound to `db`.
const save = (api, db, modify, getMs = 0, putMs = 0) =>
    saveConfig(() => api.get(db, getMs), modify, (body) => api.put(db, body, putMs))

// A TanStack query observer as the 603b636 code used it: refetch() follows
// the CURRENT selection, and on failure resolves the previous data with
// isError instead of throwing.
function observer(api, selection) {
    let data
    return {
        refetch: async () => {
            try {
                data = await api.get(selection.db)
                return { data, isError: false }
            } catch {
                return { data, isError: true }
            }
        },
    }
}
// 603b636 lib/useSystemConfig.ts changeConfig, transcribed.
const oldChangeConfig = (api, query, dbs, modify) => async () => {
    const latest = await query.refetch()
    if (latest.data) await api.put(dbs, modify(latest.data))
}

{
    const api = server()
    await Promise.all([
        (async () => { const c = await api.get("a"); await tick(20); await api.put("a", threshold({ default_threshold: 0.4 })(c)) })(),
        (async () => { await tick(5); const c = await api.get("a"); await api.put("a", threshold({ default_batch_size: 8 })(c)) })(),
    ])
    const r = group(api)
    check("control: overlapping unqueued saves lose one change", !(r.default_threshold === 0.4 && r.default_batch_size === 8), JSON.stringify(r))
}
{
    const api = server()
    const results = await Promise.all([
        save(api, "a", threshold({ default_threshold: 0.4 }), 0, 20),
        save(api, "a", threshold({ default_batch_size: 8 }), 5, 0),
    ])
    const r = group(api)
    check("queued saves keep both changes", r.default_threshold === 0.4 && r.default_batch_size === 8, JSON.stringify(r))
    check("and both report saved", results.every((x) => x === "saved"), results.join())
}
{
    // A group cap, a cron schedule and a folder edit from three components at once.
    const api = server()
    const g = { group_name: "clip" }
    await Promise.all([
        save(api, "a", threshold({ default_batch_size: 6 }), 10, 10),
        save(api, "a", (c) => ({ ...c, cron_jobs: scheduledJobs(c, g, ["clip/a"]) }), 0, 15),
        save(api, "a", (c) => ({ ...c, included_folders: ["/media"] }), 5, 0),
    ])
    const c = api.read("a")
    check("group cap, cron and folder saves all land", group(api).default_batch_size === 6
        && c.cron_jobs.length === 1 && c.included_folders[0] === "/media", JSON.stringify(c))
    // The schedule ran after the cap was saved, so it snapshots it.
    check("the schedule snapshots the cap saved just before it", c.cron_jobs[0].batch_size === 6)
}
{
    // Fast DB switch: the save was made on A, the user selects B before it runs.
    const make = () => server({ a: { job_settings: [], included_folders: ["/a"] }, b: { job_settings: [], included_folders: ["/b"] } })
    const old = make()
    const selection = { db: "a" }
    const query = observer(old, selection)
    const pending = serializeConfigSave(async () => tick(10))
    const queued = serializeConfigSave(oldChangeConfig(old, query, "a", threshold({ default_threshold: 0.3 })))
    selection.db = "b"
    await Promise.all([pending, queued])
    check("control: a queued refetch writes B's config into A", old.read("a").included_folders[0] === "/b", JSON.stringify(old.read("a")))

    const api = make()
    const blocker = serializeConfigSave(async () => tick(10))
    const result = save(api, "a", threshold({ default_threshold: 0.3 }))
    await Promise.all([blocker, result])
    check("a queued save reads and writes the database it was made in",
        api.read("a").included_folders[0] === "/a" && group(api, "a").default_threshold === 0.3
        && api.read("b").job_settings.length === 0, JSON.stringify([api.read("a"), api.read("b")]))
}
{
    // A failed refetch: the old code PUT the previous cached copy and so
    // reverted a change another tab or component had saved since.
    const old = server()
    const query = observer(old, { db: "a" })
    await query.refetch()
    await old.put("a", threshold({ default_batch_size: 8 })(old.read("a")))
    old.failNextReads(1)
    await oldChangeConfig(old, query, "a", (c) => ({ ...c, included_folders: ["/x"] }))()
    check("control: a failed refetch writes stale data back", group(old).default_batch_size !== 8)

    const api = server()
    await api.put("a", threshold({ default_batch_size: 8 })(api.read("a")))
    api.failNextReads(1)
    const result = await save(api, "a", (c) => ({ ...c, included_folders: ["/x"] }))
    check("a failed read writes nothing", result === "read-failed" && group(api).default_batch_size === 8
        && api.read("a").included_folders.length === 0, result)
}
{
    const api = server()
    const failedWrite = saveConfig(() => api.get("a"), (c) => c, async () => { throw new Error("400") })
    const failedModify = saveConfig(() => api.get("a"), () => { throw new Error("bad") }, (b) => api.put("a", b))
    const later = save(api, "a", threshold({ default_batch_size: 4 }))
    check("a rejected PUT resolves write-failed", await failedWrite === "write-failed")
    check("a throwing change resolves write-failed", await failedModify === "write-failed")
    check("and neither blocks the next save", await later === "saved" && group(api).default_batch_size === 4)
}
{
    const failed = serializeConfigSave(async () => { throw new Error("refused") })
    const next = serializeConfigSave(async () => "ran")
    check("serializeConfigSave passes a rejection to its caller", await failed.then(() => false, () => true))
    check("and runs the next save", await next === "ran")
}
// A save that never rejects leaves nothing for unhandledrejection to see.
{
    let unhandled = 0
    const onUnhandled = () => { unhandled++ }
    process.on("unhandledRejection", onUnhandled)
    const api = server()
    api.failNextReads(1)
    void save(api, "a", (c) => c)
    void saveConfig(() => api.get("a"), (c) => c, async () => { throw new Error("500") })
    await tick(20)
    process.off("unhandledRejection", onUnhandled)
    check("fire-and-forget saves leave no unhandled rejection", unhandled === 0, String(unhandled))
}
finish()
