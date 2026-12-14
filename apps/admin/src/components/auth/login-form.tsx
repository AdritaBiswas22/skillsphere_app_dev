"use client";

import { AlertCircle, Eye, EyeOff, Info, Loader2 } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { AuthError } from "@/lib/auth/auth-client";
import { getAuthClient, useAuthState } from "@/lib/auth/browser-auth";
import { loginReasonMessage, signInErrorMessage } from "@/lib/auth/messages";
import { parseLoginReason, safeNextPath } from "@/lib/auth/redirect";

/** A deliberately simple shape check; the API does the real validation. */
const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

interface FieldErrors {
  email?: string;
  password?: string;
}

function validate(email: string, password: string): FieldErrors {
  const errors: FieldErrors = {};
  if (!email.trim()) errors.email = "Enter your email address.";
  else if (!EMAIL_SHAPE.test(email.trim()) || email.trim().length > 254) {
    errors.email = "Enter a valid email address.";
  }
  if (!password) errors.password = "Enter your password.";
  else if (password.length > 128) {
    errors.password = "The password is too long.";
  }
  return errors;
}

export function LoginForm() {
  const router = useRouter();
  const params = useSearchParams();
  const next = safeNextPath(params.get("next"));
  const reason = parseLoginReason(params.get("reason"));
  const auth = useAuthState();

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [pending, setPending] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [retryingSignOut, setRetryingSignOut] = useState(false);
  const submitting = useRef(false);

  // Already signed in (in this tab): go straight to the dashboard.
  useEffect(() => {
    if (auth.status === "signed-in") router.replace(next);
  }, [auth.status, next, router]);

  // Sign in button: what it does
  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    // Do not load the page again
    event.preventDefault();
    // Stop a double click
    if (submitting.current) return;
    // Check: is there an email and a password?
    const errors = validate(email, password);
    setFieldErrors(errors);
    setFormError(null);
    if (errors.email || errors.password) return;

    submitting.current = true;
    setPending(true);
    try {
      // Sign in on the server
      await getAuthClient().signIn(email.trim(), password);
      // Remove the password from the memory
      setPassword("");
      // Open the dashboard
      router.replace(next);
    } catch (error) {
      // Wrong data: show an error
      setFormError(
        signInErrorMessage(
          error instanceof AuthError ? error.kind : "unexpected",
        ),
      );
    } finally {
      submitting.current = false;
      setPending(false);
    }
  }

  async function retrySignOut() {
    setRetryingSignOut(true);
    const { serverConfirmed } = await getAuthClient().signOut();
    setRetryingSignOut(false);
    if (serverConfirmed) router.replace("/login?reason=signed-out");
  }

  const notice = reason ? loginReasonMessage(reason) : null;

  return (
    <Card className="w-full max-w-sm">
      <CardHeader>
        <CardTitle>
          <h1 className="font-heading text-lg font-semibold">
            SkillSphere Admin
          </h1>
        </CardTitle>
        <CardDescription>
          Sign in with your administrator account.
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4">
        {notice && (
          <Alert role="note">
            {notice.tone === "warning" ? <AlertCircle /> : <Info />}
            <AlertDescription>
              {notice.text}
              {reason === "signout-incomplete" && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="mt-2"
                  disabled={retryingSignOut}
                  onClick={() => void retrySignOut()}
                >
                  {retryingSignOut ? "Signing out…" : "Try signing out again"}
                </Button>
              )}
            </AlertDescription>
          </Alert>
        )}

        {formError && (
          <Alert variant="destructive" role="alert">
            <AlertCircle />
            <AlertDescription>{formError}</AlertDescription>
          </Alert>
        )}

        <form
          className="grid gap-4"
          noValidate
          onSubmit={(event) => void onSubmit(event)}
          aria-busy={pending}
        >
          <div className="grid gap-1.5">
            <Label htmlFor="email">Email</Label>
            <Input
              id="email"
              name="email"
              type="email"
              autoComplete="username"
              inputMode="email"
              autoCapitalize="none"
              spellCheck={false}
              maxLength={254}
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              aria-invalid={fieldErrors.email ? true : undefined}
              aria-describedby={fieldErrors.email ? "email-error" : undefined}
              disabled={pending}
            />
            {fieldErrors.email && (
              <p id="email-error" className="text-destructive text-sm">
                {fieldErrors.email}
              </p>
            )}
          </div>

          <div className="grid gap-1.5">
            <Label htmlFor="password">Password</Label>
            <div className="relative">
              <Input
                id="password"
                name="password"
                type={showPassword ? "text" : "password"}
                autoComplete="current-password"
                maxLength={128}
                className="pr-9"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                aria-invalid={fieldErrors.password ? true : undefined}
                aria-describedby={
                  fieldErrors.password ? "password-error" : undefined
                }
                disabled={pending}
              />
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                className="absolute top-0.5 right-0.5"
                aria-label={showPassword ? "Hide password" : "Show password"}
                aria-pressed={showPassword}
                aria-controls="password"
                onClick={() => setShowPassword((shown) => !shown)}
                disabled={pending}
              >
                {showPassword ? <EyeOff /> : <Eye />}
              </Button>
            </div>
            {fieldErrors.password && (
              <p id="password-error" className="text-destructive text-sm">
                {fieldErrors.password}
              </p>
            )}
          </div>

          {/* Sign in button */}
          {/* A submit button. It is off while signing in */}
          <Button type="submit" size="lg" disabled={pending}>
            {/* The small turning icon */}
            {pending && <Loader2 className="animate-spin" aria-hidden />}
            {/* The text changes while waiting */}
            {pending ? "Signing in…" : "Sign in"}
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}
