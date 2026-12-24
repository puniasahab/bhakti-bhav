// The service is a no-op under NODE_ENV=test, so each test loads a fresh copy
// with NODE_ENV switched to "development" to exercise the real send path.
const loadService = () => {
  let mod;
  const prev = process.env.NODE_ENV;
  process.env.NODE_ENV = "development";
  jest.isolateModules(() => {
    mod = require("./analyticsService");
  });
  process.env.NODE_ENV = prev;
  return mod;
};

const flush = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  global.fetch = jest.fn(() => Promise.resolve({ ok: true, status: 200 }));
});

test("event names get PascalCase + Web suffix", () => {
  const { toWebEventName } = loadService();
  expect(toWebEventName("audio_play")).toBe("AudioPlayWeb");
  expect(toWebEventName("jaap_mala_completed")).toBe("JaapMalaCompletedWeb");
  expect(toWebEventName("wallpaper_download_cta_clicked")).toBe("WallpaperDownloadCtaClickedWeb");
  expect(toWebEventName("LoginSuccess")).toBe("LoginSuccessWeb");
  expect(toWebEventName("ScreenViewedWeb")).toBe("ScreenViewedWeb");
});

test("routes map to the shared screen names", () => {
  const { getScreenName } = loadService();
  expect(getScreenName("/")).toBe("Home");
  expect(getScreenName("/verify-otp")).toBe("OTP");
  expect(getScreenName("/aarti/123")).toBe("Arti");
  expect(getScreenName("/hindi-calendar")).toBe("Calendar");
  expect(getScreenName("/lp4")).toBe("LandingPage4");
  expect(getScreenName("/landing-page-4")).toBe("LandingPage4");
  expect(getScreenName("/landing-page")).toBe("LandingPage1");
  expect(getScreenName("/contact-us")).toBe("ContactUs");
});

test("track posts the common payload with auth header when logged in", async () => {
  localStorage.setItem("bhaktiBhav:authToken", "tok123");
  localStorage.setItem("bhaktiBhav:userId", "user-1");
  const { track } = loadService();
  track("LoginSuccess", { method: "india" });
  await flush();

  expect(fetch).toHaveBeenCalledTimes(1);
  const [url, init] = fetch.mock.calls[0];
  expect(url).toBe("https://api.bhaktibhav.app/api/v1/analytics/track");
  expect(init.headers.Authorization).toBe("Bearer tok123");
  const body = JSON.parse(init.body);
  expect(body).toMatchObject({
    eventName: "LoginSuccessWeb",
    deviceType: "web",
    appVersion: "1.0.0",
    userId: "user-1",
    metadata: { method: "india" },
  });
  expect(body.deviceId).toMatch(/^[0-9a-f-]{36}$/);
  expect(body.installId).toMatch(/^[0-9a-f-]{36}$/);
  expect(body.sessionId).toMatch(/^[0-9a-f-]{36}$/);
  expect(body.country).toMatch(/^[A-Z]{2}$/);
  expect(body).not.toHaveProperty("deviceToken"); // placeholder token is not sent
});

test("logged-out events omit userId and Authorization", async () => {
  localStorage.setItem("bhaktiBhav:userId", "stale-user");
  const { track } = loadService();
  track("AppOpened", { source: "direct" });
  await flush();
  const [, init] = fetch.mock.calls[0];
  expect(init.headers.Authorization).toBeUndefined();
  expect(JSON.parse(init.body).userId).toBeUndefined();
});

test("logout uses the previous userId even after state is cleared", async () => {
  localStorage.setItem("bhaktiBhav:authToken", "tok");
  localStorage.setItem("bhaktiBhav:userId", "user-9");
  const { trackLogout } = loadService();
  trackLogout();
  localStorage.clear();
  await flush();
  const body = JSON.parse(fetch.mock.calls[0][1].body);
  expect(body.eventName).toBe("LogoutSuccessWeb");
  expect(body.userId).toBe("user-9");
});

test("network failures are queued (max 50) and flushed oldest-first", async () => {
  global.fetch = jest.fn(() => Promise.reject(new TypeError("offline")));
  const { track, flushQueue } = loadService();
  for (let i = 0; i < 55; i++) track("Thing", { i });
  await flush();
  const queued = JSON.parse(localStorage.getItem("bhaktiBhav:analyticsQueue"));
  expect(queued).toHaveLength(50);
  expect(queued[0].metadata.i).toBe(5);

  global.fetch = jest.fn(() => Promise.resolve({ ok: true, status: 200 }));
  await flushQueue();
  expect(fetch).toHaveBeenCalledTimes(50);
  expect(JSON.parse(fetch.mock.calls[0][1].body).metadata.i).toBe(5);
  expect(JSON.parse(localStorage.getItem("bhaktiBhav:analyticsQueue"))).toHaveLength(0);
});

test("4xx responses are dropped, not queued", async () => {
  global.fetch = jest.fn(() => Promise.resolve({ ok: false, status: 400 }));
  const { track } = loadService();
  track("Bad", {});
  await flush();
  expect(localStorage.getItem("bhaktiBhav:analyticsQueue")).toBeNull();
});

test("GA mirror skips covered events and strips base params", async () => {
  const { mirrorGaEvent } = loadService();
  mirrorGaEvent("screen_view", {});
  mirrorGaEvent("subscription_payment_success", {});
  mirrorGaEvent("landingpage4_upi_choosed", {
    upi_app: "PhonePe", phone_number: "9999999999", user_id: "x", screen_name: "Landing Page 4",
  });
  await flush();
  expect(fetch).toHaveBeenCalledTimes(1);
  const body = JSON.parse(fetch.mock.calls[0][1].body);
  expect(body.eventName).toBe("Landingpage4UpiChoosedWeb");
  expect(body.metadata).toEqual({ upi_app: "PhonePe", screen: "Landing Page 4" });
});

test("route changes emit ScreenViewedWeb for the screen being left", async () => {
  const { trackRouteChange } = loadService();
  trackRouteChange("/");
  trackRouteChange("/"); // same path: ignored
  trackRouteChange("/aarti");
  trackRouteChange("/lp4");
  await flush();
  const bodies = fetch.mock.calls.map((c) => JSON.parse(c[1].body));
  expect(bodies.map((b) => b.eventName)).toEqual(["ScreenViewedWeb", "ScreenViewedWeb"]);
  expect(bodies[0].metadata).toMatchObject({ screen: "Home", timeSpent: 0 });
  expect(bodies[1].metadata).toMatchObject({ screen: "Arti", previousScreen: "Home" });
});

test("content views dedupe per section::contentId", async () => {
  const { trackContentViewed } = loadService();
  trackContentViewed({ section: "Mantra", contentId: "m1" });
  trackContentViewed({ section: "Mantra", contentId: "m1" });
  trackContentViewed({ section: "Mantra", contentId: "m2" });
  await flush();
  expect(fetch).toHaveBeenCalledTimes(2);
});
