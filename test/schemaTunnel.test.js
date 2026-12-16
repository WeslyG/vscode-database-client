// Only loopback sockets are used. The SSH fixture echoes channels itself.
const assert = require("node:assert/strict");
const { generateKeyPairSync, randomUUID } = require("node:crypto");
const { once } = require("node:events");
const net = require("node:net");
const { Server } = require("ssh2");
const { requireTs } = require("./testSetup");
const { SSHTunnelService } = requireTs("src/service/tunnel/sshTunnelService.ts");
const tunnel = require("../src/service/tunnel/tunnel-ssh.js");

const host = "127.0.0.1";
const password = randomUUID();
const key = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({ type: "pkcs1", format: "pem" });
let deny = false;
const ssh = new Server({ hostKeys: [key] }, client => {
    client.on("authentication", ctx => {
        if (ctx.method === "password" && ctx.username === "fixture" && ctx.password === password) ctx.accept();
        else ctx.reject();
    });
    client.on("tcpip", (accept, reject, info) => {
        if (deny || info.destIP !== host || info.destPort !== 5432) return reject();
        const channel = accept();
        channel.on("data", data => channel.write(data));
    });
});

async function echo(port, text) {
    const socket = net.connect({ host, port });
    try {
        await once(socket, "connect");
        const response = once(socket, "data");
        socket.write(text);
        assert.equal(String((await response)[0]), text);
    } finally {
        socket.destroy();
    }
}

async function checkOwners(node) {
    const service = new SSHTunnelService();
    const [a, b] = await Promise.all(["public", "pg_catalog"].map(schema => service.acquire({ ...node, schema })));
    const port = a.node.port;
    try {
        assert.equal(port, b.node.port);
        await echo(port, "first");
        // A failed forwardOut on a third client must leave the listener available.
        deny = true;
        const rejected = net.connect({ host, port });
        rejected.on("error", () => {});
        await new Promise(resolve => rejected.once("close", resolve));
        deny = false;
        a.release();
        await echo(port, "second");
        b.release();
        await assert.rejects(echo(port, "closed"), error => error.code === "ECONNREFUSED");
    } finally {
        a.release();
        b.release();
    }
}

async function checkClientErrors(node) {
    const config = { ...node.ssh, localHost: host, localPort: 0, dstHost: host, dstPort: node.port };
    const server = await new Promise((resolve, reject) => {
        tunnel(config, (error, listener) => error ? reject(error) : resolve(listener));
    });
    const port = server.address().port;
    const failures = [];
    server.on("clientError", error => failures.push(error));
    try {
        for (const source of ["socket", "client", "stream"]) {
            const channel = Promise.withResolvers();
            server.once("netConnection", socket => {
                socket.once("sshConnection", client => {
                    socket.once("sshStream", stream => channel.resolve({ socket, client, stream }));
                });
            });
            const peer = net.connect({ host, port });
            peer.on("error", () => {});
            const closed = new Promise(resolve => peer.once("close", resolve));
            const connected = await channel.promise;
            const failure = new Error(source);
            connected[source].emit("error", failure);
            await closed;
            assert.ok(failures.includes(failure));
            assert.ok(server.listening);
            await echo(port, "still listening");
        }
    } finally {
        server.close();
    }
}

async function main() {
    ssh.listen(0, host);
    await once(ssh, "listening");
    try {
        const node = { key: "fixture", dbType: "PostgreSQL", usingSSH: true, host, port: 5432,
            ssh: { host, port: ssh.address().port, username: "fixture", password } };
        await checkOwners(node);
        await checkClientErrors(node);
        console.log("schemaTunnel: shared listener survived channel rejection and socket, SSH and stream errors");
    } finally {
        ssh.close();
    }
}

const timer = setTimeout(() => { throw Error("SSH loopback test did not finish"); }, 15000);
main().then(() => clearTimeout(timer)).catch(error => { console.error(error); process.exit(1); });
