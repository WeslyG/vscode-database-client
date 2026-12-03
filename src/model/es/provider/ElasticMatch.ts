import * as vscode from 'vscode';
import { BodyScan, RequestHeader, errorPositionOf, parseBody, scanRequestBody } from './esRequestScan';

class ElasticItem {
    public Range!: vscode.Range
    public Text!: string
    public obj?: unknown
}

/**
 * One request in the editor: its method, its path, its body and, when the body does not parse,
 * where the parser stopped.
 *
 * The reading of the text is in ./esRequestScan, where it can be tested without an editor; this
 * class only turns the result into the ranges the completion provider works with.
 */
export class ElasticMatch {

    Error!: ElasticItem
    Path!: ElasticItem
    Body!: ElasticItem
    Method!: ElasticItem
    Range!: vscode.Range
    HasBody: boolean = false
    Selected: boolean = false

    public constructor(headLine: vscode.TextLine, header: RequestHeader) {

        let lrange = new vscode.Range(headLine.lineNumber, header.method.length + 1, headLine.lineNumber, headLine.text.length);
        let mrange = new vscode.Range(headLine.lineNumber, 0, headLine.lineNumber, header.method.length);

        this.Method = { Text: header.method, Range: mrange }
        this.Path = { Text: header.path, Range: lrange }
        this.Body = new ElasticItem()
        this.Error = new ElasticItem()

        const editor = vscode.window.activeTextEditor!;
        const lines: string[] = [];
        for (let line = 0; line < editor.document.lineCount; line++) {
            lines.push(editor.document.lineAt(line).text);
        }
        const scan: BodyScan = scanRequestBody(lines, this.Method.Range.start.line);

        if (scan.endLine < this.Method.Range.start.line) {
            // nothing followed the method line: the request ends with its path. An empty range
            // built from the "no lines collected" sentinel would start after it ended, and a
            // range that starts after it ends contains nothing - a file whose last line is the
            // request got no completion at all
            this.Body.Range = new vscode.Range(this.Path.Range.end, this.Path.Range.end);
        } else {
            this.Body.Range = new vscode.Range(
                new vscode.Position(this.Method.Range.start.line + 1, 0),
                new vscode.Position(scan.endLine, scan.endCharacter),
            );
        }
        this.Body.Text = scan.text;

        const parsed = parseBody(scan.text);
        if (parsed.ok) {
            this.Body.obj = parsed.value;
            this.HasBody = true;
            this.Range = new vscode.Range(this.Method.Range.start, this.Body.Range.end);
        } else {
            this.HasBody = false;
            this.Range = new vscode.Range(this.Method.Range.start, this.Path.Range.end);
            this.Error = this.GetErrorFromMessage(scan.text, parsed.message);
        }
    }

    GetErrorFromMessage(text: string, message: string): ElasticItem {

        var res = new ElasticItem()

        const position = errorPositionOf(text, message, this.Method.Range.start.line);
        if (position) {
            res.Range = new vscode.Range(position.line, position.character, position.line, position.character + 1)
        }

        if (text.trim().length > 0)
            res.Text = message

        return res;
    }
}
