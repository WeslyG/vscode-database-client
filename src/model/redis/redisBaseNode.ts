import { Node } from "@/model/interface/node"
import { RedisConnection } from "@/service/connect/redisConnection"
import { ConnectionManager } from "@/service/connectionManager"
import { Cluster, Redis } from "ioredis"
import { Console } from "../../common/Console"

export default abstract class RedisBaseNode extends Node {
    pattern = "";
    level = 0;
    keyList: string[] | null = null;
    /** whether the last page left more keys behind, so the tree can offer another one */
    hasMore: boolean = false;
    currentCursor: number | string = 0;
    currentTemp: Record<string, string> = {};
    pageLimit = 500;
    /** how many keys one node will draw before asking the user to narrow the list */
    maxKeys = 5000;

    abstract getChildren(first?: boolean): Promise<Node[]>;

    /** Append the next page of keys to keyList; nodes that page override it. */
    public async getNextPage(): Promise<void> { }

    /**
     * Whether to offer another page. A keyspace can hold millions of keys: drawing them all
     * would freeze the tree, so past maxKeys the list stops growing and the user is expected
     * to filter by pattern instead.
     */
    public canLoadMore(): boolean {
        return this.hasMore && (this.keyList?.length || 0) < this.maxKeys;
    }

    public async getClient(): Promise<Redis | Cluster | undefined> {
        try {
            const redis = await this.getRedisConnection()
            return new Promise(res => { redis?.run(res) })
        } catch (error) {
            Console.error('getClient failed: ' + Console.errorCode(error))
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
            Console.error('getRedisConnection failed: ' + Console.errorCode(error))
            return undefined
        }
    }

    /**
     * One page of keys. `first` starts the walk over - a refresh, or a new pattern - while
     * the default continues from where the previous page stopped.
     */
    async getKeyList(first: boolean = true) {
        // The connection knows whether it is a cluster: a cluster has to walk its masters,
        // a single node answers with one cursor. SELECT is a single-node command as well.
        const connection = (await ConnectionManager.getConnection(this)) as RedisConnection
        try {
            await connection.selectDatabase(this.database)
            if (first) {
                connection.resetCursor()
            }
            const keys = await connection.scanKeys(this.pattern + "*", this.pageLimit)
            this.currentCursor = connection.cursor
            // the connection is shared by every node, so remember the answer here
            this.hasMore = connection.hasMore
            return keys
        } catch (error) {
            Console.error(error)
            return []
        }
    }


}