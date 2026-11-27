/**
 * xregexp 5 changed two things the vendored ftp parser relies on:
 *
 * 1. it dropped the named `XRegExp` export, so the object has to be picked out of whichever
 *    shape the module arrives in - the object itself from CommonJS (lib/index.js does
 *    `module.exports = exports.default`) or `{ default: XRegExp }` when webpack loads the ES
 *    module entry (src/index.js has only a default export);
 * 2. it keeps named captures only in `match.groups`, the way native JavaScript does, while
 *    the parser reads them straight off the match (`ret.permission`, `ret.owner`, ...).
 */
function resolveXRegExp(moduleExports) {
    return moduleExports.XRegExp || moduleExports.default || moduleExports;
}

const XRegExp = resolveXRegExp(require('xregexp'));

/** XRegExp.exec, with the named groups copied back onto the match object. */
function exec(str, pattern, pos, sticky) {
    const match = XRegExp.exec(str, pattern, pos, sticky);
    if (match && match.groups) {
        for (const name of Object.keys(match.groups)) {
            if (!(name in match)) {
                match[name] = match.groups[name];
            }
        }
    }
    return match;
}

module.exports = { XRegExp, exec, resolveXRegExp };
