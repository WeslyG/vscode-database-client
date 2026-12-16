/** The driver accepts multiple hosts, so parse only the query, never the authority. */
export function mongoUriTls(uri = "") {
    let enabled = /^mongodb\+srv:\/\//i.test(uri) ? true : undefined;
    let insecure;
    let invalid = false;
    const query = uri?.indexOf("?");
    if (query >= 0) {
        const params = new URLSearchParams(uri.slice(query + 1).split("#")[0]);
        for (const [key, value] of params) {
            switch (key.toLowerCase()) {
                case "tls":
                case "ssl":
                    // The driver rejects malformed or conflicting tls/ssl values.
                    enabled = value === "true";
                    break;
                case "tlsinsecure":
                case "tlsallowinvalidcertificates":
                    // Duplicate names with different casing can otherwise hide an insecure value.
                    invalid ||= insecure !== undefined;
                    insecure = value === "true";
                    break;
                case "tlsallowinvalidhostnames":
                    invalid ||= value === "true";
                    break;
                case "rejectunauthorized":
                case "checkserveridentity":
                    invalid = true;
                    break;
            }
        }
    }
    return { enabled, insecure, invalid };
}
