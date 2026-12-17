import { describe, expect, it } from "vitest";

import { bodyToJson } from "@/lib/api-logs";
import { OPERATIONS, validateInput } from "@/lib/simpaisa/remittance/operations";
import { readInitiateCode, readState } from "@/lib/simpaisa/remittance/states";

describe("final states", () => {
  it("only remitted and rejected are final", () => {
    expect(readState("remitted").state).toBe("remitted");
    expect(readState("rejected").state).toBe("rejected");
    for (const s of ["in_process", "published", "in_review", "on_hold", "stuck", "aml_review", "", "weird", null]) {
      expect(readState(s).state).toBe("pending");
    }
  });

  it("reads reversed as rejected, flagged", () => {
    expect(readState("reversed")).toMatchObject({ state: "rejected", reversed: true });
  });

  it("treats an accepted initiate as pending, not paid", () => {
    expect(readInitiateCode("0000").state).toBe("pending");
    expect(readInitiateCode("0005").state).toBe("pending");
    expect(readInitiateCode("0009").state).toBe("rejected");
    expect(readInitiateCode("7777").state).toBe("pending");
    expect(readInitiateCode(null).state).toBe("pending");
  });
});

describe("input validation", () => {
  it("keeps documented order, drops empty optionals, enforces lengths", () => {
    const { values, errors } = validateInput(OPERATIONS.initiate_double, {
      purpose: "1201",
      narration: "gift",
      amount: "100",
      reference: " r-1 ",
      remitReference: "",
    });
    expect(errors).toEqual({});
    expect(Object.keys(values)).toEqual(["reference", "amount", "narration", "purpose"]);
    expect(values.reference).toBe("r-1");

    const bad = validateInput(OPERATIONS.fx, { fromCurrency: "USDX", toCurrency: "", quantity: "ten" });
    expect(Object.keys(bad.errors).sort()).toEqual(["fromCurrency", "quantity", "toCurrency"]);
  });
});

describe("log redaction", () => {
  it("redacts signatures and keys, masks personal identifiers", () => {
    const logged = bodyToJson({
      request: {
        reference: "r-1",
        beneficiaryAccountNo: "PK28TMFB0000000045745227",
        remitterNationalId: "4210112345671",
        privateKeyPem: "-----BEGIN",
      },
      signature: "abc",
    }) as Record<string, Record<string, string>>;
    expect(logged.signature).toBe("[redacted]");
    expect(logged.request!.privateKeyPem).toBe("[redacted]");
    expect(logged.request!.beneficiaryAccountNo).toBe("••••5227");
    expect(logged.request!.remitterNationalId).toBe("••••5671");
    expect(logged.request!.reference).toBe("r-1");
  });
});

describe("sample data on the remit forms", () => {
  it("passes validation as-is, once a reference is added", async () => {
    const { SAMPLE_INPUT } = await import("@/lib/simpaisa/remittance/operations");
    for (const id of ["initiate_single", "register", "initiate_double"] as const) {
      const { errors } = validateInput(OPERATIONS[id], { ...SAMPLE_INPUT[id], reference: "RFQ-TEST-1" });
      expect(errors, id).toEqual({});
    }
  });
});
