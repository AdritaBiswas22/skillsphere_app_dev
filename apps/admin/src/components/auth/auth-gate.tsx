"use client";

import { AlertCircle, Loader2 } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { type ReactNode, useEffect } from "react";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import type { SignedOutReason } from "@/lib/auth/auth-client";
import { getAuthClient, useAuthState } from "@/lib/auth/browser-auth";
import { problemMessage } from "@/lib/auth/messages";
import { type LoginReason, loginHref } from "@/lib/auth/redirect";

function loginTarget(path: string, reason: SignedOutReason): string {
  if (reason === "signed-out" || reason === "signout-incomplete") {
    return loginHref(null, reason);
  }
  const loginReason: LoginReason | null = reason === "expired" ? reason : null;
  return loginHref(path, loginReason);
}

function FullPageStatus({ text }: { text: string }) {
  return (
    <output
      aria-live="polite"
      className="text-muted-foreground flex flex-1 items-center justify-center gap-2 p-6 text-sm"
    >
      <Loader2 className="size-4 animate-spin" aria-hidden />
      {text}
    </output>
  );
}

/**
 * Shows its children only to a signed-in administrator. The page itself holds
 * no data: everything comes from the API with the in-memory access token, so
 * this gate is about the screen, and the API is what actually protects data.
 */
// Dashboard door: only a signed-in admin can enter
// This part stands around every admin page
export function AuthGate({ children }: { children: ReactNode }) {
  const auth = useAuthState();
  const router = useRouter();
  const pathname = usePathname();

  useEffect(() => {
    if (auth.status === "unknown") void getAuthClient().restore();
  }, [auth.status]);

  const signedOutReason = auth.status === "signed-out" ? auth.reason : null;
  useEffect(() => {
    // Not signed in? Go to the sign-in page
    if (signedOutReason !== null) {
      router.replace(loginTarget(pathname, signedOutReason));
    }
  }, [signedOutReason, pathname, router]);

  // Signed in: show the page
  if (auth.status === "signed-in") return children;

  if (auth.status === "unavailable") {
    return (
      <div className="flex flex-1 items-center justify-center p-6">
        <Card className="w-full max-w-md" role="alert">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <AlertCircle className="text-destructive size-4" aria-hidden />
              Can’t check your session
            </CardTitle>
            <CardDescription>{problemMessage(auth.problem)}</CardDescription>
          </CardHeader>
          <CardContent />
          <CardFooter className="gap-2">
            <Button onClick={() => void getAuthClient().restore()}>
              Try again
            </Button>
            <Button variant="outline" asChild>
              <Link href="/login">Go to sign-in</Link>
            </Button>
          </CardFooter>
        </Card>
      </div>
    );
  }

  return (
    <FullPageStatus
      text={
        auth.status === "signed-out"
          ? "Redirecting to sign-in…"
          : "Checking your session…"
      }
    />
  );
}
