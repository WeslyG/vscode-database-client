/**
 * What a connection node calls itself.
 *
 * Five tree nodes (kafka, neo4j, rabbitmq, s3, zookeeper) carried the same block: the address is
 * the label unless the person named the connection, and the `preferConnectionName` setting decides
 * whether the name replaces the label or moves to the description. A closed connection appends
 * " closed" to the description.
 *
 * The policy lives here once. The setting itself is read by the caller, so this module has no
 * dependency on the configuration store and can be exercised directly.
 */

export interface ConnectionNaming {
    label: string;
    name?: string;
    description?: string;
}

/**
 * @param ownLabel   what the node would be called without a connection name (its address)
 * @param parentName the name the connection was saved under, if any
 * @param preferName the `preferConnectionName` setting: the name replaces the label, or is shown
 *                   beside it
 */
export function connectionNaming(ownLabel: string, parentName: string | undefined, preferName: boolean): ConnectionNaming {
    if (!parentName) {
        return { label: ownLabel };
    }
    if (preferName) {
        return { label: parentName, name: parentName };
    }
    return { label: ownLabel, name: parentName, description: parentName };
}

/** The description of a connection that is not open: the reason it has no children. */
export function closedDescription(description: string | boolean | undefined): string {
    const text = typeof description === "string" ? description : "";
    return `${text} closed`;
}

/** The parts of a tree node this module writes. Narrow on purpose: the caller passes `this`. */
export interface ConnectionNodeTarget {
    label?: unknown;
    name?: string;
    description?: string | boolean;
    disable?: boolean;
    collapsibleState?: unknown;
}

/**
 * Applies the naming policy and the closed marker to a node in one call, so the five connection
 * nodes do not each repeat the assignment dance.
 */
export function applyConnectionNaming(
    node: ConnectionNodeTarget,
    ownLabel: string,
    parentName: string | undefined,
    preferName: boolean,
    closedState: unknown,
): void {
    const naming = connectionNaming(ownLabel, parentName, preferName);
    node.label = naming.label;
    if (naming.name) {
        node.name = naming.name;
    }
    if (naming.description) {
        node.description = naming.description;
    }
    if (node.disable) {
        node.collapsibleState = closedState;
        node.description = closedDescription(node.description);
    }
}
