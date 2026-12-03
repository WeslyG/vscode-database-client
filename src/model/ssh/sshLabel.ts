/**
 * The label of an SSH host: who logs in, and where.
 *
 * The node reads the saved record twice - once as the fields it copied from the form, once as the
 * nested ssh object - and the first click used to die when one of them was missing. The rule is a
 * function so it can be read and tested without building a node.
 */
export function sshLabelOf(
    user: string | undefined,
    host: string | undefined,
    config: { username?: string; host?: string } | undefined,
): string {
    return `${user || config?.username}@${host || config?.host}`;
}
