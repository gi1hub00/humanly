import test from 'node:test';
import assert from 'node:assert/strict';
import { rewriteLocal } from '../lib/local-rewriter.mjs';

test('simplifies wordy prose while retaining facts and paragraphs', () => {
  const source = 'In order to meet the deadline, we work on a daily basis.\r\n\r\nDue to the fact that sales rose by 12.5%, we have the ability to invest £42,000 in 2026.';
  const result = rewriteLocal(source);
  assert.equal(result.text, 'To meet the deadline, we work every day.\r\n\r\nBecause sales rose by 12.5%, we can invest £42,000 in 2026.');
  assert.equal(result.changes[0].count, 4);
});

test('edits common formal phrasing and word choices without inventing details', () => {
  const source = 'We may utilize the existing tools to review 12.5% of the samples.\r\n\r\nAs a consequence of the delay, Ada has made use of the backup system. However, the result might not be final.';
  const result = rewriteLocal(source, { tone: 'professional', strength: 'deep' });
  assert.equal(result.text, 'We may use the existing tools to review 12.5% of the samples.\r\n\r\nBecause of the delay, Ada has used the backup system. However, the result might not be final.');
  assert.ok(result.changes.length > 0);
});

test('keeps literal times, noun complements, verb tense and quantity restrictions', () => {
  const examples = [
    'At the end of the day, the cleaner locks the office.',
    'I object to the fact that Ada must pay £40.',
    'The trial has commenced after 3 delays.',
    'The trial commenced after 3 delays.',
    'We selected a number of decimal places for each value.',
    'A small number of 12 is not enough.',
    'The rule applies in most cases involving fraud.',
    'In many cases involving children, the hearing is private.',
    'I asked for the reason that you left.',
    'I see this as a result of the review.',
    'The paper deals with the exception of rare events.',
  ];
  for (const source of examples) {
    assert.equal(rewriteLocal(source, { tone: 'professional', strength: 'deep' }).text, source);
  }
});

test('adds clarity edits only at the selected strength and protects exact source content', () => {
  const source = 'As a result of the storm, we may make use of 3 backups.\n\n"We utilize 7 tools." We bought Utilise software. [utilize](https://example.com/utilize)';
  assert.equal(rewriteLocal(source, { tone: 'professional', strength: 'light' }).text, source);
  assert.equal(rewriteLocal(source, { tone: 'professional', strength: 'balanced' }).text,
    'Because of the storm, we may use 3 backups.\n\n"We utilize 7 tools." We bought Utilise software. [utilize](https://example.com/utilize)');
});

test('keeps quoted material, references, links, emails and inline code verbatim', () => {
  const protectedParts = [
    '"In order to win, I will not leave."',
    '“Furthermore, I have the ability to help.”',
    "'Due to the fact that we work on a daily basis'",
    '[Prior to 2025]',
    '[In order to learn](https://example.com/in-order-to)',
    'https://example.com/with-regard-to?x=1&y=2',
    'prior.to@example.com',
    '`const words = "in order to";`',
  ];
  const source = protectedParts.join('\n\n') + '\n\nFurthermore, we do not work on a daily basis.';
  const result = rewriteLocal(source, { tone: 'conversational', strength: 'deep' });
  for (const part of protectedParts) assert.ok(result.text.includes(part), `Expected protected content: ${part}`);
  assert.ok(result.text.endsWith("Also, we don't work every day."));
});

test('keeps Markdown structure, fenced and indented code, headings and tables intact', () => {
  const protectedParts = [
    '# In order to succeed',
    '> Furthermore, we do not agree.',
    '```js\nconst message = "in order to";\n```',
    '    In order to keep indented code',
    '| Prior to | Furthermore, |',
    '| --- | --- |',
    '| 12 | £400 |',
  ];
  const source = protectedParts.join('\n\n') + '\n\n- In order to help, we do not stop.\n- Furthermore, we continue.';
  const result = rewriteLocal(source, { tone: 'conversational' });
  for (const part of protectedParts) assert.ok(result.text.includes(part));
  assert.ok(result.text.endsWith("- To help, we don't stop.\n- Also, we continue."));
});

test('an unclosed code fence remains untouched', () => {
  const source = 'In order to explain:\n\n~~~~text\nFurthermore, we do not change this.\n';
  assert.equal(rewriteLocal(source, { tone: 'conversational', strength: 'deep' }).text,
    'To explain:\n\n~~~~text\nFurthermore, we do not change this.\n');
});

test('honors tone and intensity without expanding existing contractions', () => {
  const source = 'Furthermore, we do not have the ability to change it.';
  assert.equal(rewriteLocal(source, { tone: 'professional', strength: 'light' }).text, source);
  assert.equal(rewriteLocal(source, { tone: 'professional' }).text, 'Furthermore, we cannot change it.');
  assert.equal(rewriteLocal('We cannot help.', { tone: 'conversational' }).text, "We can't help.");
  assert.equal(rewriteLocal("We don't know.", { tone: 'professional' }).text, "We don't know.");
});

test('preserves modal grammar, negation and completed past actions', () => {
  const source = 'We may have the ability to help. We do have the ability to help. We did not have the ability to help. We were able to finish on time. We do not have the ability to help.';
  const result = rewriteLocal(source, { tone: 'professional', strength: 'deep' });
  assert.equal(result.text, 'We may have the ability to help. We do have the ability to help. We could not help. We were able to finish on time. We cannot help.');
  const questions = 'Do we have the ability to help? We may still have the ability to help. We did not really have the ability to help.';
  assert.equal(rewriteLocal(questions, { tone: 'professional', strength: 'deep' }).text, questions);
});

test('does not contract clause-ending copulas or embedded questions', () => {
  const source = 'It is what it is. I know who you are now. I am. We are ready.';
  assert.equal(rewriteLocal(source, { tone: 'conversational', strength: 'deep' }).text,
    "It's what it is. I know who you are now. I am. We're ready.");
});

test('retains shared-have nouns and shared-be adjective complements', () => {
  const examples = [
    'The company has the ability to expand and the resources to do so.',
    'I do not have the ability to solve it or the time to try.',
    'We are able to help and ready to go.',
    'She is able to help, ready to go, and eager to start.',
    'We have the ability to help as well as the time to prepare.',
    'The company has the ability to expand "greatly" and the resources to do so.',
    'We are able to help [1] and ready to go.',
    'They have the ability to expand plus the resources to do so.',
  ];
  for (const source of examples) {
    assert.equal(rewriteLocal(source, { tone: 'professional', strength: 'deep' }).text, source);
  }
  assert.equal(rewriteLocal('The company has the ability to expand.').text, 'The company can expand.');
});

test('removes sentence-opening boilerplate and preserves names and title case', () => {
  assert.equal(rewriteLocal('It is important to note that Ada tested 5 models.').text, 'Ada tested 5 models.');
  assert.equal(rewriteLocal('It is worth noting that the result was 4.2.').text, 'The result was 4.2.');
  assert.equal(rewriteLocal('A book titled In Order To Win costs £12.').text, 'A book titled In Order To Win costs £12.');
  assert.equal(rewriteLocal('It is important to note that iOS is supported.').text, 'iOS is supported.');
  assert.equal(rewriteLocal('It is worth noting that eBay increased sales by 12%.').text, 'eBay increased sales by 12%.');
  assert.equal(rewriteLocal('It should be noted that OpenAI released the report.').text, 'OpenAI released the report.');
});

test('preserves in-order arrangements and other ambiguous mid-clause uses', () => {
  const source = 'Put the files in order to avoid losing them. Keep your finances in order to reduce stress. We work in order to finish early.';
  assert.equal(rewriteLocal(source).text, source);
  assert.equal(rewriteLocal('In order to finish early, start now.').text, 'To finish early, start now.');
  assert.equal(rewriteLocal('- In order to finish early, start now.').text, '- To finish early, start now.');
});

test('does not change already natural prose or add content', () => {
  const source = 'I took the train home. It was raining, so I called Sam.';
  const result = rewriteLocal(source);
  assert.equal(result.text, source);
  assert.equal(result.changes.length, 0);
  assert.match(result.warnings[0], /original is unchanged/i);
  assert.equal(rewriteLocal('A number of 12 tests passed.').text, 'A number of 12 tests passed.');
  assert.deepEqual(rewriteLocal(''), { text: '', changes: [], warnings: [] });
});

test('rejects invalid options and non-string inputs', () => {
  assert.throws(() => rewriteLocal(null), TypeError);
  assert.throws(() => rewriteLocal('Example', { tone: 'unknown' }), RangeError);
  assert.throws(() => rewriteLocal('Example', { strength: 'unknown' }), RangeError);
});
