/**
 * Every Remittance API the console can call, with its fields, as documented
 * in docs/simpaisa/remittance/. Safe to import in the browser: the forms are
 * built from this list, and the server validates input against the same
 * list, so the two cannot disagree.
 *
 * Field order is the documented order, and the signed `request` object is
 * built in that order.
 */

export type OperationId =
  | "fx"
  | "purposes"
  | "banks_pk"
  | "fetch_account"
  | "banks_bd"
  | "banks_bd_code"
  | "initiate_single"
  | "register"
  | "initiate_double"
  | "inquiry"
  | "balance";

export type FieldGroup = "Remitter" | "Beneficiary" | "Transfer" | "Request";

export interface FieldDef {
  name: string;
  label: string;
  /** Longest value the docs allow. */
  max: number;
  required: boolean;
  group: FieldGroup;
  placeholder?: string;
  /** A fixed choice instead of free text. "" means "leave out". */
  options?: { value: string; label: string }[];
  /** Digits (and a decimal point for amounts) only. */
  numeric?: boolean;
  hint?: string;
}

export interface OperationDef {
  id: OperationId;
  title: string;
  doc: string;
  method: "GET" | "POST";
  /** POST bodies are signed; GET calls carry no body and no signature. */
  signed: boolean;
  /** What the result means for money. */
  kind: "lookup" | "register" | "remit" | "inquiry";
  fields: FieldDef[];
}

const remitter: FieldDef[] = [
  { name: "remitterName", label: "Remitter name", max: 199, required: true, group: "Remitter" },
  { name: "remitterCity", label: "City", max: 199, required: true, group: "Remitter" },
  { name: "remitterAddress", label: "Address", max: 199, required: true, group: "Remitter" },
  { name: "remitterContactNo", label: "Contact number", max: 20, required: true, group: "Remitter" },
  { name: "remitterCountryCode", label: "Country code", max: 4, required: true, group: "Remitter", placeholder: "AE" },
  { name: "remitterCurrencyCode", label: "Currency code", max: 4, required: true, group: "Remitter", placeholder: "AED" },
  { name: "remitterNationalId", label: "National ID", max: 20, required: true, group: "Remitter" },
  { name: "remitterNationality", label: "Nationality", max: 20, required: true, group: "Remitter" },
];

const beneficiary: FieldDef[] = [
  { name: "beneficiaryName", label: "Beneficiary name", max: 199, required: true, group: "Beneficiary" },
  { name: "beneficiaryContactNo", label: "Contact number", max: 15, required: true, group: "Beneficiary" },
  { name: "beneficiaryAddress", label: "Address", max: 199, required: true, group: "Beneficiary" },
  {
    name: "beneficiaryAccountNo",
    label: "Account no. / IBAN / wallet",
    // The request table says 20, but an IBAN is 24 and Inquiry echoes 24.
    max: 24,
    required: true,
    group: "Beneficiary",
  },
  { name: "beneficiaryNationalId", label: "National ID", max: 20, required: true, group: "Beneficiary" },
  { name: "beneficiaryNationality", label: "Nationality", max: 49, required: true, group: "Beneficiary" },
  {
    name: "beneficiaryBankId",
    label: "Bank ID",
    // Discrepancy 6: documented as length 4, but every sample is 5 digits.
    max: 5,
    required: true,
    group: "Beneficiary",
    numeric: true,
    hint: "From the Banks screen.",
  },
  { name: "relationWithBeneficiary", label: "Relation to remitter", max: 20, required: true, group: "Beneficiary", placeholder: "Brother" },
];

const transfer = (withQid: boolean): FieldDef[] => [
  { name: "amount", label: "Amount", max: 15, required: true, group: "Transfer", numeric: true },
  { name: "narration", label: "Narration", max: 30, required: true, group: "Transfer" },
  { name: "purpose", label: "Purpose code", max: 4, required: true, group: "Transfer", numeric: true, hint: "From the Purposes screen." },
  ...(withQid
    ? [
        {
          name: "qID",
          label: "Quote ID (qID)",
          max: 20,
          required: false,
          group: "Transfer" as const,
          hint: "Optional. From Get FX Rate; not in the Initiate table (discrepancy 5).",
        },
      ]
    : []),
];

const reference: FieldDef = {
  name: "reference",
  label: "Reference",
  max: 45,
  required: true,
  group: "Request",
  hint: "Your unique reference for this remittance.",
};

export const OPERATIONS: Record<OperationId, OperationDef> = {
  fx: {
    id: "fx",
    title: "Get FX rate",
    doc: "remittance/get-fx-rate.md",
    method: "POST",
    signed: true,
    kind: "lookup",
    fields: [
      { name: "fromCurrency", label: "From currency", max: 3, required: true, group: "Request", placeholder: "USD" },
      { name: "toCurrency", label: "To currency", max: 3, required: true, group: "Request", placeholder: "PKR" },
      { name: "quantity", label: "Quantity", max: 15, required: true, group: "Request", numeric: true, placeholder: "100.0" },
    ],
  },
  purposes: {
    id: "purposes",
    title: "List payment purposes",
    doc: "remittance/list-payment-purposes.md",
    method: "GET",
    signed: false,
    kind: "lookup",
    fields: [],
  },
  banks_pk: {
    id: "banks_pk",
    title: "List banks (Pakistan)",
    doc: "remittance/pakistan/list-banks.md",
    method: "GET",
    signed: false,
    kind: "lookup",
    fields: [
      {
        name: "accountType",
        label: "Account type",
        max: 2,
        required: false,
        group: "Request",
        options: [
          { value: "", label: "Both" },
          { value: "BA", label: "Bank accounts (BA)" },
          { value: "DW", label: "Digital wallets (DW)" },
        ],
      },
    ],
  },
  fetch_account: {
    id: "fetch_account",
    title: "Verify account title (Pakistan)",
    doc: "remittance/pakistan/verify-account-title.md",
    method: "POST",
    signed: true,
    kind: "lookup",
    fields: [
      { name: "destinationBank", label: "Bank ID", max: 5, required: true, group: "Request", numeric: true },
      { name: "customerAccount", label: "Account / IBAN / wallet", max: 24, required: true, group: "Request" },
    ],
  },
  banks_bd: {
    id: "banks_bd",
    title: "List banks (Bangladesh)",
    doc: "remittance/bangladesh/list-banks.md",
    method: "GET",
    signed: false,
    kind: "lookup",
    fields: [],
  },
  banks_bd_code: {
    id: "banks_bd_code",
    title: "List banks by code (Bangladesh)",
    doc: "remittance/bangladesh/list-banks-by-code.md",
    method: "GET",
    signed: false,
    kind: "lookup",
    fields: [
      { name: "bankCode", label: "Bank code", max: 4, required: true, group: "Request", numeric: true },
      { name: "routingNo", label: "Routing number", max: 9, required: false, group: "Request", numeric: true, hint: "Leave empty to list every branch." },
    ],
  },
  initiate_single: {
    id: "initiate_single",
    title: "Remit initiate (single)",
    doc: "remittance/remit-initiate-single.md",
    method: "POST",
    signed: true,
    kind: "remit",
    fields: [reference, ...remitter, ...beneficiary, ...transfer(true)],
  },
  register: {
    id: "register",
    title: "Register remit info (double, step 1)",
    doc: "remittance/register-remit.md",
    method: "POST",
    signed: true,
    kind: "register",
    fields: [
      reference,
      ...remitter,
      ...beneficiary,
      {
        name: "amlStatus",
        label: "AML status",
        max: 20,
        required: true,
        group: "Transfer",
        hint: "Required by the table, absent from the sample (discrepancy 7).",
      },
      {
        name: "purpose",
        label: "Purpose code",
        max: 4,
        required: false,
        group: "Transfer",
        numeric: true,
        hint: "Optional: in the sample, not in the table.",
      },
    ],
  },
  initiate_double: {
    id: "initiate_double",
    title: "Remit initiate (double, step 2)",
    doc: "remittance/remit-initiate-double.md",
    method: "POST",
    signed: true,
    kind: "remit",
    fields: [
      { ...reference, hint: "The reference you registered in step 1." },
      {
        name: "remitReference",
        label: "Remit reference",
        max: 20,
        required: false,
        group: "Request",
        hint: "Optional: in the sample, not in the table (discrepancy 8).",
      },
      ...transfer(false),
    ],
  },
  inquiry: {
    id: "inquiry",
    title: "Transaction inquiry",
    doc: "remittance/transaction-inquiry.md",
    method: "GET",
    signed: false,
    kind: "inquiry",
    fields: [{ ...reference, max: 50, hint: "The reference used when initiating." }],
  },
  balance: {
    id: "balance",
    title: "Merchant balance",
    doc: "remittance/merchant-balance-inquiry.md",
    method: "GET",
    signed: false,
    kind: "lookup",
    fields: [],
  },
};

export const OPERATION_IDS = Object.keys(OPERATIONS) as OperationId[];

/** Validates input against an operation's fields. Returns values in documented order. */
export function validateInput(
  op: OperationDef,
  input: Record<string, unknown>,
): { values: Record<string, string>; errors: Record<string, string> } {
  const values: Record<string, string> = {};
  const errors: Record<string, string> = {};
  for (const field of op.fields) {
    const raw = input[field.name];
    const value = typeof raw === "string" ? raw.trim() : raw == null ? "" : String(raw).trim();
    if (!value) {
      if (field.required) errors[field.name] = `${field.label} is required.`;
      continue;
    }
    if (value.length > field.max) {
      errors[field.name] = `${field.label} is at most ${field.max} characters.`;
      continue;
    }
    if (field.numeric && !/^\d+(\.\d+)?$/.test(value)) {
      errors[field.name] = `${field.label} must be a number.`;
      continue;
    }
    if (field.options && !field.options.some((o) => o.value === value)) {
      errors[field.name] = `${field.label} must be one of the listed options.`;
      continue;
    }
    values[field.name] = value;
  }
  return { values, errors };
}

/** Purpose codes from docs/simpaisa/remittance/payment-reasons-reference.md. */
export const PURPOSE_REFERENCE: { code: string; category: string }[] = [
  { code: "1001", category: "Computer service" },
  { code: "1002", category: "Construction expenses" },
  { code: "1003", category: "Hotel accommodation" },
  { code: "1004", category: "Fees for advisory or consulting service" },
  { code: "1005", category: "Business related insurance payment" },
  { code: "1006", category: "Insurance claims payment" },
  { code: "1007", category: "Delivery fees" },
  { code: "1008", category: "Payment for services" },
  { code: "1009", category: "Office expenses" },
  { code: "1010", category: "Royalty, trademark, patent and copyright fees" },
  { code: "1011", category: "Fund investment" },
  { code: "1012", category: "Tax payment" },
  { code: "1013", category: "Utility bills" },
  { code: "1014", category: "Payment of salary" },
  { code: "1015", category: "Payment of rewards" },
  { code: "1016", category: "Payment of influencer" },
  { code: "1201", category: "Family support" },
  { code: "1202", category: "Gift and other donations" },
  { code: "1203", category: "Medical treatment" },
  { code: "1204", category: "Maintenance or other expenses" },
  { code: "1205", category: "Payments for exported goods" },
  { code: "1206", category: "Residential property purchase" },
  { code: "1207", category: "Property rental payment" },
  { code: "1208", category: "Personal transfer" },
  { code: "1301", category: "Education" },
  { code: "1302", category: "Travel" },
  { code: "1303", category: "Payment of loans" },
  { code: "1304", category: "Transportation fees" },
  { code: "1501", category: "Other purposes" },
  { code: "1601", category: "Advertising and/or public relations related expenses" },
  { code: "1602", category: "Freelance payment" },
];

/**
 * Test values the remit forms open with, so a sandbox call needs only small
 * edits. Taken from the request samples in remit-initiate-single.md and
 * register-remit.md. The reference is not here: every form generates a fresh
 * one, because Simpaisa expects each reference to be unique.
 *
 * Purpose 1152 is what every doc sample uses, although the reference table
 * does not list it. Bank 12485 is a Pakistan bank ID, so on a Bangladesh
 * environment look one up on the Banks screen first.
 */
const SAMPLE_PARTIES: Record<string, string> = {
  remitterName: "Test User",
  remitterCity: "Karachi",
  remitterAddress: "Pakistan",
  remitterContactNo: "55881422",
  remitterCountryCode: "PK",
  remitterCurrencyCode: "PKR",
  remitterNationalId: "1111111111111",
  remitterNationality: "Pakistani",
  beneficiaryName: "Test",
  beneficiaryContactNo: "55881422",
  beneficiaryAddress: "Pakistan",
  beneficiaryAccountNo: "0001763189",
  beneficiaryNationalId: "123456789",
  beneficiaryNationality: "Pakistani",
  beneficiaryBankId: "12485",
  relationWithBeneficiary: "Brother",
};

export const SAMPLE_INPUT: Partial<Record<OperationId, Record<string, string>>> = {
  initiate_single: {
    ...SAMPLE_PARTIES,
    amount: "10",
    narration: "testing",
    purpose: "1152",
  },
  register: {
    ...SAMPLE_PARTIES,
    // Not in any sample (discrepancy 7): the expected values are undocumented.
    amlStatus: "Cleared",
    purpose: "1152",
  },
  initiate_double: {
    amount: "10",
    narration: "testing",
    purpose: "1152",
  },
};
