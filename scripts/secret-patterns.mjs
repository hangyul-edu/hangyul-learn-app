/** Shapes of credentials, never allowed in a bundle (check-build.mjs, native-build.mjs). */
export const SECRET_PATTERNS = [
  ["a private key", /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ["a Toss Payments secret key", /\b(?:live|test)_g?sk_\w{8}/],
  ["an AWS access key", /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/],
  ["an AI provider key", /\bsk-(?:ant-[\w-]{16}|(?:proj-)?[\w-]{32})/],
  ["a Stripe-style secret key", /\b[sr]k_(?:live|test)_\w{8}/],
  ["a GitHub token", /\bgh[pousr]_[0-9A-Za-z]{30}/],
  ["a SendGrid key", /\bSG\.[\w-]{16,}\.[\w-]{16,}/],
  ["a Slack token", /\bxox[abprs]-[A-Za-z0-9-]{8}/],
  ["a Google API key", /\bAIza[\w-]{35}/],
  ["a bearer token", /\bBearer [A-Za-z0-9._-]{30,}/],
  ["a database address", /\b(?:postgres(?:ql)?|mysql|redis|mongodb)(?:\+\w+)?:\/\/\S+@/],
];
