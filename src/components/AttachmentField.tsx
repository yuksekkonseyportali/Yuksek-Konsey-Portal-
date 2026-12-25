import React, { useEffect, useState } from 'react';
import { Download, Eye, FileText, Image as ImageIcon, Loader2, Mic, Paperclip, Upload, X } from 'lucide-react';
import {
  downloadFirestoreFile,
  fetchFileObjectUrl,
  uploadFilesToFirestore,
} from '../lib/portalStore';
import type { FileAttachment, PortalUser } from '../types/portal';

function isImageAttachment(file: FileAttachment): boolean {
  const mime = String(file.mime_type || '').toLowerCase();
  if (mime.startsWith('image/')) return true;
  return /\.(png|jpe?g|webp|gif|bmp|avif|svg)$/i.test(String(file.original_name || ''));
}

function isPdfAttachment(file: FileAttachment): boolean {
  const mime = String(file.mime_type || '').toLowerCase();
  return mime === 'application/pdf' || /\.pdf$/i.test(String(file.original_name || ''));
}

function isAudioAttachment(file: FileAttachment): boolean {
  const mime = String(file.mime_type || '').toLowerCase();
  if (mime.startsWith('audio/')) return true;
  return /\.(webm|ogg|mp3|wav|m4a|aac|opus)$/i.test(String(file.original_name || ''));
}

interface InlineAudioPlayerProps {
  file: FileAttachment;
  onDownload?: (file: FileAttachment) => void;
  onRemove?: (file: FileAttachment) => void;
}

const InlineAudioPlayer: React.FC<InlineAudioPlayerProps> = ({ file, onDownload, onRemove }) => {
  const [url, setUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    let createdUrl: string | null = null;
    setLoading(true);
    setFailed(false);

    fetchFileObjectUrl(file.id)
      .then((objectUrl) => {
        if (!active) {
          URL.revokeObjectURL(objectUrl);
          return;
        }
        createdUrl = objectUrl;
        setUrl(objectUrl);
        setLoading(false);
      })
      .catch(() => {
        if (active) {
          setFailed(true);
          setLoading(false);
        }
      });

    return () => {
      active = false;
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [file.id]);

  return (
    <div className="rounded-lg border border-[#C4C9D4]/30 bg-[#070609] p-2.5 space-y-2 w-full">
      <div className="flex items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-2 min-w-0">
          <Mic className="w-3.5 h-3.5 text-[#D1D5DB] shrink-0" />
          <span className="text-white truncate">{file.original_name}</span>
          {file.size_bytes > 0 && (
            <span className="text-[#9CA3AF] font-mono tabular-nums text-[10px] shrink-0">
              {(file.size_bytes / 1024).toFixed(0)} KB
            </span>
          )}
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          {onDownload && (
            <button
              type="button"
              onClick={() => onDownload(file)}
              className="p-1 text-[#D1D5DB] hover:text-white transition-colors cursor-pointer"
              title="Ses kaydını indir"
            >
              <Download className="w-3.5 h-3.5" />
            </button>
          )}
          {onRemove && (
            <button
              type="button"
              onClick={() => onRemove(file)}
              className="p-1 text-[#9CA3AF] hover:text-rose-400 transition-colors cursor-pointer"
              title="Ses kaydını kaldır"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>
      {loading && (
        <div className="flex items-center gap-2 text-[11px] text-[#9CA3AF]">
          <Loader2 className="w-3.5 h-3.5 animate-spin" />
          <span>Ses kaydı yükleniyor...</span>
        </div>
      )}
      {!loading && failed && (
        <p className="text-[11px] text-rose-400">Ses kaydı yüklenemedi.</p>
      )}
      {!loading && !failed && url && (
        <audio controls preload="metadata" src={url} className="w-full h-9" />
      )}
    </div>
  );
};

interface InlineImageThumbProps {
  file: FileAttachment;
  onPreview: (file: FileAttachment, existingUrl?: string) => void;
  onDownload?: (file: FileAttachment) => void;
  onRemove?: (file: FileAttachment) => void;
  compact?: boolean;
}

const InlineImageThumb: React.FC<InlineImageThumbProps> = ({
  file,
  onPreview,
  onDownload,
  onRemove,
  compact = false,
}) => {
  const [url, setUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    let createdUrl: string | null = null;
    setLoading(true);
    setFailed(false);

    fetchFileObjectUrl(file.id)
      .then((objectUrl) => {
        if (!active) {
          URL.revokeObjectURL(objectUrl);
          return;
        }
        createdUrl = objectUrl;
        setUrl(objectUrl);
        setLoading(false);
      })
      .catch(() => {
        if (active) {
          setFailed(true);
          setLoading(false);
        }
      });

    return () => {
      active = false;
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [file.id]);

  return (
    <div
      className={`group relative rounded-lg overflow-hidden border border-[#C4C9D4]/30 bg-[#070609] flex flex-col ${
        compact ? 'w-28' : 'w-36 sm:w-40'
      }`}
    >
      <button
        type="button"
        onClick={() => onPreview(file, url || undefined)}
        className={`relative w-full ${compact ? 'h-24' : 'h-28 sm:h-32'} bg-[#0B090E] overflow-hidden cursor-pointer flex items-center justify-center`}
        title={`${file.original_name} — büyütmek için tıklayın`}
      >
        {loading && (
          <div className="flex flex-col items-center justify-center gap-1 text-[#9CA3AF]">
            <Loader2 className="w-4 h-4 animate-spin" />
          </div>
        )}
        {!loading && failed && (
          <div className="flex flex-col items-center justify-center gap-1 text-[#9CA3AF] px-2 text-center">
            <ImageIcon className="w-5 h-5" />
            <span className="text-[10px] leading-tight">Önizleme yüklenemedi</span>
          </div>
        )}
        {!loading && !failed && url && (
          <img
            src={url}
            alt={file.original_name}
            referrerPolicy="no-referrer"
            className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-200"
          />
        )}
      </button>

      {onRemove && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onRemove(file);
          }}
          className="absolute top-1.5 right-1.5 p-1 rounded-full bg-black/75 border border-white/25 text-white hover:bg-rose-700 transition-colors cursor-pointer"
          title="Fotoğrafı kaldır"
        >
          <X className="w-3 h-3" />
        </button>
      )}

      <div className="flex items-center justify-between gap-1.5 px-2 py-1.5 border-t border-[#C4C9D4]/20 bg-[#0B090E]/95">
        <span className="text-[10px] text-[#E5E7EB] truncate" title={file.original_name}>
          {file.original_name}
        </span>
        {onDownload && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onDownload(file);
            }}
            className="text-[#D1D5DB] hover:text-white shrink-0 cursor-pointer"
            title="İndir"
          >
            <Download className="w-3 h-3" />
          </button>
        )}
      </div>
    </div>
  );
};

interface PreviewModalProps {
  previewFile: { file: FileAttachment; url: string; ownsUrl: boolean } | null;
  onClose: () => void;
  onDownload: (file: FileAttachment) => void;
}

const AttachmentPreviewModal: React.FC<PreviewModalProps> = ({
  previewFile,
  onClose,
  onDownload,
}) => {
  if (!previewFile) return null;
  const isImg = isImageAttachment(previewFile.file);
  return (
    <div
      className="fixed inset-0 z-50 bg-black/85 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="max-w-4xl w-full max-h-[88vh] bg-[#0E0C12] border border-[#C4C9D4]/40 rounded-xl overflow-hidden flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-[#C4C9D4]/25">
          <span className="text-sm font-medium text-white truncate">
            {previewFile.file.original_name}
          </span>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => onDownload(previewFile.file)}
              className="inline-flex items-center gap-1 px-3 py-1 text-xs rounded-md bg-[#EAECEF] hover:bg-white text-[#09080C] font-semibold cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>İndir</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-1 text-xs rounded-md border border-[#C4C9D4]/35 text-[#D1D5DB] hover:text-white cursor-pointer"
            >
              Kapat
            </button>
          </div>
        </div>
        <div className="flex-1 overflow-auto p-4 flex items-center justify-center bg-[#070609]">
          {isImg ? (
            <img
              src={previewFile.url}
              alt={previewFile.file.original_name}
              referrerPolicy="no-referrer"
              className="max-h-[75vh] object-contain rounded-lg"
            />
          ) : (
            <iframe
              src={previewFile.url}
              title={previewFile.file.original_name}
              className="w-full h-[72vh] rounded-lg bg-white"
            />
          )}
        </div>
      </div>
    </div>
  );
};

interface AttachmentUploaderProps {
  attachments: FileAttachment[];
  onChange: (next: FileAttachment[]) => void;
  currentUser: PortalUser;
  category?: string;
  visibility?: 'all' | 'council' | 'unit' | 'executive' | 'roster' | 'exam' | 'private_note' | 'private_assistant';
  councilId?: string | null;
  unitId?: string | null;
  noteId?: string | null;
  label?: string;
  accept?: string;
}

export const AttachmentUploader: React.FC<AttachmentUploaderProps> = ({
  attachments,
  onChange,
  currentUser,
  category = 'belge',
  visibility = 'unit',
  councilId,
  unitId,
  noteId,
  label = 'Fotoğraf veya Belge Ekle',
  accept = 'image/*,.pdf,.doc,.docx,.xls,.xlsx,.txt,.csv',
}) => {
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [previewFile, setPreviewFile] = useState<{
    file: FileAttachment;
    url: string;
    ownsUrl: boolean;
  } | null>(null);

  useEffect(() => {
    return () => {
      if (previewFile?.ownsUrl && previewFile.url) URL.revokeObjectURL(previewFile.url);
    };
  }, [previewFile]);

  const handleSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    setUploading(true);
    setError(null);
    try {
      const uploaded = await uploadFilesToFirestore(
        files,
        {
          category,
          visibility,
          council_id: councilId,
          unit_id: unitId,
          note_id: noteId,
        },
        currentUser
      );
      onChange([...attachments, ...uploaded]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Dosya yüklenemedi.');
    } finally {
      setUploading(false);
      e.target.value = '';
    }
  };

  const handlePreview = async (file: FileAttachment, existingUrl?: string) => {
    setError(null);
    if (existingUrl) {
      setPreviewFile({ file, url: existingUrl, ownsUrl: false });
      return;
    }
    try {
      const url = await fetchFileObjectUrl(file.id);
      setPreviewFile({ file, url, ownsUrl: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Önizleme açılamadı');
    }
  };

  const handleDownload = async (file: FileAttachment) => {
    setError(null);
    try {
      await downloadFirestoreFile(file);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'İndirme hatası');
    }
  };

  const imageFiles = attachments.filter(isImageAttachment);
  const audioFiles = attachments.filter((f) => !isImageAttachment(f) && isAudioAttachment(f));
  const docFiles = attachments.filter((f) => !isImageAttachment(f) && !isAudioAttachment(f));

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs font-medium text-[#D1D5DB]">{label}</span>
        <label className="inline-flex items-center gap-2 px-3 py-1.5 text-xs font-medium rounded-lg border border-[#C4C9D4]/40 bg-[#070609] text-white hover:border-white cursor-pointer transition-colors whitespace-nowrap">
          <Upload className="w-3.5 h-3.5" />
          <span>{uploading ? 'Yükleniyor...' : 'Dosya / PDF Seç'}</span>
          <input
            type="file"
            multiple
            accept={accept}
            className="hidden"
            onChange={handleSelect}
            disabled={uploading}
          />
        </label>
      </div>
      {error && <p className="text-xs text-rose-400">{error}</p>}
      {imageFiles.length > 0 && (
        <div className="flex flex-wrap gap-2 pt-1">
          {imageFiles.map((file) => (
            <InlineImageThumb
              key={file.id}
              file={file}
              compact
              onPreview={handlePreview}
              onRemove={(target) => onChange(attachments.filter((a) => a.id !== target.id))}
            />
          ))}
        </div>
      )}
      {audioFiles.length > 0 && (
        <div className="space-y-2 pt-1">
          {audioFiles.map((file) => (
            <InlineAudioPlayer
              key={file.id}
              file={file}
              onDownload={handleDownload}
              onRemove={(target) => onChange(attachments.filter((a) => a.id !== target.id))}
            />
          ))}
        </div>
      )}
      {docFiles.length > 0 && (
        <div className="space-y-1.5 pt-1">
          {docFiles.map((file) => (
            <div
              key={file.id}
              className="flex items-center justify-between gap-2 px-3 py-1.5 rounded-lg border border-[#C4C9D4]/25 bg-[#070609] text-xs"
            >
              <div className="flex items-center gap-2 min-w-0">
                <Paperclip className="w-3.5 h-3.5 text-[#D1D5DB] shrink-0" />
                <span className="truncate text-white">{file.original_name}</span>
                <span className="text-[#9CA3AF] font-mono tabular-nums shrink-0">
                  {(file.size_bytes / 1024).toFixed(1)} KB
                </span>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                {isPdfAttachment(file) && (
                  <button
                    type="button"
                    onClick={() => handlePreview(file)}
                    className="p-1 text-[#9CA3AF] hover:text-white transition-colors cursor-pointer"
                    title="Belgeyi görüntüle"
                  >
                    <Eye className="w-3.5 h-3.5" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => onChange(attachments.filter((a) => a.id !== file.id))}
                  className="p-1 text-[#9CA3AF] hover:text-rose-400 transition-colors cursor-pointer"
                  title="Eki kaldır"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      <AttachmentPreviewModal
        previewFile={previewFile}
        onClose={() => setPreviewFile(null)}
        onDownload={handleDownload}
      />
    </div>
  );
};

export const AttachmentList: React.FC<{ attachments?: FileAttachment[] }> = ({ attachments }) => {
  const [previewFile, setPreviewFile] = useState<{
    file: FileAttachment;
    url: string;
    ownsUrl: boolean;
  } | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  useEffect(() => {
    return () => {
      if (previewFile?.ownsUrl && previewFile.url) URL.revokeObjectURL(previewFile.url);
    };
  }, [previewFile]);

  if (!attachments || attachments.length === 0) return null;

  const handleDownload = async (file: FileAttachment) => {
    setActionError(null);
    try {
      await downloadFirestoreFile(file);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'İndirme hatası');
    }
  };

  const handlePreview = async (file: FileAttachment, existingUrl?: string) => {
    setActionError(null);
    if (existingUrl) {
      setPreviewFile({ file, url: existingUrl, ownsUrl: false });
      return;
    }
    try {
      const url = await fetchFileObjectUrl(file.id);
      setPreviewFile({ file, url, ownsUrl: true });
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Önizleme açılamadı');
    }
  };

  const imageFiles = attachments.filter(isImageAttachment);
  const audioFiles = attachments.filter((f) => !isImageAttachment(f) && isAudioAttachment(f));
  const docFiles = attachments.filter((f) => !isImageAttachment(f) && !isAudioAttachment(f));

  return (
    <div className="mt-2 space-y-2">
      {actionError && <p className="text-xs text-rose-400">{actionError}</p>}

      {imageFiles.length > 0 && (
        <div className="flex flex-wrap gap-2.5">
          {imageFiles.map((file) => (
            <InlineImageThumb
              key={file.id}
              file={file}
              onPreview={handlePreview}
              onDownload={handleDownload}
            />
          ))}
        </div>
      )}

      {audioFiles.length > 0 && (
        <div className="space-y-2">
          {audioFiles.map((file) => (
            <InlineAudioPlayer
              key={file.id}
              file={file}
              onDownload={handleDownload}
            />
          ))}
        </div>
      )}

      {docFiles.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {docFiles.map((file) => {
            const isPdf = isPdfAttachment(file);
            return (
              <div
                key={file.id}
                className="flex items-center gap-2 px-2.5 py-1.5 rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-xs"
              >
                <FileText className="w-3.5 h-3.5 text-[#D1D5DB] shrink-0" />
                <span className="max-w-[200px] truncate text-white">{file.original_name}</span>
                {file.size_bytes > 0 && (
                  <span className="text-[#9CA3AF] font-mono tabular-nums text-[10px]">
                    {(file.size_bytes / 1024).toFixed(0)} KB
                  </span>
                )}
                {isPdf && (
                  <button
                    type="button"
                    onClick={() => handlePreview(file)}
                    className="text-[#D1D5DB] hover:text-white transition-colors cursor-pointer"
                    title="Görüntüle"
                  >
                    <Eye className="w-3.5 h-3.5" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => handleDownload(file)}
                  className="text-[#D1D5DB] hover:text-white transition-colors cursor-pointer"
                  title="İndir"
                >
                  <Download className="w-3.5 h-3.5" />
                </button>
              </div>
            );
          })}
        </div>
      )}

      <AttachmentPreviewModal
        previewFile={previewFile}
        onClose={() => setPreviewFile(null)}
        onDownload={handleDownload}
      />
    </div>
  );
};
