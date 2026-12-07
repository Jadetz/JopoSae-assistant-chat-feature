// Words that tell what kind of message a customer sent outside the menu (PRD, "Aturan kata").
// Written the way cleanText leaves a message: lower case, no punctuation, no doubled letters.
// A new word goes here only; messageClassifier.js does not change.

const THANKS_PHRASES = Object.freeze([
  "makasih",
  "makasi",
  "terima kasih",
  "terimakasih",
  "trims",
  "thx",
  "thanks",
  "tengkyu",
  "mksh",
  "matur nuwun",
  "suwun",
  "nuhun",
  "hatur nuhun",
  "tarimo kasih",
  "thank you",
  "josjis",
]);

const AGREE_WORDS = Object.freeze([
  "oke",
  "ok",
  "siap",
  "sip",
  "baik",
  "iya",
  "ya",
  "noted",
  "mantap",
  "okai",
  "shap",
]);

// Allowed beside an agree word without changing its meaning: "baik kak", "oke min".
const FILLER_WORDS = Object.freeze([
  "kak",
  "min",
  "mas",
  "mbak",
  "pak",
  "bu",
  "bang",
  "cok",
  "su",
  "om",
  "bolo",
]);

// A message made of these only, or with a word like "kak", gets the main menu. "menu" is no greeting,
// but it asks for the same thing.
const GREETING_WORDS = Object.freeze([
  "halo",
  "helo",
  "hai",
  "hi",
  "hei",
  "hey",
  "p",
  "asalamualaikum",
  "asalamu",
  "alaikum",
  "selamat",
  "pagi",
  "siang",
  "sore",
  "malam",
  "permisi",
  "punten",
  "menu",
]);

const QUESTION_WORDS = Object.freeze([
  "berapa",
  "brp",
  "gimana",
  "gmn",
  "bagaimana",
  "apa",
  "apakah",
  "kapan",
  "bisa",
  "kenapa",
  "siapa",
  "mana",
  "dimana",
]);

export {
  THANKS_PHRASES,
  AGREE_WORDS,
  FILLER_WORDS,
  GREETING_WORDS,
  QUESTION_WORDS,
};
