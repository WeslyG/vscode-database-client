/**
 * ssh2-streams ships without declarations.
 * Only the file entry surface used by the model layer is declared here.
 */
declare module "ssh2-streams" {
    export interface FileEntry {
        filename: string;
        longname: string;
        attrs: {
            size: number;
        };
    }
}
