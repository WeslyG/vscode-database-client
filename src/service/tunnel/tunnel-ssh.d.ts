declare function tunnel(config: object, callback: (error: Error | null, server: tunnel.Server) => void): tunnel.Server;

declare namespace tunnel {
    interface Server {
        on(event: "error" | "clientError", listener: (error: Error) => void): void;
        on(event: "close", listener: () => void): void;
        close(): void;
    }
}

export = tunnel;
