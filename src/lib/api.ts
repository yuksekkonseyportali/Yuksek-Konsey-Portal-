import type { FileAttachment } from '../types/portal';

let memoryToken: string | null = null;

export function setAuthToken(token: string | null) {
  memoryToken = token;
}

export function getAuthToken(): string | null {
  return memoryToken;
}

export async function apiFetch<T = unknown>(
  path: string,
  options: RequestInit = {}
): Promise<T> {
  const headers = new Headers(options.headers || {});
  if (!headers.has('Content-Type') && !(options.body instanceof FormData)) {
    headers.set('Content-Type', 'application/json');
  }
  if (memoryToken) {
    headers.set('Authorization', `Bearer ${memoryToken}`);
  }

  const res = await fetch(path, { ...options, headers });
  const contentType = res.headers.get('content-type') || '';
  if (!res.ok) {
    let errMsg = `İstek başarısız oldu (${res.status})`;
    if (contentType.includes('application/json')) {
      const data = (await res.json()) as { error?: string };
      if (data.error) errMsg = data.error;
    }
    throw new Error(errMsg);
  }
  if (contentType.includes('application/json')) {
    return (await res.json()) as T;
  }
  return (await res.text()) as unknown as T;
}

export async function uploadFiles(
  fileList: FileList | File[],
  meta?: { category?: string; visibility?: string; council_id?: number | null; unit_id?: number | null }
): Promise<FileAttachment[]> {
  const arr = Array.from(fileList);
  if (arr.length === 0) return [];
  const form = new FormData();
  for (const f of arr) {
    form.append('files', f);
  }
  if (meta?.category) form.append('category', meta.category);
  if (meta?.visibility) form.append('visibility', meta.visibility);
  if (meta?.council_id != null) form.append('council_id', String(meta.council_id));
  if (meta?.unit_id != null) form.append('unit_id', String(meta.unit_id));

  const data = await apiFetch<{ files: FileAttachment[] }>('/api/files/upload', {
    method: 'POST',
    body: form,
  });
  return data.files;
}

export async function downloadAuthorizedBlob(url: string, filename: string): Promise<void> {
  const headers = new Headers();
  if (memoryToken) {
    headers.set('Authorization', `Bearer ${memoryToken}`);
  }
  const res = await fetch(url, { headers });
  if (!res.ok) {
    let msg = 'Dosya indirilemedi.';
    try {
      const json = (await res.json()) as { error?: string };
      if (json.error) msg = json.error;
    } catch {
      // ignore
    }
    throw new Error(msg);
  }
  const blob = await res.blob();
  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = objectUrl;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(objectUrl), 10000);
}

export async function fetchAuthorizedObjectUrl(url: string): Promise<string> {
  const headers = new Headers();
  if (memoryToken) {
    headers.set('Authorization', `Bearer ${memoryToken}`);
  }
  const res = await fetch(url, { headers });
  if (!res.ok) {
    throw new Error('Önizleme yüklenemedi.');
  }
  const blob = await res.blob();
  return URL.createObjectURL(blob);
}

export function formatCurrency(val: number): string {
  return new Intl.NumberFormat('tr-TR', {
    style: 'currency',
    currency: 'TRY',
    minimumFractionDigits: 2,
  }).format(Number(val || 0));
}

export function formatDateTime(str: string | null | undefined): string {
  if (!str) return '-';
  return str.replace('T', ' ').slice(0, 16);
}
