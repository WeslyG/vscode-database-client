import { Node } from "@/model/interface/node"
import { RedisConnection } from "@/service/connect/redisConnection"
import { ConnectionManager } from "@/service/connectionManager"
import { Cluster, Redis } from "ioredis"
import { Console } from "../../common/Console"

export default abstract class RedisBaseNode extends Node {
    pattern = "";
    level = 0;
    keyList: string[] | null = null;
    currentCursor: number | string = 0;
    currentTemp: Record<string, string> = {};
    pageLimit = 500;

    abstract getChildren(first?: boolean): Promise<Node[]>;

    public async getClient(): Promise<Redis | Cluster | undefined> {
        try {
            const redis = await this.getRedisConnection()
            return new Promise(res => { redis?.run(res) })
        } catch (error) {
            Console.log('getClient failed: ' + JSON.stringify(error))
        }
    }

    /**
     * The connection object itself, for the things a bare client cannot answer: whether
     * this is a cluster, and how to walk its masters.
     */
    public async getRedisConnection(): Promise<RedisConnection | undefined> {
        try {
            return (await ConnectionManager.getConnection(this)) as RedisConnection
        } catch (error) {
            Console.log('getRedisConnection failed: ' + JSON.stringify(error))
            return undefined
        }
    }

    async getKeyList() {
        // The connection knows whether it is a cluster: a cluster has to walk its masters,
        // a single node answers with one cursor. SELECT is a single-node command as well.
        const connection = (await ConnectionManager.getConnection(this)) as RedisConnection
        try {
            await connection.selectDatabase(this.database)
            const keys = await connection.scanKeys(this.pattern + "*", this.pageLimit)
            this.currentCursor = connection.cursor
            return keys
        } catch (error) {
            Console.log(error)
            return []
        }
    }

}