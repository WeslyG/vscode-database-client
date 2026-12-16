import { Console } from "@/common/Console";
import { randomUUID } from "crypto";
import * as fs from "fs";
import { dirname, join } from "path";

/** Commit in one rename on the destination filesystem. Never unlink an old backup. */
export async function writeDumpFile(path: string, write: (temporary: string) => Promise<void>): Promise<void> {
    const temporary = join(dirname(path), `.dbclient-${randomUUID()}.tmp`);
    // A failed exclusive open gives us no ownership, including on a name collision.
    const fd = fs.openSync(temporary, "wx", 0o600);
    try {
        fs.closeSync(fd);
        await write(temporary);
        fs.renameSync(temporary, path);
    } catch (error) {
        try {
            fs.rmSync(temporary, { force: true });
        } catch {
            Console.error("Could not remove the temporary file after a failed dump.");
        }
        throw error;
    }
}
