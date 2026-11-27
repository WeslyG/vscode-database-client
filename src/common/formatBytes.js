/**
 * A byte count the way a tree row wants to read it: "1.5 MB", "980 B".
 *
 * Replaces pretty-bytes, which became an ESM-only package: the extension bundle is
 * CommonJS, and requiring an ESM module there works or not depending on the Electron
 * that happens to ship with the user's VS Code. Twelve lines are cheaper than that
 * question, and the format is the same one the tree showed before (SI units, one
 * decimal, three significant digits).
 */
export function formatBytes(bytes) {
    if (!Number.isFinite(bytes)) {
        return "-";
    }
    const sign = bytes < 0 ? "-" : "";
    const value = Math.abs(bytes);
    if (value < 1000) {
        return `${sign}${Math.round(value)} B`;
    }
    const units = ["kB", "MB", "GB", "TB", "PB"];
    let scaled = value / 1000;
    let unit = 0;
    while (scaled >= 1000 && unit < units.length - 1) {
        scaled /= 1000;
        unit += 1;
    }
    // three significant digits, the way the tree read before: 1.23 MB, not 1.234567 MB
    return `${sign}${Number(scaled.toPrecision(3))} ${units[unit]}`;
}
