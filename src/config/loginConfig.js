// Which Google accounts may sign in, from .env, checked once when the API starts.
// With neither key set, anyone with a Google account would pass the domain check, so the API
// refuses to start. On a laptop too: an exception for development could travel to the server.

const loginConfig = Object.freeze({
  allowedDomain: process.env.ALLOWED_GOOGLE_DOMAIN?.trim() ?? "",
  allowGmail: process.env.ALLOW_GMAIL_ACCOUNTS?.trim() === "true",
});

if (loginConfig.allowedDomain === "" && !loginConfig.allowGmail) {
  throw new Error(
    "Set ALLOWED_GOOGLE_DOMAIN, or ALLOW_GMAIL_ACCOUNTS=true, so not every Google account may sign in",
  );
}

export { loginConfig };
