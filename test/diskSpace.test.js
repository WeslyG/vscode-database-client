// A download knows its size before the first byte moves, so a disk that cannot hold it is a
// question that can be answered up front. The answer must never be "no" when the platform
// simply does not know: a missing statfs is not a full disk.
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { requireTs } = require("./testSetup");

const { LARGE_TRANSFER_BYTES, checkSpace, freeBytes, isLargeTransfer } = requireTs("src/common/diskSpace.ts");

const MB = 1024 * 1024;

// --- what counts as a transfer worth asking about
assert.strictEqual(isLargeTransfer(undefined), false, "an unreported size is not large");
assert.strictEqual(isLargeTransfer(0), false);
assert.strictEqual(isLargeTransfer(LARGE_TRANSFER_BYTES), false, "exactly the limit is fine");
assert.strictEqual(isLargeTransfer(LARGE_TRANSFER_BYTES + 1), true);
assert.strictEqual(isLargeTransfer(4 * 1024 * MB), true, "a few gigabytes asks first");

// --- the decision, with the free space injected
(async () => {
    const plenty = await checkSpace("/anywhere", 500 * MB, async () => 10 * 1024 * MB);
    assert.strictEqual(plenty.ok, true);
    assert.strictEqual(plenty.free, 10 * 1024 * MB);

    const tight = await checkSpace("/anywhere", 500 * MB, async () => 100 * MB);
    assert.strictEqual(tight.ok, false, "a disk with 100 MB cannot take 500 MB");
    assert.strictEqual(tight.required, 500 * MB);
    assert.strictEqual(tight.free, 100 * MB, "the message needs both numbers");

    const exact = await checkSpace("/anywhere", 100 * MB, async () => 100 * MB);
    assert.strictEqual(exact.ok, true, "exactly enough is enough");

    // the platform not knowing is not a reason to refuse the transfer
    const unknown = await checkSpace("/anywhere", 500 * MB, async () => undefined);
    assert.strictEqual(unknown.ok, true);
    assert.strictEqual(unknown.free, undefined);

    // nothing to transfer needs no question at all
    let asked = false;
    const empty = await checkSpace("/anywhere", 0, async () => { asked = true; return 1; });
    assert.strictEqual(empty.ok, true);
    assert.strictEqual(asked, false, "a zero byte transfer does not stat the disk");

    // --- the real platform: a temporary directory has some room, a missing one has no answer
    const free = await freeBytes(os.tmpdir());
    assert.ok(free === undefined || free > 0, "free space is either a number or unknown");
    const missing = await freeBytes(path.join(os.tmpdir(), "airdb-no-such-dir-" + Date.now()));
    assert.strictEqual(missing, undefined, "a directory that is not there is not a full disk");

    // --- and the file tree actually asks: the warning before a big transfer, the check before
    // a download, and a progress bar that does not offer a cancel it cannot honour
    const source = fs.readFileSync(path.resolve(__dirname, "..", "src/model/fileTree/fileTreeBaseNode.ts"), "utf8");
    assert.match(source, /isLargeTransfer\(size\)[\s\S]{0,400}Upload \{0\}/, "a big upload asks first");
    assert.match(source, /isLargeTransfer\(total\)[\s\S]{0,400}Download \{0\}/, "a big download asks first");
    assert.match(source, /checkSpace\(path\.dirname\(target\.fsPath\), total\)/, "the download checks the target disk");
    assert.match(source, /Not enough space for \{0\}/, "and says so with both numbers");
    assert.match(source, /Progress\.runTransfer\(\s*vscode\.l10n\.t\("Downloading \{0\} \(\{1\}\)"/, "the bar names the file and its size");
    assert.match(source, /Progress\.runTransfer\(\s*size/, "and the upload goes through the same bar");
    const progressSource = fs.readFileSync(path.resolve(__dirname, "..", "src/common/progress.ts"), "utf8");
    assert.match(progressSource, /s left`/, "the message carries the time left");
    assert.match(progressSource, /\/s`/, "and the speed");
    assert.match(progressSource, /delayMs/, "a fast operation does not flash a notification");
    assert.doesNotMatch(
        source.split("public download()")[1] || "",
        /cancellable: true/,
        "no cancel button while the transports cannot stop halfway",
    );

    // --- a server that can answer is asked before an upload; one that cannot is not
    assert.match(source, /client\.freeSpace && size \? await client\.freeSpace/, "the upload asks the server when the transport can");
    assert.match(source, /Not enough space on the server for \{0\}/, "and refuses with both numbers");

    const sshSource = fs.readFileSync(path.resolve(__dirname, "..", "src/model/fileTree/sshFileTreeClient.ts"), "utf8");
    assert.match(sshSource, /freeSpace\(path: string\)/, "SFTP answers through the OpenSSH extension");
    assert.match(sshSource, /ext_openssh_statvfs/, "which is the only portable way to ask an SFTP server");
    const ftpSource = fs.readFileSync(path.resolve(__dirname, "..", "src/model/fileTree/ftpFileTreeClient.ts"), "utf8");
    const smbSource = fs.readFileSync(path.resolve(__dirname, "..", "src/model/fileTree/smbFileTreeClient.ts"), "utf8");
    assert.doesNotMatch(ftpSource, /freeSpace/, "FTP has no portable way to ask, and does not pretend");
    assert.doesNotMatch(smbSource, /freeSpace/, "SMB does not either");

    console.log("diskSpace: big transfers ask first, downloads check the disk, unknown space is not a refusal");
    process.exit(0);
})().catch((error) => {
    console.error("diskSpace FAILED:", error && error.stack);
    process.exit(1);
});
