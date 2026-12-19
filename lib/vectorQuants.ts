import type { components } from "./panoptikon"

export type QuantsConfig = components["schemas"]["VectorQuantsConfig"]

// Absent [vector_quants] section means exactly this (day-1 behavior).
const builtinDefault: QuantsConfig = {
    default: "default",
    profiles: [{ name: "default", quantizer: "int8" }],
}

export function effectiveQuantsConfig(config: { vector_quants?: QuantsConfig | null } | undefined): QuantsConfig {
    const section = config?.vector_quants
    if (!section) {
        return { ...builtinDefault, profiles: [...(builtinDefault.profiles || [])] }
    }
    return { default: section.default, profiles: [...(section.profiles || [])] }
}

// Profile edits. Each takes the section as stored when its queued save runs
// (lib/configSave.ts), never the one on screen: an earlier edit may still be
// saving, and rebuilding the section from the screen would undo it.

export function withProfile(quants: QuantsConfig, name: string): QuantsConfig {
    const profiles = quants.profiles || []
    if (profiles.some((profile) => profile.name === name)) return quants
    return { default: quants.default ?? name, profiles: [...profiles, { name, quantizer: "int8" }] }
}

export function withoutProfile(quants: QuantsConfig, name: string): QuantsConfig {
    const profiles = (quants.profiles || []).filter((profile) => profile.name !== name)
    const nextDefault = quants.default === name ? (profiles[0]?.name ?? null) : quants.default
    return { default: profiles.length > 0 ? nextDefault : null, profiles }
}

export function withDefaultProfile(quants: QuantsConfig, name: string): QuantsConfig {
    // A profile removed by an earlier save is not brought back as the default.
    if (!(quants.profiles || []).some((profile) => profile.name === name)) return quants
    return { ...quants, default: name }
}
