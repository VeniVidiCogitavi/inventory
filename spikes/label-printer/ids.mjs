// Item IDs per design §5.7: type letter + Crockford Base32 + mod-37 check character.
const CHECK = '0123456789ABCDEFGHJKMNPQRSTVWXYZ*~$=U';

export function itemId(n) {
  let s = '';
  for (let v = n; v > 0; v = Math.floor(v / 32)) s = CHECK[v % 32] + s;
  s = s.padStart(4, '0');
  const check = CHECK[n % 37];
  return { text: `I-${s}-${check}`, payload: `I${s}${check}` };
}
