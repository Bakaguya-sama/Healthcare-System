// VNPAY timestamps are yyyyMMddHHmmss in GMT+7.
export function parseVnpayPaymentDate(value: unknown): Date | undefined {
  const text = typeof value === 'number' ? String(value) : value;
  if (typeof text !== 'string' || !/^[1-9]\d{13}$/.test(text)) return undefined;
  const local = new Date(
    `${text.slice(0, 4)}-${text.slice(4, 6)}-${text.slice(6, 8)}T${text.slice(8, 10)}:${text.slice(10, 12)}:${text.slice(12)}Z`,
  );
  if (
    !Number.isFinite(local.getTime()) ||
    local.toISOString().slice(0, 19).replace(/\D/g, '') !== text
  )
    return undefined;
  return new Date(local.getTime() - 7 * 60 * 60 * 1000);
}
