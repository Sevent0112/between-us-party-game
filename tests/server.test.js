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

  return { socket, inbox, open, waitFor, send, close: () => socket.close() };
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
  return { host, guest, code: created.code, joined };
}

async function readyUpBoth(host, guest, roundNumber) {
  const ready = await host.waitFor(
    (message) =>
      message.type === "ready_state" && message.round === roundNumber,
    5000,
  );
  assert.deepEqual(ready.ready, { a: false, b: false });
  assert.ok(ready.mode?.type);
  assert.ok(Array.isArray(ready.mode.rules) && ready.mode.rules.length >= 2);
  host.send({ type: "player_ready" });
  const oneReady = await host.waitFor(
    (message) =>
      message.type === "ready_state" &&
      message.round === roundNumber &&
      message.ready?.a === true &&
      message.ready?.b === false,
    5000,
  );
  assert.deepEqual(oneReady.ready, { a: true, b: false });
  assert.equal(oneReady.mode?.type, ready.mode.type);
  guest.send({ type: "player_ready" });
  const round = await host.waitFor(
    (message) =>
      message.type === "round_start" && message.round === roundNumber,
    5000,
  );
  assert.equal(round.mode.type, ready.mode.type);
  return round;
}

async function startFirstRound(host, guest) {
  host.send({ type: "start_round" });
  return readyUpBoth(host, guest, 1);
}

async function revealQuestion(host, guest, winner, roundNumber) {
  const winnerClient = winner === "a" ? host : guest;
  const picking = await winnerClient.waitFor(
    (message) =>
      message.type === "question_picking" && message.round === roundNumber,
    9000,
  );
  const candidate = await winnerClient.waitFor(
    (message) =>
      message.type === "question_candidate" && message.round === roundNumber,
    5000,
  );
  assert.ok(candidate.candidate.text);
  winnerClient.send({ type: "confirm_question" });
  const question = await host.waitFor(
    (message) => message.type === "question" && message.round === roundNumber,
    5000,
  );
  assert.equal(question.text, candidate.candidate.text);
  assert.equal(question.winner, winner);
  return { picking, candidate, question };
}

test("serves only whitelisted assets and survives malformed requests", async () => {
  const { child, port } = await startServer();
  try {
    const home = await request(port, "/");
    assert.equal(home.status, 200);
    assert.match(home.headers["content-type"], /text\/html/);
    assert.match(home.headers["content-security-policy"], /default-src 'self'/);
    assert.equal(home.headers["x-content-type-options"], "nosniff");
    assert.match(home.body, /Between Us/);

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

    const iceConfig = await request(port, "/ice-config");
    assert.equal(iceConfig.status, 200);
    const iceBody = JSON.parse(iceConfig.body);
    assert.ok(Array.isArray(iceBody.iceServers));
    const iceUrls = iceBody.iceServers.flatMap((server) =>
      Array.isArray(server.urls) ? server.urls : [server.urls],
    );
    assert.ok(iceUrls.some((url) => url.startsWith("stun:")));
    assert.ok(iceUrls.every((url) => !url.includes("openrelay")));

    const malformed = await request(port, "/%E0%A4%A");
    assert.equal(malformed.status, 400);

    const stillAlive = await request(port, "/");
    assert.equal(stillAlive.status, 200);
  } finally {
    await stopServer(child);
  }
});

test("uses configured TURN servers from environment", async () => {
  const { child, port } = await startServer({
    TURN_URLS: "turn:turn.example.com:3478,turns:turn.example.com:5349",
    TURN_USERNAME: "user",
    TURN_CREDENTIAL: "secret",
  });
  try {
    const iceConfig = await request(port, "/ice-config");
    const iceBody = JSON.parse(iceConfig.body);
    const turn = iceBody.iceServers.find((server) =>
      [].concat(server.urls).some((url) => url.startsWith("turn")),
    );
    assert.ok(turn);
    assert.deepEqual(turn.urls, [
      "turn:turn.example.com:3478",
      "turns:turn.example.com:5349",
    ]);
    assert.equal(turn.username, "user");
    assert.equal(turn.credential, "secret");
  } finally {
    await stopServer(child);
  }
});

test("restores voice signaling after a player reconnects", async () => {
  const { child, port } = await startServer();
  try {
    const { host, guest, code, joined } = await openPair(port);
    host.send({ type: "voice_ready" });
    guest.send({ type: "voice_ready" });
    await host.waitFor(
      (message) =>
        message.type === "voice_presence" &&
        message.voice.a === true &&
        message.voice.b === true,
    );
    await guest.waitFor(
      (message) =>
        message.type === "voice_presence" &&
        message.voice.a === true &&
        message.voice.b === true,
    );

    guest.close();
    await host.waitFor(
      (message) =>
        message.type === "voice_presence" &&
        message.voice.a === true &&
        message.voice.b === false,
    );

    const guestAgain = connectClient(port, "guest-again");
    await guestAgain.open;
    guestAgain.send({
      type: "reconnect",
      code,
      token: joined.sessionToken,
    });
    await guestAgain.waitFor((message) => message.type === "room_state");
    await host.waitFor(
      (message) =>
        message.type === "voice_presence" &&
        message.voice.a === true &&
        message.voice.b === false,
    );
    guestAgain.send({ type: "voice_ready" });
    await host.waitFor(
      (message) =>
        message.type === "voice_presence" &&
        message.voice.a === true &&
        message.voice.b === true,
    );
    host.send({
      type: "voice_signal",
      payload: { kind: "offer", description: { type: "offer", sdp: "v=0" } },
    });
    const signal = await guestAgain.waitFor(
      (message) => message.type === "voice_signal",
    );
    assert.equal(signal.payload.kind, "offer");
    guestAgain.close();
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

    const round = await startFirstRound(host, guest);
    assert.equal(round.round, 1);
    assert.equal(round.mode.type, "reaction");

    await host.waitFor((message) => message.type === "reaction_signal");
    host.send({ type: "game_input" });
    const reactionSettling = await host.waitFor(
      (message) => message.type === "round_settling",
    );
    assert.equal(reactionSettling.duration, 1700);
    const ended = await host.waitFor(
      (message) => message.type === "game_end",
    );
    assert.equal(ended.winner, "a");
    assert.equal(ended.scores.a, 1);

    const { question } = await revealQuestion(host, guest, ended.winner, 1);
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
    assert.equal(shared.canReject, true);
    assert.equal(shared.rejections, 0);

    guest.send({ type: "review_answer", decision: "accept" });
    const wrongJudge = await guest.waitFor(
      (message) => message.type === "error",
    );
    assert.match(wrongJudge.message, /由获胜方来决定/);

    // The winner gets one rejection; the loser must answer again.
    host.send({ type: "review_answer", decision: "reject" });
    const rejected = await guest.waitFor(
      (message) => message.type === "answer_rejected",
    );
    assert.equal(rejected.loser, "b");
    assert.equal(rejected.rejections, 1);
    assert.equal(rejected.canReject, false);

    guest.send({ type: "submit_answer", answer: "这是认真重写后的回答。" });
    const secondAnswer = await host.waitFor(
      (message) => message.type === "answer_submitted",
    );
    assert.equal(secondAnswer.answer, "这是认真重写后的回答。");
    assert.equal(secondAnswer.rejections, 1);
    assert.equal(secondAnswer.canReject, false);

    host.send({ type: "review_answer", decision: "reject" });
    const secondReject = await host.waitFor(
      (message) => message.type === "error",
    );
    assert.match(secondReject.message, /最多只能退回一次/);

    host.send({ type: "review_answer", decision: "accept" });
    const accepted = await host.waitFor(
      (message) => message.type === "answer_accepted",
    );
    assert.equal(accepted.answer, "这是认真重写后的回答。");
    const secondRound = await readyUpBoth(host, guest, 2);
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

    const round = await startFirstRound(host, guest);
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

    await host.waitFor((message) => message.type === "question_picking", 5000);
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

test("dice mode rolls on the server, rerolls ties, and awards the higher value", async () => {
  const { child, port } = await startServer({ GAME_MODES: "dice" });
  const clients = [];
  try {
    const { host, guest } = await openPair(port);
    clients.push(host, guest);

    const round = await startFirstRound(host, guest);
    assert.equal(round.mode.type, "dice");
    assert.deepEqual(round.game.rolls, { a: null, b: null });
    assert.deepEqual(round.game.rolling, { a: false, b: false });

    let ended = null;
    let finalRolls = null;
    let settlingSeen = false;
    for (let attempt = 1; attempt <= 12 && !ended; attempt += 1) {
      const rolls = {};
      host.send({ type: "game_input" });
      const rollingA = await host.waitFor(
        (message) =>
          message.type === "dice_rolling" && message.player === "a",
      );
      assert.equal(rollingA.auto, false);
      const rolledA = await host.waitFor(
        (message) => message.type === "dice_rolled" && message.player === "a",
      );
      assert.equal(Object.hasOwn(rolledA, "choice"), false);
      assert.ok(Number.isInteger(rolledA.value));
      assert.ok(rolledA.value >= 1 && rolledA.value <= 6);
      rolls.a = rolledA.value;

      guest.send({ type: "game_input" });
      let settled = false;
      while (!settled) {
        const event = await host.waitFor(
          (message) =>
            [
              "dice_rolling",
              "dice_rolled",
              "dice_tie",
              "round_settling",
              "game_end",
              "dice_reset",
            ].includes(message.type),
          6000,
        );
        if (event.type === "dice_rolling") {
          continue;
        }
        if (event.type === "round_settling") {
          assert.equal(event.duration, 2000);
          settlingSeen = true;
          continue;
        }
        if (event.type === "dice_rolled" && event.player === "b") {
          assert.ok(event.value >= 1 && event.value <= 6);
          assert.deepEqual(event.rolls, { a: rolls.a, b: event.value });
          rolls.b = event.value;
        } else if (event.type === "dice_tie") {
          assert.equal(event.rolls.a, event.rolls.b);
        } else if (event.type === "game_end") {
          ended = event;
          finalRolls = { ...rolls };
          settled = true;
        } else if (event.type === "dice_reset") {
          settled = true;
        }
      }
    }

    assert.ok(ended, "dice should resolve within 12 attempts");
    assert.equal(settlingSeen, true);
    assert.ok(finalRolls.a >= 1 && finalRolls.b >= 1);
    assert.notEqual(finalRolls.a, finalRolls.b);
    assert.equal(
      ended.winner,
      finalRolls.a > finalRolls.b ? "a" : "b",
    );
    assert.match(ended.detail, new RegExp(`${finalRolls.a} : ${finalRolls.b}`));
  } finally {
    for (const client of clients) {
      try {
        client.close();
      } catch {}
    }
    await stopServer(child);
  }
});

test("rock paper scissors hides picks, rerolls ties, and resolves winners", async () => {
  const { child, port } = await startServer({ GAME_MODES: "rps" });
  const clients = [];
  try {
    const { host, guest } = await openPair(port);
    clients.push(host, guest);

    const round = await startFirstRound(host, guest);
    assert.equal(round.mode.type, "rps");
    assert.deepEqual(round.game.picks, { a: null, b: null });

    host.send({ type: "game_input", choice: "rock" });
    const lockedA = await host.waitFor(
      (message) => message.type === "rps_locked" && message.player === "a",
    );
    assert.deepEqual(lockedA.locked, { a: true, b: false });
    assert.equal(Object.hasOwn(lockedA, "choices"), false);
    assert.equal(Object.hasOwn(lockedA, "pick"), false);

    guest.send({ type: "game_input", choice: "laser" });
    guest.send({ type: "game_input", choice: "rock" });
    const tie = await host.waitFor(
      (message) => message.type === "rps_result",
    );
    assert.equal(tie.tie, true);
    assert.equal(tie.winner, null);
    assert.deepEqual(tie.choices, { a: "rock", b: "rock" });
    await host.waitFor((message) => message.type === "rps_reset");

    host.send({ type: "game_input", choice: "paper" });
    guest.send({ type: "game_input", choice: "rock" });
    const result = await host.waitFor(
      (message) => message.type === "rps_result",
    );
    assert.equal(result.tie, false);
    assert.equal(result.winner, "a");
    assert.deepEqual(result.choices, { a: "paper", b: "rock" });
    const ended = await host.waitFor(
      (message) => message.type === "game_end",
      5000,
    );
    assert.equal(ended.winner, "a");
    assert.match(ended.detail, /布 对 石头/);
  } finally {
    for (const client of clients) {
      try {
        client.close();
      } catch {}
    }
    await stopServer(child);
  }
});

test("lucky coin rerolls matching guesses and pays the correct face", async () => {
  const { child, port } = await startServer({ GAME_MODES: "coin" });
  const clients = [];
  try {
    const { host, guest } = await openPair(port);
    clients.push(host, guest);

    const round = await startFirstRound(host, guest);
    assert.equal(round.mode.type, "coin");
    assert.equal(round.game.face, null);

    host.send({ type: "game_input", choice: "heads" });
    guest.send({ type: "game_input", choice: "heads" });
    const tie = await host.waitFor(
      (message) => message.type === "coin_result",
    );
    assert.equal(tie.tie, true);
    assert.equal(tie.winner, null);
    assert.deepEqual(tie.picks, { a: "heads", b: "heads" });
    assert.ok(tie.face === "heads" || tie.face === "tails");
    await host.waitFor((message) => message.type === "coin_reset");

    host.send({ type: "game_input", choice: "heads" });
    guest.send({ type: "game_input", choice: "tails" });
    const result = await host.waitFor(
      (message) => message.type === "coin_result",
    );
    assert.equal(result.tie, false);
    assert.deepEqual(result.picks, { a: "heads", b: "tails" });
    assert.equal(
      result.winner,
      result.face === "heads" ? "a" : "b",
    );
    const ended = await host.waitFor(
      (message) => message.type === "game_end",
      5000,
    );
    assert.equal(ended.winner, result.winner);
  } finally {
    for (const client of clients) {
      try {
        client.close();
      } catch {}
    }
    await stopServer(child);
  }
});

test("quick math hides the answer, locks wrong picks, and resolves the round", async () => {
  const { child, port } = await startServer({ GAME_MODES: "quiz" });
  const clients = [];
  try {
    const { host, guest } = await openPair(port);
    clients.push(host, guest);

    const round = await startFirstRound(host, guest);
    assert.equal(round.mode.type, "quiz");
    assert.equal(Object.hasOwn(round.game, "answer"), false);

    let ended = null;
    let questionsSeen = 0;
    for (let attempt = 1; attempt <= 3 && !ended; attempt += 1) {
      const question = await host.waitFor(
        (message) => message.type === "quiz_question",
        6000,
      );
      questionsSeen += 1;
      assert.equal(question.index, attempt);
      assert.equal(question.options.length, 4);
      assert.equal(new Set(question.options).size, 4);
      assert.equal(Object.hasOwn(question, "answer"), false);

      const hostChoice = ((attempt - 1) * 2) % 4;
      const guestChoice = (hostChoice + 1) % 4;
      host.send({ type: "game_input", choice: hostChoice });
      guest.send({ type: "game_input", choice: guestChoice });

      let result = null;
      while (!result && !ended) {
        const event = await host.waitFor(
          (message) =>
            ["quiz_locked", "quiz_result", "game_end"].includes(message.type),
          6000,
        );
        if (event.type === "quiz_result") {
          result = event;
        } else if (event.type === "game_end") {
          ended = event;
        }
      }
      if (ended) break;

      assert.ok(result.correctIndex >= 0 && result.correctIndex < 4);
      assert.equal(typeof result.correctValue, "number");
      if (result.winner) {
        assert.equal(
          result.correctIndex,
          result.winner === "a" ? hostChoice : guestChoice,
        );
        ended = await host.waitFor(
          (message) => message.type === "game_end",
          6000,
        );
        assert.equal(ended.winner, result.winner);
      } else {
        assert.deepEqual(result.locked, { a: true, b: true });
        if (attempt === 3) {
          ended = await host.waitFor(
            (message) => message.type === "game_end",
            6000,
          );
        }
      }
    }

    assert.ok(questionsSeen >= 1);
    assert.ok(ended, "quiz should resolve within three questions");
    assert.ok(ended.winner === "a" || ended.winner === "b");
  } finally {
    for (const client of clients) {
      try {
        client.close();
      } catch {}
    }
    await stopServer(child);
  }
});

test("mode history avoids repeats within the recent window", async () => {
  const { child, port } = await startServer({ GAME_MODES: "rps,coin" });
  const clients = [];
  try {
    const { host, guest } = await openPair(port);
    clients.push(host, guest);

    const modes = [];
    host.send({ type: "start_round" });
    for (let roundNumber = 1; roundNumber <= 4; roundNumber += 1) {
      const round = await readyUpBoth(host, guest, roundNumber);
      modes.push(round.mode.type);

      if (round.mode.type === "rps") {
        host.send({ type: "game_input", choice: "rock" });
        guest.send({ type: "game_input", choice: "scissors" });
      } else {
        assert.equal(round.mode.type, "coin");
        host.send({ type: "game_input", choice: "heads" });
        guest.send({ type: "game_input", choice: "tails" });
      }

      const ended = await host.waitFor(
        (message) => message.type === "game_end",
        6000,
      );
      const { question } = await revealQuestion(
        host,
        guest,
        ended.winner,
        roundNumber,
      );
      const loser = question.loser === "a" ? host : guest;
      const winner = question.winner === "a" ? host : guest;
      loser.send({
        type: "submit_answer",
        answer: `第 ${roundNumber} 局的真心话回答。`,
      });
      await host.waitFor(
        (message) =>
          message.type === "answer_submitted" && message.round === roundNumber,
        5000,
      );
      if (roundNumber < 4) {
        winner.send({ type: "review_answer", decision: "accept" });
      }
    }

    assert.equal(modes.length, 4);
    assert.equal(new Set(modes).size, 2);
    for (let index = 1; index < modes.length; index += 1) {
      assert.notEqual(
        modes[index],
        modes[index - 1],
        `mode repeated too soon: ${modes.join(" -> ")}`,
      );
    }
  } finally {
    for (const client of clients) {
      try {
        client.close();
      } catch {}
    }
    await stopServer(child);
  }
});

test("memory mode hides the sequence, resets mistakes, and rewards a clean replay", async () => {
  const { child, port } = await startServer({ GAME_MODES: "memory" });
  const clients = [];
  try {
    const { host, guest } = await openPair(port);
    clients.push(host, guest);

    const round = await startFirstRound(host, guest);
    assert.equal(round.mode.type, "memory");
    assert.equal(Object.hasOwn(round.game, "sequence"), false);
    assert.ok(round.game.length >= 4 && round.game.length <= 5);

    const sequence = [];
    let inputOpen = null;
    while (!inputOpen) {
      const event = await host.waitFor(
        (message) =>
          message.type === "memory_flash" || message.type === "memory_input",
        8000,
      );
      if (event.type === "memory_flash" && event.on) {
        sequence.push(event.symbol);
      } else if (event.type === "memory_input") {
        inputOpen = event;
      }
    }
    assert.equal(sequence.length, round.game.length);
    assert.equal(inputOpen.length, round.game.length);
    assert.ok(sequence.every((symbol) => symbol >= 0 && symbol < 4));

    const wrong = (sequence[0] + 1) % 4;
    guest.send({ type: "game_input", choice: wrong });
    const mistake = await host.waitFor(
      (message) => message.type === "memory_wrong",
    );
    assert.equal(mistake.player, "b");
    assert.deepEqual(mistake.progress, { a: 0, b: 0 });
    assert.ok(mistake.resumeAt > Date.now());

    for (const [index, symbol] of sequence.entries()) {
      host.send({ type: "game_input", choice: symbol });
      if (index < sequence.length - 1) {
        await new Promise((resolve) => setTimeout(resolve, 135));
      }
    }
    const ended = await host.waitFor(
      (message) => message.type === "game_end",
      5000,
    );
    assert.equal(ended.winner, "a");
    assert.match(ended.detail, new RegExp(`${sequence.length} 盏灯`));
  } finally {
    for (const client of clients) {
      try {
        client.close();
      } catch {}
    }
    await stopServer(child);
  }
});

test("odd-one-out runs a best of three and locks wrong guesses", async () => {
  const { child, port } = await startServer({ GAME_MODES: "odd" });
  const clients = [];
  try {
    const { host, guest } = await openPair(port);
    clients.push(host, guest);

    const round = await startFirstRound(host, guest);
    assert.equal(round.mode.type, "odd");

    const findOdd = (cells) => {
      const counts = new Map();
      for (const cell of cells) {
        counts.set(cell, (counts.get(cell) || 0) + 1);
      }
      const oddSymbol = [...counts.entries()].find(
        ([, count]) => count === 1,
      )?.[0];
      return cells.indexOf(oddSymbol);
    };

    const board1 = await host.waitFor(
      (message) => message.type === "odd_board",
    );
    assert.equal(board1.boardIndex, 1);
    assert.equal(board1.cells.length, 25);
    assert.equal(Object.hasOwn(board1, "oddIndex"), false);
    const odd1 = findOdd(board1.cells);
    assert.ok(odd1 >= 0);

    guest.send({ type: "game_input", choice: (odd1 + 1) % 25 });
    const wrong = await host.waitFor(
      (message) => message.type === "odd_locked",
    );
    assert.equal(wrong.player, "b");
    assert.deepEqual(wrong.locked, { a: false, b: true });

    host.send({ type: "game_input", choice: odd1 });
    const firstResult = await host.waitFor(
      (message) => message.type === "odd_result",
    );
    assert.equal(firstResult.winner, "a");
    assert.equal(firstResult.oddIndex, odd1);
    assert.deepEqual(firstResult.boardWins, { a: 1, b: 0 });

    const board2 = await host.waitFor(
      (message) => message.type === "odd_board" && message.boardIndex === 2,
      5000,
    );
    const odd2 = findOdd(board2.cells);
    host.send({ type: "game_input", choice: odd2 });
    const secondResult = await host.waitFor(
      (message) =>
        message.type === "odd_result" && message.boardIndex === 2,
    );
    assert.equal(secondResult.winner, "a");
    assert.deepEqual(secondResult.boardWins, { a: 2, b: 0 });

    const ended = await host.waitFor(
      (message) => message.type === "game_end",
      5000,
    );
    assert.equal(ended.winner, "a");
    assert.match(ended.detail, /三局两胜/);
  } finally {
    for (const client of clients) {
      try {
        client.close();
      } catch {}
    }
    await stopServer(child);
  }
});

test("blackjack keeps hands private, allows hit and stand, then pays the winner", async () => {
  const { child, port } = await startServer({ GAME_MODES: "blackjack" });
  const clients = [];
  try {
    const { host, guest } = await openPair(port);
    clients.push(host, guest);

    const round = await startFirstRound(host, guest);
    assert.equal(round.mode.type, "blackjack");
    assert.equal(Object.hasOwn(round.game, "hands"), false);
    assert.equal(Object.hasOwn(round.game, "deck"), false);

    const hostDeal = await host.waitFor(
      (message) => message.type === "blackjack_state" && message.action === "deal",
    );
    const guestDeal = await guest.waitFor(
      (message) => message.type === "blackjack_state" && message.action === "deal",
    );
    assert.equal(hostDeal.hand.length, 2);
    assert.equal(guestDeal.hand.length, 2);
    assert.equal(hostDeal.opponentCards, null);
    assert.equal(guestDeal.opponentCards, null);
    const allCards = [...hostDeal.hand, ...guestDeal.hand].map(
      (card) => `${card.rank}${card.suit}`,
    );
    assert.equal(new Set(allCards).size, 4);

    host.send({ type: "game_input", action: "hit" });
    const guestSawHit = await guest.waitFor(
      (message) =>
        message.type === "blackjack_state" && message.action === "hit",
    );
    assert.equal(guestSawHit.player, "a");
    assert.equal(guestSawHit.hand.length, 2);
    assert.equal(guestSawHit.opponentCount, 3);
    assert.equal(guestSawHit.opponentCards, null);

    host.send({ type: "game_input", action: "stand" });
    guest.send({ type: "game_input", action: "stand" });
    const result = await host.waitFor(
      (message) => message.type === "blackjack_result",
      5000,
    );
    assert.ok(result.winner === "a" || result.winner === "b");
    assert.equal(result.hands.a.length, 3);
    assert.equal(result.hands.b.length, 2);
    assert.ok(result.totals.a >= 0 && result.totals.b >= 0);

    const ended = await host.waitFor(
      (message) => message.type === "game_end",
      6000,
    );
    assert.equal(ended.winner, result.winner);
    assert.equal(ended.detail, result.detail);
  } finally {
    for (const client of clients) {
      try {
        client.close();
      } catch {}
    }
    await stopServer(child);
  }
});

test("whack-a-mole spawns server-side targets and counts one hit per player", async () => {
  const { child, port } = await startServer({ GAME_MODES: "mole" });
  const clients = [];
  try {
    const { host, guest } = await openPair(port);
    clients.push(host, guest);

    const round = await startFirstRound(host, guest);
    assert.equal(round.mode.type, "mole");
    assert.equal(round.game.live, false);

    await host.waitFor((message) => message.type === "mole_live", 5000);
    const spawn = await host.waitFor(
      (message) => message.type === "mole_spawn",
      3000,
    );
    assert.ok(spawn.hole >= 0 && spawn.hole < 9);
    assert.ok(
      spawn.until - spawn.at >= 900 && spawn.until - spawn.at <= 950,
      `unexpected mole lifetime: ${spawn.until - spawn.at}ms`,
    );

    host.send({ type: "game_input", choice: spawn.hole });
    guest.send({ type: "game_input", choice: spawn.hole });
    host.send({ type: "game_input", choice: spawn.hole });

    const hitA = await host.waitFor(
      (message) => message.type === "mole_hit" && message.player === "a",
    );
    const hitB = await host.waitFor(
      (message) => message.type === "mole_hit" && message.player === "b",
    );
    assert.equal(hitA.hits.a, 1);
    assert.equal(hitA.hits.b, 0);
    assert.equal(hitB.hits.b, 1);

    const ended = await host.waitFor(
      (message) => message.type === "game_end",
      12000,
    );
    assert.ok(ended.winner === "a" || ended.winner === "b");
    assert.match(ended.detail, /地鼠 1 : 1|双方都敲中 1 只/);
  } finally {
    for (const client of clients) {
      try {
        client.close();
      } catch {}
    }
    await stopServer(child);
  }
});

test("tic-tac-toe enforces turns and ends on a three-in-a-row", async () => {
  const { child, port } = await startServer({ GAME_MODES: "tictactoe" });
  const clients = [];
  try {
    const { host, guest } = await openPair(port);
    clients.push(host, guest);
    const bySlot = { a: host, b: guest };

    const round = await startFirstRound(host, guest);
    assert.equal(round.mode.type, "tictactoe");
    assert.equal(round.game.board.length, 9);
    const first = round.game.firstPlayer;
    const second = first === "a" ? "b" : "a";

    // The second player cannot move out of turn.
    bySlot[second].send({ type: "game_input", choice: 0 });
    bySlot[first].send({ type: "game_input", choice: 0 });
    const firstMove = await host.waitFor(
      (message) => message.type === "tic_state" && message.lastMove === 0,
    );
    assert.equal(firstMove.board[0], first);
    assert.equal(firstMove.turn, second);

    const moves = [
      [second, 3],
      [first, 1],
      [second, 4],
      [first, 2],
    ];
    let finalState = null;
    for (const [slot, cell] of moves) {
      bySlot[slot].send({ type: "game_input", choice: cell });
      finalState = await host.waitFor(
        (message) =>
          message.type === "tic_state" && message.lastMove === cell,
      );
      assert.equal(finalState.board[cell], slot);
    }
    assert.equal(finalState.resolving, true);
    assert.equal(finalState.winner, first);
    assert.deepEqual(finalState.winningLine, [0, 1, 2]);

    const ended = await host.waitFor(
      (message) => message.type === "game_end",
      5000,
    );
    assert.equal(ended.winner, first);
    assert.match(ended.detail, /连成一线/);
  } finally {
    for (const client of clients) {
      try {
        client.close();
      } catch {}
    }
    await stopServer(child);
  }
});

test("gomoku detects five in a row on the server", async () => {
  const { child, port } = await startServer({ GAME_MODES: "gomoku" });
  const clients = [];
  try {
    const { host, guest } = await openPair(port);
    clients.push(host, guest);
    const bySlot = { a: host, b: guest };

    const round = await startFirstRound(host, guest);
    assert.equal(round.mode.type, "gomoku");
    assert.equal(round.game.size, 11);
    assert.equal(round.game.board.length, 121);
    const first = round.game.firstPlayer;
    const second = first === "a" ? "b" : "a";

    const sequence = [
      [first, 55],
      [second, 66],
      [first, 56],
      [second, 67],
      [first, 57],
      [second, 68],
      [first, 58],
      [second, 69],
      [first, 59],
    ];
    let finalState = null;
    for (const [slot, cell] of sequence) {
      bySlot[slot].send({ type: "game_input", choice: cell });
      finalState = await host.waitFor(
        (message) =>
          message.type === "gomoku_state" && message.lastMove === cell,
      );
      assert.equal(finalState.board[cell], slot);
    }
    assert.equal(finalState.winner, first);
    assert.deepEqual(finalState.winningLine, [55, 56, 57, 58, 59]);
    assert.equal(finalState.resolving, true);

    const ended = await host.waitFor(
      (message) => message.type === "game_end",
      6000,
    );
    assert.equal(ended.winner, first);
    assert.match(ended.detail, /连成五子/);
  } finally {
    for (const client of clients) {
      try {
        client.close();
      } catch {}
    }
    await stopServer(child);
  }
});

test("winner can review a spoken answer directly without waiting for text", async () => {
  const { child, port } = await startServer({ GAME_MODES: "reaction" });
  const clients = [];
  try {
    const { host, guest } = await openPair(port);
    clients.push(host, guest);

    await startFirstRound(host, guest);
    await host.waitFor((message) => message.type === "reaction_signal");
    host.send({ type: "game_input" });
    const ended = await host.waitFor((message) => message.type === "game_end");
    const { question } = await revealQuestion(host, guest, ended.winner, 1);
    assert.equal(question.winner, "a");
    assert.equal(question.answer, "");

    host.send({ type: "review_answer", decision: "reject" });
    const firstReject = await guest.waitFor(
      (message) => message.type === "answer_rejected",
    );
    assert.equal(firstReject.rejections, 1);
    assert.equal(firstReject.canReject, false);

    host.send({ type: "review_answer", decision: "reject" });
    const secondReject = await host.waitFor(
      (message) => message.type === "error",
    );
    assert.match(secondReject.message, /最多只能退回一次/);

    // No text was ever submitted: the winner accepts the spoken answer directly.
    host.send({ type: "review_answer", decision: "accept" });
    const accepted = await host.waitFor(
      (message) => message.type === "answer_accepted",
    );
    assert.equal(accepted.answer, "");
    assert.equal(accepted.method, "voice");
    assert.equal(accepted.winner, "a");

    const roundTwo = await readyUpBoth(host, guest, 2);
    assert.equal(roundTwo.round, 2);
  } finally {
    for (const client of clients) {
      try {
        client.close();
      } catch {}
    }
    await stopServer(child);
  }
});

test("loser can request one question swap and the winner decides", async () => {
  const { child, port } = await startServer({ GAME_MODES: "reaction" });
  const clients = [];
  try {
    const { host, guest } = await openPair(port);
    clients.push(host, guest);

    await startFirstRound(host, guest);
    await host.waitFor((message) => message.type === "reaction_signal");
    host.send({ type: "game_input" });
    const ended = await host.waitFor((message) => message.type === "game_end");
    const { question } = await revealQuestion(host, guest, ended.winner, 1);
    assert.equal(question.loser, "b");
    assert.equal(question.swapUsed, false);
    assert.equal(question.swapRequested, false);

    host.send({ type: "request_swap" });
    const winnerCannotRequest = await host.waitFor(
      (message) => message.type === "error",
    );
    assert.match(winnerCannotRequest.message, /只有本题的答题者/);

    guest.send({ type: "request_swap" });
    const requested = await host.waitFor(
      (message) => message.type === "swap_requested",
    );
    assert.equal(requested.text, question.text);

    guest.send({ type: "respond_swap", decision: "accept" });
    const loserCannotDecide = await guest.waitFor(
      (message) => message.type === "error",
    );
    assert.match(loserCannotDecide.message, /只有获胜方/);

    host.send({ type: "respond_swap", decision: "accept" });
    const swapped = await host.waitFor(
      (message) => message.type === "question" && message.swapped === true,
    );
    assert.notEqual(swapped.text, question.text);
    assert.equal(swapped.swapUsed, true);
    assert.equal(swapped.swapRequested, false);
    assert.equal(swapped.answer, "");
    assert.equal(swapped.loser, "b");
    assert.equal(swapped.round, 1);

    guest.send({ type: "request_swap" });
    const secondRequest = await guest.waitFor(
      (message) => message.type === "error",
    );
    assert.match(secondRequest.message, /最多只能申请换题一次/);

    guest.send({ type: "submit_answer", answer: "换题之后的回答。" });
    await host.waitFor(
      (message) =>
        message.type === "answer_submitted" && message.round === 1,
    );
    host.send({ type: "review_answer", decision: "accept" });
    await host.waitFor(
      (message) => message.type === "answer_accepted" && message.round === 1,
    );

    await readyUpBoth(host, guest, 2);
    await host.waitFor((message) => message.type === "reaction_signal");
    host.send({ type: "game_input" });
    const endedSecond = await host.waitFor(
      (message) => message.type === "game_end",
    );
    const { question: secondQuestion } = await revealQuestion(
      host,
      guest,
      endedSecond.winner,
      2,
    );

    guest.send({ type: "request_swap" });
    await host.waitFor(
      (message) => message.type === "swap_requested" && message.round === 2,
    );
    host.send({ type: "respond_swap", decision: "deny" });
    const denied = await guest.waitFor(
      (message) => message.type === "swap_denied" && message.round === 2,
    );
    assert.equal(denied.text, secondQuestion.text);

    guest.send({ type: "submit_answer", answer: "被拒绝换题后继续回答原题。" });
    const continued = await host.waitFor(
      (message) =>
        message.type === "answer_submitted" && message.round === 2,
    );
    assert.equal(continued.answer, "被拒绝换题后继续回答原题。");
  } finally {
    for (const client of clients) {
      try {
        client.close();
      } catch {}
    }
    await stopServer(child);
  }
});

test("winner can reroll question candidates and submit a custom question", async () => {
  const { child, port } = await startServer({ GAME_MODES: "reaction" });
  const clients = [];
  try {
    const { host, guest } = await openPair(port);
    clients.push(host, guest);

    await startFirstRound(host, guest);
    await host.waitFor((message) => message.type === "reaction_signal");
    host.send({ type: "game_input" });
    const ended = await host.waitFor((message) => message.type === "game_end");
    assert.equal(ended.winner, "a");

    const picking = await host.waitFor(
      (message) => message.type === "question_picking",
    );
    assert.equal(picking.winner, "a");
    await guest.waitFor((message) => message.type === "question_picking");
    const first = await host.waitFor(
      (message) => message.type === "question_candidate",
    );
    assert.equal(first.rolls, 1);
    assert.ok(first.candidate.text);
    const texts = new Set([first.candidate.text]);
    assert.equal(
      guest.inbox.some((message) => message.type === "question_candidate"),
      false,
    );

    for (let rolls = 2; rolls <= 6; rolls += 1) {
      host.send({ type: "roll_question" });
      const next = await host.waitFor(
        (message) =>
          message.type === "question_candidate" && message.rolls === rolls,
      );
      assert.ok(next.candidate.text);
      assert.equal(texts.has(next.candidate.text), false);
      texts.add(next.candidate.text);
    }
    assert.equal(
      guest.inbox.some((message) => message.type === "question_candidate"),
      false,
    );

    host.send({ type: "custom_question", text: " a " });
    const tooShort = await host.waitFor(
      (message) => message.type === "error",
    );
    assert.match(tooShort.message, /至少写两个字/);

    const customText = "如果明天只有我们两个人，你最想一起做什么？";
    host.send({ type: "custom_question", text: `  ${customText}  ` });
    const published = await host.waitFor(
      (message) => message.type === "question" && message.round === 1,
    );
    assert.equal(published.text, customText);
    assert.equal(published.tag, "自定义");
    assert.equal(published.custom, true);
    assert.equal(published.sharp, false);
    const guestPublished = await guest.waitFor(
      (message) => message.type === "question" && message.round === 1,
    );
    assert.equal(guestPublished.text, customText);
    assert.equal(
      guest.inbox.some((message) => message.type === "question_candidate"),
      false,
    );
  } finally {
    for (const client of clients) {
      try {
        client.close();
      } catch {}
    }
    await stopServer(child);
  }
});

test("the retired color mode is no longer selectable", async () => {
  const { child, port } = await startServer({ GAME_MODES: "color" });
  const clients = [];
  try {
    const { host, guest } = await openPair(port);
    clients.push(host, guest);
    const round = await startFirstRound(host, guest);
    assert.notEqual(round.mode.type, "color");
    assert.notEqual(round.mode.title, "情绪色卡");
    assert.ok(round.game.type);
  } finally {
    for (const client of clients) {
      try {
        client.close();
      } catch {}
    }
    await stopServer(child);
  }
});

test("silent ten hides the countdown and scores by closeness to 10 seconds", async () => {
  const { child, port } = await startServer({ GAME_MODES: "silent" });
  const clients = [];
  try {
    const { host, guest } = await openPair(port);
    clients.push(host, guest);
    const round = await startFirstRound(host, guest);
    assert.equal(round.mode.type, "silent");
    assert.equal(round.game.picked.a, false);
    assert.equal(round.game.picked.b, false);

    await new Promise((resolve) =>
      setTimeout(resolve, Math.max(0, round.game.startAt - Date.now()) + 30),
    );
    host.send({ type: "game_input" });
    const firstPick = await guest.waitFor(
      (message) => message.type === "silent_picked",
    );
    assert.equal(firstPick.player, "a");
    assert.deepEqual(firstPick.picked, { a: true, b: false });

    guest.send({ type: "game_input" });
    const result = await host.waitFor(
      (message) => message.type === "silent_result",
      5000,
    );
    assert.ok(result.picks.a >= 0);
    assert.ok(result.picks.b >= 0);
    assert.ok(result.winner === "a" || result.winner === "b");

    const ended = await host.waitFor((message) => message.type === "game_end", 6000);
    assert.equal(ended.winner, result.winner);
    assert.match(ended.detail, /秒/);
  } finally {
    for (const client of clients) {
      try {
        client.close();
      } catch {}
    }
    await stopServer(child);
  }
});

test("memory progress broadcasts the click sequence and resets it on mistakes", async () => {
  const { child, port } = await startServer({ GAME_MODES: "memory" });
  const clients = [];
  try {
    const { host, guest } = await openPair(port);
    clients.push(host, guest);
    await startFirstRound(host, guest);

    const sequence = [];
    let inputOpen = null;
    while (!inputOpen) {
      const event = await host.waitFor(
        (message) => message.type === "memory_flash" || message.type === "memory_input",
        8000,
      );
      if (event.type === "memory_flash" && event.on) {
        sequence.push(event.symbol);
      } else if (event.type === "memory_input") {
        inputOpen = event;
      }
    }
    host.send({ type: "game_input", choice: sequence[0] });
    const progress = await host.waitFor(
      (message) => message.type === "memory_progress",
    );
    assert.deepEqual(progress.clicks, { a: [sequence[0]], b: [] });

    const wrong = [0, 1, 2, 3].find(
      (symbol) => symbol !== sequence[0] && symbol !== sequence[1],
    );
    await new Promise((resolve) => setTimeout(resolve, 140));
    host.send({ type: "game_input", choice: wrong });
    const mistake = await host.waitFor(
      (message) => message.type === "memory_wrong",
    );
    assert.deepEqual(mistake.clicks, { a: [], b: [] });
  } finally {
    for (const client of clients) {
      try {
        client.close();
      } catch {}
    }
    await stopServer(child);
  }
});

test("whack-a-mole reports a miss to the player who clicked an empty hole", async () => {
  const { child, port } = await startServer({ GAME_MODES: "mole" });
  const clients = [];
  try {
    const { host, guest } = await openPair(port);
    clients.push(host, guest);
    await startFirstRound(host, guest);
    await host.waitFor((message) => message.type === "mole_live", 5000);
    const spawn = await host.waitFor(
      (message) => message.type === "mole_spawn",
      3000,
    );
    const emptyHole = (spawn.hole + 1) % 9;
    host.send({ type: "game_input", choice: emptyHole });
    const miss = await host.waitFor(
      (message) => message.type === "mole_miss",
      2000,
    );
    assert.equal(miss.hole, emptyHole);
    assert.equal(
      guest.inbox.some((message) => message.type === "mole_miss"),
      false,
    );
  } finally {
    for (const client of clients) {
      try {
        client.close();
      } catch {}
    }
    await stopServer(child);
  }
});

test("tic-tac-toe rotates out a player's oldest stone instead of ending in a draw", async () => {
  const { child, port } = await startServer({ GAME_MODES: "tictactoe" });
  const clients = [];
  try {
    const { host, guest } = await openPair(port);
    clients.push(host, guest);
    const bySlot = { a: host, b: guest };
    const round = await startFirstRound(host, guest);
    const first = round.game.firstPlayer;
    const second = first === "a" ? "b" : "a";

    const sequence = [
      [first, 0],
      [second, 3],
      [first, 1],
      [second, 4],
      [first, 8],
      [second, 6],
    ];
    let state = null;
    for (const [slot, cell] of sequence) {
      bySlot[slot].send({ type: "game_input", choice: cell });
      state = await host.waitFor(
        (message) => message.type === "tic_state" && message.lastMove === cell,
      );
    }
    // Each player now holds 3 stones; the first player's next move removes cell 0.
    bySlot[first].send({ type: "game_input", choice: 2 });
    state = await host.waitFor(
      (message) => message.type === "tic_state" && message.lastMove === 2,
    );
    assert.equal(state.expired, 0);
    assert.equal(state.board[0], null);
    assert.equal(state.board[2], first);
    assert.deepEqual(state.order[first], [1, 8, 2]);
    assert.equal(Object.hasOwn(state, "draw"), false);
  } finally {
    for (const client of clients) {
      try {
        client.close();
      } catch {}
    }
    await stopServer(child);
  }
});

test("blackjack hides a bust from the opponent until showdown", async () => {
  const { child, port } = await startServer({ GAME_MODES: "blackjack" });
  const clients = [];
  try {
    const { host, guest } = await openPair(port);
    clients.push(host, guest);
    await startFirstRound(host, guest);
    const hostDeal = await host.waitFor(
      (message) => message.type === "blackjack_state" && message.action === "deal",
    );
    assert.equal(hostDeal.opponentBust, false);

    // Hit until bust or five cards; the opponent must never see a bust.
    let hostState = hostDeal;
    for (let i = 0; i < 5 && hostState.total <= 21; i += 1) {
      host.send({ type: "game_input", action: "hit" });
      hostState = await host.waitFor(
        (message) =>
          message.type === "blackjack_state" &&
          message.action === "hit" &&
          message.player === "a",
        3000,
      );
      const guestView = await guest.waitFor(
        (message) =>
          message.type === "blackjack_state" && message.action === "hit",
        3000,
      );
      assert.equal(guestView.opponentBust, false);
      assert.equal(guestView.opponentCards, null);
    }
    if (hostState.bust) {
      assert.equal(hostState.bust, true);
    }
  } finally {
    for (const client of clients) {
      try {
        client.close();
      } catch {}
    }
    await stopServer(child);
  }
});
