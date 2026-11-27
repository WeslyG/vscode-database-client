/**
 * Hand-written declarations for the few untyped JavaScript modules the service
 * layer imports. They only describe the surface these files actually use.
 */

declare module "sqlstring" {
    export function escape(value: unknown): string;
}

declare module "officegen" {
    export interface OfficegenDocument {
        on(event: "finalize", listener: (written: number) => void): void;
        on(event: "error", listener: (error: Error) => void): void;
        createByJson(data: unknown): void;
        generate(stream: NodeJS.WritableStream): Promise<number>;
    }
    export type OfficegenFactory = (type: "docx" | "pptx" | "xlsx") => OfficegenDocument;
    const officegen: OfficegenFactory;
    export default officegen;
}

declare module "@/bin/mockjs" {
    export function mock(template?: unknown): string;
}

declare module "@/bin/node-xlsx" {
    export interface XlsxSheet {
        name: string;
        data: unknown[][];
    }
    export function build(sheets: XlsxSheet[]): Buffer;
}
