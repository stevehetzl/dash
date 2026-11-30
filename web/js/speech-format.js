// Folding speech-recognition results into a composer's text. No DOM —
// test/web-speech-format.test.js covers it under node; web/js/composer.js
// feeds it each result event.

/**
 * Fold one result event's results (from `resultIndex` on) into the final
 * transcript so far. Returns the new final transcript and the interim text
 * still being heard. Each result is { transcript, isFinal }.
 */
export function foldSpeechResults(finalTranscript, results) {
  let final = finalTranscript;
  let interim = "";
  for (const { transcript, isFinal } of results) {
    if (isFinal) {
      final += (final && !final.endsWith(" ") ? " " : "") + transcript.trim();
    } else {
      interim += transcript;
    }
  }
  return { finalTranscript: final, interim };
}

/** The composer's text while listening: what was typed first, then what's been heard. */
export function composeSpokenText(baseText, finalTranscript, interim) {
  const live = (finalTranscript + (interim ? " " + interim : "")).trim();
  const sep = baseText && !baseText.endsWith(" ") ? " " : "";
  return baseText + sep + live;
}
