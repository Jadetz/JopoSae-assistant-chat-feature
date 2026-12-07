import {
  THANKS_PHRASES,
  AGREE_WORDS,
  FILLER_WORDS,
  GREETING_WORDS,
  QUESTION_WORDS,
} from "./wordRules.js";

// "Makasiiih, Kak!! 🙏" -> "makasih kak". Also used to group unanswered questions.
const cleanText = (text) =>
  text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/(\p{L})\1+/gu, "$1")
    .replace(/\s+/g, " ")
    .trim();

// Whole words only: the spaces keep "ya" from matching inside "biaya".
const containsPhrase = (cleaned, phrases) =>
  phrases.some((phrase) => ` ${cleaned} `.includes(` ${phrase} `));

// An agreement or a greeting stands alone: "baik kak" is one, "baik saya mau daftar" is not.
const standsAlone = (cleaned, knownWords) => {
  const words = cleaned.split(" ");
  const allKnown = words.every(
    (word) => knownWords.includes(word) || FILLER_WORDS.includes(word),
  );
  return allKnown && words.some((word) => knownWords.includes(word));
};

const KEYWORDS = ["layanan", "admin"];

// "layanan" or "admin" when that is all the customer typed, else null. "Admin!" and "admin kak"
// count; "admin belum bales" is a message about the admin, not a request for one.
const findKeyword = (text) => {
  const cleaned = cleanText(text);
  return KEYWORDS.find((keyword) => standsAlone(cleaned, [keyword])) ?? null;
};

// The category of a message that is not a menu number or a keyword: thanks, agree, greeting, or
// not_in_list for everything else.
// Questions are checked first, so "makasih kak, biayanya berapa?" is never answered as a thank you.
const classifyMessage = (text) => {
  const cleaned = cleanText(text);
  if (text.includes("?") || containsPhrase(cleaned, QUESTION_WORDS)) {
    return "not_in_list";
  }
  if (containsPhrase(cleaned, THANKS_PHRASES)) {
    return "thanks";
  }
  if (standsAlone(cleaned, AGREE_WORDS)) {
    return "agree";
  }
  if (standsAlone(cleaned, GREETING_WORDS)) {
    return "greeting";
  }
  return "not_in_list";
};

export { cleanText, findKeyword, classifyMessage };
