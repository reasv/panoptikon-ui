import type { components } from "./panoptikon"

type CronJob = components["schemas"]["CronJob"]
type Ticks = Record<string, boolean>

// Cron table rows are identified by position: the cron runs every entry, so
// two entries for one model are two schedules, and their fields may be equal
// while their TOML comments and unknown keys differ.
export const cronRowId = (_job: CronJob, index: number) => String(index)

const sameJob = (a: CronJob, b: CronJob) =>
    a.inference_id === b.inference_id
    && (a.batch_size ?? null) === (b.batch_size ?? null)
    && (a.threshold ?? null) === (b.threshold ?? null)

// A refetch can reorder two entries for the same model. Compare all fields
// exposed by the API, just as we do before removing the selected entries.
// The API cannot distinguish a swap of two otherwise identical TOML rows.
export type CronSelection = { jobs: readonly CronJob[], rows: Ticks }

export function followCronSelection(selection: CronSelection, jobs: readonly CronJob[]): CronSelection {
    const before = selection.jobs
    if (before.length > jobs.length || !before.every((job, index) => sameJob(job, jobs[index]))) {
        return { jobs, rows: {} }
    }
    if (before.length === jobs.length) return selection

    // Add to Cron Schedule appends new IDs. Another copy of an existing
    // model could have been inserted *before* an identical selected entry.
    const existing = new Set(before.map((job) => job.inference_id))
    const ambiguous = jobs.slice(before.length).some((job) => existing.has(job.inference_id))
    return { jobs, rows: ambiguous ? {} : selection.rows }
}

// Ticked entry indices, ascending.
export function tickedCronIndices(rows: Ticks, length: number) {
    return Array.from({ length }, (_, index) => index).filter((index) => rows[String(index)] === true)
}

// The stored schedule without the entries ticked on `shown`, or null when the
// stored one is no longer `shown`: the indices may then name other entries.
// The save sends the same indices (`remove_cron_jobs`), so the server removes
// the corresponding TOML rows and checks that the kept entries still match.
export function withoutCronJobs(stored: readonly CronJob[], shown: readonly CronJob[], indices: readonly number[]) {
    if (stored.length !== shown.length || !stored.every((job, index) => sameJob(job, shown[index]))) return null
    return stored.filter((_, index) => !indices.includes(index))
}
