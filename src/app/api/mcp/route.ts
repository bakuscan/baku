import { getUserByApiKey } from "@/lib/auth/api-keys";
import { clientIp } from "@/lib/auth/server";
import {
  createInvestigation,
  getInvestigation,
  getReportBundle,
  listInvestigations,
} from "@/lib/investigation/service";
import {
  handleMessage,
  type McpDeps,
  type Response as RpcResponse,
} from "@/lib/mcp/server";
import { limiter } from "@/lib/security/rate-limit";

/**
 * MCP over Streamable HTTP (stateless JSON responses). Agents authenticate with
 * an API key from Settings: `Authorization: Bearer cpk_…`. Cookies are never
 * read here, so a browser page cannot drive it on a visitor's behalf.
 */
const JSON_HEADERS = {
  "content-type": "application/json",
  "cache-control": "no-store",
};

function rpcError(
  status: number,
  code: number,
  message: string,
  headers: Record<string, string> = {},
) {
  return new Response(
    JSON.stringify({ jsonrpc: "2.0", id: null, error: { code, message } }),
    { status, headers: { ...JSON_HEADERS, ...headers } },
  );
}

function baseUrl(request: Request) {
  const fromEnv = process.env.APP_URL?.replace(/\/$/, "");
  return fromEnv || new URL(request.url).origin;
}

export async function POST(request: Request) {
  // DNS-rebinding guard: a browser page on another site sends an Origin; agents do not.
  const origin = request.headers.get("origin");
  if (origin) {
    try {
      if (new URL(origin).host !== new URL(request.url).host)
        return rpcError(403, -32600, "Cross-origin requests are not accepted.");
    } catch {
      return rpcError(403, -32600, "Bad Origin header.");
    }
  }

  const auth = request.headers.get("authorization") ?? "";
  const key = auth.toLowerCase().startsWith("bearer ")
    ? auth.slice(7).trim()
    : "";
  const user = key ? await getUserByApiKey(key) : null;
  if (!user) {
    return rpcError(
      401,
      -32001,
      "Missing or invalid API key. Create one on the MCP page in Baku, then send it as Authorization: Bearer <key>.",
      {
        "www-authenticate": 'Bearer realm="baku-mcp"',
      },
    );
  }

  const rl = limiter("mcp:requests", 120, 60_000).hit(user.id);
  if (!rl.allowed)
    return rpcError(429, -32002, "Rate limit exceeded.", {
      "retry-after": String(rl.retryAfterSeconds),
    });

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return rpcError(400, -32700, "Parse error");
  }

  const ip = await clientIp();
  const deps: McpDeps = {
    createInvestigation: (u, target) => {
      const create = limiter("investigations:create", 20, 60 * 60_000).hit(
        u.id,
      );
      if (!create.allowed)
        throw new Error(
          "You're starting investigations too quickly. Try again shortly.",
        );
      return createInvestigation(u, target, ip);
    },
    getInvestigation,
    getReportBundle,
    listInvestigations,
    baseUrl: baseUrl(request),
  };

  const messages = Array.isArray(body) ? body : [body];
  if (messages.length === 0 || messages.length > 20)
    return rpcError(400, -32600, "Invalid request");
  const responses = (
    await Promise.all(messages.map((m) => handleMessage(m, user, deps)))
  ).filter((r): r is RpcResponse => r !== null);

  // Only notifications: acknowledged with no body.
  if (responses.length === 0) return new Response(null, { status: 202 });
  return new Response(
    JSON.stringify(Array.isArray(body) ? responses : responses[0]),
    { status: 200, headers: JSON_HEADERS },
  );
}

/** No server-initiated stream; this server answers every request directly. */
export function GET() {
  return new Response("Method not allowed", {
    status: 405,
    headers: { allow: "POST" },
  });
}

export function DELETE() {
  return new Response("Method not allowed", {
    status: 405,
    headers: { allow: "POST" },
  });
}
