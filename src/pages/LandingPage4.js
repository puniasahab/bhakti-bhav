import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { Helmet } from "react-helmet-async";
import {
  ChevronLeft,
  ChevronRight,
  Clock,
  ShieldCheck,
  Star,
} from "lucide-react";
import { load } from "@cashfreepayments/cashfree-js";
import { loginApis, paymentApis, profileApis, subscriptionApis } from "../api";
import {
  getIsLoggedIn,
  getMobileNoFromLS,
  getTokenFromLS,
  getUserIdFromLS,
  setIsLoggedIn,
  setMobileNoInLS,
  setSubscriptionStatusInLS,
  setTokenInLS,
  setUserIdInLS,
} from "../commonFunctions";
import { buildCashfreeReturnUrl } from "../utils/paymentReturnUrl";
import { trackCustomEvent } from "../utils/metaPixel";
import { PIXEL_STANDARD_EVENTS } from "../utils/pixelEvents";
import useGA4BaseParams from "../hooks/useGA4BaseParams";
import useGA4Tracker from "../hooks/useGA4Tracker";
import { GA4Events } from "../utils/ga4Events.enum";
import {
  getTrafficAttribution,
  track as trackBackendEvent,
  trackLoginFailed,
  trackLoginSuccess,
  trackPaymentFailed,
  trackPaymentSuccess,
} from "../services/analyticsService";

import panchangRashifalImg from "../assets/img/lp4-panchang-rashifal.webp";
import vratKathaImg from "../assets/img/lp4-vrat-katha.webp";
import jaapMalaImg from "../assets/img/lp4-jaap-mala.webp";

const SUBSCRIPTION_SUCCESS_STATUSES = ["ACTIVE", "PAID", "SUCCESS", "COMPLETED"];
const SUBSCRIPTION_FAILURE_STATUSES = ["FAILED", "CANCELLED", "AUTHORIZATION_CANCELLED", "EXPIRED"];
const COUNTDOWN_SECONDS = 180;
const SLIDE_AUTOPLAY_MS = 2800;
const OFFER_TIMER_STORAGE_KEY = "lp4_offer_ends_at";
const OFFER_WINDOW_SECONDS = 600; // 10 minutes; fixed & non-resetting outside local dev preview
const OFFER_PREVIEW_MIN_SECONDS = 300; // 5:00 (dev preview only)
const OFFER_PREVIEW_MAX_SECONDS = 600; // 10:00 (dev preview only)

function canLoopPreviewTimer() {
  return process.env.NODE_ENV === "development" && !process.env.REACT_APP_LP4_OFFER_ENDS_AT;
}

function getOfferDurationSeconds() {
  if (canLoopPreviewTimer()) {
    const span = OFFER_PREVIEW_MAX_SECONDS - OFFER_PREVIEW_MIN_SECONDS + 1;
    return OFFER_PREVIEW_MIN_SECONDS + Math.floor(Math.random() * span);
  }
  return OFFER_WINDOW_SECONDS;
}

function getOfferEndsAtMs() {
  const configuredEnd = process.env.REACT_APP_LP4_OFFER_ENDS_AT;
  if (configuredEnd) {
    const endMs = Date.parse(configuredEnd);
    if (!Number.isNaN(endMs)) return endMs;
  }

  try {
    const stored = localStorage.getItem(OFFER_TIMER_STORAGE_KEY);
    if (stored !== null) {
      const parsed = Number(stored);
      if (Number.isFinite(parsed) && parsed > 0) {
        if (parsed > Date.now() || !canLoopPreviewTimer()) {
          return parsed;
        }
      }
    }
    const newEndMs = Date.now() + getOfferDurationSeconds() * 1000;
    localStorage.setItem(OFFER_TIMER_STORAGE_KEY, String(newEndMs));
    return newEndMs;
  } catch (e) {
    return Date.now() + getOfferDurationSeconds() * 1000;
  }
}

function getRemainingSeconds(endMs) {
  if (!endMs) return 0;
  return Math.max(0, Math.floor((endMs - Date.now()) / 1000));
}

function formatOfferTimer(totalSeconds) {
  const hrs = Math.floor(totalSeconds / 3600);
  const mins = Math.floor((totalSeconds % 3600) / 60);
  const secs = totalSeconds % 60;
  if (hrs > 0) {
    return `${String(hrs).padStart(2, "0")}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  }
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

const PRIMARY_GOLD_TRIAL_PLAN_ID = "6adef76adf79dec30ff0bfd3";
const LEGACY_GOLD_TRIAL_PLAN_ID = "6adef7de0e5b417874cb5213";

const APPSFLYER_URL =
  process.env.REACT_APP_APPSFLYER_URL ||
  process.env.NEXT_PUBLIC_APPSFLYER_URL ||
  "https://bhakti-bhav-referral.onelink.me/VOv8";

const WEB_LOGIN_TOKEN_URL =
  process.env.REACT_APP_WEB_LOGIN_TOKEN_URL ||
  "https://api.bhaktibhav.app/api/v2/users/web-login-token";

const SHOWCASE_SLIDES = [
  {
    id: "panchang",
    tabLabel: "Panchang & Rashi",
    emoji: "📅",
    image: panchangRashifalImg,
    alt: "Bhakti Bhav Panchang aur Rashifal",
  },
  {
    id: "vrat-katha",
    tabLabel: "Vrat Katha",
    emoji: "📖",
    image: vratKathaImg,
    alt: "Bhakti Bhav Vrat Katha",
  },
  {
    id: "jaap-mala",
    tabLabel: "108 Jaap Mala",
    emoji: "📿",
    image: jaapMalaImg,
    alt: "Bhakti Bhav 108 Jaap Mala",
  },
];

async function createWebLoginToken(userJwtToken) {
  const response = await fetch(WEB_LOGIN_TOKEN_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${userJwtToken}`,
      "Content-Type": "application/json",
    },
  });

  const data = await response.json();
  if (!response.ok || !data?.token) {
    throw new Error(data?.message || "Failed to generate app login token");
  }
  return data.token;
}

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const formatMobileDisplay = (val) => {
  if (!val) return "";
  const clean = String(val).replace(/\D/g, "").slice(0, 10);
  if (clean.length > 5) {
    return `${clean.slice(0, 5)}  ${clean.slice(5)}`;
  }
  return clean;
};

const getOrCreateDeviceId = () => {
  let deviceId = localStorage.getItem("deviceId");
  if (deviceId) return deviceId;

  const randomPart = Math.random().toString(36).substring(2, 12);
  const timePart = Date.now().toString(36);
  deviceId = `web_${randomPart}${timePart}`;
  localStorage.setItem("deviceId", deviceId);
  return deviceId;
};

const DEVOTEE_AVATARS = [
  { initials: "RS", bg: "from-amber-400 to-orange-600" },
  { initials: "PK", bg: "from-rose-400 to-red-700" },
  { initials: "AM", bg: "from-emerald-400 to-teal-700" },
  { initials: "NS", bg: "from-fuchsia-400 to-purple-700" },
];

const APP_KEY_MAP = {
  gpay: "GPAY",
  phonepe: "PHONEPE",
  paytm: "PAYTM",
  cred: "CRED",
  bhim: "BHIM",
  amazonpay: "AMAZONPAY",
};

const UPI_APPS = [
  {
    id: "phonepe",
    name: "PhonePe",
    popular: true,
    icon: (
      <div className="w-12 h-12 rounded-2xl bg-[#5f259f] flex items-center justify-center shadow-md">
        <span className="text-white font-black text-2xl leading-none">पे</span>
      </div>
    ),
  },
  {
    id: "paytm",
    name: "Paytm",
    popular: false,
    icon: (
      <div className="w-12 h-12 rounded-2xl bg-white flex items-center justify-center border border-gray-200 shadow-md px-1">
        <span className="text-[#00b9f5] font-black text-xs leading-none">
          Pay<span className="text-[#002970]">tm</span>
        </span>
      </div>
    ),
  },
  {
    id: "gpay",
    name: "Google Pay",
    popular: false,
    icon: (
      <div className="w-12 h-12 rounded-2xl bg-white flex items-center justify-center border border-gray-200 shadow-md">
        <svg className="w-8 h-8" viewBox="0 0 24 24">
          <path fill="#4285F4" d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.66-5.17 3.66-9.17z" />
          <path fill="#34A853" d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.1-6.72-4.93H1.25v3.15C3.26 21.36 7.33 24 12 24z" />
          <path fill="#FBBC05" d="M5.28 14.27c-.25-.72-.38-1.49-.38-2.27s.13-1.55.38-2.27V6.58H1.25C.45 8.18 0 9.99 0 12s.45 3.82 1.25 5.42l4.03-3.15z" />
          <path fill="#EA4335" d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.33 0 3.26 2.64 1.25 6.58l4.03 3.15c.95-2.83 3.6-4.98 6.72-4.98z" />
        </svg>
      </div>
    ),
  },
  {
    id: "cred",
    name: "Cred",
    popular: false,
    icon: (
      <div className="w-12 h-12 rounded-2xl bg-[#0f1015] flex items-center justify-center border border-gray-700 shadow-md">
        <svg className="w-7 h-7 text-white" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
          <path strokeLinecap="round" strokeLinejoin="round" d="M9 12l2 2 4-4m5.618-4.016A11.955 11.955 0 0112 2.944a11.955 11.955 0 01-8.618 3.04A12.02 12.02 0 003 9c0 5.591 3.824 10.29 9 11.622 5.176-1.332 9-6.03 9-11.622 0-1.042-.133-2.052-.382-3.016z" />
        </svg>
      </div>
    ),
  },
  {
    id: "bhim",
    name: "BHIM",
    popular: false,
    icon: (
      <div className="w-12 h-12 rounded-2xl bg-white flex items-center justify-center border border-gray-200 shadow-md">
        <div className="w-8 h-8 flex flex-col items-center justify-center">
          <div className="w-6 h-1.5 bg-[#FF9933] rounded-t-sm"></div>
          <div className="w-6 h-1.5 bg-white border-y border-gray-200 flex items-center justify-center">
            <span className="text-[7px] font-bold text-[#000080]">BHIM</span>
          </div>
          <div className="w-6 h-1.5 bg-[#138808] rounded-b-sm"></div>
        </div>
      </div>
    ),
  },
  {
    id: "amazonpay",
    name: "Amazon Pay",
    popular: false,
    icon: (
      <div className="w-12 h-12 rounded-2xl bg-[#232f3e] flex items-center justify-center border border-gray-700 shadow-md">
        <span className="text-[#ff9900] font-black text-xs tracking-tight">
          amazon<span className="text-white text-[10px] block font-semibold -mt-1">pay</span>
        </span>
      </div>
    ),
  },
];

export default function LandingPage4() {
  useLayoutEffect(() => {
    const viewportMeta = document.querySelector('meta[name="viewport"]');
    const originalViewport = viewportMeta?.getAttribute("content") || "";
    const originalBodyMinWidth = document.body.style.minWidth;
    const originalBodyPaddingBottom = document.body.style.paddingBottom;
    const originalBodyBg = document.body.style.backgroundColor;
    const rootEl = document.getElementById("root");
    const originalRootPaddingBottom = rootEl ? rootEl.style.paddingBottom : "";

    if (viewportMeta) {
      viewportMeta.setAttribute("content", "width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no");
    }
    document.documentElement.classList.add("lp4-lock");
    document.body.classList.add("lp4-lock");
    document.body.style.minWidth = "0px";
    document.body.style.paddingBottom = "0px";
    document.body.style.backgroundColor = "#FFF6EA";
    if (rootEl) {
      rootEl.style.paddingBottom = "0px";
    }

    return () => {
      if (viewportMeta && originalViewport) {
        viewportMeta.setAttribute("content", originalViewport);
      }
      document.documentElement.classList.remove("lp4-lock");
      document.body.classList.remove("lp4-lock");
      document.body.style.minWidth = originalBodyMinWidth;
      document.body.style.paddingBottom = originalBodyPaddingBottom;
      document.body.style.backgroundColor = originalBodyBg;
      if (rootEl) {
        rootEl.style.paddingBottom = originalRootPaddingBottom;
      }
    };
  }, []);

  const navigate = useNavigate();
  const [searchParams] = useSearchParams();

  const baseParams = useGA4BaseParams("Landing Page 4");
  const { trackEvent } = useGA4Tracker(baseParams);
  const hasTrackedPaymentDoneRef = useRef(false);
  const trackedPaymentFailureRef = useRef("");
  const hasTrackedLandingViewRef = useRef(false);

  // Traffic: one LandingPageViewedWeb per arrival, with UTM / referrer source.
  // Returns from Cashfree (?subscription_id=...) are flagged so they can be
  // excluded when counting fresh visits.
  useEffect(() => {
    if (hasTrackedLandingViewRef.current) return;
    hasTrackedLandingViewRef.current = true;
    trackBackendEvent("LandingPageViewed", {
      screen: "LandingPage4",
      landingPage: "lp4",
      path: window.location.pathname,
      step: searchParams.get("step") || "landing",
      isPaymentReturn: Boolean(searchParams.get("subscription_id")),
      isLoggedIn: Boolean(getTokenFromLS()),
      ...getTrafficAttribution(),
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const lp4PaymentMeta = (transactionId) => ({
    productId: PRIMARY_GOLD_TRIAL_PLAN_ID,
    planId: PRIMARY_GOLD_TRIAL_PLAN_ID,
    transactionId: transactionId || localStorage.getItem("cashfreeSubscriptionId") || undefined,
    screen: "LandingPage4",
    landingPage: "lp4",
    ...getTrafficAttribution(),
  });

  const trackLp4PaymentSuccess = (transactionId) =>
    trackPaymentSuccess({
      ...lp4PaymentMeta(transactionId),
      amount: activePlanInfo.todayPrice,
      currency: "INR",
      recurringAmount: activePlanInfo.recurringPrice,
    });

  const trackLp4PaymentFailed = (reason, transactionId) => {
    const key = `${transactionId || ""}::${reason}`;
    if (trackedPaymentFailureRef.current === key) return;
    trackedPaymentFailureRef.current = key;
    trackPaymentFailed({ ...lp4PaymentMeta(transactionId), reason });
  };

  const [currentStep, setCurrentStep] = useState(() =>
    searchParams.get("step") === "payment" ? "payment_gateway" : "landing"
  );

  // Carousel state (continuously auto-rotates across all 3 images)
  const [activeSlide, setActiveSlide] = useState(0);
  const touchStartXRef = useRef(null);

  // Flow & Login state
  const [mobile, setMobile] = useState("");
  const [otp, setOtp] = useState(["", "", "", ""]);
  const [showOtpPopup, setShowOtpPopup] = useState(false);
  const [loginLoading, setLoginLoading] = useState(false);
  const [otpLoading, setOtpLoading] = useState(false);
  const [timeLeft, setTimeLeft] = useState(30);
  const [mobileError, setMobileError] = useState("");
  const [otpError, setOtpError] = useState("");
  const [shakeInput, setShakeInput] = useState(false);
  const [ripples, setRipples] = useState([]);

  // Locked to Rs 1 Gold Trial Plan
  const [selectedPlanId] = useState("quarterly");
  const [plans, setPlans] = useState(() => {
    try {
      const cached = localStorage.getItem("cached_subscription_plans");
      return cached ? JSON.parse(cached) : [];
    } catch (e) {
      return [];
    }
  });

  // Cashfree Payment & Intent state
  const [selectedUpiApp, setSelectedUpiApp] = useState(null);
  const [pendingUpiApp, setPendingUpiApp] = useState(null);
  const [paymentInitiating, setPaymentInitiating] = useState(false);
  const [currentAuthLink, setCurrentAuthLink] = useState("");
  const [showPaymentProcess, setShowPaymentProcess] = useState(false);
  const [countdown, setCountdown] = useState(COUNTDOWN_SECONDS);
  const [errorMessage, setErrorMessage] = useState("");

  // Post-payment celebration / app download popup
  const [paymentStatus, setPaymentStatus] = useState("");
  const [paymentStatusLoading, setPaymentStatusLoading] = useState(false);
  const [showDownloadPopup, setShowDownloadPopup] = useState(false);
  const [isGeneratingLink, setIsGeneratingLink] = useState(false);
  const [offerEndsAtMs, setOfferEndsAtMs] = useState(getOfferEndsAtMs);
  const [offerSecondsLeft, setOfferSecondsLeft] = useState(() => getRemainingSeconds(offerEndsAtMs));

  const cashfreeRef = useRef(null);
  const mobileInputRef = useRef(null);

  useEffect(() => {
    if (!offerEndsAtMs) return undefined;
    if (getRemainingSeconds(offerEndsAtMs) <= 0 && !canLoopPreviewTimer()) return undefined;

    const syncRemaining = () => {
      const remaining = getRemainingSeconds(offerEndsAtMs);
      if (remaining <= 0 && canLoopPreviewTimer()) {
        const nextDurationSeconds = getOfferDurationSeconds();
        const nextEndMs = Date.now() + nextDurationSeconds * 1000;
        try {
          localStorage.setItem(OFFER_TIMER_STORAGE_KEY, String(nextEndMs));
        } catch (e) { }
        setOfferEndsAtMs(nextEndMs);
        setOfferSecondsLeft(nextDurationSeconds);
        return;
      }
      setOfferSecondsLeft(remaining);
    };
    const timer = setInterval(syncRemaining, 1000);
    document.addEventListener("visibilitychange", syncRemaining);
    window.addEventListener("focus", syncRemaining);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", syncRemaining);
      window.removeEventListener("focus", syncRemaining);
    };
  }, [offerEndsAtMs]);

  const fetchPlans = async () => {
    try {
      const response = await subscriptionApis.getSubscriptionPlans();
      if (response?.plans && response.plans.length > 0) {
        const sorted = response.plans.sort((a, b) => b.price - a.price);
        setPlans(sorted);
        try {
          localStorage.setItem("cached_subscription_plans", JSON.stringify(sorted));
        } catch (e) { }
      }
    } catch (err) {
      console.error("[LandingPage4] Error fetching subscription plans:", err);
    }
  };

  useEffect(() => {
    fetchPlans();
  }, []);

  useEffect(() => {
    const initCashfree = async () => {
      try {
        const cfMode = process.env.REACT_APP_CASHFREE_MODE || "production";
        const cfInstance = await load({ mode: cfMode });
        if (cfInstance) {
          cashfreeRef.current = cfInstance;
        }
      } catch (err) {
        console.error("Cashfree SDK load error:", err);
      }
    };
    initCashfree();
  }, []);

  useEffect(() => {
    const saved = getMobileNoFromLS();
    if (saved) {
      setMobile(saved);
    }
  }, []);

  useEffect(() => {
    if (currentStep !== "landing") return undefined;
    const timer = setTimeout(() => {
      setActiveSlide((prev) => (prev + 1) % SHOWCASE_SLIDES.length);
    }, SLIDE_AUTOPLAY_MS);
    return () => clearTimeout(timer);
  }, [currentStep, activeSlide]);

  const handlePrevSlide = () => {
    setActiveSlide((prev) => (prev - 1 + SHOWCASE_SLIDES.length) % SHOWCASE_SLIDES.length);
  };

  const handleNextSlide = () => {
    setActiveSlide((prev) => (prev + 1) % SHOWCASE_SLIDES.length);
  };

  const handleTouchStart = (e) => {
    touchStartXRef.current = e.touches?.[0]?.clientX ?? null;
  };

  const handleTouchEnd = (e) => {
    if (touchStartXRef.current === null) return;
    const endX = e.changedTouches?.[0]?.clientX ?? touchStartXRef.current;
    const diff = touchStartXRef.current - endX;
    if (Math.abs(diff) > 36) {
      if (diff > 0) handleNextSlide();
      else handlePrevSlide();
    }
    touchStartXRef.current = null;
  };

  const handleCtaPointerDown = (e) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const size = Math.max(rect.width, rect.height);
    const id = Date.now() + Math.random();
    const ripple = {
      id,
      size,
      left: e.clientX - rect.left - size / 2,
      top: e.clientY - rect.top - size / 2,
    };
    setRipples((prev) => [...prev.slice(-2), ripple]);
    setTimeout(() => {
      setRipples((prev) => prev.filter((item) => item.id !== id));
    }, 520);
  };

  const getDynamicPlan = () => {
    const matchedBackend =
      plans.find((p) => (p._id || p.id) === PRIMARY_GOLD_TRIAL_PLAN_ID) ||
      plans.find((p) => (p._id || p.id) === LEGACY_GOLD_TRIAL_PLAN_ID) ||
      plans.find((p) => p.isTrial === true || p.isTrial === "true") ||
      plans.find((p) => p.name && /trial/i.test(p.name)) ||
      plans.find((p) => p.title && /trial/i.test(p.title)) ||
      {};

    const displayAmount = 1;
    const recurringPrice = Number(matchedBackend.recurringAmount ?? matchedBackend.price ?? 251);

    return {
      id: "quarterly",
      backendId: PRIMARY_GOLD_TRIAL_PLAN_ID,
      name: matchedBackend?.name || "Gold Trial (3 Months)",
      shortName: `₹${displayAmount} SPECIAL TRIAL`,
      todayPrice: displayAmount,
      recurringPrice,
    };
  };

  const activePlanInfo = getDynamicPlan();

  const checkStatusOnce = async (subId) => {
    const idToCheck = subId || localStorage.getItem("cashfreeSubscriptionId");
    if (!idToCheck) return null;

    try {
      const response = await paymentApis.getSubscriptionStatus(idToCheck);
      let status =
        response?.subscription?.status ||
        response?.subscription_status ||
        response?.status ||
        response?.data?.subscription?.status ||
        "";

      status = status.toUpperCase();
      if (status) {
        localStorage.setItem("cashfreeSubscriptionStatus", status);
        setPaymentStatus(status);
      }

      if (SUBSCRIPTION_SUCCESS_STATUSES.includes(status)) {
        setSubscriptionStatusInLS("true");
        if (!hasTrackedPaymentDoneRef.current) {
          hasTrackedPaymentDoneRef.current = true;
          trackEvent(GA4Events.landingpage4_payment_done, {
            plan_id: selectedPlanId,
            plan_name: activePlanInfo.shortName,
            price: activePlanInfo.todayPrice,
            recurring_price: activePlanInfo.recurringPrice,
            mobile_number: getMobileNoFromLS() || mobile,
          });
          trackCustomEvent(PIXEL_STANDARD_EVENTS.PURCHASE, {
            value: 1,
            currency: "INR",
            plan: activePlanInfo.shortName,
          });
          trackLp4PaymentSuccess(idToCheck);
        }
        setShowPaymentProcess(false);
        setShowDownloadPopup(true);
        setCurrentStep("landing");
        setPaymentStatusLoading(false);
        return status;
      }

      if (SUBSCRIPTION_FAILURE_STATUSES.includes(status)) {
        trackLp4PaymentFailed(status, idToCheck);
        setSubscriptionStatusInLS("false");
        setShowPaymentProcess(false);
        setShowDownloadPopup(false);
        setCurrentStep("payment_gateway");
        setErrorMessage("Mandate cancel ya fail ho gaya. Kripya punah prayas karein.");
        setPaymentStatusLoading(false);
        return status;
      }

      try {
        const profile = await profileApis.getProfile();
        if (profile?.hasActivePlan) {
          setSubscriptionStatusInLS("true");
          localStorage.setItem("cashfreeSubscriptionStatus", "ACTIVE");
          setPaymentStatus("ACTIVE");
          if (!hasTrackedPaymentDoneRef.current) {
            hasTrackedPaymentDoneRef.current = true;
            trackEvent(GA4Events.landingpage4_payment_done, {
              plan_id: selectedPlanId,
              plan_name: activePlanInfo.shortName,
              price: activePlanInfo.todayPrice,
              recurring_price: activePlanInfo.recurringPrice,
              mobile_number: getMobileNoFromLS() || mobile,
            });
            trackCustomEvent(PIXEL_STANDARD_EVENTS.PURCHASE, {
              value: 1,
              currency: "INR",
              plan: activePlanInfo.shortName,
            });
            trackLp4PaymentSuccess(idToCheck);
          }
          setShowPaymentProcess(false);
          setShowDownloadPopup(true);
          setCurrentStep("landing");
          setPaymentStatusLoading(false);
          return "ACTIVE";
        }
      } catch (profErr) {
        console.warn("[LandingPage4] Profile check fallback error:", profErr?.message);
      }
    } catch (e) {
      console.warn("[LandingPage4] Status check failed:", e);
    }
    setPaymentStatusLoading(false);
    return null;
  };

  const pollSubscriptionStatus = async (subId) => {
    setPaymentStatusLoading(true);
    for (let i = 0; i < 15; i++) {
      await delay(2500);
      const st = await checkStatusOnce(subId);
      if (SUBSCRIPTION_SUCCESS_STATUSES.includes(st) || SUBSCRIPTION_FAILURE_STATUSES.includes(st)) {
        setPaymentStatusLoading(false);
        return;
      }
    }
    setPaymentStatusLoading(false);
  };

  useEffect(() => {
    const subscriptionId = searchParams.get("subscription_id");
    if (subscriptionId) {
      localStorage.setItem("cashfreeSubscriptionId", subscriptionId);
      checkStatusOnce(subscriptionId);
      pollSubscriptionStatus(subscriptionId);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams]);

  useEffect(() => {
    let returnDebounce = false;

    const handleTabReturn = async () => {
      if (document.visibilityState === "visible") {
        const storedSubId = localStorage.getItem("cashfreeSubscriptionId");
        if (storedSubId && (showPaymentProcess || currentStep === "payment_gateway")) {
          if (returnDebounce) return;
          returnDebounce = true;

          try {
            setShowPaymentProcess(false);
            const finalStatus = await checkStatusOnce(storedSubId);

            if (SUBSCRIPTION_SUCCESS_STATUSES.includes(finalStatus)) {
              setShowDownloadPopup(true);
              setCurrentStep("landing");
            } else {
              setShowDownloadPopup(false);
              setCurrentStep("payment_gateway");
              if (SUBSCRIPTION_FAILURE_STATUSES.includes(finalStatus)) {
                setErrorMessage("Mandate authorize nahi hua ya cancel kar diya gaya. Kripya punah prayas karein.");
              }
            }
          } catch (e) {
            console.error("[LandingPage4 AutoPay] Status check error:", e);
          } finally {
            setTimeout(() => {
              returnDebounce = false;
            }, 1500);
          }
        }
      }
    };

    document.addEventListener("visibilitychange", handleTabReturn);
    window.addEventListener("focus", handleTabReturn);
    return () => {
      document.removeEventListener("visibilitychange", handleTabReturn);
      window.removeEventListener("focus", handleTabReturn);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showPaymentProcess, currentStep]);

  useEffect(() => {
    let timer;
    if (showPaymentProcess && countdown > 0) {
      timer = setInterval(() => {
        setCountdown((prev) => (prev > 0 ? prev - 1 : 0));
      }, 1000);
    }
    return () => clearInterval(timer);
  }, [showPaymentProcess, countdown]);

  useEffect(() => {
    let interval;
    if (showOtpPopup && timeLeft > 0) {
      interval = setInterval(() => setTimeLeft((t) => t - 1), 1000);
    }
    return () => clearInterval(interval);
  }, [showOtpPopup, timeLeft]);

  const triggerInputAttention = () => {
    mobileInputRef.current?.focus();
    setShakeInput(false);
    requestAnimationFrame(() => {
      setShakeInput(true);
    });
    setTimeout(() => setShakeInput(false), 450);
  };

  // Step 1: Submit Mobile Number -> triggers OTP
  const handleLandingSubmit = async (e) => {
    if (e && e.preventDefault) e.preventDefault();
    setMobileError("");

    if (getIsLoggedIn() && getTokenFromLS()) {
      const savedPhone = (getMobileNoFromLS() || mobile || "").replace(/\D/g, "");
      trackEvent(GA4Events.landingpage4_number_input, {
        mobile_number: savedPhone,
        plan_id: selectedPlanId,
        price: activePlanInfo.todayPrice,
      });
      setCurrentStep("payment_gateway");
      window.scrollTo({ top: 0, behavior: "smooth" });
      return;
    }

    const cleanMobile = (mobile || getMobileNoFromLS() || "").replace(/\D/g, "");
    if (cleanMobile.length !== 10) {
      setMobileError("Kripya apna 10-digit ka sahi mobile number dalein");
      triggerInputAttention();
      return;
    }

    setMobileNoInLS(cleanMobile);
    setMobile(cleanMobile);

    trackEvent(GA4Events.landingpage4_number_input, {
      mobile_number: cleanMobile,
      plan_id: selectedPlanId,
      price: activePlanInfo.todayPrice,
    });

    setLoginLoading(true);
    try {
      const response = await loginApis.generateOtp(cleanMobile, getOrCreateDeviceId(), getUserIdFromLS());
      if (response?.userId) setUserIdInLS(response.userId);

      if (response?.success) {
        setOtpError("");
        setShowOtpPopup(true);
        setTimeLeft(30);
        setOtp(["", "", "", ""]);
      } else {
        trackLoginFailed("india", response?.message || "send_otp_failed", "send_otp", { screen: "LandingPage4" });
        setMobileError(response?.message || "OTP bhejne me problem aayi, kripya dobara try karein");
      }
    } catch (err) {
      console.error("Error generating OTP:", err);
      trackLoginFailed("india", err?.response?.data?.message || err?.message || "network_error", "send_otp", { screen: "LandingPage4" });
      setMobileError("OTP bhejne me problem aayi, kripya dobara try karein");
    } finally {
      setLoginLoading(false);
    }
  };

  const handleOtpPaste = (e) => {
    e.preventDefault();
    const pasted = e.clipboardData.getData("text").replace(/\D/g, "").slice(0, 4);
    if (!pasted) return;
    const newOtp = ["", "", "", ""];
    pasted.split("").forEach((ch, i) => {
      newOtp[i] = ch;
    });
    setOtp(newOtp);
    setOtpError("");
    const nextIdx = Math.min(pasted.length, 3);
    document.getElementById(`landing4-otp-${nextIdx}`)?.focus();
    if (pasted.length === 4) {
      handleOtpVerify(pasted);
    }
  };

  const handleOtpChange = (e, index) => {
    const val = e.target.value.replace(/\D/g, "");
    setOtpError("");
    if (!val) {
      const newOtp = [...otp];
      newOtp[index] = "";
      setOtp(newOtp);
      return;
    }

    if (val.length > 1) {
      const digits = val.slice(0, 4).split("");
      const newOtp = [...otp];
      digits.forEach((d, i) => {
        if (index + i < 4) newOtp[index + i] = d;
      });
      setOtp(newOtp);
      const nextIdx = Math.min(index + digits.length, 3);
      document.getElementById(`landing4-otp-${nextIdx}`)?.focus();
      if (newOtp.every((d) => d !== "")) {
        handleOtpVerify(newOtp.join(""));
      }
      return;
    }

    const newOtp = [...otp];
    newOtp[index] = val;
    setOtp(newOtp);

    if (index < 3) {
      document.getElementById(`landing4-otp-${index + 1}`)?.focus();
    }

    if (newOtp.every((d) => d !== "")) {
      handleOtpVerify(newOtp.join(""));
    }
  };

  const handleOtpKeyDown = (e, index) => {
    if (e.key === "Backspace" && !otp[index] && index > 0) {
      document.getElementById(`landing4-otp-${index - 1}`)?.focus();
    }
  };

  const handleOtpVerify = async (explicitOtp) => {
    const otpCode = typeof explicitOtp === "string" ? explicitOtp : otp.join("");
    if (otpCode.length !== 4) {
      setOtpError("Kripya 4-digit ka valid OTP enter karein");
      return;
    }

    setOtpLoading(true);
    setOtpError("");
    try {
      const cleanMobile = getMobileNoFromLS() || mobile;
      const data = await loginApis.verifyOtp({ mobile: cleanMobile, otp: otpCode });

      if (data?.token) {
        setTokenInLS(data.token);
        setIsLoggedIn();
        if (data?.userId || data?.user?._id) setUserIdInLS(data.userId || data.user._id);
        trackLoginSuccess("india", { screen: "LandingPage4", landingPage: "lp4" });

        trackEvent(GA4Events.landingpage4_otp_verification, {
          mobile_number: cleanMobile,
          user_id: data?.userId || data?.user?._id || getUserIdFromLS(),
          status: "success",
          plan_id: selectedPlanId,
          plan_name: activePlanInfo.shortName || activePlanInfo.name,
        });

        fetchPlans();
        setShowOtpPopup(false);
        setOtp(["", "", "", ""]);
        setCurrentStep("payment_gateway");
        window.scrollTo({ top: 0, behavior: "smooth" });

        if (pendingUpiApp) {
          const appToTrigger = pendingUpiApp;
          setPendingUpiApp(null);
          setTimeout(() => {
            handleUpiAppSelect(appToTrigger);
          }, 600);
        }
      } else {
        trackLoginFailed("india", data?.message || "otp_verify_failed", "verify_otp", { screen: "LandingPage4" });
        setOtpError(data?.message || "OTP verify nahi ho saka, kripya dobara try karein");
      }
    } catch (err) {
      console.error("Error verifying OTP:", err);
      trackLoginFailed("india", err?.response?.data?.message || err?.message || "invalid_otp", "verify_otp", { screen: "LandingPage4" });
      setOtpError(err?.response?.data?.message || "Invalid OTP, kripya dobara try karein");
    } finally {
      setOtpLoading(false);
    }
  };

  const handleResendOtp = async () => {
    if (timeLeft > 0) return;
    const cleanMobile = getMobileNoFromLS() || mobile;
    try {
      setOtpError("");
      await loginApis.generateOtp(cleanMobile, getOrCreateDeviceId(), getUserIdFromLS());
      setTimeLeft(30);
    } catch (e) {
      console.error("Error resending OTP:", e);
      setOtpError("OTP dobara bhejne me samasya aayi");
    }
  };

  // Step 2: Handle UPI App Tap
  const handleUpiAppSelect = async (app) => {
    trackEvent(GA4Events.landingpage4_upi_choosed, {
      upi_app: app.name,
      upi_app_id: app.id,
      plan_id: selectedPlanId,
      price: activePlanInfo.todayPrice,
      recurring_price: activePlanInfo.recurringPrice,
      mobile_number: getMobileNoFromLS() || mobile,
    });

    const token = getTokenFromLS();
    if (!token) {
      setPendingUpiApp(app);
      const savedMobile = (getMobileNoFromLS() || mobile || "").replace(/\D/g, "");
      if (savedMobile.length !== 10) {
        setCurrentStep("landing");
        setMobileError("Kripya pehle apna 10-digit mobile number enter karein");
        return;
      }
      setLoginLoading(true);
      try {
        const res = await loginApis.generateOtp(savedMobile, getOrCreateDeviceId(), getUserIdFromLS());
        if (res?.userId) setUserIdInLS(res.userId);
        setShowOtpPopup(true);
        setTimeLeft(30);
      } catch (e) {
        console.error("OTP send failed:", e);
      } finally {
        setLoginLoading(false);
      }
      return;
    }

    setSelectedUpiApp(app);
    setShowPaymentProcess(true);
    setCountdown(COUNTDOWN_SECONDS);
    setPaymentInitiating(true);
    setErrorMessage("");
    setCurrentAuthLink("");

    try {
      trackCustomEvent(PIXEL_STANDARD_EVENTS.PAYMENT_INITIATED, {
        upiApp: app.name,
        plan: activePlanInfo.shortName,
        price: activePlanInfo.todayPrice,
      });

      let billingProfile = { name: "Bhakti Bhav Devotee", phone: mobile, email: "" };
      let userPhone = mobile || getMobileNoFromLS() || "";

      try {
        const profile = await profileApis.getProfile();
        if (profile) {
          billingProfile.name = profile.name || "Bhakti Bhav Devotee";
          billingProfile.phone = profile.mobile || userPhone;
          billingProfile.email = profile.email || `${billingProfile.phone}@bhaktibhav.app`;
        }
      } catch (e) { }

      const planId = PRIMARY_GOLD_TRIAL_PLAN_ID;
      const safeOrigin = window.location.origin.startsWith("https://")
        ? window.location.origin
        : "https://bhaktibhav.app";
      const frontendReturnUrl = `${safeOrigin}/landing-page4?subscription_id={subscription_id}`;
      const cashfreeReturnUrl = buildCashfreeReturnUrl(frontendReturnUrl);

      const appKey = APP_KEY_MAP[app.id.toLowerCase()] || app.id.toUpperCase();
      const cleanPhone = (billingProfile.phone || userPhone || "").replace(/\D/g, "").slice(-10);

      const payIntentPayload = {
        planId,
        isTrialOffer: true,
        isTrial: true,
        trialDays: 30,
        authorizationAmount: 1,
        amount: 1,
        firstChargeAmount: 1,
        upiApp: appKey,
        name: billingProfile.name || "Bhakti Bhav Devotee",
        phone: cleanPhone,
        email: billingProfile.email || `${cleanPhone}@bhaktibhav.app`,
        returnUrl: cashfreeReturnUrl,
        return_url: cashfreeReturnUrl,
        frontendReturnUrl,
        couponCode: "",
        source: "web",
      };

      const res = await paymentApis.subscriptionPayIntent(payIntentPayload);

      if (res?.success && res?.data) {
        const intentData = res.data;
        const subId = intentData.subscriptionId || intentData.subscription_id || "";
        if (subId) {
          localStorage.setItem("cashfreeSubscriptionId", subId);
          localStorage.setItem("cashfreeSubscriptionStatus", "PENDING");
        }

        const isNativeUpiLink = (url) => {
          if (!url || typeof url !== "string") return false;
          const u = url.trim().toLowerCase();
          return (
            u.startsWith("upi://") ||
            u.startsWith("intent://") ||
            u.startsWith("gpay://") ||
            u.startsWith("phonepe://") ||
            u.startsWith("paytmmp://") ||
            u.startsWith("bhim://") ||
            u.startsWith("credpay://") ||
            u.startsWith("cred://") ||
            u.startsWith("tez://")
          );
        };

        const ANDROID_PACKAGES = {
          gpay: "com.google.android.apps.nbu.paisa.user",
          phonepe: "com.phonepe.app",
          paytm: "net.one97.paytm",
          bhim: "in.org.npci.upiapp",
          cred: "com.dreamplug.androidapp",
        };

        const isIOS = /iPhone|iPad|iPod/i.test(navigator.userAgent);

        const buildAppSpecificScheme = (rawUrl, appId) => {
          if (!rawUrl || typeof rawUrl !== "string") return "";
          const cleanUrl = rawUrl.trim();
          const query = cleanUrl.replace(/^[^?]*\??/i, "").replace(/#Intent.*$/i, "");
          if (!query) return "";
          const id = (appId || "").toLowerCase();

          if (id === "gpay") {
            return isIOS ? `gpay://upi/mandate?${query}` : `tez://upi/mandate?${query}`;
          }
          if (id === "phonepe") {
            return `phonepe://mandate?${query}`;
          }
          if (id === "paytm") {
            return `paytmmp://upi/mandate?${query}`;
          }
          if (id === "bhim") {
            return `bhim://mandate?${query}`;
          }
          if (id === "cred") {
            return `credpay://mandate?${query}`;
          }
          return "";
        };

        const buildAndroidPackageIntent = (upiUrl, appId) => {
          if (!upiUrl || typeof upiUrl !== "string") return "";
          const trimmed = upiUrl.trim();
          const query = trimmed.replace(/^[^?]*\??/i, "").replace(/#Intent.*$/i, "");
          const host = trimmed.match(/^(?:upi|intent):\/\/([^/?]+)/i)?.[1] || "mandate";
          const pkg = ANDROID_PACKAGES[(appId || "").toLowerCase()];
          if (pkg) {
            return `intent://${host}?${query}#Intent;scheme=upi;action=android.intent.action.VIEW;package=${pkg};end;`;
          }
          return trimmed;
        };

        const extractDeepLink = (linksObj, key) => {
          if (!linksObj || typeof linksObj !== "object") return "";
          if (linksObj[key]) return linksObj[key];
          const target = (key || "").toLowerCase().replace(/[^a-z0-9]/g, "");
          for (const [k, v] of Object.entries(linksObj)) {
            if (typeof v === "string" && v) {
              const cleanK = k.toLowerCase().replace(/[^a-z0-9]/g, "");
              if (cleanK === target || cleanK.includes(target) || target.includes(cleanK)) {
                return v;
              }
            }
          }
          return "";
        };

        const androidLinks =
          intentData.androidAuthAppLinks ||
          intentData.data?.payload?.upiIntentData?.androidAuthAppLinks ||
          intentData.payload?.upiIntentData?.androidAuthAppLinks ||
          {};
        const iosLinks =
          intentData.iosAuthAppLinks ||
          intentData.data?.payload?.upiIntentData?.iosAuthAppLinks ||
          intentData.payload?.upiIntentData?.iosAuthAppLinks ||
          {};

        const platformLinks = isIOS ? iosLinks : androidLinks;
        const fallbackPlatformLinks = isIOS ? androidLinks : iosLinks;

        let candidateLink =
          extractDeepLink(platformLinks, appKey) ||
          extractDeepLink(fallbackPlatformLinks, appKey) ||
          "";

        if (!candidateLink) {
          candidateLink =
            extractDeepLink(platformLinks, "DEFAULT") ||
            extractDeepLink(platformLinks, "default") ||
            extractDeepLink(fallbackPlatformLinks, "DEFAULT") ||
            "";
        }

        const rawMandateLink =
          intentData.intentLink ||
          intentData.qrData ||
          intentData.data?.payload?.qrData ||
          intentData.payload?.qrData ||
          intentData._debug_rawCashfreeResponse?.data?.payload?.qrData ||
          "";
        if (!candidateLink && isNativeUpiLink(rawMandateLink)) {
          candidateLink = rawMandateLink;
        }

        const universalMandate =
          androidLinks["DEFAULT"] ||
          androidLinks["default"] ||
          iosLinks["DEFAULT"] ||
          (rawMandateLink && rawMandateLink.startsWith("upi://") ? rawMandateLink : "") ||
          "";

        const appScheme = buildAppSpecificScheme(rawMandateLink || universalMandate || candidateLink, app.id);
        const packageIntent = !isIOS
          ? buildAndroidPackageIntent(rawMandateLink || universalMandate || candidateLink, app.id)
          : "";

        const directLink =
          appScheme ||
          (isNativeUpiLink(packageIntent) ? packageIntent : "") ||
          (isNativeUpiLink(candidateLink) ? candidateLink : "") ||
          (isNativeUpiLink(universalMandate) ? universalMandate : "");

        if (directLink) {
          setCurrentAuthLink(directLink);
          setPaymentInitiating(false);

          try {
            const hiddenA = document.createElement("a");
            hiddenA.href = directLink;
            hiddenA.rel = "noopener noreferrer";
            document.body.appendChild(hiddenA);
            hiddenA.click();
            document.body.removeChild(hiddenA);
          } catch (e) { }

          try {
            window.location.href = directLink;
          } catch (e) { }
          return;
        }

        const subSessionId = intentData.subscriptionSessionId;
        if (subSessionId) {
          localStorage.setItem("cashfreeSubscriptionSessionId", subSessionId);
          if (!cashfreeRef.current) {
            try {
              const cfMode = process.env.REACT_APP_CASHFREE_MODE || "production";
              cashfreeRef.current = await load({ mode: cfMode });
            } catch (loadErr) {
              console.error("Cashfree SDK on-demand load failed:", loadErr);
            }
          }

          if (cashfreeRef.current) {
            const isMobile = /Android|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent);
            const checkoutResult = await cashfreeRef.current.subscriptionsCheckout({
              subsSessionId: subSessionId,
              redirectTarget: isMobile ? "_self" : "_modal",
            });
            if (checkoutResult?.error) {
              trackLp4PaymentFailed(checkoutResult.error?.message || "checkout_cancelled", subSessionId);
              setErrorMessage(checkoutResult.error?.message || "Mandate authorization cancelled");
              setShowPaymentProcess(false);
              setCurrentStep("payment_gateway");
            }
            return;
          }
        }

        trackLp4PaymentFailed(intentData.error || "no_payment_link");
        setErrorMessage(intentData.error || "Payment link prapt nahi hua. Kripya punah koshish karein.");
        setShowPaymentProcess(false);
      } else {
        trackLp4PaymentFailed(res?.message || "pay_intent_failed");
        setErrorMessage(res?.message || "Payment link prapt nahi hua. Kripya punah koshish karein.");
        setShowPaymentProcess(false);
      }
    } catch (err) {
      console.error("UPI select error:", err);
      trackLp4PaymentFailed(err?.message || "payment_initiation_error");
      setErrorMessage("Payment initiate karne me samasya aayi. Kripya dobara try karein.");
      setShowPaymentProcess(false);
    } finally {
      setPaymentInitiating(false);
    }
  };

  const handleDownloadApp = async () => {
    setIsGeneratingLink(true);
    const userJwtToken = getTokenFromLS();
    if (userJwtToken) {
      try {
        const token = await createWebLoginToken(userJwtToken);
        const link = `${APPSFLYER_URL}?pid=User_invite&af_click_lookback=30d&c=web_login&deep_link_value=auto_login&deep_link_sub1=${encodeURIComponent(token)}`;
        window.location.href = link;
        return;
      } catch (err) {
        console.error("LandingPage4: Error generating web-login-token:", err);
      } finally {
        setIsGeneratingLink(false);
      }
    }
    window.location.href = `${APPSFLYER_URL}?pid=User_invite&c=web_landing`;
  };

  const formatCountdown = (seconds) => {
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return `${String(mins).padStart(2, "0")} : ${String(secs).padStart(2, "0")}`;
  };

  const isSubscriptionConfirmed = SUBSCRIPTION_SUCCESS_STATUSES.includes(paymentStatus);
  const isSubscriptionFailed = SUBSCRIPTION_FAILURE_STATUSES.includes(paymentStatus);
  const isLoggedInUser = Boolean(getIsLoggedIn() && getTokenFromLS());

  return (
    <div
      className="lp4-viewport bg-gradient-to-br from-[#FDECD4] via-[#FFF7EB] to-[#FADFC0] flex justify-center overflow-hidden text-gray-800"
      style={{ fontFamily: "system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Noto Sans Devanagari', Arial, sans-serif" }}
    >
      <Helmet>
        <title>Bhakti Bhav VIP — ₹1 for 30 Days Trial | Panchang, Vrat Katha, Jaap Mala</title>
        <meta
          name="description"
          content="Daily Panchang, Rashifal, 500+ Vrat Katha and 108 Jaap Mala — start your 30-day Bhakti Bhav VIP trial for just ₹1 today."
        />
      </Helmet>

      <style>{`
        html.lp4-lock,
        body.lp4-lock {
          margin: 0 !important;
          padding: 0 !important;
          width: 100% !important;
          max-width: 100% !important;
          height: 100% !important;
          overflow: hidden !important;
          overscroll-behavior: none !important;
          touch-action: manipulation;
        }
        body.lp4-lock::before {
          display: none !important;
        }
        body.lp4-lock #root {
          margin: 0 !important;
          padding: 0 !important;
          width: 100% !important;
          max-width: 100% !important;
          height: 100% !important;
          overflow: hidden !important;
          overscroll-behavior: none !important;
        }
        .lp4-viewport {
          position: fixed;
          inset: 0;
          width: 100%;
          max-width: 100%;
          height: 100%;
          overflow: hidden;
          overscroll-behavior: none;
          touch-action: manipulation;
        }
        .lp4-shell {
          width: 100%;
          max-width: 430px;
          height: 100%;
          max-height: 100%;
          overflow: hidden;
          overscroll-behavior: none;
          background: linear-gradient(180deg, #FFFBF5 0%, #FFF4E4 55%, #FFF8F0 100%);
          box-shadow: 0 12px 65px rgba(154, 40, 61, 0.16), 0 0 1px rgba(217, 119, 6, 0.25);
        }
        @keyframes lp4BadgePulse {
          0%, 100% { box-shadow: 0 3px 12px rgba(225, 29, 72, 0.35); transform: scale(1); }
          50% { box-shadow: 0 4px 18px rgba(225, 29, 72, 0.55); transform: scale(1.04); }
        }
        .lp4-save-badge {
          animation: lp4BadgePulse 2.8s ease-in-out infinite;
        }
        @keyframes lp4Shake {
          0%, 100% { transform: translateX(0); }
          20% { transform: translateX(-7px); }
          40% { transform: translateX(7px); }
          60% { transform: translateX(-4px); }
          80% { transform: translateX(4px); }
        }
        .lp4-shake {
          animation: lp4Shake 0.4s ease;
        }
        @keyframes lp4CtaShimmer {
          0% { transform: translateX(-140%) skewX(-18deg); }
          100% { transform: translateX(250%) skewX(-18deg); }
        }
        .lp4-cta-btn {
          position: relative;
          overflow: hidden;
        }
        .lp4-cta-btn::after {
          content: "";
          position: absolute;
          top: 0;
          left: 0;
          width: 42%;
          height: 100%;
          background: linear-gradient(90deg, rgba(255,255,255,0) 0%, rgba(255,255,255,0.34) 50%, rgba(255,255,255,0) 100%);
          animation: lp4CtaShimmer 2.8s infinite ease-in-out;
          pointer-events: none;
        }
        @keyframes lp4Ripple {
          to { transform: scale(4); opacity: 0; }
        }
        .lp4-ripple {
          position: absolute;
          border-radius: 50%;
          background: rgba(255, 255, 255, 0.35);
          transform: scale(0);
          animation: lp4Ripple 0.5s linear;
          pointer-events: none;
        }
        .lp4-slide-box {
          height: 100%;
          max-height: 413px;
          width: auto;
          max-width: min(372px, 100%);
          aspect-ratio: 9 / 10;
          touch-action: none;
        }
      `}</style>

      {/* =========================================================================
          STEP 2: BHAKTI BHAV THEMED PAYMENT GATEWAY SCREEN (430px Mobile Shell)
         ========================================================================= */}
      {currentStep === "payment_gateway" && (
        <div className="lp4-shell relative flex flex-col overflow-hidden bg-[#FFF8F0] text-gray-800">
          <div className="relative z-10 flex items-center justify-between px-4 pt-4 pb-2">
            <button
              type="button"
              onClick={() => setCurrentStep("landing")}
              className="w-10 h-10 rounded-full bg-white border border-orange-200 flex items-center justify-center text-gray-600 hover:text-[#9A283D] active:scale-95 shadow-sm transition cursor-pointer"
              aria-label="Back"
            >
              <ChevronLeft className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-1.5">
              <span className="text-xl">🪔</span>
              <span className="text-lg font-black text-transparent bg-clip-text bg-gradient-to-r from-[#9A283D] to-[#e64a66]">
                Bhakti Bhav
              </span>
            </div>
            <div className="w-10" />
          </div>

          <div className="relative z-10 flex-1 overflow-y-auto overscroll-contain px-4 pb-5">
            {/* Compact light order summary (keeps visual focus on UPI apps) */}
            <div className="bg-white/90 border border-orange-200/80 rounded-2xl px-4 py-2.5 mb-4 shadow-sm flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-[12.5px] font-bold text-gray-800 leading-tight">
                  30 Days VIP Trial
                </p>
                <p className="text-[10.5px] font-normal text-gray-500 mt-0.5 leading-tight">
                  then ₹{activePlanInfo.recurringPrice} / 3 months · cancel anytime
                </p>
              </div>
              <div className="shrink-0 text-right">
                <span className="text-2xl font-black text-[#C8102E] leading-none tracking-tight">
                  ₹1
                </span>
                <span className="block text-[9.5px] font-semibold text-gray-500 leading-tight mt-0.5">
                  Pay today
                </span>
              </div>
            </div>

            {errorMessage && (
              <div className="mb-3 p-3 rounded-2xl bg-red-50 border border-red-200 text-red-700 text-xs font-bold text-center">
                {errorMessage}
              </div>
            )}

            {/* Primary Focus Card: UPI Apps */}
            <div className="bg-white rounded-3xl border-2 border-amber-300/85 p-4 shadow-[0_12px_32px_rgba(154,40,61,0.10)] mb-4">
              <div className="text-center mb-4">
                <h2 className="text-[15px] font-black text-gray-900 tracking-tight">
                  UPI Se Mandate Approve Karein
                </h2>
                <p className="text-[11px] font-medium text-gray-500 mt-0.5">
                  Apna UPI app chunein aur ₹1 mandate confirm karein
                </p>
              </div>

              <div className="grid grid-cols-3 gap-3 mb-3">
                {UPI_APPS.slice(0, 3).map((app) => (
                  <button
                    key={app.id}
                    type="button"
                    onClick={() => handleUpiAppSelect(app)}
                    className={`relative flex flex-col items-center justify-center gap-2 bg-[#FFFBF6] hover:bg-white rounded-2xl border-2 py-4 px-2 cursor-pointer transition-all duration-150 active:scale-95 ${app.popular
                        ? "border-emerald-500 ring-2 ring-emerald-400/30 shadow-md shadow-emerald-100"
                        : "border-orange-200/80 hover:border-[#9A283D]/60 shadow-sm"
                      }`}
                  >
                    {app.popular && (
                      <span className="absolute -top-2.5 left-1/2 -translate-x-1/2 bg-emerald-500 text-white text-[8px] font-black uppercase tracking-wider px-2 py-0.5 rounded-full whitespace-nowrap shadow">
                        POPULAR
                      </span>
                    )}
                    <div className="mt-1">{app.icon}</div>
                    <span className="text-[11.5px] font-extrabold text-gray-800 text-center leading-tight">{app.name}</span>
                  </button>
                ))}
              </div>

              <div className="grid grid-cols-2 gap-3 max-w-[14.5rem] mx-auto mb-3">
                {UPI_APPS.slice(3, 5).map((app) => (
                  <button
                    key={app.id}
                    type="button"
                    onClick={() => handleUpiAppSelect(app)}
                    className="flex flex-col items-center justify-center gap-2 bg-[#FFFBF6] hover:bg-white rounded-2xl border-2 border-orange-200/80 hover:border-[#9A283D]/60 py-4 px-2 cursor-pointer transition-all duration-150 active:scale-95 shadow-sm"
                  >
                    <div>{app.icon}</div>
                    <span className="text-[11.5px] font-extrabold text-gray-800 text-center">{app.name}</span>
                  </button>
                ))}
              </div>

              {UPI_APPS[5] && (
                <div className="text-center pt-1">
                  <button
                    type="button"
                    onClick={() => handleUpiAppSelect(UPI_APPS[5])}
                    className="text-[11.5px] font-bold text-[#9A283D] hover:underline transition cursor-pointer"
                  >
                    + Amazon Pay ya koi aur app →
                  </button>
                </div>
              )}
            </div>

            <div className="bg-white border border-orange-100 rounded-2xl p-3 mb-4 flex items-center justify-between gap-2 shadow-sm text-center">
              {[
                { icon: "📲", label: "UPI Khulega" },
                { icon: "₹1", label: "Approve Karein" },
                { icon: "🪔", label: "VIP Shuru!" },
              ].map((step, i) => (
                <div key={i} className="flex-1 flex flex-col items-center gap-1">
                  <span className="w-8 h-8 rounded-full bg-orange-50 flex items-center justify-center text-xs font-black text-[#9A283D]">
                    {step.icon}
                  </span>
                  <span className="text-[11px] font-bold text-gray-700">{step.label}</span>
                </div>
              ))}
            </div>

            <div className="text-center">
              <div className="inline-flex items-center gap-1.5 text-[11px] text-emerald-700 font-bold bg-emerald-50 px-4 py-1.5 rounded-full border border-emerald-200 shadow-sm mb-1.5">
                <ShieldCheck className="w-4 h-4 text-emerald-600" />
                256-bit Secure · NPCI Verified UPI AutoPay
              </div>
              <p className="text-[10px] text-gray-400 font-medium">
                First 30 days ₹1 · Then ₹{activePlanInfo.recurringPrice} / 3 months · Cancel anytime
              </p>
            </div>
          </div>
        </div>
      )}

      {/* =========================================================================
          STEP 1: ZERO-SCROLL LIGHT HINGLISH LANDING PAGE 4 (CTA-FOCUSED)
         ========================================================================= */}
      {currentStep === "landing" && (
        <div className="lp4-shell relative flex flex-col">
          {/* 1. Slim Brand & Trial Header */}
          <header className="shrink-0 w-full bg-gradient-to-r from-[#8B1E32] via-[#9A283D] to-[#7A182B] border-b border-amber-300/50 px-4 py-2 flex items-center justify-between">
            <div className="flex items-center gap-1.5">
              <span className="text-base leading-none">🪔</span>
              <span className="text-sm font-black text-white tracking-wide">Bhakti Bhav</span>
            </div>
            <span className="text-[10.5px] font-extrabold text-amber-200 bg-black/25 border border-amber-300/30 px-2.5 py-0.5 rounded-full">
              30 Days VIP · ₹1 Trial
            </span>
          </header>

          {/* 2. Clean 3-Image Auto-Rotating Showcase + Tabs */}
          <div className="flex-1 min-h-0 w-full flex flex-col items-center justify-center gap-2 overflow-hidden bg-gradient-to-b from-[#FFFBF4] to-[#FFF4E3] px-3 py-1.5">
            <div className="flex-1 min-h-0 w-full flex items-center justify-center overflow-hidden">
              <div
                className="lp4-slide-box relative rounded-2xl overflow-hidden border-2 border-amber-300/90 shadow-[0_10px_28px_rgba(154,40,61,0.14)] bg-[#FDF2E3]"
                onTouchStart={handleTouchStart}
                onTouchEnd={handleTouchEnd}
              >
                {SHOWCASE_SLIDES.map((slide, idx) => (
                  <img
                    key={slide.id}
                    src={slide.image}
                    alt={slide.alt}
                    className={`absolute inset-0 w-full h-full object-cover transition-all duration-700 ease-out ${idx === activeSlide
                        ? "opacity-100 scale-100 z-10"
                        : "opacity-0 scale-[1.03] z-0 pointer-events-none"
                      }`}
                  />
                ))}

                <button
                  type="button"
                  onClick={handlePrevSlide}
                  aria-label="Previous slide"
                  className="absolute left-1.5 top-1/2 -translate-y-1/2 z-30 w-7 h-7 rounded-full bg-white/85 hover:bg-white backdrop-blur-sm border border-orange-200 text-[#9A283D] flex items-center justify-center shadow-sm transition active:scale-90 cursor-pointer"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={handleNextSlide}
                  aria-label="Next slide"
                  className="absolute right-1.5 top-1/2 -translate-y-1/2 z-30 w-7 h-7 rounded-full bg-white/85 hover:bg-white backdrop-blur-sm border border-orange-200 text-[#9A283D] flex items-center justify-center shadow-sm transition active:scale-90 cursor-pointer"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Plain Countdown Timer Text (no box, balanced below ₹1 hero) */}
            {offerSecondsLeft !== null && offerSecondsLeft > 0 && (
              <div className="shrink-0 w-full py-1 flex items-center justify-center gap-1.5">
                <Clock className="w-3.5 h-3.5 text-[#9A283D]/90 shrink-0" />
                <span className="text-[13px] font-bold text-[#7A182B] uppercase tracking-wider leading-none">
                  Offer ends in
                </span>
                <span className="inline-flex items-center tabular-nums text-[17px] font-extrabold text-[#9A283D] leading-none tracking-tight" aria-live="polite">
                  {formatOfferTimer(offerSecondsLeft)
                    .split(":")
                    .map((unit, idx) => (
                      <React.Fragment key={idx}>
                        {idx > 0 && <span>:</span>}
                        <span>{unit}</span>
                      </React.Fragment>
                    ))}
                </span>
              </div>
            )}
          </div>

          {/* 3. Hero Focus CTA Zone (Pricing + Input + CTA) */}
          <div className="shrink-0 relative z-20 bg-white rounded-t-[24px] overflow-hidden border-t-2 border-amber-400 shadow-[0_-14px_40px_rgba(154,40,61,0.16)]">
            <div className="px-4 pt-3 pb-[max(0.7rem,env(safe-area-inset-bottom))]">
              <div className="flex items-center justify-between gap-2 mb-1.5">
                <div className="flex items-center gap-2.5">
                  <span
                    className="inline-flex items-center justify-center rounded-xl bg-gradient-to-br from-[#E11D48] to-[#9A283D] px-4 py-2 text-[36px] text-white tracking-tight leading-none shadow-[0_6px_18px_rgba(225,29,72,0.34)]"
                    style={{ fontWeight: 900 }}
                  >
                    ₹1
                  </span>
                  <span
                    className="text-[15px] text-gray-800 leading-none"
                    style={{ fontWeight: 700 }}
                  >
                    for 30 days
                  </span>
                </div>
                <span className="inline-flex items-center px-2.5 py-1 rounded-full bg-rose-50 border-[1.5px] border-[#E11D48]/50 text-[#C8102E] text-[10.5px] font-black uppercase tracking-wider">
                  FREE
                </span>
              </div>

              <p className="text-[11px] font-normal text-gray-500 mb-2.5">
                then ₹{activePlanInfo.recurringPrice} / 3 months · auto-renews · cancel anytime
              </p>

            {mobileError && (
              <div className="mb-2 rounded-xl bg-red-50 border border-red-200 px-3 py-1.5 text-[11px] font-bold text-red-700 text-center">
                {mobileError}
              </div>
            )}

            <form onSubmit={handleLandingSubmit} className="space-y-2.5">
              {!isLoggedInUser ? (
                <div
                  onClick={() => mobileInputRef.current?.focus()}
                  className={`flex items-center h-[52px] rounded-xl bg-white border-2 px-3.5 gap-2.5 shadow-sm cursor-text transition-all focus-within:border-[#E11D48] focus-within:ring-4 focus-within:ring-[#E11D48]/20 ${shakeInput ? "lp4-shake border-[#E11D48]" : "border-[#9A283D]/55"
                    }`}
                >
                  <div className="flex items-center gap-1.5 pr-3 border-r border-orange-200 shrink-0">
                    <svg className="w-6 h-4 rounded-[2px] block shadow-sm" viewBox="0 0 36 24" aria-hidden="true">
                      <rect width="36" height="8" y="0" fill="#FF9933" />
                      <rect width="36" height="8" y="8" fill="#FFFFFF" />
                      <rect width="36" height="8" y="16" fill="#138808" />
                      <circle cx="18" cy="12" r="3.2" fill="none" stroke="#000080" strokeWidth="0.7" />
                      <circle cx="18" cy="12" r="0.7" fill="#000080" />
                    </svg>
                    <span className="text-[15px] font-bold text-gray-800">+91</span>
                  </div>
                  <input
                    ref={mobileInputRef}
                    id="lp4-mobile-input"
                    type="tel"
                    inputMode="numeric"
                    autoComplete="tel-national"
                    autoFocus={!isLoggedInUser}
                    maxLength={12}
                    value={formatMobileDisplay(mobile)}
                    onChange={(e) => {
                      setMobileError("");
                      setMobile(e.target.value.replace(/\D/g, "").slice(0, 10));
                    }}
                    placeholder="Enter mobile number"
                    className="flex-1 min-w-0 bg-transparent text-[16px] font-bold text-gray-900 caret-[#E11D48] placeholder:text-gray-400 placeholder:font-normal focus:outline-none tracking-wide"
                  />
                </div>
              ) : (
                <div className="flex items-center justify-between h-[50px] rounded-xl bg-[#FFF9F2] border-[1.5px] border-amber-400 px-3.5">
                  <div className="flex items-center gap-2.5">
                    <span className="text-lg">📱</span>
                    <span className="text-gray-900 font-black tracking-widest text-base">
                      {formatMobileDisplay(getMobileNoFromLS() || mobile)}
                    </span>
                  </div>
                  <span className="text-emerald-700 text-xs font-black bg-emerald-50 border border-emerald-200 px-3 py-1 rounded-full">
                    ✓ Verified
                  </span>
                </div>
              )}

              {/* Primary CTA Button matching reference style */}
              <button
                type="submit"
                disabled={loginLoading}
                onPointerDown={handleCtaPointerDown}
                className="lp4-cta-btn w-full h-[52px] rounded-xl bg-gradient-to-r from-[#E63946] via-[#D62828] to-[#9A283D] text-white font-extrabold text-[16px] tracking-tight shadow-[0_8px_24px_rgba(225,29,72,0.38),0_2px_8px_rgba(225,29,72,0.25),inset_0_1px_0_rgba(255,255,255,0.25)] active:scale-[0.97] transition-transform disabled:opacity-60 flex items-center justify-center gap-2.5 cursor-pointer"
              >
                {ripples.map((r) => (
                  <span
                    key={r.id}
                    className="lp4-ripple"
                    style={{ width: r.size, height: r.size, left: r.left, top: r.top }}
                  />
                ))}
                <svg className="w-4 h-4 fill-white shrink-0 relative z-10" viewBox="0 0 24 24" aria-hidden="true">
                  <polygon points="5 3 19 12 5 21 5 3" />
                </svg>
                <span className="relative z-10">
                  {loginLoading
                    ? "Sending OTP…"
                    : isLoggedInUser
                      ? "Unlock VIP — ₹1 Today"
                      : "Start Trial — ₹1 Today"}
                </span>
              </button>
            </form>

            {/* Avatar Social Proof Row */}
            <div className="flex items-center justify-center gap-2 mt-2 mb-1">
              <div className="flex items-center">
                {DEVOTEE_AVATARS.map((av, i) => (
                  <span
                    key={av.initials}
                    className={`w-5 h-5 rounded-full bg-gradient-to-br ${av.bg} border border-white text-[8px] font-black text-white flex items-center justify-center shadow-sm ${i > 0 ? "-ml-1.5" : ""
                      }`}
                  >
                    {av.initials}
                  </span>
                ))}
              </div>
              <div className="flex items-center gap-1 text-[11px] font-semibold text-gray-500">
                <span className="inline-flex items-center text-amber-400">
                  {[0, 1, 2, 3, 4].map((s) => (
                    <Star key={s} className="w-2.5 h-2.5 fill-amber-400 text-amber-400" />
                  ))}
                </span>
                <span>
                  <strong className="text-gray-900 font-bold">50,000+ Bhakt</strong> joined
                </span>
              </div>
            </div>
            </div>
          </div>
        </div>
      )}

      {/* =========================================================================
          STEP 3: "PAYMENT PROCESS" BOTTOM SHEET MODAL
         ========================================================================= */}
      {showPaymentProcess && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 backdrop-blur-sm">
          <div className="relative w-full max-w-[430px] bg-[#FFF8F0] rounded-t-[2rem] shadow-2xl text-gray-800 pb-8 pt-4 px-5">
            <div className="w-10 h-1 bg-orange-200 rounded-full mx-auto mb-5"></div>

            <button
              type="button"
              onClick={() => {
                setShowPaymentProcess(false);
                setShowDownloadPopup(false);
                setCurrentStep("payment_gateway");
                setErrorMessage("");
              }}
              className="absolute top-4 right-4 w-8 h-8 rounded-full bg-white border border-orange-200 text-gray-400 hover:text-gray-700 flex items-center justify-center text-sm shadow-sm cursor-pointer"
              aria-label="Close"
            >
              ✕
            </button>

            <div className="flex justify-center mb-4">
              <div className="relative">
                <div className="absolute inset-0 rounded-3xl bg-amber-300/25 blur-xl animate-pulse"></div>
                <div className="relative w-20 h-20 rounded-3xl bg-white border-2 border-orange-200 flex items-center justify-center shadow-lg">
                  {selectedUpiApp ? (
                    <div className="text-4xl">{selectedUpiApp.icon}</div>
                  ) : (
                    <span className="text-4xl">💳</span>
                  )}
                </div>
              </div>
            </div>

            <div className="text-center mb-5">
              <h2 className="text-lg font-black text-gray-900 mb-1">
                {currentAuthLink
                  ? `${selectedUpiApp?.name || "UPI App"} Ready Hai!`
                  : paymentInitiating
                    ? "Generating Secure ₹1 Mandate Link…"
                    : `Approve ${selectedUpiApp?.name || "UPI"} Mandate`}
              </h2>
              <p className="text-xs text-gray-500 font-medium">
                First 30 days ₹1 · Then ₹{activePlanInfo.recurringPrice} / 3 Months
              </p>
              {paymentInitiating && !currentAuthLink && (
                <div className="flex items-center justify-center gap-1.5 mt-3">
                  <div className="w-2 h-2 rounded-full bg-[#9A283D] animate-bounce [animation-delay:-0.3s]"></div>
                  <div className="w-2 h-2 rounded-full bg-amber-500 animate-bounce [animation-delay:-0.15s]"></div>
                  <div className="w-2 h-2 rounded-full bg-[#9A283D] animate-bounce"></div>
                </div>
              )}
            </div>

            {currentAuthLink ? (
              <div className="space-y-2 mb-4">
                <a
                  href={currentAuthLink}
                  id="btn-open-upi-app"
                  className="flex items-center justify-center gap-2 w-full py-4 rounded-2xl bg-gradient-to-r from-emerald-500 to-green-600 text-white font-black text-base shadow-lg active:scale-[0.98] transition"
                >
                  <span className="text-xl">🚀</span>
                  <span>Open {selectedUpiApp?.name || "UPI App"} — Approve ₹1 Mandate</span>
                </a>
                <button
                  type="button"
                  onClick={() => {
                    setShowPaymentProcess(false);
                    setShowDownloadPopup(false);
                    setCurrentStep("payment_gateway");
                    setErrorMessage("");
                  }}
                  className="w-full text-center text-xs font-bold text-[#9A283D] hover:underline py-1 flex items-center justify-center gap-1 cursor-pointer"
                >
                  <span>🔄</span>
                  <span>Kisi aur UPI app se try karein →</span>
                </button>
              </div>
            ) : (
              <div className="h-14 mb-4 rounded-2xl bg-orange-100/60 border border-orange-200 flex items-center justify-center">
                <span className="text-xs font-bold text-gray-500 flex items-center gap-2">
                  <span className="w-2 h-2 rounded-full bg-emerald-500 animate-ping"></span>
                  UPI app open ho raha hai…
                </span>
              </div>
            )}

            <div className="text-center">
              <span className="text-xs text-gray-400 font-medium">
                Mandate validation samay: <strong className="text-gray-700">{formatCountdown(countdown)}</strong>
              </span>
            </div>

            {errorMessage && (
              <div className="mt-3 p-3 rounded-xl bg-red-50 border border-red-200 text-red-600 text-xs font-bold text-center">
                {errorMessage}
              </div>
            )}
          </div>
        </div>
      )}

      {/* =========================================================================
          OTP VERIFICATION POPUP MODAL
         ========================================================================= */}
      {showOtpPopup && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
          <div className="w-full max-w-sm bg-[#FFF8F0] rounded-3xl p-6 shadow-2xl border border-orange-200 text-gray-800 text-center relative">
            <button
              type="button"
              onClick={() => setShowOtpPopup(false)}
              className="absolute top-4 right-4 w-8 h-8 rounded-full bg-white border border-gray-200 text-gray-400 hover:text-gray-600 flex items-center justify-center text-sm shadow-sm cursor-pointer"
              aria-label="Close"
            >
              ✕
            </button>

            <div className="w-14 h-14 rounded-2xl bg-gradient-to-tr from-[#9A283D] to-red-600 text-white flex items-center justify-center text-2xl mx-auto mb-3 shadow-md">
              💬
            </div>

            <h3 className="text-lg font-black text-gray-900 mb-1">OTP Verify Karein</h3>
            <p className="text-xs text-gray-500 mb-4 font-medium">
              Humne <strong>+91 {formatMobileDisplay(mobile)}</strong> par 4-digit code bheja hai
            </p>

            <div className="flex justify-center gap-2.5 mb-4">
              {otp.map((digit, idx) => (
                <input
                  key={idx}
                  id={`landing4-otp-${idx}`}
                  aria-label={`OTP digit ${idx + 1}`}
                  type="text"
                  inputMode="numeric"
                  maxLength={1}
                  value={digit}
                  autoFocus={idx === 0}
                  onChange={(e) => handleOtpChange(e, idx)}
                  onKeyDown={(e) => handleOtpKeyDown(e, idx)}
                  onPaste={handleOtpPaste}
                  className="w-12 h-14 rounded-2xl bg-white border-2 border-orange-200 focus:border-[#9A283D] focus:ring-2 focus:ring-[#9A283D]/20 text-center text-2xl font-black text-gray-900 shadow-sm focus:outline-none transition"
                />
              ))}
            </div>

            {otpError && (
              <div className="mb-3 rounded-xl bg-red-50 border border-red-200 px-3 py-2 text-xs font-bold text-red-600">
                {otpError}
              </div>
            )}

            <button
              type="button"
              disabled={otpLoading || otp.join("").length !== 4}
              onClick={() => handleOtpVerify()}
              className="w-full py-3.5 rounded-full bg-gradient-to-r from-[#E63946] via-[#D62828] to-[#9A283D] text-white font-black text-base shadow-lg shadow-red-950/30 disabled:opacity-50 active:scale-95 transition cursor-pointer mb-3"
            >
              {otpLoading ? "Verify Ho Raha Hai…" : "Verify & Aage Badhein →"}
            </button>

            <div className="text-xs text-gray-500 font-medium">
              {timeLeft > 0 ? (
                <span>
                  OTP dobara bhejein: <strong>{timeLeft}s</strong>
                </span>
              ) : (
                <button
                  type="button"
                  onClick={handleResendOtp}
                  className="text-[#9A283D] font-bold hover:underline cursor-pointer"
                >
                  Resend OTP
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* =========================================================================
          STEP 4: CELEBRATION / DOWNLOAD APP MODAL
         ========================================================================= */}
      {showDownloadPopup && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4">
          <div className="relative w-full max-w-sm rounded-3xl bg-white p-6 text-center shadow-2xl border-4 border-amber-300">
            <button
              type="button"
              onClick={() => {
                setShowDownloadPopup(false);
                if (isSubscriptionConfirmed) {
                  localStorage.removeItem("cashfreeSubscriptionId");
                  navigate("/");
                } else {
                  setCurrentStep("payment_gateway");
                }
              }}
              className="absolute right-4 top-4 w-8 h-8 rounded-full bg-gray-100 text-gray-600 flex items-center justify-center text-lg hover:bg-gray-200 cursor-pointer transition active:scale-95 z-10"
              aria-label="Close"
            >
              ×
            </button>

            {isSubscriptionConfirmed ? (
              <div className="w-16 h-16 rounded-full bg-emerald-100 text-emerald-600 flex items-center justify-center mx-auto mb-3 text-3xl shadow-inner">
                ✓
              </div>
            ) : isSubscriptionFailed ? (
              <div className="w-16 h-16 rounded-full bg-red-100 text-red-600 flex items-center justify-center mx-auto mb-3 text-3xl shadow-inner">
                ✕
              </div>
            ) : (
              <div className="w-16 h-16 rounded-full bg-amber-100 text-amber-600 flex items-center justify-center mx-auto mb-3 text-2xl shadow-inner animate-pulse">
                ⏳
              </div>
            )}

            <h3 className="text-xl font-black text-[#9A283D]">
              {isSubscriptionConfirmed
                ? "Badhai Ho! VIP Membership Active Hai 🪔"
                : isSubscriptionFailed
                  ? "Payment Confirm Nahi Ho Saki"
                  : "AutoPay Mandate Confirm Ho Raha Hai"}
            </h3>

            {!isSubscriptionConfirmed && (
              <p className="text-xs font-semibold text-gray-700 mt-2 mb-4 leading-snug">
                {isSubscriptionFailed
                  ? "Mandate cancel ho gaya ya bank se pushti nahi ho saki. Kripya punah prayas karein."
                  : "Aapka AutoPay mandate bank dwara verify kiya ja raha hai. Status Refresh Karein ya seedha App Download karein."}
              </p>
            )}

            <div
              className={`bg-orange-50/70 rounded-2xl p-3.5 text-xs text-gray-700 mb-4 text-left border border-orange-100 ${isSubscriptionConfirmed ? "mt-4" : ""
                }`}
            >
              <div className="flex justify-between py-1 border-b border-orange-100">
                <span className="font-medium text-gray-500">Plan:</span>
                <span className="font-bold text-gray-900">{activePlanInfo.name}</span>
              </div>
              <div className="flex justify-between py-1 border-b border-orange-100">
                <span className="font-medium text-gray-500">First 30 Days:</span>
                <span className="font-black text-emerald-700">₹{activePlanInfo.todayPrice} (Paid)</span>
              </div>
              <div className="flex justify-between py-1 border-b border-orange-100">
                <span className="font-medium text-gray-500">Next Auto-Renew:</span>
                <span className="font-bold text-amber-800">₹{activePlanInfo.recurringPrice} (after 30 days)</span>
              </div>
              <div className="flex justify-between py-1">
                <span className="font-medium text-gray-500">Status:</span>
                <span
                  className={`font-black flex items-center gap-1 ${isSubscriptionConfirmed
                      ? "text-emerald-600"
                      : isSubscriptionFailed
                        ? "text-red-600"
                        : "text-amber-600"
                    }`}
                >
                  {paymentStatusLoading ? (
                    <>
                      <span className="inline-block w-2.5 h-2.5 rounded-full border-2 border-amber-500 border-t-transparent animate-spin"></span>
                      Checking…
                    </>
                  ) : isSubscriptionConfirmed ? (
                    "✓ ACTIVE"
                  ) : isSubscriptionFailed ? (
                    "✕ FAILED"
                  ) : (
                    paymentStatus || "PENDING"
                  )}
                </span>
              </div>
            </div>

            <div className="space-y-2.5">
              {isSubscriptionConfirmed ? (
                <>
                  <button
                    type="button"
                    onClick={handleDownloadApp}
                    disabled={isGeneratingLink}
                    className="w-full rounded-2xl bg-gradient-to-r from-emerald-600 via-green-600 to-emerald-700 hover:from-emerald-700 hover:to-green-800 py-4 px-6 text-lg font-black text-white shadow-xl shadow-emerald-950/40 active:scale-[0.98] transition-all flex items-center justify-center gap-2.5 cursor-pointer disabled:opacity-60"
                  >
                    {isGeneratingLink ? (
                      <>
                        <span className="inline-block w-5 h-5 rounded-full border-2 border-white border-t-transparent animate-spin"></span>
                        <span className="text-base font-bold">App Link Khul Raha Hai…</span>
                      </>
                    ) : (
                      <>
                        <span className="text-2xl">📲</span>
                        <span>App Download Karein</span>
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setShowDownloadPopup(false);
                      localStorage.removeItem("cashfreeSubscriptionId");
                      navigate("/");
                    }}
                    className="w-full text-center text-xs font-bold text-gray-500 hover:text-[#9A283D] pt-1 transition underline cursor-pointer"
                  >
                    Website Par Jayein (Continue to Website) →
                  </button>
                </>
              ) : isSubscriptionFailed ? (
                <button
                  type="button"
                  onClick={() => {
                    setShowDownloadPopup(false);
                    setCurrentStep("payment_gateway");
                  }}
                  className="w-full rounded-2xl bg-[#9A283D] hover:bg-[#801f31] py-3.5 px-6 text-base font-bold text-white shadow-lg active:scale-[0.98] transition cursor-pointer"
                >
                  Dusra Payment Option Chunein
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      const id = localStorage.getItem("cashfreeSubscriptionId");
                      if (id) {
                        setPaymentStatusLoading(true);
                        checkStatusOnce(id);
                      }
                    }}
                    disabled={paymentStatusLoading}
                    className="w-full rounded-2xl bg-[#9A283D] hover:bg-[#801f31] py-3.5 px-6 text-base font-bold text-white shadow-lg active:scale-[0.98] transition cursor-pointer disabled:opacity-60 flex items-center justify-center gap-2"
                  >
                    {paymentStatusLoading ? (
                      <>
                        <span className="inline-block w-4 h-4 rounded-full border-2 border-white border-t-transparent animate-spin"></span>
                        Status Check Ho Raha Hai…
                      </>
                    ) : (
                      "Status Refresh Karein 🔄"
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={handleDownloadApp}
                    className="w-full rounded-2xl border-2 border-emerald-600 bg-emerald-50 text-emerald-800 hover:bg-emerald-100 py-3 px-6 text-sm font-bold transition flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <span>Seedha App Download Karein 📲</span>
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
