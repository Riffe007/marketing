import { describe, expect, it } from "vitest";
import { EMPTY } from "@/lib/reports";
import { columnFor, merge, parseCsv, readNumber, readResultsCsv, readValues } from "@/lib/results-import";

const ID = "3f2b8c1e-1d2a-4b3c-8d4e-5f6a7b8c9d0e";
const ID2 = "9a8b7c6d-5e4f-4a3b-9c2d-1e0f9a8b7c6d";

describe("parseCsv", () => {
  it("reads quoted cells with commas, quotes and line breaks", () => {
    expect(parseCsv('a,"b, c","say ""hi""","two\nlines"\r\n1,2,3,4\r\n')).toEqual([
      ["a", "b, c", 'say "hi"', "two\nlines"],
      ["1", "2", "3", "4"],
    ]);
  });

  it("drops the byte-order mark and blank lines", () => {
    expect(parseCsv("﻿id,clicks\n\n" + ID + ",5\n\n")).toEqual([
      ["id", "clicks"],
      [ID, "5"],
    ]);
  });

  it("reads rows pasted from a spreadsheet as tab-separated", () => {
    expect(parseCsv(`id\tclicks\n${ID}\t1,200`)).toEqual([
      ["id", "clicks"],
      [ID, "1,200"],
    ]);
  });
});

describe("columnFor", () => {
  it("understands the export headings and screen labels", () => {
    expect(columnFor("id")).toBe("id");
    expect(columnFor("conversions")).toBe("conversions");
    expect(columnFor("Sign-ups")).toBe("conversions");
    expect(columnFor("Cost ($)")).toBe("spend");
    expect(columnFor("Title")).toBeNull();
  });
});

describe("readNumber", () => {
  it("accepts whole numbers with thousands commas, and cost with cents", () => {
    expect(readNumber("clicks", "1,234")).toEqual({ value: 1234 });
    expect(readNumber("spend", "$25.50")).toEqual({ value: 25.5 });
    expect(readNumber("spend", "40")).toEqual({ value: 40 });
    expect(readNumber("clicks", "")).toEqual({});
  });

  it("rejects negatives, fractions of a count, and more than two decimals", () => {
    expect(readNumber("clicks", "-3").error).toBeTruthy();
    expect(readNumber("clicks", "2.5").error).toBeTruthy();
    expect(readNumber("clicks", "abc").error).toBeTruthy();
    expect(readNumber("spend", "1.234").error).toBeTruthy();
    expect(readNumber("spend", "-1").error).toBeTruthy();
  });
});

describe("readValues and merge", () => {
  it("only returns the measures given, and keeps the rest", () => {
    const { values, errors } = readValues({ clicks: "10", opens: "", unknown: "5" });
    expect(errors).toEqual([]);
    expect(values).toEqual({ clicks: 10 });
    const { metrics } = merge({ ...EMPTY, delivered: 100, opens: 40 }, values);
    expect(metrics).toMatchObject({ delivered: 100, opens: 40, clicks: 10 });
  });

  it("refuses more opens than delivered", () => {
    expect(merge({ ...EMPTY, delivered: 10 }, { opens: 20 }).error).toBeTruthy();
  });
});

describe("readResultsCsv", () => {
  it("round-trips the Analytics export", () => {
    const exported = [
      '"id","Posted","Campaign","Channel","Title","Author","delivered","impressions","opens","clicks","engagements","conversions","unsubscribes","spend"',
      `"${ID}","2026-12-01","Winter","email","Benefits, explained","Sam","500","","120","30","","4","1","12.5"`,
      `"${ID2}","2026-12-02","","linkedin","Hiring fair","Sam","","","","","","","",""`,
    ].join("\r\n");
    const { rows, problems } = readResultsCsv(exported);
    expect(problems).toEqual([]);
    // The second piece has nothing filled in, so it changes nothing.
    expect(rows).toEqual([
      { line: 2, id: ID, values: { delivered: 500, opens: 120, clicks: 30, conversions: 4, unsubscribes: 1, spend: 12.5 } },
    ]);
  });

  it("needs an id column", () => {
    expect(readResultsCsv("title,clicks\nA,3").problems[0].message).toMatch(/id/);
  });

  it("reports bad rows by line and keeps the good ones", () => {
    const { rows, problems } = readResultsCsv(`id,clicks\nnot-an-id,3\n${ID},-1\n${ID2},7\n${ID2},8`);
    expect(rows).toEqual([{ line: 4, id: ID2, values: { clicks: 7 } }]);
    expect(problems.map((p) => p.line)).toEqual([2, 3, 5]);
  });

  it("refuses more than 200 rows", () => {
    const body = Array.from({ length: 201 }, () => `${ID},1`).join("\n");
    expect(readResultsCsv(`id,clicks\n${body}`).problems[0].message).toMatch(/200/);
  });
});
