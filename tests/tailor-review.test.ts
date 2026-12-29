import assert from 'node:assert/strict';
import test from 'node:test';
import { changedLines, jobTerms } from '../src/tailor-review';

/** Protects exact-word matching, including common technical names and accented languages. */
test('advert terms are literal and independent of case, frequency and substring coincidences', () => {
  const result = jobTerms(
    'TypeScript and JavaScript. C# / C++ • AWS • .NET • café',
    'You will work with Java, TypeScript, C#, C++, AWS, café, .NET and AWS.',
  );
  assert.deepEqual(result.shared, ['AWS', 'TypeScript', 'C#', 'C++', 'café', '.NET']);
  assert.deepEqual(result.advertOnly, ['Java']);
  assert.deepEqual(jobTerms('', 'And the job will be yours.'), { shared: [], advertOnly: [] });
});

/** Keeps revision comparisons accurate when existing evidence moves or appears twice. */
test('changed lines ignore reordering and spacing while preserving every original character for display', () => {
  assert.deepEqual(changedLines('ABC\r\nOne two\n\n', 'One  two\nABC\nABC\nOne three\n'), [
    { text: 'One  two', changed: false },
    { text: 'ABC', changed: false },
    { text: 'ABC', changed: true },
    { text: 'One three', changed: true },
    { text: '', changed: false },
  ]);
});
