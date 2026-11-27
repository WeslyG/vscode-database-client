import { GlobalState } from "@/common/state";
import { Node } from "@/model/interface/node";
import { Console } from "@/common/Console";

/**
 * A tag a connection can be marked with. Colors are theme color ids rather than hex
 * values so a tag stays readable in light and dark themes, and so the webview can
 * paint the same swatch through the --vscode-charts-* variables.
 */
export interface Tag {
    id: string;
    name: string;
    color: string;
}

export const TAG_STATE_KEY = "dbclient.tags";

/** The palette offered when a tag is created. */
export const TAG_COLORS: string[] = [
    "charts.blue",
    "charts.green",
    "charts.orange",
    "charts.purple",
    "charts.red",
    "charts.yellow",
    "charts.foreground",
    "terminal.ansiCyan",
    "terminal.ansiMagenta",
    "terminal.ansiBrightBlue",
];

export class TagStore {

    public static all(): Tag[] {
        const tags = GlobalState.get<Tag[]>(TAG_STATE_KEY, []);
        return Array.isArray(tags) ? tags.filter((tag) => tag && tag.id && tag.name) : [];
    }

    public static get(id: string): Tag | undefined {
        if (!id) return undefined;
        return this.all().find((tag) => tag.id == id);
    }

    public static byName(name: string): Tag | undefined {
        const needle = (name || "").trim().toLowerCase();
        if (!needle) return undefined;
        return this.all().find((tag) => tag.name.toLowerCase() == needle);
    }

    /**
     * Creates a tag, or returns the existing one with the same name. Names are the
     * handle the user types, so two tags called "prod" would be indistinguishable.
     */
    public static async create(name: string, color?: string): Promise<Tag> {
        const trimmed = (name || "").trim();
        if (!trimmed) {
            throw new Error("A tag needs a name");
        }
        const existing = this.byName(trimmed);
        if (existing) {
            if (color && color != existing.color) {
                await this.update(existing.id, { color });
                return { ...existing, color };
            }
            return existing;
        }
        const tags = this.all();
        const tag: Tag = {
            id: this.newId(),
            name: trimmed,
            color: this.normalizeColor(color, tags.length),
        };
        tags.push(tag);
        await this.write(tags);
        return tag;
    }

    public static async update(id: string, patch: Partial<Omit<Tag, "id">>): Promise<void> {
        const tags = this.all();
        const tag = tags.find((candidate) => candidate.id == id);
        if (!tag) return;
        if (patch.name !== undefined) {
            const trimmed = patch.name.trim();
            if (!trimmed) return;
            const clash = tags.find((candidate) => candidate.id != id && candidate.name.toLowerCase() == trimmed.toLowerCase());
            if (clash) return;
            tag.name = trimmed;
        }
        if (patch.color !== undefined) {
            tag.color = this.normalizeColor(patch.color, tags.indexOf(tag));
        }
        await this.write(tags);
    }

    /** Removes the tag and detaches it from every connection that carried it. */
    public static async remove(id: string): Promise<void> {
        const tags = this.all();
        const remaining = tags.filter((tag) => tag.id != id);
        if (remaining.length == tags.length) return;
        await this.write(remaining);
        await this.detachFromConnections(id);
    }

    /** Resolves the ids stored on a connection to the tags themselves. */
    public static resolve(ids?: string[]): Tag[] {
        if (!ids || !ids.length) return [];
        const byId = new Map(this.all().map((tag) => [tag.id, tag]));
        return ids.map((id) => byId.get(id)).filter((tag): tag is Tag => !!tag);
    }

    /**
     * Tags a connection carries, newest format first. Names are accepted too, so a
     * hand-written config.json can say "tags": ["prod"] instead of using ids.
     */
    public static normalizeIds(values?: string[]): string[] {
        if (!values || !values.length) return [];
        const ids: string[] = [];
        for (const value of values) {
            if (!value) continue;
            const tag = this.get(value) || this.byName(value);
            if (tag && !ids.includes(tag.id)) {
                ids.push(tag.id);
            }
        }
        return ids;
    }

    private static async detachFromConnections(id: string): Promise<void> {
        const key = "dbclient.connections";
        const connections = GlobalState.get<Record<string, unknown>>(key, {});
        let changed = false;
        for (const connection of Object.values(connections)) {
            const tags = (connection as Node)?.tags;
            if (!Array.isArray(tags) || !tags.includes(id)) continue;
            (connection as Node).tags = tags.filter((candidate) => candidate != id);
            changed = true;
        }
        if (changed) {
            await GlobalState.update(key, connections);
        }
    }

    private static normalizeColor(color: string | undefined, index: number): string {
        if (color && TAG_COLORS.includes(color)) return color;
        return TAG_COLORS[index % TAG_COLORS.length];
    }

    private static newId(): string {
        return Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    }

    private static async write(tags: Tag[]): Promise<void> {
        try {
            await GlobalState.update(TAG_STATE_KEY, tags);
        } catch (error) {
            Console.log(`failed to save tags: ${error instanceof Error ? error.message : error}`);
            throw error;
        }
    }
}
