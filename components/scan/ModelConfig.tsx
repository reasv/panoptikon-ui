import { updatedGroupSettings, scheduledJobs } from "@/lib/jobSettings"
import { saveSystemConfig, systemConfigKey } from "@/lib/useSystemConfig"
import { $api } from "@/lib/api"
import { useSelectedDBs } from "@/lib/state/database"
import { useQueryClient } from "@tanstack/react-query"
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
        modelConfig,
        overrides = 0,
    }: {
        modelConfig: components["schemas"]["JobSettings"],
        // Models in the group with their own saved cap.
        overrides?: number,
    }
) {
    const [dbs] = useSelectedDBs()
    const queryClient = useQueryClient()
    const { toast } = useToast()
    const changeSettings = $api.useMutation("put", "/api/jobs/config", {
        // The database the PUT went to, which may no longer be selected.
        onSettled: (_data, _error, variables) => {
            queryClient.invalidateQueries({ queryKey: systemConfigKey(variables.params?.query) })
        },
        onSuccess: () => {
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

    // The threshold slider keeps its own position. A new key after a
    // failed save remounts it at the saved value.
    const [thresholdRevision, setThresholdRevision] = React.useState(0)
    // Resolves whether the save landed, so optimistic controls can revert.
    // mutateAsync, not mutate: mutate's per-call callbacks fire only for
    // the newest call, so an earlier save would never settle.
    const setValues = async (change: { default_batch_size: number | null } | { default_threshold: number }) => {
        const target = dbs
        const result = await saveSystemConfig(
            target,
            (data) => ({
                ...data,
                job_settings: updatedGroupSettings(data.job_settings ?? [], modelConfig.group_name, change),
            }),
            (update) => changeSettings.mutateAsync({ ...update, params: { query: target } }),
        )
        if (result === "read-failed") {
            toast({ title: "Settings not saved", description: "Could not refresh job settings. Try again.", variant: "destructive" })
        }
        return result === "saved"
    }
    const setThreshold = async (value: number) => {
        if (!(await setValues({ default_threshold: value }))) {
            setThresholdRevision((revision) => revision + 1)
        }
    }

    return (
        <>
            <div className='grid gap-4 grid-cols-1 lg:grid-cols-2'>
                {modelConfig.default_threshold !== undefined && modelConfig.default_threshold !== null && <ConfidenceFilter
                    key={thresholdRevision}
                    label="Confidence Threshold"
                    description="Lower values will produce more data. At 0 each model uses its own default."
                    min={0}
                    max={1}
                    confidence={modelConfig.default_threshold}
                    setConfidence={(value) => void setThreshold(value)}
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
                    overrides={overrides}
                />
            </FilterContainer>
        </>
    )
}


export function useCronJobSchedule(group: Group, onSaved: () => void) {
    const [dbs] = useSelectedDBs()
    const queryClient = useQueryClient()
    const { toast } = useToast()
    const saveFailed = (error?: unknown) => toast({
        title: "Schedule not saved",
        description: (error as { detail?: string } | null)?.detail || "Could not update the job settings. Try again.",
        variant: "destructive",
    })
    const changeSettings = $api.useMutation("put", "/api/jobs/config", {
        onError: saveFailed,
        onSettled: (_data, _error, variables) => {
            queryClient.invalidateQueries({ queryKey: systemConfigKey(variables.params?.query) })
        },
        onSuccess: () => {
            onSaved()
            toast({
                title: "Settings Updated",
                description: "The changes have been applied",
            })
        },
    })
    // Never rejects: a failed write is reported by onError.
    const addToSchedule = async (ids: string[]) => {
        const target = dbs
        const result = await saveSystemConfig(
            target,
            (data) => ({ ...data, cron_jobs: scheduledJobs(data, group, ids) }),
            (update) => changeSettings.mutateAsync({ ...update, params: { query: target } }),
        )
        if (result === "read-failed") saveFailed()
    }
    return addToSchedule
}
