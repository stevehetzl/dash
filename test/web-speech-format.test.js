import { test } from "node:test";
import assert from "node:assert/strict";
import { foldSpeechResults, composeSpokenText } from "../web/js/speech-format.js";

test("foldSpeechResults appends final results and collects interim ones", () => {
  const first = foldSpeechResults("", [
    { transcript: " hello ", isFinal: true },
    { transcript: "wor", isFinal: false },
  ]);
  assert.deepEqual(first, { finalTranscript: "hello", interim: "wor" });

  const second = foldSpeechResults(first.finalTranscript, [{ transcript: "world", isFinal: true }]);
  assert.deepEqual(second, { finalTranscript: "hello world", interim: "" });
});

test("foldSpeechResults doesn't double a space already there", () => {
  assert.equal(foldSpeechResults("hi ", [{ transcript: "there", isFinal: true }]).finalTranscript, "hi there");
});

test("composeSpokenText puts what's heard after what was typed", () => {
  assert.equal(composeSpokenText("", "hello", "wor"), "hello wor");
  assert.equal(composeSpokenText("Note:", "buy milk", ""), "Note: buy milk");
  assert.equal(composeSpokenText("Note: ", "buy milk", ""), "Note: buy milk");
  assert.equal(composeSpokenText("", "", ""), "");
});
