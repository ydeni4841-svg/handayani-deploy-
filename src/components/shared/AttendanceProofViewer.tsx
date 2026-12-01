import { DocumentViewer } from './DocumentViewer';

export function AttendanceProofViewer({
  attendanceId,
  fileName,
  mimeType,
  onClose,
}: {
  attendanceId: string;
  fileName: string;
  mimeType?: string;
  onClose: () => void;
}) {
  return (
    <DocumentViewer
      document={{
        url: `/api/attendance/${encodeURIComponent(attendanceId)}/proof`,
        fileName,
        mimeType,
        title: 'Bukti Absensi',
      }}
      onClose={onClose}
    />
  );
}
