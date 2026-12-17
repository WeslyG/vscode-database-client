import { createHash } from "crypto";
import * as fs from "fs";
import * as path from "path";
import * as vscode from "vscode";
import { FileManager } from "@/common/filesManager";
import type { Node } from "@/model/interface/node";
import { ProfileLifecycle } from "./profileLifecycle";
import { queryFolderId } from "./sessionKey";

export class QueryFiles {
    private static readonly documents = new WeakMap<vscode.TextDocument, Node>();
    private static readonly unresolved = new WeakSet<vscode.TextDocument>();

    private static get root() {
        return path.join(FileManager.storagePath, "query");
    }

    private static relative(file: string): string | undefined {
        const relative = path.relative(this.root, file);
        if (path.isAbsolute(relative) || relative === ".." || relative.startsWith(".." + path.sep)) return;
        return process.platform === "win32" ? relative.toLowerCase() : relative;
    }

    public static get active(): vscode.TextDocument | undefined {
        const doc = vscode.window.activeTextEditor?.document;
        if (doc?.fileName && FileManager.storagePath && this.relative(doc.fileName) !== undefined) return doc;
    }

    public static folder(node: Node, legacy = false): string | undefined {
        const id = legacy ? node.getConnectId({ withSchema: true }) : queryFolderId(node);
        // Old IDs can contain slashes. Never interpret traversal in a schema name.
        if (id.split(/[\\/]/).some(part => part === ".." || part === ".")) return;
        const dir = path.join(this.root, id);
        if (this.relative(dir) !== undefined) return dir;
    }

    public static path(node: Node, name: string, legacy = false): string {
        const dir = this.folder(node, legacy);
        if (!dir || path.basename(name) !== name ||
            (!legacy && (!name.trim() || /[<>:"/\\|?*]/.test(name) || name === "." || name === ".."))) {
            throw new Error(vscode.l10n.t("Invalid query name."));
        }
        return path.join(dir, name + ".sql");
    }

    public static destination(node: Node, name: string): string {
        const file = this.path(node, name);
        const old = this.folder(node, true) && this.path(node, name, true);
        if (fs.existsSync(file) || (old && fs.existsSync(old) && this.visible(old, node))) {
            throw Object.assign(new Error(vscode.l10n.t("This query already exists.")), { code: "EEXIST" });
        }
        return file;
    }

    /** An explicit choice is per file, never per ambiguous legacy directory.
     * Exclusive creation also prevents competing extension hosts from overwriting it. */
    private static record(file: string): string {
        const relative = this.relative(file);
        if (!relative) throw new Error(vscode.l10n.t("Invalid query name."));
        return path.join(this.root, ".owners", createHash("sha256").update(relative).digest("hex"));
    }

    private static owner(file: string): string | undefined {
        const folder = this.relative(path.dirname(file));
        if (folder && /^[a-f0-9]{64}$/.test(folder)) return folder;
        try {
            return fs.readFileSync(this.record(file), "utf8");
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
        }
    }

    public static visible(file: string, node: Node): boolean {
        const id = this.owner(file);
        return id === undefined || id === queryFolderId(node);
    }

    /** Even a lone loaded schema cannot prove who owned a lossy old path.
     * A second colliding catalog may not have been expanded yet. */
    public static async choose(file: string, expected?: Node, confirm = false): Promise<Node | undefined> {
        const bound = this.owner(file);
        const folder = this.relative(path.dirname(file));
        if (!folder || (expected && !ProfileLifecycle.canExecute(expected))) return;
        if (bound !== undefined) {
            if (expected && queryFolderId(expected) !== bound) return;
            const owner = ProfileLifecycle.queryTargets.get(bound);
            if (!owner || !ProfileLifecycle.canExecute(owner)) return;
            if (!confirm) return owner;
        }
        if (!folder.includes("@@")) return;
        const choices: Array<vscode.QuickPickItem & { id: string }> = [];
        const candidates = new Map<string, Node>();
        for (const [id, node] of ProfileLifecycle.queryTargets) {
            if (bound && id !== bound) continue;
            if (expected && id !== queryFolderId(expected)) continue;
            const legacy = this.folder(node, true);
            if (!legacy || this.relative(legacy) !== folder || !ProfileLifecycle.canExecute(node)) continue;
            const label = JSON.stringify([node.key, node.database, node.schema]);
            candidates.set(id, node);
            choices.push({ id, label });
        }
        if (!choices.length) return;
        const picked = await vscode.window.showQuickPick(choices, {
            placeHolder: vscode.l10n.t("Choose the profile, database and schema for {0}.", path.basename(file)),
            ignoreFocusOut: true,
        });
        const node = picked && candidates.get(picked.id);
        if (!node || !ProfileLifecycle.canExecute(node)) return;
        const id = queryFolderId(node);
        if (picked?.id !== id) return;
        const record = this.record(file);
        fs.mkdirSync(path.dirname(record), { recursive: true });
        try {
            fs.writeFileSync(record, id, { flag: "wx", mode: 0o600 });
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
            if (this.owner(file) !== id) return;
        }
        return node;
    }

    public static lookup(document: vscode.TextDocument): Node | null {
        const original = this.documents.get(document);
        if (original) return ProfileLifecycle.canExecute(original) ? original : null;
        if (this.unresolved.has(document)) return null;
        const owner = this.owner(document.fileName);
        if (!owner) {
            // A choice in another tab or window doesn't authorize an existing
            // draft. Require an explicit selection for this document as well.
            this.unresolved.add(document);
            return null;
        }
        const node = ProfileLifecycle.queryTargets.get(owner);
        if (!node || !ProfileLifecycle.canExecute(node)) return null;
        this.documents.set(document, node);
        return node;
    }

    public static async resolve(document: vscode.TextDocument): Promise<Node | null> {
        const bound = this.lookup(document);
        if (bound || this.documents.has(document)) return bound;
        const target = await this.choose(document.fileName, undefined, this.unresolved.has(document));
        // A picker yields to the editor. Never read SQL from a different document.
        if (!target || this.active !== document || !ProfileLifecycle.canExecute(target)) return null;
        this.unresolved.delete(document);
        return this.lookup(document);
    }
}
