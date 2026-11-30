import { Constants } from "@/common/constants";
import * as path from "path";

/**
 * The icon a file gets in the file trees. It lives here rather than in the FTP node because
 * SMB shows the same set: a .sql file should look like a .sql file whichever share it came
 * from.
 */
export function fileIconFor(fileName: string): string {
    const ext = path.extname(fileName).replace(".", "").toLowerCase();
    let fileIcon: string;
    switch (ext) {
        case "pub": case "pem": fileIcon = "key.svg"; break;
        case "ts": fileIcon = "typescript.svg"; break;
        case "log": fileIcon = "log.svg"; break;
        case "sql": fileIcon = "sql.svg"; break;
        case "xml": fileIcon = "xml.svg"; break;
        case "html": fileIcon = "html.svg"; break;
        case "java": case "class": fileIcon = "java.svg"; break;
        case "js": case "map": fileIcon = "javascript.svg"; break;
        case "yml": case "yaml": fileIcon = "yaml.svg"; break;
        case "json": fileIcon = "json.svg"; break;
        case "sh": fileIcon = "console.svg"; break;
        case "cfg": case "conf": fileIcon = "settings.svg"; break;
        case "rar": case "zip": case "7z": case "gz": case "tar": fileIcon = "zip.svg"; break;
        default: fileIcon = "file.svg"; break;
    }
    return `${Constants.RES_PATH}/ssh/${fileIcon}`;
}
