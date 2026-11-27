import { Node } from "@/model/interface/node"
import { RedisConnection } from "@/service/connect/redisConnection"
import { ConnectionManager } from "@/service/connectionManager"
import { Redis } from "ioredis"
import { Console } from "../../common/Console"

export default abstract class RedisBaseNode extends Node {
    pattern = "";
    level = 0;
    keyList: string[] | null = null;
    currentCursor: number | string = 0;
    currentTemp: Record<string, string> = {};
    pageLimit = 500;

    abstract getChildren(first?: boolean): Promise<Node[]>;

    public async getClient(): Promise<Redis | undefined> {
        try {
            const redis = (await ConnectionManager.getConnection(this)) as RedisConnection
            return new Promise(res => { redis.run(res) })
        } catch (error) {
            Console.log('getClient failed: ' + JSON.stringify(error))
        }
    }

    async getKeyList() {
        let client = (await this.getClient())!;
        await client.select(parseInt(this.database!))
        let ret: [string, string[]] | undefined
        try {
            ret = await client.scan(
            this.currentCursor, "MATCH",
            this.pattern + "*", "COUNT", this.pageLimit
        );
        } catch (error) {
          Console.log(error)
        }

        this.currentCursor = ret![0]
        return ret![1];
      }

}