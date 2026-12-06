// The customer number as the dashboard may show it (KEPUTUSAN 33). The full number never
// leaves the API in stage 5; this is the only form sent to the browser.
//   phone (62...): "+62 812-••••-1934"   country code, 3 digits, hidden middle, last 4
//   phone (other): "+44••••1934"
//   LID:           "LID 2318••••4402 · bukan nomor HP"
// Too short to mask safely: only the last 4 digits, or nothing at all under 8 digits.

const HIDDEN = "••••";

const maskNumber = (number, idKind) => {
  const digits = String(number ?? "").replace(/\D/g, "");
  if (digits.length < 8) {
    return HIDDEN;
  }
  const lastFour = digits.slice(-4);
  if (idKind === "lid") {
    return `LID ${digits.slice(0, 4)}${HIDDEN}${lastFour} · bukan nomor HP`;
  }
  if (digits.length < 10) {
    return `${HIDDEN}${lastFour}`;
  }
  if (digits.startsWith("62")) {
    return `+62 ${digits.slice(2, 5)}-${HIDDEN}-${lastFour}`;
  }
  return `+${digits.slice(0, 2)}${HIDDEN}${lastFour}`;
};

export { maskNumber };
