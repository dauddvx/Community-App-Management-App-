import { Building2 } from "lucide-react";
import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { ThemeToggle } from "../../components/ui/theme-toggle.js";

export function AuthLayout({
  eyebrow,
  title,
  description,
  children,
  footnote
}: {
  eyebrow: string;
  title: string;
  description: string;
  children: ReactNode;
  footnote?: ReactNode;
}) {
  return (
    <main className="cmp-auth-page">
      <ThemeToggle className="cmp-auth-theme-toggle" />
      <section className="cmp-auth-visual" aria-label="Community Maintenance Portal">
        <Link className="cmp-auth-brand" to="/" aria-label="Community Maintenance Portal home">
          <span className="cmp-brand-mark"><Building2 size={21} /></span>
          <span>
            <strong>Community Maintenance Portal</strong>
            <small>Sargodha Enclave</small>
          </span>
        </Link>

        <div className="cmp-auth-visual-copy">
          <p>COMMUNITY MAINTENANCE PORTAL</p>
          <h2>Your Community,<br />Connected.</h2>
        </div>
      </section>

      <header className="cmp-auth-mobile-brand" aria-label="Community Maintenance Portal">
        <span className="cmp-brand-mark"><Building2 size={21} /></span>
        <span className="cmp-auth-mobile-brand-copy">
          <strong>Community Maintenance Portal</strong>
          <small>Sargodha Enclave</small>
        </span>
      </header>

      <section className="cmp-auth-form-side">
        <div className="cmp-auth-form-card">
          <p className="cmp-eyebrow">{eyebrow}</p>
          <h1>{title}</h1>
          <p className="cmp-login-description">{description}</p>
          {children}
          {footnote ? <div className="cmp-auth-footnote">{footnote}</div> : null}
        </div>
      </section>
      <footer className="cmp-auth-mobile-footer">Community Maintenance Portal</footer>
    </main>
  );
}
