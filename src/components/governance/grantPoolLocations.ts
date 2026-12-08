// Grant pools are shown only under a "City-State-Country" name (e.g. "Louisville-KY-US").
// Registry entries named by raw coordinates are not shown, and a pool address appears once.
const CITY_STATE_COUNTRY = /^[A-Za-z][A-Za-z .']*-[A-Za-z]{2,3}-[A-Za-z]{2,3}$/;

export const isNamedPoolLocation = (location: string): boolean =>
  CITY_STATE_COUNTRY.test(location.trim());

export const selectDisplayPools = (entries: Array<[string, string]>): Array<[string, string]> => {
  const seen = new Set<string>();
  const out: Array<[string, string]> = [];
  for (const [location, address] of entries) {
    const name = location.trim();
    const key = address.toLowerCase();
    if (!isNamedPoolLocation(name) || seen.has(key)) continue;
    seen.add(key);
    out.push([name, address]);
  }
  return out;
};
