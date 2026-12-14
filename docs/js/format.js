import { t, getLang } from './i18n.js';

const pad = n => String(n).padStart(2, '0');

export function num(x, digits = 0) {
  return x.toLocaleString(getLang() === 'fr' ? 'fr-FR' : 'en-GB', {
    minimumFractionDigits: digits, maximumFractionDigits: digits,
  });
}

export const km = m => `${num(m / 1000, m < 100000 ? 1 : 0)} km`;
export const meters = m => `${num(Math.round(m))} m`;

/** 37230 s → "10 h 20" ; 200000 s → "55 h 33" */
export function duration(sec) {
  const totalMin = Math.round(sec / 60);
  const h = Math.floor(totalMin / 60), m = totalMin % 60;
  return h > 0 ? `${h} h ${pad(m)}` : `${m} min`;
}

/** Elapsed as h:mm (table column). */
export function elapsed(sec) {
  const totalMin = Math.round(sec / 60);
  return `${Math.floor(totalMin / 60)}:${pad(totalMin % 60)}`;
}

/** Clock time, with the weekday when the ride spans more than one day. */
export function clock(ms, withDay = true) {
  const d = new Date(ms);
  const hm = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  return withDay ? `${t('dayNames')[d.getDay()]} ${hm}` : hm;
}

export function pct(x, digits = 0) { return `${num(x * 100, digits)} %`; }
