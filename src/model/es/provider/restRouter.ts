/**
 * The REST spec as a router, and the walk that decides what the completion list offers.
 *
 * The spec is a set of endpoint descriptions (`GET /_cat/indices/{index}`); routington turns them
 * into a trie where the method is the first level, static segments live in `child` by name and
 * parameter segments in the `children` array with their name on the node. Both the building and the
 * walk were inside the completion provider, next to the vscode objects, and both had a defect:
 *
 * - building it mutated the imported spec: it deleted `_common` and wrote the common parameters
 *   into every endpoint, so a second build (a second provider, a reload) found no `_common` at all;
 * - the alias list was chosen by looking at the parent of the current node instead of the node
 *   itself, so `GET /_alias/` offered a literal `<name>` instead of the aliases it meant to list.
 */

export interface RestEndpointDescription {
    url: {
        params?: Record<string, unknown>;
        paths: string[];
    };
    methods: string[];
}

export interface RestVersionSpec {
    default: Record<string, RestEndpointDescription> & { _common?: { params: Record<string, unknown> } };
}

export interface RouterNode {
    /** The static segment this node stands for, when it is a static one. */
    string?: string;
    /** The parameter name, when this node stands for a variable segment. */
    name?: string;
    child: Record<string, RouterNode>;
    children: RouterNode[];
    spec?: RestEndpointDescription;
}

export interface Router {
    child: Record<string, RouterNode>;
    /** routington: adds a path and returns the node it created. */
    define(path: string): RouterNode[];
    /** routington: the node a concrete request path matches. */
    match(path: string): { node: RouterNode } | null;
}

// routington ships no type declarations
const routington: () => Router = require("routington");

/** The method and the fixed segments of a path, in order. */
export function buildRestSpecRouter(spec: Record<string, RestVersionSpec>): Record<string, Router> {
    const routers: Record<string, Router> = {};
    for (const version of Object.keys(spec)) {
        const endpoints = spec[version].default;
        const common = endpoints._common;
        const router = (routers[version] = routington());
        for (const endpointName of Object.keys(endpoints)) {
            if (endpointName === "_common") {
                continue;
            }
            const endpoint = endpoints[endpointName];
            // the common parameters are merged into a copy: the imported spec stays as it was
            const params = common ? { ...common.params, ...(endpoint.url.params || {}) } : endpoint.url.params;
            const described: RestEndpointDescription = { ...endpoint, url: { ...endpoint.url, params } };
            const paths = described.url.paths.map((path) => path.replace(/\{/g, ":").replace(/\}/g, ""));
            for (const method of described.methods) {
                for (const path of paths) {
                    const defined = router.define(`${method}${path}`)[0];
                    if (defined) {
                        defined.spec = described;
                    }
                }
            }
        }
    }
    return routers;
}

/**
 * The node the typed path reaches, and the node it came from. `node` is where the suggestions are
 * read from; `previous` is only kept because the caller reports which segment it is on.
 */
export function findPathNode(router: Router | undefined, method: string, parts: string[]): { node?: RouterNode; previous?: RouterNode } {
    let node: RouterNode | undefined = router?.child?.[method];
    let previous: RouterNode | undefined;
    for (const part of parts || []) {
        if (!node) {
            break;
        }
        previous = node;
        node = node.child?.[part] ?? node.children?.[0] ?? undefined;
    }
    return { node, previous };
}

export interface PathSuggestion {
    /** The fixed segments the path can continue with. */
    labels: string[];
    /** The parameter name of the variable segment, when it can continue with one. */
    variable?: string;
}

/** What can follow the node: its fixed children and, when there is one, its variable child. */
export function suggestionsOf(node: RouterNode | undefined): PathSuggestion {
    if (!node) {
        return { labels: [] };
    }
    const labels = Object.keys(node.child || {});
    const variable = node.children?.[0]?.name;
    return variable ? { labels, variable } : { labels };
}
