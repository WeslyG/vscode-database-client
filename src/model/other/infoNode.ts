import { ModelType } from "../../common/constants";
import { Node } from "../interface/node";

export class InfoNode extends Node {
    public iconPath?: string;
    public contextValue: string = ModelType.INFO;
    constructor(label: unknown) {
        // errors are shown by their message, everything else as is
        super(label instanceof Error ? label.message : label as string)
    }

    public async getChildren(): Promise<Node[]> {
        return [];
    }
}
