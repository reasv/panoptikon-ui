// useMaxBatchSize (lib/maxBatchSize.ts) under the fake hook runtime: edits
// show at once, and only the newest edit may settle the control.
import { createChecker } from "./harness.mjs"
import { register } from "node:module"
register("./ts-hooks.mjs", import.meta.url)
register("./react-hooks.mjs", import.meta.url)

const { render, reset } = await import("./fake-react.mjs")
const { useMaxBatchSize, DEFAULT_CAP } = await import("../lib/maxBatchSize.ts")
const { check, finish } = createChecker()

// Each save waits until the test settles it, like a PUT in flight.
function harness(initial) {
    let value = initial
    const saves = []
    const save = (next) => new Promise((resolve) => saves.push({ next, resolve }))
    const view = () => render(() => useMaxBatchSize(value, save))
    const settle = async (index, ok) => {
        saves[index].resolve(ok)
        await new Promise((r) => setTimeout(r, 0))
        return view()
    }
    return { view, saves, settle, setValue: (next) => { value = next } }
}
const shown = (c) => c.capped ? c.cap : "Auto"

{
    reset()
    const h = harness(null)
    check("unset starts on Auto", shown(h.view()) === "Auto")
    h.view().setAuto(false)
    check("switching Auto off shows the default cap at once", shown(h.view()) === DEFAULT_CAP)
    check("and saves it", h.saves[0].next === DEFAULT_CAP)
    check("a failed save returns to Auto", shown(await h.settle(0, false)) === "Auto")
}
{
    reset()
    const h = harness(8)
    h.view().commitCap(12)
    h.view().commitCap(16)
    await h.settle(1, true)
    check("an older failure cannot undo a newer saved edit", shown(await h.settle(0, false)) === 16)
}
{
    reset()
    const h = harness(8)
    h.view().commitCap(12)
    h.view().commitCap(16)
    await h.settle(1, false)
    h.setValue(12)
    check("an older success is not undone by the newer failure's revert", shown(await h.settle(0, true)) === 12)
}
{
    reset()
    const h = harness(8)
    h.view().commitCap(20)
    check("a failed cap shows the saved cap", shown(await h.settle(0, false)) === 8)
    h.view().setAuto(true)
    h.setValue(null)
    check("Auto", shown(await h.settle(1, true)) === "Auto")
    h.view().setAuto(false)
    check("switching Auto off restores the saved cap, not the failed one", h.saves[2].next === 8)
}
{
    reset()
    const h = harness(8)
    h.view().commitCap(10)
    h.view().drag(30)
    check("a drag after a save is kept when that save fails", shown(await h.settle(0, false)) === 30)
}
{
    // Radix Slider keyboard steps call onValueCommit, then onValueChange.
    reset()
    const h = harness(8)
    h.view().commitCap(9)
    h.view().drag(9)
    check("a failed keyboard step shows the saved cap", shown(await h.settle(0, false)) === 8)
}
{
    reset()
    const h = harness(8)
    h.view().commitCap(10)
    h.setValue(10)
    check("a saved value arriving while saving keeps the draft", shown(h.view()) === 10)
    await h.settle(0, true)
    h.setValue(4)
    h.view() // its effect clears the draft; React re-renders, the fake needs a call
    check("a later outside change shows once idle", shown(h.view()) === 4)
}
{
    reset()
    const h = harness(8)
    h.view().setAuto(true)
    h.saves[0].resolve(Promise.reject(new Error("network")))
    await new Promise((r) => setTimeout(r, 0))
    check("a thrown save reverts like a failed one", shown(h.view()) === 8)
}
check("the slider range includes a large saved cap", (() => { reset(); return harness(512).view().max === 512 })())
finish()
