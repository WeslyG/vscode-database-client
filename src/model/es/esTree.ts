/**
 * The two places the index tree reads a server answer, kept apart from the tree itself so
 * they can be checked against what every version actually sends.
 */

export interface EsProperty {
    type?: string;
    fields?: Record<string, EsProperty>;
    [key: string]: unknown;
}

export interface EsIndexLine {
    index: string;
    docsCount: string;
    storeSize: string;
}

/**
 * One row of `_cat/indices`, which is plain text, not JSON:
 * `health status index uuid pri rep docs.count docs.deleted store.size pri.store.size`.
 *
 * Elasticsearch 8 added the last column and pads the columns with spaces; splitting on any
 * run of whitespace keeps the positions stable, and the extra column is ignored.
 */
export function parseCatIndexLine(line: string): EsIndexLine | null {
    const [, , index, , , , docsCount, , storeSize] = line.split(/\s+/)
    if (!index) {
        return null
    }
    return { index, docsCount: docsCount || "", storeSize: storeSize || "" }
}

/**
 * The properties out of a `_mapping` answer.
 *
 * Elasticsearch 6 nests them under the mapping type - `{ "_doc": { "properties": ... } }` -
 * and 7 and later put them at the top: `{ "properties": ... }`. OpenSearch follows its
 * Elasticsearch base, so 1.x is typed and 2.x and later are not.
 */
export function parseMappingProperties(mappings: unknown): Record<string, EsProperty> | undefined {
    if (!mappings || typeof mappings !== "object") {
        return undefined
    }
    const mapping = mappings as { properties?: Record<string, EsProperty>; [type: string]: unknown }
    if (mapping.properties && Object.keys(mapping.properties).length > 0) {
        return mapping.properties
    }
    for (const key of Object.keys(mapping)) {
        const typed = mapping[key] as { properties?: Record<string, EsProperty> } | undefined
        if (typed && typeof typed === "object" && typed.properties) {
            return typed.properties
        }
    }
    return undefined
}
