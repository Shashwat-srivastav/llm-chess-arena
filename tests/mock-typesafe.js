"use strict";
// Local mock of TypeSafe's POST /v1/systemone. "ECHO_KEY" in the comment returns a 401 that echoes the key.
const http = require("node:http");

function startMockTypeSafe() {
  const requests = [];
  const server = http.createServer(async (req, res) => {
    const chunks = []; for await (const c of req) chunks.push(c);
    let body = {}; try { body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}"); } catch {}
    requests.push({ path: req.url, headers: req.headers, body });
    const json = (status, obj) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(obj)); };
    if (String(body.state?.comment).includes("ECHO_KEY")) return json(401, { detail: "bad key " + req.headers.authorization });
    const answers = Object.fromEntries(Object.entries(body.questions || {}).map(([name, q]) => [name,
      q.type === "noul" ? { type: "noul", noul: 0.2 }
        : q.type === "score" ? { type: "score", score: 1.5, confidence: 0.6 }
          : { type: "choice", choice: Object.keys(q.criteria)[0], confidence: 0.7 }]));
    json(200, { model: "jev-mock", answers, usage: { input_tokens: 100, output_tokens: 10 } });
  });
  return new Promise(resolve => server.listen(0, "127.0.0.1", () => resolve({
    url: `http://127.0.0.1:${server.address().port}`, requests, close: () => new Promise(r => server.close(r)) })));
}
module.exports = { startMockTypeSafe };
