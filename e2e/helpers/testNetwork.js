// The network calls of the e2e ledger helpers: each call has a time limit (issue 655).
//
// The scenarios use public test networks: a faucet and a node of XRPL Testnet and of Xahau Testnet. Such a
// service sometimes gives no answer at all. A call without a time limit then used the whole time of its step,
// and the step failed with "function timed out": that reads as a fault of the app. With a limit the helper
// can ask again, and when the service stays silent the failure names the service.
// `node:`: the unit test loads this file through Babel, which gives `http` and `https` a browser module
const http = require('node:http');
const https = require('node:https');
const fetch = require('node-fetch');
const { XrplClient } = require('xrpl-client');

// The time limits. (The unit test makes them short.)
const LIMITS = {
    // one HTTP request, from the request to the end of the answer
    requestMs: 20000,
    // from the start of a connection to the first ledger of the node
    connectMs: 20000,
    // one command on a connection
    callMs: 20000,
    // from the close of a connection to the end of each socket it opened
    closeMs: 1000,
};

// the first words of each failure of a test network: the reader sees at once that it is not the app
const NOT_THE_APP = 'TEST NETWORK, not the app';

class TestNetworkError extends Error {
    constructor(message) {
        super(`${NOT_THE_APP}: ${message}`);
        this.name = 'TestNetworkError';
    }
}

const sleep = (ms) =>
    new Promise((resolve) => {
        setTimeout(resolve, ms);
    });

/** 20000 → "20 s", 300 → "0.3 s" */
const seconds = (ms) => `${Math.round(ms / 100) / 10} s`;

/** What `promise` gives, or a TestNetworkError with `message` when it gives nothing in `limitMs`. */
const within = (promise, limitMs, message) => {
    let timer;
    const limit = new Promise((resolve, reject) => {
        timer = setTimeout(() => reject(new TestNetworkError(message)), limitMs);
    });
    return Promise.race([promise, limit]).finally(() => clearTimeout(timer));
};

/**
 * One HTTP request with a time limit for the whole answer.
 * @returns {{ok: boolean, status: number, text: string}}
 */
const httpRequest = async (service, url, init = {}, limitMs = LIMITS.requestMs) => {
    const silent = `${service} (${url}) gave no answer in ${seconds(limitMs)}`;
    try {
        return await within(
            (async () => {
                // the limit of node-fetch also ends the request, the limit of `within` is the one for the caller
                const response = await fetch(url, { ...init, timeout: limitMs });
                return { ok: response.ok, status: response.status, text: await response.text() };
            })(),
            limitMs,
            silent,
        );
    } catch (error) {
        if (error instanceof TestNetworkError) {
            throw error;
        }
        if (error && (error.type === 'request-timeout' || error.type === 'body-timeout')) {
            throw new TestNetworkError(silent);
        }
        throw new TestNetworkError(`${service} (${url}) gave no answer: ${String(error && error.message)}`);
    }
};

/**
 * Ask until `ask` says it is done. `ask(attempt)` returns `{ done: true, value }`, or `{ done: false, last }`
 * with what the service said; it can also throw. When no attempt is done, the failure says which service,
 * how many attempts, how long, and what each attempt gave.
 */
const askUntilDone = async ({ service, what, attempts, pauseMs, ask }) => {
    const started = Date.now();
    const answers = [];
    for (let attempt = 1; attempt <= attempts; attempt += 1) {
        let last;
        try {
            const result = await ask(attempt);
            if (result.done) {
                return result.value;
            }
            last = result.last;
        } catch (error) {
            // the text of a limit already names the service: keep only what happened
            last = String(error && error.message).replace(`${NOT_THE_APP}: `, '');
        }
        answers.push(`attempt ${attempt}: ${last}`);
        if (attempt < attempts) {
            await sleep(pauseMs(attempt));
        }
    }
    throw new TestNetworkError(
        `${service} did not ${what} in ${attempts} attempts (${seconds(Date.now() - started)}). ${answers.join('; ')}`,
    );
};

/**
 * The agent for the connections of one client: it knows each socket that the client opens.
 *
 * The client starts a connection again when the first try is slow, and it only half-closes a connection that it
 * gave up or closed: the socket stays open until the node ends it. A node that does not do that leaves the
 * socket open for good, and an open socket keeps the process of the run alive after the last scenario. The
 * runner then stops the run as stuck (exit 124), with all scenarios passed.
 */
const socketsOf = (node) => {
    const agent = new (node.startsWith('wss:') ? https : http).Agent();
    const sockets = new Set();
    let ended = false;
    const create = agent.createConnection.bind(agent);
    agent.createConnection = (...args) => {
        const socket = create(...args);
        if (ended) {
            socket.destroy();
        } else {
            sockets.add(socket);
            socket.once('close', () => sockets.delete(socket));
        }
        return socket;
    };
    /** End each socket: at once for the process (it can end), after `closeMs` for the node (the close can go out). */
    const end = () => {
        ended = true;
        sockets.forEach((socket) => socket.unref());
        setTimeout(() => sockets.forEach((socket) => socket.destroy()), LIMITS.closeMs).unref();
    };
    return { agent, end, open: () => sockets.size };
};

/**
 * A connection to a node for the time of `work`. `work` gets `send(request)`: one command, with a time limit.
 * A node that gives no ledger, or no answer to a command, is a failure that names the node.
 * After `work` no socket of the connection stays open.
 */
const withLedger = async (service, node, work) => {
    const connectLimitMs = LIMITS.connectMs;
    const callLimitMs = LIMITS.callMs;
    const sockets = socketsOf(node);
    const connection = new XrplClient(node, { httpRequestOptions: { agent: sockets.agent } });
    try {
        await within(
            connection.ready(),
            connectLimitMs,
            `${service} (${node}) gave no ledger in ${seconds(connectLimitMs)} after the start of the connection`,
        );
        return await work((request) =>
            within(
                connection.send(request),
                callLimitMs,
                `${service} (${node}) gave no answer to "${request.command}" in ${seconds(callLimitMs)}`,
            ),
        );
    } finally {
        try {
            connection.close();
        } catch (error) {
            // closed already
        }
        sockets.end();
    }
};

module.exports = {
    LIMITS,
    NOT_THE_APP,
    TestNetworkError,
    seconds,
    within,
    httpRequest,
    askUntilDone,
    socketsOf,
    withLedger,
};
