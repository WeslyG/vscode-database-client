import { execFileSync } from "child_process";
import { randomUUID } from "crypto";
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
 * Files use mode 0600 on POSIX and a user-only ACL on Windows. The caller removes the file
 * in a `finally`.
 */
export class TempFiles {

    /** Writes `content` to a new private file and returns its path. */
    public static write(name: string, content: string): string {
        const file = path.join(os.tmpdir(), `dbclient-${name}-${randomUUID()}.cnf`);
        if (process.platform === "win32") {
            this.writeOnWindows(file, content);
            return file;
        }

        const fd = fs.openSync(file, "wx", 0o600);
        try {
            try {
                fs.writeFileSync(fd, content);
            } finally {
                fs.closeSync(fd);
            }
        } catch (error) {
            this.remove(file);
            throw error;
        }
        return file;
    }

    private static writeOnWindows(file: string, content: string): void {
        // Set the ACL at creation so no reader can acquire a handle under inherited
        // permissions. Stream the contents through stdin to keep them off the command line.
        const powershell = path.join(process.env.SystemRoot ?? "C:\\Windows", "System32",
            "WindowsPowerShell", "v1.0", "powershell.exe");
        const script = `
            $ErrorActionPreference = 'Stop'
            $file = $env:DBCLIENT_SECRET_FILE
            $sid = [Security.Principal.WindowsIdentity]::GetCurrent().User
            $acl = [Security.AccessControl.FileSecurity]::new()
            $acl.SetAccessRuleProtection($true, $false)
            $acl.SetAccessRule([Security.AccessControl.FileSystemAccessRule]::new($sid, 'Modify', 'Allow'))
            $stream = [IO.FileStream]::new($file, 'CreateNew', 'Modify', 'None', 4096, 'None', $acl)
            try {
                try {
                    $actual = $stream.GetAccessControl()
                    $rules = $actual.GetAccessRules($true, $true, [Security.Principal.SecurityIdentifier])
                    if (!$actual.AreAccessRulesProtected -or $rules.Count -ne 1 -or
                        $rules[0].AccessControlType -ne 'Allow' -or !$rules[0].IdentityReference.Equals($sid)) {
                        throw 'Could not create a private client option file.'
                    }
                    [Console]::OpenStandardInput().CopyTo($stream)
                } finally {
                    $stream.Dispose()
                }
            } catch {
                [IO.File]::Delete($file)
                throw
            }
        `;
        execFileSync(powershell, ["-NoProfile", "-NonInteractive", "-Command", script], {
            env: { ...process.env, DBCLIENT_SECRET_FILE: file },
            input: Buffer.from(content, "utf8"),
            windowsHide: true,
        });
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
