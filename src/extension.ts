"use strict";

import * as vscode from "vscode";
import { ConnectionNode } from "./model/database/connectionNode"
import { installLocalOnlyGuard } from "./common/localOnly"
// Don't change last order, it will occur circular reference
import { ServiceManager } from "./service/serviceManager"

import { ConnectionManager } from "./service/connectionManager"
import { activeEs } from "./model/es/provider/main"
import { ConnectService } from "./service/connect/connectService"
import { ForwardService } from "./service/ssh/forward/forwardService";
import { SshSessions } from "./service/ssh/sshSession";
import { initCommand } from "./commands/registry"
import { connectionCommands } from "./commands/connection"
import { objectCommands } from "./commands/object"
import { queryCommands } from "./commands/query"
import { remoteCommands } from "./commands/remote"
export function activate(context: vscode.ExtensionContext) {

    // Local-only build: no connection data ever leaves this machine.
    installLocalOnlyGuard()


    const serviceManager = new ServiceManager(context)

    activeEs(context)

    ConnectionNode.init()
    context.subscriptions.push(
        ...serviceManager.init(),
        vscode.window.onDidChangeActiveTextEditor(detectActive),
        ConnectService.listenConfig(),
        ...initCommand({
            ...connectionCommands({ serviceManager, context }),
            ...objectCommands({ serviceManager, context }),
            ...queryCommands(),
            ...remoteCommands(),
        }),
    );

}

export function deactivate() {
    // sessions, tunnels and forwards hold sockets and bound ports: an extension that goes away
    // must not leave them behind
    SshSessions.closeAll();
    ForwardService.closeAll();
}

function detectActive(): void {
    const fileNode = ConnectionManager.getByActiveFile();
    if (fileNode) {
        ConnectionManager.changeActive(fileNode);
    }
}

