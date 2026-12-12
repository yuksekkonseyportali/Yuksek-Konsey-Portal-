import React, { useEffect, useState } from 'react';
import { Download, Eye, FileText, Image as ImageIcon, Paperclip, Upload, X } from 'lucide-react';
import {
  downloadFirestoreFile,
  fetchFileObjectUrl,
  uploadFilesToFirestore,
} from '../lib/portalStore';
import type { FileAttachment, PortalUser } from '../types/portal';

interface AttachmentUploaderProps {
  attachments: FileAttachment[];
  onChange: (next: FileAttachment[]) => void;
  currentUser: PortalUser;
  category?: string;
  visibility?: 'all' | 'council' | 'unit' | 'executive' | 'roster' | 'exam';
  councilId?: string | null;
  unitId?: string | null;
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
  label = 'Fotoğraf veya Belge Ekle',
  accept = 'image/*,.pdf,.doc,.docx,.xls,.xlsx,.txt,.csv',
}) => {
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);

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

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs font-medium text-[#BFB5AC]">{label}</span>
        <label className="inline-flex items-center gap-2 px-3 py-1.5 text-xs font-medium rounded-lg border border-[#342931] bg-[#161218] text-[#E2C483] hover:border-[#C8A45D]/60 cursor-pointer transition-colors whitespace-nowrap">
          <Upload className="w-3.5 h-3.5" />
          <span>{uploading ? 'Yükleniyor...' : 'Dosya / Fotoğraf Seç'}</span>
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
      {attachments.length > 0 && (
        <div className="space-y-1.5 pt-1">
          {attachments.map((file) => (
            <div
              key={file.id}
              className="flex items-center justify-between gap-2 px-3 py-1.5 rounded-lg border border-[#261F27] bg-[#0E0C10] text-xs"
            >
              <div className="flex items-center gap-2 min-w-0">
                <Paperclip className="w-3.5 h-3.5 text-[#C8A45D] shrink-0" />
                <span className="truncate text-[#F3EFE8]">{file.original_name}</span>
                <span className="text-[#8E847C] font-mono tabular-nums shrink-0">
                  {(file.size_bytes / 1024).toFixed(1)} KB
                </span>
              </div>
              <button
                type="button"
                onClick={() => onChange(attachments.filter((a) => a.id !== file.id))}
                className="p-1 text-[#8E847C] hover:text-rose-400 transition-colors"
                title="Eki kaldır"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

export const AttachmentList: React.FC<{ attachments?: FileAttachment[] }> = ({ attachments }) => {
  const [previewFile, setPreviewFile] = useState<{ file: FileAttachment; url: string } | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  useEffect(() => {
    return () => {
      if (previewFile?.url) URL.revokeObjectURL(previewFile.url);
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

  const handlePreview = async (file: FileAttachment) => {
    setActionError(null);
    try {
      const url = await fetchFileObjectUrl(file.id);
      setPreviewFile({ file, url });
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Önizleme açılamadı');
    }
  };

  return (
    <div className="mt-2 space-y-1.5">
      {actionError && <p className="text-xs text-rose-400">{actionError}</p>}
      <div className="flex flex-wrap gap-2">
        {attachments.map((file) => {
          const isImage = file.mime_type.startsWith('image/');
          const isPdf = file.mime_type === 'application/pdf';
          return (
            <div
              key={file.id}
              className="flex items-center gap-2 px-2.5 py-1.5 rounded-lg border border-[#2A2229] bg-[#120F14] text-xs"
            >
              {isImage ? (
                <ImageIcon className="w-3.5 h-3.5 text-[#C8A45D] shrink-0" />
              ) : (
                <FileText className="w-3.5 h-3.5 text-[#C8A45D] shrink-0" />
              )}
              <span className="max-w-[180px] truncate text-[#E8E1D8]">{file.original_name}</span>
              {(isImage || isPdf) && (
                <button
                  type="button"
                  onClick={() => handlePreview(file)}
                  className="text-[#C8A45D] hover:text-[#F3EFE8] transition-colors"
                  title="Görüntüle"
                >
                  <Eye className="w-3.5 h-3.5" />
                </button>
              )}
              <button
                type="button"
                onClick={() => handleDownload(file)}
                className="text-[#BFB5AC] hover:text-[#F3EFE8] transition-colors"
                title="İndir"
              >
                <Download className="w-3.5 h-3.5" />
              </button>
            </div>
          );
        })}
      </div>

      {previewFile && (
        <div
          className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setPreviewFile(null)}
        >
          <div
            className="max-w-4xl w-full max-h-[88vh] bg-[#120F14] border border-[#342931] rounded-xl overflow-hidden flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-4 py-3 border-b border-[#261F27]">
              <span className="text-sm font-medium text-[#F3EFE8] truncate">
                {previewFile.file.original_name}
              </span>
              <button
                type="button"
                onClick={() => setPreviewFile(null)}
                className="px-3 py-1 text-xs rounded-md border border-[#342931] text-[#BFB5AC] hover:text-[#F3EFE8]"
              >
                Kapat
              </button>
            </div>
            <div className="flex-1 overflow-auto p-4 flex items-center justify-center bg-[#09080A]">
              {previewFile.file.mime_type.startsWith('image/') ? (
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
      )}
    </div>
  );
};
