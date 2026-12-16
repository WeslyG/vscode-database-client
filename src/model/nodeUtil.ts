import { Node } from "./interface/node";
import { ConnectionManager } from "../service/connectionManager";
import { SqlDialect } from "@/service/dialect/sqlDialect";
import { ServiceManager } from "@/service/serviceManager";
import { DatabaseType } from "@/common/constants";
import { DatabaseCache } from "@/service/common/databaseCache";
import { publicConnection, endpointFields, unsafeEndpoint } from "@/service/connect/profileConfig";

export abstract class NodeUtil {
    public static hasUnsafeEndpoint(node: Node, edited?: Node): boolean {
        // An explicit correction in the form can replace a protected endpoint.
        // Omission from the public editor cannot.
        const unsafe = (value: unknown, replacement?: string) =>
            unsafeEndpoint(value) && (replacement === undefined || unsafeEndpoint(replacement));
        return unsafe(node.ssh?.host, edited?.ssh?.host) || endpointFields.some(field => unsafe(node[field], edited?.[field]));
    }

    public static readonly publicConnection = publicConnection;

    public static of(node: unknown): Node {
        if (!node) {
            // callers rely on the falsy value being passed through
            return node as Node;
        }
        const target = node as Node;
        if (target.port !== undefined && isNaN(target.port)) {
            (target as { port: number | null }).port = null;
        }
        if (!(target instanceof Node)) {
            Object.setPrototypeOf(target, Node.prototype)
        }
        if (target.dialect && !(target.dialect instanceof SqlDialect) && target.dbType != DatabaseType.S3) {
            target.dialect = ServiceManager.getDialect(target.dbType)
        }
        return target;
    }

    public static removeParent<T>(nodes: T): T {
        if (!nodes) return nodes;
        const candidate = nodes as unknown as Node;
        // if is node instance
        if ((candidate as { uid?: string }).uid || candidate instanceof Node) {
            return NodeUtil.of({ ...candidate, parent: null, provider: null, context: null, command: null }) as unknown as T
        }
        if (Array.isArray(nodes)) {
            return nodes.map(this.removeParent) as unknown as T
        }
        // if is node object map
        const result: Record<string, unknown> = {};
        for (const nodeKey of Object.keys(nodes as object)) {
            const value = (nodes as Record<string, unknown>)[nodeKey];
            if (!value) continue;
            result[nodeKey] = this.removeParent(value)
        }
        return result as T;
    }

    /** Drop the cached children of a node, so the next expansion re-reads them. */
    public static clearChildCache(node: Node) {
        DatabaseCache.setChildCache(node.uid, null)
    }

    public static getTunnelPort(connectId: string): number {
        return ConnectionManager.getTunnelPort(connectId)
    }

}
