import { $api } from "@/lib/api"
import { useSelectedDBs } from "@/lib/state/database"
import { useToast } from "../ui/use-toast"
import { keepPreviousData, useQueryClient } from "@tanstack/react-query"
import { FilterContainer } from "../sidebar/base/FilterContainer"
import { SwitchFilter } from "../sidebar/base/SwitchFilter"
import { Label } from "../ui/label"
import { Input } from "../ui/input"
import { Button } from "../ui/button"
import { Save } from "lucide-react"
import React, { useEffect } from "react"
import { ScrollArea, ScrollBar } from "../ui/scroll-area"
import { DataTable } from "../table/dataTable"
import { RowSelectionState } from "@tanstack/react-table"
import { scheduleColumns } from "../table/columns/scheduled"
import { scheduledBatchSize } from "@/lib/jobSettings"
import { CronSelection, cronRowId, followCronSelection, tickedCronIndices, withoutCronJobs } from "@/lib/cronRows"
import { systemConfigKey, useConfigSettled, useSystemConfig } from "@/lib/useSystemConfig"
import { useClientConfig } from "@/lib/useClientConfig"
import { MultiBoxResponsive } from "../multiCombobox"
import { submitJobOnce } from "./submitJobOnce"
import {
    THUMBNAIL_FORMAT_OPTIONS,
    effectiveThumbnailFormats,
    mergeThumbnailFormats,
    toggledThumbnailFormats,
} from "@/lib/thumbnailFormats"

function formatRunTime(time: string | null | undefined) {
    if (!time) {
        return "—"
    }
    const parsed = new Date(time)
    return isNaN(parsed.getTime()) ? time : parsed.toLocaleString()
}

export function Config() {
    const [dbs] = useSelectedDBs()
    const { config: data, changeConfig } = useSystemConfig()
    const clientConfig = useClientConfig()
    const queryClient = useQueryClient()
    const { toast } = useToast()
    const { data: schedule } = $api.useQuery(
        "get",
        "/api/jobs/cronjob/schedule",
        {
            params: {
                query: dbs,
            },
        },
        {
            placeholderData: keepPreviousData,
            // next_run/last_run move on their own as the scheduler fires.
            refetchInterval: 30000,
        },
    )
    const [cronInputValue, setCronInputValue] = React.useState('')
    // Follow the saved string only. Any other save refetches `data`, and
    // must not wipe a string being typed or one the server refused.
    const savedCron = data?.cron_schedule
    useEffect(() => {
        if (savedCron !== undefined) {
            setCronInputValue(savedCron)
        }
    }, [savedCron])
    const { settled, settledNow } = useConfigSettled(dbs)

    // The gateway's cron parser is the source of truth for validity; the
    // schedule endpoint reports it after every save.
    const cronInvalid = schedule !== undefined && !schedule.valid
    const changeCron = async () => {
        changeConfig((currentConfig) => ({
            ...currentConfig,
            cron_schedule: cronInputValue,
        }))
    }
    // One row per entry, keyed by index (lib/cronRows.ts): duplicate
    // entries are separate schedules. A change that could move an entry
    // under a tick clears the ticks, so a refetch cannot shift them.
    const cronJobs = data?.cron_jobs || []
    const [selection, setSelection] = React.useState<CronSelection>({ jobs: [], rows: {} })
    const shownSelection = followCronSelection(selection, cronJobs)
    if (shownSelection !== selection) setSelection(shownSelection)
    const setSelected = (change: RowSelectionState | ((old: RowSelectionState) => RowSelectionState)) =>
        setSelection((old) => {
            const rows = followCronSelection(old, cronJobs).rows
            return { jobs: cronJobs, rows: typeof change === "function" ? change(rows) : change }
        })
    const cronRows = cronJobs.map((job) => ({ ...job, batch_label: scheduledBatchSize(job, data?.job_settings ?? []) }))
    const selectedIndices = tickedCronIndices(shownSelection.rows, cronJobs.length)
    const cancelSelected = () => {
        const shown = cronJobs, indices = selectedIndices
        setSelection({ jobs: cronJobs, rows: {} })
        changeConfig((currentConfig) => {
            const kept = withoutCronJobs(currentConfig.cron_jobs ?? [], shown, indices)
            if (kept === null) {
                // Skipping the PUT also skips its onSettled refetch. Refresh
                // the database that was shown when the removal was queued.
                void queryClient.invalidateQueries({ queryKey: systemConfigKey(dbs) })
                toast({
                    title: "Nothing was removed",
                    description: "The cron schedule changed since it was shown. Select the entries again.",
                    variant: "destructive",
                })
                return null
            }
            return { ...currentConfig, cron_jobs: kept }
        }, { removeCronJobs: indices })
    }
    const cronjobRunMut = $api.useMutation(
        "post",
        "/api/jobs/cronjob/run",
        {
            onSuccess: () => {
                queryClient.invalidateQueries({
                    queryKey: ["get", "/api/jobs/queue"],
                })
                toast({
                    title: "Running Cron Job",
                    description: "The jobs in the cron schedule have been queued",
                })
            },
        })
    const runningCron = React.useRef(false)
    const runCronJob = () => {
        if (!settledNow()) return
        submitJobOnce(runningCron, cronjobRunMut.mutateAsync, { params: { query: dbs } })
    }
    const maintenanceMut = $api.useMutation(
        "post",
        "/api/jobs/maintenance",
        {
            onSuccess: () => {
                queryClient.invalidateQueries({
                    queryKey: ["get", "/api/jobs/queue"],
                })
                toast({
                    title: "Database Maintenance",
                    description: "The maintenance job has been queued",
                })
            },
            // The gateway explains itself in `detail` (a 409 says a pass is
            // already running); transport failures have no body.
            onError: (error) => {
                const detail = (error as { detail?: string } | null)?.detail
                toast({
                    title: "Maintenance Failed",
                    description: detail || "The server rejected the request",
                    variant: "destructive",
                })
            },
        })
    const runMaintenance = () => {
        maintenanceMut.mutate({ params: { query: dbs } })
    }
    const guiKnownKeys = new Set([
        "remove_unavailable_files", "scan_images", "scan_video", "scan_audio", "scan_html", "scan_pdf",
        "detect_outros",
        "enable_cron_job", "cron_schedule", "cron_jobs", "job_settings", "included_folders", "excluded_folders",
        "preload_embedding_models", "prewarm_embedding_models", "continuous_filescan", "job_filters", "filescan_filter",
        "vector_quants", "thumbnail_formats",
    ])
    const thumbnailFormats = effectiveThumbnailFormats(data?.thumbnail_formats)
    const tomlOnlyKeys = data
        ? Object.keys(data as Record<string, unknown>).filter((key) => !guiKnownKeys.has(key))
        : []
    const hasTomlOnlyConfiguration = Boolean(
        data && (data.job_filters.length > 0 || data.filescan_filter || tomlOnlyKeys.length > 0),
    )
    return (
        <FilterContainer
            label="Scan Configuration"
            description="Change scan settings"
            storageKey="scanConfig"
        >
            {data ? <>
                {hasTomlOnlyConfiguration && <div className="mb-4 rounded-lg border border-amber-500/40 bg-amber-500/10 p-4 text-sm">
                    <p className="font-medium">This database also has advanced TOML configuration.</p>
                    <p className="mt-1 text-muted-foreground">These controls apply only the setting you change. Filters, comments, key order, and settings this UI does not understand are left in place.</p>
                    {tomlOnlyKeys.length > 0 && <p className="mt-2 font-mono text-xs text-muted-foreground">Additional keys: {tomlOnlyKeys.join(", ")}</p>}
                </div>}
                <div className='grid gap-4 grid-cols-1 lg:grid-cols-2 2xl:grid-cols-3 4xl:grid-cols-4'>
                    <SwitchFilter
                        label="Image Files"
                        description="Include Image Files in the scan"
                        value={data.scan_images}
                        onChange={(value) => changeConfig((currentConfig) => ({
                            ...currentConfig,
                            scan_images: value,
                        }))}
                    />
                    <SwitchFilter
                        label="Video Files"
                        description="Include Video Files in the scan"
                        value={data.scan_video}
                        onChange={(value) => changeConfig((currentConfig) => ({
                            ...currentConfig,
                            scan_video: value,
                        }))}
                    />
                    <SwitchFilter
                        label="Audio Files"
                        description="Include Audio Files in the scan"
                        value={data.scan_audio}
                        onChange={(value) => changeConfig((currentConfig) => ({
                            ...currentConfig,
                            scan_audio: value,
                        }))}
                    />
                    <SwitchFilter
                        label="PDF Files"
                        description="Include PDF Files in the scan"
                        value={data.scan_pdf}
                        onChange={(value) => changeConfig((currentConfig) => ({
                            ...currentConfig,
                            scan_pdf: value,
                        }))}
                    />
                    <SwitchFilter
                        label="HTML Files"
                        description={<>
                            <p>Include HTML Files in the scan</p>
                            {clientConfig.data?.desktopManaged === true && data.scan_html &&
                                <p className="mt-2 text-amber-700 dark:text-amber-300" role="note">
                                    HTML indexing requires an installed Chromium-based browser such as Chrome, Chromium, Brave, or Edge. Files are skipped until a compatible browser is available.
                                </p>}
                        </>}
                        value={data.scan_html}
                        onChange={(value) => changeConfig((currentConfig) => ({
                            ...currentConfig,
                            scan_html: value,
                        }))}
                    />
                    <SwitchFilter
                        label="Remove Unavailable Files"
                        description="After a scan, remove files from db if no longer present on disk"
                        value={data.remove_unavailable_files}
                        onChange={(value) => changeConfig((currentConfig) => ({
                            ...currentConfig,
                            remove_unavailable_files: value,
                        }))}
                    />
                    <SwitchFilter
                        label="TikTok Detection"
                        description="Detect TikTok end cards so thumbnails, AI and video playback skip them. Turning this off also stops serving already-detected end cards, which disables outro skip in the player"
                        value={data.detect_outros}
                        onChange={(value) => changeConfig((currentConfig) => ({
                            ...currentConfig,
                            detect_outros: value,
                        }))}
                    />
                    <div className="flex flex-col items-left rounded-lg border p-4 mt-4">
                        <div className="flex flex-row items-center justify-between">
                            <div className="space-y-0.5">
                                <Label className="text-base">Thumbnail Formats</Label>
                                <div className="text-gray-400">
                                    Which image formats the scan may store thumbnails in
                                </div>
                            </div>
                            <MultiBoxResponsive
                                options={THUMBNAIL_FORMAT_OPTIONS}
                                currentValues={thumbnailFormats}
                                placeholder="Formats"
                                maxDisplayed={2}
                                // AT LEAST ONE, ALWAYS. The server reads an empty
                                // list as the default rather than rejecting the
                                // save, so this is not a validation gate — it is
                                // the control declining to offer a selection whose
                                // meaning ("all of them, actually") contradicts
                                // what it would be showing.
                                //
                                // The refusal is measured against the MERGED list,
                                // not against the checkboxes: a database storing a
                                // format STRING this build does not model still has
                                // one after both boxes are cleared, so refusing
                                // there would be refusing something that is not
                                // empty. Non-string junk does not count — see
                                // `mergeThumbnailFormats`, which drops it.
                                //
                                // AND IT SAYS SO. A control that silently ignores
                                // a click reads as broken — the user clears the
                                // last box, the box stays checked, and nothing
                                // explains why. The toast is this page's own idiom
                                // for "the thing you asked for did not happen"
                                // (see the maintenance and cron mutations), and
                                // the help text below states the rule before the
                                // user has to meet it.
                                onSelectionChange={(values) => {
                                    const next = mergeThumbnailFormats(
                                        data?.thumbnail_formats, values)
                                    if (next.length === 0) {
                                        toast({
                                            title: "Thumbnail Formats",
                                            description: "At least one format must stay selected — thumbnails have to be stored in something.",
                                            // The page's own variant for "the
                                            // thing you asked for did not
                                            // happen" (see Maintenance
                                            // Failed): the two toasts that
                                            // merely CONFIRM a queued job are
                                            // the default, and a refusal that
                                            // looked like one of those would
                                            // read as a receipt.
                                            variant: "destructive",
                                        })
                                        return
                                    }
                                    // Apply the click to the config as stored when the
                                    // queued save runs, not to the list shown: an earlier
                                    // toggle may still be saving.
                                    changeConfig((currentConfig) => ({
                                        ...currentConfig,
                                        thumbnail_formats: toggledThumbnailFormats(
                                            currentConfig.thumbnail_formats, thumbnailFormats, values),
                                    }))
                                }}
                            />
                        </div>
                        <div className="text-gray-400 text-sm mt-2">
                            <p>
                                By default grid thumbnails are JPEG, which decodes
                                more than twice as fast per megapixel and is what a
                                screenful of cells is bound by. Full-size gallery
                                renditions of lossless originals (PNG, BMP, TIFF)
                                and every rendition of an image with transparent
                                pixels are WebP, which is far smaller at the same
                                quality and is the only one of the two with an
                                alpha channel.
                            </p>
                            <p className="mt-2">
                                Deselecting a format does not delete anything: the
                                renditions stored in the wrong format are rewritten
                                over the next scan, one decode per image. The
                                database file itself only shrinks after a
                                Database Maintenance pass reclaims the freed space.
                            </p>
                            <p className="mt-2">
                                At least one format must stay selected.
                            </p>
                        </div>
                    </div>
                    <SwitchFilter
                        label="Keep embedding models loaded"
                        description="Fastest searches, but keeps full model weights in system or GPU memory even while idle"
                        value={data.preload_embedding_models}
                        onChange={(value) => changeConfig((currentConfig) => ({
                            ...currentConfig,
                            preload_embedding_models: value,
                        }))}
                    />
                    <SwitchFilter
                        label="Prepare embedding worker code"
                        description="Reduces first-search import delay without loading model weights; still uses some system memory"
                        value={data.prewarm_embedding_models}
                        onChange={(value) => changeConfig((currentConfig) => ({
                            ...currentConfig,
                            prewarm_embedding_models: value,
                        }))}
                    />
                    <SwitchFilter
                        label="Enable Cron Job"
                        description="Enable the cron job to run the file scan and selected extraction jobs at regular intervals"
                        value={data.enable_cron_job}
                        onChange={(value) => changeConfig((currentConfig) => ({
                            ...currentConfig,
                            enable_cron_job: value,
                        }))}
                    />
                    <div className="flex flex-col items-left rounded-lg border p-4 mt-4">
                        <div className="flex flex-row items-center justify-between">
                            <div className="space-y-0.5">
                                <Label className="text-base">
                                    Cron String
                                </Label>
                                <div className="text-gray-400">
                                    Cron Schedule String
                                </div>
                            </div>
                        </div>
                        <div className="flex flex-row items-center space-x-2 mt-4 w-full justify-center">
                            <Input
                                minLength={3}
                                maxLength={16}
                                onChange={(e) => setCronInputValue(e.target.value)}
                                value={cronInputValue}
                                placeholder="Type a valid cron string like '0 3 * * *'" />
                            <Button title="Save Cron String" onClick={changeCron} variant="ghost" size="icon">
                                <Save className="h-4 w-4" />
                            </Button>
                        </div>
                        {cronInvalid ? (
                            <div className="text-destructive text-sm mt-2">
                                The saved schedule string is invalid; automatic runs are disabled until it is fixed
                            </div>
                        ) : (
                            <div className="text-gray-400 text-sm mt-2">
                                Next run: {data.enable_cron_job ? formatRunTime(schedule?.next_run) : "—"}
                                {" · "}
                                Last run: {formatRunTime(schedule?.last_run)}
                            </div>
                        )}
                    </div>
                    <div className="flex flex-col items-left rounded-lg border p-4 mt-4">
                        <div className="flex flex-row items-center justify-between">
                            <div className="space-y-0.5">
                                <Label className="text-base">Database Maintenance</Label>
                                <div className="text-gray-400">Recount tags, refresh query statistics, and reclaim free space</div>
                            </div>
                            <Button
                                title="Queue a database maintenance job"
                                variant="outline"
                                disabled={maintenanceMut.isPending}
                                onClick={runMaintenance}
                            >Run Now</Button>
                        </div>
                    </div>
                </div>
                <div className="flex flex-col items-left rounded-lg border p-4 mt-4">
                    <div className="flex flex-row items-center justify-between">
                        <div className="space-y-0.5">
                            <Label className="text-base">Cron Data Extraction Schedule</Label>
                            <div className="text-gray-400">These jobs will be run with the cronjob after the file scan</div>
                        </div>
                        <Button
                            title="Run the cron job immediately"
                            variant="outline"
                            disabled={!settled || cronjobRunMut.isPending}
                            onClick={runCronJob}
                        >Run Scheduled Jobs Now</Button>
                    </div>
                    <ScrollArea className="max-w-[97vw] whitespace-nowrap">
                        <DataTable
                            setRowSelection={setSelected}
                            rowSelection={shownSelection.rows}
                            storageKey="cronJobs"
                            data={cronRows}
                            getRowId={cronRowId}
                            columns={scheduleColumns}
                            header={
                                <Button
                                    disabled={selectedIndices.length === 0}
                                    variant="destructive"
                                    onClick={() => cancelSelected()}
                                >
                                    Remove Selected
                                </Button>
                            }
                        />
                        <ScrollBar orientation="horizontal" />
                    </ScrollArea>
                </div>
            </> : null}
        </FilterContainer>
    )
}
