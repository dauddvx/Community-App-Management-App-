import React from "react";
import ReactDOM from "react-dom/client";
import { Capacitor } from "@capacitor/core";
import { StatusBar, Style } from "@capacitor/status-bar";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter } from "react-router-dom";
import { App } from "./app.js";
import { ErrorBoundary } from "./components/error-boundary.js";
import { ToastProvider } from "./components/ui/toast.js";
import "./styles.css";

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      staleTime: 30_000,
      refetchOnWindowFocus: false
    }
  }
});

const rootElement = document.getElementById("root");

if (!rootElement) {
  throw new Error("CMP root element was not found.");
}

if (Capacitor.isNativePlatform()) {
  const isDarkTheme = document.documentElement.dataset.theme === "dark";
  void StatusBar.setStyle({ style: isDarkTheme ? Style.Light : Style.Dark }).catch(() => undefined);
  void StatusBar.setBackgroundColor({ color: isDarkTheme ? "#171918" : "#F4F2ED" }).catch(() => undefined);
  void StatusBar.setOverlaysWebView({ overlay: false }).catch(() => undefined);
}

ReactDOM.createRoot(rootElement).render(
  <ErrorBoundary>
    <React.StrictMode>
      <QueryClientProvider client={queryClient}>
        <ToastProvider>
          <BrowserRouter>
            <App />
          </BrowserRouter>
        </ToastProvider>
      </QueryClientProvider>
    </React.StrictMode>
  </ErrorBoundary>
);
