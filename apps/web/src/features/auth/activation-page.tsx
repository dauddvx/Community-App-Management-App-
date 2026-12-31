import { useMutation } from "@tanstack/react-query";
import { ArrowLeft, ShieldCheck } from "lucide-react";
import { type FormEvent, useEffect, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { Button } from "../../components/ui/button.js";
import { apiPost } from "../../services/cmp-api.js";
import { ErrorNotice } from "../../components/feature-page.js";
import { AuthLayout } from "./auth-layout.js";
import { PasswordField } from "./password-field.js";

export function ActivationPage() {
  const location = useLocation();
  const navigate = useNavigate();
  const [organizationSlug] = useState(
    () => new URLSearchParams(location.hash.slice(1)).get("organizationSlug") ?? ""
  );
  const [token] = useState(
    () => new URLSearchParams(location.hash.slice(1)).get("token") ?? ""
  );
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [passwordError, setPasswordError] = useState("");
  const activate = useMutation({
    mutationFn: (submittedPassword: string) =>
      apiPost("/auth/activate", { organizationSlug, token, password: submittedPassword }),
    onSuccess: () => navigate("/login", { replace: true })
  });

  useEffect(() => {
    window.history.replaceState(null, "", location.pathname);
  }, [location.pathname]);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const submittedPassword = String(form.get("activate-password") ?? "");
    const submittedConfirmPassword = String(form.get("activate-confirm-password") ?? "");
    if (submittedPassword !== submittedConfirmPassword) {
      setPasswordError("Passwords do not match.");
      return;
    }
    if (!organizationSlug || !token) {
      setPasswordError("This activation link is missing required information. Ask your administrator to resend it.");
      return;
    }
    setPasswordError("");
    activate.mutate(submittedPassword);
  }

  return (
    <AuthLayout
      description="Create a secure password to activate your community account."
      eyebrow="ACCOUNT ACTIVATION"
      title="Set your password"
      footnote={<><ShieldCheck size={14} /> Use at least 12 characters. Your password is stored securely.</>}
    >
        {passwordError ? <div className="cmp-feature-error" role="alert">{passwordError}</div> : null}
        <ErrorNotice error={activate.error} />
        <form className="cmp-feature-form cmp-login-form" onSubmit={submit}>
          <PasswordField autoComplete="new-password" label="New password" minLength={12} name="activate-password" onChange={(event) => setPassword(event.target.value)} placeholder="At least 12 characters" value={password} />
          <PasswordField autoComplete="new-password" label="Confirm password" minLength={12} name="activate-confirm-password" onChange={(event) => setConfirmPassword(event.target.value)} value={confirmPassword} />
          <Button className="w-full cmp-auth-primary-button" disabled={activate.isPending} type="submit">
            {activate.isPending ? "Activating..." : "Activate account"}
          </Button>
        </form>
        <div className="cmp-auth-links"><Link to="/login"><ArrowLeft size={14} /> Back to Login</Link></div>
    </AuthLayout>
  );
}
