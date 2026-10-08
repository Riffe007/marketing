/** Military and veteran observances shown on the calendar as campaign prompts. */

export type Observance = { date: string; name: string; note?: string };

const iso = (year: number, month: number, day: number) =>
  `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;

/** The nth given weekday of a month (weekday 0 = Sunday); n = -1 means the last one. */
function nthWeekday(year: number, month: number, weekday: number, n: number) {
  if (n > 0) {
    const first = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();
    return 1 + ((weekday - first + 7) % 7) + (n - 1) * 7;
  }
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const last = new Date(Date.UTC(year, month - 1, lastDay)).getUTCDay();
  return lastDay - ((last - weekday + 7) % 7);
}

export function observancesFor(year: number): Observance[] {
  const mothersDay = nthWeekday(year, 5, 0, 2);
  const list: Observance[] = [
    { date: iso(year, 3, 29), name: "National Vietnam War Veterans Day" },
    { date: iso(year, 4, 1), name: "Month of the Military Child begins" },
    { date: iso(year, 5, 1), name: "Military Appreciation Month begins" },
    { date: iso(year, 5, mothersDay - 2), name: "Military Spouse Appreciation Day" },
    { date: iso(year, 5, nthWeekday(year, 5, 6, 3)), name: "Armed Forces Day" },
    {
      date: iso(year, 5, nthWeekday(year, 5, 1, -1)),
      name: "Memorial Day",
      note: "A day of remembrance for those who died in service; keep the tone solemn, not promotional.",
    },
    { date: iso(year, 6, 1), name: "PTSD Awareness Month begins" },
    { date: iso(year, 6, 12), name: "Women Veterans Recognition Day" },
    { date: iso(year, 6, 14), name: "U.S. Army birthday" },
    { date: iso(year, 6, 27), name: "PTSD Awareness Day" },
    { date: iso(year, 7, 4), name: "Independence Day" },
    { date: iso(year, 7, 25), name: "National Hire a Veteran Day" },
    { date: iso(year, 8, 4), name: "U.S. Coast Guard birthday" },
    { date: iso(year, 8, 7), name: "Purple Heart Day" },
    { date: iso(year, 9, 1), name: "Suicide Prevention Month begins", note: "Include the Veterans Crisis Line: dial 988 then press 1." },
    { date: iso(year, 9, 11), name: "Patriot Day" },
    { date: iso(year, 9, 18), name: "U.S. Air Force birthday" },
    { date: iso(year, 9, nthWeekday(year, 9, 5, 3)), name: "POW/MIA Recognition Day" },
    { date: iso(year, 9, nthWeekday(year, 9, 0, -1)), name: "Gold Star Mother's and Family's Day" },
    { date: iso(year, 10, 13), name: "U.S. Navy birthday" },
    { date: iso(year, 11, 1), name: "Military Family Month begins" },
    { date: iso(year, 11, 10), name: "U.S. Marine Corps birthday" },
    { date: iso(year, 11, 11), name: "Veterans Day", note: "Honors all who served; distinct from Memorial Day." },
    { date: iso(year, 12, 7), name: "Pearl Harbor Remembrance Day" },
    { date: iso(year, 12, 13), name: "National Guard birthday" },
    { date: iso(year, 12, 20), name: "U.S. Space Force birthday" },
  ];
  return list.sort((a, b) => a.date.localeCompare(b.date));
}
