// S6a: exact sourced quantity calculations with explicit premises.
//
// Pure and synchronous in effect: no network, environment, clock, eval or
// binary floating point. Source bindings are validated through the S1
// dossier API (resolveSpan). A computed result is CONDITIONAL on the recorded
// premises; the source-to-role/applicability mapping is supplied or
// model-asserted and is never proven by a quote match. Nothing here is a
// legal invoice, liability determination or tax computation.
//
// S6b adds evaluateDeadline (sourced deadlines with explicit counting
// conventions) below evaluateQuantity; the quantity behavior is unchanged.

import { resolveSpan } from './source-dossier.mjs';

export const QUANTITY_OPERATIONS = Object.freeze(['multiply', 'add', 'subtract']);
export const OPERAND_ROLES = Object.freeze(['unit-rate', 'count', 'amount', 'duration', 'unknown']);
export const PREMISE_STATUSES = Object.freeze(['supplied', 'source-supported', 'unresolved', 'contradicted']);

export const LIMITS = Object.freeze({
  maxValueChars: 40,
  maxSignificantDigits: 30,
  maxScale: 18,
  maxResultDigits: 60,
  maxOperands: 8,
  maxPremises: 32,
  maxSpansPerPremise: 16,
  maxIdChars: 128,
  maxUnitChars: 64,
});

const RESULT_SCOPE = 'conditional-on-recorded-premises';
const RESULT_APPLICABILITY = 'supplied-or-model-asserted-not-proven';

// ---------------------------------------------------------------- utilities

function isPlainObject(v) {
  if (v === null || typeof v !== 'object' || Array.isArray(v)) return false;
  const proto = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
}

function isNonEmptyString(v) {
  return typeof v === 'string' && v.length > 0;
}

function issue(code, message, extra) {
  return { code, message, ...(extra || {}) };
}

function cloneJson(v) {
  return v === undefined ? undefined : JSON.parse(JSON.stringify(v));
}

// ----------------------------------------------------------- exact decimals

const DECIMAL_RE = /^(-?)(0|[1-9][0-9]*)(?:\.([0-9]+))?$/;

/**
 * Strict finite decimal grammar: optional '-', no '+', no exponent, no
 * leading zeros, no whitespace, ASCII digits only, bounded size.
 * Returns { ok:true, decimal:{neg,coef:BigInt,scale} } or { ok:false, reason }.
 */
export function parseStrictDecimal(text) {
  if (typeof text !== 'string') return { ok: false, reason: 'value must be a string' };
  if (text.length === 0 || text.length > LIMITS.maxValueChars) {
    return { ok: false, reason: 'value length is out of bounds' };
  }
  const m = DECIMAL_RE.exec(text);
  if (!m) return { ok: false, reason: 'value is not a strict finite decimal' };
  const frac = m[3] || '';
  if (frac.length > LIMITS.maxScale) return { ok: false, reason: 'value has too many decimal places' };
  const digits = m[2] + frac;
  if (digits.replace(/^0+/, '').length > LIMITS.maxSignificantDigits) {
    return { ok: false, reason: 'value has too many significant digits' };
  }
  const coef = BigInt(digits);
  if (m[1] === '-' && coef === 0n) return { ok: false, reason: 'negative zero is not accepted' };
  return { ok: true, decimal: { coef: m[1] === '-' ? -coef : coef, scale: frac.length } };
}

function pow10(n) {
  return 10n ** BigInt(n);
}

function align(a, b) {
  const scale = Math.max(a.scale, b.scale);
  return {
    scale,
    a: a.coef * pow10(scale - a.scale),
    b: b.coef * pow10(scale - b.scale),
  };
}

export function addDecimals(a, b) {
  const x = align(a, b);
  return { coef: x.a + x.b, scale: x.scale };
}

export function subtractDecimals(a, b) {
  const x = align(a, b);
  return { coef: x.a - x.b, scale: x.scale };
}

export function multiplyDecimals(a, b) {
  return { coef: a.coef * b.coef, scale: a.scale + b.scale };
}

/** Canonical form: no trailing fractional zeros, no '-0', no exponent. */
export function formatDecimal(d) {
  let { coef, scale } = d;
  while (scale > 0 && coef % 10n === 0n) {
    coef /= 10n;
    scale -= 1;
  }
  const neg = coef < 0n;
  let digits = (neg ? -coef : coef).toString();
  if (scale > 0) {
    digits = digits.padStart(scale + 1, '0');
    digits = digits.slice(0, digits.length - scale) + '.' + digits.slice(digits.length - scale);
  }
  return (neg && coef !== 0n ? '-' : '') + digits;
}

function withinResultBounds(d) {
  const digits = (d.coef < 0n ? -d.coef : d.coef).toString().length;
  return digits <= LIMITS.maxResultDigits && d.scale <= LIMITS.maxScale * 2;
}

function isNonNegativeInteger(d) {
  return d.coef >= 0n && (d.scale === 0 || d.coef % pow10(d.scale) === 0n);
}

// ------------------------------------------------------------------- units

const CURRENCY_RE = /^[A-Z]{3}$/;
const ATOM_RE = /^[a-z][a-z0-9-]*$/;

/**
 * Bounded unit grammar, never evaluated: a currency code (USD), a lowercase
 * counted-thing atom (active-seat), or a rate NUMERATOR/DENOMINATOR where the
 * numerator is a currency or atom and the denominator is an atom.
 */
export function parseUnit(text) {
  if (typeof text !== 'string' || text.length === 0 || text.length > LIMITS.maxUnitChars) return null;
  const parts = text.split('/');
  if (parts.length === 1) {
    if (CURRENCY_RE.test(text)) return { kind: 'currency', text };
    if (ATOM_RE.test(text)) return { kind: 'atom', text };
    return null;
  }
  if (parts.length === 2) {
    const [num, den] = parts;
    if (!(CURRENCY_RE.test(num) || ATOM_RE.test(num)) || !ATOM_RE.test(den)) return null;
    return { kind: 'rate', text, numerator: num, denominator: den };
  }
  return null;
}

// ---------------------------------------------------- numeric token binding

/**
 * True when `value` (a strict decimal string) appears in `literal` as a WHOLE
 * numeric token: not a prefix/suffix/infix of a longer number (12 != 120,
 * 12 != 112, 1 != 1.5). A '-' directly before the token counts as a sign only
 * when it is not joined to a preceding letter/digit (so dates are not signs).
 * Thousands commas (1,000) are accepted for a value written 1000.
 */
export function literalContainsNumericToken(literal, value) {
  if (typeof literal !== 'string' || typeof value !== 'string') return false;
  const wantNegative = value.startsWith('-');
  const wanted = wantNegative ? value.slice(1) : value;
  const re = /[0-9]+(?:[.,][0-9]+)*/g;
  let m;
  while ((m = re.exec(literal)) !== null) {
    const token = m[0];
    const idx = m.index;
    const negative =
      idx >= 1 && literal[idx - 1] === '-' && (idx < 2 || !/[0-9A-Za-z]/.test(literal[idx - 2]));
    if (negative !== wantNegative) continue;
    if (token === wanted) return true;
    if (/^[0-9]{1,3}(?:,[0-9]{3})+(?:\.[0-9]+)?$/.test(token) && token.replace(/,/g, '') === wanted) {
      return true;
    }
  }
  return false;
}

// ------------------------------------------------------------ source spans

/**
 * Validate one span through S1. Returns { ok:true, span } (the resolved,
 * dossier-owned span) or { ok:false, reason }.
 */
export function bindSourceSpan(dossier, span) {
  let res;
  try {
    res = resolveSpan(dossier, span);
  } catch (err) {
    return { ok: false, reason: 'dossier is not a valid source dossier' };
  }
  if (res.status !== 'resolved') return { ok: false, reason: res.reason };
  return { ok: true, span: { ...res.span } };
}

// --------------------------------------------------------------- validation

function validateOperand(dossier, raw, index, issues) {
  const path = `operands[${index}]`;
  if (!isPlainObject(raw)) {
    issues.push(issue('operand-malformed', `${path} must be an object`, { path }));
    return null;
  }
  let ok = true;
  const parsed = parseStrictDecimal(raw.value);
  if (!parsed.ok) {
    issues.push(issue('operand-value-invalid', `${path}.value: ${parsed.reason}`, { path: `${path}.value` }));
    ok = false;
  }
  const unit = parseUnit(raw.unit);
  if (!unit) {
    issues.push(issue('operand-unit-invalid', `${path}.unit is not in the supported unit grammar`, { path: `${path}.unit` }));
    ok = false;
  }
  if (typeof raw.role !== 'string' || !OPERAND_ROLES.includes(raw.role)) {
    issues.push(issue('operand-role-invalid', `${path}.role is not a recognized role type`, { path: `${path}.role` }));
    ok = false;
  }
  const bound = bindSourceSpan(dossier, raw.sourceSpan);
  if (!bound.ok) {
    issues.push(issue('source-binding-invalid', `${path}.sourceSpan: ${bound.reason}`, { path: `${path}.sourceSpan` }));
    ok = false;
  } else if (parsed.ok && !literalContainsNumericToken(bound.span.literal, raw.value)) {
    issues.push(
      issue('numeric-value-not-in-source', `${path}.value ${JSON.stringify(raw.value)} is not a whole numeric token in the cited source literal`, {
        path: `${path}.value`,
        relatedSpans: [bound.span],
      }),
    );
    ok = false;
  }
  if (!ok) return null;
  if (raw.role === 'count' && !isNonNegativeInteger(parsed.decimal)) {
    issues.push(
      issue('count-domain-invalid', `${path} is a count and must be a nonnegative integer`, {
        path: `${path}.value`,
        relatedSpans: [bound.span],
      }),
    );
    return null;
  }
  return {
    original: { value: raw.value, unit: raw.unit, role: raw.role, sourceSpan: bound.span },
    decimal: parsed.decimal,
    unit,
    role: raw.role,
    span: bound.span,
  };
}

function validatePremises(dossier, raw, issues) {
  if (!Array.isArray(raw)) {
    issues.push(issue('premises-malformed', 'premises must be an array', { path: 'premises' }));
    return null;
  }
  if (raw.length > LIMITS.maxPremises) {
    issues.push(issue('premises-out-of-bounds', 'too many premises', { path: 'premises' }));
    return null;
  }
  const seen = new Set();
  const out = [];
  let ok = true;
  raw.forEach((p, i) => {
    const path = `premises[${i}]`;
    if (!isPlainObject(p)) {
      issues.push(issue('premise-malformed', `${path} must be an object`, { path }));
      ok = false;
      return;
    }
    if (!isNonEmptyString(p.id) || p.id.length > LIMITS.maxIdChars) {
      issues.push(issue('premise-id-invalid', `${path}.id must be a non-empty bounded string`, { path: `${path}.id` }));
      ok = false;
    } else if (seen.has(p.id)) {
      issues.push(issue('premise-id-duplicate', `${path}.id duplicates an earlier premise`, { path: `${path}.id`, premiseId: p.id }));
      ok = false;
    } else {
      seen.add(p.id);
    }
    if (typeof p.status !== 'string' || !PREMISE_STATUSES.includes(p.status)) {
      issues.push(issue('premise-status-invalid', `${path}.status is not a recognized premise status`, { path: `${path}.status` }));
      ok = false;
    }
    if (typeof p.required !== 'boolean') {
      issues.push(issue('premise-required-invalid', `${path}.required must be a boolean`, { path: `${path}.required` }));
      ok = false;
    }
    const spans = [];
    if (!Array.isArray(p.evidenceSpans) || p.evidenceSpans.length > LIMITS.maxSpansPerPremise) {
      issues.push(issue('premise-evidence-malformed', `${path}.evidenceSpans must be a bounded array`, { path: `${path}.evidenceSpans` }));
      ok = false;
    } else {
      p.evidenceSpans.forEach((s, j) => {
        const bound = bindSourceSpan(dossier, s);
        if (!bound.ok) {
          issues.push(
            issue('source-binding-invalid', `${path}.evidenceSpans[${j}]: ${bound.reason}`, {
              path: `${path}.evidenceSpans[${j}]`,
              premiseId: isNonEmptyString(p.id) ? p.id : undefined,
            }),
          );
          ok = false;
        } else {
          spans.push(bound.span);
        }
      });
      if (p.status === 'source-supported' && p.evidenceSpans.length === 0) {
        issues.push(
          issue('premise-evidence-missing', `${path} is source-supported but cites no evidence`, {
            path: `${path}.evidenceSpans`,
            premiseId: isNonEmptyString(p.id) ? p.id : undefined,
          }),
        );
        ok = false;
      }
    }
    out.push({ id: p.id, status: p.status, required: p.required, evidenceSpans: spans });
  });
  return ok ? out : null;
}

// --------------------------------------------------------------- evaluation

function invalid(issues) {
  return { status: 'invalid', issues };
}

function unresolved(issues, pendingPremises, basis) {
  return { status: 'unresolved', issues, pendingPremises: pendingPremises || [], ...(basis ? { basis } : {}) };
}

function buildBasis(operation, operands, premises) {
  return {
    operation,
    operands: operands.map((o) => cloneJson(o.original)),
    premises: cloneJson(premises),
    optionalUnresolvedPremises: premises
      .filter((p) => !p.required && (p.status === 'unresolved' || p.status === 'contradicted'))
      .map((p) => cloneJson(p)),
    evidenceSpans: dedupeSpans([
      ...operands.map((o) => o.span),
      ...premises.flatMap((p) => p.evidenceSpans),
    ]),
  };
}

function dedupeSpans(spans) {
  const seen = new Set();
  const out = [];
  for (const s of spans) {
    const key = `${s.documentId}\u0000${s.version}\u0000${s.start}\u0000${s.end}`;
    if (!seen.has(key)) {
      seen.add(key);
      out.push(cloneJson(s));
    }
  }
  return out;
}

function usablePremise(p) {
  return p.required && (p.status === 'supplied' || p.status === 'source-supported');
}

function computed(value, unit, basis) {
  return {
    status: 'computed',
    value,
    unit,
    basis,
    scope: RESULT_SCOPE,
    semanticApplicability: RESULT_APPLICABILITY,
  };
}

function multiply(operands, premises, basisOf) {
  if (operands.length !== 2) {
    return unresolved([issue('multiply-operand-count', 'multiply supports exactly one unit-rate and one count')]);
  }
  const rate = operands.find((o) => o.role === 'unit-rate');
  const count = operands.find((o) => o.role === 'count');
  if (!rate || !count) {
    const unknown = operands.filter((o) => o.role === 'unknown');
    return unresolved([
      issue(
        unknown.length ? 'operand-role-unknown' : 'multiply-roles-unsupported',
        unknown.length
          ? 'an operand has an unknown role; the quantity cannot be computed'
          : 'multiply supports exactly one unit-rate and one count',
        { relatedSpans: operands.map((o) => cloneJson(o.span)) },
      ),
    ]);
  }
  if (rate.unit.kind !== 'rate') {
    return unresolved([issue('rate-unit-not-a-rate', 'unit-rate operand does not have a NUMERATOR/DENOMINATOR unit', { relatedSpans: [cloneJson(rate.span)] })]);
  }
  if (count.unit.kind !== 'atom' || count.unit.text !== rate.unit.denominator) {
    return unresolved([
      issue(
        'rate-count-basis-mismatch',
        `count unit ${JSON.stringify(count.original.unit)} is not the rate denominator ${JSON.stringify(rate.unit.denominator)}; different counted bases are not interchangeable`,
        { relatedSpans: [cloneJson(rate.span), cloneJson(count.span)] },
      ),
    ]);
  }
  if (!premises.some(usablePremise)) {
    return unresolved(
      [issue('applicability-premise-required', 'a required supplied or source-supported pricing-basis/applicability premise is needed for rate x count')],
      [],
    );
  }
  const product = multiplyDecimals(rate.decimal, count.decimal);
  if (!withinResultBounds(product)) {
    return unresolved([issue('result-out-of-bounds', 'the exact result exceeds the supported size')]);
  }
  return { ok: true, value: formatDecimal(product), unit: rate.unit.numerator };
}

function sumLike(operation, operands) {
  const min = operation === 'add' ? 2 : 2;
  const max = operation === 'add' ? LIMITS.maxOperands : 2;
  if (operands.length < min || operands.length > max) {
    return unresolved([issue('operand-count-unsupported', `${operation} supports ${min === max ? 'exactly ' + min : min + ' to ' + max} operands`)]);
  }
  if (operands.some((o) => o.role === 'unknown')) {
    return unresolved([issue('operand-role-unknown', 'an operand has an unknown role; the quantity cannot be computed', { relatedSpans: operands.map((o) => cloneJson(o.span)) })]);
  }
  const first = operands[0];
  const compatible = operands.every((o) => o.role === first.role && o.original.unit === first.original.unit);
  if (!compatible) {
    return unresolved([
      issue('operands-incompatible', `${operation} requires the same role and the same unit for every operand; no unit conversion is performed`, {
        relatedSpans: operands.map((o) => cloneJson(o.span)),
      }),
    ]);
  }
  if (first.role === 'duration') {
    return unresolved([issue('role-unsupported', 'duration arithmetic is not supported by this calculation')]);
  }
  let acc = first.decimal;
  for (let i = 1; i < operands.length; i += 1) {
    acc = operation === 'add' ? addDecimals(acc, operands[i].decimal) : subtractDecimals(acc, operands[i].decimal);
    if (!withinResultBounds(acc)) {
      return unresolved([issue('result-out-of-bounds', 'the exact result exceeds the supported size')]);
    }
  }
  if (first.role === 'count' && !isNonNegativeInteger(acc)) {
    return unresolved([issue('count-result-out-of-domain', 'the result would leave the nonnegative integer count domain')]);
  }
  return { ok: true, value: formatDecimal(acc), unit: first.original.unit };
}

/**
 * Evaluate one exact sourced quantity.
 *
 * request: { operation, operands:[{value,unit,role,sourceSpan}],
 *            premises:[{id,status,required,evidenceSpans}], unit? }
 *
 * Returns computed | unresolved | invalid. unresolved/invalid results carry a
 * nonempty `issues` array and NEVER a `value`. Inputs are not mutated.
 */
export function evaluateQuantity(dossier, request) {
  if (!isPlainObject(request)) {
    return invalid([issue('request-malformed', 'request must be an object')]);
  }
  const issues = [];

  if (typeof request.operation !== 'string' || !QUANTITY_OPERATIONS.includes(request.operation)) {
    issues.push(issue('operation-invalid', 'operation must be multiply, add or subtract', { path: 'operation' }));
  }
  let requestedUnit;
  if (request.unit !== undefined) {
    if (!parseUnit(request.unit)) {
      issues.push(issue('requested-unit-invalid', 'unit is not in the supported unit grammar', { path: 'unit' }));
    } else {
      requestedUnit = request.unit;
    }
  }

  let operands = null;
  if (!Array.isArray(request.operands) || request.operands.length === 0 || request.operands.length > LIMITS.maxOperands) {
    issues.push(issue('operands-malformed', 'operands must be a bounded nonempty array', { path: 'operands' }));
  } else {
    const list = request.operands.map((raw, i) => validateOperand(dossier, raw, i, issues));
    if (list.every((o) => o !== null)) operands = list;
  }

  const premises = validatePremises(dossier, request.premises, issues);

  if (issues.length > 0 || operands === null || premises === null) {
    return invalid(issues.length > 0 ? issues : [issue('request-malformed', 'request could not be validated')]);
  }

  const basis = buildBasis(request.operation, operands, premises);

  const blocking = premises.filter((p) => p.required && (p.status === 'unresolved' || p.status === 'contradicted'));
  if (blocking.length > 0) {
    return unresolved(
      blocking.map((p) =>
        issue(
          p.status === 'contradicted' ? 'required-premise-contradicted' : 'required-premise-unresolved',
          `required premise ${JSON.stringify(p.id)} is ${p.status}; the quantity is not computed`,
          { premiseId: p.id, relatedSpans: cloneJson(p.evidenceSpans) },
        ),
      ),
      blocking.map((p) => cloneJson(p)),
      basis,
    );
  }

  const outcome =
    request.operation === 'multiply'
      ? multiply(operands, premises)
      : sumLike(request.operation, operands);

  if (!outcome.ok) {
    return { ...outcome, basis };
  }
  if (requestedUnit !== undefined && requestedUnit !== outcome.unit) {
    return unresolved(
      [
        issue(
          'requested-unit-mismatch',
          `requested unit ${JSON.stringify(requestedUnit)} differs from the computed unit ${JSON.stringify(outcome.unit)}; no conversion is performed without separate sourced conversion premises`,
        ),
      ],
      [],
      basis,
    );
  }
  return computed(outcome.value, outcome.unit, basis);
}

// ======================================================== S6b: deadlines
//
// Proleptic Gregorian arithmetic on integer day numbers; no Date object, no
// host clock, no host timezone, no Intl. Supported scope: date-only values and
// timestamps that are explicitly UTC ('Z' suffix, or a floating timestamp with
// request.timezone === 'UTC'). Any other zone, offset or DST need returns
// unresolved. Business days always return unresolved (no calendar arithmetic
// is implemented; no weekend/holiday defaults are invented).

export const DEADLINE_UNITS = Object.freeze(['calendar-days', 'business-days']);
export const COUNTING_CONVENTIONS = Object.freeze(['exclude-anchor-day', 'include-anchor-day']);
export const DEADLINE_LIMITS = Object.freeze({
  maxDurationDays: 3660000,
  minYear: 1,
  maxYear: 9999,
  maxQualificationSpans: 16,
  maxTimezoneChars: 64,
  maxCalendarDates: 4096,
});

function isLeapYear(y) {
  return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
}

function daysInMonth(y, m) {
  if (m === 2) return isLeapYear(y) ? 29 : 28;
  return [4, 6, 9, 11].includes(m) ? 30 : 31;
}

function daysFromCivil(y0, m, d) {
  const y = m <= 2 ? y0 - 1 : y0;
  const era = Math.floor(y / 400);
  const yoe = y - era * 400;
  const doy = Math.floor((153 * (m + (m > 2 ? -3 : 9)) + 2) / 5) + d - 1;
  const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy;
  return era * 146097 + doe - 719468;
}

function civilFromDays(z0) {
  const z = z0 + 719468;
  const era = Math.floor(z / 146097);
  const doe = z - era * 146097;
  const yoe = Math.floor((doe - Math.floor(doe / 1460) + Math.floor(doe / 36524) - Math.floor(doe / 146096)) / 365);
  const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100));
  const mp = Math.floor((5 * doy + 2) / 153);
  const d = doy - Math.floor((153 * mp + 2) / 5) + 1;
  const m = mp < 10 ? mp + 3 : mp - 9;
  return { y: m <= 2 ? yoe + era * 400 + 1 : yoe + era * 400, m, d };
}

const p2 = (n) => String(n).padStart(2, '0');
const p4 = (n) => String(n).padStart(4, '0');

const ISO_DATE_RE = /^([0-9]{4})-([0-9]{2})-([0-9]{2})$/;
const ISO_STAMP_RE = /^([0-9]{4})-([0-9]{2})-([0-9]{2})T([0-9]{2}):([0-9]{2}):([0-9]{2})(Z|[+-][0-9]{2}:[0-9]{2})?$/;

function validCivil(y, m, d) {
  return (
    y >= DEADLINE_LIMITS.minYear && y <= DEADLINE_LIMITS.maxYear && m >= 1 && m <= 12 && d >= 1 && d <= daysInMonth(y, m)
  );
}

/** Strict actual-calendar ISO date or timestamp. */
function parseAnchorDate(text) {
  if (typeof text !== 'string') return { ok: false, reason: 'dateISO must be a string' };
  let m = ISO_DATE_RE.exec(text);
  if (m) {
    const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
    if (!validCivil(y, mo, d)) return { ok: false, reason: 'dateISO is not an actual calendar date' };
    return { ok: true, kind: 'date', y, m: mo, d };
  }
  m = ISO_STAMP_RE.exec(text);
  if (m) {
    const [y, mo, d, hh, mi, ss] = [1, 2, 3, 4, 5, 6].map((i) => Number(m[i]));
    if (!validCivil(y, mo, d)) return { ok: false, reason: 'dateISO is not an actual calendar date' };
    if (hh > 23 || mi > 59 || ss > 59) return { ok: false, reason: 'dateISO has an invalid clock time' };
    if (m[7] && m[7] !== 'Z') {
      const oh = Number(m[7].slice(1, 3));
      const om = Number(m[7].slice(4, 6));
      if (oh > 23 || om > 59) return { ok: false, reason: 'dateISO has an invalid UTC offset' };
    }
    return { ok: true, kind: 'timestamp', y, m: mo, d, hh, mi, ss, zone: m[7] === undefined ? 'floating' : m[7] === 'Z' ? 'utc' : 'offset' };
  }
  return { ok: false, reason: 'dateISO must be YYYY-MM-DD or YYYY-MM-DDTHH:MM:SS[Z]' };
}

const MONTH_NAMES = [
  ['january', 'enero'],
  ['february', 'febrero'],
  ['march', 'marzo'],
  ['april', 'abril'],
  ['may', 'mayo'],
  ['june', 'junio'],
  ['july', 'julio'],
  ['august', 'agosto'],
  ['september', 'septiembre'],
  ['october', 'octubre'],
  ['november', 'noviembre'],
  ['december', 'diciembre'],
];

function normalizeText(s) {
  return s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}

/**
 * True when the literal states the calendar date y-m-d in an unambiguous
 * form: ISO, or a written month name (English/Spanish) with day and year.
 * Numeric slash/dot dates (13/11/2026 vs 11/13/2026) are NOT accepted: the
 * day/month order would be a guess.
 */
export function literalContainsDate(literal, y, m, d) {
  if (typeof literal !== 'string') return false;
  const text = normalizeText(literal);
  const iso = new RegExp(`(?<![0-9-])${p4(y)}-${p2(m)}-${p2(d)}(?![0-9])`);
  if (iso.test(text)) return true;
  const names = MONTH_NAMES[m - 1].join('|');
  const day = `(?<![0-9])0?${d}(?:st|nd|rd|th|o)?(?![0-9])`;
  const year = `(?:de\\s+|del\\s+)?${y}(?![0-9])`;
  const dayFirst = new RegExp(`${day}\\s+(?:de\\s+|of\\s+)?(?<![a-z])(?:${names})(?![a-z])\\s*,?\\s*${year}`);
  const monthFirst = new RegExp(`(?<![a-z])(?:${names})(?![a-z])\\s+${day}\\s*,?\\s*${year}`);
  return dayFirst.test(text) || monthFirst.test(text);
}

// --- Counting-convention evidence -----------------------------------------
// A literal evidences a counting convention ONLY when one clause relates an
// explicit polarity (exclude / include / not counted / counted) to a
// recognizable ANCHOR DAY (day/date of receipt, notice, delivery, ...; the day
// a notice "is received"; Spanish equivalents). A bare "including" /
// "excluding" with no anchor day ("Including taxes.") proves nothing.
// Negated exclusion ("do not exclude") and conditional / exception / mixed
// prose are left unresolved: neither polarity is reported.
const ANCHOR_EVENT = '(?:recepcion|receipt|notice|notification|notificacion|aviso|delivery|entrega|service|request|solicitud|event|evento|anchor|termination|terminacion|cancellation|cancelacion)';
const ANCHOR_RECEIVED = '(?:received|given|sent|delivered|served|issued|submitted|recibe|reciba|recibido|notifica|notifique|entrega|entregue|envia|envie)';
const ANCHOR_SRC =
  '(?:' +
  `(?:day|date)\\s+of\\s+(?:the\\s+|an?\\s+)?${ANCHOR_EVENT}` +
  `|(?:day|date)\\s+(?:on\\s+which\\s+|that\\s+|when\\s+|in\\s+which\\s+)?(?:the\\s+|a\\s+)?(?:\\w+\\s+){0,3}?(?:is|are|was|were|has\\s+been|have\\s+been)\\s+${ANCHOR_RECEIVED}` +
  `|anchor\\s+(?:day|date)` +
  `|dia\\s+(?:de\\s+(?:la\\s+|el\\s+)?|del\\s+)${ANCHOR_EVENT}` +
  `|dia\\s+en\\s+que\\s+(?:se\\s+)?(?:\\w+\\s+){0,3}?${ANCHOR_RECEIVED}` +
  ')';
const EXC_SRC =
  '(?:exclud(?:e|es|ed|ing)|exclusive\\s+of|disregard(?:ing)?' +
  "|(?:do(?:es)?\\s+not|don't|not|never)\\s+(?:count|include)(?:ing|ed)?|not\\s+(?:counted|included)" +
  '|excluy(?:e|endo|a|an)|excluid[oa]s?' +
  '|no\\s+(?:se\\s+)?(?:cuent[ae]n?|incluy[ae]n?|contar|incluir)|sin\\s+(?:contar|incluir))';
const INC_SRC =
  '(?:includ(?:e|es|ed|ing)|inclusive\\s+of|count(?:s|ed|ing)?' +
  '|incluy(?:e|endo|a|an)|incluid[oa]s?|se\\s+cuenta|cuent[ae]|contando)';
const FOLLOW_SRC = '[\\s,]+(?:(?:and|which|that|it|this|is|are|be|shall|will|must|should|se)\\s+)*';
const NEGATED_EXCLUSION = /\b(?:do(?:es)?\s+not|don't|not|never|without|no|nunca|sin)\s+(?:se\s+)?(?:exclu\w*)/;
const COMPLEX_CLAUSE = /\b(?:unless|except|but|however|if|provided|otherwise|although|whether|either|salvo|excepto|pero|si|siempre\s+que|aunque|cuando\s+no)\b/;
const NEXT_DAY_EXCLUDE = new RegExp(
  `\\b(?:day|date)\\s+(?:after|following)\\s+(?:the\\s+)?(?:day\\s+of\\s+)?(?:the\\s+)?${ANCHOR_EVENT}` +
    `|\\bdia\\s+siguiente\\s+a(?:l|\\s+la)?\\s+${ANCHOR_EVENT}`,
);

function polarityPair(src, text) {
  const pre = new RegExp(`\\b${src}\\s+(?:\\w+\\s+){0,2}?\\b${ANCHOR_SRC}`);
  const post = new RegExp(`\\b${ANCHOR_SRC}${FOLLOW_SRC}${src}\\b`);
  return pre.test(text) || post.test(text);
}

function clauseEvidence(clause) {
  const none = { exclude: false, include: false };
  if (!new RegExp(`\\b${ANCHOR_SRC}`).test(clause) && !NEXT_DAY_EXCLUDE.test(clause)) return none;
  if (NEGATED_EXCLUSION.test(clause) || COMPLEX_CLAUSE.test(clause)) return none;
  let exclude = polarityPair(EXC_SRC, clause) || NEXT_DAY_EXCLUDE.test(clause);
  // Remove exclusion phrases before testing inclusion so "not counted" does
  // not also read as "counted".
  const withoutExclusions = clause.replace(new RegExp(`\\b${EXC_SRC}\\b`, 'g'), ' ');
  const include = polarityPair(INC_SRC, withoutExclusions);
  return { exclude, include };
}

function conventionEvidence(literal) {
  const text = normalizeText(literal);
  let exclude = false;
  let include = false;
  for (const clause of text.split(/[.;!?\n]+/)) {
    const ev = clauseEvidence(clause);
    exclude = exclude || ev.exclude;
    include = include || ev.include;
  }
  return { exclude, include };
}

function strictDateOnlyOk(text) {
  const r = parseAnchorDate(text);
  return r.ok && r.kind === 'date';
}

function validateDeadlineCalendar(dossier, raw, issues) {
  const path = 'calendar';
  if (!isPlainObject(raw)) {
    issues.push(issue('calendar-malformed', 'calendar must be an object', { path }));
    return null;
  }
  let ok = true;
  const bad = (code, message, sub) => {
    issues.push(issue(code, message, { path: `${path}.${sub}` }));
    ok = false;
  };
  if (!isNonEmptyString(raw.id) || raw.id.length > LIMITS.maxIdChars) bad('calendar-id-invalid', 'calendar.id must be a non-empty bounded string', 'id');
  if (!isNonEmptyString(raw.version) || raw.version.length > LIMITS.maxIdChars) bad('calendar-version-invalid', 'calendar.version must be a non-empty bounded string', 'version');
  if (!Array.isArray(raw.weekendDays) || raw.weekendDays.length > 7 || !raw.weekendDays.every((n) => Number.isInteger(n) && n >= 0 && n <= 6)) {
    bad('calendar-weekend-invalid', 'calendar.weekendDays must be an array of integers 0-6', 'weekendDays');
  }
  if (
    !Array.isArray(raw.holidaysISO) ||
    raw.holidaysISO.length > DEADLINE_LIMITS.maxCalendarDates ||
    !raw.holidaysISO.every(strictDateOnlyOk)
  ) {
    bad('calendar-holidays-invalid', 'calendar.holidaysISO must be a bounded array of actual ISO dates', 'holidaysISO');
  }
  if (raw.provenance !== 'explicit-user-supplied' && raw.provenance !== 'source-supported') {
    bad('calendar-provenance-invalid', 'calendar.provenance is not recognized', 'provenance');
  }
  const spans = [];
  if (!Array.isArray(raw.evidenceSpans) || raw.evidenceSpans.length > LIMITS.maxSpansPerPremise) {
    bad('calendar-evidence-malformed', 'calendar.evidenceSpans must be a bounded array', 'evidenceSpans');
  } else {
    raw.evidenceSpans.forEach((s, j) => {
      const b = bindSourceSpan(dossier, s);
      if (!b.ok) {
        issues.push(issue('source-binding-invalid', `${path}.evidenceSpans[${j}]: ${b.reason}`, { path: `${path}.evidenceSpans[${j}]` }));
        ok = false;
      } else spans.push(b.span);
    });
    if (raw.provenance === 'source-supported' && raw.evidenceSpans.length === 0) {
      bad('calendar-evidence-missing', 'a source-supported calendar must cite evidence', 'evidenceSpans');
    }
  }
  if (!ok) return null;
  return {
    id: raw.id,
    version: raw.version,
    weekendDays: [...raw.weekendDays],
    holidaysISO: [...raw.holidaysISO],
    provenance: raw.provenance,
    evidenceSpans: spans,
  };
}

function validateDeadlineRequest(dossier, request, issues) {
  const out = {};

  // anchor
  const a = request.anchor;
  if (!isPlainObject(a)) {
    issues.push(issue('anchor-malformed', 'anchor must be an object', { path: 'anchor' }));
  } else {
    const parsed = parseAnchorDate(a.dateISO);
    let ok = true;
    if (!parsed.ok) {
      issues.push(issue('anchor-date-invalid', `anchor.dateISO: ${parsed.reason}`, { path: 'anchor.dateISO' }));
      ok = false;
    }
    const bound = bindSourceSpan(dossier, a.sourceSpan);
    if (!bound.ok) {
      issues.push(issue('source-binding-invalid', `anchor.sourceSpan: ${bound.reason}`, { path: 'anchor.sourceSpan' }));
      ok = false;
    } else if (parsed.ok && !literalContainsDate(bound.span.literal, parsed.y, parsed.m, parsed.d)) {
      issues.push(
        issue('anchor-date-not-in-source', 'anchor.dateISO is not stated as an unambiguous date in the cited source literal', {
          path: 'anchor.dateISO',
          relatedSpans: [bound.span],
        }),
      );
      ok = false;
    }
    if (ok) out.anchor = { parsed, original: { dateISO: a.dateISO, sourceSpan: bound.span }, span: bound.span };
  }

  // duration
  const du = request.duration;
  if (!isPlainObject(du)) {
    issues.push(issue('duration-malformed', 'duration must be an object', { path: 'duration' }));
  } else {
    let ok = true;
    let fractional = false;
    if (typeof du.value !== 'number' || !Number.isFinite(du.value)) {
      issues.push(issue('duration-value-invalid', 'duration.value must be a finite number; a missing duration is never 0', { path: 'duration.value' }));
      ok = false;
    } else if (du.value < 0 || Object.is(du.value, -0)) {
      issues.push(issue('duration-value-negative', 'duration.value must be nonnegative', { path: 'duration.value' }));
      ok = false;
    } else if (du.value > DEADLINE_LIMITS.maxDurationDays) {
      issues.push(issue('duration-out-of-bounds', 'duration.value exceeds the supported size', { path: 'duration.value' }));
      ok = false;
    } else if (!Number.isInteger(du.value)) {
      fractional = true;
    }
    if (typeof du.unit !== 'string' || !DEADLINE_UNITS.includes(du.unit)) {
      issues.push(issue('duration-unit-invalid', 'duration.unit must be calendar-days or business-days', { path: 'duration.unit' }));
      ok = false;
    }
    const bound = bindSourceSpan(dossier, du.sourceSpan);
    if (!bound.ok) {
      issues.push(issue('source-binding-invalid', `duration.sourceSpan: ${bound.reason}`, { path: 'duration.sourceSpan' }));
      ok = false;
    } else if (typeof du.value === 'number' && Number.isFinite(du.value) && du.value >= 0 && du.value <= DEADLINE_LIMITS.maxDurationDays) {
      if (!literalContainsNumericToken(bound.span.literal, String(du.value))) {
        issues.push(
          issue('numeric-value-not-in-source', `duration.value ${du.value} is not a whole numeric token in the cited source literal`, {
            path: 'duration.value',
            relatedSpans: [bound.span],
          }),
        );
        ok = false;
      }
    }
    if (ok) out.duration = { value: du.value, unit: du.unit, fractional, original: { value: du.value, unit: du.unit, sourceSpan: bound.span }, span: bound.span };
  }

  // counting convention (optional)
  if (request.countingConvention !== undefined) {
    const c = request.countingConvention;
    if (!isPlainObject(c)) {
      issues.push(issue('convention-malformed', 'countingConvention must be an object', { path: 'countingConvention' }));
    } else {
      let ok = true;
      if (typeof c.kind !== 'string' || !COUNTING_CONVENTIONS.includes(c.kind)) {
        issues.push(issue('convention-kind-invalid', 'countingConvention.kind is not recognized', { path: 'countingConvention.kind' }));
        ok = false;
      }
      const bound = bindSourceSpan(dossier, c.sourceSpan);
      if (!bound.ok) {
        issues.push(issue('source-binding-invalid', `countingConvention.sourceSpan: ${bound.reason}`, { path: 'countingConvention.sourceSpan' }));
        ok = false;
      } else if (ok) {
        const ev = conventionEvidence(bound.span.literal);
        const wantExclude = c.kind === 'exclude-anchor-day';
        const own = wantExclude ? ev.exclude : ev.include;
        const other = wantExclude ? ev.include : ev.exclude;
        if (other && own) {
          issues.push(issue('convention-ambiguous-in-source', 'the cited source literal evidences both counting conventions', { path: 'countingConvention', relatedSpans: [bound.span] }));
          ok = false;
        } else if (other) {
          issues.push(issue('convention-contradicts-source', 'the typed counting convention contradicts the cited source literal', { path: 'countingConvention.kind', relatedSpans: [bound.span] }));
          ok = false;
        } else if (!own) {
          // Validly bound but unrecognized/complex convention prose: not a
          // structural error. Route to unresolved (no date), never invalid.
          out.conventionUnresolved = issue(
            'convention-not-in-source',
            'the cited source literal does not evidence the typed counting convention in a recognized form; the deadline is not computed',
            { path: 'countingConvention.kind', relatedSpans: [bound.span] },
          );
          ok = false;
        }
      } else ok = false;
      if (ok) out.convention = { kind: c.kind, original: { kind: c.kind, sourceSpan: bound.span }, span: bound.span };
    }
  }

  // qualification spans (optional)
  out.qualificationSpans = [];
  if (request.qualificationSpans !== undefined) {
    if (!Array.isArray(request.qualificationSpans) || request.qualificationSpans.length > DEADLINE_LIMITS.maxQualificationSpans) {
      issues.push(issue('qualification-malformed', 'qualificationSpans must be a bounded array', { path: 'qualificationSpans' }));
    } else {
      request.qualificationSpans.forEach((s, j) => {
        const b = bindSourceSpan(dossier, s);
        if (!b.ok) issues.push(issue('source-binding-invalid', `qualificationSpans[${j}]: ${b.reason}`, { path: `qualificationSpans[${j}]` }));
        else out.qualificationSpans.push(b.span);
      });
    }
  }

  // timezone (optional)
  if (request.timezone !== undefined) {
    if (!isNonEmptyString(request.timezone) || request.timezone.length > DEADLINE_LIMITS.maxTimezoneChars) {
      issues.push(issue('timezone-invalid', 'timezone must be a non-empty bounded string', { path: 'timezone' }));
    } else {
      out.timezone = request.timezone;
    }
  }

  // calendar (optional)
  if (request.calendar !== undefined) {
    const cal = validateDeadlineCalendar(dossier, request.calendar, issues);
    if (cal) out.calendar = cal;
  }

  return out;
}

function buildDeadlineBasis(v, premises) {
  return {
    operation: 'deadline',
    anchor: cloneJson(v.anchor.original),
    duration: cloneJson(v.duration.original),
    ...(v.convention ? { countingConvention: cloneJson(v.convention.original) } : {}),
    qualificationSpans: cloneJson(v.qualificationSpans),
    ...(v.timezone !== undefined ? { timezone: v.timezone } : {}),
    ...(v.calendar ? { calendar: cloneJson(v.calendar) } : {}),
    premises: cloneJson(premises),
    optionalUnresolvedPremises: premises
      .filter((p) => !p.required && (p.status === 'unresolved' || p.status === 'contradicted'))
      .map((p) => cloneJson(p)),
    evidenceSpans: dedupeSpans([
      v.anchor.span,
      v.duration.span,
      ...(v.convention ? [v.convention.span] : []),
      ...v.qualificationSpans,
      ...(v.calendar ? v.calendar.evidenceSpans : []),
      ...premises.flatMap((p) => p.evidenceSpans),
    ]),
  };
}

/**
 * Evaluate one sourced deadline.
 *
 * request: { anchor:{dateISO,sourceSpan}, duration:{value,unit,sourceSpan},
 *            countingConvention?:{kind,sourceSpan}, qualificationSpans?,
 *            premises:[...], timezone?, calendar? }
 *
 * Returns computed | unresolved | invalid. unresolved/invalid results carry a
 * nonempty `issues` array and NEVER `value` or `dateISO`. Inputs are not
 * mutated. The result is conditional on the recorded premises; no legal
 * conclusion is made.
 */
export function evaluateDeadline(dossier, request) {
  if (!isPlainObject(request)) {
    return invalid([issue('request-malformed', 'request must be an object')]);
  }
  const issues = [];
  const v = validateDeadlineRequest(dossier, request, issues);
  const premises = validatePremises(dossier, request.premises, issues);

  if (issues.length > 0 || !v.anchor || !v.duration || premises === null) {
    return invalid(issues.length > 0 ? issues : [issue('request-malformed', 'request could not be validated')]);
  }

  const basis = buildDeadlineBasis(v, premises);
  const pending = [];
  const open = [];
  const anchor = v.anchor.parsed;

  const blocking = premises.filter((p) => p.required && (p.status === 'unresolved' || p.status === 'contradicted'));
  for (const p of blocking) {
    open.push(
      issue(
        p.status === 'contradicted' ? 'required-premise-contradicted' : 'required-premise-unresolved',
        `required premise ${JSON.stringify(p.id)} is ${p.status}; the deadline is not computed`,
        { premiseId: p.id, relatedSpans: cloneJson(p.evidenceSpans) },
      ),
    );
    pending.push(cloneJson(p));
  }

  if (v.duration.fractional) {
    open.push(
      issue('fractional-days-unresolved', 'fractional day durations have no defined semantics here; the deadline is not computed', {
        relatedSpans: [cloneJson(v.duration.span)],
      }),
    );
  }

  if (v.duration.unit === 'business-days') {
    open.push(
      issue(
        v.calendar ? 'business-day-arithmetic-unsupported' : 'business-calendar-required',
        v.calendar
          ? 'business-day arithmetic is not implemented; no weekend or holiday rule is applied'
          : 'business days need an explicit applicable calendar (id, version, weekends, holidays); none is assumed',
        { relatedSpans: [cloneJson(v.duration.span)] },
      ),
    );
  }
  if (v.conventionUnresolved) {
    open.push(v.conventionUnresolved);
  } else if (v.duration.unit !== 'business-days' && !v.convention) {
    open.push(
      issue('counting-convention-required', 'calendar days need an explicit sourced counting convention (exclude-anchor-day or include-anchor-day)', {
        relatedSpans: [cloneJson(v.duration.span)],
      }),
    );
  }

  // Zone policy: date-only values are zone-free calendar dates; timestamps
  // must be explicitly UTC. Only the UTC zone is supported.
  const tz = v.timezone;
  if (tz !== undefined && tz !== 'UTC') {
    open.push(issue('timezone-unsupported', `timezone ${JSON.stringify(tz)} is not supported (only UTC); no 24-hour or offset approximation is made`, { path: 'timezone' }));
  }
  if (anchor.kind === 'timestamp') {
    if (anchor.zone === 'offset') {
      open.push(issue('timestamp-offset-unsupported', 'a timestamp with a non-UTC offset is not supported; no conversion is made', { path: 'anchor.dateISO' }));
    } else if (anchor.zone === 'floating' && tz !== 'UTC') {
      open.push(issue('timezone-required', 'a timestamp without a zone is timezone-dependent; an explicit UTC zone is required', { path: 'anchor.dateISO' }));
    }
  }

  if (open.length > 0) return unresolved(open, pending, basis);

  const n = v.duration.value;
  let shift = n;
  if (v.convention.kind === 'include-anchor-day') {
    if (n === 0) {
      return unresolved(
        [issue('zero-duration-include-convention', 'a zero duration counting the anchor day has no defined end date', { relatedSpans: [cloneJson(v.convention.span)] })],
        [],
        basis,
      );
    }
    shift = n - 1;
  }
  const end = civilFromDays(daysFromCivil(anchor.y, anchor.m, anchor.d) + shift);
  if (end.y < DEADLINE_LIMITS.minYear || end.y > DEADLINE_LIMITS.maxYear) {
    return unresolved([issue('result-out-of-bounds', 'the resulting date is outside the supported year range')], [], basis);
  }
  const datePart = `${p4(end.y)}-${p2(end.m)}-${p2(end.d)}`;
  const base = {
    status: 'computed',
    dateISO: anchor.kind === 'timestamp' ? `${datePart}T${p2(anchor.hh)}:${p2(anchor.mi)}:${p2(anchor.ss)}Z` : datePart,
  };
  const timezone = anchor.kind === 'timestamp' || tz === 'UTC' ? 'UTC' : undefined;
  return {
    ...base,
    ...(timezone ? { timezone } : {}),
    basis,
    scope: RESULT_SCOPE,
    semanticApplicability: RESULT_APPLICABILITY,
  };
}
