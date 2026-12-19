// The launch gate (useConfigSettled) as the production build runs it: after
// the React Compiler (next.config `reactCompiler: true`). The compiler caches
// a call on the values it can see in the hook, so a gate that read the
// module-level save count inside configSettled() kept its first answer until
// the query state changed. Run Job(s) stayed enabled through a held PUT, and
// after a database switch it stayed disabled once the other database's save
// had landed.
//
// This compiles the real lib/useSystemConfig.ts and lib/configSave.ts with
// babel-plugin-react-compiler and re-renders the compiled hook with one memo
// cache per mounted component. GATE_HOOK / GATE_SAVE replace either source
// (for a control run against an older copy).
import { createRequire } from "node:module"
import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import createFetchClient from "openapi-fetch"
import { createChecker } from "./harness.mjs"

const { check, finish } = createChecker()
const ui = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const require = createRequire(path.join(ui, "package.json"))
const babel = require("next/dist/compiled/babel/core")

function compile(file) {
    return babel.transformSync(fs.readFileSync(file, "utf8"), {
        filename: path.basename(file),
        babelrc: false,
        configFile: false,
        presets: [require("next/dist/compiled/babel/preset-typescript")],
        plugins: [
            require("babel-plugin-react-compiler"),
            require("next/dist/compiled/babel/plugin-transform-modules-commonjs"),
        ],
    }).code
}
function load(code, modules) {
    const module = { exports: {} }
    const need = (name) => {
        if (!(name in modules)) throw Error(`unexpected import ${name}`)
        return modules[name]
    }
    new Function("require", "module", "exports", code)(need, module, module.exports)
    return module.exports
}

const hookFile = process.env.GATE_HOOK ?? path.join(ui, "lib/useSystemConfig.ts")
const saveFile = process.env.GATE_SAVE ?? path.join(ui, "lib/configSave.ts")
const hookCode = compile(hookFile)
check("the compiler memoizes useConfigSettled (otherwise this test proves nothing)",
    /function useConfigSettled\([^)]*\)\s*{\s*const \$ = \(0, _compilerRuntime\.c\)\(/.test(hookCode))

// One mounted component's memo cache; a remount (the keyed ScanInternal
// children) gets a new one.
let cache = null
const sentinel = Symbol.for("react.memo_cache_sentinel")
const mount = () => { cache = null }
const toasts = []
const toast = (t) => toasts.push(t)
let query = { status: "pending", fetchStatus: "fetching" }
const queryClient = { getQueryState: () => query }
const save = load(compile(saveFile), {})
const api = { $api: { useQuery: () => query, useMutation: () => ({}) }, fetchClient: {} }
const { useConfigSettled, useSystemConfig, systemConfigKey } = load(hookCode, {
    "react": { useSyncExternalStore: (_subscribe, snapshot) => snapshot() },
    "react/compiler-runtime": {
        c: (size) => (cache ??= Array.from({ length: size }, () => sentinel)),
    },
    "@tanstack/react-query": { useQueryClient: () => queryClient },
    "@/lib/api": api,
    "@/lib/configSave": save,
    "@/lib/state/database": { useSelectedDBs: () => [dbs] },
    "@/components/ui/use-toast": { useToast: () => ({ toast }) },
    "@/lib/panoptikon": {},
})
const dbs = { index_db: "a", user_data_db: null }
const render = () => useConfigSettled(dbs)
const ready = { status: "success", fetchStatus: "idle" }
function heldSave() {
    // The queued save starts a microtask after the call; the count is up at once.
    let open
    const started = new Promise((resolve) => { open = resolve })
    const done = save.serializeConfigSave(() => started)
    return { done, open: () => open() }
}
const tick = () => new Promise((resolve) => setTimeout(resolve, 0))

// --- gate case 1: the PUT is held on a page that has read its config ---
{
    mount()
    query = ready
    check("a read config with no save pending opens the launch", render().settled === true)
    const put = heldSave()
    // useSyncExternalStore re-renders on the count change; the query state is unchanged.
    const held = render()
    check("re-rendered while the PUT is held, the launch is disabled", held.settled === false, held.settled)
    check("a click while the PUT is held is refused, with a toast",
        held.settledNow() === false && toasts.at(-1)?.title === "Settings are still being saved")
    put.open()
    await put.done
    await tick()
    // Here the PUT's invalidate would refetch; without a query change the
    // gate must still follow the count alone.
    check("re-rendered after the save settles, the launch opens", render().settled === true)
    check("a click after the save settles is accepted", render().settledNow() === true)
}

// --- draft: A's save held, switch to B (remount), B read, then A settles ---
{
    mount()
    query = ready
    render()
    const put = heldSave()
    render()
    mount()
    query = { status: "pending", fetchStatus: "fetching" }
    check("B mounting while A's PUT is held: disabled", render().settled === false)
    query = { ...ready }
    check("B read while A's PUT is held: still disabled", render().settled === false)
    put.open()
    await put.done
    await tick()
    // A's invalidate refetches A's key only, so B's query state is unchanged.
    const after = render()
    check("after A's save settles, B's launch opens without a query change", after.settled === true, after.settled)
}

// --- the query state still gates on its own ---
{
    mount()
    query = ready
    render()
    query = { status: "success", fetchStatus: "fetching" }
    check("a reread in flight disables the launch", render().settled === false)
    query = { status: "error", fetchStatus: "idle" }
    check("a failed reread keeps the launch disabled", render().settled === false)
    query = ready
    check("a successful read opens it again", render().settled === true)
}

// Exercise the compiled hook and the actual HTTP serializer. All three
// config editors share saveSystemConfig. Each queued edit must send the
// revision of its own fresh GET, even when two edits start together.
{
    const tags = ['"one"', '"two"', null, '"stale"', '"unused"']
    const reads = [], writes = [], invalidated = []
    const detail = "The settings changed since they were read. Nothing was saved."
    api.fetchClient = createFetchClient({
        baseUrl: "http://example.test",
        fetch: async (request) => {
            if (request.method === "GET") {
                const tag = tags[reads.length]
                reads.push(request)
                return Response.json({ cron_jobs: [{ inference_id: "clip/a" }, { inference_id: "clip/a" }] },
                    { headers: tag ? { ETag: tag } : {} })
            }
            writes.push(request)
            if (request.headers.get("If-Match") === '"stale"') return Response.json({ detail }, { status: 412 })
            return Response.json({})
        },
    })
    queryClient.invalidateQueries = ({ queryKey }) => invalidated.push(queryKey)
    api.$api.useMutation = (method, path, callbacks) => ({
        mutateAsync: async (variables) => {
            const { data, error } = await api.fetchClient[method.toUpperCase()](path, variables)
            if (error) callbacks.onError(error)
            else callbacks.onSuccess(data)
            callbacks.onSettled(data, error, variables)
            if (error) throw error
            return data
        },
    })
    mount()
    const { changeConfig } = useSystemConfig()
    const saved = await Promise.all([
        changeConfig((c) => ({ ...c, cron_jobs: [] }), { removeCronJobs: [0, 1] }),
        changeConfig((c) => ({ ...c, enable_cron_job: false })),
    ])
    check("queued PUTs echo each fresh GET's quoted ETag in If-Match",
        saved.every(Boolean) && reads.length === 2 && writes.length === 2
        && reads.every((r) => r.cache === "no-store")
        && writes.every((r, i) => r.headers.get("If-Match") === tags[i]))
    check("a conditional removal repeats the index query and sends only the config as JSON",
        JSON.stringify(new URL(writes[0].url).searchParams.getAll("remove_cron_jobs")) === '["0","1"]'
        && JSON.stringify(await writes[0].json()) === '{"cron_jobs":[]}')
    check("removal invalidates the database query without the index hint",
        invalidated.filter((key) => JSON.stringify(key) === JSON.stringify(systemConfigKey(dbs))).length === 2)
    check("a gateway without ETag receives a plain PUT",
        await changeConfig((c) => c) && !writes[2].headers.has("If-Match"))
    invalidated.length = 0
    check("412 shows the server detail and refreshes the database without retrying the stale write",
        !(await changeConfig((c) => c)) && writes.length === 4 && toasts.at(-1)?.description === detail
        && JSON.stringify(invalidated) === JSON.stringify([systemConfigKey(dbs)]))
    check("a stale selection can decline the save after reading and sends no PUT",
        !(await changeConfig(() => null, { removeCronJobs: [0] })) && reads.length === 5 && writes.length === 4)
}

finish()
