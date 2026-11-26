/**
 * How to get the sqlite3 command line tool onto this machine.
 *
 * The SQLite connection shells out to `sqlite3` rather than linking a native driver, so the
 * tool has to exist somewhere on PATH. Every platform installs it differently, and a wrong
 * guess is worse than no guess: the old code sent `apt install sqlite` on Debian, where the
 * package is called `sqlite3`, and answered Windows with nothing at all.
 */

export interface SqliteInstallPlan {
    /** Command to run in a terminal, when one is known. */
    command?: string;
    /** What the user has to do by hand, when no package manager is available. */
    error?: string;
}

const DOWNLOAD = "https://sqlite.org/download.html";

/** The install plan for a platform, given a way to test whether a command exists. */
export function sqliteInstallPlan(platform: string, hasCommand: (command: string) => boolean): SqliteInstallPlan {
    switch (platform) {
        case "darwin":
            if (hasCommand("brew")) {
                return { command: "brew install sqlite3" };
            }
            return {
                error: `Homebrew is not installed. Run "xcode-select --install" for the system sqlite3, install Homebrew from https://brew.sh, or download a build from ${DOWNLOAD}.`,
            };

        case "win32":
            if (hasCommand("winget")) {
                return { command: "winget install --id SQLite.SQLite -e --accept-source-agreements --accept-package-agreements" };
            }
            if (hasCommand("choco")) {
                return { command: "choco install sqlite -y" };
            }
            if (hasCommand("scoop")) {
                return { command: "scoop install sqlite" };
            }
            return {
                error: `No winget, Chocolatey or Scoop found. Download the sqlite-tools bundle from ${DOWNLOAD}, unpack sqlite3.exe and add its folder to PATH.`,
            };

        case "linux":
            if (hasCommand("apt")) {
                // Debian and Ubuntu call the package sqlite3, not sqlite
                return { command: "sudo apt -y install sqlite3" };
            }
            if (hasCommand("dnf")) {
                return { command: "sudo dnf install -y sqlite" };
            }
            if (hasCommand("yum")) {
                return { command: "sudo yum -y install sqlite" };
            }
            if (hasCommand("pacman")) {
                return { command: "sudo pacman -S --noconfirm sqlite" };
            }
            if (hasCommand("zypper")) {
                return { command: "sudo zypper install -y sqlite3" };
            }
            if (hasCommand("apk")) {
                return { command: "sudo apk add sqlite" };
            }
            return {
                error: `No supported package manager found. Install the sqlite3 package with your distribution's tools, or download a build from ${DOWNLOAD}.`,
            };

        case "freebsd":
            return { command: "sudo pkg install -y sqlite3" };

        case "openbsd":
            return { command: "doas pkg_add sqlite3" };

        case "netbsd":
            return { command: "sudo pkgin install sqlite3" };

        default:
            return {
                error: `Automatic installation is not supported on ${platform}. Download a build from ${DOWNLOAD} and put sqlite3 on PATH.`,
            };
    }
}

/** What to tell the user when the tool is missing: the shortest way to get it. */
export function missingSqliteMessage(platform: string): string {
    const hint =
        platform === "darwin"
            ? "brew install sqlite3"
            : platform === "win32"
                ? "winget install --id SQLite.SQLite -e"
                : platform === "freebsd"
                    ? "pkg install sqlite3"
                    : "install the sqlite3 package with your package manager";

    return `sqlite3 was not found on PATH. Install it (${hint}) and reload the window, or point dbclient-config.sqlite3Path at an existing binary.`;
}
