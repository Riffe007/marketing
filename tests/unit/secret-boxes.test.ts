import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { NAV } from "@/lib/navigation";

const files = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((f) => (f.isDirectory() ? files(join(dir, f.name)) : f.name.endsWith(".tsx") ? [join(dir, f.name)] : []));

describe("ease of use", () => {
  it("only sign-in screens have password boxes, so browsers never fill a key with someone's password", () => {
    const boxes = files("src").filter((f) => /type="password"|\? "password"/.test(readFileSync(f, "utf8"))).map((f) => f.replaceAll("\\", "/"));
    expect(boxes.sort()).toEqual(["src/app/login/page.tsx", "src/app/reset-password/page.tsx"]);
  });
  it("keeps setup screens folded away and every screen listed once", () => {
    const hrefs = NAV.flatMap((s) => s.items.map((i) => i.href));
    expect(new Set(hrefs).size).toBe(hrefs.length);
    expect(NAV.filter((s) => s.folded).flatMap((s) => s.items.map((i) => i.href))).toContain("/integrations");
    expect(NAV.find((s) => !s.folded)?.items.map((i) => i.href)).toContain("/approvals");
  });
});
