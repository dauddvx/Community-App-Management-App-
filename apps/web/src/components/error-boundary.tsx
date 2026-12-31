import { Component, type ErrorInfo, type ReactNode } from "react";

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): ErrorBoundaryState {
    return { hasError: true };
  }

  componentDidCatch(error: Error, errorInfo: ErrorInfo): void {
    console.error("CMP frontend render error", {
      name: error.name,
      componentStack: errorInfo.componentStack
    });
  }

  render() {
    if (this.state.hasError) {
      return (
        <main className="cmp-error-page" role="alert">
          <div className="cmp-error-card">
            <p className="cmp-eyebrow">SOMETHING WENT WRONG</p>
            <h1>We couldn&apos;t load this page</h1>
            <p>Try returning to your dashboard. If the problem continues, contact support.</p>
            <a className="cmp-error-link" href="/">Return to dashboard</a>
          </div>
        </main>
      );
    }

    return this.props.children;
  }
}
