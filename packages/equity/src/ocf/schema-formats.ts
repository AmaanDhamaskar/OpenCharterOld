const fullDate = /^\d{4}-\d{2}-\d{2}$/;
const timeAndOffset =
  /^[Tt]([01]\d|2[0-3]):([0-5]\d):([0-5]\d|60)(?:\.\d+)?([Zz]|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/;

// UTC dates of positive leap seconds from the IANA leap-seconds.list.
const leapSecondDates = new Set([
  "1972-06-30",
  "1972-12-31",
  "1973-12-31",
  "1974-12-31",
  "1975-12-31",
  "1976-12-31",
  "1977-12-31",
  "1978-12-31",
  "1979-12-31",
  "1981-06-30",
  "1982-06-30",
  "1983-06-30",
  "1985-06-30",
  "1987-12-31",
  "1989-12-31",
  "1990-12-31",
  "1992-06-30",
  "1993-06-30",
  "1994-06-30",
  "1995-12-31",
  "1997-06-30",
  "1998-12-31",
  "2005-12-31",
  "2008-12-31",
  "2012-06-30",
  "2015-06-30",
  "2016-12-31",
]);

export function isDate(value: string): boolean {
  if (!fullDate.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return (
    Number.isFinite(date.getTime()) && date.toISOString().startsWith(value)
  );
}

export function isDateTime(value: string): boolean {
  const date = value.slice(0, 10);
  if (!isDate(date)) return false;
  const time = timeAndOffset.exec(value.slice(10));
  if (!time) return false;
  const [, hour, minute, second, offset] = time;
  if (second !== "60") return true;

  // Normalize the preceding second to UTC so an offset can cross midnight.
  const utc = new Date(`${date}T${hour}:${minute}:59${offset.toUpperCase()}`);
  const iso = utc.toISOString();
  return (
    iso.endsWith("T23:59:59.000Z") && leapSecondDates.has(iso.slice(0, 10))
  );
}
