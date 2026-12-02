import { existsSync, readFileSync } from "fs";
import * as vscode from "vscode";
import type { ConnectConfig } from "ssh2";
import { SSHConfig } from "@/model/interface/sshConfig";

/**
 * Reads the private key referenced by an SSHConfig.
 *
 * SSHConfig objects are shared by reference across tree nodes, so callers must not
 * cache the key back onto the config: doing so made unrelated code paths depend on
 * whichever path happened to run first.
 *
 * `privateKeyPath` is only honoured when the connection actually uses key auth. The
 * connect form hides the field when switching back to password auth but keeps its
 * value, so a leftover path must not be treated as a key-auth misconfiguration.
 *
 * @throws when key auth is selected but the key is unreadable, so the caller can
 *         surface a real misconfiguration instead of letting ssh2 fail with an
 *         opaque authentication error.
 */
export function resolvePrivateKey(sshConfig: SSHConfig): Buffer | undefined {
    const keyPath = sshConfig.privateKeyPath;
    const usesKeyAuth = sshConfig.type === 'privateKey';
    if (!keyPath || !usesKeyAuth) {
        return undefined;
    }
    if (!existsSync(keyPath)) {
        throw new Error(vscode.l10n.t(`Private key file not found: {0}`, keyPath));
    }
    try {
        return readFileSync(keyPath);
    } catch (err) {
        throw new Error(vscode.l10n.t(`Cannot read private key {0}: {1}`, keyPath, err instanceof Error ? err.message : String(err)));
    }
}

/**
 * Connection options for ssh2, with the private key resolved and a bounded handshake
 * timeout. Without the timeout ssh2 waits out its 20s default with no feedback.
 */
export function buildConnectConfig(sshConfig: SSHConfig): ConnectConfig {
    const privateKey = resolvePrivateKey(sshConfig);
    // our cipher list is user supplied and unvalidated; ssh2 only accepts names it
    // knows, so the narrow cast is the honest place to admit that
    const algorithms = sshConfig.algorithms
        ? { ...sshConfig.algorithms, cipher: sshConfig.algorithms.cipher as ConnectConfig["algorithms"] extends infer A ? A : never }
        : undefined;
    return {
        host: sshConfig.host,
        port: sshConfig.port,
        username: sshConfig.username,
        ...(sshConfig.password ? { password: sshConfig.password } : {}),
        // some servers accept the password only through keyboard-interactive; without this
        // ssh2 emits no event for it and the login just failed
        ...(sshConfig.password ? { tryKeyboard: true } : {}),
        ...(privateKey ? { privateKey } : {}),
        ...(algorithms ? { algorithms: algorithms as ConnectConfig["algorithms"] } : {}),
        readyTimeout: 1000 * 10
    };
}
