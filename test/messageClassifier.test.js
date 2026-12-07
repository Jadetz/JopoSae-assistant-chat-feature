import { test } from "node:test";
import assert from "node:assert/strict";
import {
  cleanText,
  classifyMessage,
  findKeyword,
} from "../src/lib/messageClassifier.js";
import * as wordRules from "../src/lib/wordRules.js";

test("cleanText tidies a message", () => {
  assert.equal(cleanText("Makasiiih, Kak!! 🙏"), "makasih kak");
  assert.equal(cleanText("  OKE   min  "), "oke min");
  assert.equal(cleanText("Buka jam 08.00"), "buka jam 08 00");
  assert.equal(cleanText("🙏👍"), "");
});

// A word that cleanText would change can never match a cleaned message
test("every word in the lists is already clean", () => {
  for (const word of Object.values(wordRules).flat()) {
    assert.equal(cleanText(word), word);
  }
});

const EXAMPLES = {
  thanks: [
    "makasih kak",
    "oke makasih",
    "Makasiiih 🙏",
    "Terima kasih banyak infonya",
    "terimakasih",
    "mksh",
    "matur nuwun",
    "hatur nuhun kang",
    "suwun mas",
    "baik, terima kasih",
  ],
  agree: [
    "oke",
    "Okeee",
    "baik kak",
    "oke min",
    "siap",
    "iya",
    "ya pak",
    "Sip!",
  ],
  not_in_list: [
    "makasih kak, tapi biayanya berapa?",
    "makasih, bisa bayar bulanan",
    "oke?",
    "baik, tapi saya mau tanya dulu",
    "baik saya mau daftar",
    "biaya",
    "perbaikan jaringan",
    "biaya per siswa berapa kak",
    "kak",
    "",
    "🙏",
    "halo, saya mau daftar",
    "pagi ini buka",
  ],
  greeting: [
    "halo",
    "Haloo kak",
    "P",
    "Assalamu'alaikum",
    "Selamat pagi min",
    "permisi",
    "menu",
  ],
};

for (const [kind, messages] of Object.entries(EXAMPLES)) {
  for (const message of messages) {
    test(`"${message}" is ${kind}`, () => {
      assert.equal(classifyMessage(message), kind);
    });
  }
}

test("findKeyword only takes the keyword on its own", () => {
  for (const message of ["admin", "Admin!", "admin kak", " ADMIN "]) {
    assert.equal(findKeyword(message), "admin");
  }
  for (const message of ["layanan", "Layanan.", "layanan min"]) {
    assert.equal(findKeyword(message), "layanan");
  }
  for (const message of ["admin belum bales", "layanan apa", "kak", "", "1"]) {
    assert.equal(findKeyword(message), null);
  }
});
