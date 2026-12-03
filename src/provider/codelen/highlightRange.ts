import * as vscode from "vscode";

/**
 * Which SQL block gets the background colour when the cursor is somewhere in the editor.
 *
 * The rule used to be a single expression inside updateDecoration: the block that contains the
 * selection, or - when the cursor sits in the whitespace between blocks - the next block that starts
 * below it. Extracted so the rule can be read and checked without an editor.
 */
export function highlightRangeOf(
    blocks: Array<{ range: vscode.Range }>,
    selection: vscode.Range,
): vscode.Range | undefined {
    return blocks
        .map((block) => block.range)
        .find((range) => range.contains(selection) || range.start.line > selection.start.line);
}
