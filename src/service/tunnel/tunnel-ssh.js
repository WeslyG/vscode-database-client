var net = require('net');
const { Client } = require('ssh2');
var createConfig = require('./config');
var events = require('events');
var noop = function () {
};

function createServer(config) {
    const clients = new Set();
    const server = net.createServer(socket => {
        const client = new Client();
        clients.add(socket);
        // Listener errors (for example a bind failure) end the shared forward.
        // A socket, SSH transport or channel failure only owns this socket.
        function fail(error) {
            if (socket.destroyed && !clients.has(socket)) return;
            server.emit('clientError', error);
            socket.destroy();
        }
        socket.on('error', fail);
        socket.once('close', () => {
            clients.delete(socket);
            client.end();
        });
        client.on('error', fail);
        client.once('close', () => socket.destroy());
        client.once('ready', () => {
            if (socket.destroyed) return;
            socket.emit('sshConnection', client, socket);
            client.forwardOut(config.srcHost, config.srcPort, config.dstHost, config.dstPort, (error, stream) => {
                if (error) return fail(error);
                stream.on('error', fail);
                stream.once('close', () => socket.destroy());
                if (socket.destroyed) return stream.destroy();
                socket.emit('sshStream', stream);
                socket.pipe(stream).pipe(socket);
            });
        });
        server.emit('netConnection', socket, server);
        try {
            // localPort belongs to the listener. Each outbound SSH connection
            // needs its own ephemeral source port, including a reconnect.
            client.connect({ ...config, localPort: 0 });
        } catch (error) {
            fail(error);
        }
    });

    // net.Server's close event fires only after the final socket has closed.
    const close = server.close.bind(server);
    server.close = callback => {
        for (const socket of clients) socket.destroy();
        return close(callback);
    };
    return server;
}

function tunnel(configArgs, callback) {
    var server;
    var config;

    if (!callback) {
        callback = noop;
    }
    try {
        config = createConfig(configArgs);
        server = createServer(config);

        // server.listen's third argument is a 'listening' listener and is called
        // with no arguments, so the old `function (error)` here was always
        // undefined. Bind failures (EADDRINUSE) arrive as an 'error' event
        // instead, and with nothing listening the caller's promise never settled
        // and node saw an uncaught exception.
        var settled = false;
        var onListenError = function (err) {
            if (settled) { return; }
            settled = true;
            server.removeListener('listening', onListening);
            callback(err, server);
        };
        var onListening = function () {
            if (settled) { return; }
            settled = true;
            server.removeListener('error', onListenError);
            callback(null, server);
        };
        server.once('error', onListenError);
        server.once('listening', onListening);
        server.listen(config.localPort, config.localHost);
    } catch (e) {
        server = new events.EventEmitter();
        setImmediate(function () {
            callback(e);
            server.emit('error', e);
        });
    }
    return server;
}

module.exports = tunnel;
