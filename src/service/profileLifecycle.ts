import type { Node } from "@/model/interface/node";
import { l10n } from "vscode";

/** A target belongs to one version of a profile. Nothing is serialized, and
 * a retained editor or delayed tree listing cannot adopt a new version. */
export class ProfileLifecycle {
    public static readonly queryTargets = new Map<string, Node>();
    public static readonly nodes: Record<string, Node> = {};
    private static readonly generations = new Map<string, number>();
    private static readonly targets = new WeakMap<Node, number>();
    private static readonly changing = new Set<string>();

    public static version(key: string): number {
        return this.generations.get(key) ?? 0;
    }

    public static generation(node: Node, parent?: Node): number {
        let generation = this.targets.get(node);
        if (generation === undefined) {
            // A repaint during persistence still sees the old stored record.
            generation = (parent && this.targets.get(parent)) ??
                (this.changing.has(node.key) ? -1 : this.version(node.key));
            this.targets.set(node, generation);
        }
        return generation;
    }

    public static isCurrent(node: Node): boolean {
        return this.generation(node) === this.version(node.key);
    }

    public static canExecute(node: Node): boolean {
        return this.isCurrent(node) && !node.disable;
    }

    public static closedMessage(): string {
        return l10n.t("This connection was closed or changed. Open a new query to continue.");
    }

    public static async duringChange(key: string, save: () => Promise<void>): Promise<void> {
        this.changing.add(key);
        try {
            await save();
        } finally {
            this.changing.delete(key);
        }
    }

    public static invalidate(profile: string): void {
        this.generations.set(profile, this.version(profile) + 1);
        for (const [id, node] of this.queryTargets) {
            if (node.key === profile) this.queryTargets.delete(id);
        }
        for (const [id, node] of Object.entries(this.nodes)) {
            if (node.key === profile) delete this.nodes[id];
        }
    }
}
