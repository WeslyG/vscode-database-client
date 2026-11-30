/**
 * The folder and file items live in fileTreeBaseNode.ts, in the same module as the base they
 * extend: splitting them put a require cycle between the two files, and the class that was
 * loaded second saw its parent still uninitialised.
 */
export { FileTreeFileNode, FileTreeFolderNode } from "./fileTreeBaseNode";
