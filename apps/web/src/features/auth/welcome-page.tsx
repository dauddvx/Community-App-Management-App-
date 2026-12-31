import { Building2, ChevronRight } from "lucide-react";
import { Link } from "react-router-dom";

export function WelcomePage() {
  return (
    <main className="cmp-welcome-page">
      <div className="cmp-welcome-atmosphere" aria-hidden="true">
        <span className="cmp-welcome-glow" />
        <div className="cmp-welcome-skyline">
          <span className="cmp-welcome-tower cmp-welcome-tower-back" />
          <span className="cmp-welcome-tower cmp-welcome-tower-mid" />
          <span className="cmp-welcome-tower cmp-welcome-tower-front" />
          <span className="cmp-welcome-ground" />
        </div>
      </div>

      <header className="cmp-welcome-header">
        <span className="cmp-welcome-logo" aria-hidden="true">
          <Building2 size={24} strokeWidth={1.8} />
        </span>
        <span className="cmp-welcome-brand">
          <strong>COMMUNITY</strong>
          <small>MAINTENANCE PORTAL</small>
        </span>
      </header>

      <section className="cmp-welcome-content">
        <p className="cmp-welcome-eyebrow">
          <span />
          YOUR COMMUNITY, CONNECTED
        </p>
        <h1>COMMUNITY<br />MAINTENANCE<br /><span>PORTAL</span></h1>
        <p className="cmp-welcome-tagline">Report. Manage. Resolve.</p>
        <p className="cmp-welcome-description">
          Manage your community, maintenance requests, and services through one convenient platform.
        </p>
        <nav className="cmp-welcome-actions" aria-label="Get started">
          <Link className="cmp-welcome-button cmp-welcome-button-primary" to="/login">
            LOGIN <ChevronRight aria-hidden="true" size={18} />
          </Link>
          <Link className="cmp-welcome-button cmp-welcome-button-secondary" to="/register">
            SIGN UP
          </Link>
        </nav>
      </section>

      <footer className="cmp-welcome-footer">
        <span />
        SARGODHA ENCLAVE
        <span />
      </footer>
    </main>
  );
}
