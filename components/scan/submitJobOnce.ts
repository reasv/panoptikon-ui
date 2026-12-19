// A second click can arrive before React Query's isPending renders. Keep
// one ref per action and release it on settlement, including a failed retry.
export function submitJobOnce<T>(
    pending: { current: boolean },
    mutateAsync: (variables: T) => Promise<unknown>,
    variables: T,
) {
    if (pending.current) return
    pending.current = true
    const release = () => { pending.current = false }
    // As with mutate(), the mutation's onError handles request errors.
    void mutateAsync(variables).then(release, release)
}
