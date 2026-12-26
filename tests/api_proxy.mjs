// Exercise the local Vite proxy without contacting upstream services.
import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { preview } from "vite";

const body = JSON.stringify({ points: Array(96).fill({ generationMw: 1234 }) });
const api = createServer((req, res) => {
  if ("http://" + req.headers.host !== process.env.API_TARGET) {
    res.writeHead(404).end();
    return;
  }
  const cached = req.headers["if-none-match"] === 'W/"report"';
  res.writeHead(cached ? 304 : 200, {
    "content-type": "application/json",
    etag: '"report"',
    ...(!cached && { "content-length": Buffer.byteLength(body) }),
  });
  res.end(cached ? undefined : body);
});
api.listen(0, "127.0.0.1");
await once(api, "listening");
process.env.API_TARGET = "http://127.0.0.1:" + api.address().port;
let web;
try {
  web = await preview({ preview: { host: "127.0.0.1", port: 0 } });
  const url = "http://127.0.0.1:" + web.httpServer.address().port + "/api/v1/day";
  const headers = { "Accept-Encoding": "GZip;q=1.0, identity;q=0" };
  const compressed = await fetch(url, { headers });
  assert.equal(compressed.status, 200);
  assert.equal(compressed.headers.get("content-encoding"), "gzip");
  assert.match(compressed.headers.get("vary"), /Accept-Encoding/i);
  assert.equal(compressed.headers.get("etag"), 'W/"report"');
  assert.equal(await compressed.text(), body);
  const cached = await fetch(url, { headers: { ...headers, "If-None-Match": 'W/"report"' } });
  assert.equal(cached.status, 304);
  assert.equal(await cached.text(), "");
  const plain = await fetch(url, { headers: { "Accept-Encoding": "gzip;q=0" } });
  assert.equal(plain.headers.get("content-encoding"), null);
  assert.equal(await plain.text(), body);
} finally {
  await web?.close();
  api.close();
}
