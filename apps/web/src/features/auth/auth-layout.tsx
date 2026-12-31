import { Building2, CheckCircle2, Wrench } from "lucide-react";
import type { ReactNode } from "react";
import { Link } from "react-router-dom";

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
      <section className="cmp-auth-visual" aria-label="Community Maintenance Portal">
        <Link className="cmp-auth-brand" to="/login" aria-label="Community Maintenance Portal home">
          <span className="cmp-brand-mark"><Building2 size={21} /></span>
          <span>
            <strong>Community Maintenance Portal</strong>
            <small>MAINTENANCE PORTAL</small>
          </span>
        </Link>

        <div className="cmp-auth-visual-copy">
          <p>Report. Manage. Resolve.</p>
          <h2>A simpler way to keep every community running well.</h2>
          <div className="cmp-auth-benefits" aria-label="Portal benefits">
            <span><CheckCircle2 size={16} /> Track maintenance clearly</span>
            <span><CheckCircle2 size={16} /> Coordinate assigned work</span>
            <span><CheckCircle2 size={16} /> Keep residents informed</span>
          </div>
        </div>

        <div className="cmp-auth-illustration" aria-hidden="true">
          <div className="cmp-auth-building">
            <span /><span /><span /><span /><span /><span />
          </div>
          <span className="cmp-auth-tool"><Wrench size={20} /></span>
          <span className="cmp-auth-dot cmp-auth-dot-one" />
          <span className="cmp-auth-dot cmp-auth-dot-two" />
        </div>
      </section>

      <header className="cmp-auth-mobile-brand" aria-label="Community Maintenance Portal">
        <span className="cmp-brand-mark"><Building2 size={21} /></span>
        <strong>Community Maintenance Portal</strong>
        <span>Report. Manage. Resolve.</span>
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
