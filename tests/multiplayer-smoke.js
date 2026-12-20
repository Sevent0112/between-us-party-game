const assert = require("node:assert/strict");
const { WebSocket } = require("ws");

const url = "ws://127.0.0.1:4317";

function client(label) {
  const socket = new WebSocket(url);
  const inbox = [];
  const waiters = [];

  socket.on("message", (raw) => {
    const message = JSON.parse(raw.toString());
    const waiter = waiters.find((item) => item.match(message));
    if (waiter) {
      waiters.splice(waiters.indexOf(waiter), 1);
      clearTimeout(waiter.timer);
      waiter.resolve(message);
    } else {
      inbox.push(message);
    }
  });

  function waitFor(match, timeout = 20000) {
    const found = inbox.findIndex(match);
    if (found >= 0) {
      return Promise.resolve(inbox.splice(found, 1)[0]);
    }
    return new Promise((resolve, reject) => {
      const item = { match, resolve };
      item.timer = setTimeout(() => {
        waiters.splice(waiters.indexOf(item), 1);
        reject(new Error(`${label} timed out waiting for a message`));
      }, timeout);
      waiters.push(item);
    });
  }

  function send(message) {
    socket.send(JSON.stringify(message));
  }

  return {
    socket,
    open: () =>
      new Promise((resolve, reject) => {
        socket.once("open", resolve);
        socket.once("error", reject);
      }),
    waitFor,
    send,
  };
}

async function run() {
  const host = client("host");
  const guest = client("guest");
  await Promise.all([host.open(), guest.open()]);

  host.send({ type: "create_room", name: "房主" });
  const created = await host.waitFor((message) => message.type === "room_state");
  assert.equal(created.you, "a");
  assert.equal(created.players.b, null);
  assert.match(created.code, /^\d{6}$/);

  guest.send({ type: "join_room", name: "访客", code: created.code });
  const joined = await guest.waitFor(
    (message) =>
      message.type === "room_state" && message.players?.b?.name === "访客",
  );
  assert.equal(joined.you, "b");
  assert.equal(joined.players.a.name, "房主");

  guest.send({ type: "set_name", name: "新访客" });
  const renamed = await host.waitFor(
    (message) =>
      message.type === "room_state" && message.players?.b?.name === "新访客",
  );
  assert.equal(renamed.players.a.name, "房主");

  host.send({ type: "voice_ready" });
  guest.send({ type: "voice_ready" });
  const voicePresence = await host.waitFor(
    (message) =>
      message.type === "voice_presence" && message.voice.a && message.voice.b,
  );
  assert.deepEqual(voicePresence.voice, { a: true, b: true });

  guest.send({
    type: "voice_signal",
    payload: {
      kind: "offer",
      description: { type: "offer", sdp: "smoke-test" },
    },
  });
  const voiceSignal = await host.waitFor(
    (message) => message.type === "voice_signal",
  );
  assert.equal(voiceSignal.from, "b");
  assert.equal(voiceSignal.payload.description.sdp, "smoke-test");

  host.send({ type: "start_round" });
  const round = await host.waitFor(
    (message) => message.type === "round_start",
  );
  assert.equal(round.round, 1);
  assert.ok(round.mode.title);

  if (round.mode.type === "reaction") {
    await host.waitFor((message) => message.type === "reaction_signal");
    host.send({ type: "game_input" });
  }

  const end = await host.waitFor(
    (message) => message.type === "game_end",
    40000,
  );
  assert.ok(end.winner === "a" || end.winner === "b");
  assert.ok(end.scores.a + end.scores.b >= 1);

  const question = await host.waitFor(
    (message) => message.type === "question",
    5000,
  );
  const loser = question.loser === "a" ? host : guest;
  const winner = question.winner === "a" ? host : guest;
  loser.send({ type: "submit_answer", answer: "这是联机流程测试回答。" });
  const submitted = await guest.waitFor(
    (message) => message.type === "answer_submitted",
    5000,
  );
  assert.equal(submitted.answer, "这是联机流程测试回答。");

  winner.send({ type: "review_answer", decision: "accept" });
  const nextRound = await host.waitFor(
    (message) => message.type === "round_start" && message.round === 2,
    5000,
  );
  assert.equal(nextRound.round, 2);

  guest.send({ type: "leave_room" });
  const hostAfterLeave = await host.waitFor(
    (message) =>
      message.type === "room_state" &&
      message.players.b === null &&
      message.host === "a",
    5000,
  );
  assert.equal(hostAfterLeave.status, "waiting");

  host.socket.close();
  guest.socket.close();
  console.log("Multiplayer, game loop, and voice signaling smoke test passed.");
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
