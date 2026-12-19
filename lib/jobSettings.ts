import type { components } from "./panoptikon"

type JobSettings = components["schemas"]["JobSettings"]

// Match resolve_job_defaults. A saved model override belongs only to its
// full inference ID. Registry batch sizes never become user limits.
export function jobDefaults(
    settings: readonly JobSettings[],
    group: string,
    inferenceId?: string,
) {
    const defaults: JobSettings = { group_name: group }
    const model: JobSettings = { group_name: group }
    for (const row of settings) {
        if (row.group_name !== group) continue
        if (row.inference_id != null && row.inference_id !== inferenceId) continue
        const target = row.inference_id == null ? defaults : model
        if (row.default_batch_size && row.default_batch_size > 0) {
            target.default_batch_size = row.default_batch_size
        }
        if (row.default_threshold != null) target.default_threshold = row.default_threshold
    }
    return {
        group_name: group,
        default_batch_size: model.default_batch_size ?? defaults.default_batch_size ?? null,
        default_threshold: model.default_threshold ?? defaults.default_threshold,
    }
}

// Update only the edited control. The other setting may have changed
// since the form was rendered, or may still inherit a registry default.
// Keep row order, including duplicates. The server matches TOML rows by
// group and inference ID and preserves their annotations. The last
// group row with a value wins, so a new value goes on the last group row,
// and Auto clears the cap on every group row.
export function updatedGroupSettings(
    settings: readonly JobSettings[],
    group: string,
    change: { default_batch_size: number | null } | { default_threshold: number },
) {
    const isGroupRow = (row: JobSettings) => row.group_name === group && row.inference_id == null
    let last = -1
    settings.forEach((row, index) => { if (isGroupRow(row)) last = index })
    if (last < 0) return [...settings, { group_name: group, ...change }]
    const clearCap = "default_batch_size" in change && change.default_batch_size === null
    return settings.map((row, index) =>
        index === last || (clearCap && isGroupRow(row)) ? { ...row, ...change } : row)
}

// A missing cap is resolved again at extraction time. A model or group
// setting can still limit the job even when it was scheduled on Auto.
export function pendingBatchSize(value: number | null | undefined) {
    return typeof value === "number" && value > 0 ? String(value) : "From settings"
}

// The cap a scheduled job runs with, in the server's order
// (resolve_job_defaults): the job's own snapshot, then the model's saved cap,
// then the group's. An inherited cap follows later edits to those settings.
export function scheduledBatchSize(
    job: { inference_id: string, batch_size?: number | null },
    settings: readonly JobSettings[],
) {
    if (typeof job.batch_size === "number" && job.batch_size > 0) return String(job.batch_size)
    const group = job.inference_id.split("/", 1)[0]
    const inherited = jobDefaults(settings, group, job.inference_id).default_batch_size
    return inherited ? `${inherited} (from settings)` : "Auto"
}

// Saved per-model caps in a group, which override the group's own. The last
// row for a model wins, as on the server.
export function modelCaps(settings: readonly JobSettings[], group: string) {
    const caps = new Map<string, number>()
    for (const row of settings) {
        if (row.group_name === group && row.inference_id != null
            && row.default_batch_size && row.default_batch_size > 0) {
            caps.set(row.inference_id, row.default_batch_size)
        }
    }
    return [...caps]
}

// Snapshot each selected model's saved settings from the same config we
// update. An unsaved threshold stays null, so the job resolves the model's
// own registry default at run time instead of freezing the group's.
export function scheduledJobs(
    config: { job_settings?: JobSettings[], cron_jobs?: components["schemas"]["CronJob"][] },
    group: { group_name: string },
    ids: string[],
) {
    const snapshot = (inference_id: string) => {
        const defaults = jobDefaults(config.job_settings ?? [], group.group_name, inference_id)
        return {
            inference_id,
            batch_size: defaults.default_batch_size,
            threshold: defaults.default_threshold ?? null,
        }
    }
    // A rescheduled job keeps its place (see updatedGroupSettings). The
    // cron runs every entry, so a duplicate is a schedule too and is updated
    // in place like the first. A new ID goes at the end.
    const seen = new Set<string>()
    const kept = (config.cron_jobs ?? []).map(job => {
        if (!ids.includes(job.inference_id)) return job
        seen.add(job.inference_id)
        return { ...job, ...snapshot(job.inference_id) }
    })
    return [...kept, ...ids.filter(id => !seen.has(id)).map(snapshot)]
}
