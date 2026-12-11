// Normalize MAC-style serial numbers for OWGW and MDU device routes.
export const normalizeSerial = (serial: string): string =>
  serial.replace(/[^a-zA-Z0-9]/g, '').toLowerCase();
