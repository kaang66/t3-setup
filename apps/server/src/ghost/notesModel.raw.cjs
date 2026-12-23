// oxlint-disable unicorn/require-post-message-target-origin -- Worker thread messages have no target origin.
// Turns text into meaning vectors with multilingual-e5-small, on its own thread.
(async () => {
  const { parentPort, workerData } = await import("node:worker_threads");
  const { createRequire } = await import("node:module");
  const { readFileSync } = await import("node:fs");
  const { join } = await import("node:path");
  const MAX_TOKENS = 512;
  let ort, session, pieces, longest;
  try {
    const { vocab } = JSON.parse(
      readFileSync(join(workerData.folder, "tokenizer.json"), "utf8"),
    ).model;
    pieces = new Map(vocab.map(([piece, score], id) => [piece, { id, score }]));
    longest = Math.max(...vocab.map(([piece]) => piece.length));
    ort = createRequire(workerData.baseUrl)("onnxruntime-node");
    ort.env.logLevel = "error";
    session = await ort.InferenceSession.create(join(workerData.folder, "model.onnx"), {
      executionProviders: ["cpu"],
      graphOptimizationLevel: "all",
      intraOpNumThreads: 2,
      interOpNumThreads: 1,
      // x64 CPUs without VNNI overflow on int8 weights, and every score comes back near zero.
      extra: { session: { x64quantprecision: "1" } },
    });
  } catch (error) {
    parentPort.postMessage({ failed: String(error?.message ?? error) });
    return;
  }

  // SentencePiece unigram: the split of the text whose pieces score best together.
  const UNKNOWN = { id: 3, score: -20 };
  const tokenize = (text) => {
    const chars = `▁${text.normalize("NFKC").trim().replace(/\s+/g, "▁")}`;
    const best = [{ score: 0, from: 0, id: 0 }];
    for (let end = 1; end <= chars.length; end++) {
      let top = { score: -Infinity, from: 0, id: 0 };
      for (let from = Math.max(0, end - longest); from < end; from++) {
        const piece = pieces.get(chars.slice(from, end)) ?? (from === end - 1 ? UNKNOWN : null);
        if (piece && best[from].score + piece.score > top.score)
          top = { score: best[from].score + piece.score, from, id: piece.id };
      }
      best.push(top);
    }
    const ids = [];
    for (let end = chars.length; end > 0; end = best[end].from) ids.push(best[end].id);
    return [0, ...ids.reverse().slice(0, MAX_TOKENS - 2), 2];
  };

  const embed = async (text) => {
    const ids = tokenize(text);
    const tensor = (values) =>
      new ort.Tensor("int64", BigInt64Array.from(values, BigInt), [1, ids.length]);
    const feeds = {
      input_ids: tensor(ids),
      attention_mask: tensor(ids.map(() => 1)),
      token_type_ids: tensor(ids.map(() => 0)),
    };
    const out = await session.run(
      Object.fromEntries(session.inputNames.map((name) => [name, feeds[name]])),
    );
    const { data, dims } = out.last_hidden_state;
    const vector = new Float32Array(dims[2]);
    for (let i = 0; i < data.length; i++) vector[i % dims[2]] += data[i];
    const length = Math.hypot(...vector);
    return vector.map((value) => value / length);
  };

  parentPort.on("message", async ({ id, text }) => {
    try {
      parentPort.postMessage({ id, vector: await embed(text) });
    } catch (error) {
      parentPort.postMessage({ id, error: String(error?.message ?? error) });
    }
  });
  parentPort.postMessage({ ready: true });
})();
