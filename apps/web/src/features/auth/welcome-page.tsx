import { ArrowUpRight, Building2 } from "lucide-react";
import { Link } from "react-router-dom";
import { ThemeToggle } from "../../components/ui/theme-toggle.js";

export function WelcomePage() {
  return (
    <main className="cmp-welcome-page">
      <div className="cmp-welcome-atmosphere" aria-hidden="true">
        <span className="cmp-welcome-glow cmp-welcome-glow-champagne" />
        <span className="cmp-welcome-glow cmp-welcome-glow-emerald" />
        <span className="cmp-welcome-masterplan" />
      </div>

      <header className="cmp-welcome-header">
        <Link aria-label="Community Maintenance Portal home" className="cmp-welcome-brand" to="/">
          <span className="cmp-welcome-logo" aria-hidden="true">
            <Building2 size={22} strokeWidth={1.8} />
          </span>
          <span className="cmp-welcome-brand-copy">
            <strong>Community Maintenance Portal</strong>
            <small>Sargodha Enclave</small>
          </span>
        </Link>
        <ThemeToggle className="cmp-welcome-theme-toggle" />
      </header>

      <section className="cmp-welcome-content">
        <div className="cmp-welcome-copy">
          <p className="cmp-welcome-eyebrow"><span /> COMMUNITY SERVICES</p>
          <h1>COMMUNITY<br />MAINTENANCE<br /><span>PORTAL</span></h1>
          <p className="cmp-welcome-tagline">Your Community, Connected.</p>
          <p className="cmp-welcome-description">
            Manage your community, maintenance requests, and everyday services through one convenient platform.
          </p>
          <nav aria-label="Get started" className="cmp-welcome-actions">
            <Link className="cmp-welcome-button cmp-welcome-button-primary" to="/login">
              <span>Login</span><ArrowUpRight aria-hidden="true" size={17} />
            </Link>
            <Link className="cmp-welcome-button cmp-welcome-button-secondary" to="/register">
              <span>Sign up</span><ArrowUpRight aria-hidden="true" size={17} />
            </Link>
          </nav>
        </div>
        <svg
          aria-hidden="true"
          className="cmp-welcome-architecture"
          fill="none"
          viewBox="0 0 720 430"
        >
          <g className="cmp-welcome-roads" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round">
            <path d="M24 347h190c54 0 70-68 123-68h116c42 0 60 49 103 49h140" />
            <path d="M49 386h155c72 0 91-67 153-67h98c49 0 70 42 110 42h91" />
            <path d="M326 280V208c0-28 22-50 50-50h130" />
            <path d="M430 278V211c0-30 24-54 54-54h106" />
            <path d="M228 346V262c0-28-22-50-50-50h-38" />
          </g>
          <g className="cmp-welcome-plots" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round">
            <path d="M42 279h114v-54M173 191v-42h107v86M285 133h83v-47h103v69M480 138V81h128v51M517 258v-84h150v73" />
            <path d="M80 324v-30h82v30M245 243v-36h64M388 233v-38h30M463 245v-31h39M557 306v-31h82" />
            <path d="M54 183h82M411 111h46M604 196h47" />
          </g>
          <g className="cmp-welcome-buildings" stroke="currentColor" strokeLinejoin="round">
            <path d="M91 278v-91l56-31 57 31v91H91Z" />
            <path d="M119 278v-45h57v45M111 205h14m24 0h14m-52 20h14m24 0h14" />
            <path d="M455 278V122l66-37 67 37v156H455Z" />
            <path d="M482 147h20m35 0h20m-75 34h20m35 0h20m-75 34h20m35 0h20" />
            <path d="M568 278v-79l43-24 44 24v79h-87Z" />
            <path d="M590 218h12m20 0h12m-44 24h12m20 0h12" />
          </g>
        </svg>
      </section>
    </main>
  );
}
