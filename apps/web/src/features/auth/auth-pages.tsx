import { useMutation } from "@tanstack/react-query";
import { ArrowLeft, Check, LoaderCircle, ShieldCheck } from "lucide-react";
import { type FormEvent, useEffect, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { Button } from "../../components/ui/button.js";
import { useToast } from "../../components/ui/toast.js";
import { DEFAULT_ORGANIZATION } from "@cmp/contracts";
import { apiPost } from "../../services/cmp-api.js";
import { ErrorNotice } from "../../components/feature-page.js";
import { AuthLayout } from "./auth-layout.js";
import { PasswordField } from "./password-field.js";

function passwordScore(password: string): number {
  return [
    password.length >= 12,
    /[a-z]/.test(password) && /[A-Z]/.test(password),
    /\d/.test(password),
    /[^A-Za-z0-9]/.test(password)
  ].filter(Boolean).length;
}

function PasswordStrength({ password }: { password: string }) {
  if (!password) return null;
  const score = passwordScore(password);
  const label = score < 2 ? "Needs improvement" : score < 4 ? "Good" : "Strong";
  return (
    <div aria-live="polite" className="cmp-password-strength">
      <span className="cmp-password-strength-track">
        {[1, 2, 3, 4].map((level) => (
          <span
            aria-hidden="true"
            className={level <= score ? `is-active score-${score}` : ""}
            key={level}
          />
        ))}
      </span>
      <span>Password strength: {label}</span>
    </div>
  );
}

export function ClientRegistrationPage() {
  const [submitted, setSubmitted] = useState(false);
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [formError, setFormError] = useState("");
  const registration = useMutation({
    mutationFn: (body: {
      email: string;
      password: string;
      displayName: string;
      phone: string;
      propertyType: "RESIDENTIAL" | "COMMERCIAL" | "MIXED_USE";
      propertyCode: string;
    }) => apiPost<{ message: string }>("/auth/register", body),
    onSuccess: () => setSubmitted(true)
  });

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    if (password !== confirmPassword) {
      setFormError("Passwords do not match.");
      return;
    }
    setFormError("");
    const propertyType = String(form.get("propertyType") ?? "");
    if (propertyType !== "RESIDENTIAL" && propertyType !== "COMMERCIAL" && propertyType !== "MIXED_USE") {
      setFormError("Select a valid property type.");
      return;
    }
    registration.mutate({
      email: String(form.get("email") ?? "").trim(),
      password: String(form.get("password") ?? ""),
      displayName: String(form.get("displayName") ?? "").trim(),
      phone: String(form.get("phone") ?? "").trim(),
      propertyType,
      propertyCode: String(form.get("propertyCode") ?? "").trim()
    });
  }

  return (
    <AuthLayout
      description="Register with the community and property details provided to you."
      eyebrow="CLIENT REGISTRATION"
      title={submitted ? "Check your email" : "Create Your Client Account"}
      footnote={<><ShieldCheck size={14} /> Your account will be registered with {DEFAULT_ORGANIZATION.name}.</>}
    >
      {submitted
        ? <div className="cmp-feature-success" role="status">If the registration is eligible, account activation instructions will be sent to the supplied email.</div>
        : <>
            {formError ? <div className="cmp-feature-error" role="alert">{formError}</div> : null}
            <ErrorNotice error={registration.error} />
            <form className="cmp-feature-form cmp-login-form cmp-auth-registration-form" onSubmit={submit}>
              <label htmlFor="cmp-register-name">Full name
                <input autoComplete="name" className="cmp-form-control" id="cmp-register-name" maxLength={160} name="displayName" required />
              </label>
              <label htmlFor="cmp-register-email">Email address
                <input autoComplete="email" className="cmp-form-control" id="cmp-register-email" inputMode="email" maxLength={320} name="email" placeholder="name@example.com" required type="email" />
              </label>
              <div className="cmp-auth-organization" role="status">
                Community: <strong>{DEFAULT_ORGANIZATION.name}</strong>
              </div>
              <label htmlFor="cmp-register-phone">Phone number
                <input autoComplete="tel" className="cmp-form-control" id="cmp-register-phone" maxLength={32} name="phone" required type="tel" />
              </label>
              <label htmlFor="cmp-register-property-type">Property type
                <select className="cmp-form-control" defaultValue="" id="cmp-register-property-type" name="propertyType" required>
                  <option disabled value="">Select a property type</option>
                  <option value="RESIDENTIAL">Residential</option>
                  <option value="COMMERCIAL">Commercial</option>
                  <option value="MIXED_USE">Mixed use</option>
                </select>
              </label>
              <label htmlFor="cmp-register-property">
                Property / Unit Number
                <small>Enter the property code provided by your community.</small>
                <input autoComplete="address-line2" className="cmp-form-control" id="cmp-register-property" maxLength={40} name="propertyCode" required />
              </label>
              <PasswordField
                autoComplete="new-password"
                label="Password"
                minLength={12}
                name="register-password"
                onChange={(event) => setPassword(event.target.value)}
                placeholder="At least 12 characters"
                value={password}
              />
              <PasswordStrength password={password} />
              <PasswordField
                autoComplete="new-password"
                label="Confirm password"
                minLength={12}
                name="register-confirm-password"
                onChange={(event) => setConfirmPassword(event.target.value)}
                required
                value={confirmPassword}
              />
              <label className="cmp-auth-terms">
                <input name="acceptTerms" required type="checkbox" />
                <span>I accept the Terms and Conditions.</span>
              </label>
              <Button className="w-full cmp-auth-primary-button" disabled={registration.isPending} type="submit">
                {registration.isPending
                  ? <><LoaderCircle aria-hidden="true" className="cmp-auth-spinner" size={17} /> Creating account...</>
                  : <><Check aria-hidden="true" size={17} /> Create Account</>}
              </Button>
            </form>
          </>}
      <div className="cmp-auth-links"><Link to="/login"><ArrowLeft size={14} /> Back to Login</Link></div>
    </AuthLayout>
  );
}

export function PasswordRecoveryPage({ resendActivation = false }: { resendActivation?: boolean }) {
  const [submitted, setSubmitted] = useState(false);
  const path = resendActivation ? "/auth/activation/resend" : "/auth/password/forgot";
  const action = useMutation({
    mutationFn: (body: { organizationSlug: string; email: string }) =>
      apiPost<{ message: string }>(path, body),
    onSuccess: () => setSubmitted(true)
  });
  const title = resendActivation ? "Resend activation" : "Forgot Password";

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const email = String(form.get("email") ?? "").trim();
    action.mutate({
      organizationSlug: String(form.get("organizationSlug") ?? "").trim(),
      email
    });
  }

  return (
    <AuthLayout
      description={resendActivation
        ? "Request a fresh account activation link."
        : "Enter your email and community details. If your account is eligible, we’ll send a secure reset link."}
      eyebrow="ACCOUNT RECOVERY"
      title={title}
      footnote={<><ShieldCheck size={14} /> Reset links expire and can only be used once.</>}
    >
      {submitted
        ? <div className="cmp-feature-success" role="status">
            If the account is eligible, instructions will be sent to the supplied email address.
            <Button className="cmp-auth-secondary-button" disabled={action.isPending} onClick={() => setSubmitted(false)} type="button">
              Resend instructions
            </Button>
          </div>
        : <>
            <ErrorNotice error={action.error} />
            <form className="cmp-feature-form cmp-login-form" onSubmit={submit}>
              <label htmlFor="cmp-recovery-email">Email address
                <input autoComplete="email" className="cmp-form-control" id="cmp-recovery-email" inputMode="email" maxLength={320} name="email" placeholder="Enter your email address" required type="email" />
              </label>
              <label htmlFor="cmp-recovery-organization">
                Community slug
                <small>The default community is prefilled. Change it only if your account belongs to another existing organization.</small>
                <input autoComplete="organization" className="cmp-form-control" defaultValue={DEFAULT_ORGANIZATION.slug} id="cmp-recovery-organization" maxLength={80} name="organizationSlug" required />
              </label>
              <Button className="w-full cmp-auth-primary-button" disabled={action.isPending} type="submit">
                {action.isPending ? <><LoaderCircle aria-hidden="true" className="cmp-auth-spinner" size={17} /> Sending link...</> : "Send Reset Link"}
              </Button>
            </form>
          </>}
      <div className="cmp-auth-links"><Link to="/login"><ArrowLeft size={14} /> Back to Login</Link></div>
    </AuthLayout>
  );
}

export function PasswordResetPage() {
  const location = useLocation();
  const navigate = useNavigate();
  const toast = useToast();
  const resetData = new URLSearchParams(location.hash.slice(1));
  const organizationSlug = resetData.get("organizationSlug") ?? "";
  const token = resetData.get("token") ?? "";
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [localError, setLocalError] = useState("");
  useEffect(() => {
    window.history.replaceState(null, "", location.pathname);
  }, [location.pathname]);
  const reset = useMutation({
    mutationFn: () => apiPost<{ message: string }>("/auth/password/reset", { organizationSlug, token, password }),
    onSuccess: () => {
      toast({ tone: "success", title: "Password reset", detail: "Sign in with your new password." });
      navigate("/login", { replace: true });
    }
  });

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!organizationSlug || !token) {
      setLocalError("This reset link is incomplete. Request a new password reset email.");
      return;
    }
    if (password !== confirmPassword) {
      setLocalError("Passwords do not match.");
      return;
    }
    setLocalError("");
    reset.mutate();
  }

  return (
    <AuthLayout
      description="Choose a new password for your community account."
      eyebrow="ACCOUNT RECOVERY"
      title="Set a new password"
      footnote={<><ShieldCheck size={14} /> Choose a unique password you do not use elsewhere.</>}
    >
      {localError ? <div className="cmp-feature-error" role="alert">{localError}</div> : null}
      <ErrorNotice error={reset.error} />
      <form className="cmp-feature-form cmp-login-form" onSubmit={submit}>
        <PasswordField autoComplete="new-password" label="New password" minLength={12} name="reset-password" onChange={(event) => setPassword(event.target.value)} placeholder="At least 12 characters" value={password} />
        <PasswordStrength password={password} />
        <PasswordField autoComplete="new-password" label="Confirm password" minLength={12} name="reset-confirm-password" onChange={(event) => setConfirmPassword(event.target.value)} value={confirmPassword} />
        <Button className="w-full cmp-auth-primary-button" disabled={reset.isPending} type="submit">
          {reset.isPending ? <><LoaderCircle aria-hidden="true" className="cmp-auth-spinner" size={17} /> Updating...</> : "Update Password"}
        </Button>
      </form>
      <div className="cmp-auth-links"><Link to="/login"><ArrowLeft size={14} /> Back to Login</Link></div>
    </AuthLayout>
  );
}

export function EmailChangeVerificationPage() {
  const location = useLocation();
  const navigate = useNavigate();
  const toast = useToast();
  const verificationData = new URLSearchParams(location.hash.slice(1));
  const organizationSlug = verificationData.get("organizationSlug") ?? "";
  const token = verificationData.get("token") ?? "";
  const verify = useMutation({
    mutationFn: () => apiPost<{ message: string }>("/auth/email/verify", { organizationSlug, token }),
    onSuccess: () => {
      toast({ tone: "success", title: "Email verified", detail: "Sign in with your updated email address." });
      navigate("/login", { replace: true });
    }
  });
  useEffect(() => {
    window.history.replaceState(null, "", location.pathname);
  }, [location.pathname]);

  return (
    <AuthLayout
      description="Confirm the new email address for your account."
      eyebrow="EMAIL VERIFICATION"
      title="Verify your email"
      footnote={<><ShieldCheck size={14} /> This verification link expires and can only be used once.</>}
    >
      <ErrorNotice error={verify.error} />
      {!organizationSlug || !token
        ? <div className="cmp-feature-error" role="alert">This verification link is incomplete or has expired. Request the email change again from account settings.</div>
        : <form
            className="cmp-feature-form cmp-login-form"
            onSubmit={(event) => {
              event.preventDefault();
              verify.mutate();
            }}
          >
            <p>Confirm the address by continuing. You may need to sign in again after verification.</p>
            <Button className="w-full cmp-auth-primary-button" disabled={verify.isPending} type="submit">
              {verify.isPending ? "Verifying..." : "Verify email address"}
            </Button>
          </form>}
      <div className="cmp-auth-links"><Link to="/login"><ArrowLeft size={14} /> Back to Login</Link></div>
    </AuthLayout>
  );
}
