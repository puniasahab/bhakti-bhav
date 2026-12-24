import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { HelmetProvider } from "react-helmet-async";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import LandingPage4 from "./LandingPage4";
import { loginApis, paymentApis, profileApis, subscriptionApis } from "../api";
import { GA4Events } from "../utils/ga4Events.enum";

jest.mock(
  "react-router-dom",
  () => {
    global.TextEncoder = require("util").TextEncoder;
    global.TextDecoder = require("util").TextDecoder;
    return jest.requireActual("react-router");
  },
  { virtual: true }
);

const mockTrackEvent = jest.fn();
jest.mock("../hooks/useGA4BaseParams", () => () => ({ screen_name: "Landing Page 4" }));
jest.mock("../hooks/useGA4Tracker", () => () => ({ trackEvent: mockTrackEvent }));
jest.mock("../utils/metaPixel", () => ({ trackCustomEvent: jest.fn() }));
jest.mock("@cashfreepayments/cashfree-js", () => ({
  load: jest.fn().mockResolvedValue({ subscriptionsCheckout: jest.fn() }),
}));

jest.mock("../api", () => ({
  loginApis: {
    generateOtp: jest.fn(),
    verifyOtp: jest.fn(),
  },
  paymentApis: {
    getSubscriptionStatus: jest.fn(),
    subscriptionPayIntent: jest.fn(),
  },
  profileApis: {
    getProfile: jest.fn(),
  },
  subscriptionApis: {
    getSubscriptionPlans: jest.fn(),
  },
}));

function renderLandingPage4(initialEntry = "/landing-page4") {
  return render(
    <HelmetProvider>
      <MemoryRouter initialEntries={[initialEntry]}>
        <Routes>
          <Route path="/landing-page4" element={<LandingPage4 />} />
          <Route path="/privacyPolicy" element={<p>Privacy</p>} />
          <Route path="/termsAndConditions" element={<p>Terms</p>} />
          <Route path="/contact-us" element={<p>Contact</p>} />
        </Routes>
      </MemoryRouter>
    </HelmetProvider>
  );
}

beforeEach(() => {
  jest.clearAllMocks();
  localStorage.clear();
  window.scrollTo = jest.fn();
  window.requestAnimationFrame = (cb) => {
    cb();
    return 1;
  };
  subscriptionApis.getSubscriptionPlans.mockResolvedValue({
    plans: [
      {
        _id: "6adef76adf79dec30ff0bfd3",
        name: "Gold Trial (3 Months)",
        price: 251,
        isTrial: true,
      },
    ],
  });
  profileApis.getProfile.mockResolvedValue({ name: "Test Bhakt", mobile: "9876543210" });
});

test("renders 3 devotional showcase images, auto-rotates slides, and uses ₹ pricing/CTA", async () => {
  jest.useFakeTimers();
  renderLandingPage4();

  await waitFor(() => {
    expect(subscriptionApis.getSubscriptionPlans).toHaveBeenCalled();
  });

  const panchangImg = screen.getByAltText(/Bhakti Bhav Panchang aur Rashifal/i);
  const vratImg = screen.getByAltText(/Bhakti Bhav Vrat Katha/i);
  const jaapImg = screen.getByAltText(/Bhakti Bhav 108 Jaap Mala/i);

  expect(panchangImg).toHaveClass("opacity-100");
  expect(vratImg).toHaveClass("opacity-0");
  expect(jaapImg).toHaveClass("opacity-0");

  // Auto-rotates across all 3 images
  act(() => {
    jest.advanceTimersByTime(2800);
  });
  expect(vratImg).toHaveClass("opacity-100");

  act(() => {
    jest.advanceTimersByTime(2800);
  });
  expect(jaapImg).toHaveClass("opacity-100");

  act(() => {
    jest.advanceTimersByTime(2800);
  });
  expect(panchangImg).toHaveClass("opacity-100");

  fireEvent.click(screen.getByRole("button", { name: /Next slide/i }));
  expect(vratImg).toHaveClass("opacity-100");
  expect(panchangImg).toHaveClass("opacity-0");

  jest.useRealTimers();

  expect(screen.getByText(/for 30 days/i)).toBeInTheDocument();
  expect(screen.getByText(/^FREE$/)).toBeInTheDocument();
  expect(screen.getByRole("button", { name: /Start Trial — ₹1 Today/i })).toBeInTheDocument();
});

test("validates 10-digit mobile number and completes OTP to UPI payment gateway flow in Hinglish", async () => {
  loginApis.generateOtp.mockResolvedValue({ success: true, userId: "user-123" });
  loginApis.verifyOtp.mockResolvedValue({ token: "jwt-abc", userId: "user-123" });
  paymentApis.subscriptionPayIntent.mockResolvedValue({
    success: true,
    data: {
      subscriptionId: "sub-456",
      intentLink: "upi://mandate?pa=test@upi",
    },
  });

  renderLandingPage4();

  await waitFor(() => {
    expect(subscriptionApis.getSubscriptionPlans).toHaveBeenCalled();
  });

  const submitBtn = screen.getByRole("button", { name: /Start Trial — ₹1 Today/i });
  fireEvent.click(submitBtn);

  expect(screen.getByText(/Kripya apna 10-digit ka sahi mobile number dalein/i)).toBeInTheDocument();
  expect(loginApis.generateOtp).not.toHaveBeenCalled();

  const mobileInput = screen.getByPlaceholderText(/Enter mobile number/i);
  fireEvent.change(mobileInput, { target: { value: "9876543210" } });
  fireEvent.click(submitBtn);

  await waitFor(() => {
    expect(loginApis.generateOtp).toHaveBeenCalledWith("9876543210", expect.any(String), null);
  });
  expect(mockTrackEvent).toHaveBeenCalledWith(
    GA4Events.landingpage4_number_input,
    expect.objectContaining({ mobile_number: "9876543210" })
  );

  expect(await screen.findByText(/OTP Verify Karein/i)).toBeInTheDocument();
  const otpInput0 = screen.getByLabelText(/OTP digit 1/i);
  fireEvent.paste(otpInput0, { clipboardData: { getData: () => "1234" } });

  await waitFor(() => {
    expect(loginApis.verifyOtp).toHaveBeenCalledWith({ mobile: "9876543210", otp: "1234" });
  });

  expect(await screen.findByText(/UPI Se Mandate Approve Karein/i)).toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: /PhonePe/i }));
  await waitFor(() => {
    expect(paymentApis.subscriptionPayIntent).toHaveBeenCalledWith(
      expect.objectContaining({
        planId: "6adef76adf79dec30ff0bfd3",
        amount: 1,
        upiApp: "PHONEPE",
        frontendReturnUrl: expect.stringContaining("/landing-page4?subscription_id={subscription_id}"),
      })
    );
  });
});

test("persists offer timer in localStorage, shows decreased time on revisit, and does not reset after expiry", async () => {
  const startMs = Date.now();
  const { unmount } = renderLandingPage4();

  await waitFor(() => {
    expect(subscriptionApis.getSubscriptionPlans).toHaveBeenCalled();
  });

  const savedEnd = Number(localStorage.getItem("lp4_offer_ends_at"));
  // Random window per visitor: 5:00 to 10:00
  expect(savedEnd).toBeGreaterThanOrEqual(startMs + 300000);
  expect(savedEnd).toBeLessThanOrEqual(Date.now() + 600000);
  expect(screen.getByText(/Offer ends in/i)).toBeInTheDocument();
  unmount();

  // Revisit with ~3 minutes elapsed -> should show decreased time (07:xx), not 10:00
  localStorage.setItem("lp4_offer_ends_at", String(Date.now() + 7 * 60 * 1000 + 5000));
  const { unmount: unmountRevisit } = renderLandingPage4();
  await waitFor(() => {
    expect(subscriptionApis.getSubscriptionPlans).toHaveBeenCalled();
  });
  expect(screen.getByText("07")).toBeInTheDocument();
  unmountRevisit();

  // Revisit after expiry -> stays hidden and does not reset to 10 minutes
  const expiredAt = Date.now() - 5000;
  localStorage.setItem("lp4_offer_ends_at", String(expiredAt));
  renderLandingPage4();
  await waitFor(() => {
    expect(subscriptionApis.getSubscriptionPlans).toHaveBeenCalled();
  });
  expect(screen.queryByText(/Offer ends in/i)).not.toBeInTheDocument();
  expect(Number(localStorage.getItem("lp4_offer_ends_at"))).toBe(expiredAt);
});
