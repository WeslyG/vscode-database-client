import * as vscode from "vscode";
import { CacheKey } from "@/common/constants";
import { GlobalState } from "@/common/state";
import { Node } from "@/model/interface/node";
import { Tag, TagStore } from "@/service/tag/tagStore";

/**
 * Paints connection rows with the color of their first tag and puts the tag initials
 * in the badge. A tree item can only carry one color and a two character badge, so
 * the remaining tags are listed in the description instead.
 */
export class TagDecorationProvider implements vscode.FileDecorationProvider {

    public static readonly scheme = "dbclient-connection";

    private static instance: TagDecorationProvider;

    private readonly onDidChange = new vscode.EventEmitter<vscode.Uri | vscode.Uri[] | undefined>();
    public readonly onDidChangeFileDecorations = this.onDidChange.event;

    public static uriFor(key: string): vscode.Uri {
        return vscode.Uri.parse(`${this.scheme}:/${encodeURIComponent(key)}`);
    }

    public static refresh(): void {
        if (!this.instance) return;
        this.instance.onDidChange.fire(undefined);
    }

    public static register(): vscode.Disposable {
        this.instance = new TagDecorationProvider();
        return vscode.window.registerFileDecorationProvider(this.instance);
    }

    public provideFileDecoration(uri: vscode.Uri): vscode.FileDecoration | undefined {
        if (uri.scheme !== TagDecorationProvider.scheme) return undefined;
        const key = decodeURIComponent(uri.path.replace(/^\//, ""));
        const connections = GlobalState.get<{ [key: string]: Node }>(CacheKey.DATBASE_CONECTIONS, {});
        const tags = TagStore.resolve(connections[key]?.tags);
        if (!tags.length) return undefined;
        const [first] = tags;
        return {
            color: new vscode.ThemeColor(first.color),
            badge: TagDecorationProvider.badgeFor(first),
            tooltip: tags.map((tag) => tag.name).join(", "),
        };
    }

    /** Up to two characters, so the badge still reads at tree font size. */
    private static badgeFor(tag: Tag): string {
        const words = tag.name.trim().split(/\s+/).filter(Boolean);
        if (words.length > 1) {
            return (words[0][0] + words[1][0]).toUpperCase();
        }
        return tag.name.trim().slice(0, 2).toUpperCase();
    }
}
