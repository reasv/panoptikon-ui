import { cronRowId, followCronSelection, tickedCronIndices, withoutCronJobs } from "../lib/cronRows.ts"
import { scheduledJobs } from "../lib/jobSettings.ts"
import { createChecker } from "./harness.mjs"

const { check, finish } = createChecker()
const flaky = (batch_size) => ({ inference_id: "tags/stub-flaky", batch_size, threshold: null })
const other = { inference_id: "tags/stub-loadfail", batch_size: 6, threshold: null }
// The e2e duplicate_schedule state after a reschedule: two equal entries.
const shown = [flaky(8), flaky(8), other]

// Control: the 603b636 table keyed rows by inference ID, so ticking one
// duplicate ticked both and Remove Selected dropped both.
{
    const ticked = { [shown[0].inference_id]: true }
    const selectedValues = shown.filter((job) => ticked[job.inference_id] === true)
    const left = shown.filter((job) => !selectedValues.some((s) => s.inference_id === job.inference_id))
    check("control: an inference-ID key ticks both duplicates and removes both", selectedValues.length === 2 && left.length === 1)
}

const rowIds = shown.map(cronRowId)
check("each entry has its own row ID", new Set(rowIds).size === shown.length, rowIds)
check("ticking the first duplicate ticks only it", tickedCronIndices({ [rowIds[0]]: true }, shown.length).join() === "0")
check("ticked indices come out ascending, unknown keys ignored",
    tickedCronIndices({ 2: true, 0: true, 1: false, 7: true }, 3).join() === "0,2")

const first = { jobs: shown, rows: { 0: true } }
const cleared = (selection) => Object.keys(selection.rows).length === 0
check("an unchanged refetch keeps the same selection object",
    followCronSelection(first, shown.map((job) => ({ ...job }))) === first)
check("a missing and a null threshold identify the same entry",
    followCronSelection(first, [{ ...shown[0], threshold: undefined }, ...shown.slice(1)]) === first)

// With ID-only selection a refetch can replace the selected job at index 0.
// The queued read then agrees with the new display, so it cannot catch this.
for (const [field, second] of [["batch_size", flaky(4)], ["threshold", { ...flaky(8), threshold: 0 }]]) {
    const jobs = [flaky(8), second, other]
    const swapped = [second, jobs[0], other]
    const sameIds = jobs.every((job, index) => job.inference_id === swapped[index].inference_id)
    const wrong = withoutCronJobs(swapped, swapped, [0])
    check(`control: same IDs after a ${field} swap would delete the wrong job`,
        sameIds && wrong?.[0] === jobs[0])
    check(`a refetched ${field} swap clears ticks before removal`,
        cleared(followCronSelection({ jobs, rows: { 0: true } }, swapped)))
    check(`a ${field} swap during the queued read refuses removal`,
        withoutCronJobs(swapped, jobs, [0]) === null)
}

// Editing entries is indistinguishable from replacement on refetch. A fresh
// selection on the updated schedule should still target exactly one entry.
const group = { group_name: "tags" }
const config = { job_settings: [{ ...group, default_batch_size: 3 }], cron_jobs: shown }
const edited = scheduledJobs(config, group, [shown[0].inference_id])
const rescheduled = followCronSelection(first, edited)
check("an in-place reschedule clears stale ticks", cleared(rescheduled))
const selected = followCronSelection({ ...rescheduled, rows: { 1: true } }, edited.slice())
const kept = withoutCronJobs(edited, selected.jobs, tickedCronIndices(selected.rows, edited.length))
check("ticking the second entry after a reschedule keeps the first and the other model",
    kept?.length === 2 && kept[0] === edited[0] && kept[1] === other && kept[0].batch_size === 3)

const extended = scheduledJobs(config, group, ["tags/new"])
const appended = followCronSelection(first, extended)
check("appending a new model with the old schedule intact keeps the tick",
    appended.rows[0] === true && appended.jobs.length === 4)
const newlyTicked = followCronSelection({ ...appended, rows: { 3: true } }, extended.slice())
check("a new selection can remove just the appended job",
    JSON.stringify(withoutCronJobs(extended, newlyTicked.jobs, tickedCronIndices(newlyTicked.rows, 4))) === JSON.stringify(shown))
check("rescheduling and appending together clears ticks",
    cleared(followCronSelection(first, [...edited, extended[3]])))
check("an ambiguous insertion of an identical entry clears ticks",
    cleared(followCronSelection({ jobs: [flaky(8)], rows: { 0: true } }, [flaky(8), flaky(8)])))
check("a removal before a tick cannot shift the tick to another entry",
    cleared(followCronSelection({ jobs: shown, rows: { 1: true } }, [flaky(8), other])))
check("a reorder clears ticks", cleared(followCronSelection(first, [other, flaky(8), flaky(8)])))
check("a cleared schedule clears ticks", cleared(followCronSelection(first, [])))
check("ticks do not survive a later shrink", cleared(followCronSelection(appended, shown)))

// Removal acts on the stored schedule only when it is the one shown.
const removeFirst = withoutCronJobs(shown, shown, [0])
check("removing the first duplicate keeps the second and the other entry",
    removeFirst?.length === 2 && removeFirst[0] === shown[1] && removeFirst[1] === other)
check("removing every ticked entry", JSON.stringify(withoutCronJobs(shown, shown, [0, 2])) === JSON.stringify([flaky(8)]))
check("a missing batch or threshold equals null",
    withoutCronJobs([{ inference_id: "tags/stub-flaky" }], [flaky(null)], [0])?.length === 0)
check("a stored schedule rescheduled since it was shown refuses",
    withoutCronJobs([flaky(3), flaky(8), other], shown, [0]) === null)
check("a stored schedule with an entry removed since it was shown refuses",
    withoutCronJobs([flaky(8), other], shown, [0]) === null)
check("a stored schedule with an entry added since it was shown refuses",
    withoutCronJobs([...shown, other], shown, [0]) === null)

finish()
