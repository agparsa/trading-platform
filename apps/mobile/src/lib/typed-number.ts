/**
 * What somebody typed, in the figures a number is written in.
 *
 * A Persian or Arabic keyboard types its own digits and its own decimal mark, and
 * a phone set to French or German offers a comma where the point would be. All of
 * them are the number the person meant, and all of them were "not a number" to the
 * ticket. Turned into plain figures as they are typed, so that the field, the
 * check and the server see one thing.
 */
export function asciiDigits(text: string): string {
  return text
    .replace(/[۰-۹]/g, (digit) => String(digit.charCodeAt(0) - 0x06f0))
    .replace(/[٠-٩]/g, (digit) => String(digit.charCodeAt(0) - 0x0660));
}

/**
 * The same, for a field that takes one number with a decimal point.
 *
 * One comma is somebody's decimal point. A comma with exactly three digits after
 * it might as well be a thousand, and `1,000` read as one where a thousand was
 * meant — or the other way about — is not a mistake to make with money: it is
 * left as it is, and the field says that it is not a number.
 */
export function typedNumber(text: string): string {
  const plain = asciiDigits(text)
    .replace(/٫/g, '.')
    .replace(/[\s٬\u200e\u200f]/g, '');
  if (plain.includes('.') || !/^\d*[,،]\d*$/.test(plain)) return plain;
  return /^\d{1,3}[,،]\d{3}$/.test(plain) ? plain : plain.replace(/[,،]/, '.');
}
