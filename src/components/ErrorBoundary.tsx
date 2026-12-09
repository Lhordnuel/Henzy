import { Component, type ErrorInfo, type ReactNode } from "react";

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends Component<
  ErrorBoundaryProps,
  ErrorBoundaryState
> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, message: "" };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    let displayMsg = error.message || "Something went wrong.";
    try {
      const parsed = JSON.parse(displayMsg) as { error?: string };
      if (parsed && typeof parsed.error === "string") {
        displayMsg = parsed.error;
      }
    } catch {
      // keep raw message
    }
    return { hasError: true, message: displayMsg };
  }

  componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error("Henzy ErrorBoundary:", error, errorInfo);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-dvh bg-slate-50 dark:bg-black text-slate-900 dark:text-[#F4F4F5] flex items-center justify-center p-6">
          <div className="max-w-md w-full rounded-2xl bg-white dark:bg-[#0B0B0E] border border-slate-200 dark:border-white/[0.1] p-6 space-y-4 shadow-sm dark:shadow-none">
            <h1 className="text-lg font-semibold text-slate-900 dark:text-white tracking-tight">
              Session interrupted
            </h1>
            <p className="text-sm text-slate-600 dark:text-[#A1A1AA] leading-relaxed">
              {this.state.message}
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="w-full min-h-[44px] rounded-xl bg-slate-900 hover:bg-slate-800 text-white dark:bg-[#F4F4F5] dark:hover:bg-white dark:text-black text-sm font-semibold transition-colors"
            >
              Reload Henzy
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
