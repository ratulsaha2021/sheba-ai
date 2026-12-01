/** Bangla (০-৯) and Arabic-Indic digits mapped to ASCII, so every stored number is searchable. */
const BANGLA_ZERO = 0x09e6;
const ARABIC_INDIC_ZERO = 0x0660;

export function toAsciiDigits(input: string): string {
  let out = "";
  for (const ch of input) {
    const code = ch.codePointAt(0)!;
    if (code >= BANGLA_ZERO && code <= BANGLA_ZERO + 9) {
      out += String(code - BANGLA_ZERO);
    } else if (code >= ARABIC_INDIC_ZERO && code <= ARABIC_INDIC_ZERO + 9) {
      out += String(code - ARABIC_INDIC_ZERO);
    } else {
      out += ch;
    }
  }
  return out;
}

export function toBanglaDigits(input: string): string {
  return input.replace(/[0-9]/g, (d) => String.fromCodePoint(BANGLA_ZERO + Number(d)));
}
