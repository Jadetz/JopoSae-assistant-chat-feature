import { randomInt } from "node:crypto";

// The short code of a consultation ("K7Q2"). The customer sends it along on WhatsApp, and the
// admin types it into the WhatsApp search box. Migration 006 checks the same pattern.
// No I, L, O, U, 0 or 1: they get misread. The first character is a letter, so a search for the
// code never matches a price or a time. It is a search word, not a secret: nothing opens with it.
const LETTERS = "ABCDEFGHJKMNPQRSTVWXYZ";
const ALPHABET = `${LETTERS}23456789`;
const CODE_LENGTH = 4;

const pick = (characters) => characters[randomInt(characters.length)];

const generateRefCode = () => {
  let code = pick(LETTERS);
  while (code.length < CODE_LENGTH) {
    code += pick(ALPHABET);
  }
  return code;
};

export { generateRefCode };
