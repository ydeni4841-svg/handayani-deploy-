import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { getClientIp, type AuthedRequest } from '../security.ts';
import { isUniqueViolation, type AuditInput } from '../repositories/accounts.ts';

/** Error dengan status HTTP; pesan dikirim apa adanya ke klien sebagai { error }. */
export class HttpError extends Error {
  // Field eksplisit (bukan parameter property): `npm start` menjalankan .ts langsung dengan Node (strip-only).
  readonly status: number;
  readonly extra?: Record<string, unknown>;

  constructor(status: number, message: string, extra?: Record<string, unknown>) {
    super(message);
    this.status = status;
    this.extra = extra;
  }
}

/** Membungkus handler async: HttpError → status terkait; pelanggaran UNIQUE → 409; lainnya → error handler. */
export function handle(
  fn: (req: AuthedRequest, res: Response) => Promise<unknown>,
  uniqueViolationMessage = 'Data yang sama sudah terdaftar.'
): RequestHandler {
  return (req: Request, res: Response, next: NextFunction) => {
    fn(req as AuthedRequest, res).catch((error: unknown) => {
      if (res.headersSent) return next(error);
      if (error instanceof HttpError) return res.status(error.status).json({ error: error.message, ...error.extra });
      if (isUniqueViolation(error)) return res.status(409).json({ error: uniqueViolationMessage });
      return next(error);
    });
  };
}

/** Audit atas nama aktor sesi; pegawai yang bertindak sebagai Admin tetap tercatat dengan role aslinya. */
export function auditFor(
  req: AuthedRequest,
  input: Omit<AuditInput, 'actorUserId' | 'actorName' | 'actorRole' | 'ipAddress'>
): AuditInput {
  return {
    actorUserId: req.session!.userId,
    actorName: req.session!.name,
    actorRole: req.session!.delegatedFrom ?? req.session!.role,
    ipAddress: getClientIp(req),
    ...input,
  };
}
