import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ShieldCheck } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ErrorNotice } from "../../components/feature-page.js";
import { Button } from "../../components/ui/button.js";
import { useToast } from "../../components/ui/toast.js";
import { ApiRequestError, signIn } from "../../services/cmp-api.js";
import { AuthLayout } from "./auth-layout.js";
import { PasswordField } from "./password-field.js";
import { DEFAULT_ORGANIZATION } from "@cmp/contracts";

export function LoginPage({ authError }: { authError?: unknown }) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const toast = useToast();
  const [organizationSlug, setOrganizationSlug] = useState<string>(DEFAULT_ORGANIZATION.slug);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const login = useMutation({
    mutationFn: signIn,
    onSuccess: async (user) => {
      queryClient.removeQueries({ predicate: (query) => query.queryKey[0] !== "auth" });
      queryClient.setQueryData(["auth", "me"], user);
      toast({ tone: "success", title: "Signed in", detail: "Your workspace is ready." });
      navigate("/dashboard", { replace: true });
    }
  });

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    login.mutate({ organizationSlug, email, password });
  }

  return (
    <AuthLayout
      description="Sign in to manage your community maintenance workspace."
      eyebrow="SECURE COMMUNITY WORKSPACE"
      title="Welcome back"
      footnote={<><ShieldCheck size={14} /> Your session is protected with secure, HttpOnly cookies.</>}
    >
        {authError && !(authError instanceof ApiRequestError && authError.status === 401)
          ? <ErrorNotice error={authError} />
          : null}
        <ErrorNotice error={login.error} />
        <form className="cmp-feature-form cmp-login-form" onSubmit={submit}>
          <label htmlFor="cmp-login-organization">
            Community slug
            <input
              autoComplete="organization"
              className="cmp-form-control"
              id="cmp-login-organization"
              onChange={(event) => setOrganizationSlug(event.target.value)}
              placeholder={DEFAULT_ORGANIZATION.slug}
              required
              value={organizationSlug}
            />
          </label>
          <label>
            Email address or username
            <input
              autoComplete="username"
              className="cmp-form-control"
              onChange={(event) => setEmail(event.target.value)}
              required
              type="text"
              value={email}
              placeholder="Enter your email or username"
            />
          </label>
          <PasswordField
            autoComplete="current-password"
            label="Password"
            name="password"
            onChange={(event) => setPassword(event.target.value)}
            placeholder="Enter your password"
            value={password}
          />
          <div className="cmp-auth-options">
            <label className="cmp-auth-checkbox">
              <input autoComplete="on" name="rememberMe" type="checkbox" />
              <span>Remember me</span>
            </label>
            <Link to="/forgot-password">Forgot password?</Link>
          </div>
          <Button className="w-full cmp-auth-primary-button" disabled={login.isPending} type="submit">
            {login.isPending ? "Signing in..." : "Sign in"}
          </Button>
        </form>
        <div className="cmp-auth-links">
          <Link to="/resend-activation">Resend activation email</Link>
        </div>
        <p className="cmp-auth-register-link">New to your community portal? <Link to="/register">Register as a client</Link></p>
    </AuthLayout>
  );
}
