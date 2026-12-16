import { DatabaseType } from '@/common/constants';
import { MysqlDialect } from '@/service/dialect/mysqlDialect';
import { SqliTeDialect } from '@/service/dialect/sqliteDialect';
import { l10n } from 'vscode';

export function dumpIdentifier(dbType?: DatabaseType): (name: string) => string {
    if (dbType === DatabaseType.MYSQL) return MysqlDialect.identifier;
    if (dbType === DatabaseType.SQLITE) return SqliTeDialect.identifier;
    return name => name;
}

/** A dropped object or missing privilege can leave the query successful but its source empty. */
export function definition(sql: string | null | undefined, name: string): string {
    if (!sql?.trim()) throw new Error(l10n.t("Could not read the definition of {0}.", name));
    return sql;
}
