import { parseCsv } from "@/lib/results-import";

export type Person = { email: string; first_name: string; last_name: string };

export const MAX_PEOPLE = 5000;

const EMAIL = /^[^@\s<>",;]+@[^@\s<>",;]+\.[^@\s<>",;]+$/;
const heading = (cell: string) => cell.toLowerCase().replace(/[^a-z]/g, "");
const HEADINGS: Record<string, "email" | "first" | "last" | "name"> = {
  email: "email", emailaddress: "email", mail: "email",
  firstname: "first", first: "first", fname: "first", givenname: "first",
  lastname: "last", last: "last", lname: "last", surname: "last", familyname: "last",
  name: "name", fullname: "name",
};

const splitName = (name: string) => {
  const [first = "", ...rest] = name.trim().split(/\s+/);
  return { first_name: first, last_name: rest.join(" ") };
};

/**
 * Reads people pasted in or from a spreadsheet: columns with headings, "Jo Smith <jo@x.org>", or
 * plain addresses. `rejected` counts lines without a usable address.
 */
export function readPeople(input: string): { people: Person[]; rejected: number } {
  const rows = parseCsv(input);
  const columns = (rows[0] ?? []).map((cell) => HEADINGS[heading(cell)]);
  const hasHeadings = columns.includes("email") && !rows[0].some((cell) => EMAIL.test(cell.trim()));
  const found = new Map<string, Person>();
  let rejected = 0;
  const add = (email: string, person: Omit<Person, "email">) => {
    const address = email.trim().toLowerCase();
    if (address.length <= 254 && EMAIL.test(address)) found.set(address, { email: address, ...person });
    else rejected++;
  };

  for (const row of hasHeadings ? rows.slice(1) : rows) {
    if (hasHeadings) {
      const cell = (kind: string) => (row[columns.indexOf(kind as "email")] ?? "").trim();
      const name = columns.includes("name") ? splitName(cell("name")) : { first_name: "", last_name: "" };
      add(cell("email"), { first_name: cell("first") || name.first_name, last_name: cell("last") || name.last_name });
      continue;
    }
    // No headings: several addresses may share a line, and a name sits beside or before its address.
    const cells = row.flatMap((cell) => cell.split(";")).map((cell) => cell.trim()).filter(Boolean);
    const addressed = cells.map((cell) => ({ cell, named: cell.match(/^(.*?)\s*<([^<>]+)>$/) })).filter(({ cell, named }) => named || EMAIL.test(cell));
    if (!addressed.length) rejected++;
    const others = cells.filter((cell) => !addressed.some((a) => a.cell === cell));
    for (const { cell, named } of addressed) {
      if (named) add(named[2], splitName(named[1].replace(/^"|"$/g, "")));
      else if (addressed.length === 1 && others.length === 2) add(cell, { first_name: others[0], last_name: others[1] });
      else add(cell, addressed.length === 1 && others.length === 1 ? splitName(others[0]) : { first_name: "", last_name: "" });
    }
  }
  return { people: [...found.values()], rejected };
}
