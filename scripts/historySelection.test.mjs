// components/scan/historySelection.ts: what "Delete Saved Data" sends after
// the history list moves under a selection.
//
// Driven through the real @tanstack/table-core the History table renders
// with, so the row ids and checkbox updaters are the ones the UI produces.
// Each "control" replays the 603b636 wiring (index row ids, one plain
// selection state, ids read by index) and must show the failure.
import { createTable, getCoreRowModel } from "@tanstack/table-core"
import {
    dbSelectionKey,
    historyRowId,
    selectedHistoryIds,
    selectionForDb,
    updateDbSelection,
} from "../components/scan/historySelection.ts"
import { createChecker } from "./harness.mjs"

const { check, finish } = createChecker()
const columns = [{ id: "id", accessorKey: "id" }]
const run = (id) => ({ id, setter: `m${id}` })

// One History table: `rows()` is what it renders, `click(id)` ticks a box.
function table(getRowId, readRows, writeRows) {
    let data = []
    let tableState = {}
    const t = createTable({
        data, columns, getRowId,
        getCoreRowModel: getCoreRowModel(),
        state: {},
        onStateChange: () => {},
        renderFallbackValue: null,
    })
    tableState = t.initialState
    const sync = () => t.setOptions((prev) => ({
        ...prev, data,
        state: { ...tableState, rowSelection: readRows() },
        onStateChange: (u) => { tableState = typeof u === "function" ? u(tableState) : u },
        onRowSelectionChange: writeRows,
    }))
    return {
        load(next) { data = next; sync() },
        click(id) {
            sync()
            t.getRowModel().rows.find((r) => r.original.id === id).toggleSelected(true)
            sync()
        },
        checked: () => (sync(), t.getRowModel().rows.filter((r) => r.getIsSelected()).map((r) => r.original.id)),
        data: () => data,
    }
}

// The new wiring, as JobHistory.tsx has it.
function current() {
    let db = dbSelectionKey({ index_db: "a", user_data_db: "user" })
    let stored = { db, rows: {} }
    // One render: the reset JobHistory.tsx stores when the database changed.
    const render = () => {
        const selection = selectionForDb(stored, db)
        if (selection !== stored) stored = selection
        return selection.rows
    }
    const view = table(historyRowId, render, (u) => {
        stored = updateDbSelection(stored, db, u)
    })
    return {
        ...view,
        switchDb(index_db) { db = dbSelectionKey({ index_db, user_data_db: "user" }) },
        payload: () => selectedHistoryIds(view.data(), render()),
    }
}

// 603b636: no getRowId, one useState, ids picked by array index.
function control() {
    let selected = {}
    const view = table(undefined, () => selected, (u) => { selected = typeof u === "function" ? u(selected) : u })
    return {
        ...view,
        switchDb() {},
        payload: () => view.data().filter((_, i) => selected[i] === true).map((job) => job.id),
    }
}

// The E2E repro (control4, E2E_ONLY=history): failed run 1 selected, then
// successful run 2 lands at the top on the next poll.
function newRunArrives(make) {
    const ui = make()
    ui.load([run(1)])
    ui.click(1)
    ui.load([run(2), run(1)])
    return { checked: ui.checked(), payload: ui.payload() }
}
const fixed = newRunArrives(current)
check("a new run does not take the selection", JSON.stringify(fixed.checked) === "[1]", JSON.stringify(fixed))
check("Delete Saved Data sends the selected History ID", JSON.stringify(fixed.payload) === "[1]", JSON.stringify(fixed))
const old = newRunArrives(control)
check("control: 603b636 moves the selection to run 2", JSON.stringify(old.payload) === "[2]", JSON.stringify(old))

// Several polls, rows reordered and one selected run gone from the list.
{
    const ui = current()
    ui.load([run(5), run(4), run(3)])
    ui.click(4); ui.click(3)
    ui.load([run(7), run(6), run(5), run(3)])
    check("only listed selected runs are sent, in list order", JSON.stringify(ui.payload()) === "[3]", JSON.stringify(ui.payload()))
}

// A database switch: History IDs restart per database.
function switchDb(make) {
    const ui = make()
    ui.load([run(1), run(2)])
    ui.click(2)
    ui.switchDb("b")
    ui.load([run(1), run(2)])
    const afterSwitch = { checked: ui.checked(), payload: ui.payload() }
    ui.click(1)
    return { afterSwitch, afterClick: ui.payload() }
}
const db = switchDb(current)
check("a database switch clears the selection", db.afterSwitch.payload.length === 0 && db.afterSwitch.checked.length === 0, JSON.stringify(db))
check("a selection in the new database starts empty", JSON.stringify(db.afterClick) === "[1]", JSON.stringify(db))
const dbOld = switchDb(control)
check("control: 603b636 carries the selection into the other database", dbOld.afterSwitch.payload.length === 1, JSON.stringify(dbOld))

// Back to the first database: its old selection must not come back either.
{
    const ui = current()
    ui.load([run(1)])
    ui.click(1)
    ui.switchDb("b")
    ui.load([run(1)])
    ui.switchDb("a")
    ui.load([run(1)])
    check("switching back does not restore the old selection", ui.payload().length === 0, JSON.stringify(ui.payload()))
}

check("row ids are the History ID", historyRowId({ id: 42 }) === "42")
check("database keys distinguish null from a name", dbSelectionKey({}) !== dbSelectionKey({ index_db: "null" }))

finish()
