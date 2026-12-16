import tunnel = require('./tunnel')
import { exec } from "child_process";
import { ViewManager } from '@/common/viewManager';
import { join } from 'path';
import { Constants } from '@/common/constants';
import { SSHConfig } from '@/model/interface/sshConfig';
import { Util } from '@/common/util';
import * as vscode from 'vscode';
import { resolvePrivateKey } from '../sshConfigResolver';

class ForwardInfo {
    id!: string;
    name!: string;
    localHost!: string;
    localPort!: number;
    remoteHost!: string;
    remotePort!: number;
    state!: boolean
}


export class ForwardService {

    /**
     * Running tunnels, keyed by forward id.
     *
     * Static on purpose: ForwardService is a field initializer on SSHConnectionNode
     * (sshConnectionNode.ts:82), and the tree rebuilds those nodes on every refresh
     * (treeDataProvider.ts:298). An instance field was therefore wiped whenever the
     * tree reloaded, while the webview panel was reused -- so the panel ended up
     * talking to a service that had forgotten its own tunnels: every forward showed
     * as stopped and Stop silently did nothing while the port stayed bound.
     */
    private static tunelMark: { [key: string]: { tunnel: tunnel.Server; profile: string } } = {};
    private static generations = new Map<string, number>();
    private store_key = "forward_store"

    public createForwardView(sshConfig: SSHConfig) {
        const generation = ForwardService.generations.get(sshConfig.key);
        ViewManager.createWebviewPanel({
            iconPath: join(Constants.RES_PATH,'ssh/forward.svg'),
            splitView: false, path: "app", title: `forward://${sshConfig.username}@${sshConfig.host}`,
            eventHandler: (handler) => {
                const current = () => {
                    if (generation === ForwardService.generations.get(sshConfig.key)) return true;
                    handler.emit("error", vscode.l10n.t("Connection is dead!"));
                    return false;
                };
                handler.on("init", () => {
                    handler.emit("route", 'forward')
                }).on("route-forward",()=>{
                    handler.emit("config", sshConfig)
                    handler.emit("forwardList", this.list(sshConfig))
                }).on<ForwardInfo>("update", async content => {
                    if (!current()) return;
                    if (content.id) {
                        this.remove(sshConfig, content.id)
                    }
                    try {
                        await this.forward(sshConfig, content)
                        handler.emit("success")
                    } catch (err) {
                        handler.emit("error", err instanceof Error ? err.message : err)
                    }
                }).on<string>("start", async content => {
                    if (!current()) return;
                    await this.start(sshConfig, content)
                    handler.emit("success")
                }).on<string>("stop", content => {
                    if (!current()) return;
                    this.stop(content)
                    handler.emit("success")
                }).on<string>("remove", content => {
                    if (!current()) return;
                    this.remove(sshConfig, content)
                    handler.emit("success")
                }).on("load", () => {
                    handler.emit("forwardList", this.list(sshConfig))
                }).on<string>("cmd",(content)=>{
                    // this opened a Windows command prompt; on macOS and Linux it silently did
                    // nothing, which read as a broken button
                    if (process.platform === "win32") {
                        exec(`cmd.exe /C start cmd /C ${content}`)
                    } else {
                        handler.emit("error", vscode.l10n.t("Opening a command prompt is only supported on Windows."))
                    }
                })
            }
        })
    }

    /** Closes every forward; used when the extension shuts down. */
    public static closeAll() {
        for (const id of Object.keys(ForwardService.tunelMark)) {
            try {
                ForwardService.tunelMark[id].tunnel.close();
            } catch (ignored) {
                // best effort
            }
            delete ForwardService.tunelMark[id];
        }
    }

    public static closeFor(sshConfig: Pick<SSHConfig, "key">) {
        this.generations.set(sshConfig.key, (this.generations.get(sshConfig.key) ?? 0) + 1);
        for (const id of Object.keys(ForwardService.tunelMark)) {
            if (ForwardService.tunelMark[id].profile === sshConfig.key) {
                try {
                    ForwardService.tunelMark[id].tunnel.close();
                } catch (ignored) {
                    // an already closed tunnel must not stop the others from closing
                }
                delete ForwardService.tunelMark[id];
            }
        }
    }

    public closeTunnel(connectId: string) {
        if (ForwardService.tunelMark[connectId]) {
            ForwardService.tunelMark[connectId].tunnel.close()
            delete ForwardService.tunelMark[connectId]
        }
    }

    public forward(sshConfig: SSHConfig, forwardInfo: ForwardInfo, create?: boolean): Promise<void> {
        if (create == null) create = true;

        return new Promise((resolve, reject) => {

            const id = `${sshConfig.host}_${sshConfig.port}_${forwardInfo.localHost}_${forwardInfo.localPort}_${forwardInfo.remoteHost}_${forwardInfo.remotePort}`
            if (create) {
                const forwards = this.list(sshConfig)
                for (const forward of forwards) {
                    if (forward.id == id) {
                        reject({ message: vscode.l10n.t("This forward is exists!") })
                        return;
                    }
                }
            }

            let privateKey: Buffer | undefined;
            try {
                privateKey = resolvePrivateKey(sshConfig)
            } catch (err) {
                reject(err)
                return;
            }

            const config = {
                ...sshConfig,
                localHost: forwardInfo.localHost,
                localPort: forwardInfo.localPort,
                dstHost: forwardInfo.remoteHost,
                dstPort: forwardInfo.remotePort,
                keepAlive: true,
                // an unreachable host must fail the forward, not leave the panel spinning
                readyTimeout: 10_000,
                privateKey
            };

            const generation = ForwardService.generations.get(sshConfig.key);
            const localTunnel = tunnel(config, (error, server) => {
                if (error) {
                    // Must stop here: falling through used to store the forward and
                    // resolve as if it had succeeded, right after rejecting.
                    reject(error)
                    return;
                }
                if (generation !== ForwardService.generations.get(sshConfig.key)) {
                    server.close();
                    reject(new Error(vscode.l10n.t("Connection is dead!")));
                    return;
                }
                ForwardService.tunelMark[id] = { tunnel: localTunnel, profile: sshConfig.key }
                if (create) {
                    forwardInfo.id = id
                    const forwardInfos = this.list(sshConfig)
                    forwardInfos.push(forwardInfo)
                    Util.store(`${this.store_key}_${sshConfig.host}_${sshConfig.port}`, forwardInfos)
                }
                resolve();
            });
            // A tunnel that dies later (remote closed, network dropped) must not be
            // left showing as running.
            const forget = () => {
                if (ForwardService.tunelMark[id]?.tunnel === localTunnel) delete ForwardService.tunelMark[id];
            };
            localTunnel.on?.('error', forget)
            localTunnel.on?.('close', forget)
        })

    }

    public stop(id: string): void {
        this.closeTunnel(id)
    }

    public remove(sshConfig: SSHConfig, id: string) {
        const forwardInfos = this.list(sshConfig)
        for (let i = 0; i < forwardInfos.length; i++) {
            const forwardInfo = forwardInfos[i]
            if (forwardInfo.id == id) {
                this.stop(id)
                forwardInfos.splice(i, 1)
                Util.store(`${this.store_key}_${sshConfig.host}_${sshConfig.port}`, forwardInfos)
                return;
            }
        }
    }

    public async start(sshConfig: SSHConfig, id: string) {
        for (const forwardInfo of this.list(sshConfig)) {
            if (forwardInfo.id == id) {
                await this.forward(sshConfig, forwardInfo, false)
                return;
            }
        }
    }

    public list(sshConfig: SSHConfig): ForwardInfo[] {
        const forwardInfos: ForwardInfo[] = Util.getStore(`${this.store_key}_${sshConfig.host}_${sshConfig.port}`)
        if (!forwardInfos) return [];
        for (const forwardInfo of forwardInfos) {
            if (ForwardService.tunelMark[forwardInfo.id]) {
                forwardInfo.state = true;
            } else {
                forwardInfo.state = false;
            }
        }
        return forwardInfos;
    }

}
