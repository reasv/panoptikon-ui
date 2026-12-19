import { jobDefaults, modelCaps } from "@/lib/jobSettings"
import { useConfigQuery, useConfigSettled } from "@/lib/useSystemConfig"
import { $api } from "@/lib/api"
import { useSelectedDBs } from "@/lib/state/database"
import { keepPreviousData, useQueryClient } from "@tanstack/react-query"
import { DataTable } from "@/components/table/dataTable"
import { ScrollArea, ScrollBar } from "@/components/ui/scroll-area"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import {
    Group,
    InputObject,
    modelColumns,
    transformData,
} from "@/components/table/columns/models"
import React from "react"
import { RowSelectionState } from "@tanstack/react-table"
import { Button } from "@/components/ui/button"
import { useToast } from "@/components/ui/use-toast"
import { ModelConfig, useCronJobSchedule } from "./ModelConfig"
import { submitJobOnce } from "./submitJobOnce"
import { useExtractionGroupTabs } from "@/lib/state/ScanTabs"
import { splitByFirstSlash } from "../SearchTypeSelector"
import { dataSettersColumns } from "../table/columns/dataSetters"
import Link from "next/link"
import { missingRequiredExternalInputs, useExternalInputs } from "@/components/external-inputs"
import { useClientConfig } from "@/lib/useClientConfig"

export function GroupList() {
    const { data } = $api.useQuery(
        "get",
        "/api/inference/metadata",
        {
            placeholderData: keepPreviousData,
        },
    )

    const groups = data ? transformData(data as any as InputObject) : []
    return groups.length > 0 ? (<GroupListInnner groups={groups} />) : null
}

function GroupListInnner(
    { groups }: { groups: Group[] }
) {
    const groupNames = groups.map((group) => group.group_name)
    const [selectedTab, setSelectedTab] = useExtractionGroupTabs()
    const currentTab = (selectedTab && (selectedTab === "datasetters" || groupNames.includes(selectedTab))) ? selectedTab : groups[0].group_name
    return <Tabs
        value={currentTab}
        onValueChange={(value) => setSelectedTab(value)}
        defaultValue={groups[0].group_name}
        className="rounded-lg border p-4 mt-4"
    >
        <TabsList>
            {groups.map((group) => (
                <TabsTrigger key={group.group_name} value={group.group_name}>
                    {group.name}
                </TabsTrigger>
            ))}
            <TabsTrigger key={"ds"} value={"datasetters"}>
                With Existing Data
            </TabsTrigger>
        </TabsList>
        {groups.map((group) => (
            <GroupTab key={group.group_name} group={group} />
        ))}
        <ExistingDataTab key={"ds"} groups={groups} />
    </Tabs>
}

function ClapRebuildHelp() {
    return (
        <details className="mt-3 text-wrap rounded-md border p-3 text-sm">
            <summary className="cursor-pointer font-medium">Rebuilding older CLAP audio embeddings</summary>
            <p className="mt-2">
                Earlier releases used 16 kHz audio where CLAP expects 48 kHz. A rescan skips existing results.
                If this index contains those older embeddings, back it up first. In CLAP Audio Embeddings,
                select only the affected models and choose <strong>Delete Data From Selected</strong>.
                Select them again and choose <strong>Run Job(s) for Selected</strong>.
                Repeat for each affected index.
            </p>
        </details>
    )
}

export function GroupTab({ group }: { group: Group }) {
    // Keyed by inference ID (getRowId below), not row index, so a refetched
    // model list cannot shift the selection onto another model.
    const [selected, setSelected] = React.useState<RowSelectionState>({})
    const selectedValues = group.inference_ids.filter(
        (model) => selected[model.inference_id] === true,
    )
    const queryClient = useQueryClient()
    const { toast } = useToast()
    const [dbs] = useSelectedDBs()
    // A job resolves its caps from the stored config: never start one while
    // the shown caps are not yet stored, or not yet reread.
    const { settled, settledNow } = useConfigSettled(dbs)
    const externalInputs = useExternalInputs()
    const clientConfig = useClientConfig()
    const selectedInferenceIds = selectedValues.map((model) => `${group.group_name}/${model.inference_id}`)
    const missingInputs = missingRequiredExternalInputs(externalInputs.data, selectedInferenceIds)
    const requirementsMissing = missingInputs.length > 0
    // Unavailable models stay selectable so their existing data can be
    // deleted; only running and scheduling them is blocked.
    const unavailableSelected = selectedValues.some((model) => model.unavailable)
    const runJob = $api.useMutation("post", "/api/jobs/data/extraction", {
        onSuccess: () => {
            queryClient.invalidateQueries({
                queryKey: ["get", "/api/jobs/queue"],
            })
            toast({
                title: "Jobs Scheduled",
                description: "The selected jobs have been scheduled.",
            })
            setSelected({})
        },
    })
    const deleteData = $api.useMutation("delete", "/api/jobs/data/extraction", {
        onSuccess: () => {
            queryClient.invalidateQueries({
                queryKey: ["get", "/api/jobs/queue"],
            })
            toast({
                title: "Deletion queued",
                description: "The selected models’ data will be removed from this index.",
            })
            setSelected({})
        },
    })
    const running = React.useRef(false)
    const deleting = React.useRef(false)
    const runSelected = () => {
        if (!selectedInferenceIds.length || !settledNow()) return
        submitJobOnce(running, runJob.mutateAsync, {
            params: {
                query: {
                    ...dbs,
                    // The server resolves saved caps and thresholds per model.
                    // A group-wide request value would override those choices.
                    inference_ids: selectedInferenceIds,
                },
            },
        })
    }
    const deleteSelected = () => {
        if (!selectedInferenceIds.length) return
        submitJobOnce(deleting, deleteData.mutateAsync, {
            params: {
                query: {
                    ...dbs,
                    inference_ids: selectedInferenceIds,
                },
            },
        })
    }
    const { data } = useConfigQuery(dbs)
    const defaults = jobDefaults(data?.job_settings ?? [], group.group_name)
    const modelConfig = {
        ...defaults,
        default_threshold: defaults.default_threshold ?? group.default_threshold,
    }
    const addToSchedule = useCronJobSchedule(group, () => setSelected({}))
    const ownCaps = modelCaps(data?.job_settings ?? [], group.group_name)
    return (
        <TabsContent value={group.group_name}>
            <ScrollArea className="max-w-[97vw] whitespace-nowrap">
                <div className="p-4">
                    <p className="text-wrap">{group.description}</p>
                    {group.group_name === "clap" && <ClapRebuildHelp />}
                    <p className="text-wrap mt-3 text-gray-400">
                        Select one or more models and click on "Run Job(s) for Selected" in
                        order to schedule batch job(s) to generate index data for your files
                        using the selected models.
                        <br />
                        "Delete Data From Selected" will remove the data previously
                        generated by the selected models.
                        <br />
                        "Add to Cron Schedule" will add the model to the list of models to be
                        run on a schedule (enable in the scan settings).
                    </p>
                    {data && <ModelConfig
                        modelConfig={modelConfig}
                        overrides={ownCaps.length}
                    />}
                    {/* resolve_job_defaults: a model's own cap replaces the group's, higher or lower. */}
                    {ownCaps.length > 0 && <p className="text-wrap text-sm text-muted-foreground mt-4 mb-4">
                        Own max batch size, used instead of the group's:{" "}
                        {ownCaps.map(([id, cap]) => `${id.startsWith(`${group.group_name}/`) ? id.slice(group.group_name.length + 1) : id} ${cap}`).join(", ")}
                    </p>}
                    {requirementsMissing && <div className="mb-4 rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm"><p className="font-medium text-destructive">The selected model configuration is incomplete.</p><p className="mt-1 text-muted-foreground">Supply the required external values before running or scheduling these models.</p>{clientConfig.data?.desktopManaged ? <Link className="mt-2 inline-block font-medium text-primary underline underline-offset-4" href="/desktop/configuration">Open Additional configuration</Link> : <p className="mt-2">Configure the declared environment variables on the Inferio host.</p>}</div>}
                    {unavailableSelected && <div className="mb-4 rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm"><p className="font-medium text-destructive">The selection includes models not available on this system.</p><p className="mt-1 text-muted-foreground">They cannot be run or scheduled here, but data they generated previously can still be deleted.</p></div>}
                    <DataTable
                        setRowSelection={setSelected}
                        rowSelection={selected}
                        storageKey={"groupTable"}
                        data={group.inference_ids || []}
                        getRowId={(model) => model.inference_id}
                        columns={modelColumns}
                        filterColumn="description"
                        filterPlaceholder="Search description..."
                        header={
                            <>
                                <Button
                                    disabled={selectedValues.length === 0 || requirementsMissing || unavailableSelected || !settled || runJob.isPending}
                                    variant="outline"
                                    onClick={() => runSelected()}
                                >
                                    Run Job(s) for Selected
                                </Button>
                                <Button
                                    disabled={selectedValues.length === 0 || deleteData.isPending}
                                    className="ml-4"
                                    variant="destructive"
                                    onClick={() => deleteSelected()}
                                >
                                    Delete Data From Selected
                                </Button>
                                <Button
                                    disabled={selectedValues.length === 0 || requirementsMissing || unavailableSelected}
                                    className="ml-4 mr-4"
                                    variant="outline"
                                    onClick={() => addToSchedule(selectedInferenceIds)}
                                >
                                    Add to Cron Schedule
                                </Button>
                            </>
                        }
                    />
                </div>
                <ScrollBar orientation="horizontal" />
            </ScrollArea>
        </TabsContent>
    )
}

export function ExistingDataTab({ groups }: { groups: Group[] }) {
    const queryClient = useQueryClient()
    const { toast } = useToast()
    const [dbs] = useSelectedDBs()
    // Keyed by setter name (getRowId below): the list polls, and a run that
    // adds or removes a setter must not move the selection onto another one,
    // or Delete would remove the wrong model's data.
    const [selected, setSelected] = React.useState<RowSelectionState>({})
    const { settled, settledNow } = useConfigSettled(dbs)
    const setterData = $api.useQuery("get", "/api/jobs/data/setters/total",
        {
            params: {
                query: dbs,
            },
        },
        {
            refetchInterval: 2500,
            placeholderData: keepPreviousData,
        },
    )
    // Cast restores the schema's tuple type: openapi-fetch >=0.17 runs
    // response data through Readable<T>, which flattens tuples to unions.
    const setters = (setterData.data?.total_counts || []) as [string, number][]
    const selectedValues = setters.filter(
        ([setter]) => selected[setter] === true,
    )
    const jobConfigQuery = useConfigQuery(dbs)
    const jobConfigs = jobConfigQuery.data?.job_settings || []

    const setterList = setters.map(([setter, count]) => {
        const [group_name, inference_id] = splitByFirstSlash(setter)
        const config = jobDefaults(jobConfigs, group_name, setter)
        const groupData = groups.find(
            (group) => group.group_name === group_name,
        )
        const description = groupData?.inference_ids.find(
            (model) => model.inference_id === inference_id,
        )?.description
        return {
            setter,
            count,
            description,
            // User-set caps only; none means auto (null).
            batch_size: config.default_batch_size,
            threshold: config.default_threshold ?? groupData?.default_threshold ?? undefined,
        }
    })

    const runJob = $api.useMutation("post", "/api/jobs/data/extraction", {
        onSuccess: () => {
            queryClient.invalidateQueries({
                queryKey: ["get", "/api/jobs/queue"],
            })
            toast({
                title: "Jobs Scheduled",
                description: "The selected jobs have been scheduled.",
            })
            setSelected({})
        },
    })
    const deleteData = $api.useMutation("delete", "/api/jobs/data/extraction", {
        onSuccess: () => {
            queryClient.invalidateQueries({
                queryKey: ["get", "/api/jobs/queue"],
            })
            toast({
                title: "Deletion queued",
                description: "The selected models’ data will be removed from this index.",
            })
            setSelected({})
        },
    })
    const running = React.useRef(false)
    const deleting = React.useRef(false)
    const runSelected = () => {
        if (!selectedValues.length || !settledNow()) return
        submitJobOnce(running, runJob.mutateAsync, {
            params: {
                query: {
                    ...dbs,
                    inference_ids: selectedValues.map(
                        ([setter, count]) => setter,
                    )
                },
            },
        })
    }
    const deleteSelected = () => {
        if (!selectedValues.length) return
        submitJobOnce(deleting, deleteData.mutateAsync, {
            params: {
                query: {
                    ...dbs,
                    inference_ids: selectedValues.map(
                        ([setter, count]) => setter,
                    ),
                },
            },
        })
    }
    return (
        <TabsContent value={"datasetters"}>
            <ScrollArea className="max-w-[97vw] whitespace-nowrap">
                <div className="p-4">
                    <p className="text-wrap">
                        These are the models that have previously been run on your data and have
                        generated index data currently stored in the database.
                        You can use this list to quickly re-run jobs or delete data.
                        Configure the max batch size and threshold for each model in the individual group tabs.
                    </p>
                    {setters.some(([setter, count]) => count > 0 && setter.startsWith("clap/")) && <ClapRebuildHelp />}
                    <p className="text-wrap mt-3 text-gray-400">
                        Select one or more models and click on "Run Job(s) for Selected" in
                        order to schedule batch job(s) to generate index data for your files
                        using the selected models.
                        <br />
                        "Delete Data From Selected" will remove the data previously
                        generated by the selected models.
                    </p>
                    <DataTable
                        setRowSelection={setSelected}
                        rowSelection={selected}
                        storageKey={"dataSettersTable"}
                        data={setterList}
                        getRowId={(row) => row.setter}
                        columns={dataSettersColumns}
                        filterColumn="description"
                        filterPlaceholder="Search description..."
                        defaultColumnVisibility={
                            { description: false }
                        }
                        header={
                            <>
                                <Button
                                    disabled={selectedValues.length === 0 || !settled || runJob.isPending}
                                    variant="outline"
                                    onClick={() => runSelected()}
                                >
                                    Run Job(s) for Selected
                                </Button>
                                <Button
                                    disabled={selectedValues.length === 0 || deleteData.isPending}
                                    className="ml-4"
                                    variant="destructive"
                                    onClick={() => deleteSelected()}
                                >
                                    Delete Data From Selected
                                </Button>
                            </>
                        }
                    />
                </div>
                <ScrollBar orientation="horizontal" />
            </ScrollArea>
        </TabsContent>
    )
}
