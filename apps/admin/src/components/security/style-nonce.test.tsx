import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { createNonce } from "@/lib/security/csp";
import { shareStyleNonce, StyleNonce } from "./style-nonce";

function addScript(nonce: string) {
  const script = document.createElement("script");
  script.setAttribute("nonce", nonce);
  document.head.append(script);
  return script;
}

function OpenDialog({ open }: { open: boolean }) {
  return (
    <AlertDialog open={open}>
      <AlertDialogContent>
        <AlertDialogTitle>Confirm</AlertDialogTitle>
        <AlertDialogDescription>Test dialog</AlertDialogDescription>
      </AlertDialogContent>
    </AlertDialog>
  );
}

beforeEach(() => {
  globalThis.__webpack_nonce__ = undefined;
  document.head.querySelectorAll("script, style").forEach((el) => el.remove());
});

afterEach(() => {
  cleanup();
  globalThis.__webpack_nonce__ = undefined;
  document.head.querySelectorAll("script, style").forEach((el) => el.remove());
});

describe("shareStyleNonce", () => {
  it("copies the page's script nonce to the global the style library reads", () => {
    const nonce = createNonce();
    addScript(nonce);
    expect(shareStyleNonce()).toBe(nonce);
    expect(globalThis.__webpack_nonce__).toBe(nonce);
  });

  it("does nothing on a page without a nonce", () => {
    expect(shareStyleNonce()).toBeUndefined();
    expect(globalThis.__webpack_nonce__).toBeUndefined();
  });

  it.each(["", "short", "abc def ghi jkl mno pqr", "'nonce-x'; style-src *"])(
    "ignores a value that isn't a nonce: %j",
    (value) => {
      addScript(value);
      expect(shareStyleNonce()).toBeUndefined();
      expect(globalThis.__webpack_nonce__).toBeUndefined();
    },
  );

  it("the component sets it after mounting if the module ran too early", () => {
    const nonce = createNonce();
    addScript(nonce);
    render(<StyleNonce />);
    expect(globalThis.__webpack_nonce__).toBe(nonce);
  });
});

describe("dialog scroll-lock style", () => {
  it("carries the page nonce on every open, and is removed on every close", () => {
    const nonce = createNonce();
    addScript(nonce);
    render(<StyleNonce />);

    const { rerender } = render(<OpenDialog open={false} />);
    for (let cycle = 0; cycle < 3; cycle++) {
      rerender(<OpenDialog open />);
      expect(screen.getByRole("alertdialog")).toBeTruthy();
      const styles = [...document.head.querySelectorAll("style")];
      expect(styles.length).toBeGreaterThan(0);
      for (const style of styles) {
        expect(style.getAttribute("nonce")).toBe(nonce);
      }
      expect(document.body.hasAttribute("data-scroll-locked")).toBe(true);

      rerender(<OpenDialog open={false} />);
      expect(document.head.querySelectorAll("style")).toHaveLength(0);
      expect(document.body.hasAttribute("data-scroll-locked")).toBe(false);
    }
  });
});
