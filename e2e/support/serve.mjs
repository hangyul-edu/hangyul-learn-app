/**
 * `vite preview` of a build with the response headers vercel.json sends, so
 * the tests run under the deployed Content-Security-Policy.
 *
 *   node e2e/support/serve.mjs <dist directory> <port>
 */
import { readFileSync } from "node:fs";
import { preview } from "vite";

const [outDir, port] = process.argv.slice(2);
const { headers } = JSON.parse(readFileSync(new URL("../../vercel.json", import.meta.url), "utf8"));
const rules = headers.map((rule) => ({ pattern: new RegExp(`^${rule.source}$`), headers: rule.headers }));

const server = await preview({
  build: { outDir },
  preview: { port: Number(port), strictPort: true, host: "localhost" },
  plugins: [
    {
      name: "vercel-headers",
      configurePreviewServer({ middlewares }) {
        middlewares.use((req, res, next) => {
          const path = req.url.split("?")[0];
          for (const rule of rules) {
            if (rule.pattern.test(path)) for (const { key, value } of rule.headers) res.setHeader(key, value);
          }
          next();
        });
      },
    },
  ],
});
server.printUrls();
