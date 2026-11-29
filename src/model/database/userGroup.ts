
import { ThemeIcon } from "vscode"
import { ModelType } from "../../common/constants"
import { QueryUnit } from "../../service/queryUnit"
import { Node } from "../interface/node"
import { InfoNode } from "../other/infoNode"
import { SchemaNode } from "./schemaNode"
import { UserNode } from "./userNode"
export class UserGroup extends SchemaNode {

    public contextValue: string = ModelType.USER_GROUP;
    public iconPath =new ThemeIcon("account")
    constructor(readonly name: string, readonly parent: Node) {
        super(name,parent);
        this.init(parent);
        // fix switch database fail.
        (this as { schema: string | null }).schema = null;
        (this as { database: string | null }).database = null;
    }

    public async getChildren(isRresh: boolean = false): Promise<Node[]> {
        let userNodes = this.getChildCache();
        if (userNodes && !isRresh) {
            return userNodes;
        }
        return this.execute<Record<string, string>[]>(this.dialect!.showUsers())
            .then((tables) => {
                userNodes = tables.map<UserNode>((table) => {
                    // `user` is what the SQL dialects alias the name to; CQL's LIST ROLES
                    // calls the column `role`
                    return new UserNode(table.user || table.role, table.host, this);
                });
                this.setChildCache(userNodes)
                return userNodes;
            })
            .catch((err) => {
                return [new InfoNode(err)];
            });
    }

    public async createTemplate() {

        QueryUnit.showSQLTextDocument(this, this.dialect!.createUser(), 'create-user-template.sql')

    }

}

