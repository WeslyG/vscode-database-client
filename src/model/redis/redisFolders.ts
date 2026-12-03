/**
 * How the Redis tree turns a flat page of keys into folders and keys.
 *
 * A key is split on ":" and the tree walks one segment per level: at the top level `user:1` and
 * `user:2` become the folder `user`, and at the next level they are the keys `1` and `2`. The
 * decision is small but it is the whole shape of the explorer, so it lives here as a pure
 * function instead of inside the node class.
 */
export interface RedisKeyGroup {
    /** The label of the folder, or the prefix a single key is shown under. */
    prefix: string;
    /** The keys of this group, sorted. One key means a key node, several mean a folder. */
    keys: string[];
}

/**
 * Groups keys by the segment at `level` (1 for the top level of a database).
 *
 * Two things the tree used to get wrong:
 *  - it sorted the caller's array in place, so the caller's page order changed under it;
 *  - a key with no such segment produced the group `undefined`, which the tree then showed as a
 *    folder named "undefined". Such a key is its own group now, labelled with the key itself.
 */
export function groupKeys(keys: string[], level: number): RedisKeyGroup[] {
    if (!Array.isArray(keys) || keys.length === 0) {
        return [];
    }
    // a node whose level was never set has no level: treat it as the top one rather than
    // grouping every key under NaN
    const safeLevel = Number.isFinite(level) ? Math.floor(level) : 1;
    const segment = Math.max(1, safeLevel) - 1;
    const groups = new Map<string, string[]>();
    for (const key of [...keys].sort()) {
        const parts = key.split(":");
        const prefix = parts.length > segment ? parts[segment] : key;
        const group = groups.get(prefix);
        if (group) {
            group.push(key);
        } else {
            groups.set(prefix, [key]);
        }
    }
    return [...groups.entries()].map(([prefix, groupKeys]) => ({ prefix, keys: groupKeys }));
}

/** Whether a group is drawn as a folder (more than one key) or as a key. */
export function isFolder(group: RedisKeyGroup): boolean {
    return group.keys.length > 1;
}
