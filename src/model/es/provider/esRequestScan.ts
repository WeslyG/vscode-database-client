import { parse } from "comment-json";

/**
 * Reading an Elasticsearch REST request out of an editor: where the method and the path are, where
 * the JSON body starts and ends, and where the parser says the body is wrong.
 *
 * This is the completion provider's idea of "what request is under the cursor". It used to live in
 * the class that also held the vscode objects, and it had two defects that a test makes obvious:
 *
 * - the header pattern was a shared /g regex used with exec(), so its lastIndex survived between
 *   lines: a request line right after another one was often not recognised at all;
 * - the method list said HEADER, which no request uses, and omitted HEAD, which the bundled REST
 *   spec has seven endpoints for.
 */

/** One request line: the method and the path, as written. */
export interface RequestHeader {
    method: string;
    path: string;
}

/**
 * A request line. Not global: this object is used on many lines and a /g regex would carry its
 * lastIndex from one call to the next, silently skipping matches.
 */
// the path part also accepts the {index} placeholders the bundled REST spec is written with
const HEADER_PATTERN = /^\s*(GET|POST|PUT|DELETE|HEAD|PATCH)\s+([A-Za-z0-9\-._~:/#[\]@!$&'"%()*+,;=`?{}]+)\s*$/i;

/** The method and path of a request line, or undefined when the line is not a request. */
export function matchRequestHeader(line: string): RequestHeader | undefined {
    const match = HEADER_PATTERN.exec(String(line ?? ""));
    if (!match) {
        return undefined;
    }
    return { method: match[1], path: match[2] };
}

export interface BodyScan {
    /** The body text, without the trailing newline the line walk added. */
    text: string;
    /** The line and character where the body ends, for the range of the whole request. */
    endLine: number;
    endCharacter: number;
}

/**
 * The body of the request whose method line is `startLine`: the following lines, up to the next
 * request line or until the braces balance. The brace count is what ends a bodyless request too:
 * with nothing collected the counts are equal and the scan stops at once.
 */
export function scanRequestBody(lines: string[], startLine: number): BodyScan {
    const collected: string[] = [];
    let text = "";
    let endLine = startLine - 1;
    let endCharacter = 1;
    let line = startLine + 1;
    while (line < lines.length) {
        const next = lines[line] ?? "";
        if (matchRequestHeader(next)) {
            break;
        }
        collected.push(next);
        text = collected.join("\n");
        endLine = line;
        endCharacter = next.length;
        line++;
        if (text.split("{").length === text.split("}").length) {
            break;
        }
    }
    return { text, endLine, endCharacter };
}

/**
 * Where the JSON parser says the body is broken. comment-json reports a character position in the
 * body; the editor wants a line and a character, counted from the method line.
 */
export function errorPositionOf(bodyText: string, message: string, methodLine: number): { line: number; character: number } | undefined {
    const match = /Position\s(\d+)/i.exec(String(message ?? ""));
    if (!match) {
        return undefined;
    }
    const position = Number(match[1]);
    if (!Number.isFinite(position)) {
        return undefined;
    }
    const before = String(bodyText ?? "").slice(0, position);
    const lines = before.split("\n");
    return { line: lines.length + methodLine, character: lines[lines.length - 1].length };
}

export type BodyParse = { ok: true; value: unknown } | { ok: false; message: string };

/** Whether the body parses as JSON (comments are allowed), and why not when it does not. */
export function parseBody(bodyText: string): BodyParse {
    try {
        return { ok: true, value: parse(bodyText) };
    } catch (error) {
        return { ok: false, message: error instanceof Error ? error.message : String(error) };
    }
}
