import { $api } from "@/lib/api"
import { useSelectedDBs } from "@/lib/state/database"
import { useQueryClient } from "@tanstack/react-query"
import { fileScanColumns } from "@/components/table/columns/filescan"
import { DataTable } from "@/components/table/dataTable"
import { dataLogColumns } from "@/components/table/columns/datascan"
import { ScrollArea, ScrollBar } from "@/components/ui/scroll-area"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"

import React from "react"
import { useToast } from "../ui/use-toast"
import { RowSelectionState } from "@tanstack/react-table"
import { Button } from "../ui/button"
import { useJobHistoryTab } from "@/lib/state/ScanTabs"
import { submitJobOnce } from "./submitJobOnce"
import {
    DbSelection,
    dbSelectionKey,
    historyRowId,
    selectedHistoryIds,
    selectionForDb,
    updateDbSelection,
} from "./historySelection"

export function JobHistory() {
    const [jobHistoryTab, setJobHistoryTab] = useJobHistoryTab()
    return (
        <Tabs
            defaultValue="files"
            value={jobHistoryTab}
            onValueChange={(value) => setJobHistoryTab(value as any)}
            className="rounded-lg border p-4 mt-4"
        >
            <TabsList>
                <TabsTrigger value="files">File Scan History</TabsTrigger>
                <TabsTrigger value="data">Data Extraction History</TabsTrigger>
            </TabsList>
            <TabsContent value="files">
                <FileScanHistory />
            </TabsContent>
            <TabsContent value="data">
                <DataExtractionHistory />
            </TabsContent>
        </Tabs>
    )
}

export function DataExtractionHistory() {
    const [dbs] = useSelectedDBs()
    const { data, error, isError, refetch, isFetching } = $api.useQuery(
        "get",
        "/api/jobs/data/history",
        {
            params: {
                query: {
                    ...dbs,
                    page_size: 2000,
                },
            },
        },
        // No keepPreviousData: on a database switch it would list the old
        // database's runs, whose History IDs mean other runs here.
        { refetchInterval: 2500 },
    )
    const { toast } = useToast()
    const queryClient = useQueryClient()
    // Keyed by History ID and by database: see historySelection.ts.
    const db = dbSelectionKey(dbs)
    const [stored, setSelection] = React.useState<DbSelection>({ db, rows: {} })
    const selection = selectionForDb(stored, db)
    // Drop a selection made in another database (state adjusted during
    // render, so no frame ever shows or sends it).
    if (selection !== stored) setSelection(selection)
    const selected = selection.rows
    const setSelected = (update: RowSelectionState | ((old: RowSelectionState) => RowSelectionState)) =>
        setSelection((current) => updateDbSelection(current, db, update))
    const selectedIds = selectedHistoryIds(data || [], selected)
    const deleting = React.useRef(false)
    const deleteJobData = $api.useMutation(
        "delete",
        "/api/jobs/data/history", {
        onSuccess: () => {
            queryClient.invalidateQueries({
                queryKey: [
                    "get",
                    "/api/jobs/queue",
                ],
            })
            toast({
                title: "Scheduled Data Deletion",
                description: "The selected data deletion has been scheduled.",
            })
            setSelection({ db, rows: {} })
        },
        onError: (error) => {
            const detail = (error as { detail?: string } | null)?.detail
            toast({
                title: "Data Deletion Failed",
                description: detail || "The server rejected the request",
                variant: "destructive",
            })
        },
    })

    const deleteSelected = () => {
        if (selectedIds.length === 0) return
        submitJobOnce(deleting, deleteJobData.mutateAsync, {
            params: {
                query: {
                    ...dbs,
                    log_ids: selectedIds,
                },
            },
        })
    }
    return (
        <ScrollArea className="max-w-[97vw] whitespace-nowrap">
            <DataTable
                setRowSelection={setSelected}
                rowSelection={selected}
                storageKey="dataextraction"
                data={data || []}
                columns={dataLogColumns}
                getRowId={historyRowId}
                filterColumn="setter"
                filterPlaceholder="Search model..."
                header={
                    <Button
                        disabled={selectedIds.length === 0 || deleteJobData.isPending}
                        variant="destructive"
                        onClick={() => deleteSelected()}
                    >
                        {/* The count includes runs filtered out or on another page */}
                        Delete Saved Data{selectedIds.length > 0 ? ` (${selectedIds.length})` : ""}
                    </Button>
                }
                defaultColumnVisibility={{
                    "batch_size": false,
                    "threshold": false,
                    "data_load_time": false,
                    "inference_time": false,
                    "image_files": false,
                    "video_files": false,
                    "other_files": false,
                    "data_segments": false,
                    // `errors` is shown by default: it now carries the
                    // "(N input)" split, which is what distinguishes a job
                    // that hit bad media from one that hit a broken worker.
                    // Hiding it by default hid the split from everyone who
                    // never opened the column menu.
                    "total_remaining": false,
                    "completed": false,
                    "failed": false,
                    // `status` is shown by default: it carries the failure
                    // reason, the only explanation of a job-level failure.
                }}
            />
            <ScrollBar orientation="horizontal" />
        </ScrollArea>
    )
}

export function FileScanHistory() {
    const [dbs] = useSelectedDBs()
    const { data, error, isError, refetch, isFetching } = $api.useQuery(
        "get",
        "/api/jobs/folders/history",
        {
            params: {
                query: {
                    ...dbs,
                    page_size: 2000,
                },
            },
        },
        // As above: never list another database's history under this one.
        { refetchInterval: 2500 },
    )
    return (
        <ScrollArea className="max-w-[97vw] whitespace-nowrap">
            <DataTable
                storageKey="filescan"
                data={data || []}
                columns={fileScanColumns}
                filterColumn="path"
                filterPlaceholder="Search path..."
                defaultColumnVisibility={{
                    "new_items": false,
                    "unchanged_files": false,
                    "modified_files": false,
                    "false_changes": false,
                    "metadata_time": false,
                    "hashing_time": false,
                    "thumbgen_time": false,
                    "blurhash_time": false,
                }}
            />
            <ScrollBar orientation="horizontal" />
        </ScrollArea>
    )
}
