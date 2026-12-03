import { RedisType } from "@/common/constants";

/**
 * The commands the key page needs, as a subset of ioredis.
 *
 * The tree node used to spell out every switch itself, next to the panel wiring, so the only way
 * to find out whether a hash delete really sends HDEL was to open a Redis server and click. With
 * the commands behind this interface a fake client can record them.
 */
export interface RedisKeyClient {
    type(name: string): Promise<string>;
    get(name: string): Promise<string | null>;
    hgetall(name: string): Promise<Record<string, string>>;
    lrange(name: string, start: number, stop: number): Promise<string[]>;
    smembers(name: string): Promise<string[]>;
    zrange(name: string, start: number, stop: number, withScores?: string): Promise<string[]>;
    xrange(name: string, start: string, stop: string, count: string, limit: number): Promise<unknown>;
    ttl(name: string): Promise<number>;
    set(name: string, value: string): Promise<unknown>;
    hset(name: string, field: string, value: string): Promise<unknown>;
    rpush(name: string, value: string): Promise<unknown>;
    sadd(name: string, value: string): Promise<unknown>;
    zadd(name: string, score: number, member: string): Promise<unknown>;
    hdel(name: string, field: string): Promise<unknown>;
    lrem(name: string, count: number, value: string): Promise<unknown>;
    srem(name: string, value: string): Promise<unknown>;
    zrem(name: string, value: string): Promise<unknown>;
}

/** What the key page draws: the value, its type, its name and its TTL. */
export interface RedisKeyDetail {
    res: {
        content: unknown;
        type: string;
        name: string;
        ttl: number;
    };
}

/** A new member of a hash, list, set or sorted set. `key` is the field of a hash. */
export interface RedisKeyMember {
    key?: string;
    value: string;
}

/**
 * Reads a key and shapes it the way the page wants it.
 *
 * Every type has its own command, and two of them need reshaping: a hash comes back as an object
 * and becomes rows, a sorted set comes back as a flat member/score list and becomes pairs. A
 * type we do not know leaves the content undefined rather than throwing: the page still shows the
 * type, the name and the TTL, which is more useful than an error.
 */
export async function readKeyDetail(client: RedisKeyClient, name: string): Promise<RedisKeyDetail> {
    const type = await client.type(name);
    let content: unknown;
    switch (type) {
        case RedisType.string:
            content = await client.get(name);
            break;
        case RedisType.hash: {
            const fields = await client.hgetall(name);
            content = Object.keys(fields).map((key) => ({ key, value: fields[key] }));
            break;
        }
        case RedisType.list:
            // -1 is the last element; passing the length asked for one past the end
            content = await client.lrange(name, 0, -1);
            break;
        case RedisType.set:
            content = await client.smembers(name);
            break;
        case RedisType.zset: {
            // a sorted set is its scores: zrange alone drops them, which made a
            // leaderboard look like a plain set
            const withScores = await client.zrange(name, 0, -1, "WITHSCORES");
            const rows: Array<{ member: string; score: number }> = [];
            for (let i = 0; i + 1 < withScores.length; i += 2) {
                rows.push({ member: withScores[i], score: Number(withScores[i + 1]) });
            }
            content = rows;
            break;
        }
        case RedisType.stream:
            content = await client.xrange(name, "-", "+", "COUNT", 100);
            break;
    }
    return { res: { content, type, name, ttl: await client.ttl(name) } };
}

/**
 * Adds one member to a key of the given type. Returns false when the type has no "add" of its own
 * (a string is replaced, not extended), so the caller can tell "written" from "nothing to do".
 *
 * A hash needs a field and a value; every other type appends the value alone.
 */
export async function addKeyMember(client: RedisKeyClient, type: string, name: string, member: RedisKeyMember): Promise<boolean> {
    switch (type) {
        case RedisType.hash:
            await client.hset(name, member.key as string, member.value);
            return true;
        case RedisType.list:
            await client.rpush(name, member.value);
            return true;
        case RedisType.set:
            await client.sadd(name, member.value);
            return true;
        case RedisType.zset:
            // a member with no score is meaningless in a sorted set; 0 keeps it visible
            await client.zadd(name, 0, member.value);
            return true;
        default:
            return false;
    }
}

/**
 * Removes one member of a key of the given type. A list is searched from the head (`count` 0 is
 * "all occurrences"), which is what a delete of a row in the page means.
 */
export async function removeKeyMember(client: RedisKeyClient, type: string, name: string, member: string): Promise<boolean> {
    switch (type) {
        case RedisType.hash:
            await client.hdel(name, member);
            return true;
        case RedisType.list:
            await client.lrem(name, 0, member);
            return true;
        case RedisType.set:
            await client.srem(name, member);
            return true;
        case RedisType.zset:
            await client.zrem(name, member);
            return true;
        default:
            return false;
    }
}

/** Replaces the value of a string key. Only a string has a value to replace. */
export async function setKeyString(client: RedisKeyClient, name: string, content: string): Promise<void> {
    await client.set(name, content);
}
