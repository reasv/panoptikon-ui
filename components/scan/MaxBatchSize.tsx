import { Label } from "@/components/ui/label"
import { Slider } from "@/components/ui/slider"
import { Switch } from "@/components/ui/switch"
import { useMaxBatchSize } from "@/lib/maxBatchSize"

/**
 * Max batch size: `null` is auto (the inference server sizes batches), a
 * number only lowers that ceiling. Edits show at once and revert when
 * `setValue` resolves `false`.
 */
export function MaxBatchSize({
    value,
    setValue,
    overrides = 0,
}: {
    value: number | null | undefined
    setValue: (value: number | null) => Promise<boolean>
    // Models with their own saved cap, which applies instead of this one.
    overrides?: number
}) {
    const control = useMaxBatchSize(value, setValue)
    const capped = control.capped
    const slider = [control.cap]

    const tooltip = capped
        ? overrides > 0
            ? `Group maximum of ${slider[0]} ${slider[0] === 1 ? "item" : "items"} per batch. ${overrides === 1 ? "One model has its own limit." : `${overrides} models have their own limits.`}`
            : `Never more than ${slider[0]} ${slider[0] === 1 ? "item" : "items"} at once.`
        : "Turn off Auto to set a maximum number of items per batch."
    return (
        <div className="flex flex-col items-left rounded-lg border p-4 mt-4">
            <div className="flex flex-row items-center justify-between">
                <div className="space-y-0.5">
                    <Label className="text-base" title={tooltip}>
                        <span>Max Batch Size</span>
                    </Label>
                    <div className="text-gray-400">
                        <span>
                            Auto adjusts batch size to the model, inputs and available memory.
                        </span>
                    </div>
                </div>
                <div className="flex flex-row items-center gap-3">
                    <div className="text-lg">{capped ? slider[0] : "Auto"}</div>
                    <Switch
                        checked={!capped}
                        onCheckedChange={(auto) => void control.setAuto(auto)}
                        aria-label="Let the server choose the batch size"
                    />
                </div>
            </div>
            {capped && (
                <>
                    <Slider
                        value={slider}
                        onValueChange={([next]) => control.drag(next)}
                        onValueCommit={([next]) => void control.commitCap(next)}
                        min={1}
                        max={control.max}
                        step={1}
                        className="mt-4"
                        aria-label="Max batch size"
                    />
                    <div className="mt-2 text-sm text-gray-400">{tooltip}</div>
                </>
            )}
        </div>
    )
}

export function formatMaxBatchSize(value: number | null | undefined) {
    return typeof value === "number" && value > 0 ? String(value) : "Auto"
}
