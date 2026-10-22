/**
 * The policy documents' ids. The texts themselves live in lib/policies and
 * load with the Terms & Policies screen; anything that only needs to name a
 * document (the sign-up agreements, a consent screen) imports from here.
 */
export type PolicyId = "privacy" | "third-party" | "terms-of-use" | "purchase-privacy" | "refund";

/**
 * The Terms of Service, referenced by id rather than spelled out at each call
 * site: the sign-up agreement sheet and the Terms & Policies detail page must
 * show the same document, so there is one copy (a separate sign-up summary
 * would drift from TRM-002).
 */
export const TERMS_OF_SERVICE = "terms-of-use" satisfies PolicyId;
