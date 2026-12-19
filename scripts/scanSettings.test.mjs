// Scan page settings against stale screens: the launch gate (configSettled),
// what a database switch shows (real TanStack query-core), row positions the
// server patches by, inherited cap labels, and edits that must apply to the
// stored config when their queued save runs.
//
// Each "control" replays the code before this change and must show the
// failure the new code removes.
import { QueryClient, QueryObserver, keepPreviousData } from "@tanstack/query-core"
import { configSavesPending, configSettled, saveConfig, subscribeConfigSaves } from "../lib/configSave.ts"
import { jobDefaults, modelCaps, scheduledBatchSize, scheduledJobs, updatedGroupSettings } from "../lib/jobSettings.ts"
import { effectiveQuantsConfig, withDefaultProfile, withoutProfile, withProfile } from "../lib/vectorQuants.ts"
import { effectiveThumbnailFormats, mergeThumbnailFormats, toggledThumbnailFormats } from "../lib/thumbnailFormats.ts"
import { createChecker } from "./harness.mjs"

const { check, finish } = createChecker()
const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms))
const gate = () => { let open; const shut = new Promise((r) => { open = r }); return { shut, open } }

// One gateway: a config per database, GET and PUT optionally held. A GET
// takes a few ms, like a real request, so a reread is observable.
function server(initial) {
    const stored = new Map(Object.entries(initial))
    let holdGet = null, holdPut = null, failPut = false, failGet = false
    return {
        get: async (db) => {
            await tick(3)
            if (holdGet?.db === db) await holdGet.gate.shut
            if (failGet) throw new Error("GET 500")
            return structuredClone(stored.get(db))
        },
        put: async (db, body) => {
            if (holdPut) await holdPut.shut
            if (failPut) throw new Error("PUT 500")
            stored.set(db, structuredClone(body))
        },
        read: (db) => stored.get(db),
        holdGet: (db) => { holdGet = { db, gate: gate() }; return holdGet.gate },
        holdPut: () => { holdPut = gate(); return holdPut },
        release: () => { holdGet?.gate.open(); holdPut?.open(); holdGet = null; holdPut = null },
        failPuts: (on) => { failPut = on },
        failGets: (on) => { failGet = on },
    }
}
const key = (db) => ["get", "/api/jobs/config", { params: { query: { index_db: db, user_data_db: null } } }]
const groupRow = (c) => c.job_settings.find((r) => r.group_name === "tags" && r.inference_id == null)
const cap = (c) => groupRow(c)?.default_batch_size
// A save as useSystemConfig/ModelConfig make it: bound to its database, and
// its write invalidates that database's config the way onSettled does.
function save(client, api, db, modify) {
    return saveConfig(() => api.get(db), modify, async (body) => {
        try { await api.put(db, body) } finally { client.invalidateQueries({ queryKey: key(db) }) }
    })
}
const setCap = (n) => (c) => ({ ...c, job_settings: updatedGroupSettings(c.job_settings, "tags", { default_batch_size: n }) })
const settledFor = (client, db) => configSettled(client.getQueryState(key(db)), configSavesPending())
// A launch reads the stored config at the moment it starts (resolve_job_defaults).
const launch = (api, db) => cap(api.read(db))

function observe(client, api, db, options = {}) {
    const observer = new QueryObserver(client, { queryKey: key(db), queryFn: () => api.get(db), retry: false, ...options })
    const results = []
    const unsubscribe = observer.subscribe((r) => results.push(r))
    return { observer, results, last: () => observer.getCurrentResult(), unsubscribe }
}
const until = async (test, ms = 1000) => {
    const end = Date.now() + ms
    while (!test()) { if (Date.now() > end) return false; await tick(2) }
    return true
}

// --- the launch gate while a lowered cap is saving ---
{
    const api = server({ a: { job_settings: [{ group_name: "tags", default_batch_size: 8 }], cron_schedule: "0 3 * * *" } })
    const client = new QueryClient()
    const view = observe(client, api, "a")
    await until(() => view.last().isSuccess)
    check("a read config with no save pending is settled", settledFor(client, "a"))

    let notified = 0
    const off = subscribeConfigSaves(() => notified++)
    const put = api.holdPut()
    const saving = save(client, api, "a", setCap(1))
    check("a save counts as pending from the call, before any await", configSavesPending() === 1 && notified === 1)
    await tick(5)
    // The UI shows 1 (the draft); the server still stores 8.
    check("control: an ungated launch during the held PUT runs with 8, not the 1 shown", launch(api, "a") === 8)
    check("the gate refuses a launch while the PUT is held", !settledFor(client, "a"))
    put.open()
    let atResume
    await saving.then(() => { atResume = { pending: configSavesPending(), settled: settledFor(client, "a") } })
    check("when the save resolves, nothing is pending and the gate still waits for the reread",
        atResume.pending === 0 && !atResume.settled, JSON.stringify(atResume))
    await until(() => view.last().fetchStatus === "idle")
    check("after the reread the gate opens on the stored 1", settledFor(client, "a") && cap(view.last().data) === 1 && launch(api, "a") === 1)
    off()

    // A refused save: the gate waits for the reread, which shows 1 again.
    api.failPuts(true)
    const failed = await save(client, api, "a", setCap(4))
    check("a failed PUT reports write-failed and stores nothing", failed === "write-failed" && cap(api.read("a")) === 1)
    check("and the gate waits for the reread before any launch", !settledFor(client, "a"))
    await until(() => view.last().fetchStatus === "idle")
    check("then opens with the stored value on screen", settledFor(client, "a") && cap(view.last().data) === 1)
    api.failPuts(false)

    // A failed reread keeps the previous data on screen with an error status.
    api.failGets(true)
    await client.invalidateQueries({ queryKey: key("a") })
    check("a config whose reread failed keeps old data but stays gated", view.last().data !== undefined && !settledFor(client, "a"))
    api.failGets(false)
    await client.invalidateQueries({ queryKey: key("a") })
    check("and opens once a reread succeeds", settledFor(client, "a"))
    view.unsubscribe()
    client.clear()
}

// --- database switch: what the screen shows while B is read ---
{
    const make = () => server({
        a: { job_settings: [{ group_name: "tags", default_batch_size: 8 }], cron_schedule: "0 3 * * *" },
        b: { job_settings: [{ group_name: "tags", default_batch_size: 2 }], cron_schedule: "0 5 * * *" },
    })
    {
        // Control: the old query options, one observer following the selection.
        const api = make(), client = new QueryClient()
        const view = observe(client, api, "a", { placeholderData: keepPreviousData })
        await until(() => view.last().isSuccess)
        const held = api.holdGet("b")
        view.observer.setOptions({ queryKey: key("b"), queryFn: () => api.get("b"), retry: false, placeholderData: keepPreviousData })
        const shown = view.last()
        check("control: keepPreviousData shows A's cron as B's while B is read",
            shown.isPlaceholderData && shown.data.cron_schedule === "0 3 * * *", JSON.stringify(shown.data))
        // The old Save Cron String wrote what was shown into B.
        const saving = save(client, api, "b", (c) => ({ ...c, cron_schedule: shown.data.cron_schedule }))
        held.open()
        await saving
        check("control: so a save from that screen overwrote B's schedule", api.read("b").cron_schedule === "0 3 * * *")
        view.unsubscribe(); client.clear(); api.release()
    }
    {
        const api = make(), client = new QueryClient()
        const view = observe(client, api, "a")
        await until(() => view.last().isSuccess)
        const held = api.holdGet("b")
        view.observer.setOptions({ queryKey: key("b"), queryFn: () => api.get("b"), retry: false })
        check("without placeholderData B shows nothing until read", view.last().data === undefined && view.last().isPending)
        check("and launches are gated", !settledFor(client, "b"))
        held.open()
        await until(() => view.last().isSuccess)
        check("then B shows its own cron and cap", view.last().data.cron_schedule === "0 5 * * *" && cap(view.last().data) === 2)
        check("and the gate opens", settledFor(client, "b"))
        view.unsubscribe(); client.clear()
    }
    {
        // The remount (ScanInternal keys the forms by database) starts a new
        // observer, which has no previous data to keep even with keepPreviousData.
        const api = make(), client = new QueryClient()
        const first = observe(client, api, "a", { placeholderData: keepPreviousData })
        await until(() => first.last().isSuccess)
        first.unsubscribe()
        const held = api.holdGet("b")
        const second = observe(client, api, "b", { placeholderData: keepPreviousData })
        check("a remounted observer shows no other database's data", second.last().data === undefined)
        held.open()
        await until(() => second.last().isSuccess)
        second.unsubscribe(); client.clear()
    }
    {
        // A save held on A while the user moves to B: it lands in A, B is untouched,
        // and B's launch waits for it.
        const api = make(), client = new QueryClient()
        const b = observe(client, api, "b")
        await until(() => b.last().isSuccess)
        const put = api.holdPut()
        const saving = save(client, api, "a", setCap(1))
        await tick(5)
        check("B's launch waits for A's pending save", !settledFor(client, "b"))
        put.open()
        await saving
        await until(() => settledFor(client, "b"))
        check("A stores 1, B keeps 2, and B's screen shows 2", cap(api.read("a")) === 1 && cap(api.read("b")) === 2 && cap(b.last().data) === 2)
        b.unsubscribe(); client.clear()
    }
}

// --- row positions: the server patches TOML arrays by index ---
{
    const rows = [
        { group_name: "tags", default_batch_size: 8, default_threshold: 0.4 },
        { group_name: "tags", inference_id: "tags/stub-flaky", default_batch_size: 6 },
    ]
    const oldUpdated = (settings, group, change) => [
        ...settings.filter((row) => row.group_name !== group || row.inference_id != null),
        { ...jobDefaults(settings, group), ...change },
    ]
    check("control: the old edit moved the group row behind the model row", oldUpdated(rows, "tags", { default_threshold: 0.41 })[0].inference_id === "tags/stub-flaky")
    const edited = updatedGroupSettings(rows, "tags", { default_threshold: 0.41 })
    check("a threshold edit keeps the group row first and the model row second",
        edited.length === 2 && edited[0].inference_id == null && edited[0].default_threshold === 0.41 && edited[0].default_batch_size === 8
        && edited[1] === rows[1], JSON.stringify(edited))
    // Unknown keys (custom_owner) ride on the JSON rows only as far as the
    // server's TOML patch keeps rows at their index: every row must stay.
    const dupes = [
        { group_name: "tags", default_batch_size: 8, custom_owner: "groupA" },
        { group_name: "tags", default_threshold: 0.4, custom_owner: "groupB" },
        { group_name: "tags", inference_id: "tags/stub-flaky", default_batch_size: 6, custom_owner: "model" },
    ]
    const owners = (rows) => rows.map((r) => `${r.custom_owner}:${r.inference_id ?? "group"}`).join()
    check("control: the earlier fix merged duplicate group rows, shifting groupB onto the model row",
        oldUpdated(dupes, "tags", { default_threshold: 0.41 }).length === 2)
    const thr = updatedGroupSettings(dupes, "tags", { default_threshold: 0.41 })
    check("a threshold edit with duplicate group rows keeps every row and its keys in place",
        owners(thr) === owners(dupes) && thr[0] === dupes[0] && thr[2] === dupes[2] && thr[1].default_threshold === 0.41, JSON.stringify(thr))
    check("and resolves as the server does", jobDefaults(thr, "tags").default_threshold === 0.41 && jobDefaults(thr, "tags").default_batch_size === 8
        && jobDefaults(thr, "tags", "tags/stub-flaky").default_batch_size === 6)
    const raised = updatedGroupSettings(dupes, "tags", { default_batch_size: 16 })
    check("a new cap goes on the last group row and wins", owners(raised) === owners(dupes) && raised[0] === dupes[0]
        && raised[1].default_batch_size === 16 && jobDefaults(raised, "tags").default_batch_size === 16, JSON.stringify(raised))
    const auto = updatedGroupSettings(dupes, "tags", { default_batch_size: null })
    check("Auto clears the cap on every group row and keeps the rest", owners(auto) === owners(dupes)
        && auto[0].default_batch_size === null && auto[1].default_threshold === 0.4 && auto[2] === dupes[2]
        && jobDefaults(auto, "tags").default_batch_size === null, JSON.stringify(auto))
    check("a group with no row gets one at the end", updatedGroupSettings([rows[1]], "clip", { default_threshold: 0.2 })[1].group_name === "clip")

    const cron = [
        { inference_id: "tags/stub-flaky", batch_size: 1, custom_owner: "jobA" },
        { inference_id: "tags/stub-flaky", batch_size: 1, custom_owner: "jobB" },
        { inference_id: "tags/stub-loadfail", batch_size: 6, custom_owner: "other" },
    ]
    const jobs = scheduledJobs({ job_settings: rows, cron_jobs: cron }, { group_name: "tags" }, ["tags/stub-flaky", "tags/new"])
    check("rescheduling updates every matching job in place, keeps the others and their keys, appends a new one",
        jobs.map((j) => `${j.custom_owner}:${j.inference_id}:${j.batch_size}`).join()
            === "jobA:tags/stub-flaky:6,jobB:tags/stub-flaky:6,other:tags/stub-loadfail:6,undefined:tags/new:8"
        && jobs[2] === cron[2], JSON.stringify(jobs))
}

// --- scheduled cap labels, in the server's lookup order ---
{
    const settings = [
        { group_name: "tags", default_batch_size: 128 },
        { group_name: "tags", inference_id: "tags/own", default_batch_size: 6 },
        { group_name: "tags", inference_id: "tags/zero", default_batch_size: 0 },
    ]
    check("a job's own cap shows as is", scheduledBatchSize({ inference_id: "tags/x", batch_size: 4 }, settings) === "4")
    check("an unset job shows the group cap it inherits", scheduledBatchSize({ inference_id: "tags/x", batch_size: null }, settings) === "128 (from settings)")
    check("a model's own cap beats the group", scheduledBatchSize({ inference_id: "tags/own" }, settings) === "6 (from settings)")
    check("a nonpositive cap inherits", scheduledBatchSize({ inference_id: "tags/zero", batch_size: 0 }, settings) === "128 (from settings)")
    check("nothing saved shows Auto", scheduledBatchSize({ inference_id: "clip/x" }, settings) === "Auto")
    check("model caps list only positive per-model caps", JSON.stringify(modelCaps(settings, "tags")) === JSON.stringify([["tags/own", 6]]))
    check("the last row for a model wins", JSON.stringify(modelCaps([...settings, { group_name: "tags", inference_id: "tags/own", default_batch_size: 3 }], "tags")) === JSON.stringify([["tags/own", 3]]))
}

// --- edits applied to the stored section when the queued save runs ---
{
    const client = new QueryClient()
    const api = server({ a: { job_settings: [], vector_quants: null } })
    const rendered = effectiveQuantsConfig(api.read("a"))
    // Control: the old addProfile built the section from the render.
    const oldAdd = (name) => (c) => ({ ...c, vector_quants: { default: rendered.default ?? name, profiles: [...rendered.profiles, { name, quantizer: "int8" }] } })
    let put = api.holdPut()
    let first = save(client, api, "a", oldAdd("first"))
    await tick(5)
    let second = save(client, api, "a", oldAdd("second"))
    put.open(); api.release()
    await Promise.all([first, second])
    check("control: a second add built from the render drops the first", api.read("a").vector_quants.profiles.map((p) => p.name).join() === "default,second")

    const api2 = server({ a: { job_settings: [], vector_quants: null } })
    const edit = (f) => (c) => ({ ...c, vector_quants: f(effectiveQuantsConfig(c)) })
    put = api2.holdPut()
    first = save(client, api2, "a", edit((q) => withProfile(q, "first")))
    await tick(5)
    second = save(client, api2, "a", edit((q) => withProfile(q, "second")))
    put.open(); api2.release()
    await Promise.all([first, second])
    check("both queued adds survive", api2.read("a").vector_quants.profiles.map((p) => p.name).join() === "default,first,second")
    await save(client, api2, "a", edit((q) => withoutProfile(q, "first")))
    await save(client, api2, "a", edit((q) => withDefaultProfile(q, "first")))
    check("setting a profile removed by an earlier save as default changes nothing",
        api2.read("a").vector_quants.default === "default" && api2.read("a").vector_quants.profiles.length === 2)
    await save(client, api2, "a", edit((q) => withoutProfile(q, "default")))
    check("removing the default moves it to the next profile", api2.read("a").vector_quants.default === "second")
    check("adding an existing name changes nothing", withProfile(effectiveQuantsConfig(api2.read("a")), "second").profiles.length === 1)

    // Thumbnail formats: two clicks from the same rendered list, the first still saving.
    const stored = ["jpeg", "webp", "avif"]
    const shown = effectiveThumbnailFormats(stored) // jpeg, webp
    // Control: the old onSelectionChange merged the click's full selection into the rendered list.
    const oldToggle = (values) => (c) => ({ ...c, thumbnail_formats: mergeThumbnailFormats(stored, values) })
    const api3 = server({ a: { job_settings: [], thumbnail_formats: stored } })
    put = api3.holdPut()
    first = save(client, api3, "a", oldToggle(["jpeg"])) // untick webp
    await tick(5)
    second = save(client, api3, "a", oldToggle(["webp"])) // untick jpeg
    put.open(); api3.release()
    await Promise.all([first, second])
    check("control: the old second click wrote webp back, undoing the first", api3.read("a").thumbnail_formats.join() === "webp,avif")
    const toggle = (values) => (c) => ({ ...c, thumbnail_formats: toggledThumbnailFormats(c.thumbnail_formats, shown, values) })
    const api4 = server({ a: { job_settings: [], thumbnail_formats: stored } })
    put = api4.holdPut()
    first = save(client, api4, "a", toggle(["jpeg"]))
    await tick(5)
    second = save(client, api4, "a", toggle(["webp"]))
    put.open(); api4.release()
    await Promise.all([first, second])
    check("both queued clicks apply; the unknown avif stays", api4.read("a").thumbnail_formats.join() === "avif", api4.read("a").thumbnail_formats.join())
    const api5 = server({ a: { job_settings: [], thumbnail_formats: ["jpeg", "webp"] } })
    put = api5.holdPut()
    first = save(client, api5, "a", toggle(["jpeg"]))
    await tick(5)
    second = save(client, api5, "a", toggle(["webp"]))
    put.open(); api5.release()
    await Promise.all([first, second])
    check("a queued click that would empty the list keeps the stored formats", api5.read("a").thumbnail_formats.join() === "jpeg", api5.read("a").thumbnail_formats.join())
    check("a click on a default list toggles against the default", toggledThumbnailFormats(undefined, ["jpeg", "webp"], ["webp"]).join() === "webp")
    check("a click applies to the stored list, not the shown one", toggledThumbnailFormats(["webp"], ["jpeg"], ["jpeg", "webp"]).join() === "webp")
    check("a removed format already gone stays gone, an add appends",
        toggledThumbnailFormats(["webp", "avif"], ["jpeg", "webp"], ["webp"]).join() === "webp,avif"
        && toggledThumbnailFormats(["avif"], [], ["jpeg"]).join() === "avif,jpeg")
    client.clear()
}

finish()
