/**
 * Wire types for the NoneCap API. Field names are snake_case to match the JSON
 * on the wire exactly, so what you read in the docs is what you write in code.
 */

/** Captcha type a solve targets. */
export type SolveType = "hcaptcha" | "hcaptcha_enterprise";

/** Lifecycle of a solve. `solved` and `failed`/`expired`/`cancelled` are terminal. */
export type SolveStatus =
  | "pending"
  | "solving"
  | "solved"
  | "failed"
  | "cancelled"
  | "expired";

/** Proxy scheme. Defaults to `http` when omitted. */
export type ProxyScheme = "http" | "https" | "socks5" | "socks5h" | "socks4";

/** A proxy the solve should egress through. `host` and `port` are required; the
 *  API rejects a partial proxy object with a 422. `port` must be 1–65535. */
export interface Proxy {
  scheme?: ProxyScheme;
  host: string;
  port: string | number;
  username?: string;
  password?: string;
}

/** Fields common to every solve submission. */
interface SolveCreateBase {
  /** The captcha's sitekey. */
  sitekey: string;
  /** The page URL the captcha is served on. */
  url: string;
  /**
   * Optional. Send the user agent of the browser that loaded the page, as is.
   * On most sites it changes nothing; on some it is required for the token to be accepted.
   * If you do not have it, leave the field out.
   * The solve may present a different browser than the one you send; submit the token
   * with the `user_agent` in the response.
   */
  user_agent?: string;
  /** Proxy to route the solve through, as a structured object or a URL string. */
  proxy?: Proxy | string;
  /** URL to POST the solve to when it reaches a terminal state. */
  webhook_url?: string;
}

/**
 * Parameters for {@link NoneCap.solves.create} and {@link NoneCap.solve}.
 *
 * `rqdata` is optional for both types: many enterprise sitekeys issue none.
 * When the site does pass one to its widget, send it.
 */
export type SolveCreateParams = SolveCreateBase & {
  type: "hcaptcha" | "hcaptcha_enterprise";
  rqdata?: string;
};

/** Why a solve did not produce a token. `expired` and `cancelled` are statuses
 *  the API reports through the same object. */
export type SolveErrorCode =
  | "challenge_not_loaded"
  | "token_not_granted"
  | "challenge_expired"
  | "challenge_errored"
  | "proxy_error"
  | "target_unreachable"
  | "vision_error"
  | "internal_error"
  | "unsolvable_variant"
  | "capacity_exhausted"
  | "cancelled"
  | "expired";

/** A typed sub-reason within {@link SolveErrorCode}, set when the solver knows
 *  more than the code says. */
export type SolveErrorReason =
  /** hCaptcha answered 429 before serving a challenge. */
  | "sitekey_rate_limited"
  /** The sitekey passes without a challenge and issued no token this time. */
  | "passive_required"
  /** hCaptcha kept serving challenges without accepting an answer. */
  | "rounds_exhausted"
  /** Your proxy refused the connection (credentials or source IP). */
  | "proxy_rejected"
  /** Your proxy intercepts or rewrites TLS. */
  | "proxy_tls"
  /** Your proxy accepted the connection but never answered within the deadline. */
  | "proxy_stalled"
  /** Your proxy points at a private or internal network address, so no connection was attempted. */
  | "proxy_egress_blocked"
  /** The target url points at a private or internal network address, so the page was never opened. */
  | "target_egress_blocked"
  /** NoneCap could not prepare the solve on this attempt; it was not started. Retry shortly. */
  | "profile_engine_unavailable"
  /** The solve could not be run. Contact support with the solve id. */
  | "type_not_served"
  /** Tokens for this sitekey are being reported as rejected at a high rate, so fewer solves
   *  are run for it for a while; this one was not started. Retry after a short wait. */
  | "browser_lane_capped"
  /** reCAPTCHA did not initialise on the url for this sitekey: not a v3 key, or the hostname
   *  is not on its allowed domains. */
  | "recaptcha_not_loaded"
  /** hCaptcha kept serving a challenge whose tokens the site does not accept, so the solve was
   *  stopped before a token was issued. Not charged; retry. */
  | "refused_wording_unescaped"
  /** NoneCap is pacing solves for this sitekey and no slot opened before the solve deadline,
   *  so this one was not started. Not charged; retry after a short wait. */
  | "session_capped"
  /** hCaptcha rejected the rqdata sent with the task; read it again from the site. Not charged. */
  | "rqdata_rejected"
  /** hCaptcha rejected every challenge request for the sitekey, as it does for a sitekey it does
   *  not recognise; copy the sitekey again from the site. Not charged. */
  | "sitekey_not_served";

/** The error attached to a solve that did not succeed. */
export interface SolveError {
  /** Codes the API may add later still arrive; narrow with a switch and keep a default. */
  code: SolveErrorCode | (string & {});
  /** What happened, what to do, and whether the solve was charged. */
  message: string;
  /** Typed sub-reason, or null when the code says it all. */
  reason: SolveErrorReason | (string & {}) | null;
  /** Whether re-submitting the same request unchanged can succeed. */
  retryable: boolean;
  /** Reference for the codes and reasons. */
  docs_url: string;
}

/** One advisory on a solve. */
export interface SolveWarning {
  code: "proxy_session_refused" | "proxy_recommended" | (string & {});
  /** What happened and what to do. */
  message: string;
}

/** A solve resource. */
export interface Solve {
  id: string;
  object: "solve";
  type: SolveType;
  status: SolveStatus;
  sitekey: string;
  url: string;
  /** The captcha token once `status === "solved"`, otherwise null. */
  token: string | null;
  /**
   * hCaptcha's response key for the challenge behind `token` — the value the
   * widget's `hcaptcha.getRespKey()` returns (`E0_…`). Sites that verify the
   * token and key together need both. Set alongside `token`, otherwise null.
   */
  resp_key: string | null;
  /**
   * The browser user agent the solve presented while it earned `token`. Some sites
   * reject a token submitted by a different browser version, so send the token with
   * this as your `User-Agent` header (and from the same IP as your proxy, if you gave
   * one). Set alongside `token`, otherwise null.
   */
  user_agent: string | null;
  /** Set when the solve did not succeed, otherwise null. */
  error: SolveError | null;
  /** Credits charged for this solve. Only successful solves are charged. */
  credits_charged: number | null;
  /** Bytes that egressed through the metered proxy, or null if none was used. */
  proxy_bytes: number | null;
  created_at: string;
  started_at: string | null;
  finished_at: string | null;
  /** Milliseconds the solve waited in the queue before a worker picked it up. */
  queue_ms: number | null;
  /** Milliseconds of actual solving. */
  resolve_ms: number | null;
  /**
   * Advisories about this solve; empty when there is none. `proxy_session_refused`:
   * the last token(s) you reported through this solve's `proxy` session or its exit IP
   * were rejected (`feedback.report`). A different exit IP is more likely to pass, so
   * switch to one for your next solves. When your proxy changed its exit IP during the solve, the
   * same code advises a sticky session per solve instead, with the token submitted through that
   * same session, and on a page that is much more likely to accept a token solved through the same
   * connection you submit it from it does so from the first such solve. `proxy_recommended`: this page is much more likely to accept a
   * token solved through the same connection you submit it from, and this solve did not run
   * through yours; send your proxy in `proxy`, and make sure it works. The solve still runs.
   * Absent on responses from API versions before the field.
   */
  warnings?: SolveWarning[];
}

/** Parameters for {@link NoneCap.solves.list}. */
export interface SolveListParams {
  /** Page size, 1–100. Defaults to 20. */
  limit?: number;
  /** Return solves created after this solve id (cursor pagination). */
  starting_after?: string;
  /** Only solves with this status. */
  status?: SolveStatus;
  /** Only solves of this type. */
  type?: SolveType;
}

/** One page of solves. */
export interface SolveList {
  object: "list";
  data: Solve[];
  has_more: boolean;
}

/**
 * What the downstream target did with a solve's token.
 *
 * Only `accepted` and `rejected` count toward the acceptance rate — the other
 * three are recorded but kept out of the denominator, so a client-side outage
 * can't look like a token-quality regression.
 */
export type FeedbackOutcome =
  /** Downstream accepted the token. */
  | "accepted"
  /** Downstream rejected the token. */
  | "rejected"
  /** Token was submitted but the verdict couldn't be determined. */
  | "unknown"
  /** Token was never submitted downstream (expired, aborted, deduped). */
  | "unused"
  /** Downstream failed for a non-token reason (network, 5xx, maintenance). */
  | "error";

/**
 * One verdict to report, for {@link NoneCap.feedback.report} and
 * {@link NoneCap.feedback.reportMany}.
 */
export interface FeedbackReport {
  /** The solve id returned by `solves.create` / `solve()`. Must be your own, `solved` solve. */
  solve_id: string;
  outcome: FeedbackOutcome;
  /**
   * Freeform downstream reason or code — whatever your target returned when it
   * refused the token (e.g. `"invalid-response"`). Truncated to 512 chars
   * server-side. Worth populating: it is the only part of a rejection NoneCap
   * cannot observe on its own.
   */
  reason?: string | null;
  /**
   * Optional free text: anything about the attempt you think would help us
   * diagnose it. No schema — a status code, the body your target returned, the
   * proxy pool you were on, what your retry did. Read by a human when you raise
   * a ticket, not parsed. Truncated to 2000 chars server-side.
   */
  context?: string | null;
  /** When the verdict happened. Advisory only — the server stamps its own timestamps. */
  reported_at?: string | Date | null;
}

/** A recorded feedback resource. */
export interface Feedback {
  object: "feedback";
  solve_id: string;
  outcome: FeedbackOutcome;
  reason: string | null;
  context: string | null;
  reported_at: string | null;
  /** How many times this solve's verdict has been written. 1 on first report. */
  report_count: number;
  created_at: string;
  updated_at: string;
}

/** What happened to one item of a batch. */
export type FeedbackStatus =
  /** First report for this solve. */
  | "recorded"
  /** Overwrote an earlier report. */
  | "updated"
  /** Identical to what was already stored — no write. */
  | "unchanged"
  /** Rejected; see `error`. */
  | "error";

/** One item's result, in the same position as the report you sent. */
export interface FeedbackResult {
  solve_id: string;
  status: FeedbackStatus;
  /** Set only when `status === "error"`. Note the bare shape: no `error` wrapper. */
  error: { code: ErrorCode; message: string; param: string | null } | null;
}

/**
 * The result of {@link NoneCap.feedback.reportMany}.
 *
 * Items are resolved independently, so one bad solve id never discards the
 * rest — which also means a broken integration reports zero failures at the
 * HTTP level. Check `failed` (or scan `results`), not just the absence of a
 * thrown error.
 */
export interface FeedbackBatch {
  object: "feedback_batch";
  recorded: number;
  updated: number;
  unchanged: number;
  failed: number;
  /** One entry per report you sent, in request order. */
  results: FeedbackResult[];
}

/** An image, as bare base64 or a `data:` URI (PNG, JPEG, WebP or GIF, up to 1.5 MiB). */
export type RecognizeImage = string;

/** Send the images inline (`image_data`) or as hCaptcha image URLs the API fetches (`image_urls`), never both. */
export type RecognizeImages =
  | { image_data: RecognizeImage[]; image_urls?: never }
  | { image_urls: string[]; image_data?: never };

interface RecognizeSimpleBase {
  /** The challenge's instruction, e.g. `"Please click each image containing a bus"`. */
  task: string;
  /** The challenge's example images, when it shows any. */
  image_examples?: RecognizeImage[];
  /** The site's bare domain (`example.com`), when you know it. */
  host?: string;
}

/** A grid challenge: 1–27 tiles, answered with one boolean per tile. */
export type RecognizeBinaryParams = RecognizeSimpleBase & RecognizeImages & { type: "hcaptcha" };

/** A click-the-point challenge: exactly one image. */
export type RecognizeAreaSelectParams = RecognizeSimpleBase & RecognizeImages & {
  type: "hcaptcha_area_select";
};

/** The `request_type` of a full hCaptcha tasklist. */
export type RecognizeRequestType = "image_label_binary" | "image_label_area_select" | "image_drag_drop";

/** A draggable piece of an `image_drag_drop` task. */
export interface RecognizeEntity {
  entity_id: string;
  /** The piece's image, as base64 or an hCaptcha image URL. */
  entity_uri?: string;
  coords: [number, number];
  size: [number, number];
}

/** One task of a tasklist. */
export interface RecognizeTask {
  task_key: string;
  /** The task's image, as base64 or an hCaptcha image URL. */
  datapoint_uri: string;
  entities?: RecognizeEntity[];
}

/** The challenge as hCaptcha served it (NopeCHA's v1 recognition body). */
export interface RecognizeTasklistParams<R extends RecognizeRequestType = RecognizeRequestType> {
  data: {
    request_type: R;
    requester_question: { en: string };
    requester_question_example?: string[];
    request_config?: Record<string, unknown>;
    tasklist: RecognizeTask[];
  };
  /** The site's bare domain (`example.com`), when you know it. */
  host?: string;
}

/** Parameters for {@link NoneCap.recognize}. */
export type RecognizeParams = RecognizeBinaryParams | RecognizeAreaSelectParams | RecognizeTasklistParams;

/** A point, in percent of the image's width and height. */
export interface RecognizePoint {
  x: number;
  y: number;
}

/** A box, in percent of the image. Area-select answers are a point: `w` and `h` are 0. */
export interface RecognizeBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Where to drop one entity: a box centred on the drop point, sized by the entity's `size`. */
export interface RecognizeDrop extends RecognizeBox {
  entity_id: string;
}

/** The answer to a {@link NoneCap.recognize} call. `data` takes the shape of the request. */
export interface RecognizeResult<D = unknown> {
  /** The recognition's id (`extsess_…`), for {@link NoneCap.reportRecognitionOutcome}. */
  id: string;
  data: D;
  /** Credits charged for this call. Final: reporting the outcome does not refund it. */
  credits_charged: number;
}

/** `type: "hcaptcha"`: one boolean per tile, in request order. */
export type RecognizeBinaryResult = RecognizeResult<boolean[]>;

/** `type: "hcaptcha_area_select"`: the first point to click, plus every point for multi-click wordings. */
export interface RecognizeAreaSelectResult extends RecognizeResult<RecognizeBox> {
  points: RecognizePoint[];
}

/** `image_label_binary`: pages of 9 booleans, one per task. */
export type RecognizeTasklistBinaryResult = RecognizeResult<boolean[][]>;

/** `image_label_area_select`: per task, the first point (null when none) and every point. */
export interface RecognizeTasklistAreaSelectResult extends RecognizeResult<(RecognizeBox | null)[]> {
  points: RecognizePoint[][];
}

/** `image_drag_drop`: per task, where to drop each entity. */
export type RecognizeTasklistDragDropResult = RecognizeResult<RecognizeDrop[][]>;

/** Whether the answer worked on the challenge. */
export type RecognitionOutcome = "solved" | "failed";

/** The result of {@link NoneCap.reportRecognitionOutcome}. */
export interface RecognitionOutcomeResult {
  id: string;
  /** The recorded outcome. The first report sticks: a repeat returns it unchanged. */
  result: RecognitionOutcome;
  /** Always 0: reporting an outcome never refunds the call. */
  refunded_credits: number;
}

/** Your plan's day: what is left of today's solves and when they reset. */
export interface AccountPlan {
  id: string;
  name: string;
  /** The day's allowance of solves. */
  daily_solves: number;
  used_today: number;
  /** `daily_solves - used_today`, never below 0. */
  remaining_today: number;
  /** The next reset, always 00:00 UTC, as RFC 3339. */
  resets_at: string;
}

/** Your account, including the current credit balance. */
export interface Account {
  object: "account";
  id: string;
  email: string;
  credits_balance: number;
  created_at: string;
  /** Your plan's day, or null without a plan. Absent from an API older than this SDK. */
  plan?: AccountPlan | null;
}

/** Error codes returned in the API's error envelope. */
export type ErrorCode =
  | "unauthorized"
  | "forbidden"
  | "account_locked"
  | "insufficient_credits"
  | "invalid_request"
  | "validation_error"
  | "not_found"
  | "conflict"
  | "rate_limited"
  | "ext_daily_limit"
  | "concurrency_limit_exceeded"
  /** hCaptcha is rate-limiting this sitekey; the submit was shed. Honour `Retry-After`. */
  | "sitekey_rate_limited"
  /** Your own proxy is refusing connections; submits through it were shed. Honour `Retry-After`. */
  | "proxy_unavailable"
  /** Your account reached its submit rate cap on this sitekey, or your own-proxy sessions for it are at their limit; nothing was charged. Honour `Retry-After`. */
  | "rate_capped"
  /** The submitting API key hit its own spend cap. */
  | "key_credit_limit_exceeded"
  /** Feedback: the solve is missing, not yours, or never produced a token. */
  | "not_eligible"
  /** Feedback: a first report arrived after the reporting window closed. */
  | "expired_window"
  /** 422: `/v1/recognize` produced no answer for the images; nothing was charged. */
  | "recognition_failed"
  /** 503: new solves are paused for maintenance. Retry shortly. */
  | "maintenance"
  /** 503: solving for this sitekey is currently in maintenance. Honour `Retry-After`. */
  | "sitekey_unavailable"
  /** 413: the request body exceeds the route's size limit. */
  | "payload_too_large"
  /** 415: a JSON route was called without `Content-Type: application/json`. */
  | "unsupported_media_type"
  | "internal_error";

/** The Stripe-style error envelope every non-2xx response carries. */
export interface ErrorEnvelope {
  error: {
    code: ErrorCode;
    message: string;
    param: string | null;
    /** Correlation id for support; also the `X-Request-Id` response header. */
    request_id?: string;
  };
}
