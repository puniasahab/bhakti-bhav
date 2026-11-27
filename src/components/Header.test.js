import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import Header from "./Header";
import { LanguageContext } from "../contexts/LanguageContext";
import { setIsLoggedIn, setTokenInLS } from "../commonFunctions";

jest.mock("react-router-dom", () => {
    global.TextEncoder = require("util").TextEncoder;
    global.TextDecoder = require("util").TextDecoder;
    return jest.requireActual("react-router");
}, { virtual: true });
jest.mock("../contexts/LanguageContext", () => ({
    LanguageContext: require("react").createContext(null),
}));
jest.mock("../hooks/useGA4BaseParams", () => () => ({}));
jest.mock("../hooks/useGA4Tracker", () => () => ({ trackEvent: jest.fn() }));
jest.mock("../utils/metaPixel", () => ({ trackCustomEvent: jest.fn() }));
jest.mock("react-facebook-pixel", () => ({ trackCustom: jest.fn() }));

function openHeader(path) {
    render(
        <LanguageContext.Provider value={{ language: "en", languages: [] }}>
            <MemoryRouter initialEntries={[path]}>
                <Routes>
                    <Route path={path} element={<Header />} />
                    <Route path="/login" element={<p>Login screen</p>} />
                    <Route path="/profile" element={<p>Profile screen</p>} />
                </Routes>
            </MemoryRouter>
        </LanguageContext.Provider>
    );
}

beforeEach(() => localStorage.clear());
afterEach(() => localStorage.clear());

describe.each(["/", "/home", "/home-v1"])("profile icon on %s", (path) => {
    test("opens login for a visitor without a token", () => {
        openHeader(path);
        fireEvent.click(screen.getByRole("button", { name: "Profile" }));
        expect(screen.getByText("Login screen")).toBeInTheDocument();
    });

    test("opens login for a guest with a splash token", () => {
        setTokenInLS("guest-splash-token");
        openHeader(path);
        fireEvent.click(screen.getByRole("button", { name: "Profile" }));
        expect(screen.getByText("Login screen")).toBeInTheDocument();
    });

    test("opens profile after successful login", () => {
        setTokenInLS("logged-in-token");
        setIsLoggedIn();
        openHeader(path);
        fireEvent.click(screen.getByRole("button", { name: "Profile" }));
        expect(screen.getByText("Profile screen")).toBeInTheDocument();
    });

    test("opens login when the login flag remains but the token is missing", () => {
        setIsLoggedIn();
        openHeader(path);
        fireEvent.click(screen.getByRole("button", { name: "Profile" }));
        expect(screen.getByText("Login screen")).toBeInTheDocument();
    });
});

test("preserves profile navigation from other screens", () => {
    setTokenInLS("existing-token");
    openHeader("/hindi-calendar");
    fireEvent.click(screen.getByRole("button", { name: "User" }));
    expect(screen.getByText("Profile screen")).toBeInTheDocument();
});
