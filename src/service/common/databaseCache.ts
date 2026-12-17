import { ProfileLifecycle } from "../profileLifecycle";
import { GlobalState } from "@/common/state"
import { TreeItemCollapsibleState } from "vscode"
import { CacheKey, ModelType } from "../../common/constants"
import { SchemaNode } from "../../model/database/schemaNode"
import { Node } from "../../model/interface/node"
export class DatabaseCache {

    private static readonly schemas = new Map<string, { owner: Node; nodes: Node[] }>();
    private static readonly children = new Map<string, { owner: Node; nodes: Node[] }>();
    private static globalCollpaseState: Record<string, TreeItemCollapsibleState | undefined>;

    /**
     * get element current collapseState or default collapseState
     * @param element 
     */
    public static getElementState(element?: Node) {

        const contextValue = element?.contextValue;
        if (!contextValue || contextValue == ModelType.COLUMN || contextValue == ModelType.INFO || contextValue == ModelType.FUNCTION
            || contextValue == ModelType.TRIGGER || contextValue == ModelType.PROCEDURE || contextValue == ModelType.USER
            || contextValue == ModelType.DIAGRAM || contextValue == ModelType.ES_COLUMN || contextValue == ModelType.COLUMN
        ) {
            return TreeItemCollapsibleState.None;
        }

        const collpaseState = this.globalCollpaseState;

        if (element?.uid && collpaseState[element.uid]) {
            return collpaseState[element.uid];
        } else if (contextValue == ModelType.CONNECTION || contextValue == ModelType.TABLE_GROUP) {
            return TreeItemCollapsibleState.Expanded;
        } else {
            return TreeItemCollapsibleState.Collapsed;
        }

    }

    /**
     * update tree node collapseState
     * @param element 
     * @param collapseState 
     */
    public static storeElementState(element?: Node, collapseState?: TreeItemCollapsibleState) {

        if (!element) { return; }
        if (element.contextValue == ModelType.COLUMN || element.contextValue == ModelType.INFO) {
            return;
        }

        this.globalCollpaseState[element.uid] = collapseState;
        GlobalState.update(CacheKey.DATABASE_SATE, this.globalCollpaseState);

    }

    /**
     * cache init, Mainly initializing context object
     */
    public static initCache() {
        this.globalCollpaseState = GlobalState.get<Record<string, TreeItemCollapsibleState | undefined>>(CacheKey.DATABASE_SATE, {});
    }

    public static clearCache() {
        this.children.clear();
        this.schemas.clear();
    }

    public static clearProfile(profileKey: string) {
        for (const cache of [this.children, this.schemas]) {
            for (const [key, { owner }] of cache) {
                if (owner.key === profileKey) cache.delete(key);
            }
        }
    }

    public static setChildCache(owner: Node, nodes: Node[] | null) {
        if (nodes === null) this.children.delete(owner.cacheId());
        else if (ProfileLifecycle.canExecute(owner)) this.children.set(owner.cacheId(), { owner, nodes });
    }

    public static getChildCache<T extends Node>(owner: Node): T[] {
        return this.children.get(owner.cacheId())?.nodes as T[];
    }

    /** Closing a public connection row also retires all of its catalog listings. */
    public static clearDatabaseCache(connectionId: string) {
        for (const [key, { owner }] of this.schemas) {
            if (owner.getConnectId() === connectionId || owner.getConnectId({ profile: true }) === connectionId) {
                this.schemas.delete(key);
            }
        }
    }

    public static getDatabaseNodeList(): SchemaNode[] {
        return Array.from(this.schemas.values()).flatMap(entry => entry.nodes as SchemaNode[]);
    }

    public static setSchemaListOfConnection(owner: Node, nodes: Node[]) {
        if (ProfileLifecycle.canExecute(owner)) this.schemas.set(owner.cacheId(), { owner, nodes });
    }

    public static getSchemaListOfConnection(owner: Node): SchemaNode[] | undefined {
        return this.schemas.get(owner.cacheId())?.nodes as SchemaNode[] | undefined;
    }
}
