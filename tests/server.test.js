"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const http = require("node:http");
const path = require("node:path");
const { WebSocket } = require("ws");

const serverPath = path.join(__dirname, "..", "server.js");

function startServer(env = {}) {
  const child = spawn(process.execPath, [serverPath], {
    env: { ...process.env, PORT: "0", ...env },
    stdio: ["ignore", "pipe", "pipe"],
  });

  return new Promise((resolve, reject) => {
    let output = "";
    let errors = "";
    const timer = setTimeout(() => {
      reject(new Error(`Server did not start.\n${output}\n${errors}`));
    }, 8000);

    child.stdout.on("data", (chunk) => {
      output += chunk.toString();
      const match = output.match(/http:\/\/127\.0\.0\.1:(\d+)/);
      if (match) {
        clearTimeout(timer);
        resolve({ child, port: Number(match[1]) });
      }
    });
    child.stderr.on("data", (chunk) => {
      errors += chunk.toString();
    });
    child.once("exit", (code) => {
      clearTimeout(timer);
      reject(
        new Error(`Server exited early (${code}).\n${output}\n${errors}`),
      );
    });
  });
}

function stopServer(child) {
  if (!child || child.exitCode !== null) {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    let timer;
    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      resolve();
    };
    timer = setTimeout(() => {
      if (child.exitCode === null) {
        child.kill("SIGKILL");
      }
      finish();
    }, 1500);
    child.once("exit", finish);
    child.kill();
  });
}

function request(port, requestPath, method = "GET") {
  return new Promise((resolve, reject) => {
    const req = http.request(
      { host: "127.0.0.1", port, path: requestPath, method },
      (res) => {
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () => {
          resolve({
            status: res.statusCode,
            headers: res.headers,
            body: Buffer.concat(chunks).toString("utf8"),
          });
        });
      },
    );
    req.on("error", reject);
    req.end();
  });
}

function connectClient(port, label) {
  const socket = new WebSocket(`ws://127.0.0.1:${port}`);
  const inbox = [];
  const waiters = [];

  socket.on("message", (raw) => {
    const message = JSON.parse(raw.toString());
    const index = waiters.findIndex((item) => item.match(message));
    if (index >= 0) {
      const [waiter] = waiters.splice(index, 1);
      clearTimeout(waiter.timer);
      waiter.resolve(message);
    } else {
      inbox.push(message);
    }
  });

  function waitFor(match, timeout = 9000) {
    const index = inbox.findIndex(match);
    if (index >= 0) {
      return Promise.resolve(inbox.splice(index, 1)[0]);
    }
    return new Promise((resolve, reject) => {
      const waiter = { match, resolve };
      waiter.timer = setTimeout(() => {
        waiters.splice(waiters.indexOf(waiter), 1);
        reject(
          new Error(
            `${label} timed out waiting for a message. Inbox: ${JSON.stringify(inbox)}`,
          ),
        );
      }, timeout);
      waiters.push(waiter);
    });
  }

  function send(message) {
    socket.send(
      typeof message === "string" ? message : JSON.stringify(message),
    );
  }

  const open = new Promise((resolve, reject) => {
    socket.once("open", resolve);
    socket.once("error", reject);
  });

  return { socket, open, waitFor, send, close: () => socket.close() };
}

async function openPair(port) {
  const host = connectClient(port, "host");
  const guest = connectClient(port, "guest");
  await Promise.all([host.open, guest.open]);

  host.send({ type: "create_room", name: "房主" });
  const created = await host.waitFor(
    (message) => message.type === "room_state",
  );
  assert.equal(created.you, "a");
  assert.match(created.code, /^\d{6}$/);

  guest.send({ type: "join_room", name: "访客", code: created.code });
  const joined = await guest.waitFor(
    (message) =>
      message.type === "room_state" && message.players?.b?.name === "访客",
  );
  assert.equal(joined.you, "b");
  await host.waitFor(
    (message) =>
      message.type === "room_state" && message.players?.b?.name === "访客",
  );
  return { host, guest, code: created.code };
}

test("serves only whitelisted assets and survives malformed requests", async () => {
  const { child, port } = await startServer();
  try {
    const home = await request(port, "/");
    assert.equal(home.status, 200);
    assert.match(home.headers["content-type"], /text\/html/);
    assert.match(home.headers["content-security-policy"], /default-src 'self'/);
    assert.equal(home.headers["x-content-type-options"], "nosniff");
    assert.match(home.body, /两颗心之间/);

    for (const asset of [
      "/styles.css",
      "/app.js",
      "/favicon.svg",
      "/?room=123456",
    ]) {
      const response = await request(port, asset);
      assert.equal(response.status, 200, asset);
    }

    for (const hidden of [
      "/server.js",
      "/package.json",
      "/tests/server.test.js",
      "/node_modules/ws/package.json",
      "/../server.js",
    ]) {
      const response = await request(port, hidden);
      assert.equal(response.status, 404, hidden);
    }

    const head = await request(port, "/app.js", "HEAD");
    assert.equal(head.status, 200);
    assert.equal(head.body, "");

    const post = await request(port, "/", "POST");
    assert.equal(post.status, 405);
    assert.equal(post.headers.allow, "GET, HEAD");

    const malformed = await request(port, "/%E0%A4%A");
    assert.equal(malformed.status, 400);

    const stillAlive = await request(port, "/");
    assert.equal(stillAlive.status, 200);
  } finally {
    await stopServer(child);
  }
});

test("plays a round, syncs answers, and lets a new guest reclaim a dropped seat", async () => {
  // Pin the pool to one fast mode; this also proves single-mode fallback works.
  const { child, port } = await startServer({ GAME_MODES: "reaction" });
  const clients = [];
  try {
    const stray = connectClient(port, "stray");
    clients.push(stray);
    await stray.open;
    stray.send("{not json");
    const malformed = await stray.waitFor(
      (message) => message.type === "error",
    );
    assert.match(malformed.message, /消息格式不正确/);
    stray.send({ type: "join_room", name: "路人", code: "000000" });
    const missingRoom = await stray.waitFor(
      (message) => message.type === "error",
    );
    assert.match(missingRoom.message, /没有找到这个房间/);
    stray.close();

    const { host, guest, code } = await openPair(port);
    clients.push(host, guest);

    const third = connectClient(port, "third");
    clients.push(third);
    await third.open;
    third.send({ type: "join_room", name: "第三人", code });
    const fullRoom = await third.waitFor(
      (message) => message.type === "error",
    );
    assert.match(fullRoom.message, /已经有两位玩家/);

    guest.send({ type: "start_round" });
    const notHost = await guest.waitFor(
      (message) => message.type === "error",
    );
    assert.match(notHost.message, /只有房主可以开始/);

    host.send({ type: "start_round" });
    const round = await host.waitFor(
      (message) => message.type === "round_start",
    );
    assert.equal(round.round, 1);
    assert.equal(round.mode.type, "reaction");

    await host.waitFor((message) => message.type === "reaction_signal");
    host.send({ type: "game_input" });
    const ended = await host.waitFor(
      (message) => message.type === "game_end",
    );
    assert.equal(ended.winner, "a");
    assert.equal(ended.scores.a, 1);

    const question = await host.waitFor(
      (message) => message.type === "question",
    );
    assert.equal(question.loser, "b");

    host.send({ type: "submit_answer", answer: "赢家不该回答" });
    const wrongPlayer = await host.waitFor(
      (message) => message.type === "error",
    );
    assert.match(wrongPlayer.message, /由输家回答/);

    guest.send({ type: "submit_answer", answer: "   " });
    const emptyAnswer = await guest.waitFor(
      (message) => message.type === "error",
    );
    assert.match(emptyAnswer.message, /先留下一句真心话/);

    guest.send({ type: "submit_answer", answer: "这是测试回答。" });
    const shared = await host.waitFor(
      (message) => message.type === "answer_submitted",
    );
    assert.equal(shared.answer, "这是测试回答。");

    guest.send({ type: "next_round" });
    const secondRound = await host.waitFor(
      (message) => message.type === "round_start" && message.round === 2,
    );
    assert.equal(secondRound.mode.type, "reaction");
    assert.equal(secondRound.scores.a, 1);

    // The guest drops mid-round; a fresh visitor should be able to take seat b.
    guest.close();
    const offline = await host.waitFor(
      (message) =>
        message.type === "room_state" &&
        message.players?.b?.connected === false,
    );
    assert.equal(offline.players.b.name, "访客");

    const replacement = connectClient(port, "replacement");
    clients.push(replacement);
    await replacement.open;
    replacement.send({ type: "join_room", name: "新访客", code });
    const reclaimed = await replacement.waitFor(
      (message) =>
        message.type === "room_state" && message.you === "b",
    );
    assert.equal(reclaimed.players.b.name, "新访客");
    assert.equal(reclaimed.status, "waiting");
    assert.equal(reclaimed.round, 1);
    assert.equal(reclaimed.players.a.score, 0);

    const reset = await host.waitFor(
      (message) =>
        message.type === "room_state" &&
        message.players?.b?.name === "新访客",
    );
    assert.equal(reset.status, "waiting");
    assert.equal(reset.round, 1);
    assert.equal(reset.players.a.score, 0);
  } finally {
    for (const client of clients) {
      try {
        client.close();
      } catch {
        // Sockets may already be closed by a previous step.
      }
    }
    await stopServer(child);
  }
});

test("ignores a tap flood instead of trusting client-side throttling", async () => {
  const { child, port } = await startServer({ GAME_MODES: "tap" });
  const clients = [];
  try {
    const { host, guest } = await openPair(port);
    clients.push(host, guest);

    host.send({ type: "start_round" });
    const round = await host.waitFor(
      (message) => message.type === "round_start",
    );
    assert.equal(round.mode.type, "tap");

    await host.waitFor((message) => message.type === "tap_live");
    for (let index = 0; index < 300; index += 1) {
      host.send({ type: "game_input" });
    }

    const ended = await host.waitFor(
      (message) => message.type === "game_end",
      10000,
    );
    const match = ended.detail.match(/^(\d+) : (\d+)/);
    assert.ok(match, `unexpected detail: ${ended.detail}`);
    const [hostTaps, guestTaps] = match.slice(1).map(Number);
    assert.ok(hostTaps >= 1, "the first legitimate tap should count");
    assert.ok(hostTaps < 40, `flood should be throttled, got ${hostTaps}`);
    assert.equal(guestTaps, 0);
    assert.equal(ended.winner, "a");

    await host.waitFor((message) => message.type === "question", 5000);
  } finally {
    for (const client of clients) {
      try {
        client.close();
      } catch {
        // Sockets may already be closed by a previous step.
      }
    }
    await stopServer(child);
  }
});
