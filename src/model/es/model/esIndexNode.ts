import { ConfigKey, ModelType } from "@/common/constants";
import { FileManager } from "@/common/filesManager";
import { Global } from "@/common/global";
import { QueryUnit } from "@/service/queryUnit";
import { Range, ThemeIcon } from "vscode";
import { Node } from "../../interface/node";
import { EsColumnNode, EsProperty } from "./esColumnNode";
import { EsTemplate } from "./esTemplate";
import { parseCatIndexLine, parseMappingProperties } from "../esTree";

export class ESIndexNode extends Node {

    public iconPath = new ThemeIcon("type-hierarchy");
    public contextValue: string = ModelType.ES_INDEX;
    public properties!: Record<string, EsProperty>;
    constructor(readonly info: string, readonly parent: Node) {
        super("")
        const parsed = parseCatIndexLine(info)
        this.label = parsed?.index || info.trim()
        this.init(parent)
        this.cacheSelf()
        this.description = parsed ? `${parsed.storeSize} Docs ${parsed.docsCount}` : ""
        this.command = {
            command: "dbclient.show.esIndex",
            title: "Show ES Index Data",
            arguments: [this, true],
        }
    }

    async getChildren(): Promise<Node[]> {

        return this.execute<Record<string, { mappings?: unknown }>>(`get /${this.label}/_mapping`).then(data => {
            const properties = parseMappingProperties(data[this.label]?.mappings)
            if (!properties) {
                return []
            }
            this.properties = properties;
            return Object.keys(properties).map(name => new EsColumnNode(name, properties[name], this))
        })

    }

    public newQuery() {
        FileManager.show(`${this.getConnectId()}/${this.label}.es`).then(async editor => {
            if (editor.document.getText().length == 0) {
                const columns = (await this.getChildren()).map(n => `"${n.label}"`).join(",")
                editor.edit(editBuilder => {
                    editBuilder.replace(new Range(0, 0, 0, 0), EsTemplate.query.replace(/myIndex/g, this.label).replace("$fields", columns))
                });
            }
        })
    }
    public async countSql() {

        QueryUnit.runQuery(`get /${this.label}/_count`, this)

    }


    viewData() {
        QueryUnit.runQuery(`GET /${this.label}/_search
{ "from": 0, "size": ${Global.getConfig<number>(ConfigKey.DEFAULT_LIMIT)}, "query": { "match_all": {} } }`, this)
    }

}