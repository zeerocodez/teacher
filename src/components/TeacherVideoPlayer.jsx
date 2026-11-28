import React from 'react';
import { getPlayableVideoSource } from '../utils/avatar';

// ONE shared video player — used by Admin vetting, TeacherPublicProfile,
// Marketplace and the App video modal so a teacher's intro video plays
// identically (or shows the same honest "unavailable" state) everywhere.
export default function TeacherVideoPlayer({ videoUrl, teacherName = 'Teacher', className = '' }) {
  const source = getPlayableVideoSource(videoUrl);
  if (!source) {
    return (
      <div className={`flex items-center justify-center rounded-xl bg-[#1C2B22] text-[#FBF8F3] text-sm p-6 text-center ${className}`} role="note">
        <span>No playable intro video is available for {teacherName} yet. If a video was uploaded as a temporary browser file it cannot be shared — please ask the teacher to re-upload it.</span>
      </div>
    );
  }
  if (source.kind === 'file') {
    return (
      <video controls playsInline preload="metadata" className={`w-full rounded-xl bg-black ${className}`} src={source.src}>
        Your browser does not support video playback.
      </video>
    );
  }
  return (
    <div className={`relative w-full overflow-hidden rounded-xl bg-black ${className}`} style={{ aspectRatio: '16 / 9' }}>
      <iframe
        title={`${teacherName} — intro video`}
        src={source.src}
        className="absolute inset-0 h-full w-full"
        allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
        allowFullScreen
      />
    </div>
  );
}
