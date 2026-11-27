import { Constants, ModelType } from "@/common/constants";
import * as path from "path";
import { Node } from "../../interface/node";

export interface EsProperty {
    type?: string;
    properties?: Record<string, EsProperty>;
}

export class EsColumnNode extends Node {

    public iconPath: string = path.join(Constants.RES_PATH, "icon/b_props.png");
    public contextValue: string = ModelType.ES_COLUMN;
    private type:string;
    constructor(name: string, property: EsProperty, readonly parent: Node) {
        super(name)
        this.description=property.type as string
        this.type=property.type as string;
        this.init(parent)
    }
}
