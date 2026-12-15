/**
 * Math in number fields: `120/2`, `(16+8)*2`, `100px - 12`. And relative edits: `+16`, `*2`,
 * `/2` change the value there is (on several layers with different values, each its own).
 */

/** The value of an arithmetic expression (+ - * / and parentheses; px units ignored), or null. */
export function evalMath(src: string): number | null {
  const s = src.replace(/px\b/gi, "").replace(/[×x]/g, "*").replace(/÷/g, "/").replace(/,/g, ".").replace(/\s+/g, "");
  if (!s || /[^0-9.+\-*/()]/.test(s)) return null;
  let i = 0;
  const peek = () => s[i];
  const number = (): number | null => {
    const m = /^\d*\.?\d+/.exec(s.slice(i));
    if (!m) return null;
    i += m[0].length;
    return Number(m[0]);
  };
  const factor = (): number | null => {
    if (peek() === "-") {
      i++;
      const f = factor();
      return f === null ? null : -f;
    }
    if (peek() === "+") {
      i++;
      return factor();
    }
    if (peek() === "(") {
      i++;
      const v = expr();
      if (peek() !== ")") return null;
      i++;
      return v;
    }
    return number();
  };
  const term = (): number | null => {
    let v = factor();
    while (v !== null && (peek() === "*" || peek() === "/")) {
      const op = s[i++];
      const r = factor();
      if (r === null) return null;
      v = op === "*" ? v * r : v / r;
    }
    return v;
  };
  const expr = (): number | null => {
    let v = term();
    while (v !== null && (peek() === "+" || peek() === "-")) {
      const op = s[i++];
      const r = term();
      if (r === null) return null;
      v = op === "+" ? v + r : v - r;
    }
    return v;
  };
  const v = expr();
  return v !== null && i === s.length && Number.isFinite(v) ? v : null;
}

export type RelOp = "+" | "-" | "*" | "/";

/** `+16`, `*2`, `/2` (and `-=8`): a change to the value there is. A plain `-8` is a value. */
export function parseRelative(src: string): { op: RelOp; n: number } | null {
  const m = /^\s*(\+|\*|\/|×|÷|x|-=)\s*(.+)$/i.exec(src);
  if (!m) return null;
  const n = evalMath(m[2]);
  if (n === null) return null;
  const op = ({ "+": "+", "*": "*", "×": "*", x: "*", X: "*", "/": "/", "÷": "/", "-=": "-" } as const)[m[1] as "+"]!;
  return { op, n };
}

export const applyOp = (base: number, op: RelOp, n: number) =>
  op === "+" ? base + n : op === "-" ? base - n : op === "*" ? base * n : n === 0 ? base : base / n;

/** A relative edit for layers whose values differ, written as a placeholder value each layer resolves. */
export const relativeValue = (op: RelOp, n: number) => `rel(${op}${n})`;
const REL = /^rel\(([+\-*/])(-?\d*\.?\d+(?:e-?\d+)?)\)$/;
export const isRelative = (v: string | null | undefined): v is string => !!v && REL.test(v);

/** A relative placeholder applied to one layer's number (null: not a relative value). */
export function resolveRelative(v: string, base: number): number | null {
  const m = REL.exec(v);
  return m ? applyOp(base, m[1] as RelOp, Number(m[2])) : null;
}
