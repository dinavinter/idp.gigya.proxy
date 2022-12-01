import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";

import { defineConfig, loadEnv, type Connect, type Plugin } from "vite";
import react from "@vitejs/plugin-react";

function readBody(req: IncomingMessage) {
  return new Promise<string>((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk) => chunks.push(Buffer.from(chunk)));
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

function fillSiteJson(raw: string, apiKey: string) {
  const data = JSON.parse(raw);
  data.apiKey = apiKey;
  return JSON.stringify(data, null, 4);
}

function gigyaEnv(env: Record<string, string>): Plugin {
  const apiKey = env.VITE_GIGYA_API_KEY ?? "";
  const handle: Connect.NextHandleFunction = (req, res, next) => {
    const path = (req.url || "").split("?")[0];
    if (path === "/config/site.json") {
      const raw = readFileSync(new URL("./public/config/site.json", import.meta.url), "utf8");
      res.statusCode = 200;
      res.setHeader("content-type", "application/json");
      res.end(fillSiteJson(raw, apiKey));
      return;
    }
    if (!path.endsWith("/api/gigya-sign")) {
      next();
      return;
    }
    void serveSign(req, res, env);
  };
  return {
    name: "gigya-public-env",
    enforce: "pre",
    transform(code, id) {
      if (!id.endsWith("/config/site.json")) return null;
      return { code: `export default ${fillSiteJson(code, apiKey)}`, map: null };
    },
    configureServer(server) {
      server.middlewares.use(handle);
    },
    configurePreviewServer(server) {
      server.middlewares.use(handle);
    },
    generateBundle(_options, bundle) {
      for (const item of Object.values(bundle)) {
        if (item.type === "asset" && item.fileName.endsWith("config/site.json") && typeof item.source === "string") {
          item.source = fillSiteJson(item.source, apiKey);
        }
      }
    },
  };
}

async function serveSign(req: IncomingMessage, res: ServerResponse, env: Record<string, string>) {
  if (req.method !== "POST") {
    res.statusCode = 405;
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ errorCode: 405 }));
    return;
  }
  const userKey = env.GIGYA_APP_KEY || "";
  const secret = env.GIGYA_APP_SECRET || "";
  if (!userKey || !secret) {
    res.statusCode = 500;
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ errorCode: 500, errorMessage: "server is missing Gigya configuration" }));
    return;
  }
  let message = "";
  try {
    const parsed = JSON.parse(await readBody(req)) as { message?: unknown };
    message = typeof parsed.message === "string" ? parsed.message : "";
  } catch {
    message = "";
  }
  if (!message || message.length > 8000) {
    res.statusCode = 400;
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ errorCode: 400 }));
    return;
  }
  const signature = createHmac("sha1", secret).update(message).digest("base64");
  res.statusCode = 200;
  res.setHeader("content-type", "application/json");
  res.end(JSON.stringify({ signature, userKey }));
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "");
  return {
    envPrefix: ["VITE_"],
    plugins: [gigyaEnv(env), react()],
  };
});
