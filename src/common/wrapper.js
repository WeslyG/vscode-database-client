/**
 * wrap origin with ` if is unusual identifier
 * @param origin any string
 */
export function wrapByDb(origin, databaseType) {
    if (origin == null) { return origin; }
    if (databaseType == 'PostgreSQL' || databaseType == 'DuckDB') {
        return origin.split(".").map(text => `"${text}"`).join(".")
    }
    if (databaseType == 'Oracle') {
        return origin.split(".").map(text => {
            if (text.match(/\b[-\s]+\b/ig) || text.match(/^( |if|key|desc|length|group|order)$/i)) {
                return `"${text.replace(/"/g, '""')}"`;
            }
            return text;
        }).join(".")
    }
    if (databaseType == 'MongoDB') {
        return origin;
    }
    if (databaseType == 'Cassandra') {
        return origin.split(".").map(text => `"${text.replace(/"/g, '""')}"`).join(".")
    }

    if (origin.match(/\b[-\s]+\b/ig) || origin.match(/^( |if|key|desc|length|group|order)$/i)) {
        if (databaseType == 'SqlServer') {
            return origin.split(".").map(text => `[${text}]`).join(".")
        }
        return `\`${origin}\``;
    }

    return origin;
}
