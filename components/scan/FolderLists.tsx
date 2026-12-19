import { $api } from "@/lib/api"
import { useSelectedDBs } from "@/lib/state/database"
import { useQueryClient } from "@tanstack/react-query"
import React, { useEffect } from "react"
import { Button } from "@/components/ui/button"
import { Textarea } from "@/components/ui/textarea"
import { useToast } from "@/components/ui/use-toast"
import { Label } from "../ui/label"
import { useConfigSettled, useSystemConfig } from "@/lib/useSystemConfig"

export function FolderLists() {
    const [dbs] = useSelectedDBs()
    const queryClient = useQueryClient()
    // Local state for editable folder paths
    const [includedFolders, setIncludedFolders] = React.useState("")
    const [excludedFolders, setExcludedFolders] = React.useState("")
    const { toast } = useToast()

    const rescan = $api.useMutation("post", "/api/jobs/folders/rescan", {
        onSuccess: () => {
            queryClient.invalidateQueries({
                queryKey: [
                    "get",
                    "/api/jobs/folders",
                    {
                        params: {
                            query: dbs,
                        },
                    },
                ],
            })
            queryClient.invalidateQueries({
                queryKey: ["get", "/api/jobs/queue"],
            })
            toast({
                title: "Folder Rescan Queued",
                description: "The folders will be rescanned once the job is executed",
            })
        },
    })
    const { config: data, changeConfig } = useSystemConfig()
    // A rescan reads the stored folders: wait for a folder save to land.
    const { settled, settledNow } = useConfigSettled(dbs)
    // Reset the text only when the saved lists change. Any other config save
    // refetches `data`, and must not wipe an edit in progress. A database
    // switch remounts this form (ScanInternal).
    const loaded = data !== undefined
    const savedIncluded = (data?.included_folders ?? []).join("\n")
    const savedExcluded = (data?.excluded_folders ?? []).join("\n")
    useEffect(() => {
        if (loaded) {
            setIncludedFolders(savedIncluded)
            setExcludedFolders(savedExcluded)
        }
    }, [loaded, savedIncluded, savedExcluded])

    const updateFolders = async () => {
        changeConfig((currentConfig) => {
            return {
                ...currentConfig,
                included_folders: includedFolders
                    .split("\n")
                    .map((line) => line.trim())
                    .filter((line) => line !== ""),
                excluded_folders: excludedFolders
                    .split("\n")
                    .map((line) => line.trim())
                    .filter((line) => line !== ""),
            }
        })
    }

    const rescanFolders = () => {
        if (!settledNow()) return
        rescan.mutate({
            params: {
                query: dbs,
            },
        })
    }

    return (
        <div className="rounded-lg border p-4 mb-4 mt-4">
            <div className='grid gap-4 grid-cols-1 lg:grid-cols-2'>
                <div className="flex flex-col items-left">
                    <div className="flex flex-row items-center justify-between">
                        <div className="space-y-0.5">
                            <Label className="text-base">
                                Included Directories
                            </Label>
                            <div className="text-gray-400">
                                These folders will be scanned for files
                            </div>
                        </div>
                    </div>
                    <div className="flex flex-row items-center space-x-2 mt-4 w-full justify-center">
                        <Textarea
                            className="min-h-40"
                            placeholder="One path per line. These folders will be scanned for files."
                            value={includedFolders}
                            onChange={(e) => setIncludedFolders(e.target.value)}
                        />
                    </div>
                </div>
                <div className="flex flex-col items-left">
                    <div className="flex flex-row items-center justify-between">
                        <div className="space-y-0.5">
                            <Label className="text-base">
                                Excluded Directories
                            </Label>
                            <div className="text-gray-400">
                                These folders will be excluded from the scan
                            </div>
                        </div>
                    </div>
                    <div className="flex flex-row items-center space-x-2 mt-4 w-full justify-center">
                        <Textarea
                            className="min-h-40"
                            placeholder="One path per line. These folders will be excluded from the scan."
                            value={excludedFolders}
                            onChange={(e) => setExcludedFolders(e.target.value)}
                        />
                    </div>
                </div>
            </div>
            <Button
                className="mt-4"
                variant="outline"
                // Until this database's lists are read, the text is not theirs.
                disabled={!loaded}
                onClick={() => updateFolders()}
            >
                Save And Scan New Paths
            </Button>
            <Button
                className="ml-4 mt-4"
                variant="outline"
                disabled={!settled}
                onClick={() => rescanFolders()}
            >
                Rescan All Paths
            </Button>
        </div>
    )
}

