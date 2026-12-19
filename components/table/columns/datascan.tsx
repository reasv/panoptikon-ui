import { ColumnDef } from "@tanstack/react-table"
import { estimateEta, prettyPrintDate, prettyPrintDuration, prettyPrintDurationBetweenDates } from "../utils"
import { Button } from "@/components/ui/button"
import { ArrowUpDown } from "lucide-react"
import { components } from "@/lib/panoptikon"
import { Checkbox } from "@/components/ui/checkbox"
import { formatMaxBatchSize } from "@/components/scan/MaxBatchSize"


export const dataLogColumns: ColumnDef<components["schemas"]["LogRecord"]>[] = [
    {
        id: "select",
        header: ({ table }) => (
            <Checkbox
                checked={
                    table.getIsAllPageRowsSelected() ||
                    (table.getIsSomePageRowsSelected() && "indeterminate")
                }
                onCheckedChange={(value) => table.toggleAllPageRowsSelected(!!value)}
                aria-label="Select all"
            />
        ),
        cell: ({ row }) => (
            <Checkbox
                checked={row.getIsSelected()}
                onCheckedChange={(value) => row.toggleSelected(!!value)}
                aria-label="Select row"
            />
        ),
        enableSorting: false,
        enableHiding: false,
    },
    {
        id: "id",
        accessorKey: "id",
        // data_log.id; Job Errors maps its rows to this id.
        header: "History ID",
    },
    {
        accessorKey: "start_time",
        header: ({ column }) => {
            return (
                <Button
                    variant="ghost"
                    onClick={() => column.toggleSorting(column.getIsSorted() === "asc")}
                >
                    Start Time
                    <ArrowUpDown className="ml-2 h-4 w-4" />
                </Button>
            )
        },
        cell: ({ row }) => prettyPrintDate(row.getValue("start_time")),
    },
    {
        id: "end_time",
        accessorKey: "end_time",
        header: ({ column }) => {
            return (
                <Button
                    variant="ghost"
                    onClick={() => column.toggleSorting(column.getIsSorted() === "asc")}
                >
                    End Time
                    <ArrowUpDown className="ml-2 h-4 w-4" />
                </Button>
            )
        },
        cell: ({ row, table }) => {
            if (row.getValue("failed")) {
                const ended = `(Failed) ${prettyPrintDate(row.getValue("end_time"))}`
                // The status column explains a failure. Hidden (a saved
                // column choice outlives the default), the reason goes here.
                const reason = table.getColumn("status")?.getIsVisible()
                    ? null
                    : row.original.failure_reason
                return reason ? withReason(ended, reason) : ended
            }
            if (row.getValue("completed")) {
                return prettyPrintDate(row.getValue("end_time"))
            }
            if (row.getValue("status") === -1) {
                return `(Stopped) ${prettyPrintDate(row.getValue("end_time"))}`
            }
            const totalProcessed: number = (row.getValue("image_files") as number) + (row.getValue("video_files") as number) + (row.getValue("other_files") as number)
            const remaining = row.getValue("total_remaining") as number
            return `ETA: ${estimateEta(row.getValue("start_time"),
                totalProcessed,
                remaining
            )}`
        },
    },
    {
        id: "duration",
        accessorKey: "duration",
        header: "Duration",
        cell: ({ row }) => prettyPrintDurationBetweenDates(
            row.getValue("start_time"),
            row.getValue("end_time")
            || new Date().toISOString()
        ),
    },
    {
        id: "progress",
        header: "Progress",
        cell: ({ row }) => {
            const totalProcessed: number = (row.getValue("image_files") as number) + (row.getValue("video_files") as number) + (row.getValue("other_files") as number)
            if (row.getValue("completed") && !row.getValue("failed")) {
                return `${totalProcessed}/${totalProcessed}`
            }
            const remaining = row.getValue("total_remaining") as number
            return `${totalProcessed}/${totalProcessed + remaining}`
        },
    },
    {
        id: "percentage",
        header: "Percentage",
        cell: ({ row }) => {
            const totalProcessed: number = (row.getValue("image_files") as number) + (row.getValue("video_files") as number) + (row.getValue("other_files") as number)
            if (row.getValue("completed") && !row.getValue("failed")) {
                return `100%`
            }
            const remaining = row.getValue("total_remaining") as number
            const perc = (totalProcessed / (totalProcessed + remaining)) * 100
            return `${perc.toFixed(1)}%`
        },
    },
    {

        accessorKey: "type",
        header: ({ column }) => {
            return (
                <Button
                    variant="ghost"
                    onClick={() => column.toggleSorting(column.getIsSorted() === "asc")}
                >
                    Type
                    <ArrowUpDown className="ml-2 h-4 w-4" />
                </Button>
            )
        },
    },
    {
        accessorKey: "setter",
        header: ({ column }) => {
            return (
                <Button
                    variant="ghost"
                    onClick={() => column.toggleSorting(column.getIsSorted() === "asc")}
                >
                    Model
                    <ArrowUpDown className="ml-2 h-4 w-4" />
                </Button>
            )
        },
    },
    {
        id: "saved_data",
        accessorKey: "items_in_db",
        header: ({ column }) => {
            return (
                <Button
                    variant="ghost"
                    onClick={() => column.toggleSorting(column.getIsSorted() === "asc")}
                >
                    Saved Data
                    <ArrowUpDown className="ml-2 h-4 w-4" />
                </Button>
            )
        },
    },
    {
        accessorKey: "batch_size",
        header: "Max Batch Size",
        // The log column is NOT NULL, so a job that ran on auto stored 0.
        cell: ({ row }) => formatMaxBatchSize(row.original.batch_size),
    },
    {
        accessorKey: "threshold",
        header: "Threshold",
    },
    {
        id: "data_load_time",
        accessorKey: "data_load_time",
        header: ({ column }) => {
            return (
                <Button
                    variant="ghost"
                    onClick={() => column.toggleSorting(column.getIsSorted() === "asc")}
                >
                    Data Load Time
                    <ArrowUpDown className="ml-2 h-4 w-4" />
                </Button>
            )
        },
        cell: ({ row }) => prettyPrintDuration(
            row.getValue("data_load_time")
        ),
    },
    {
        id: "inference_time",
        accessorKey: "inference_time",
        header: ({ column }) => {
            return (
                <Button
                    variant="ghost"
                    onClick={() => column.toggleSorting(column.getIsSorted() === "asc")}
                >
                    Inference Time
                    <ArrowUpDown className="ml-2 h-4 w-4" />
                </Button>
            )
        },
        cell: ({ row }) => prettyPrintDuration(
            row.getValue("inference_time")
        ),
    },
    {
        accessorKey: "image_files",
        header: "Image Files",
    },
    {
        accessorKey: "video_files",
        header: "Video Files",
    },
    {
        accessorKey: "other_files",
        header: "Other Files",
    },
    {
        id: "data_segments",
        accessorKey: "total_segments",
        header: ({ column }) => {
            return (
                <Button
                    variant="ghost"
                    onClick={() => column.toggleSorting(column.getIsSorted() === "asc")}
                >
                    Data Segments
                    <ArrowUpDown className="ml-2 h-4 w-4" />
                </Button>
            )
        },
    },
    {
        id: "errors",
        accessorKey: "errors",
        header: "Errors",
        // The split is what tells "the library has some bad files" apart from
        // "this job was broken": the input half is media the ledger has a
        // verdict on (see the Failed Files card), the rest is systemic.
        cell: ({ row }) => {
            const errors = row.getValue("errors") as number
            const inputErrors = row.original.input_errors
            if (errors === 0 || !inputErrors) {
                return errors
            }
            return `${errors} (${inputErrors} input)`
        },
    },
    {
        accessorKey: "total_remaining",
        header: "Remaining Unprocessed",
    },
    {
        accessorKey: "completed",
        header: "Completed",
    },
    {
        accessorKey: "failed",
        header: "Failed",
    },
    {
        id: "status",
        accessorKey: "status",
        header: ({ column }) => {
            return (
                <Button
                    variant="ghost"
                    onClick={() => column.toggleSorting(column.getIsSorted() === "asc")}
                >
                    Status
                    <ArrowUpDown className="ml-2 h-4 w-4" />
                </Button>
            )
        },
        // Prefer the recorded `outcome` (`completed` alone shows a partial job as
        // "Completed"); older rows and running jobs carry "running" and fall through.
        // The reason is the only place a job-level failure (a model that
        // could not load, every item failing) is explained.
        cell: ({ row }) => {
            const label = jobStatusLabel(row.original, row.getValue("status"))
            const reason = row.original.failure_reason
            return reason ? withReason(label, reason) : label
        },
    }
]

function withReason(label: string, reason: string) {
    return (
        <div className="min-w-48 max-w-md whitespace-normal">
            <div>{label}</div>
            <div className="break-words text-xs text-gray-400">{reason}</div>
        </div>
    )
}

function jobStatusLabel(row: components["schemas"]["LogRecord"], status: unknown) {
    switch (row.outcome) {
        case "completed": return "Completed"
        case "partial": return "Partly done"
        case "failed": return "Failed"
        case "cancelled": return "Cancelled"
    }
    return row.completed ? "Completed" :
        row.failed ? "Failed" :
            status === -1 ? "Stopped" :
                "Processing"
}
