import { buildWhatsappFallbackUrl, normalizePhone } from '../src/shared/domain.ts';

export interface WhatsappDispatchResult {
  deliveredViaApi: false;
  mode: 'WA_ME_LINK';
  fallbackUrl: string;
  recipient: string;
  message: string;
}

export function getConfiguredWhatsappNumber(): string {
  return normalizePhone(process.env.NEXT_PUBLIC_WHATSAPP_NUMBER || '628110000000');
}

export async function dispatchWhatsappMessage(
  phone: string,
  message: string
): Promise<WhatsappDispatchResult> {
  const recipient = normalizePhone(phone) || getConfiguredWhatsappNumber();
  const fallbackUrl = buildWhatsappFallbackUrl(recipient, message);

  return {
    deliveredViaApi: false,
    mode: 'WA_ME_LINK',
    fallbackUrl,
    recipient,
    message,
  };
}
