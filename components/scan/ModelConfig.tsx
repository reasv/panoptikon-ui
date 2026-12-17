import { updatedGroupSettings, scheduledJobs } from "@/lib/jobSettings"
import { $api } from "@/lib/api"
import { useSelectedDBs } from "@/lib/state/database"
import { keepPreviousData, useQueryClient } from "@tanstack/react-query"
import {
    Group,
} from "@/components/table/columns/models"
import React from "react"
import { useToast } from "@/components/ui/use-toast"
import { components } from "@/lib/panoptikon"
import { ConfidenceFilter } from "@/components/sidebar/options/confidenceFilter"
import { MaxBatchSize } from "@/components/scan/MaxBatchSize"
import { FilterContainer } from "@/components/sidebar/base/FilterContainer"

export function ModelConfig(
    {
        modelConfig
    }: {
        modelConfig: components["schemas"]["JobSettings"],
    }
) {
    const [dbs] = useSelectedDBs()
    const queryClient = useQueryClient()
    const { toast } = useToast()
    const changeSettings = $api.useMutation("put", "/api/jobs/config", {
        onSuccess: () => {
            queryClient.invalidateQueries({
                queryKey: [
                    "get",
                    "/api/jobs/config",
                    {
                        params: {
                            query: dbs,
                        },
                    }
                ],
            })
            toast({
                title: "Settings Updated",
                description: "The changes have been applied",
            })
        },
        onError: (error) => {
            const detail = (error as { detail?: string } | null)?.detail
            toast({
                title: "Settings not saved",
                description: detail || "The server rejected the request",
                variant: "destructive",
            })
        },
    })
    const { refetch } = $api.useQuery(
        "get",
        "/api/jobs/config",
        {
            params: {
                query: dbs,
            },
        },
        {
            placeholderData: keepPreviousData,
        },
    )

    // Resolves whether the save landed, so optimistic controls can revert.
    const setValues = async (change: { default_batch_size: number | null } | { default_threshold: number }): Promise<boolean> => {
        const { data, isError } = await refetch()
        if (isError || !data) {
            toast({ title: "Settings not saved", description: "Could not refresh job settings. Try again.", variant: "destructive" })
            return false
        }
        // Add the new config
        return await new Promise<boolean>((resolve) => {
            changeSettings.mutate({
                body: {
                    ...data,
                    job_settings: updatedGroupSettings(data.job_settings ?? [], modelConfig.group_name, change),
                },
                params: { query: dbs }
            }, {
                onSuccess: () => resolve(true),
                onError: () => resolve(false),
            })
        })
    }

    return (
        <>
            <div className='grid gap-4 grid-cols-1 lg:grid-cols-2'>
                {modelConfig.default_threshold !== undefined && modelConfig.default_threshold !== null && <ConfidenceFilter
                    label="Confidence Threshold"
                    description="Lower values will produce more data"
                    min={0}
                    max={1}
                    confidence={modelConfig.default_threshold}
                    setConfidence={(value) => setValues({ default_threshold: value })}
                />}
            </div>
            {/* Collapsed by default: auto suits almost everyone. */}
            <FilterContainer
                label="Advanced"
                description="Batch size limits for this model group"
                storageKey={`modelConfigAdvanced-${modelConfig.group_name}`}
            >
                <MaxBatchSize
                    value={modelConfig.default_batch_size}
                    setValue={(value) => setValues({ default_batch_size: value })}
                />
            </FilterContainer>
        </>
    )
}


export function useCronJobSchedule(group: Group, onSaved: () => void) {
    const [dbs] = useSelectedDBs()
    const queryClient = useQueryClient()
    const { toast } = useToast()
    const saveFailed = () => toast({
        title: "Schedule not saved",
        description: "Could not update the job settings. Try again.",
        variant: "destructive",
    })
    const changeSettings = $api.useMutation("put", "/api/jobs/config", {
        onError: saveFailed,
        onSuccess: () => {
            onSaved()
            queryClient.invalidateQueries({
                queryKey: [
                    "get",
                    "/api/jobs/config",
                    {
                        params: {
                            query: dbs,
                        },
                    }
                ],
            })
            toast({
                title: "Settings Updated",
                description: "The changes have been applied",
            })
        },
    })
    const { refetch } = $api.useQuery(
        "get",
        "/api/jobs/config",
        {
            params: {
                query: dbs,
            },
        },
        {
            placeholderData: keepPreviousData,
        },
    )
    const addToSchedule = async (ids: string[]) => {
        const { data, isError } = await refetch()
        if (isError || !data) return saveFailed()
        changeSettings.mutate({
            body: {
                ...data,
                cron_jobs: scheduledJobs(data, group, ids),
            },
            params: { query: dbs }
        })
    }
    return addToSchedule
}
