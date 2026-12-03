import * as path from "path";

/** The file name a folder of a share is shown with, or nothing for the default folder icon. */
export const HOME_FOLDER_ICON = "ssh/folder-core.svg";

/**
 * The icon of a folder in a file tree: "home" is the one a person starts in, so it looks different.
 *
 * The rule is a function because the icon is the only thing that differs between the first level of
 * a share and the rest, and a wrong comparison (case, a trailing slash) is invisible until someone
 * opens a share.
 */
export function folderIconFor(name: string | undefined, resourcesPath: string): string | undefined {
    if (String(name ?? "").trim().toLowerCase() !== "home") {
        return undefined;
    }
    return path.join(resourcesPath, HOME_FOLDER_ICON);
}
