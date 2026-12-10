/**
 * A conservative, deterministic English prose editor.
 * This is deliberately a phrase editor, not a substitute for a language model.
 * Quoted material, code, links, citations, headings and tables are left verbatim.
 */

const TONES = new Set(['natural', 'conversational', 'professional']);
const STRENGTHS = new Set(['light', 'balanced', 'deep']);

const PHRASE_RULES = [
  // Inside a clause, "in order" may describe an arrangement ("Put the files
  // in order to avoid losing them"). Only simplify the unambiguous opener.
  ['\\bin order to\\b', 'to', 'Wordy phrases simplified', 'light', true],
  ['\\bdue to the fact that\\b', 'because', 'Wordy phrases simplified', 'light'],
  ['\\bowing to the fact that\\b', 'because', 'Wordy phrases simplified', 'light'],
  ['\\bat this point in time\\b', 'now', 'Wordy phrases simplified', 'light'],
  ['\\bat the present time\\b', 'now', 'Wordy phrases simplified', 'light'],
  ['\\bon a daily basis\\b', 'every day', 'Wordy phrases simplified', 'light'],
  ['\\bon a weekly basis\\b', 'every week', 'Wordy phrases simplified', 'light'],
  ['\\bon a monthly basis\\b', 'every month', 'Wordy phrases simplified', 'light'],
  ['\\bon a regular basis\\b', 'regularly', 'Wordy phrases simplified', 'light'],
  ['\\bin the event that\\b', 'if', 'Wordy phrases simplified', 'light'],
  ['\\bprior to\\b', 'before', 'Wordy phrases simplified', 'light'],
  ['\\bsubsequent to\\b', 'after', 'Wordy phrases simplified', 'light'],
  ['\\bin close proximity to\\b', 'near', 'Wordy phrases simplified', 'balanced'],
  ['\\bwith regard to\\b', 'about', 'Wordy phrases simplified', 'balanced'],
  ['\\bwith regards to\\b', 'about', 'Wordy phrases simplified', 'balanced'],
  ['\\bdo not have the ability to\\b', 'cannot', 'Wordy phrases simplified', 'balanced'],
  ['\\bdoes not have the ability to\\b', 'cannot', 'Wordy phrases simplified', 'balanced'],
  ['\\bdid not have the ability to\\b', 'could not', 'Wordy phrases simplified', 'balanced'],
  ['\\bhas the ability to\\b', 'can', 'Wordy phrases simplified', 'balanced'],
  ['\\bhave the ability to\\b', 'can', 'Wordy phrases simplified', 'balanced'],
  ['\\bis able to\\b', 'can', 'Wordy phrases simplified', 'balanced'],
  ['\\bare able to\\b', 'can', 'Wordy phrases simplified', 'balanced'],
  ['\\bin spite of the fact that\\b', 'although', 'Wordy phrases simplified', 'deep'],
  ['\\bdespite the fact that\\b', 'although', 'Wordy phrases simplified', 'deep'],
  ['\\bfor the duration of\\b', 'throughout', 'Wordy phrases simplified', 'deep'],
  ['\\buntil such time as\\b', 'until', 'Wordy phrases simplified', 'deep'],
  // Restrict these to sentence openers. Mid-clause they may be part of a
  // different construction: "I asked for the reason that you left" or
  // "I see this as a result of the review" must retain their complements.
  ['\\bfor the reason that\\b', 'because', 'Wordy phrases simplified', 'balanced', true],
  ['\\bas a result of\\b', 'because of', 'Wordy phrases simplified', 'balanced', true],
  ['\\bas a consequence of\\b', 'because of', 'Wordy phrases simplified', 'balanced', true],
  ['\\bwith the exception of\\b', 'except for', 'Wordy phrases simplified', 'balanced', true],
  ['\\bmake use of\\b', 'use', 'Wordy phrases simplified', 'balanced'],
  ['\\bmakes use of\\b', 'uses', 'Wordy phrases simplified', 'balanced'],
  ['\\bmade use of\\b', 'used', 'Wordy phrases simplified', 'balanced'],
  ['\\bmaking use of\\b', 'using', 'Wordy phrases simplified', 'balanced'],
  ['\\butilize\\b', 'use', 'Word choice simplified', 'balanced'],
  ['\\butilizes\\b', 'uses', 'Word choice simplified', 'balanced'],
  ['\\butilized\\b', 'used', 'Word choice simplified', 'balanced'],
  ['\\butilizing\\b', 'using', 'Word choice simplified', 'balanced'],
  ['\\butilise\\b', 'use', 'Word choice simplified', 'balanced'],
  ['\\butilises\\b', 'uses', 'Word choice simplified', 'balanced'],
  ['\\butilised\\b', 'used', 'Word choice simplified', 'balanced'],
  ['\\butilising\\b', 'using', 'Word choice simplified', 'balanced'],
];

const TRANSITION_RULES = [
  ['\\bFurthermore,', 'Also,'],
  ['\\bMoreover,', 'Also,'],
  ['\\bAdditionally,', 'Also,'],
  ['\\bNonetheless,', 'Still,'],
  ['\\bNevertheless,', 'Still,'],
  ['\\bIn conclusion,', 'Overall,'],
];

const CONTRACTION_RULES = [
  ['\\bwill not\\b', "won't"],
  ['\\bcannot\\b', "can't"],
  ['\\bdo not\\b', "don't"],
  ['\\bdoes not\\b', "doesn't"],
  ['\\bdid not\\b', "didn't"],
  ['\\bis not\\b', "isn't"],
  ['\\bare not\\b', "aren't"],
  ['\\bwas not\\b', "wasn't"],
  ['\\bwere not\\b', "weren't"],
  ['\\bhas not\\b', "hasn't"],
  ['\\bhave not\\b', "haven't"],
  ['\\bhad not\\b', "hadn't"],
  ['\\bwould not\\b', "wouldn't"],
  ['\\bcould not\\b', "couldn't"],
  ['\\bshould not\\b', "shouldn't"],
  ['\\bI am(?=[ \\t]+[a-z0-9])', "I'm", true],
  ['\\byou are(?=[ \\t]+[a-z0-9])', "you're", true],
  ['\\bwe are(?=[ \\t]+[a-z0-9])', "we're", true],
  ['\\bthey are(?=[ \\t]+[a-z0-9])', "they're", true],
  ['\\bit is(?=[ \\t]+[a-z0-9])', "it's", true],
  ['\\bthere is(?=[ \\t]+[a-z0-9])', "there's", true],
];

function sentenceStart(prefix) {
  // New paragraphs and Markdown list starts count as sentence boundaries.
  return /(?:^|[.!?][ \t]+|\r?\n)[ \t]*(?:[-*+] |\d+[.)] )?[(\[]?$/.test(prefix);
}

function preserveCase(source, replacement) {
  if (source === source.toUpperCase()) return replacement.toUpperCase();
  if (/^[A-Z]/.test(source)) return replacement.charAt(0).toUpperCase() + replacement.slice(1);
  return replacement;
}

function ordinaryCase(value) {
  return value === value.toLowerCase()
    || value === value.toUpperCase()
    || value.slice(1) === value.slice(1).toLowerCase();
}

/** Return non-overlapping spans whose contents must remain unchanged. */
export function protectedSpans(text) {
  const spans = [];
  const addMatches = (pattern) => {
    for (const match of text.matchAll(pattern)) spans.push([match.index, match.index + match[0].length]);
  };

  // Parse fences rather than assuming every fence is closed or uses 3 backticks.
  const lines = [...text.matchAll(/[^\r\n]*(?:\r\n|\n|\r|$)/g)].filter((line) => line[0].length);
  let fence = null;
  for (const line of lines) {
    const body = line[0].replace(/[\r\n]+$/, '');
    if (fence) {
      const closing = body.match(/^ {0,3}(`{3,}|~{3,})\s*$/);
      if (closing && closing[1][0] === fence.character && closing[1].length >= fence.length) {
        spans.push([fence.start, line.index + line[0].length]);
        fence = null;
      }
    } else {
      const opening = body.match(/^ {0,3}(`{3,}|~{3,})/);
      if (opening) fence = { start: line.index, character: opening[1][0], length: opening[1].length };
      else if (/^(?: {4}|\t| {0,3}>| {0,3}#{1,6}\s)/.test(body) || /^\s*\|.*\|\s*$/.test(body)) {
        spans.push([line.index, line.index + line[0].length]);
      }
    }
  }
  if (fence) spans.push([fence.start, text.length]);

  addMatches(/(`+)[^\r\n]*?\1/g);
  addMatches(/!?\[[^\]\r\n]*\]\([^\)\r\n]*\)/g);
  addMatches(/<[^>\r\n]+>/g);
  addMatches(/(?:https?:\/\/|www\.)[^\s<>"`]+/gi);
  addMatches(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi);
  addMatches(/\[[^\]\r\n]+\]/g);
  addMatches(/"(?:\\.|[^"\\])*"/g);
  addMatches(/“[^”]*”/g);
  addMatches(/‘[\s\S]*?’(?=$|[^\p{L}\p{N}])/gu);
  addMatches(/(?<![\p{L}\p{N}])'[^\r\n]*?'(?=$|[^\p{L}\p{N}])/gu);

  spans.sort((a, b) => a[0] - b[0] || b[1] - a[1]);
  const merged = [];
  for (const span of spans) {
    const last = merged.at(-1);
    if (last && span[0] <= last[1]) last[1] = Math.max(last[1], span[1]);
    else merged.push([...span]);
  }
  return merged;
}

/**
 * @param {string} text
 * @param {{tone?: 'natural'|'conversational'|'professional', strength?: 'light'|'balanced'|'deep'}} options
 * @returns {{text: string, changes: Array<{label: string, count: number}>, warnings: string[]}}
 */
export function rewriteLocal(text, { tone = 'natural', strength = 'balanced' } = {}) {
  if (typeof text !== 'string') throw new TypeError('Text must be a string.');
  if (!TONES.has(tone)) throw new RangeError('Choose a valid tone.');
  if (!STRENGTHS.has(strength)) throw new RangeError('Choose a valid rewrite strength.');

  const levels = { light: 0, balanced: 1, deep: 2 };
  const counts = new Map();
  const record = (label) => counts.set(label, (counts.get(label) || 0) + 1);

  function edit(segment, preceding, following = '') {
    let result = segment;
    function apply(pattern, replacement, label, startOnly = false) {
      result = result.replace(new RegExp(pattern, 'gi'), (match, index, current) => {
        if (!ordinaryCase(match)) return match;
        const prefix = preceding + current.slice(0, index);
        const atStart = sentenceStart(prefix);
        if (startOnly && !atStart) return match;
        // A sentence-case phrase in the middle of a sentence may be a name.
        if (/^[A-Z]/.test(match) && match !== match.toUpperCase() && !atStart) return match;
        // "may have the ability" cannot become "may can". Retain the phrase
        // after modals, infinitives or emphatic do; full negative forms above
        // are handled as a unit so that negation survives the edit.
        if (/^have the ability to$/i.test(match)
          && /\b(?:to|not|will|would|may|might|must|should|could|can|do|does|did|don't|doesn't|didn't|cannot|can't|won't|wouldn't|couldn't|shouldn't)\b[^.!?\r\n]*$/i.test(prefix)) return match;
        // The original have/be verb may also govern another complement:
        // "has the ability to help and the time" or "is able to help and ready
        // to go". A small phrase editor cannot resolve that coordination. Keep
        // the whole phrase whenever the remaining clause has a coordinator or
        // comma; even otherwise valid edits are safer left to a language model.
        if (/\b(?:ability to|able to)$/i.test(match)) {
          const remainder = (current.slice(index + match.length) + following)
            .split(/\.(?!\d)|[!?;\r\n]/, 1)[0]
            .replace(/(?<=\d),(?=\d)/g, '');
          if (/,|\b(?:and|or|but|nor|yet|plus|as well as|along with|rather than)\b/i.test(remainder)) return match;
        }
        const next = preserveCase(match, replacement);
        if (next !== match) record(label);
        return next;
      });
    }

    if (levels[strength] >= 1) {
      // Only remove framing when it introduces a sentence. Inspect the entire
      // following word so names such as iOS and eBay retain their exact case.
      result = result.replace(/\b(?:it is important to note that|it should be noted that|it is worth (?:noting|mentioning) that)[ \t]+([\p{L}\p{N}][\p{L}\p{M}\p{N}'’_-]*)/giu,
        (match, nextWord, index, current) => {
          const framing = match.slice(0, -nextWord.length);
          if (!ordinaryCase(framing) || !sentenceStart(preceding + current.slice(0, index))) return match;
          record('Unnecessary framing removed');
          return nextWord === nextWord.toLowerCase()
            ? nextWord.charAt(0).toUpperCase() + nextWord.slice(1)
            : nextWord;
        });
    }

    for (const [pattern, replacement, label, minimum, startOnly = false] of PHRASE_RULES) {
      if (levels[strength] >= levels[minimum]) apply(pattern, replacement, label, startOnly);
    }
    if (tone !== 'professional' && levels[strength] >= 1) {
      for (const [pattern, replacement] of TRANSITION_RULES) apply(pattern, replacement, 'Stiff transitions softened', true);
    }
    if ((tone === 'conversational' && strength !== 'light') || (tone === 'natural' && strength === 'deep')) {
      for (const [pattern, replacement, startOnly = false] of CONTRACTION_RULES) apply(pattern, replacement, 'Contractions added', startOnly);
    }
    return result;
  }

  let cursor = 0;
  let result = '';
  for (const [start, end] of protectedSpans(text)) {
    result += edit(text.slice(cursor, start), text.slice(0, cursor), text.slice(start));
    result += text.slice(start, end);
    cursor = end;
  }
  result += edit(text.slice(cursor), text.slice(0, cursor));

  const warnings = [];
  if (text.trim() && !counts.size) warnings.push('No supported local edits were found, so the original is unchanged. This free editor uses limited phrase-based rules; connect a language model for a fuller rewrite.');
  return { text: result, changes: [...counts].map(([label, count]) => ({ label, count })), warnings };
}
