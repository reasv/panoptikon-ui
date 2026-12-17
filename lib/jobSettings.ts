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
export function updatedGroupSettings(
    settings: readonly JobSettings[],
    group: string,
    change: { default_batch_size: number | null } | { default_threshold: number },
) {
    return [
        ...settings.filter(row => row.group_name !== group || row.inference_id != null),
        { ...jobDefaults(settings, group), ...change },
    ]
}

// A missing cap is resolved again at extraction time. A model or group
// setting can still limit the job even when it was scheduled on Auto.
export function pendingBatchSize(value: number | null | undefined) {
    return typeof value === "number" && value > 0 ? String(value) : "From settings"
}

// Snapshot each selected model's settings from the same config we update.
export function scheduledJobs(
    config: { job_settings?: JobSettings[], cron_jobs?: components["schemas"]["CronJob"][] },
    group: { group_name: string, default_threshold?: number },
    ids: string[],
) {
    const other = (config.cron_jobs ?? []).filter(job => !ids.includes(job.inference_id))
    return [...other, ...ids.map(inference_id => {
        const defaults = jobDefaults(config.job_settings ?? [], group.group_name, inference_id)
        return {
            inference_id,
            batch_size: defaults.default_batch_size,
            threshold: defaults.default_threshold ?? group.default_threshold,
        }
    })]
}
