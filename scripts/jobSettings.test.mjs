import { jobDefaults, pendingBatchSize, scheduledJobs, updatedGroupSettings } from "../lib/jobSettings.ts"
import { createChecker } from "./harness.mjs"

const { check, finish } = createChecker()
const cap = (rows, id) => jobDefaults(rows, "clip", id).default_batch_size
const one = { group_name: "clip", inference_id: "clip/a", default_batch_size: 4, default_threshold: 0.6 }
const group = { group_name: "clip", default_batch_size: 32, default_threshold: 0.2 }

check("new groups default to Auto", cap([]) === null)
check("a model override cannot change the group", cap([one]) === null)
check("a sibling stays on Auto", cap([one], "clip/b") === null)
for (const rows of [[one, group], [group, one]]) {
    check("model wins regardless of row order", cap(rows, "clip/a") === 4)
    check("a sibling inherits only the group", cap(rows, "clip/b") === 32)
    check("thresholds stay with their model", jobDefaults(rows, "clip", "clip/b").default_threshold === 0.2)
}
check("nonpositive caps are unset", cap([group, { ...one, default_batch_size: -1 }], "clip/a") === 32)
check("the last positive setting wins", cap([group, { ...group, default_batch_size: 8 }]) === 8)
check("other groups cannot override the ID", cap([{ ...one, group_name: "other" }], "clip/a") === null)

const ids = ["clip/a", "clip/b"]
const other = { inference_id: "other/c", batch_size: 12 }
const jobs = scheduledJobs({
    job_settings: [group, one],
    cron_jobs: [other, { inference_id: "clip/a", batch_size: 64 }],
}, group, ids)
check("rescheduling replaces only selected IDs", jobs.length === 3 && jobs[0] === other)
check("cron preserves a tighter model limit", jobs[1].batch_size === 4 && jobs[1].threshold === 0.6)
check("cron gives siblings the group settings", jobs[2].batch_size === 32 && jobs[2].threshold === 0.2)
check("cron never copies a registry batch size", scheduledJobs({}, { group_name: "clip", default_batch_size: 64 }, ids).every(job => job.batch_size === null))
check("cron leaves an unsaved threshold to each model's own default", scheduledJobs({}, { group_name: "clip", default_threshold: 0.2 }, ids).every(job => job.threshold === null))
check("a stored schedule cap stays explicit", pendingBatchSize(jobs[1].batch_size) === "4")
check("an unset cap can inherit later settings", [undefined, null, 0, -1].every(value => pendingBatchSize(value) === "From settings"))
const edited = updatedGroupSettings([one, group], "clip", { default_threshold: 0 })
check("threshold changes preserve a newer group cap and model overrides", cap(edited) === 32 && cap(edited, "clip/a") === 4)
const auto = updatedGroupSettings(edited, "clip", { default_batch_size: null })
check("Auto preserves a zero threshold", cap(auto) === null && jobDefaults(auto, "clip").default_threshold === 0)

finish()
