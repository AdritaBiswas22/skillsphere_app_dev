// @vitest-environment node
import { createServer, type IncomingHttpHeaders, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import * as routeFile from "@/app/api/v1/[...path]/route";
import {
  BACKEND_TIMEOUT_MS,
  forwardToBackend,
  MAX_BODY_BYTES,
} from "./forward";

const DASHBOARD = "https://dashboard.example.edu";
const COOKIE = "__Secure-skillsphere_admin_refresh";
const ID = "0b54a1c2-3d4e-4f60-8a7b-9c0d1e2f3a4b";
const SET_COOKIE = `${COOKIE}=new-token-value-123; Max-Age=28800; Path=/api/v1/auth/web; Expires=Sat, 12 Dec 2026 20:00:00 GMT; HttpOnly; Secure; SameSite=Strict`;

interface Received {
  method: string;
  url: string;
  headers: IncomingHttpHeaders;
  body: string;
}
type Answer = {
  status?: number;
  headers?: Record<string, string | string[]>;
  body?: string;
  hang?: boolean;
};

/** A real HTTP server, to see what actually arrives at the backend. */
let server: Server;
let target: string;
let received: Received[] = [];
let answer: Answer = {};

beforeAll(async () => {
  server = createServer((req, res) => {
    let body = "";
    req.on("data", (chunk: Buffer) => (body += chunk.toString()));
    req.on("end", () => {
      received.push({
        method: req.method ?? "",
        url: req.url ?? "",
        headers: req.headers,
        body,
      });
      if (answer.hang) return;
      res.writeHead(answer.status ?? 200, {
        "Content-Type": "application/json; charset=utf-8",
        ...answer.headers,
      });
      res.end(answer.body ?? '{"ok":true}');
    });
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  target = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => {
  server.closeAllConnections();
  server.close();
});

const logs: unknown[][] = [];
beforeEach(() => {
  received = [];
  answer = {};
  logs.length = 0;
  for (const name of ["log", "info", "warn", "error", "debug"] as const) {
    vi.spyOn(console, name).mockImplementation((...args) => {
      logs.push(args);
    });
  }
});
afterEach(() => {
  vi.unstubAllEnvs();
  // Whatever happened: nothing is ever logged, so no token or cookie is.
  if (logs.length > 0) throw new Error("The forwarding code wrote to the log.");
});

const call = (
  path: string,
  init: RequestInit = {},
  options: Partial<Parameters<typeof forwardToBackend>[1]> = {},
) =>
  forwardToBackend(new Request(`${DASHBOARD}${path}`, init), {
    target,
    ...options,
  });

/** What the dashboard's browser sends to a web sign-in route. */
const signInCall = (
  route: "login" | "refresh" | "logout",
  headers: Record<string, string> = {},
) =>
  call(`/api/v1/auth/web/${route}`, {
    method: "POST",
    headers: {
      Origin: DASHBOARD,
      "Sec-Fetch-Site": "same-origin",
      "X-SkillSphere-Web": "1",
      ...(route === "login" ? { "Content-Type": "application/json" } : {}),
      ...headers,
    },
    body:
      route === "login"
        ? JSON.stringify({ email: "a@b.example", password: "pässword-1" })
        : undefined,
  });

describe("sign-in through the dashboard's own address", () => {
  it("login: sends the body and browser headers, returns the cookie unchanged", async () => {
    answer = {
      headers: { "Set-Cookie": SET_COOKIE },
      body: '{"accessToken":"access-1"}',
    };
    const response = await signInCall("login");

    expect(received).toHaveLength(1);
    expect(received[0]).toMatchObject({
      method: "POST",
      url: "/api/v1/auth/web/login",
      headers: {
        origin: DASHBOARD,
        "sec-fetch-site": "same-origin",
        "x-skillsphere-web": "1",
        "content-type": "application/json",
        host: new URL(target).host,
      },
    });
    expect(JSON.parse(received[0].body)).toEqual({
      email: "a@b.example",
      password: "pässword-1",
    });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ accessToken: "access-1" });
    // Name, HttpOnly, Secure, SameSite, Path and lifetime as the backend set them.
    expect(response.headers.getSetCookie()).toEqual([SET_COOKIE]);
    expect(SET_COOKIE).not.toMatch(/domain/i);
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  it("refresh: sends only the refresh cookie and returns the rotated one", async () => {
    answer = { headers: { "Set-Cookie": SET_COOKIE } };
    const response = await signInCall("refresh", {
      Cookie: `theme=dark; ${COOKIE}=old-token-value-123; _vercel_jwt=secret; ${COOKIE}_x=no`,
    });
    expect(received[0].headers.cookie).toBe(`${COOKIE}=old-token-value-123`);
    expect(received[0].body).toBe("");
    expect(response.headers.getSetCookie()).toEqual([SET_COOKIE]);
  });

  it("refresh: passes on duplicates, which the backend refuses", async () => {
    await signInCall("refresh", { Cookie: `${COOKIE}=one; ${COOKIE}=two` });
    expect(received[0].headers.cookie).toBe(`${COOKIE}=one; ${COOKIE}=two`);
  });

  it("logout: returns 204 without a body and the cleared cookie", async () => {
    const cleared = `${COOKIE}=; Path=/api/v1/auth/web; Expires=Thu, 01 Jan 1970 00:00:00 GMT; HttpOnly; Secure; SameSite=Strict`;
    answer = { status: 204, headers: { "Set-Cookie": cleared }, body: "" };
    const response = await signInCall("logout", { Cookie: `${COOKIE}=abc` });
    expect(response.status).toBe(204);
    expect(await response.text()).toBe("");
    expect(response.headers.getSetCookie()).toEqual([cleared]);
  });

  it("never sets another cookie", async () => {
    answer = {
      headers: { "Set-Cookie": [SET_COOKIE, "__cf_bm=tracking; Path=/"] },
    };
    const response = await signInCall("login");
    expect(response.headers.getSetCookie()).toEqual([SET_COOKIE]);
  });

  it("passes a foreign Origin on as it is, so the backend refuses it", async () => {
    answer = { status: 403, body: '{"code":"ORIGIN_NOT_ALLOWED"}' };
    const response = await signInCall("refresh", {
      Origin: "https://evil.example",
      "Sec-Fetch-Site": "cross-site",
    });
    expect(received[0].headers).toMatchObject({
      origin: "https://evil.example",
      "sec-fetch-site": "cross-site",
    });
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ code: "ORIGIN_NOT_ALLOWED" });
  });

  it("never adds an Origin, fetch site or dashboard header the browser didn't send", async () => {
    await call("/api/v1/auth/web/refresh", { method: "POST" });
    for (const name of ["origin", "sec-fetch-site", "x-skillsphere-web"]) {
      expect(received[0].headers).not.toHaveProperty(name);
    }
  });
});

describe("signed-in calls", () => {
  const bearer = { Authorization: "Bearer access-1" };

  it("keeps the query and token, and never sends the cookie", async () => {
    await call("/api/v1/admin/disputes?state=OPEN&page=2&pageSize=20", {
      headers: { ...bearer, Cookie: `${COOKIE}=abc` },
    });
    expect(received[0].url).toBe(
      "/api/v1/admin/disputes?state=OPEN&page=2&pageSize=20",
    );
    expect(received[0].headers.authorization).toBe("Bearer access-1");
    expect(received[0].headers).not.toHaveProperty("cookie");
  });

  it("ignores Set-Cookie outside the sign-in routes", async () => {
    answer = { headers: { "Set-Cookie": SET_COOKIE } };
    const response = await call("/api/v1/auth/me", { headers: bearer });
    expect(response.headers.getSetCookie()).toEqual([]);
  });

  it("forwards a decision", async () => {
    const body = JSON.stringify({ outcome: "REFUND", note: "ok" });
    answer = { status: 201 };
    const response = await call(`/api/v1/admin/disputes/${ID}/resolve`, {
      method: "POST",
      headers: { ...bearer, "Content-Type": "application/json" },
      body,
    });
    expect(received[0]).toMatchObject({
      method: "POST",
      url: `/api/v1/admin/disputes/${ID}/resolve`,
      body,
    });
    expect(response.status).toBe(201);
  });

  it.each([400, 401, 403, 404, 409, 429, 500, 503])(
    "returns the API's %i answer unchanged",
    async (status) => {
      const body = JSON.stringify({ statusCode: status, code: "SOME_CODE" });
      answer = {
        status,
        body,
        headers: { "Retry-After": "30", "X-RateLimit-Remaining": "0" },
      };
      const response = await call("/api/v1/auth/me", { headers: bearer });
      expect(response.status).toBe(status);
      expect(await response.text()).toBe(body);
      expect(response.headers.get("retry-after")).toBe("30");
      expect(response.headers.get("x-ratelimit-remaining")).toBe("0");
    },
  );

  it("doesn't forward addresses or other headers a client can invent", async () => {
    await call("/api/v1/auth/me", {
      headers: {
        ...bearer,
        "X-Forwarded-For": "198.51.100.1",
        "X-Forwarded-Host": "evil.example",
        "X-Real-IP": "198.51.100.1",
        Forwarded: "for=198.51.100.1",
        "X-HTTP-Method-Override": "DELETE",
      },
    });
    expect(JSON.stringify(received[0].headers)).not.toMatch(
      /198\.51\.100|evil|DELETE|x-forwarded|x-real-ip/i,
    );
  });

  it("doesn't pass on CORS permissions, server details or caching", async () => {
    answer = {
      headers: {
        "Access-Control-Allow-Origin": "*",
        Server: "backend",
        "Cache-Control": "public, max-age=600",
        "CDN-Cache-Control": "public, max-age=600",
      },
    };
    const response = await call("/api/v1/auth/me", { headers: bearer });
    expect([...response.headers.keys()].sort()).toEqual([
      "cache-control",
      "content-type",
    ]);
    expect(response.headers.get("cache-control")).toBe("no-store");
  });
});

describe("what is not forwarded", () => {
  it.each([
    ["GET", "/api/v1/auth/web/login"],
    ["POST", "/api/v1/auth/login"],
    ["POST", "/api/v1/auth/refresh"],
    ["POST", "/api/v1/auth/logout"],
    ["POST", "/api/v1/auth/register"],
    ["GET", "/api/v1/health"],
    ["GET", "/api/docs"],
    ["GET", "/api/v1/profiles/me"],
    ["POST", "/api/v1/admin/disputes"],
    ["DELETE", `/api/v1/admin/disputes/${ID}`],
    ["GET", `/api/v1/admin/disputes/${ID}/resolve`],
    ["GET", "/api/v1/admin/disputes/not-an-id"],
    ["GET", "/api/v1/admin/disputes/"],
    ["GET", "/api/v1/auth/me/"],
    ["GET", "/api/v1/auth/me%2F..%2F..%2Fhealth"],
    ["GET", "/api/v1/auth/me/../../health"],
    ["GET", "/api/v1/auth/%2e%2e/health"],
    ["GET", "/api/v1/auth/me%00"],
    ["GET", "/api/v1//auth/me"],
    ["GET", "/api/v1/auth\\me\\x"],
    ["GET", "/api/v1/https://evil.example/auth/me"],
    ["GET", "/api/v1/@evil.example/auth/me"],
    ["GET", "/API/V1/auth/me"],
  ])("%s %s is refused here", async (method, path) => {
    const response = await call(path, { method });
    expect(response.status).toBe(404);
    expect(await response.json()).toMatchObject({ code: "ROUTE_NOT_FOUND" });
    expect(received).toHaveLength(0);
  });

  it("always calls the configured backend, whatever the request says", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(async () => Response.json({}));
    for (const query of [
      "?url=https://evil.example",
      "?target=//evil.example&API_PROXY_TARGET=https://evil.example",
    ]) {
      await call(
        `/api/v1/auth/me${query}`,
        { headers: { "X-Forwarded-Host": "evil.example" } },
        { fetch, target: "https://api.example.edu" },
      );
    }
    expect(
      fetch.mock.calls.map(([url]) => new URL(url as string).origin),
    ).toEqual(["https://api.example.edu", "https://api.example.edu"]);
    expect(fetch.mock.calls[0][1]).toMatchObject({
      cache: "no-store",
      redirect: "manual",
    });
  });

  it("is off without a configured backend", async () => {
    const response = await call("/api/v1/auth/me", {}, { target: null });
    expect(response.status).toBe(404);
    expect(received).toHaveLength(0);
  });

  it("doesn't call itself", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>();
    const response = await call(
      "/api/v1/auth/me",
      { headers: { Host: "dashboard.example.edu" } },
      { fetch, target: DASHBOARD },
    );
    expect(response.status).toBe(502);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("refuses a body over the limit, also without Content-Length", async () => {
    const post = (body: BodyInit) =>
      call("/api/v1/auth/web/login", {
        method: "POST",
        body,
        duplex: "half",
      } as RequestInit);
    const large = "x".repeat(MAX_BODY_BYTES + 1);
    expect((await post(large)).status).toBe(413);
    expect((await post(new Blob([large]).stream())).status).toBe(413);
    expect(received).toHaveLength(0);
    expect((await post("x".repeat(MAX_BODY_BYTES))).status).toBe(200);
  });
});

describe("when the backend has a problem", () => {
  it("answers 502 when it can't be reached, without details", async () => {
    const closed = "http://127.0.0.1:1";
    const response = await call("/api/v1/auth/me", {}, { target: closed });
    expect(response.status).toBe(502);
    const text = await response.text();
    expect(JSON.parse(text)).toMatchObject({ code: "BACKEND_UNAVAILABLE" });
    expect(text).not.toMatch(/127\.0\.0\.1|ECONN|fetch/);
  });

  it("answers 504 after the timeout and doesn't try again", async () => {
    answer = { hang: true };
    const response = await signInCallWithTimeout(100);
    expect(response.status).toBe(504);
    expect(await response.json()).toMatchObject({ code: "BACKEND_TIMEOUT" });
    expect(received).toHaveLength(1);
  });

  it("gives up before the hosting provider does", () => {
    expect(BACKEND_TIMEOUT_MS).toBeLessThan(routeFile.maxDuration * 1000);
  });

  it.each([
    [
      "a redirect",
      { status: 302, headers: { Location: "https://evil.example/" } },
    ],
    [
      "a web page",
      {
        status: 503,
        headers: { "Content-Type": "text/html" },
        body: "<script>alert(1)</script>",
      },
    ],
  ])("never passes on %s", async (_, next) => {
    answer = next;
    const response = await call("/api/v1/auth/me");
    expect(response.status).toBe(502);
    expect(response.headers.get("location")).toBeNull();
    expect(await response.text()).not.toMatch(/evil|script/);
    expect(received).toHaveLength(1);
  });

  const signInCallWithTimeout = (timeoutMs: number) =>
    call("/api/v1/auth/web/refresh", { method: "POST" }, { timeoutMs });
});

describe("the route file", () => {
  it("offers only GET and POST", () => {
    const methods = Object.keys(routeFile).filter((name) =>
      /^[A-Z]+$/.test(name),
    );
    expect(methods.sort()).toEqual(["GET", "POST"]);
  });

  it("is off by default and uses API_PROXY_TARGET when set", async () => {
    const me = () => routeFile.GET(new Request(`${DASHBOARD}/api/v1/auth/me`));
    vi.stubEnv("API_PROXY_TARGET", "");
    expect((await me()).status).toBe(404);
    vi.stubEnv("API_PROXY_TARGET", target);
    expect((await me()).status).toBe(200);
    expect(received).toHaveLength(1);
  });
});
