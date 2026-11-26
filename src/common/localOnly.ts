import axios from "axios";

/**
 * Local-only build guard.
 *
 * The upstream project ships an optional cloud sync that stores connections on
 * the vendor's server (airdb.lingyun.net). This fork keeps everything local: no
 * connection config, no password, no S3 secret and no saved query ever leaves
 * the machine.
 *
 * All cloud call sites have been removed, but this interceptor stays as a hard
 * backstop: if any request to the vendor host is attempted (a leftover call
 * site, a future merge, a bundled dependency), it is rejected before it hits
 * the network.
 */
export const BLOCKED_CLOUD_HOSTS = ["airdb.lingyun.net", "lingyun.net"];

export function installLocalOnlyGuard(): void {
    axios.interceptors.request.use((config) => {
        const url = `${config.baseURL ?? ""}${config.url ?? ""}`;
        if (BLOCKED_CLOUD_HOSTS.some((host) => url.includes(host))) {
            console.warn(`[dbclient] blocked outbound cloud request: ${url}`);
            return Promise.reject(
                new Error("Cloud sync is disabled in this build: outbound vendor requests are blocked")
            );
        }
        return config;
    });
}
