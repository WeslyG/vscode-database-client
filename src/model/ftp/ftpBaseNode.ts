import { FTPConnection } from "@/service/connect/ftpConnection";
import { ConnectionManager } from "@/service/connectionManager";
import * as Client from '@/model/ftp/lib/connection'
import { Node } from "../interface/node";

export class FtpBaseNode extends Node {

    constructor(label: string) {
        super(label)
    }

    public async getClient(): Promise<Client.FtpClient> {
        const ftpConnection = await ConnectionManager.getConnection(this.connectionNode()) as FTPConnection
        return ftpConnection.getClient() as Client.FtpClient
    }

    /**
     * The node the connection is opened from. A top level FTP item is built with the
     * stored connection descriptor as its parent, and that descriptor is not a Node:
     * passing it to ConnectionManager threw "getConnectId is not a function" as soon
     * as the tree expanded an FTP connection.
     */
    private connectionNode(): Node {
        if (!(this.parent instanceof Node)) {
            return this
        }
        let node: Node = this.parent
        while (node.parent instanceof Node) {
            node = node.parent
        }
        return node
    }

}