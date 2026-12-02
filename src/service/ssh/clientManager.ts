
import { Client, SFTPWrapper } from "ssh2"
import type { ConnectConfig } from "ssh2"
import { SSHConfig } from '@/model/interface/sshConfig'
import { Console } from '@/common/Console'
import { buildConnectConfig } from './sshConfigResolver'
class SSH {
    client!: Client;
    sftp!: SFTPWrapper;
    /** Cleared the moment the session goes away, so it is never handed out again. */
    alive = true;
}

class SSHOption {
    withSftp: boolean = false;
}

export class ClientManager {

    private static activeClient: { [key: string]: SSH | null } = {};

    private static getClientKey(sshConfig: SSHConfig) {
        return `${sshConfig.key}_${sshConfig.host}_${sshConfig.port}_${sshConfig.username}`;
    }

    /**
     * Whether a cached session can still be used.
     *
     * ssh2 keeps the socket private and does not expose a state, so the entry carries a flag
     * that the close/error handlers clear, plus a look at the socket itself for the case where
     * the server dropped the link and nothing has fired yet. A dead entry handed back from the
     * cache is why an SSH host could not be reconnected: the second click reused the session
     * that had already died.
     */
    private static isUsable(entry: SSH | null | undefined): entry is SSH {
        if (!entry || !entry.alive || !entry.client) {
            return false;
        }
        const socket = (entry.client as unknown as { _sock?: { destroyed?: boolean; writable?: boolean } })._sock;
        if (socket && (socket.destroyed || socket.writable === false)) {
            entry.alive = false;
            return false;
        }
        return true;
    }

    /** Drops a cached session so the next call opens a fresh one. */
    public static invalidate(sshConfig?: SSHConfig): void {
        this.closeSSH(sshConfig);
    }

    public static getSSH(sshConfig: SSHConfig, option: SSHOption = { withSftp: true }): Promise<SSH> {

        const key = this.getClientKey(sshConfig);
        const cached = this.activeClient[key];
        if (this.isUsable(cached)) {
            return Promise.resolve(cached);
        }
        if (cached) {
            // the session is gone; a new one has to be built
            this.activeClient[key] = null;
        }

        let connectConfig: ConnectConfig;
        try {
            connectConfig = buildConnectConfig(sshConfig);
        } catch (err) {
            Console.reportError(err)
            return Promise.reject(err)
        }

        const client = new Client();
        return new Promise((resolve, reject) => {
            client.on('ready', () => {
                if (option.withSftp) {
                    client.sftp((err, sftp) => {
                        if (err) {
                            this.activeClient[key] = null
                            Console.reportError(err)
                            reject(err)
                            return
                        }
                        const active = new SSH();
                        active.client = client;
                        active.sftp = sftp;
                        const forget = () => {
                            active.alive = false;
                            if (this.activeClient[key] === active) {
                                this.activeClient[key] = null;
                            }
                        };
                        client.on("close", forget).on("error", forget).on("end", forget);
                        this.activeClient[key] = active;
                        resolve(active)
                    })
                } else {
                    // no sftp channel was requested; the field is null at runtime
                    const active = new SSH();
                    active.client = client;
                    active.sftp = null as unknown as SFTPWrapper;
                    resolve(active);
                }

            }).on('error', (err) => {
                this.activeClient[key] = null
                Console.reportError(err)
                reject(err)
            }).on('end', () => {
                this.activeClient[key] = null
            }).on('close', () => {
                this.activeClient[key] = null
            }).connect(connectConfig);
            // https://blog.csdn.net/a351945755/article/details/22661411
        })

    }

    public static closeSSH(sshConfig?: SSHConfig) {
        if (!sshConfig) {
            return;
        }
        const key = this.getClientKey(sshConfig);
        const activeClient = this.activeClient[key];
        if (activeClient?.client) {
            activeClient.client.end();
        }
        this.activeClient[key] = null;
    }

}
