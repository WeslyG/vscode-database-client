import * as fs from "fs";

/**
 * Room on the disk a transfer writes to.
 *
 * A download of a few gigabytes that dies at 97% because the disk filled up is a bad way to
 * learn there was no room, and the size is known before the first byte moves, so it is worth
 * one cheap call. The check is best effort: where the platform cannot answer, the transfer
 * goes ahead - a missing answer is not a reason to refuse.
 */

/** Transfers above this ask first: they take minutes and can fill a small disk. */
export const LARGE_TRANSFER_BYTES = 100 * 1024 * 1024;

export interface SpaceCheck {
    /** False only when the free space is known and smaller than what is needed. */
    ok: boolean;
    required: number;
    /** Undefined when the platform could not tell. */
    free?: number;
}

/** Free bytes on the filesystem holding `directory`, or undefined where unknown. */
export async function freeBytes(directory: string): Promise<number | undefined> {
    try {
        const statfs = (fs.promises as unknown as { statfs?: (path: string) => Promise<{ bavail: number | bigint; bsize: number | bigint }> }).statfs;
        if (typeof statfs !== "function") {
            return undefined;
        }
        const stats = await statfs(directory);
        const free = Number(stats.bavail) * Number(stats.bsize);
        return Number.isFinite(free) ? free : undefined;
    } catch {
        // a missing directory, a permission error, an odd filesystem: not our call to make
        return undefined;
    }
}

/**
 * Whether `directory` has room for `required` bytes.
 *
 * `reader` is there so the decision can be tested without a full disk.
 */
export async function checkSpace(
    directory: string,
    required: number,
    reader: (directory: string) => Promise<number | undefined> = freeBytes,
): Promise<SpaceCheck> {
    if (!(required > 0)) {
        return { ok: true, required: 0 };
    }
    const free = await reader(directory);
    if (free === undefined) {
        return { ok: true, required };
    }
    return { ok: free >= required, required, free };
}

/** A transfer worth asking about before it starts. */
export function isLargeTransfer(bytes: number | undefined): boolean {
    return typeof bytes === "number" && bytes > LARGE_TRANSFER_BYTES;
}
