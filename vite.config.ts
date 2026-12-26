import { pipeline } from "node:stream";
import { createGzip } from "node:zlib";
import babel from "@rolldown/plugin-babel";
import react, { reactCompilerPreset } from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";
export default defineConfig({
  base: "./",
  plugins: [react(), babel({ presets: [reactCompilerPreset()] })],
  server: {
    port: 5173,
    strictPort: true,
    // Match the JSON compression provided by nginx when using local Vite.
    proxy: {
      "/api": {
        target: process.env["API_TARGET"] ?? "http://127.0.0.1:8080",
        changeOrigin: true,
        selfHandleResponse: true,
        configure(proxy) {
          proxy.on("proxyRes", (upstream, req, res) => {
            const headers = { ...upstream.headers };
            const gzip = req.headers["accept-encoding"]?.split(",").some((value) => {
              const [coding, weight] = value
                .trim()
                .toLowerCase()
                .split(/\s*;\s*q=/);
              return coding === "gzip" && (weight === undefined || Number(weight) > 0);
            });
            const encode =
              gzip &&
              upstream.statusCode === 200 &&
              !headers["content-encoding"] &&
              headers["content-type"]?.startsWith("application/json") &&
              req.method === "GET";
            headers.vary = [res.getHeader("vary"), headers.vary, "Accept-Encoding"]
              .filter(Boolean)
              .join(", ");
            if (encode) {
              delete headers["content-length"];
              headers["content-encoding"] = "gzip";
            }
            if (
              (encode || (gzip && upstream.statusCode === 304)) &&
              headers.etag?.startsWith('"')
            ) {
              headers.etag = "W/" + headers.etag;
            }
            res.writeHead(upstream.statusCode ?? 502, headers);
            if (encode) pipeline(upstream, createGzip({ level: 5 }), res, () => {});
            else pipeline(upstream, res, () => {});
          });
        },
      },
    },
  },
  preview: { port: 4173, strictPort: true },
  test: { include: ["src/**/*.test.ts"], environment: "node" },
});
