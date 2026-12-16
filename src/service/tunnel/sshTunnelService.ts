import { tunnelKey } from "../sessionKey";
import tunnel = require('./tunnel-ssh')
import { Node } from '../../model/interface/node';
import { Console } from '../../common/Console';
import * as portfinder from 'portfinder'
import { DatabaseType } from '@/common/constants';
import { spawn } from "child_process";
import { resolvePrivateKey } from '../ssh/sshConfigResolver';
import { Algorithms } from '@/model/interface/sshConfig';

/** Options handed to the tunnel helper (and adjusted for ES hosts). */
interface TunnelConfig {
    username: string;
    password?: string;
    host: string;
    port: number;
    dstHost: string;
    dstPort: number | string;
    localHost: string;
    localPort: number;
    algorithms?: Algorithms;
    passphrase?: string;
    privateKey: Buffer | null;
    /** ssh2 waits 20s by default and reports nothing while it does. */
    readyTimeout: number;
}

interface Forward {
    port: number;
    close(): void;
}

export interface TunnelLease {
    node: Node;
    release(): void;
}

export class SSHTunnelService {
    private readonly forwards = new Map<string, { ready: Promise<Forward>; users: number }>();

    public async acquire(node: Node, scope = "0"): Promise<TunnelLease> {
        // A pending login can finish after a password change. Only share
        // within one generation of a saved profile.
        const key = JSON.stringify([tunnelKey(node), scope]);
        let shared = this.forwards.get(key);
        if (!shared) {
            const ready = this.open(node, () => {
                if (this.forwards.get(key)?.ready === ready) this.forwards.delete(key);
            });
            shared = { ready, users: 0 };
            this.forwards.set(key, shared);
        }
        // Count pending users too. The first driver may fail before its peer connects.
        shared.users++;
        let forward: Forward;
        try {
            forward = await shared.ready;
        } catch (error) {
            if (this.forwards.get(key) === shared) this.forwards.delete(key);
            throw error;
        }
        const local = { ...node, host: "127.0.0.1", port: forward.port } as Node;
        if (node.dbType === DatabaseType.ES) {
            local.esUrl = this.esEndpoint(node, forward.port).esUrl;
        }
        let released = false;
        return {
            node: local,
            release: () => {
                if (released) return;
                released = true;
                if (--shared.users === 0 && this.forwards.get(key) === shared) {
                    this.forwards.delete(key);
                    forward.close();
                }
            },
        };
    }

    private async open(node: Node, disconnected: () => void): Promise<Forward> {
        const ssh = node.ssh!;
        const port = await portfinder.getPortPromise();
        const config: TunnelConfig = {
            username: ssh.username,
            password: ssh.password,
            host: ssh.host,
            port: ssh.port,
            dstHost: node.host,
            dstPort: node.port,
            localHost: "127.0.0.1",
            localPort: port,
            algorithms: ssh.algorithms,
            passphrase: ssh.passphrase,
            privateKey: resolvePrivateKey(ssh) ?? null,
            readyTimeout: 10_000,
        };
        if (node.dbType === DatabaseType.ES) {
            const { dstHost, dstPort } = this.esEndpoint(node, port);
            Object.assign(config, { dstHost, dstPort });
        }

        return new Promise((resolve, reject) => {
            if (ssh.type === "native") {
                const args = ["-TnNL", `${port}:${config.dstHost}:${config.dstPort}`, config.host, "-p", String(config.port)];
                if (ssh.privateKeyPath) args.push("-i", ssh.privateKeyPath);
                const child = spawn("ssh", args);
                const timer = setTimeout(() => resolve({ port, close: () => child.kill() }), ssh.watingTime);
                const fail = (error: Error) => {
                    clearTimeout(timer);
                    disconnected();
                    reject(error);
                };
                child.stderr.on("data", chunk => {
                    if (/^[@\s]+$/.test(String(chunk))) return;
                    fail(new Error(String(chunk).replace(/@/g, "")));
                    child.kill();
                });
                child.once("error", fail);
                child.once("close", code => fail(new Error(`ssh exited with code ${code}`)));
                return;
            }

            const server = tunnel(config, (error, listening) => {
                if (error) reject(error);
                else resolve({ port, close: () => listening.close() });
            });
            server.on("close", disconnected);
            server.on("clientError", error => Console.error(`ssh client: ${error.message}`));
            server.on("error", error => {
                Console.error(`ssh tunnel: ${error.message}`);
                reject(error);
                disconnected();
                server.close?.();
            });
        });
    }

    private esEndpoint(node: Node, port: number) {
        const url = new URL(/^https?:\/\//i.test(node.host) ? node.host : "http://" + node.host);
        const dstHost = url.hostname;
        const dstPort = Number(url.port || (url.protocol === "https:" ? 443 : 80));
        url.hostname = "127.0.0.1";
        url.port = String(port);
        return { dstHost, dstPort, esUrl: url.toString() };
    }
}
