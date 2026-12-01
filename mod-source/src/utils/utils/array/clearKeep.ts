/**
 * Empties `list` but keeps its storage. `list.length = 0` makes V8 drop the backing store, so refilling it the next
 * tick allocates it again (about 4 KB per 160 items; measured in Phase 4). Popping keeps it: the refill allocates
 * nothing and runs faster. Only for lists that are refilled to a similar size every tick.
 */
export function clearKeep(list: unknown[]) {
    while (list.length > 0) list.pop();
}
