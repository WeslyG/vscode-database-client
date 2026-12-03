import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { Console } from "./Console";

/**
 * Temporary files that hold a secret.
 *
 * The dump and import paths used to pass the password as a command line argument (`-p<pw>` for
 * mysqldump, `PGPASSWORD=...` inside a shell string for psql). Both are visible to every other
 * process of the same user through `ps`, and both put the password through a shell. A client
 * option file readable only by this user is the mechanism the clients themselves provide.
 *
 * Every writer here is 0600, and the caller removes the file in a `finally`: a crashed run must
 * not leave the password on disk.
 */
export class TempFiles {

    /** Writes `content` to a new private file and returns its path. */
    public static write(name: string, content: string): string {
        const file = path.join(os.tmpdir(), `dbclient-${name}-${process.pid}-${Date.now()}.cnf`);
        fs.writeFileSync(file, content, { mode: 0o600 });
        return file;
    }

    /** Removes a file written by `write`, tolerating that it is already gone. */
    public static remove(file: string | undefined): void {
        if (!file) {
            return;
        }
        try {
            if (fs.existsSync(file)) {
                fs.unlinkSync(file);
            }
        } catch (error) {
            Console.debug(`temp: could not remove ${file}: ${error instanceof Error ? error.message : String(error)}`);
        }
    }

    /** A value for a client option file: quoted, with backslashes and quotes escaped. */
    public static optionValue(value: unknown): string {
        return `"${String(value ?? "").replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
    }
}
