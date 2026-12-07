import {
  THANKS_PHRASES,
  AGREE_WORDS,
  FILLER_WORDS,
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

// An agreement stands alone: "baik kak" is one, "baik saya mau daftar" is not.
const isAgreement = (cleaned) => {
  const words = cleaned.split(" ");
  const allKnown = words.every(
    (word) => AGREE_WORDS.includes(word) || FILLER_WORDS.includes(word),
  );
  return allKnown && words.some((word) => AGREE_WORDS.includes(word));
};

// The reply_kind for a message that is not a menu number or a keyword.
// Questions are checked first, so "makasih kak, biayanya berapa?" is never answered as a thank you.
const classifyMessage = (text) => {
  const cleaned = cleanText(text);
  if (text.includes("?") || containsPhrase(cleaned, QUESTION_WORDS)) {
    return "not_in_list";
  }
  if (containsPhrase(cleaned, THANKS_PHRASES)) {
    return "thanks";
  }
  if (isAgreement(cleaned)) {
    return "agree";
  }
  return "not_in_list";
};

export { cleanText, classifyMessage };
