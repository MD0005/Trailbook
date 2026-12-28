"use strict";
// The language of the interface (docs/SPEC.md › Languages). lang.js (served by api.py) gives
// window.TB_LANG = { code, strings }: English text -> its translation. English is the text in
// the code itself, so what a language lacks shows in English.
//   tt("{0} of {1}", a, b)                     a text with values
//   ttn(n, "{0} day", "{0} days", num(n))      a text that depends on a number; the language file
//                                              has the key "one|other" and its forms in the order
//                                              of LANG_FORMS (Polish: one|few|many)
//   tt("Light##theme")                         a word with two meanings: ## and what it is
//   ttLow(label)                               a label inside a sentence (German keeps its capitals)
// The Manual and the written analyses (manual.js, summaries.js) are English for now.

const LANG = window.TB_LANG?.code || "en", LANG_STRINGS = window.TB_LANG?.strings || {};
const LANG_DATES = LANG === "en" ? "en-GB" : LANG;
const LANG_FORMS = LANG === "pl" ? ["one", "few", "many"] : ["one", "other"];
const LANG_RULES = new Intl.PluralRules(LANG);
document.documentElement.lang = LANG;

const ttFill = (s, args) => (args.length ? s.replace(/\{(\d+)\}/g, (_, i) => args[i] ?? "") : s);
const tt = (key, ...args) => ttFill(Object.hasOwn(LANG_STRINGS, key) ? LANG_STRINGS[key] : key.replace(/##.*$/, ""), args);
function ttn(n, one, other, ...args) {
  const forms = LANG_STRINGS[`${one}|${other}`]?.split("|");
  if (!forms) return ttFill(+n === 1 ? one : other, args);
  const at = LANG_FORMS.indexOf(LANG_RULES.select(+n || 0));
  return ttFill(forms[at] ?? forms[forms.length - 1], args); // a fraction in Polish, a million in Spanish: the last form
}
// `first`: only the first letter ("REM sleep" stays)
const ttLow = (s, first = false) => {
  if (LANG === "de" || !s) return s;
  if (first) return s[1] && s[1] !== s[1].toLowerCase() ? s : s[0].toLowerCase() + s.slice(1);
  return s.toLowerCase();
};
const ttCap = (s) => s[0].toUpperCase() + s.slice(1);

// "W12" on an axis
const WEEK_W = LANG_STRINGS["W#"] || "W";

const EN_MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const EN_DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const LANG_NAMES = {};
// 12 months: "short" (Jan) as in dates, "long" (January) standing alone
function monthNames(style) {
  if (LANG === "en") return style === "long" ? EN_MONTHS : EN_MONTHS.map((m) => m.slice(0, 3));
  return LANG_NAMES[`m${style}`] ??= EN_MONTHS.map((_, i) => {
    const s = new Intl.DateTimeFormat(LANG, { month: style, timeZone: "UTC" }).format(Date.UTC(2024, i, 15)).replace(/\.$/, "");
    return style === "long" ? ttCap(s) : s;
  });
}
// 7 days from Monday, or from Sunday (as Date.getUTCDay counts)
function weekdayNames(style, fromSunday = false) {
  const days = LANG === "en" ? EN_DAYS.map((d) => (style === "long" ? d : d.slice(0, 3)))
    : LANG_NAMES[`d${style}`] ??= EN_DAYS.map((_, i) =>
      ttCap(new Intl.DateTimeFormat(LANG, { weekday: style, timeZone: "UTC" }).format(Date.UTC(2024, 0, 1 + i)).replace(/\.$/, "")));
  return fromSunday ? [days[6], ...days.slice(0, 6)] : days;
}
// "Mondays" (0 = Sunday); other languages name the day only
const weekdayEvery = (dow) => weekdayNames("long", true)[dow] + (LANG === "en" ? "s" : "");
// A country by its English name (TB_LANG.countries: name -> ISO 3166 alpha-3 code). The browser
// knows the names by the alpha-2 code: mostly the first two letters, the others are listed.
const LANG_ISO2 = Object.fromEntries(`AND:AD ATG:AG AGO:AO ARM:AM ABW:AW AUT:AT BGD:BD BRB:BB BLR:BY BLZ:BZ BEN:BJ BIH:BA IOT:IO BRN:BN BDI:BI CPV:CV CYM:KY CAF:CF TCD:TD CHL:CL COM:KM COK:CK CUW:CW COD:CD DNK:DK TLS:TL SLV:SV GNQ:GQ EST:EE SWZ:SZ FLK:FK FRO:FO FSM:FM PYF:PF ATF:TF GRL:GL GRD:GD GIN:GN GNB:GW GUY:GY IRQ:IQ IRL:IE ISR:IL CIV:CI JAM:JM KAZ:KZ KOS:XK PRK:KP KOR:KR LBR:LR LBY:LY MAC:MO MDG:MG MDV:MV MLT:MT MRT:MR MEX:MX MNE:ME MAR:MA MOZ:MZ NIU:NU MNP:MP PAK:PK PLW:PW PSX:PS PNG:PG PRY:PY CHN:CN PCN:PN POL:PL PRT:PT COG:CG BLM:BL KNA:KN MAF:MF SPM:PM SEN:SN SRB:RS SYC:SC SXM:SX SVK:SK SVN:SI SLB:SB SGS:GS SDS:SS SUR:SR SWE:SE BHS:BS TUN:TN TUR:TR TKM:TM TCA:TC TUV:TV UKR:UA ARE:AE URY:UY SAH:EH ALD:AX GGY:GG JEY:JE IMN:IM VIR:VI VGB:VG ATA:AQ`.split(" ").map((x) => x.split(":")));
const LANG_NO_CODE = /^(WSB|IOA|KAB|BRT|BRI|CSI|CLP|ATC|ESB|USG|SER|KAS|SOL|SPI|CYN|CNM|UMI|PGA)$/; // no country code of their own
const LANG_COUNTRIES = LANG === "en" ? null : new Intl.DisplayNames([LANG], { type: "region" });
function countryName(name) {
  const code = LANG_COUNTRIES && window.TB_LANG.countries?.[name];
  if (!code || (LANG_NO_CODE.test(code))) return name;
  try { return LANG_COUNTRIES.of(LANG_ISO2[code] || code.slice(0, 2)) || name; } catch (e) { return name; }
}

// Names the server gives (sports, storage): translated as they
// arrive, by path. A name the person typed is not in the language file and stays as it is.
const LANG_ANSWERS = [
  [/^types$/, ["en"]],
  [/^goals\//, null], // lists of [value, label, …]
  [/^ha\/sensors(\?|$|\/metrics)/, [], ["options", "metrics"]], // the sensors keep the names Home Assistant has,
  [/^storage/, ["title", "label", "source"]],
];
function ttAnswer(path, body) {
  if (LANG === "en" || !body) return body;
  const rule = LANG_ANSWERS.find(([re]) => re.test(path));
  if (!rule) return body;
  const [, keys, listsIn] = rule;
  const walk = (x, lists) => {
    if (Array.isArray(x)) return x.map((v, i) => (lists && typeof v === "string" && i > 0 ? tt(v) : walk(v, lists)));
    if (!x || typeof x !== "object") return x;
    for (const k of Object.keys(x)) x[k] = typeof x[k] === "string" ? (keys?.includes(k) ? tt(x[k]) : x[k]) : walk(x[k], lists || !keys || listsIn?.includes(k));
    return x;
  };
  return walk(body, false);
}
// An error of the server: by its text, or by a pattern with {0} in the language file
let LANG_PATTERNS = null;
function ttError(text) {
  if (LANG === "en" || !text) return text;
  if (Object.hasOwn(LANG_STRINGS, text)) return LANG_STRINGS[text];
  LANG_PATTERNS ??= (window.TB_LANG.errors || []).map((k) => [new RegExp(`^${k.split(/\{\d+\}/).map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("(.+?)")}$`, "s"), k]);
  for (const [re, k] of LANG_PATTERNS) { const m = re.exec(text); if (m) return tt(k, ...m.slice(1)); }
  return text;
}
