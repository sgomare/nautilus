'use client';

import { useCallback, useRef, useState } from 'react';
import { ALLOWED_UPLOAD_EXTENSIONS, DEFAULT_MAX_UPLOAD_BYTES } from '@nautilus/shared';
import { formatBytes } from '@/lib/format';

const MAX_BYTES = DEFAULT_MAX_UPLOAD_BYTES;

interface FileDropzoneProps {
  onFile: (file: File) => void;
  disabled?: boolean;
  /** 0-100 while uploading, or null when idle. */
  progress?: number | null;
  error?: string | null;
}

export function FileDropzone({ onFile, disabled, progress, error }: FileDropzoneProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragOver, setDragOver] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);

  const validateAndPick = useCallback(
    (file: File) => {
      setLocalError(null);
      const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
      const allowedExt = ALLOWED_UPLOAD_EXTENSIONS as readonly string[];
      const allowedTypes = ['image/png', 'image/jpeg', 'application/pdf'];
      if (!allowedExt.includes(ext) || !allowedTypes.includes(file.type)) {
        setLocalError('Unsupported file type. Please upload a PNG, JPG/JPEG or PDF.');
        return;
      }
      if (file.size > MAX_BYTES) {
        setLocalError(`File is too large (${formatBytes(file.size)}). Maximum size is ${formatBytes(MAX_BYTES)}.`);
        return;
      }
      if (file.size === 0) {
        setLocalError('The selected file is empty.');
        return;
      }
      onFile(file);
    },
    [onFile]
  );

  const busy = disabled || progress != null;

  return (
    <div>
      <div
        role="button"
        tabIndex={0}
        aria-label="Upload architecture diagram"
        onClick={() => !busy && inputRef.current?.click()}
        onKeyDown={(e) => {
          if ((e.key === 'Enter' || e.key === ' ') && !busy) inputRef.current?.click();
        }}
        onDragOver={(e) => {
          e.preventDefault();
          if (!busy) setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragOver(false);
          if (busy) return;
          const file = e.dataTransfer.files?.[0];
          if (file) validateAndPick(file);
        }}
        className={`flex cursor-pointer flex-col items-center justify-center gap-3 rounded-xl border-2 border-dashed px-6 py-12 text-center transition ${
          dragOver ? 'border-blue-500 bg-blue-50' : 'border-slate-300 bg-slate-50 hover:border-blue-400 hover:bg-blue-50/40'
        } ${busy ? 'pointer-events-none opacity-60' : ''}`}
      >
        <div className="flex h-12 w-12 items-center justify-center rounded-full bg-navy-900 text-xl text-white">⬆</div>
        <div>
          <p className="text-sm font-semibold text-navy-900">Drag &amp; drop your architecture diagram here</p>
          <p className="mt-1 text-xs text-slate-500">or click to browse — PNG, JPG/JPEG or PDF, up to {formatBytes(MAX_BYTES)}</p>
        </div>
        <input
          ref={inputRef}
          type="file"
          accept=".png,.jpg,.jpeg,.pdf,image/png,image/jpeg,application/pdf"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) validateAndPick(file);
            e.target.value = '';
          }}
        />
      </div>

      {progress != null && (
        <div className="mt-4">
          <div className="mb-1 flex justify-between text-xs text-slate-600">
            <span>Uploading…</span>
            <span>{Math.round(progress)}%</span>
          </div>
          <div className="h-2 w-full overflow-hidden rounded-full bg-slate-200">
            <div className="h-full rounded-full bg-blue-600 transition-all" style={{ width: `${progress}%` }} />
          </div>
        </div>
      )}

      {(error || localError) && <p className="mt-3 text-sm text-red-600">{error ?? localError}</p>}
    </div>
  );
}