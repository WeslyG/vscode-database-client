import { Node } from "@/model/interface/node";

/**
 * Every database type is stored under a single key, so the exported config has a
 * single connection list per target as well.
 */
export class ConnnetionConfig {
    global: { [key: string]: Node };
    workspace: { [key: string]: Node };
}
