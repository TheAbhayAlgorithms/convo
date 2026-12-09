export const MAX_ATTACHMENT_BYTES = 5 * 1024 * 1024; // 5 MB

export const ALLOWED_MIME_EXACT = new Set([
  'application/pdf',
  'text/plain',
  'text/csv',
  'application/json',
  'application/zip',
  'application/x-zip-compressed',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
]);

export const ALLOWED_MIME_PREFIXES = ['image/', 'audio/', 'video/'];

export const BLOCKED_EXTENSIONS = new Set([
  'exe', 'bat', 'cmd', 'sh', 'msi', 'dll', 'scr', 'vbs', 'js', 'html', 'htm',
]);

export function formatFileSize(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function validateAttachmentFile({ name = '', type = '', size = 0 }) {
  if (!size || size <= 0) {
    return 'Selected file is empty.';
  }
  if (size > MAX_ATTACHMENT_BYTES) {
    return `File "${name}" is ${formatFileSize(size)}, which exceeds the 5 MB limit.`;
  }

  const ext = String(name).split('.').pop()?.toLowerCase() || '';
  if (BLOCKED_EXTENSIONS.has(ext)) {
    return `File type ".${ext}" is not allowed for security reasons.`;
  }

  const mime = String(type || '').toLowerCase().split(';')[0].trim();
  const isAllowed =
    ALLOWED_MIME_PREFIXES.some((prefix) => mime.startsWith(prefix)) ||
    ALLOWED_MIME_EXACT.has(mime) ||
    (!mime && !BLOCKED_EXTENSIONS.has(ext));

  if (!isAllowed) {
    return `Unsupported file type (${mime || ext}). Allowed: images, audio, video, PDF, text, CSV, Office docs, or ZIP.`;
  }

  return null;
}
