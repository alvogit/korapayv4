/**
 * Utility functions for the Smart ATM Gateway.
 */

/**
 * Masks a phone number to protect privacy, leaving the country/network prefix and the last 2 digits.
 * Example: +254711223344 -> +254711****44
 */
export function maskPhoneNumber(phone: string): string {
  if (!phone) return '';
  const clean = phone.trim();
  
  // Handing already masked numbers or too short numbers
  if (clean.length <= 6) {
    return clean;
  }
  
  if (clean.startsWith('+')) {
    if (clean.length > 9) {
      const prefix = clean.substring(0, 7); // keeps "+254711"
      const suffix = clean.substring(clean.length - 2); // keeps last 2 digits
      const maskedLen = Math.max(1, clean.length - 9);
      const mask = '*'.repeat(maskedLen);
      return `${prefix}${mask}${suffix}`;
    } else {
      const prefix = clean.substring(0, 3);
      const suffix = clean.substring(clean.length - 2);
      const mask = '*'.repeat(Math.max(1, clean.length - 5));
      return `${prefix}${mask}${suffix}`;
    }
  } else {
    if (clean.length > 8) {
      const prefix = clean.substring(0, 6);
      const suffix = clean.substring(clean.length - 2);
      const maskedLen = Math.max(1, clean.length - 8);
      const mask = '*'.repeat(maskedLen);
      return `${prefix}${mask}${suffix}`;
    } else {
      const prefix = clean.substring(0, 2);
      const suffix = clean.substring(clean.length - 2);
      const mask = '*'.repeat(Math.max(1, clean.length - 4));
      return `${prefix}${mask}${suffix}`;
    }
  }
}
