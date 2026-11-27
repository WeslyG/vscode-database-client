
import { Client, SFTPWrapper } from "ssh2"
import type { ConnectConfig } from "ssh2"
import { SSHConfig } from '@/model/interface/sshConfig'
import { Console } from '@/common/Console'
import { buildConnectConfig } from './sshConfigResolver'
class SSH {
    client!: Client;
    sftp!: SFTPWrapper;
}

class SSHOption {
    withSftp: boolean = false;
}

export class ClientManager {

    private static activeClient: { [key: string]: SSH | null } = {};

    private static getClientKey(sshConfig: SSHConfig) {
        return `${sshConfig.key}_${sshConfig.host}_${sshConfig.port}_${sshConfig.username}`;
    }

    public static getSSH(sshConfig: SSHConfig, option: SSHOption = { withSftp: true }): Promise<SSH> {

        const key = this.getClientKey(sshConfig);
        const cached = this.activeClient[key];
        if (cached) {
            return Promise.resolve(cached);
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
                        const active = { client, sftp };
                        this.activeClient[key] = active;
                        resolve(active)
                    })
                } else {
                    // no sftp channel was requested; the field is null at runtime
                    resolve({ client, sftp: null as unknown as SFTPWrapper })
                }

            }).on('error', (err) => {
                this.activeClient[key] = null
                Console.reportError(err)
                reject(err)
            }).on('end', () => {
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
