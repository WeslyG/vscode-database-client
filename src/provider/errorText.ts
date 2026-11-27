/**
 * Text of a thrown value for a log line: its `message` when it has one, the value
 * itself otherwise. This is what `error?.message || error` printed before the catch
 * variable was typed.
 */
export function errorText(error: unknown): string {
    const message = error !== null
        && (typeof error === "object" || typeof error === "function")
        && "message" in error
        ? error.message
        : undefined;
    return message ? String(message) : String(error);
}
