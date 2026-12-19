// Row selection for Data Extraction History, whose one action ("Delete Saved
// Data") deletes what the selected runs wrote.
//
// Rows are keyed by History ID (data_log.id), never by array index: the list
// is newest first and refetched every 2.5s, so a new run shifts every index
// and an index-keyed selection silently moves onto it. History IDs are only
// unique within one database, so a selection also remembers the database it
// was made in, and seen from any other database it is dropped, not hidden:
// switching back must not revive it.
//
// Pure and import-free so scripts/historySelection.test.mjs can run it.

export type RowSelection = Record<string, boolean>

export type DbSelection = { db: string, rows: RowSelection }

export const historyRowId = (job: { id: number }) => String(job.id)

export const dbSelectionKey = (dbs: {
    index_db?: string | null,
    user_data_db?: string | null,
}) => JSON.stringify([dbs.index_db ?? null, dbs.user_data_db ?? null])

// The selection as the table in `db` sees it. Returns `selection` itself when
// it belongs to `db`, so a caller can tell a reset by identity and store it.
export const selectionForDb = (selection: DbSelection, db: string): DbSelection =>
    selection.db === db ? selection : { db, rows: {} }

// The table's updater applied to what the table currently shows, stamped with
// the database the click happened in.
export const updateDbSelection = (
    selection: DbSelection,
    db: string,
    update: RowSelection | ((old: RowSelection) => RowSelection),
): DbSelection => ({
    db,
    rows: typeof update === "function" ? update(selectionForDb(selection, db).rows) : update,
})

// The runs a delete would target: only those still listed, in list order.
export const selectedHistoryIds = (
    data: readonly { id: number }[],
    rows: RowSelection,
): number[] => data.filter((job) => rows[historyRowId(job)] === true).map((job) => job.id)
