import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const shell = vi.hoisted(() => ({
  native: true,
  granted: true,
  numbers: [] as string[],
}));
vi.mock("../native/shell", () => ({
  isNativeApp: () => shell.native,
  HangyulShell: { readContactPhoneNumbers: vi.fn(async () => ({ numbers: shell.numbers })) },
}));
vi.mock("../native/permissions", () => ({ hasNativePermission: vi.fn(async () => shell.granted) }));

import { HangyulShell } from "../native/shell";
import { getContactPhoneHashes, inBatches } from "./contacts";
import { hashPhone } from "./phone";

beforeEach(() => {
  shell.native = true;
  shell.granted = true;
  shell.numbers = [];
});
afterEach(() => {
  vi.clearAllMocks();
  delete window.hangyulContacts;
});

describe("getContactPhoneHashes in the native apps", () => {
  it("hashes each valid number once, in the member's own country, and drops the rest", async () => {
    shell.numbers = ["010-1234-5678", "+82 10 1234 5678", "02-123-4567", "hello", "+1 201-555-0123"];
    const hashes = await getContactPhoneHashes("KR");
    expect(hashes).toEqual([await hashPhone("KR", "01012345678"), await hashPhone("US", "2015550123")]);
    expect(hashes[0]).toBe("2efdd01fdf56e3f07de56acd9d40beb256d5983aec5f6d597c2c48354f35f9e0");
  });

  it("never reads the address book without the permission", async () => {
    shell.granted = false;
    await expect(getContactPhoneHashes("KR")).resolves.toEqual([]);
    expect(HangyulShell.readContactPhoneNumbers).not.toHaveBeenCalled();
  });
});

describe("getContactPhoneHashes on the web", () => {
  it("uses another wrapper's bridge when there is one", async () => {
    shell.native = false;
    window.hangyulContacts = { getPhoneHashes: () => ["a", 1 as unknown as string] };
    await expect(getContactPhoneHashes()).resolves.toEqual(["a"]);
  });

  it("is empty without one", async () => {
    shell.native = false;
    await expect(getContactPhoneHashes()).resolves.toEqual([]);
  });
});

it("splits into the API's 1000-hash requests", () => {
  const items = Array.from({ length: 2001 }, (_, i) => i);
  expect(inBatches(items).map((b) => b.length)).toEqual([1000, 1000, 1]);
  expect(inBatches([])).toEqual([]);
});
