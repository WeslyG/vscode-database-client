import { GlobalState } from "@/common/state"
import { TreeItemCollapsibleState } from "vscode"
import { CacheKey, ModelType } from "../../common/constants"
import { SchemaNode } from "../../model/database/schemaNode"
import { Node } from "../../model/interface/node"
export class DatabaseCache {

    private static cache: { database: Record<string, Node[]> } = { database: {} };
    private static childCache: Record<string, Node[] | null> = {};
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
        this.childCache = {}
        this.cache.database = {}
    }

    public static clearProfile(profileKey: string) {
        // Empty lists have no child from which to recover the owner.
        for (const [key, children] of Object.entries(this.childCache)) {
            if ((children?.[0]?.key ?? key.split("@@")[0]) === profileKey) delete this.childCache[key];
        }
        for (const [key, children] of Object.entries(this.cache.database)) {
            if ((children[0]?.key ?? key.split("@@")[0]) === profileKey) delete this.cache.database[key];
        }
    }

    public static setChildCache(uid: string, tableNodeList: Node[] | null) {
        this.childCache[uid] = tableNodeList;
    }

    public static getChildCache<T extends Node>(uid: string): T[] {
        return this.childCache[uid] as T[];
    }

    /**
     * clear database data for connection
     * @param connectionid 
     */
    public static clearDatabaseCache(connectionid: string) {
        if (connectionid) {
            delete this.cache.database[connectionid];
        }
    }

    /**
     * support to complection manager
     */
    public static getDatabaseNodeList(): SchemaNode[] {
        let databaseNodeList: SchemaNode[] = [];

        Object.keys(this.cache.database).forEach((key) => {
            const tempList = this.cache.database[key];
            if (tempList) {
                databaseNodeList = databaseNodeList.concat(tempList as SchemaNode[]);
            }
        });

        return databaseNodeList;
    }

    public static setSchemaListOfConnection(connectionid: string, DatabaseNodeList: Node[]) {
        this.cache.database[connectionid] = DatabaseNodeList;
    }

    public static getSchemaListOfConnection(connectcionid: string): SchemaNode[] {
        // Returns undefined when the connection has no cached schema list; every caller only checks truthiness.
        return this.cache.database[connectcionid] as SchemaNode[];
    }

}
