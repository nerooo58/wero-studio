import test from 'node:test';
import assert from 'node:assert/strict';
import { formatSubtitlesToSrt, parseSrtOrVtt } from '../src/subtitles/parsers';
import { SubtitleSegment } from '../src/subtitles/types';

test('formatSubtitlesToSrt formats SubtitleSegment[] into standard HH:MM:SS,mmm SRT', () => {
  const segments: SubtitleSegment[] = [
    {
      id: 'sub-1',
      startSec: 0,
      endSec: 2.5,
      words: [
        { text: 'Merhaba', startSec: 0, endSec: 1.2 },
        { text: 'dünya!', startSec: 1.2, endSec: 2.5 },
      ],
    },
    {
      id: 'sub-2',
      startSec: 3661.234,
      endSec: 3664.9999,
      words: [{ text: 'İkinci', startSec: 3661.234, endSec: 3664.9999 }, { text: 'satır', startSec: 3663, endSec: 3664.9999 }],
    },
  ];

  const srt = formatSubtitlesToSrt(segments);
  assert.equal(
    srt,
    [
      '1',
      '00:00:00,000 --> 00:00:02,500',
      'Merhaba dünya!',
      '',
      '2',
      '01:01:01,234 --> 01:01:05,000',
      'İkinci satır',
    ].join('\n')
  );

  // Round-trip back through parseSrtOrVtt
  const parsed = parseSrtOrVtt(srt);
  assert.equal(parsed.length, 2);
  assert.equal(parsed[0].words.map((w) => w.text).join(' '), 'Merhaba dünya!');
  assert.equal(parsed[1].startSec, 3661.234);
  assert.equal(parsed[1].endSec, 3665);
});

test('formatSubtitlesToSrt supports plain {start, end, text} items and offsetSec', () => {
  const srt = formatSubtitlesToSrt(
    [
      { start: 1.5, end: 3.25, text: 'İlk satır' },
      { start: 4, end: 6, text: '   ' }, // empty skipped
      { start: 7, end: 9.05, text: 'Son satır' },
    ],
    0.5
  );

  assert.equal(
    srt,
    [
      '1',
      '00:00:02,000 --> 00:00:03,750',
      'İlk satır',
      '',
      '2',
      '00:00:07,500 --> 00:00:09,550',
      'Son satır',
    ].join('\n')
  );
  assert.equal(formatSubtitlesToSrt([]), '');
});
