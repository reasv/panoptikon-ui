"use client"
import { SwitchDB } from "@/components/sidebar/options/switchDB"
import { CreateNewDB } from "@/components/scan/CreateDB"
import { Config } from "@/components/scan/Config"
import { VectorQuantization } from "@/components/scan/VectorQuantization"
import { ContinuousScan } from "@/components/scan/ContinuousScan"
import { GroupList } from "@/components/scan/GroupLists"
import { JobQueue } from "@/components/scan/JobQueue"
import { JobHistory } from "@/components/scan/JobHistory"
import { FailedFiles } from "@/components/scan/FailedFiles"
import { FolderLists } from "@/components/scan/FolderLists"
import { useSelectedDBs } from "@/lib/state/database"
import React from "react"

export function ScanInternal() {
    const [dbs] = useSelectedDBs()
    // A database switch remounts its settings: no draft, row selection or
    // previous database's query data carries over. A save already made
    // still lands in the database it was made in (lib/configSave.ts).
    const settingsKey = JSON.stringify([dbs.index_db, dbs.user_data_db])
    // pb-4: cards only carry a top margin (FilterContainer), so without this
    // the last card sits flush against the scroll viewport's bottom edge.
    return <div className="pb-4">
        <div className='grid gap-4 grid-cols-1 lg:grid-cols-2'>
            <SwitchDB />
            <CreateNewDB />
        </div>
        <React.Fragment key={settingsKey}>
            <Config />
            <FolderLists />
            <ContinuousScan />
            <VectorQuantization />
            <GroupList />
        </React.Fragment>
        <JobQueue />
        <JobHistory />
        <FailedFiles />
    </div>
}
