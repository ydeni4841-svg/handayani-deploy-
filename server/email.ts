import nodemailer from 'nodemailer';

export class EmailConfigurationError extends Error {
  constructor() {
    super('SMTP email settings are missing or invalid.');
    this.name = 'EmailConfigurationError';
  }
}

interface SmtpConfig {
  host: string;
  username: string;
  password: string;
  from: string;
  port: number;
  secure: boolean;
}

function readSmtpConfig(): SmtpConfig | null {
  const host = process.env.SMTP_HOST?.trim();
  const username = process.env.SMTP_USER?.trim();
  const password = process.env.SMTP_PASS;
  const from = process.env.SMTP_FROM?.trim() || username;
  const port = Number(process.env.SMTP_PORT?.trim() || '587');
  const secureSetting = process.env.SMTP_SECURE?.trim().toLowerCase();
  const secure = secureSetting ? secureSetting === 'true' : port === 465;

  if (
    !host ||
    !username ||
    !password ||
    !from ||
    !Number.isInteger(port) ||
    port < 1 ||
    port > 65535 ||
    (secureSetting && secureSetting !== 'true' && secureSetting !== 'false')
  ) {
    return null;
  }
  return { host, username, password, from, port, secure };
}

/** SMTP terkonfigurasi lengkap (tanpa mencoba koneksi). */
export function isEmailConfigured(): boolean {
  return readSmtpConfig() !== null;
}

export interface OutgoingEmail {
  to: string;
  subject: string;
  text: string;
  html?: string;
}

type EmailSender = (message: OutgoingEmail) => Promise<void>;
let senderOverride: EmailSender | null = null;

/** Test: tangkap email yang dikirim (mis. membaca kode verifikasi). null = kembali ke SMTP. */
export function setEmailSenderForTests(sender: EmailSender | null): void {
  senderOverride = sender;
}

/**
 * Bisa mengirim email? SMTP lengkap, atau (di luar production) sender test / mode konsol pengembangan.
 * Dipakai fitur yang WAJIB email (MFA, verifikasi): di production tanpa SMTP fitur tersebut menolak dengan jelas.
 */
export function canDeliverEmail(): boolean {
  return isEmailConfigured() || Boolean(senderOverride) || process.env.NODE_ENV !== 'production';
}

/** Kirim satu email. Di luar production tanpa SMTP: ditulis ke konsol server (mode pengembangan). */
export async function sendEmail(message: OutgoingEmail): Promise<void> {
  if (senderOverride) return senderOverride(message);
  const config = readSmtpConfig();
  if (!config) {
    if (process.env.NODE_ENV !== 'production' && !process.env.NODE_TEST_CONTEXT) {
      console.warn(`[DEV-EMAIL] SMTP belum dikonfigurasi — email TIDAK dikirim. Untuk: ${message.to} | ${message.subject}
${message.text}`);
      return;
    }
    if (process.env.NODE_TEST_CONTEXT) return;
    throw new EmailConfigurationError();
  }
  const transporter = nodemailer.createTransport({
    host: config.host,
    port: config.port,
    secure: config.secure,
    auth: { user: config.username, pass: config.password },
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000,
  });
  try {
    await transporter.sendMail({ from: config.from, to: message.to, subject: message.subject, text: message.text, html: message.html });
  } finally {
    transporter.close();
  }
}

const COMPANY = 'PT HANDAYANI CITRA KHATULISTIWA';
const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!);

function simpleTemplate(title: string, paragraphs: string[], code?: string): { text: string; html: string } {
  const text = [COMPANY, '', title.toUpperCase(), '', ...paragraphs.flatMap((line) => [line, '']), ...(code ? ['KODE VERIFIKASI', '', code, ''] : []),
    'Email ini dikirim secara otomatis. Mohon tidak membalas email ini.'].join('\n');
  const html = `<main style="font-family:Arial,sans-serif;color:#142C4E;line-height:1.6;max-width:600px;margin:0 auto">
<h2 style="margin-bottom:4px">${COMPANY}</h2><h3 style="margin-top:0">${escapeHtml(title)}</h3>
${paragraphs.map((line) => `<p>${escapeHtml(line)}</p>`).join('')}
${code ? `<p style="font-weight:bold">KODE VERIFIKASI</p><p style="font-size:28px;font-weight:bold;letter-spacing:6px">${escapeHtml(code)}</p>` : ''}
<p style="font-size:12px;color:#64748b">Email ini dikirim secara otomatis. Mohon tidak membalas email ini.</p></main>`;
  return { text, html };
}

export type VerificationPurpose = 'REGISTER' | 'CHANGE_EMAIL' | 'MFA';

/** Kode 6 digit untuk verifikasi email pendaftaran, email baru, atau MFA login. */
export async function sendVerificationCodeEmail(to: string, code: string, purpose: VerificationPurpose, minutes: number): Promise<void> {
  const content = {
    REGISTER: { subject: `Kode Verifikasi Email – ${COMPANY}`, title: 'Verifikasi Email Akun', intro: 'Terima kasih telah mendaftar. Masukkan kode di bawah ini untuk mengaktifkan akun Anda.' },
    CHANGE_EMAIL: { subject: `Konfirmasi Email Baru – ${COMPANY}`, title: 'Konfirmasi Email Baru', intro: 'Ada permintaan menjadikan alamat ini sebagai email akun Anda. Masukkan kode di bawah ini untuk menyetujuinya.' },
    MFA: { subject: `Kode Masuk (Verifikasi 2 Langkah) – ${COMPANY}`, title: 'Kode Masuk Akun', intro: 'Password Anda benar. Masukkan kode di bawah ini untuk menyelesaikan proses masuk.' },
  }[purpose];
  const { text, html } = simpleTemplate(content.title, [
    content.intro,
    `Kode berlaku selama ${minutes} menit dan hanya dapat digunakan satu kali.`,
    'Jangan pernah membagikan kode ini kepada siapa pun, termasuk pihak yang mengaku sebagai tim kami. Jika Anda tidak melakukan permintaan ini, abaikan email ini dan segera ganti password Anda.',
  ], code);
  await sendEmail({ to, subject: content.subject, text, html });
}

/** Pemberitahuan ke email LAMA saat email akun diminta/selesai diganti. */
export async function sendEmailChangeNotice(to: string, newEmail: string, stage: 'REQUESTED' | 'COMPLETED'): Promise<void> {
  const { text, html } = simpleTemplate(
    stage === 'REQUESTED' ? 'Permintaan Ganti Email Akun' : 'Email Akun Telah Diganti',
    [
      stage === 'REQUESTED'
        ? `Ada permintaan mengganti email akun Anda menjadi ${newEmail}. Perubahan baru berlaku setelah kode verifikasi di email baru dimasukkan.`
        : `Email akun Anda telah diganti menjadi ${newEmail}. Email ini tidak lagi dapat dipakai untuk masuk atau memulihkan password.`,
      'Jika Anda tidak melakukan perubahan ini, segera hubungi Administrator.',
    ]
  );
  await sendEmail({ to, subject: `${stage === 'REQUESTED' ? 'Permintaan ganti email' : 'Email akun diganti'} – ${COMPANY}`, text, html });
}

/** Alert keamanan untuk Admin. */
export async function sendSecurityAlertEmail(to: string, title: string, lines: string[]): Promise<void> {
  const { text, html } = simpleTemplate(`Peringatan Keamanan: ${title}`, [...lines, 'Periksa menu Audit Log di dashboard Admin untuk detail.']);
  await sendEmail({ to, subject: `[Keamanan] ${title} – ${COMPANY}`, text, html });
}

export async function sendPasswordResetEmail(email: string, code: string): Promise<void> {
  if (!senderOverride && !readSmtpConfig()) throw new EmailConfigurationError();
  await sendEmail({
    to: email,
      subject: '🔐 Kode Pemulihan Password Anda – PT HANDAYANI CITRA KHATULISTIWA',
      text: `PT HANDAYANI CITRA KHATULISTIWA

PEMULIHAN PASSWORD

Halo,

Kami menerima permintaan untuk mengatur ulang password akun Anda. Untuk memastikan keamanan akun, silakan gunakan kode verifikasi di bawah ini.

KODE VERIFIKASI ANDA

"${code}"

⏱️ Berlaku selama 4 menit

Masukkan kode tersebut pada halaman pemulihan password aplikasi untuk melanjutkan proses pengaturan ulang password Anda.

🛡️ Jaga Keamanan Akun Anda

- Jangan pernah membagikan kode verifikasi ini kepada siapa pun, termasuk pihak yang mengaku sebagai tim kami.
- Kode hanya dapat digunakan sesuai proses verifikasi yang berlaku.
- Jika Anda tidak merasa meminta pemulihan password, abaikan email ini. Tidak diperlukan tindakan lebih lanjut.

Keamanan akun Anda adalah prioritas kami. Terima kasih telah mempercayakan layanan Anda kepada PT HANDAYANI CITRA KHATULISTIWA.

Salam hangat,

Tim Dukungan PT HANDAYANI CITRA KHATULISTIWA

Email ini dikirim secara otomatis. Mohon tidak membalas email ini.`,
      html: `<main style="font-family:Arial,sans-serif;color:#142C4E;line-height:1.6;max-width:600px;margin:0 auto">
<h2 style="margin-bottom:4px">PT HANDAYANI CITRA KHATULISTIWA</h2>
<h3 style="margin-top:0">PEMULIHAN PASSWORD</h3>
<p>Halo,</p>
<p>Kami menerima permintaan untuk mengatur ulang password akun Anda. Untuk memastikan keamanan akun, silakan gunakan kode verifikasi di bawah ini.</p>
<p style="font-weight:bold">KODE VERIFIKASI ANDA</p>
<p style="font-size:28px;font-weight:bold;letter-spacing:6px">&quot;${code}&quot;</p>
<p>⏱️ Berlaku selama 4 menit</p>
<p>Masukkan kode tersebut pada halaman pemulihan password aplikasi untuk melanjutkan proses pengaturan ulang password Anda.</p>
<h3>🛡️ Jaga Keamanan Akun Anda</h3>
<ul>
<li>Jangan pernah membagikan kode verifikasi ini kepada siapa pun, termasuk pihak yang mengaku sebagai tim kami.</li>
<li>Kode hanya dapat digunakan sesuai proses verifikasi yang berlaku.</li>
<li>Jika Anda tidak merasa meminta pemulihan password, abaikan email ini. Tidak diperlukan tindakan lebih lanjut.</li>
</ul>
<p>Keamanan akun Anda adalah prioritas kami. Terima kasih telah mempercayakan layanan Anda kepada PT HANDAYANI CITRA KHATULISTIWA.</p>
<p>Salam hangat,<br>Tim Dukungan PT HANDAYANI CITRA KHATULISTIWA</p>
<p style="font-size:12px;color:#64748b">Email ini dikirim secara otomatis. Mohon tidak membalas email ini.</p>
</main>`,
  });
}
