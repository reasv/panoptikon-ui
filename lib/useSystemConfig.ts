import { $api, fetchClient } from "@/lib/api"
import { configSavesPending, configSettled, saveConfig, subscribeConfigSaves } from "@/lib/configSave"
import { useSelectedDBs } from "@/lib/state/database"
import { useToast } from "@/components/ui/use-toast"
import { useQueryClient } from "@tanstack/react-query"
import { useSyncExternalStore } from "react"
import { components } from "@/lib/panoptikon"

export type SystemConfig = components["schemas"]["SystemConfig"]
export type SelectedDBs = ReturnType<typeof useSelectedDBs>[0]

type ConfigUpdate = { body: SystemConfig, headers?: Record<string, string> }

// Bind the whole save to the database selected at edit time. Each queued
// edit reads its own revision, including the TOML details absent from the
// JSON body. An older gateway may omit ETag and still accepts a plain PUT.
export function saveSystemConfig(
    dbs: SelectedDBs,
    modify: (config: SystemConfig) => SystemConfig,
    write: (update: ConfigUpdate) => Promise<unknown>,
) {
    return saveConfig(
        async (): Promise<ConfigUpdate> => {
            const { data, error, response } = await fetchClient.GET("/api/jobs/config", {
                params: { query: dbs },
                cache: "no-store",
            })
            if (error !== undefined || !data) throw error ?? new Error("No config in the response")
            const etag = response.headers.get("etag")
            return etag ? { body: data, headers: { "If-Match": etag } } : { body: data }
        },
        (current) => ({ ...current, body: modify(current.body) }),
        write,
    )
}

type DbQuery = { index_db?: string | null, user_data_db?: string | null }
// The cached config of one database; every database's without one.
export const systemConfigKey = (dbs: DbQuery | undefined) =>
    dbs ? ["get", "/api/jobs/config", { params: { query: dbs } }] : ["get", "/api/jobs/config"]

// The config query of the selected database. No placeholderData: right
// after a switch the previous database's config would show, and be saved
// or run, as this one's. An unread config is undefined instead.
export const useConfigQuery = (dbs: SelectedDBs) =>
    $api.useQuery("get", "/api/jobs/config", { params: { query: dbs } })

/**
 * Gate for anything that starts jobs from stored settings (Run Job(s), Run
 * Scheduled Jobs Now, Rescan): see `configSettled`. `settled` is for render.
 * `settledNow` reads the query cache at click time, as the button may not
 * have re-rendered since an edit queued a save.
 */
export function useConfigSettled(dbs: SelectedDBs) {
    const queryClient = useQueryClient()
    const { toast } = useToast()
    const query = useConfigQuery(dbs)
    const saves = useSyncExternalStore(subscribeConfigSaves, configSavesPending, configSavesPending)
    const settled = configSettled({ status: query.status, fetchStatus: query.fetchStatus }, saves)
    const settledNow = () => {
        if (configSettled(queryClient.getQueryState(systemConfigKey(dbs)), configSavesPending())) return true
        toast({ title: "Settings are still being saved", description: "Try again in a moment." })
        return false
    }
    return { settled, settledNow }
}

// Shared read/modify/write access to the per-DB scan configuration.
// changeConfig queues behind every other config save (lib/configSave.ts),
// then reads the latest config of the database the edit was made in, so
// concurrent edits from other components don't get clobbered. The gateway
// applies the typed before/after delta to the concrete TOML document, so this
// full object never causes unrelated comments, ordering, or advanced keys to
// be rewritten.
export function useSystemConfig() {
    const [dbs] = useSelectedDBs()
    const queryClient = useQueryClient()
    const { toast } = useToast()
    const query = useConfigQuery(dbs)
    const mutation = $api.useMutation("put", "/api/jobs/config", {
        // The database the PUT went to, which may no longer be selected.
        // The key holds only the DB names, so the save's own options go.
        onSettled: (_data, _error, variables) => {
            const sent = variables.params?.query
            const db = sent && { index_db: sent.index_db, user_data_db: sent.user_data_db }
            queryClient.invalidateQueries({ queryKey: systemConfigKey(db) })
        },
        onSuccess: () => {
            // Config-derived status queries (any DB selection).
            queryClient.invalidateQueries({
                queryKey: ["get", "/api/jobs/cronjob/schedule"],
            })
            queryClient.invalidateQueries({
                queryKey: ["get", "/api/jobs/continuous/status"],
            })
            // A config commit is also a vector-quant commit: it writes the
            // TOML and schedules the consequence in one action, so the
            // status card and the job queue both change.
            queryClient.invalidateQueries({
                queryKey: ["get", "/api/jobs/quants"],
            })
            queryClient.invalidateQueries({
                queryKey: ["get", "/api/jobs/queue"],
            })
            toast({
                title: "Settings Updated",
                description: "The changes have been applied",
            })
        },
        // The gateway validates at save time (e.g. rejects unparseable cron
        // strings with a 400 {detail}); surface that instead of failing silently.
        onError: (error) => {
            const detail = (error as { detail?: string } | null)?.detail
            toast({
                title: "Failed to update settings",
                description: detail || "The server rejected the change",
                variant: "destructive",
            })
        },
    })
    // Resolves whether the change was stored; never rejects. A modifier
    // returning null saves nothing (it says why itself). `removeCronJobs`:
    // the indices of the stored cron entries the change removes, which the
    // gateway needs to tell entries with equal fields apart
    // (`remove_cron_jobs`); it refuses the save if they do not match.
    const changeConfig = async (
        modifyConfig: (currentConfig: SystemConfig) => SystemConfig | null,
        options?: { removeCronJobs?: number[] },
    ) => {
        const target = dbs
        const removal = options?.removeCronJobs?.length ? { remove_cron_jobs: options.removeCronJobs } : {}
        let skipped = false
        const result = await saveSystemConfig(
            target,
            (current) => {
                const next = modifyConfig(current)
                skipped = next === null
                return next ?? current
            },
            (update) => skipped
                ? Promise.resolve()
                : mutation.mutateAsync({ ...update, params: { query: { ...target, ...removal } } }),
        )
        if (result === "read-failed") {
            toast({
                title: "Failed to update settings",
                description: "Could not read the current settings. Try again.",
                variant: "destructive",
            })
        }
        return result === "saved" && !skipped
    }
    // The GET response always serializes every field; the schema leaves them
    // optional only because the same SystemConfig shape is the PUT input,
    // where omitted fields fall back to server defaults.
    const config = query.data as Required<SystemConfig> | undefined
    return { config, changeConfig, query, mutation }
}
