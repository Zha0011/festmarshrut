import test from 'node:test';
import assert from 'node:assert/strict';
import { makeTr, pickLang } from '../src/i18n/tr.js';
import RAW from '../src/i18n/dict.js';

const T = makeTr(RAW);

test('i18n: Russian stays exactly as it is', () => {
  assert.equal(T.tr('Мой план · Карта', 'ru'), 'Мой план · Карта');
});

test('i18n: whole phrases in English and Kazakh', () => {
  assert.equal(T.tr('Мой план', 'en'), 'My plan');
  assert.equal(T.tr('Мой план', 'kk'), 'Менің жоспарым');
  assert.equal(T.tr('Календарь', 'en'), 'Calendar');
});

test('i18n: the longest phrase wins and words are not cut inside', () => {
  assert.equal(T.tr('Все уровни', 'en'), 'All levels');
  assert.equal(T.tr('Местами', 'en'), 'Местами');
});

test('i18n: dynamic messages keep names and numbers', () => {
  assert.equal(T.tr('«Зал домбры» в плане.', 'en'), '«Dombra hall» is in the plan.');
  assert.equal(T.tr('20 мин', 'en'), '20 min');
});

test('i18n: the cultural walk venues and the person profile are translated', () => {
  for (const s of ['Зал домбры', 'Мастерская орнамента', 'Фотогалерея', 'Сердце или давление', 'Варианты маршрута', 'Выбор на карте']) {
    assert.notEqual(T.tr(s, 'en'), s, s);
    /* «Фотогалерея» is the same word in Kazakh */
    if (s !== 'Фотогалерея') assert.notEqual(T.tr(s, 'kk'), s, s);
  }
});

test('i18n: dates — the Russian «г.» after a year is dropped in English', () => {
  assert.equal(T.tr('4 декабря 2026 г. · 08:00–20:00', 'en'), '4 December 2026 · 08:00–20:00');
  assert.equal(T.tr('2026 г.', 'kk'), '2026 ж.');
  assert.equal(T.tr('дек', 'en'), 'Dec');
});

test('i18n: «до / к / в» before a time follow each language word order', () => {
  assert.equal(T.tr('66 м · 1 мин · до 12:21', 'en'), '66 m · 1 min · until 12:21');
  assert.equal(T.tr('66 м · 1 мин · до 12:21', 'kk'), '66 м · 1 мин · 12:21 дейін');
  assert.equal(T.tr('МВЦ EXPO · 1 этаж · к 08:00', 'en'), 'EXPO IEC · floor 1 · by 08:00');
  assert.equal(T.tr('Концерт в 19:00', 'kk'), 'Сағат 19:00-де концерт');
  assert.equal(T.tr('сеанс в 19:00', 'kk'), 'сеанс сағ. 19:00');
});

test('i18n: a name cut with «…» is translated as the whole name, then cut', () => {
  assert.equal(T.tr('Регистрация уча…', 'en'), 'Participant reg…');
  assert.equal(T.tr('Регистрация уча… → Доклады: Korea …', 'en'), 'Participant reg… → Talks: Korea ×…');
});

test('i18n: a non-breaking space in the page text still matches the phrase', () => {
  assert.equal(T.tr('Мой план', 'en'), 'My plan');
});

test('i18n: text without Cyrillic and unknown words are left alone', () => {
  assert.equal(T.tr('AITU · C1', 'en'), 'AITU · C1');
  assert.equal(T.tr('Абракадабра', 'kk'), 'Абракадабра');
});

test('i18n: a phrase with an empty Kazakh cell keeps the Russian text', () => {
  const t = makeTr('Пример\tExample\t');
  assert.equal(t.tr('Пример', 'kk'), 'Пример');
  assert.equal(t.tr('Пример', 'en'), 'Example');
});

test('i18n: language choice — saved, then the browser, then Russian', () => {
  assert.equal(pickLang('en', ['kk-KZ']), 'en');
  assert.equal(pickLang(null, ['kk-KZ', 'ru']), 'kk');
  assert.equal(pickLang('xx', ['de-DE', 'en-US']), 'en');
  assert.equal(pickLang(null, ['de-DE']), 'ru');
});
