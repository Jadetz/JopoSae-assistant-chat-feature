import { OAuth2Client } from "google-auth-library";
import { reasonForVerifyError } from "../../lib/googleTokenErrors.js";
const CLIENT_ID = process.env.GOOGLE_CLIENT_ID?.trim();

// Without an audience, verifyIdToken accepts ID tokens issued to ANY Google app,
// so a token from another site would sign in here. Refuse to start instead.
if (!CLIENT_ID) {
  throw new Error(
    "GOOGLE_CLIENT_ID is empty. Set it in .env before starting the API.",
  );
}

const client = new OAuth2Client();

// Returns { payload } when the token was issued to this app, or { reason } when it was refused.
// The error is not logged; its message can echo the whole token or its payload (email, sub).
const verifyGoogleIdToken = async (idToken) => {
  try {
    const ticket = await client.verifyIdToken({ idToken, audience: CLIENT_ID });
    return {
      payload: ticket.getPayload(),
    };
  } catch (err) {
    return {
      reason: reasonForVerifyError(err),
    };
  }
};

export { verifyGoogleIdToken };
