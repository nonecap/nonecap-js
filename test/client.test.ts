import { describe, it, expect, vi } from "vitest";
import {
  NoneCap,
  SolveHandle,
  AuthenticationError,
  InsufficientCreditsError,
  ValidationError,
  RateLimitError,
  ConcurrencyLimitError,
  SitekeyRateLimitedError,
  ProxyUnavailableError,
  RateCappedError,
  KeyCreditLimitError,
  PayloadTooLargeError,
  UnsupportedMediaTypeError,
  ServiceUnavailableError,
  SitekeyUnavailableError,
  PermissionError,
  ConflictError,
  NotFoundError,
  APIError,
  SolveFailedError,
  TimeoutError,
  isTerminal,
  type Solve,
  type FetchLike,
  type SolveErrorReason,
} from "../src/index.js";

type Handler = (url: URL, init: RequestInit) => { status: number; body: unknown };

/** A fake fetch that records calls and replies from a queue of handlers. */
function fakeFetch(handlers: Handler[]): { fetch: FetchLike; calls: { url: URL; init: RequestInit }[] } {
  const calls: { url: URL; init: RequestInit }[] = [];
  let i = 0;
  const fetch: FetchLike = async (input, init = {}) => {
    const url = new URL(input);
    calls.push({ url, init });
    const handler = handlers[Math.min(i, handlers.length - 1)];
    i++;
    const { status, body } = handler!(url, init);
    return new Response(body === undefined ? "" : JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/json" },
    });
  };
  return { fetch, calls };
}

const baseSolve = (over: Partial<Solve> = {}): Solve => ({
  id: "solve_1",
  object: "solve",
  type: "hcaptcha",
  status: "pending",
  sitekey: "sk",
  url: "https://example.com",
  token: null,
  resp_key: null,
  user_agent: null,
  error: null,
  credits_charged: null,
  proxy_bytes: null,
  created_at: "2026-06-11T00:00:00Z",
  started_at: null,
  finished_at: null,
  queue_ms: null,
  resolve_ms: null,
  ...over,
});

function client(handlers: Handler[]) {
  const { fetch, calls } = fakeFetch(handlers);
  return { nc: new NoneCap({ apiKey: "nc_test", fetch }), calls };
}

describe("construction", () => {
  it("requires an api key", () => {
    // @ts-expect-error missing apiKey
    expect(() => new NoneCap({})).toThrow(/api key is required/i);
  });

  it("trims a trailing slash from baseURL", async () => {
    const { nc, calls } = (() => {
      const { fetch, calls } = fakeFetch([() => ({ status: 200, body: baseSolve() })]);
      return { nc: new NoneCap({ apiKey: "k", baseURL: "https://x.test/", fetch }), calls };
    })();
    await nc.solves.retrieve("solve_1");
    expect(calls[0]!.url.toString()).toBe("https://x.test/v1/solves/solve_1");
  });
});

describe("solves.retrieve", () => {
  it("returns resp_key beside the token on a solved solve", async () => {
    const { nc } = client([
      () => ({ status: 200, body: baseSolve({ status: "solved", token: "P1_tok", resp_key: "E0_key" }) }),
    ]);
    const solve = await nc.solves.retrieve("solve_1");
    expect(solve.token).toBe("P1_tok");
    expect(solve.resp_key).toBe("E0_key");
  });
});

describe("solve user_agent", () => {
  it("returns the user agent the solve presented beside the token", async () => {
    const ua = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/152.0.0.0 Safari/537.36";
    const { nc } = client([
      () => ({ status: 200, body: baseSolve({ status: "solved", token: "P1_tok", user_agent: ua }) }),
    ]);
    const solve = await nc.solves.retrieve("solve_1");
    expect(solve.user_agent).toBe(ua);
  });

  it("is null until the solve is solved", async () => {
    const { nc } = client([() => ({ status: 200, body: baseSolve() })]);
    const solve = await nc.solves.retrieve("solve_1");
    expect(solve.user_agent).toBeNull();
  });
});

describe("solve warnings", () => {
  it("returns a proxy_session_refused warning as the API sent it", async () => {
    const warning = { code: "proxy_session_refused", message: "A different exit IP is more likely to pass, so switch to one for your next solves." };
    const { nc } = client([() => ({ status: 202, body: baseSolve({ warnings: [warning] }) })]);
    const solve = await nc.solves.retrieve("solve_1");
    expect(solve.warnings).toEqual([warning]);
  });

  it("returns the sticky-session proxy_session_refused variant as the API sent it", async () => {
    const warning = { code: "proxy_session_refused", message: "Your proxy changed its exit IP during this solve. Use a sticky session per solve, and submit the token through that same session." } as const;
    const { nc } = client([() => ({ status: 200, body: baseSolve({ warnings: [warning] }) })]);
    const solve = await nc.solves.retrieve("solve_1");
    expect(solve.warnings).toEqual([warning]);
  });

  it("returns a proxy_recommended warning as the API sent it", async () => {
    const warning = { code: "proxy_recommended", message: "Send your proxy in the proxy field." } as const;
    const { nc } = client([() => ({ status: 200, body: baseSolve({ warnings: [warning] }) })]);
    const solve = await nc.solves.retrieve("solve_1");
    expect(solve.warnings?.map((w) => w.code)).toEqual(["proxy_recommended"]);
  });
});

describe("solves.create", () => {
  it("POSTs to /v1/solves with bearer auth and a JSON body", async () => {
    const { nc, calls } = client([() => ({ status: 202, body: baseSolve() })]);
    await nc.solves.create({ type: "hcaptcha", sitekey: "sk", url: "https://e.com" });
    const call = calls[0]!;
    expect(call.init.method).toBe("POST");
    expect(call.url.pathname).toBe("/v1/solves");
    expect((call.init.headers as Record<string, string>).Authorization).toBe("Bearer nc_test");
    expect(JSON.parse(call.init.body as string)).toMatchObject({ type: "hcaptcha", sitekey: "sk" });
  });

  it("passes wait as a query param", async () => {
    const { nc, calls } = client([() => ({ status: 200, body: baseSolve({ status: "solved", token: "t" }) })]);
    await nc.solves.create({ type: "hcaptcha", sitekey: "sk", url: "https://e.com" }, { wait: 30 });
    expect(calls[0]!.url.searchParams.get("wait")).toBe("30");
  });

  it("sends an enterprise solve without rqdata, and with it verbatim", async () => {
    const { nc, calls } = client([
      () => ({ status: 202, body: baseSolve() }),
      () => ({ status: 202, body: baseSolve() }),
    ]);
    await nc.solves.create({ type: "hcaptcha_enterprise", sitekey: "sk", url: "https://e.com" });
    await nc.solves.create({ type: "hcaptcha_enterprise", sitekey: "sk", url: "https://e.com", rqdata: "rq" });
    const first = JSON.parse(calls[0]!.init.body as string);
    expect(first).toMatchObject({ type: "hcaptcha_enterprise", sitekey: "sk" });
    expect(first).not.toHaveProperty("rqdata");
    expect(JSON.parse(calls[1]!.init.body as string).rqdata).toBe("rq");
  });

  it("treats 202 as success, not an error", async () => {
    const { nc } = client([() => ({ status: 202, body: baseSolve({ status: "solving" }) })]);
    const solve = await nc.solves.create({ type: "hcaptcha", sitekey: "sk", url: "https://e.com" });
    expect(solve.status).toBe("solving");
  });
});

describe("solves.list", () => {
  it("forwards list params as query", async () => {
    const { nc, calls } = client([() => ({ status: 200, body: { object: "list", data: [], has_more: false } })]);
    await nc.solves.list({ limit: 50, status: "solved", type: "hcaptcha", starting_after: "solve_9" });
    const q = calls[0]!.url.searchParams;
    expect(q.get("limit")).toBe("50");
    expect(q.get("status")).toBe("solved");
    expect(q.get("type")).toBe("hcaptcha");
    expect(q.get("starting_after")).toBe("solve_9");
  });

  it("listAll walks pages until has_more is false", async () => {
    const page1 = { object: "list", data: [baseSolve({ id: "a" }), baseSolve({ id: "b" })], has_more: true };
    const page2 = { object: "list", data: [baseSolve({ id: "c" })], has_more: false };
    const { nc, calls } = client([
      () => ({ status: 200, body: page1 }),
      () => ({ status: 200, body: page2 }),
    ]);
    const ids: string[] = [];
    for await (const s of nc.solves.listAll()) ids.push(s.id);
    expect(ids).toEqual(["a", "b", "c"]);
    expect(calls[1]!.url.searchParams.get("starting_after")).toBe("b");
  });
});

describe("me", () => {
  it("GETs /v1/me", async () => {
    const account = { object: "account", id: "u_1", email: "a@b.com", credits_balance: 42, created_at: "x" };
    const { nc, calls } = client([() => ({ status: 200, body: account })]);
    const me = await nc.me();
    expect(me.credits_balance).toBe(42);
    expect(calls[0]!.url.pathname).toBe("/v1/me");
  });

  it("returns the plan's day, or null without a plan", async () => {
    const plan = { id: "basic", name: "Basic", daily_solves: 1600, used_today: 412, remaining_today: 1188, resets_at: "2026-10-20T00:00:00.000Z" };
    const base = { object: "account", id: "u_1", email: "a@b.com", credits_balance: 42, created_at: "x" };
    const { nc } = client([() => ({ status: 200, body: { ...base, plan } }), () => ({ status: 200, body: { ...base, plan: null } })]);
    const withPlan = await nc.me();
    expect(withPlan.plan?.remaining_today).toBe(1188);
    expect(withPlan.plan?.resets_at).toBe("2026-10-20T00:00:00.000Z");
    expect((await nc.me()).plan).toBeNull();
  });
});

describe("error mapping", () => {
  const cases: [number, string, new (...a: any[]) => Error][] = [
    [401, "unauthorized", AuthenticationError],
    [403, "forbidden", PermissionError],
    [403, "account_locked", PermissionError],
    [402, "insufficient_credits", InsufficientCreditsError],
    [402, "key_credit_limit_exceeded", KeyCreditLimitError],
    [402, "key_credit_limit_exceeded", InsufficientCreditsError],
    [400, "invalid_request", ValidationError],
    [422, "validation_error", ValidationError],
    [422, "expired_window", ValidationError],
    [413, "payload_too_large", PayloadTooLargeError],
    [413, "payload_too_large", ValidationError],
    [415, "unsupported_media_type", UnsupportedMediaTypeError],
    [429, "concurrency_limit_exceeded", ConcurrencyLimitError],
    [429, "concurrency_limit_exceeded", RateLimitError],
    [429, "sitekey_rate_limited", SitekeyRateLimitedError],
    [429, "proxy_unavailable", ProxyUnavailableError],
    [429, "proxy_unavailable", RateLimitError],
    [429, "rate_capped", RateCappedError],
    [429, "rate_capped", RateLimitError],
    [429, "rate_limited", RateLimitError],
    [409, "conflict", ConflictError],
    [404, "not_found", NotFoundError],
    [404, "not_eligible", NotFoundError],
    [503, "maintenance", ServiceUnavailableError],
    [503, "sitekey_unavailable", SitekeyUnavailableError],
    [503, "maintenance", APIError],
    [500, "internal_error", APIError],
    [500, "some_future_code", APIError],
  ];
  for (const [status, code, Klass] of cases) {
    it(`maps ${status}/${code} to ${Klass.name}`, async () => {
      const { nc } = client([() => ({ status, body: { error: { code, message: "nope", param: null } } })]);
      await expect(nc.me()).rejects.toBeInstanceOf(Klass);
    });
  }

  it("exposes param on validation errors", async () => {
    const { nc } = client([
      () => ({ status: 422, body: { error: { code: "validation_error", message: "bad", param: "sitekey" } } }),
    ]);
    await expect(nc.me()).rejects.toMatchObject({ param: "sitekey", code: "validation_error", status: 422 });
  });

  it("reads Retry-After and the request id off a 429", async () => {
    const fetch: FetchLike = async () =>
      new Response(JSON.stringify({ error: { code: "sitekey_rate_limited", message: "shed", param: null, request_id: "req_1" } }), {
        status: 429,
        headers: { "Content-Type": "application/json", "Retry-After": "15", "X-Request-Id": "req_1" },
      });
    const nc = new NoneCap({ apiKey: "k", fetch });
    await expect(nc.me()).rejects.toMatchObject({ retryAfter: 15, requestId: "req_1", code: "sitekey_rate_limited" });
  });

  it("maps a 429 rate_capped to RateCappedError carrying the Retry-After delay", async () => {
    const fetch: FetchLike = async () =>
      new Response(JSON.stringify({ error: { code: "rate_capped", message: "capped", param: null, request_id: "req_3" } }), {
        status: 429,
        headers: { "Content-Type": "application/json", "Retry-After": "7" },
      });
    const nc = new NoneCap({ apiKey: "k", fetch });
    const err = await nc.me().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(RateCappedError);
    expect(err).toBeInstanceOf(RateLimitError);
    expect(err).toMatchObject({ retryAfter: 7, requestId: "req_3", code: "rate_capped", status: 429 });
  });

  it("falls back to the X-Request-Id header when the envelope carries no request_id", async () => {
    const fetch: FetchLike = async () =>
      new Response(JSON.stringify({ error: { code: "internal_error", message: "boom", param: null } }), {
        status: 500,
        headers: { "Content-Type": "application/json", "X-Request-Id": "req_2" },
      });
    const nc = new NoneCap({ apiKey: "k", fetch });
    await expect(nc.me()).rejects.toMatchObject({ requestId: "req_2", retryAfter: undefined });
  });

  it("SolveFailedError exposes the typed reason and retryable off solve.error", async () => {
    const failed = baseSolve({
      status: "failed",
      error: { code: "proxy_error", message: "Your proxy rejected the connection.", reason: "proxy_rejected", retryable: false, docs_url: "https://nonecap.com/api-reference#errors" },
    });
    const { nc } = client([() => ({ status: 200, body: failed })]);
    const err = await nc.solve({ type: "hcaptcha", sitekey: "sk", url: "https://example.com" }).catch((e) => e);
    expect(err).toBeInstanceOf(SolveFailedError);
    expect(err).toMatchObject({ solveCode: "proxy_error", reason: "proxy_rejected", retryable: false });
  });

  it.each([
    { code: "proxy_error", reason: "proxy_egress_blocked" satisfies SolveErrorReason },
    { code: "target_unreachable", reason: "target_egress_blocked" satisfies SolveErrorReason },
  ])("egress-blocked solves surface $reason under $code as not retryable", async ({ code, reason }) => {
    const failed = baseSolve({
      status: "failed",
      error: { code, message: "points at a private or internal network address", reason, retryable: false, docs_url: "https://nonecap.com/api-reference#errors" },
    });
    const { nc } = client([() => ({ status: 200, body: failed })]);
    const err = await nc.solve({ type: "hcaptcha", sitekey: "sk", url: "https://example.com" }).catch((e) => e);
    expect(err).toBeInstanceOf(SolveFailedError);
    expect(err).toMatchObject({ solveCode: code, reason, retryable: false });
  });

  it.each([
    { code: "capacity_exhausted", reason: "profile_engine_unavailable" satisfies SolveErrorReason, retryable: true },
    { code: "capacity_exhausted", reason: "browser_lane_capped" satisfies SolveErrorReason, retryable: true },
    { code: "internal_error", reason: "type_not_served" satisfies SolveErrorReason, retryable: false },
    { code: "challenge_not_loaded", reason: "recaptcha_not_loaded" satisfies SolveErrorReason, retryable: false },
    { code: "token_not_granted", reason: "refused_wording_unescaped" satisfies SolveErrorReason, retryable: true },
    { code: "capacity_exhausted", reason: "session_capped" satisfies SolveErrorReason, retryable: true },
    { code: "challenge_not_loaded", reason: "rqdata_rejected" satisfies SolveErrorReason, retryable: false },
    { code: "challenge_not_loaded", reason: "sitekey_not_served" satisfies SolveErrorReason, retryable: false },
  ])("surfaces $reason under $code", async ({ code, reason, retryable }) => {
    const failed = baseSolve({
      status: "failed",
      error: { code, message: "not charged", reason, retryable, docs_url: "https://nonecap.com/api-reference#errors" },
    });
    const { nc } = client([() => ({ status: 200, body: failed })]);
    const err = await nc.solve({ type: "hcaptcha", sitekey: "sk", url: "https://example.com" }).catch((e) => e);
    expect(err).toBeInstanceOf(SolveFailedError);
    expect(err).toMatchObject({ solveCode: code, reason, retryable });
  });

  it("wraps a non-JSON body in APIError", async () => {
    const { fetch } = (() => {
      const f: FetchLike = async () => new Response("<html>502</html>", { status: 502 });
      return { fetch: f };
    })();
    const nc = new NoneCap({ apiKey: "k", fetch });
    await expect(nc.me()).rejects.toBeInstanceOf(APIError);
  });
});

describe("solve() helper", () => {
  it("returns immediately when create already resolves to solved", async () => {
    const { nc, calls } = client([() => ({ status: 200, body: baseSolve({ status: "solved", token: "TOK" }) })]);
    const solve = await nc.solve({ type: "hcaptcha", sitekey: "sk", url: "https://e.com" });
    expect(solve.token).toBe("TOK");
    expect(calls).toHaveLength(1); // no extra polling
  });

  it("polls retrieve until terminal", async () => {
    const { nc, calls } = client([
      () => ({ status: 202, body: baseSolve({ status: "pending" }) }),
      () => ({ status: 202, body: baseSolve({ status: "solving" }) }),
      () => ({ status: 200, body: baseSolve({ status: "solved", token: "TOK" }) }),
    ]);
    const solve = await nc.solve({ type: "hcaptcha", sitekey: "sk", url: "https://e.com" });
    expect(solve.token).toBe("TOK");
    expect(calls).toHaveLength(3);
    expect(calls[1]!.init.method).toBe("GET");
  });

  it("throws SolveFailedError with the solve attached when it fails", async () => {
    const failed = baseSolve({
      status: "failed",
      error: { code: "unsolvable_variant", message: "no", reason: null, retryable: false, docs_url: "https://nonecap.com/api-reference#errors" },
    });
    const { nc } = client([() => ({ status: 200, body: failed })]);
    const err = await nc.solve({ type: "hcaptcha", sitekey: "sk", url: "https://e.com" }).catch((e) => e);
    expect(err).toBeInstanceOf(SolveFailedError);
    expect((err as SolveFailedError).solve.error?.code).toBe("unsolvable_variant");
  });

  it("times out if the solve never finishes", async () => {
    const { nc } = client([() => ({ status: 202, body: baseSolve({ status: "solving" }) })]);
    await expect(
      nc.solve({ type: "hcaptcha", sitekey: "sk", url: "https://e.com" }, { timeout: 0 }),
    ).rejects.toBeInstanceOf(TimeoutError);
  });
});

describe("solves.start + SolveHandle", () => {
  it("exposes id synchronously after start resolves", async () => {
    const { nc, calls } = client([() => ({ status: 202, body: baseSolve({ id: "solve_x", status: "pending" }) })]);
    const handle = await nc.solves.start({ type: "hcaptcha", sitekey: "sk", url: "https://e.com" });
    expect(handle.id).toBe("solve_x");
    expect(handle.solve.status).toBe("pending");
    expect(calls).toHaveLength(1); // start does not long-poll
    expect(calls[0]!.init.method).toBe("POST");
  });

  it("result() polls retrieve until terminal", async () => {
    const { nc, calls } = client([
      () => ({ status: 202, body: baseSolve({ status: "pending" }) }),
      () => ({ status: 202, body: baseSolve({ status: "solving" }) }),
      () => ({ status: 200, body: baseSolve({ status: "solved", token: "TOK" }) }),
    ]);
    const handle = await nc.solves.start({ type: "hcaptcha", sitekey: "sk", url: "https://e.com" });
    const solve = await handle.result();
    expect(solve.token).toBe("TOK");
    expect(calls).toHaveLength(3);
    expect(calls[1]!.init.method).toBe("GET");
  });

  it("start() returns a real SolveHandle instance (value export)", async () => {
    const { nc } = client([() => ({ status: 202, body: baseSolve({ status: "pending" }) })]);
    const handle = await nc.solves.start({ type: "hcaptcha", sitekey: "sk", url: "https://e.com" });
    expect(handle).toBeInstanceOf(SolveHandle);
    expect(typeof SolveHandle).toBe("function"); // importable at runtime, not type-only
  });

  it("result() called again after a terminal outcome replays the cache (one poll)", async () => {
    let gets = 0;
    const { nc } = client([
      () => ({ status: 202, body: baseSolve({ status: "pending" }) }),
      () => {
        gets++;
        return { status: 200, body: baseSolve({ status: "solved", token: "TOK" }) };
      },
    ]);
    const handle = await nc.solves.start({ type: "hcaptcha", sitekey: "sk", url: "https://e.com" });
    const a = await handle.result();
    const b = await handle.result();
    expect(a).toBe(b); // identical, memoized terminal outcome
    expect(gets).toBe(1); // polled exactly once, second call replayed the cache
  });

  it("two concurrent result() calls share one in-flight poll", async () => {
    let gets = 0;
    const { nc } = client([
      () => ({ status: 202, body: baseSolve({ status: "pending" }) }),
      () => {
        gets++;
        return { status: 200, body: baseSolve({ status: "solved", token: "TOK" }) };
      },
    ]);
    const handle = await nc.solves.start({ type: "hcaptcha", sitekey: "sk", url: "https://e.com" });
    const p1 = handle.result();
    const p2 = handle.result();
    const [a, b] = await Promise.all([p1, p2]);
    expect(a).toBe(b);
    expect(gets).toBe(1); // one shared poll, no duplicate GETs
  });

  it("result() throws TimeoutError carrying the solve id and state", async () => {
    const { nc } = client([() => ({ status: 202, body: baseSolve({ id: "solve_t", status: "solving" }) })]);
    const handle = await nc.solves.start({ type: "hcaptcha", sitekey: "sk", url: "https://e.com" });
    const err = await handle.result({ timeout: 0 }).catch((e) => e);
    expect(err).toBeInstanceOf(TimeoutError);
    expect((err as TimeoutError).solveId).toBe("solve_t");
    expect((err as TimeoutError).solve?.status).toBe("solving");
  });

  it("a timed-out result() does not poison the handle — a later call resumes polling", async () => {
    let gets = 0;
    const { nc } = client([
      () => ({ status: 202, body: baseSolve({ status: "pending" }) }),
      () => {
        gets++;
        return { status: 200, body: baseSolve({ status: "solved", token: "TOK" }) };
      },
    ]);
    const handle = await nc.solves.start({ type: "hcaptcha", sitekey: "sk", url: "https://e.com" });
    // First wait gives up immediately, before issuing any retrieve.
    await expect(handle.result({ timeout: 0 })).rejects.toBeInstanceOf(TimeoutError);
    expect(gets).toBe(0);
    // A fresh wait must resume polling rather than replaying the timeout.
    const solve = await handle.result({ timeout: 5000 });
    expect(solve.token).toBe("TOK");
    expect(gets).toBe(1);
  });

  it("cancel() DELETEs and returns the cancelled solve", async () => {
    const { nc, calls } = client([
      () => ({ status: 202, body: baseSolve({ status: "pending" }) }),
      () => ({ status: 200, body: baseSolve({ status: "cancelled" }) }),
    ]);
    const handle = await nc.solves.start({ type: "hcaptcha", sitekey: "sk", url: "https://e.com" });
    const solve = await handle.cancel();
    expect(solve.status).toBe("cancelled");
    expect(handle.solve.status).toBe("cancelled");
    expect(calls[1]!.init.method).toBe("DELETE");
  });

  it("cancel() swallows a 409 on an already-terminal solve and returns its state", async () => {
    const { nc, calls } = client([
      () => ({ status: 202, body: baseSolve({ status: "solving" }) }),
      () => ({ status: 409, body: { error: { code: "conflict", message: "already done", param: null } } }),
      () => ({ status: 200, body: baseSolve({ status: "solved", token: "TOK" }) }),
    ]);
    const handle = await nc.solves.start({ type: "hcaptcha", sitekey: "sk", url: "https://e.com" });
    const solve = await handle.cancel();
    expect(solve.status).toBe("solved");
    expect(solve.token).toBe("TOK");
    expect(calls[1]!.init.method).toBe("DELETE"); // tried to cancel
    expect(calls[2]!.init.method).toBe("GET"); // then read current state
  });

  it("cancel() settles a later result() to the cancelled terminal state without polling", async () => {
    const { nc, calls } = client([
      () => ({ status: 202, body: baseSolve({ status: "pending" }) }),
      () => ({ status: 200, body: baseSolve({ status: "cancelled" }) }),
    ]);
    const handle = await nc.solves.start({ type: "hcaptcha", sitekey: "sk", url: "https://e.com" });
    await handle.cancel();
    const err = await handle.result().catch((e) => e);
    expect(err).toBeInstanceOf(SolveFailedError);
    expect((err as SolveFailedError).solve.status).toBe("cancelled");
    // Only the POST and the DELETE — result() never issued a GET.
    expect(calls).toHaveLength(2);
    expect(calls.some((c) => c.init.method === "GET")).toBe(false);
  });

  it("a result() in flight when cancel() lands settles to cancelled, not more polling", async () => {
    let resolveGet!: (r: Response) => void;
    const getPromise = new Promise<Response>((r) => {
      resolveGet = r;
    });
    let gets = 0;
    const json = (status: number, body: unknown) =>
      new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
    const fetch: FetchLike = async (_input, init = {}) => {
      const method = init.method ?? "GET";
      if (method === "POST") return json(202, baseSolve({ status: "pending" }));
      if (method === "DELETE") return json(200, baseSolve({ status: "cancelled" }));
      gets++;
      return getPromise; // retrieve hangs until we resolve it
    };
    const nc = new NoneCap({ apiKey: "k", fetch });
    const handle = await nc.solves.start({ type: "hcaptcha", sitekey: "sk", url: "https://e.com" });

    const resultP = handle.result();
    await Promise.resolve(); // let the poll issue its (hanging) retrieve
    expect(gets).toBe(1);

    await handle.cancel(); // lands while the poll is awaiting the retrieve
    // The hung retrieve now comes back non-terminal; the poll must still settle
    // to the cancelled state rather than continuing to poll.
    resolveGet(json(202, baseSolve({ status: "solving" })));

    const err = await resultP.catch((e) => e);
    expect(err).toBeInstanceOf(SolveFailedError);
    expect((err as SolveFailedError).solve.status).toBe("cancelled");
    expect(gets).toBe(1); // no further retrieves after cancel settled it
  });
});

describe("abort + timeout", () => {
  it("propagates an aborted signal", async () => {
    const slow: FetchLike = (_url, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          const e = new Error("aborted");
          e.name = "AbortError";
          reject(e);
        });
      });
    const nc = new NoneCap({ apiKey: "k", fetch: slow });
    const ac = new AbortController();
    const p = nc.me({ signal: ac.signal });
    ac.abort(new Error("user cancelled"));
    await expect(p).rejects.toThrow(/cancelled/);
  });

  it("throws TimeoutError when a request exceeds its timeout", async () => {
    vi.useFakeTimers();
    const hang: FetchLike = (_url, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          const e = new Error("abort");
          e.name = "AbortError";
          reject(e);
        });
      });
    const nc = new NoneCap({ apiKey: "k", fetch: hang, timeout: 1000 });
    const p = nc.me();
    const assertion = expect(p).rejects.toBeInstanceOf(TimeoutError);
    await vi.advanceTimersByTimeAsync(1001);
    await assertion;
    vi.useRealTimers();
  });
});

describe("isTerminal", () => {
  it("classifies statuses", () => {
    expect(isTerminal("solved")).toBe(true);
    expect(isTerminal("failed")).toBe(true);
    expect(isTerminal("expired")).toBe(true);
    expect(isTerminal("cancelled")).toBe(true);
    expect(isTerminal("pending")).toBe(false);
    expect(isTerminal("solving")).toBe(false);
  });
});

describe("lost long-poll GETs", () => {
  type Step = "reset" | { status: number; body: unknown };
  function scripted(steps: Step[]) {
    const methods: string[] = [];
    let i = 0;
    const fetch: FetchLike = async (_input, init = {}) => {
      methods.push(init.method ?? "GET");
      const step = steps[Math.min(i++, steps.length - 1)]!;
      if (step === "reset") throw new TypeError("fetch failed: ECONNRESET");
      return new Response(JSON.stringify(step.body), {
        status: step.status,
        headers: { "Content-Type": "application/json" },
      });
    };
    return { nc: new NoneCap({ apiKey: "nc_test", fetch }), methods };
  }
  const params = { type: "hcaptcha" as const, sitekey: "sk", url: "https://e.com" };

  it("re-polls the same solve after a reset instead of failing the solve", async () => {
    const { nc, methods } = scripted([
      { status: 202, body: baseSolve({ status: "pending" }) },
      "reset",
      { status: 200, body: baseSolve({ status: "solved", token: "TOK" }) },
    ]);
    const solve = await nc.solve(params);
    expect(solve.token).toBe("TOK");
    expect(methods).toEqual(["POST", "GET", "GET"]);
  });

  it("re-polls after a 5xx on the long-poll", async () => {
    const { nc, methods } = scripted([
      { status: 202, body: baseSolve({ status: "pending" }) },
      { status: 502, body: { error: { code: "bad_gateway", message: "upstream", param: null } } },
      { status: 200, body: baseSolve({ status: "solved", token: "TOK" }) },
    ]);
    expect((await nc.solve(params)).token).toBe("TOK");
    expect(methods).toEqual(["POST", "GET", "GET"]);
  });

  it("does not retry a 4xx on the long-poll", async () => {
    const { nc, methods } = scripted([
      { status: 202, body: baseSolve({ status: "pending" }) },
      { status: 404, body: { error: { code: "not_found", message: "gone", param: null } } },
    ]);
    await expect(nc.solve(params)).rejects.toBeInstanceOf(NotFoundError);
    expect(methods).toEqual(["POST", "GET"]);
  });

  it("an abort during the retry pause rejects at once without another poll", async () => {
    const { nc, methods } = scripted([{ status: 202, body: baseSolve({ status: "pending" }) }, "reset"]);
    const ac = new AbortController();
    const reason = new Error("caller gave up");
    setTimeout(() => ac.abort(reason), 100);
    const t0 = Date.now();
    const err = await nc.solve(params, { signal: ac.signal }).catch((e) => e);
    expect(err).toBe(reason);
    expect(Date.now() - t0).toBeLessThan(600);
    expect(methods).toEqual(["POST", "GET"]);
  });

  it("lost polls until the deadline end in TimeoutError carrying the solve id", async () => {
    const { nc, methods } = scripted([{ status: 202, body: baseSolve({ status: "pending" }) }, "reset"]);
    const err = await nc.solve(params, { timeout: 50 }).catch((e) => e);
    expect(err).toBeInstanceOf(TimeoutError);
    expect((err as TimeoutError).solveId).toBe("solve_1");
    expect(methods[0]).toBe("POST");
    expect(methods.slice(1).every((m) => m === "GET")).toBe(true);
  });
});
