// ─────────────────────────────────────────────────────────────────────────────
// Bhakti Bhav user-journey analytics (web)
//
// Mirrors the mobile app's backend tracking: every event goes to
//   POST {ANALYTICS_BASE_URL}/analytics/track
// with the common device / session / user fields attached, and every event
// name carries a "Web" suffix (ScreenViewedWeb, LoginSuccessWeb, ...).
//
// Sending is fire-and-forget: it never blocks UI or navigation. Failed sends
// (offline / network / 5xx) are queued in localStorage (FIFO, max 50) and
// flushed on the next page load or when the browser comes back online.
// ─────────────────────────────────────────────────────────────────────────────

import { getDeviceId, getTokenFromLS, getUserIdFromLS } from "../commonFunctions";

const ANALYTICS_BASE_URL = (
  process.env.REACT_APP_ANALYTICS_BASE_URL || "https://api.bhaktibhav.app/api/v1"
).replace(/\/+$/, "");
const TRACK_URL = `${ANALYTICS_BASE_URL}/analytics/track`;
const LAST_SCREEN_URL = `${ANALYTICS_BASE_URL}/analytics/last-screen`;

const APP_VERSION = process.env.REACT_APP_VERSION || "1.0.0";
const DEVICE_TYPE = "web";
const DEFAULT_COUNTRY = "IN";

// Never hit the network from unit tests.
const IS_DISABLED =
  process.env.NODE_ENV === "test" || process.env.REACT_APP_ANALYTICS_DISABLED === "true";

const LS_INSTALL_ID = "bhaktiBhav:installId";
const LS_FIRST_OPENED = "bhaktiBhav:firstOpenedTracked";
const LS_QUEUE = "bhaktiBhav:analyticsQueue";
const LS_COUNTRY = "bhaktiBhav:country";
const LS_DEVICE_TOKEN = "deviceToken";
const SS_SESSION_ID = "bhaktiBhav:analyticsSessionId";
const SS_ATTRIBUTION = "bhaktiBhav:trafficAttribution";

const QUEUE_LIMIT = 50;
// Coming back to the tab after this long starts a new session.
const SESSION_RESUME_TIMEOUT_MS = 30 * 60 * 1000;

// ── Safe storage helpers (private mode / blocked storage must never throw) ──

const lsGet = (key) => {
  try { return localStorage.getItem(key); } catch (e) { return null; }
};
const lsSet = (key, value) => {
  try { localStorage.setItem(key, value); } catch (e) { /* ignore */ }
};
const ssGet = (key) => {
  try { return sessionStorage.getItem(key); } catch (e) { return null; }
};
const ssSet = (key, value) => {
  try { sessionStorage.setItem(key, value); } catch (e) { /* ignore */ }
};

const uuidv4 = () => {
  if (typeof crypto !== "undefined" && crypto.randomUUID) return crypto.randomUUID();
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === "x" ? r : (r & 0x3) | 0x8).toString(16);
  });
};

// ── Identity fields ──────────────────────────────────────────────────────────

const getInstallId = () => {
  let id = lsGet(LS_INSTALL_ID);
  if (!id) {
    id = uuidv4();
    lsSet(LS_INSTALL_ID, id);
  }
  return id;
};

const getAnalyticsSessionId = () => {
  let id = ssGet(SS_SESSION_ID);
  if (!id) {
    id = uuidv4();
    ssSet(SS_SESSION_ID, id);
  }
  return id;
};

const startNewSession = () => {
  const id = uuidv4();
  ssSet(SS_SESSION_ID, id);
  return id;
};

const getCountry = () => {
  const stored = (lsGet(LS_COUNTRY) || "").toUpperCase();
  if (/^[A-Z]{2}$/.test(stored)) return stored;
  try {
    const region = (navigator.language || "").split("-")[1];
    if (region && /^[A-Za-z]{2}$/.test(region)) return region.toUpperCase();
  } catch (e) { /* ignore */ }
  return DEFAULT_COUNTRY;
};

// GA4 client id from the _ga cookie ("GA1.1.<clientId>") — omitted when absent.
const getGaClientId = () => {
  try {
    const match = document.cookie.match(/(?:^|;\s*)_ga=GA\d\.\d\.([^;]+)/);
    return match ? decodeURIComponent(match[1]) : undefined;
  } catch (e) {
    return undefined;
  }
};

// Only a real push token is sent. The legacy helper stores the deviceId as a
// placeholder "deviceToken", which must not be reported as one.
const getPushToken = () => {
  const token = lsGet(LS_DEVICE_TOKEN);
  if (!token || token === lsGet("deviceId")) return undefined;
  return token;
};

const getLoggedInUserId = () => {
  if (!getTokenFromLS()) return undefined;
  const id = getUserIdFromLS();
  return id && id !== "undefined" && id !== "null" ? id : undefined;
};

// ── Event names ──────────────────────────────────────────────────────────────

/**
 * "audio_play" -> "AudioPlayWeb", "LoginSuccess" -> "LoginSuccessWeb".
 * Names that already end in "Web" are left alone.
 */
export const toWebEventName = (name) => {
  const raw = String(name || "").trim();
  if (!raw) return "";
  if (/^[A-Z][A-Za-z0-9]*Web$/.test(raw)) return raw;
  const pascal = raw
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join("");
  return `${pascal}Web`;
};

// GA events whose meaning is already covered by a dedicated backend event.
const SKIPPED_GA_EVENTS = new Set([
  "screen_view",
  "home_screen_view",
  "app_open",
  "app_first_open",
  "user_login",
  "verify_otp_success",
  "verify_otp_failed",
  "account_deleted",
  "coupon_applied",
  "network_error",
  "app_exception",
]);
const SKIPPED_GA_PREFIXES = ["iap_payment_", "subscription_payment_"];

const isSkippedGaEvent = (name) => {
  const lower = String(name || "").toLowerCase();
  return SKIPPED_GA_EVENTS.has(lower) || SKIPPED_GA_PREFIXES.some((p) => lower.startsWith(p));
};

// Fields added by useGA4BaseParams to every GA event. They are already sent as
// top-level payload fields (or are PII we don't need in metadata), so they are
// stripped from the mirrored metadata.
const GA_BASE_PARAM_KEYS = new Set([
  "user_id", "userName", "device_id", "platform", "session_id", "user_type",
  "subscription_plan", "language", "country", "env", "phone_number",
  "mobile_number", "mobileNumber", "mobileNo", "source", "send_to", "screen_name",
]);

// ── Queue ────────────────────────────────────────────────────────────────────

const readQueue = () => {
  try {
    const parsed = JSON.parse(lsGet(LS_QUEUE) || "[]");
    return Array.isArray(parsed) ? parsed : [];
  } catch (e) {
    return [];
  }
};

const writeQueue = (queue) => lsSet(LS_QUEUE, JSON.stringify(queue.slice(-QUEUE_LIMIT)));

const enqueue = (payload) => {
  const queue = readQueue();
  queue.push(payload);
  writeQueue(queue);
};

// ── Transport ────────────────────────────────────────────────────────────────

const buildHeaders = () => {
  const headers = { "Content-Type": "application/json", Accept: "application/json" };
  const token = getTokenFromLS();
  if (token) headers.Authorization = `Bearer ${token}`;
  return headers;
};

class RetryableError extends Error {}

const postPayload = async (payload, { keepalive = false } = {}) => {
  if (typeof fetch !== "function") throw new RetryableError("fetch unavailable");
  let response;
  try {
    response = await fetch(TRACK_URL, {
      method: "POST",
      headers: buildHeaders(),
      body: JSON.stringify(payload),
      keepalive,
      credentials: "omit",
    });
  } catch (networkError) {
    throw new RetryableError(networkError?.message || "network error");
  }
  // 5xx / 429 are worth retrying; other 4xx mean the payload itself is bad.
  if (response.status >= 500 || response.status === 429) {
    throw new RetryableError(`HTTP ${response.status}`);
  }
  return response.ok;
};

// Last resort when fetch is missing during unload. sendBeacon cannot carry an
// Authorization header; userId is in the body so the event is still attributed.
const beaconPayload = (payload) => {
  try {
    if (navigator.sendBeacon) {
      const blob = new Blob([JSON.stringify(payload)], { type: "application/json" });
      return navigator.sendBeacon(TRACK_URL, blob);
    }
  } catch (e) { /* ignore */ }
  return false;
};

let isFlushing = false;

/** Send queued events oldest-first; stop at the first retryable failure. */
export const flushQueue = async () => {
  if (IS_DISABLED || isFlushing) return;
  if (typeof navigator !== "undefined" && navigator.onLine === false) return;
  isFlushing = true;
  try {
    let queue = readQueue();
    while (queue.length) {
      const [next] = queue;
      try {
        await postPayload(next);
      } catch (err) {
        if (err instanceof RetryableError) break;
      }
      // Re-read so events queued while we were awaiting are preserved.
      queue = readQueue();
      if (queue.length && JSON.stringify(queue[0]) === JSON.stringify(next)) queue.shift();
      writeQueue(queue);
    }
  } finally {
    isFlushing = false;
  }
};

// ── Public: track ────────────────────────────────────────────────────────────

/**
 * Track one event. Non-blocking: returns immediately.
 *
 * @param {string} eventName  e.g. "LoginSuccess", "login_success" or "LoginSuccessWeb"
 * @param {object} metadata   event-specific fields
 * @param {object} [options]
 * @param {string} [options.userId]   override (e.g. previous userId on logout)
 * @param {boolean} [options.unload]  page is closing: use keepalive / beacon
 */
export const track = (eventName, metadata = {}, options = {}) => {
  const name = toWebEventName(eventName);
  if (!name || IS_DISABLED) return;

  // Build synchronously so values (userId, token) are captured *now* — this
  // matters for LogoutSuccessWeb, which is fired right before state is cleared.
  const payload = {
    eventName: name,
    deviceId: getDeviceId(),
    deviceType: DEVICE_TYPE,
    appVersion: APP_VERSION,
    sessionId: getAnalyticsSessionId(),
    installId: getInstallId(),
    country: getCountry(),
    metadata: metadata && typeof metadata === "object" ? metadata : {},
    clientTimestamp: new Date().toISOString(),
  };
  const userId = options.userId || getLoggedInUserId();
  if (userId) payload.userId = userId;
  const gaClientId = getGaClientId();
  if (gaClientId) payload.firebaseAppInstanceId = gaClientId;
  const pushToken = getPushToken();
  if (pushToken) payload.deviceToken = pushToken;

  if (options.unload && typeof fetch !== "function") {
    if (!beaconPayload(payload)) enqueue(payload);
    return;
  }

  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    enqueue(payload);
    return;
  }

  postPayload(payload, { keepalive: !!options.unload }).catch((err) => {
    if (err instanceof RetryableError) enqueue(payload);
  });
};

/**
 * Mirror a GA4 event (snake_case) to the backend, e.g. jaap_mala_completed ->
 * JaapMalaCompletedWeb. Events already covered by dedicated backend events
 * are skipped. Called from utils/analytics.js for every GA event.
 */
export const mirrorGaEvent = (gaEventName, params = {}) => {
  if (!gaEventName || isSkippedGaEvent(gaEventName)) return;
  const metadata = {};
  Object.keys(params || {}).forEach((key) => {
    const value = params[key];
    if (GA_BASE_PARAM_KEYS.has(key) || value === undefined || typeof value === "function") return;
    metadata[key] = value;
  });
  if (params?.screen_name) metadata.screen = params.screen_name;
  track(gaEventName, metadata);
};

// ── Screens ──────────────────────────────────────────────────────────────────

const SCREEN_RULES = [
  [/^\/(home-v1)?$/i, "Home"],
  [/^\/search/i, "Search"],
  [/^\/login/i, "Login"],
  [/^\/verify-otp/i, "OTP"],
  [/^\/(profile|edit-profile)/i, "Profile"],
  [/^\/(payment|paymentpage|paymentpay|payment-pay|payment-complete)(\/|$)/i, "Subscription"],
  [/^\/rashifal/i, "Rashifal"],
  [/^\/hindi-calendar/i, "Calendar"],
  [/^\/vrat-katha/i, "Vrat"],
  [/^\/(jaap-mala|jaapmala|newjaapmaala)/i, "Japmala"],
  [/^\/mantra/i, "Mantra"],
  [/^\/chalisa/i, "Chalisa"],
  [/^\/aarti/i, "Arti"],
  [/^\/puja-kare/i, "Puja"],
  [/^\/kahaniya/i, "Kahani"],
  [/^\/wallpaper/i, "Wallpaper"],
  [/^\/guru-ji/i, "Teaching"],
  [/^\/(landing-page-?4|landingpage4|lp4)(\/|$)/i, "LandingPage4"],
  [/^\/(landing-page-?3|landingpage3|lp3)(\/|$)/i, "LandingPage3"],
  [/^\/(landing-page-?2|landingpage2)(\/|$)/i, "LandingPage2"],
  [/^\/(landing-page1?|landingpage1)(\/|$)/i, "LandingPage1"],
];

/** Map a route path to the shared screen name used by web and app. */
export const getScreenName = (pathname = "/") => {
  const path = pathname || "/";
  const rule = SCREEN_RULES.find(([pattern]) => pattern.test(path));
  if (rule) return rule[1];
  // Fallback: "/contact-us" -> "ContactUs", "/aboutUs" -> "AboutUs"
  const first = path.split("/").filter(Boolean)[0] || "Home";
  return first
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
    .map((p) => p.charAt(0).toUpperCase() + p.slice(1))
    .join("");
};

let currentScreen = null; // { screen, path, startedAt }
let previousScreenName;

const emitScreenViewed = (options = {}) => {
  if (!currentScreen) return;
  const timeSpent = Math.max(0, Math.round((Date.now() - currentScreen.startedAt) / 1000));
  const metadata = { screen: currentScreen.screen, path: currentScreen.path, timeSpent };
  if (previousScreenName) metadata.previousScreen = previousScreenName;
  track("ScreenViewed", metadata, options);
};

/**
 * Call on every route change. Fires ScreenViewedWeb for the screen being left
 * (with time spent) and starts timing the new one. Idempotent for the same path.
 */
export const trackRouteChange = (pathname) => {
  if (currentScreen && currentScreen.path === pathname) return;
  if (currentScreen) {
    emitScreenViewed();
    previousScreenName = currentScreen.screen;
  }
  currentScreen = { screen: getScreenName(pathname), path: pathname, startedAt: Date.now() };
};

// ── Traffic attribution (for landing pages / campaigns) ─────────────────────

const ATTRIBUTION_PARAMS = [
  "utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content",
  "gclid", "fbclid", "ref",
];

/**
 * UTM / click-id / referrer info for the visit. Captured once per tab session
 * from the entry URL, so later in-app navigation keeps the original source.
 */
export const getTrafficAttribution = () => {
  const cached = ssGet(SS_ATTRIBUTION);
  if (cached) {
    try { return JSON.parse(cached); } catch (e) { /* recompute */ }
  }
  const attribution = {};
  try {
    const params = new URLSearchParams(window.location.search);
    ATTRIBUTION_PARAMS.forEach((key) => {
      const value = params.get(key);
      if (value) attribution[key] = value.slice(0, 200);
    });
    attribution.entryPath = window.location.pathname;
    if (document.referrer) {
      attribution.referrer = document.referrer.slice(0, 500);
      try { attribution.referrerHost = new URL(document.referrer).host; } catch (e) { /* ignore */ }
    }
  } catch (e) { /* ignore */ }
  ssSet(SS_ATTRIBUTION, JSON.stringify(attribution));
  return attribution;
};

// ── Lifecycle ────────────────────────────────────────────────────────────────

let initialized = false;
let isClosed = false;
let hiddenAt = null;

const handleHide = () => {
  if (isClosed) return;
  isClosed = true;
  hiddenAt = Date.now();
  emitScreenViewed({ unload: true });
  // Restart the timer so a later resume doesn't double-count this time.
  if (currentScreen) currentScreen.startedAt = Date.now();
  track("AppClosed", { screen: currentScreen?.screen }, { unload: true });
};

const handleShow = () => {
  if (!isClosed) return;
  isClosed = false;
  if (hiddenAt && Date.now() - hiddenAt > SESSION_RESUME_TIMEOUT_MS) {
    startNewSession();
    previousScreenName = undefined;
  }
  hiddenAt = null;
  if (currentScreen) currentScreen.startedAt = Date.now();
  track("AppOpened", { source: "resume", screen: currentScreen?.screen });
  flushQueue();
};

/** Call once at startup (src/index.js). */
export const initAnalytics = () => {
  if (initialized || IS_DISABLED || typeof window === "undefined") return;
  initialized = true;

  const attribution = getTrafficAttribution();
  const source = attribution.utm_source || attribution.referrerHost || "direct";

  if (!lsGet(LS_FIRST_OPENED)) {
    lsSet(LS_FIRST_OPENED, "true");
    track("FirstOpened", { source, ...attribution });
  }
  // Spec: source is "direct" on a fresh visit, "resume" on tab return.
  track("AppOpened", { source: "direct", trafficSource: source, ...attribution });

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") handleHide();
    else if (document.visibilityState === "visible") handleShow();
  });
  window.addEventListener("pagehide", handleHide);
  window.addEventListener("pageshow", (e) => { if (e.persisted) handleShow(); });
  window.addEventListener("online", () => { flushQueue(); });

  flushQueue();
};

// ── Optional: last screen (resume prompt) ───────────────────────────────────

/** Returns the backend's last-screen record for the logged-in user, or null. */
export const getLastScreen = async () => {
  const token = getTokenFromLS();
  if (!token || IS_DISABLED) return null;
  try {
    const res = await fetch(LAST_SCREEN_URL, {
      headers: { Accept: "application/json", Authorization: `Bearer ${token}` },
    });
    if (!res.ok) return null;
    return await res.json();
  } catch (e) {
    return null;
  }
};

// ── Typed helpers for the documented events ─────────────────────────────────

const viewedContent = new Set();
let viewedContentPath = null;

/** ContentViewedWeb, deduped per section::contentId on the same page. */
export const trackContentViewed = ({ section, contentId, title, screen }) => {
  if (!section || !contentId) return;
  const path = typeof window !== "undefined" ? window.location.pathname : "";
  if (path !== viewedContentPath) {
    viewedContent.clear();
    viewedContentPath = path;
  }
  const key = `${section}::${contentId}`;
  if (viewedContent.has(key)) return;
  viewedContent.add(key);
  track("ContentViewed", { section, contentId, title, screen: screen || getScreenName(path) });
};

export const trackSearchPerformed = (query, resultCount) =>
  track("SearchPerformed", { section: "Search", query, resultCount });

export const trackSearchResultClicked = ({ module, contentId, title, query }) =>
  track("SearchResultClicked", { section: "Search", module, contentId, title, query });

export const trackPujaAction = ({ pujaId, title, item, action }) =>
  track("PujaAction", { section: "Puja", pujaId, title, item, action });

export const trackVratTabSelected = ({ contentId, tab, tabIndex }) =>
  track("VratTabSelected", { section: "Vrat", contentId, tab, tabIndex });

export const trackLoginSuccess = (method = "india", extra = {}) =>
  track("LoginSuccess", { method, ...extra });

export const trackLoginFailed = (method = "india", reason = "unknown", stage, extra = {}) =>
  track("LoginFailed", { method, stage, reason: String(reason || "unknown"), ...extra });

/** Call BEFORE clearing token / userId so the previous user is attributed. */
export const trackLogout = () =>
  track("LogoutSuccess", { platform: "web" }, { userId: getUserIdFromLS() || undefined });

export const trackDeleteAccount = () =>
  track("DeleteAccount", { platform: "web" }, { userId: getUserIdFromLS() || undefined });

export const trackPaymentSuccess = ({ productId, amount, currency = "INR", transactionId, ...extra }) =>
  track("PaymentSuccess", { productId, amount, currency, transactionId, ...extra });

export const trackPaymentFailed = ({ planId, productId, reason, transactionId, ...extra }) =>
  track("PaymentFailed", {
    planId, productId: productId || planId, reason: String(reason || "unknown"), transactionId, ...extra,
  });

export const trackCouponApplied = ({ couponCode, type }) =>
  track("CouponApplied", { couponCode, platform: "web", type });

export const trackCouponPaymentSuccess = (metadata) => track("CouponPaymentSuccess", metadata);
export const trackCouponPaymentFailed = (metadata) => track("CouponPaymentFailed", metadata);

const analyticsService = {
  initAnalytics, track, mirrorGaEvent, trackRouteChange, getScreenName, getTrafficAttribution,
  flushQueue, getLastScreen, toWebEventName, trackContentViewed, trackSearchPerformed,
  trackSearchResultClicked, trackPujaAction, trackVratTabSelected, trackLoginSuccess,
  trackLoginFailed, trackLogout, trackDeleteAccount, trackPaymentSuccess, trackPaymentFailed,
  trackCouponApplied, trackCouponPaymentSuccess, trackCouponPaymentFailed,
};

export default analyticsService;
