import { describe, expect, it } from "vitest";
import {
  failureModalKeys,
  noticeGuidanceKey,
  noticeReasonKey,
  recoveryFailureClass,
  retryBlockedKey,
} from "./paymentRecovery";
import { ko } from "../i18n/locales/ko";
import { en } from "../i18n/locales/en";

const text = (dict: Record<string, unknown>, key: string) =>
  key.split(".").reduce<unknown>((o, k) => (o as Record<string, unknown>)?.[k], dict) as string;

describe("no payment method on file", () => {
  it("says there is no method, not that 'the registered method' or 'this method' failed", () => {
    // The modal's second line is the instruction (add a card); the first says why.
    const keys = [
      noticeReasonKey("no_payment_method"),
      retryBlockedKey("no_payment_method"),
      failureModalKeys("no_payment_method")[0],
    ];
    for (const k of keys) {
      expect(text(ko, k)).toMatch(/결제수단이 없/);
      expect(text(en, k)).toMatch(/no payment method/i);
      expect(text(ko, k)).not.toMatch(/등록된 결제수단으로|이 결제수단으로는/);
    }
  });

  it("tells them to add a card in the modal", () => {
    expect(text(ko, failureModalKeys("no_payment_method")[1])).toMatch(/카드를 추가/);
  });

  it("does not tell a member with no method to pick a different one", () => {
    expect(noticeGuidanceKey("no_payment_method")).toBeNull();
    expect(noticeGuidanceKey("declined_generic")).toBe("paymentRecovery.noticeGuidance");
  });

  it("keeps 'this method cannot be charged' for a method that failed for good", () => {
    expect(retryBlockedKey("method_unusable")).toBe("paymentRecovery.blockedNeedsMethod");
  });

  it("reads a renewal with no method from the refusal: it made no attempt, so the API sends no failure_class", () => {
    // billing services: a no-method renewal records no attempt row, and the
    // recovery state's failure_class comes from the last failed attempt.
    expect(recoveryFailureClass({ failure_class: null, retry_blocked_reason: "no_payment_method" })).toBe(
      "no_payment_method",
    );
    // A real attempt's reason is kept, even once the card was removed.
    expect(
      recoveryFailureClass({ failure_class: "insufficient_funds", retry_blocked_reason: "no_payment_method" }),
    ).toBe("insufficient_funds");
    expect(recoveryFailureClass({ failure_class: null, retry_blocked_reason: "cooldown" })).toBeNull();
  });
});
