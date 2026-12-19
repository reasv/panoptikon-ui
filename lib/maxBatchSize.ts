import React from "react"

// Initial cap when the user switches Auto off.
export const DEFAULT_CAP = 64

type Draft = { capped: boolean, cap: number }

/**
 * State for the Max Batch Size control. `value` is the saved cap (`null` or
 * nonpositive is Auto). `save` resolves whether the change was stored.
 *
 * Edits show at once. Only the newest edit settles the control: a failed
 * save shows the saved value again, and a slower result of an older save is
 * ignored.
 */
export function useMaxBatchSize(
    value: number | null | undefined,
    save: (value: number | null) => Promise<boolean>,
) {
    const savedCap = typeof value === "number" && value > 0 ? value : null
    const [draft, setDraftState] = React.useState<Draft | null>(null)
    // The draft as of the last call, for handlers running in the same event.
    const draftRef = React.useRef<Draft | null>(null)
    const setDraft = (next: Draft | null) => {
        draftRef.current = next
        setDraftState(next)
    }
    // Kept so switching Auto off again restores the user's own cap.
    const [lastCap, setLastCap] = React.useState(savedCap ?? DEFAULT_CAP)
    const latest = React.useRef(0)
    const saving = React.useRef(0)
    React.useEffect(() => {
        if (savedCap !== null) setLastCap(savedCap)
        // A save in flight keeps its draft until it settles.
        if (saving.current === 0) setDraft(null)
    }, [savedCap])

    const commit = async (next: Draft) => {
        const edit = ++latest.current
        setDraft(next)
        saving.current++
        let saved = false
        try {
            saved = await save(next.capped ? next.cap : null)
        } catch {
            saved = false
        } finally {
            saving.current--
        }
        if (edit !== latest.current) return
        if (saved) {
            if (next.capped) setLastCap(next.cap)
        } else {
            setDraft(null)
        }
    }

    const capped = draft ? draft.capped : savedCap !== null
    const cap = draft?.cap ?? savedCap ?? lastCap
    return {
        capped,
        cap,
        max: Math.max(256, cap, lastCap),
        setAuto: (auto: boolean) => commit({ capped: !auto, cap: lastCap }),
        // Dragging is an edit too: a save that settles mid-drag must not move the slider.
        // A keyboard step commits before it reports the change, so a change to
        // the value just committed is that same edit, not a newer one.
        drag: (next: number) => {
            const current = draftRef.current
            if (current?.capped && current.cap === next) return
            latest.current++
            setDraft({ capped: true, cap: next })
        },
        commitCap: (next: number) => commit({ capped: true, cap: next }),
    }
}
