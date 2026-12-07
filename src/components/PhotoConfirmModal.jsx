import React, { useEffect, useMemo, useState } from 'react';
import { X, RotateCcw, RotateCw, Upload, ZoomIn } from 'lucide-react';
import {
  PHOTO_CONFIRM,
  emptyPhotoChecks,
  allPhotoChecksConfirmed,
  photoZoomMax,
  probeImageDimensions,
} from '../utils/mediaStandards';

// Photo confirmation step (pattern supplied by Emmanuel from a competitor's
// photo editor): after a teacher picks a profile photo — and AFTER the
// existing 800×800 / file-type validation has passed on the original file —
// the photo is shown large in a circular crop preview with zoom + rotate,
// and the teacher must tick all three "best photo" checks before Upload is
// enabled. Cancel returns without saving anything.
//
// Props:
//   file      — the validated File the teacher selected
//   onConfirm — (editedFile) => void; parent performs the actual upload
//   onCancel  — () => void
export default function PhotoConfirmModal({ file, onCancel, onConfirm }) {
  const [previewUrl, setPreviewUrl] = useState('');
  const [dims, setDims] = useState({ width: 0, height: 0 });
  const [zoom, setZoom] = useState(1);
  const [rotation, setRotation] = useState(0);
  const [checks, setChecks] = useState(emptyPhotoChecks);

  useEffect(() => {
    if (!file) return undefined;
    const url = URL.createObjectURL(file);
    setPreviewUrl(url);
    setZoom(1);
    setRotation(0);
    setChecks(emptyPhotoChecks());
    let live = true;
    probeImageDimensions(file).then((d) => { if (live) setDims(d); });
    return () => { live = false; URL.revokeObjectURL(url); };
  }, [file]);

  const maxZoom = useMemo(() => photoZoomMax(dims.width, dims.height), [dims]);
  const ready = allPhotoChecksConfirmed(checks);

  if (!file) return null;

  const toggleCheck = (i) => setChecks((prev) => prev.map((c, j) => (j === i ? !c : c)));

  return (
    <div className="fixed inset-0 z-[90] flex items-center justify-center bg-black/60 p-4" role="dialog" aria-modal="true" aria-label="Confirm profile photo">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md max-h-[92vh] overflow-y-auto">
        <div className="flex items-center justify-between px-5 pt-4">
          <h3 className="font-heading font-bold text-base text-concept-deep">Edit photo</h3>
          <button type="button" onClick={onCancel} aria-label="Cancel photo upload" className="text-concept-ink/50 hover:text-concept-ink cursor-pointer">
            <X className="w-5 h-5" />
          </button>
        </div>
        <p className="px-5 text-xs text-concept-ink/60">Make sure your face is clearly inside the circle.</p>

        {/* Circular crop preview */}
        <div className="flex justify-center py-4">
          <div className="w-64 h-64 rounded-full overflow-hidden border-4 border-concept-deep/15 bg-concept-mist/40 shadow-inner">
            {previewUrl && (
              <img
                src={previewUrl}
                alt="Your selected profile photo"
                className="w-full h-full object-cover"
                style={{ transform: `rotate(${rotation}deg) scale(${zoom})` }}
                draggable={false}
              />
            )}
          </div>
        </div>

        {/* Zoom + rotate controls */}
        <div className="px-5 flex items-center gap-4">
          <div className="flex items-center gap-2 flex-1">
            <ZoomIn className="w-4 h-4 text-concept-deep shrink-0" />
            <input
              type="range"
              min="1"
              max={maxZoom}
              step="0.1"
              value={Math.min(zoom, maxZoom)}
              onChange={(e) => setZoom(Number(e.target.value))}
              disabled={maxZoom <= 1}
              aria-label="Zoom"
              className="w-full accent-concept-gold"
            />
            <span className="text-[10px] font-bold text-concept-deep w-8">Zoom</span>
          </div>
          <button type="button" onClick={() => setRotation((r) => r - 90)} className="flex flex-col items-center text-[10px] font-bold text-concept-deep cursor-pointer" aria-label="Rotate left">
            <RotateCcw className="w-5 h-5" /> Left
          </button>
          <button type="button" onClick={() => setRotation((r) => r + 90)} className="flex flex-col items-center text-[10px] font-bold text-concept-deep cursor-pointer" aria-label="Rotate right">
            <RotateCw className="w-5 h-5" /> Right
          </button>
        </div>
        {maxZoom <= 1 && (
          <p className="px-5 mt-1 text-[10px] text-concept-ink/50">Zoom is limited so your photo stays at or above the 800×800 standard.</p>
        )}

        {/* Best-photo confirmation checks */}
        <div className="px-5 pt-4">
          <p className="font-heading font-bold text-sm text-concept-ink">{PHOTO_CONFIRM.heading}</p>
          <div className="mt-2 space-y-2">
            {PHOTO_CONFIRM.checks.map((label, i) => (
              <label key={label} className="flex items-start gap-2.5 text-sm text-concept-ink/85 cursor-pointer">
                <input
                  type="checkbox"
                  checked={checks[i]}
                  onChange={() => toggleCheck(i)}
                  className="mt-0.5 w-4 h-4 accent-concept-gold"
                />
                <span>{label}</span>
              </label>
            ))}
          </div>
          <p className="mt-3 text-xs text-concept-ink/60">{PHOTO_CONFIRM.helper}</p>
        </div>

        <div className="px-5 py-4 flex gap-3">
          <button
            type="button"
            onClick={onCancel}
            className="flex-1 py-3 rounded-full border border-concept-deep/25 text-concept-deep font-bold text-xs uppercase tracking-wider hover:bg-concept-green/5 cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={!ready}
            onClick={() => onConfirm({ zoom, rotation })}
            className="flex-1 py-3 rounded-full bg-concept-green text-white font-bold text-xs uppercase tracking-wider flex items-center justify-center gap-1.5 shadow disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
          >
            <Upload className="w-4 h-4" /> Upload
          </button>
        </div>
      </div>
    </div>
  );
}
