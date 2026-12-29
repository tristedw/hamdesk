// Amateur callsign shape: a prefix of one or two characters (letters, or a
// letter and digit either way round), one or two digits, then one to four
// letters. Optional /P, /M, /QRP style suffix.
const CALL = /^(?:[A-Z]{1,2}|[A-Z][0-9]|[0-9][A-Z])[0-9]{1,2}[A-Z]{1,4}(?:\/[A-Z0-9]{1,4})?$/;

// things that fit the shape but are not calls
const NOT_CALLS = new Set(['5NN', '599']);

export function isCallsign(word: string): boolean {
  return CALL.test(word) && !NOT_CALLS.has(word);
}
