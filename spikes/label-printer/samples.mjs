// Test labels. The first five IDs end in the check characters E3 asks about: * ~ $ = U.
const NAMES = ['Ground Beef 80/20', 'Chicken Breast, Boneless Skinless', 'Black Beans', 'Kirkland Signature Organic Diced Tomatoes 8-pack', 'Frozen Peas', 'All-Purpose Flour', 'Salmon Fillet'];
const EXPS = ['Nov 2027', '2027-03-15', null, 'Jun 2028'];
const BASE = 37 * 120; // check value 0

export function samples(count) {
  const ids = [32, 33, 34, 35, 36].map((v) => BASE + v).concat(4000);
  for (let n = 5001; ids.length < count; n += 38) ids.push(n);
  return ids.slice(0, count).map((id, i) => ({ id, name: NAMES[i % NAMES.length], added: '2026-12-12', exp: EXPS[i % EXPS.length] }));
}
