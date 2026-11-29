import { ModelType } from "@/common/constants";
import { Node } from "@/model/interface/node";
import { InfoNode } from "@/model/other/infoNode";
import { EtcdConnection } from "@/service/connect/etcdConnection";
import { ConnectionManager } from "@/service/connectionManager";

/** What every etcd tree item shares: the connection of its connection node, and the way an
 *  error is shown inside the branch that was opened instead of as a dialog. */
export abstract class EtcdBaseNode extends Node {
    protected getEtcdConnectionNode(): Node {
        return this.connectionNodeOf(ModelType.ETCD_CONNECTION);
    }

    protected async getEtcdConnection(): Promise<EtcdConnection> {
        return await ConnectionManager.getConnection(this.getEtcdConnectionNode()) as EtcdConnection;
    }

    protected infoOnError(operation: string, error: unknown): Node[] {
        return [new InfoNode(`${operation} failed: ${this.formatError(error)}`)];
    }

    protected formatError(error: unknown): string {
        return (error as { message?: string } | null | undefined)?.message || String(error);
    }
}
