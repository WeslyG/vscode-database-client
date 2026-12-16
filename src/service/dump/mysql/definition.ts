import { l10n } from 'vscode';

/** A dropped object or missing privilege can leave the query successful but its source empty. */
export function definition(sql: string | null | undefined, name: string): string {
    if (!sql?.trim()) throw new Error(l10n.t("Could not read the definition of {0}.", name));
    return sql;
}
