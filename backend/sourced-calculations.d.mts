import type { Dossier, SourceSpan } from './source-dossier.mjs';

export type QuantityOperation = 'multiply' | 'add' | 'subtract';
export type OperandRole = 'unit-rate' | 'count' | 'amount' | 'duration' | 'unknown';
export type PremiseStatus = 'supplied' | 'source-supported' | 'unresolved' | 'contradicted';

export interface QuantityOperand {
  /** Strict finite decimal string; never parsed with parseFloat. */
  value: string;
  /** Bounded unit grammar: USD, active-seat, USD/active-seat. */
  unit: string;
  role: OperandRole;
  sourceSpan: SourceSpan;
}

export interface QuantityPremise {
  id: string;
  status: PremiseStatus;
  required: boolean;
  evidenceSpans: SourceSpan[];
}

export interface QuantityRequest {
  operation: QuantityOperation;
  operands: QuantityOperand[];
  premises: QuantityPremise[];
  /** Requested output unit. Validated only; never authorizes conversion. */
  unit?: string;
}

export interface CalculationIssue {
  code: string;
  message: string;
  path?: string;
  premiseId?: string;
  relatedSpans?: SourceSpan[];
}

export interface QuantityBasis {
  operation: QuantityOperation;
  operands: QuantityOperand[];
  premises: QuantityPremise[];
  /** Optional premises that were unresolved/contradicted; reported, not blocking. */
  optionalUnresolvedPremises: QuantityPremise[];
  evidenceSpans: SourceSpan[];
}

export interface QuantityComputed {
  status: 'computed';
  /** Canonical decimal string. */
  value: string;
  unit: string;
  basis: QuantityBasis;
  scope: 'conditional-on-recorded-premises';
  semanticApplicability: 'supplied-or-model-asserted-not-proven';
}

/** Never has `value` or `dateISO`. `issues` is nonempty. */
export interface QuantityUnresolved {
  status: 'unresolved';
  issues: CalculationIssue[];
  pendingPremises: QuantityPremise[];
  basis?: QuantityBasis;
}

/** Never has `value` or `dateISO`. `issues` is nonempty. */
export interface QuantityInvalid {
  status: 'invalid';
  issues: CalculationIssue[];
}

export type QuantityResult = QuantityComputed | QuantityUnresolved | QuantityInvalid;

export interface DecimalValue {
  coef: bigint;
  scale: number;
}

export type ParseDecimalResult =
  | { ok: true; decimal: DecimalValue }
  | { ok: false; reason: string };

export type ParsedUnit =
  | { kind: 'currency'; text: string }
  | { kind: 'atom'; text: string }
  | { kind: 'rate'; text: string; numerator: string; denominator: string };

export const QUANTITY_OPERATIONS: readonly QuantityOperation[];
export const OPERAND_ROLES: readonly OperandRole[];
export const PREMISE_STATUSES: readonly PremiseStatus[];
export const LIMITS: Readonly<{
  maxValueChars: number;
  maxSignificantDigits: number;
  maxScale: number;
  maxResultDigits: number;
  maxOperands: number;
  maxPremises: number;
  maxSpansPerPremise: number;
  maxIdChars: number;
  maxUnitChars: number;
}>;

export function evaluateQuantity(dossier: Dossier, request: QuantityRequest): QuantityResult;

// Reusable helpers (exact decimal, unit grammar, source/numeric binding).
export function parseStrictDecimal(text: string): ParseDecimalResult;
export function addDecimals(a: DecimalValue, b: DecimalValue): DecimalValue;
export function subtractDecimals(a: DecimalValue, b: DecimalValue): DecimalValue;
export function multiplyDecimals(a: DecimalValue, b: DecimalValue): DecimalValue;
export function formatDecimal(d: DecimalValue): string;
export function parseUnit(text: string): ParsedUnit | null;
export function literalContainsNumericToken(literal: string, value: string): boolean;
export function bindSourceSpan(
  dossier: Dossier,
  span: SourceSpan,
): { ok: true; span: SourceSpan } | { ok: false; reason: string };

// ---------------------------------------------------------------- S6b deadlines

export type DeadlineUnit = 'calendar-days' | 'business-days';
export type CountingConventionKind = 'exclude-anchor-day' | 'include-anchor-day';

export interface DeadlineCalendar {
  id: string;
  version: string;
  weekendDays: number[];
  holidaysISO: string[];
  provenance: 'explicit-user-supplied' | 'source-supported';
  evidenceSpans: SourceSpan[];
}

export interface DeadlineRequest {
  /** dateISO: strict YYYY-MM-DD or YYYY-MM-DDTHH:MM:SS[Z]; must be stated unambiguously in sourceSpan.literal. */
  anchor: { dateISO: string; sourceSpan: SourceSpan };
  /** value: whole nonnegative number whose token appears in sourceSpan.literal. */
  duration: { value: number; unit: DeadlineUnit; sourceSpan: SourceSpan };
  /** Required for calendar-days; its kind must be evidenced by the cited literal. */
  countingConvention?: { kind: CountingConventionKind; sourceSpan: SourceSpan };
  qualificationSpans?: SourceSpan[];
  premises: QuantityPremise[];
  /** Only 'UTC' is supported; anything else is unresolved. */
  timezone?: string;
  calendar?: DeadlineCalendar;
}

export interface DeadlineBasis {
  operation: 'deadline';
  anchor: { dateISO: string; sourceSpan: SourceSpan };
  duration: { value: number; unit: DeadlineUnit; sourceSpan: SourceSpan };
  countingConvention?: { kind: CountingConventionKind; sourceSpan: SourceSpan };
  qualificationSpans: SourceSpan[];
  timezone?: string;
  calendar?: DeadlineCalendar;
  premises: QuantityPremise[];
  optionalUnresolvedPremises: QuantityPremise[];
  evidenceSpans: SourceSpan[];
}

export interface DeadlineComputed {
  status: 'computed';
  /** Date-only anchor gives YYYY-MM-DD; a UTC timestamp keeps its clock (YYYY-MM-DDTHH:MM:SSZ). */
  dateISO: string;
  timezone?: 'UTC';
  basis: DeadlineBasis;
  scope: 'conditional-on-recorded-premises';
  semanticApplicability: 'supplied-or-model-asserted-not-proven';
}

/** Never has `value` or `dateISO`. `issues` is nonempty. */
export interface DeadlineUnresolved {
  status: 'unresolved';
  issues: CalculationIssue[];
  pendingPremises: QuantityPremise[];
  basis?: DeadlineBasis;
}

/** Never has `value` or `dateISO`. `issues` is nonempty. */
export interface DeadlineInvalid {
  status: 'invalid';
  issues: CalculationIssue[];
}

export type DeadlineResult = DeadlineComputed | DeadlineUnresolved | DeadlineInvalid;

export const DEADLINE_UNITS: readonly DeadlineUnit[];
export const COUNTING_CONVENTIONS: readonly CountingConventionKind[];
export const DEADLINE_LIMITS: Readonly<{
  maxDurationDays: number;
  minYear: number;
  maxYear: number;
  maxQualificationSpans: number;
  maxTimezoneChars: number;
  maxCalendarDates: number;
}>;

export function evaluateDeadline(dossier: Dossier, request: DeadlineRequest): DeadlineResult;
export function literalContainsDate(literal: string, y: number, m: number, d: number): boolean;
