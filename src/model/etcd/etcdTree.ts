/**
 * How the etcd tree turns a prefix listing into one level of children.
 *
 * etcd has no folders: a key is a flat string such as `/app/config/db`, and the tree is built from
 * the segments. One level of children is what the prefix listing holds - every key under the
 * current path contributes the next segment, and a name that is both a value and a prefix becomes a
 * folder (a folder can be expanded, a value cannot: hiding what is below it would be worse).
 *
 * This used to be inline in the node class, where it could only be exercised against a real etcd.
 */
export interface EtcdChildEntry {
    /** The next segment: the label of the child. */
    name: string;
    /** A value is stored at this exact path. A folder is expandable. */
    isLeaf: boolean;
}

/** The prefix a listing starts from: the path itself with exactly one trailing slash. */
export function etcdBaseOf(keyPath: string): string {
    const path = String(keyPath ?? "/");
    if (path === "/" || path === "") {
        return "/";
    }
    return `${path.replace(/\/+$/, "")}/`;
}

/**
 * One level of children under `keyPath`.
 *
 * Keys outside the prefix and the prefix itself are ignored: a listing that includes the exact
 * path must not produce a child with an empty name. A name seen as both a value and a prefix is a
 * folder, whatever order the keys arrive in.
 */
export function childEntriesOf(keyPath: string, keys: string[]): EtcdChildEntry[] {
    const base = etcdBaseOf(keyPath);
    const seen = new Map<string, boolean>();
    for (const key of keys || []) {
        const text = String(key);
        // a key that only starts like the prefix (/application for /app/) is not below it: slicing
        // it anyway invented a child named "lication"
        if (!text.startsWith(base)) {
            continue;
        }
        const rest = text.slice(base.length);
        if (!rest) {
            continue;
        }
        const slash = rest.indexOf("/");
        const name = slash === -1 ? rest : rest.slice(0, slash);
        if (!name) {
            continue;
        }
        const isLeaf = slash === -1;
        // the folder wins: `seen.get(name) === false` means "already known to be a folder"
        seen.set(name, seen.get(name) === false ? false : isLeaf);
    }
    return [...seen.entries()]
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([name, isLeaf]) => ({ name, isLeaf }));
}
