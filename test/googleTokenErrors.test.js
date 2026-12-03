import { test } from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import { OAuth2Client } from "google-auth-library";
import { reasonForVerifyError } from "../src/lib/googleTokenErrors.js";

// Real google-auth-library checks against tokens signed with a local RSA key, so a library
// update that rewords a message fails here instead of silently turning a clock alarm into a warning.
const AUDIENCE = "test-client-id.apps.googleusercontent.com";
const KID = "test-key";
const REASONS = [
  "certs_unavailable",
  "not_yet_valid",
  "too_far_future",
  "expired",
  "wrong_audience",
  "wrong_issuer",
  "bad_signature",
  "unknown_key",
  "unknown",
];

const { privateKey, publicKey } = generateKeyPairSync("rsa", {
  modulusLength: 2048,
});
const otherKeys = generateKeyPairSync("rsa", { modulusLength: 2048 });
const publicPem = publicKey.export({ type: "spki", format: "pem" });
const client = new OAuth2Client();

const nowSeconds = () => Math.floor(Date.now() / 1000);

const base64url = (value) =>
  Buffer.from(JSON.stringify(value)).toString("base64url");

const makeToken = (claims, { kid = KID, key = privateKey } = {}) => {
  const header = base64url({ alg: "RS256", typ: "JWT", kid });
  const payload = base64url({
    iss: "https://accounts.google.com",
    aud: AUDIENCE,
    sub: "1234567890",
    email: "someone@example.com",
    iat: nowSeconds(),
    exp: nowSeconds() + 3600,
    ...claims,
  });
  const signature = sign(
    "RSA-SHA256",
    Buffer.from(`${header}.${payload}`),
    key,
  );
  return `${header}.${payload}.${signature.toString("base64url")}`;
};

// Resolves to the reason the library's error maps to, or "valid" when the token passes
const reasonFor = async (token) => {
  try {
    await client.verifySignedJwtWithCertsAsync(
      token,
      { [KID]: publicPem },
      AUDIENCE,
      client.issuers,
    );
    return "valid";
  } catch (err) {
    return reasonForVerifyError(err);
  }
};

const cases = [
  { name: "junk text", token: () => "not-a-token", expected: "unknown" },
  { name: "two segments", token: () => "abc.def", expected: "unknown" },
  {
    name: "unknown kid",
    token: () => makeToken({}, { kid: "other-key" }),
    expected: "unknown_key",
  },
  {
    name: "wrong signature",
    token: () => makeToken({}, { key: otherKeys.privateKey }),
    expected: "bad_signature",
  },
  {
    name: "other audience",
    token: () => makeToken({ aud: "another-app.apps.googleusercontent.com" }),
    expected: "wrong_audience",
  },
  {
    name: "other issuer",
    token: () => makeToken({ iss: "https://evil.example.com" }),
    expected: "wrong_issuer",
  },
  {
    name: "expired",
    token: () =>
      makeToken({ iat: nowSeconds() - 7200, exp: nowSeconds() - 3600 }),
    expected: "expired",
  },
  {
    name: "iat in the future",
    token: () =>
      makeToken({ iat: nowSeconds() + 600, exp: nowSeconds() + 4200 }),
    expected: "not_yet_valid",
  },
  {
    name: "exp too far ahead",
    token: () => makeToken({ exp: nowSeconds() + 2 * 86400 }),
    expected: "too_far_future",
  },
  { name: "valid token", token: () => makeToken({}), expected: "valid" },
];

for (const { name, token, expected } of cases) {
  test(`${name} -> ${expected}`, async () => {
    assert.equal(await reasonFor(token()), expected);
  });
}

test("Google unreachable -> certs_unavailable", async () => {
  const offlineClient = new OAuth2Client();
  offlineClient.transporter.request = async () => {
    throw new Error("getaddrinfo ENOTFOUND www.googleapis.com");
  };
  let reason = "valid";
  try {
    await offlineClient.verifyIdToken({
      idToken: makeToken({}),
      audience: AUDIENCE,
    });
  } catch (err) {
    reason = reasonForVerifyError(err);
  }
  assert.equal(reason, "certs_unavailable");
});

test("the reason is always one of the fixed list, never a piece of the message", () => {
  const token = makeToken({});
  const inputs = [
    new Error(`Invalid token signature: ${token}`),
    new Error(`Token used too late, 1 > 0: {"email":"someone@example.com"}`),
    new Error(`Something new: ${token}`),
    new Error(""),
    { message: 42 },
    "a plain string",
    null,
    undefined,
  ];
  for (const input of inputs) {
    const reason = reasonForVerifyError(input);
    assert.ok(REASONS.includes(reason), `unexpected reason ${reason}`);
  }
});
