import { SSHConfig } from "@/model/interface/sshConfig";

/**
 * The arguments for the system `ssh` client that opens a SOCKS proxy on 127.0.0.1:1080.
 *
 * The command used to be `cmd /c start ssh ...` with a hardcoded root@: on macOS and Linux the
 * button did nothing at all, and on Windows it ignored the configured user. Keeping the arguments
 * in one function is what makes them testable without spawning anything.
 */
export const SOCKS_PROXY_ADDRESS = "127.0.0.1:1080";

export function socksProxyArgs(config: SSHConfig): string[] {
    const args = ["-qTnN", "-D", SOCKS_PROXY_ADDRESS, "-p", String(config.port)];
    if (config.privateKeyPath) {
        args.push("-i", config.privateKeyPath);
    }
    args.push(`${config.username}@${config.host}`);
    return args;
}
