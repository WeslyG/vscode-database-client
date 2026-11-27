import * as vscode from "vscode";
import { FieldInfo } from "@/common/typeDef";
import * as fs from "fs";
import { Console } from "../../common/Console";
import { ExportContext, ExportRows, ExportType } from "./exportContext";
import { ProgressLocation } from "vscode";
import { ConnectionManager } from "../connectionManager";
import { DatabaseType } from "@/common/constants";

export class ExportService {

    public export(context: ExportContext): Thenable<unknown> {
        const randomFileName = `${new Date().getTime()}.${context.type}`

        return vscode.window.showSaveDialog({ saveLabel: "Select export file path", defaultUri: vscode.Uri.file(randomFileName), filters: { 'file': [context.type] } }).then((filePath) => {
            return new Promise((res, rej) => {
                if (filePath) {
                    context.exportPath = filePath.fsPath;
                    if (context.withOutLimit) {
                        context.sql = context.sql.replace(/\blimit\s.+/gi, "")
                    }
                    vscode.window.withProgress({ title: `Start exporting data to ${context.type}...`, location: ProgressLocation.Notification }, () => {
                        return new Promise((resolve) => {
                            context.done = resolve
                            // exportData is async, so a sync catch would miss its
                            // rejection and leave the progress notification spinning.
                            this.exportData(context).catch(error => {
                                Console.reportError(error, 'Export failed')
                                resolve(null)
                            })
                            res(null)
                        })
                    })
                } else {
                    res(null)
                }
            })
        })
    }


    private async exportData(context: ExportContext) {

        const sql = context.sql
        try {
            const connection = await ConnectionManager.getConnection(context.dbOption)
            connection.query(sql, (err, rows, fields?: FieldInfo[]) => {
                if (err) {
                    // Must settle the progress promise: returning here used to leave
                    // the "Start exporting..." notification spinning forever, with no
                    // file written and no error shown.
                    Console.reportError(err, 'Export failed')
                    context.done?.()
                    return;
                }
                try {
                    this.delegateExport(context, rows as ExportRows, fields ?? [])
                } catch (error) {
                    Console.reportError(error, 'Export failed')
                    context.done?.()
                }
            })
        } catch (error) {
            Console.reportError(error, 'Export failed')
            context.done?.()
        }

    }

    private delegateExport(context: ExportContext, rows: ExportRows, fields: FieldInfo[]) {
        context.fields = fields;
        context.rows = rows;
        const filePath = context.exportPath;
        switch (context.type) {
            case ExportType.excel:
                // the xlsx writer is a lazily loaded chunk now, so a failure
                // arrives as a rejection instead of a synchronous throw
                this.exportByNodeXlsx(filePath, fields, rows)
                    .catch((error) => Console.reportError(error, 'Export failed'));
                break;
            case ExportType.csv:
                this.exportToCsv(filePath, fields, rows);
                break;
            case ExportType.json:
                this.exportToJson(context);
                break;
            case ExportType.sql:
                this.exportToSql(context);
                break;
        }
        context.done()
        vscode.window.showInformationMessage(`export ${context.type} success, path is ${context.exportPath}!`, 'Open').then(action => {
            if (action) {
                vscode.commands.executeCommand('vscode.open', vscode.Uri.file(context.exportPath));
            }
        })

    }

    private exportToJson(context: ExportContext) {
        fs.writeFileSync(context.exportPath, JSON.stringify(context.rows, (k, v: unknown) => {
            if(context.dbOption.dbType==DatabaseType.MONGO_DB && typeof v === "string" && v.indexOf("ObjectID")!=-1){
                return undefined;
            }
            return v === undefined ? null : v;
        }, 2));
    }

    private exportToSql(exportContext: ExportContext) {

        const { rows, exportPath } = exportContext;
        if (rows.length == 0) {
            // show waraing
            return;
        }

        let sql = ``;
        for (const row of rows) {
            let columns = "";
            let values = "";
            for (const key in row) {
                columns += `${key},`
                values += `${row[key] != null ? `'${row[key]}'` : 'null'},`
            }
            sql += `insert into ${exportContext.table}(${columns.replace(/.$/, '')}) values(${values.replace(/.$/, '')});\n`
        }
        fs.writeFileSync(exportPath, sql);


    }

    private async exportByNodeXlsx(filePath: string, fields: FieldInfo[], rows: ExportRows) {
        const nodeXlsx = await import('@/bin/node-xlsx');
        fs.writeFileSync(filePath, nodeXlsx.build([{
            name: "sheet1",
            data: [
                fields.map((field) => field.name),
                ...rows.map((row) => {
                    const values: unknown[] = [];
                    for (const key in row) {
                        values.push(row[key]);
                    }
                    return values;
                })
            ]
        }]), "binary");
    }

    private exportToCsv(filePath: string, fields: FieldInfo[], rows: ExportRows) {
        let csvContent = "";
        for (const row of rows) {
            for (const key in row) {
                csvContent += `${row[key] != null ? row[key] : ''},`
            }
            csvContent = csvContent.replace(/.$/, "") + "\n"
        }
        fs.writeFileSync(filePath, csvContent, { encoding: "utf8" });
    }


}
