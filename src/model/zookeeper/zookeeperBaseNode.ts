import { ModelType } from "@/common/constants";
import { Node } from "@/model/interface/node";
import { InfoNode } from "@/model/other/infoNode";
import { ZooKeeperConnection } from "@/service/connect/zookeeperConnection";
import { ConnectionManager } from "@/service/connectionManager";

export abstract class ZooKeeperBaseNode extends Node {
    protected getZooKeeperConnectionNode(): Node {
        return this.connectionNodeOf(ModelType.ZOOKEEPER_CONNECTION);
    }

    protected async getZooKeeperConnection(): Promise<ZooKeeperConnection> {
        return await ConnectionManager.getConnection(this.getZooKeeperConnectionNode()) as ZooKeeperConnection;
    }

    protected infoOnError(operation: string, error: unknown): Node[] {
        return [new InfoNode(`${operation} failed: ${this.formatError(error)}`)];
    }

    protected formatError(error: unknown): string {
        return (error as { message?: string } | null | undefined)?.message || String(error);
    }
}
