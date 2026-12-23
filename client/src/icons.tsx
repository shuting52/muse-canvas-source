// Small stroke icon set drawn inline (24×24, currentColor), so the
// canvas needs no icon package.
import type { ReactNode } from "react";

function base(children: ReactNode, size = 18) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {children}
    </svg>
  );
}

export const IconText = ({ size }: { size?: number }) =>
  base(
    <>
      <path d="M5 6V4h14v2" />
      <path d="M12 4v16" />
      <path d="M9 20h6" />
    </>,
    size,
  );

export const IconImage = ({ size }: { size?: number }) =>
  base(
    <>
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <circle cx="9" cy="10" r="2" />
      <path d="m4 18 5-5 3 3 3-3 5 5" />
    </>,
    size,
  );

export const IconVideo = ({ size }: { size?: number }) =>
  base(
    <>
      <rect x="3" y="5" width="18" height="14" rx="2" />
      <path d="M3 9h18M3 15h18M7 5v14M17 5v14" />
      <path d="m10.5 9.8 4 2.2-4 2.2z" fill="currentColor" stroke="none" />
    </>,
    size,
  );

export const IconAudio = ({ size }: { size?: number }) =>
  base(
    <>
      <path d="M4 10v4M8 7v10M12 4v16M16 8v8M20 10v4" />
    </>,
    size,
  );

export const IconScript = ({ size }: { size?: number }) =>
  base(
    <>
      <path d="M6 3h9l4 4v14a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z" />
      <path d="M14 3v5h5" />
      <path d="M9 12h6M9 16h6" />
    </>,
    size,
  );

export const IconPlus = ({ size }: { size?: number }) =>
  base(
    <>
      <path d="M12 5v14M5 12h14" />
    </>,
    size,
  );

export const IconMinus = ({ size }: { size?: number }) =>
  base(
    <>
      <path d="M5 12h14" />
    </>,
    size,
  );

export const IconCopy = ({ size }: { size?: number }) =>
  base(
    <>
      <rect x="9" y="9" width="11" height="11" rx="2" />
      <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
    </>,
    size,
  );

export const IconTrash = ({ size }: { size?: number }) =>
  base(
    <>
      <path d="M4 7h16M9 7V4h6v3M6 7l1 13a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1l1-13" />
      <path d="M10 11v6M14 11v6" />
    </>,
    size,
  );

export const IconSearch = ({ size }: { size?: number }) =>
  base(
    <>
      <circle cx="11" cy="11" r="7" />
      <path d="m20 20-3.8-3.8" />
    </>,
    size,
  );

export const IconDownload = ({ size }: { size?: number }) =>
  base(
    <>
      <path d="M12 4v11M7 11l5 5 5-5" />
      <path d="M4 20h16" />
    </>,
    size,
  );

export const IconUpload = ({ size }: { size?: number }) =>
  base(
    <>
      <path d="M12 15V4M7 8l5-5 5 5" />
      <path d="M4 20h16" />
    </>,
    size,
  );

export const IconEraser = ({ size }: { size?: number }) =>
  base(
    <>
      <path d="m7 20-4-4L15 4l5 5-8 8H7" />
      <path d="M7 20h13" />
    </>,
    size,
  );

export const IconFit = ({ size }: { size?: number }) =>
  base(
    <>
      <path d="M4 9V5a1 1 0 0 1 1-1h4M15 4h4a1 1 0 0 1 1 1v4M20 15v4a1 1 0 0 1-1 1h-4M9 20H5a1 1 0 0 1-1-1v-4" />
    </>,
    size,
  );

export const IconLayout = ({ size }: { size?: number }) =>
  base(
    <>
      <rect x="3" y="4" width="7" height="7" rx="1.5" />
      <rect x="14" y="4" width="7" height="7" rx="1.5" />
      <rect x="3" y="14" width="7" height="7" rx="1.5" />
      <rect x="14" y="14" width="7" height="7" rx="1.5" />
    </>,
    size,
  );

export const IconSparkles = ({ size }: { size?: number }) =>
  base(
    <>
      <path d="M12 3l1.7 5.3L19 10l-5.3 1.7L12 17l-1.7-5.3L5 10l5.3-1.7z" />
      <path d="M19 15.5l.8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8z" />
    </>,
    size,
  );

export const IconX = ({ size }: { size?: number }) =>
  base(
    <>
      <path d="m6 6 12 12M18 6 6 18" />
    </>,
    size,
  );

export const IconCheck = ({ size }: { size?: number }) =>
  base(
    <>
      <path d="m4.5 12.5 5 5 10-11" />
    </>,
    size,
  );

export const IconLink = ({ size }: { size?: number }) =>
  base(
    <>
      <path d="M10 14a4 4 0 0 0 6 0l3-3a4 4 0 1 0-6-6l-1.5 1.5" />
      <path d="M14 10a4 4 0 0 0-6 0l-3 3a4 4 0 1 0 6 6L12.5 17.5" />
    </>,
    size,
  );

export const IconMenu = ({ size }: { size?: number }) =>
  base(<><path d="M4 7h16M4 12h16M4 17h16" /></>, size);

export const IconGauge = ({ size }: { size?: number }) =>
  base(
    <>
      <path d="M4 15a8 8 0 1 1 16 0" />
      <path d="M12 15l4.2-4.2" />
      <circle cx="12" cy="15" r="1.4" />
      <path d="M3 19h18" />
    </>,
    size,
  );

export const IconWorkflow = ({ size }: { size?: number }) =>
  base(
    <>
      <rect x="3" y="3" width="7" height="7" rx="1.5" />
      <rect x="14" y="14" width="7" height="7" rx="1.5" />
      <path d="M10 6.5h6a2 2 0 0 1 2 2V14M14 17.5H8a2 2 0 0 1-2-2V10" />
    </>,
    size,
  );

export const IconAsset = ({ size }: { size?: number }) =>
  base(
    <>
      <path d="m12 3 9 5-9 5-9-5z" />
      <path d="m3 13 9 5 9-5" />
    </>,
    size,
  );

export const IconHistory = ({ size }: { size?: number }) =>
  base(
    <>
      <path d="M3.5 12a8.5 8.5 0 1 1 2.5 6" />
      <path d="M3.5 18.5v-5h5" />
      <path d="M12 8v4.5l3 2" />
    </>,
    size,
  );

export const IconChevronDown = ({ size }: { size?: number }) =>
  base(<path d="m6 9 6 6 6-6" />, size);

export const IconChevronUp = ({ size }: { size?: number }) =>
  base(<path d="m6 15 6-6 6 6" />, size);

export const IconChevronLeft = ({ size }: { size?: number }) =>
  base(<path d="m15 6-6 6 6 6" />, size);

export const IconChevronRight = ({ size }: { size?: number }) =>
  base(<path d="m9 6 6 6-6 6" />, size);

export const IconGroup = ({ size }: { size?: number }) =>
  base(
    <>
      <rect x="3" y="3" width="18" height="18" rx="2" strokeDasharray="4 3" />
      <rect x="7" y="7" width="4.5" height="4.5" rx="1" />
      <rect x="12.5" y="12.5" width="4.5" height="4.5" rx="1" />
    </>,
    size,
  );

export const IconWand = ({ size }: { size?: number }) =>
  base(
    <>
      <path d="m5 19 9.5-9.5" />
      <path d="M15 4l.6 1.9L17.5 6.5l-1.9.6L15 9l-.6-1.9L12.5 6.5l1.9-.6z" />
      <path d="M19.5 10.5l.4 1.1 1.1.4-1.1.4-.4 1.1-.4-1.1-1.1-.4 1.1-.4z" />
    </>,
    size,
  );

export const IconClapper = ({ size }: { size?: number }) =>
  base(
    <>
      <rect x="3" y="9" width="18" height="11" rx="2" />
      <path d="M3.5 9 5 4.5A1.5 1.5 0 0 1 6.8 3.4l12.4 3A1.5 1.5 0 0 1 20.3 8L20 9" />
      <path d="m8 4.6 2.5 3.4M13 5.8l2.5 3.4" />
    </>,
    size,
  );

export const IconCharacter = ({ size }: { size?: number }) =>
  base(
    <>
      <circle cx="12" cy="8" r="3.5" />
      <path d="M5 20c.8-3.2 3.6-5 7-5s6.2 1.8 7 5" />
    </>,
    size,
  );

export const IconFilm = ({ size }: { size?: number }) =>
  base(
    <>
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <path d="M8 4v16M16 4v16M3 9h5M3 15h5M16 9h5M16 15h5" />
    </>,
    size,
  );

export const IconPencil = ({ size }: { size?: number }) =>
  base(
    <>
      <path d="M16.5 4.5a2.1 2.1 0 0 1 3 3L8 19l-4 1 1-4z" />
      <path d="m14.5 6.5 3 3" />
    </>,
    size,
  );

export const IconAt = ({ size }: { size?: number }) =>
  base(
    <>
      <circle cx="12" cy="12" r="4" />
      <path d="M16 8v5a2.5 2.5 0 0 0 5 0v-1a9 9 0 1 0-3.5 7.4" />
    </>,
    size,
  );

export const IconFolder = ({ size }: { size?: number }) =>
  base(
    <>
      <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
    </>,
    size,
  );

export const IconSliders = ({ size }: { size?: number }) =>
  base(
    <>
      <path d="M4 7h9M17 7h3M4 17h3M11 17h9" />
      <circle cx="15" cy="7" r="2.2" />
      <circle cx="9" cy="17" r="2.2" />
    </>,
    size,
  );

export const IconArrowUp = ({ size }: { size?: number }) =>
  base(
    <>
      <path d="M12 19V5M6 11l6-6 6 6" />
    </>,
    size,
  );

export const IconCube = ({ size }: { size?: number }) =>
  base(
    <>
      <path d="m12 3 8 4.5v9L12 21l-8-4.5v-9z" />
      <path d="m4 7.5 8 4.5 8-4.5M12 12v9" />
    </>,
    size,
  );

export const IconTarget = ({ size }: { size?: number }) =>
  base(
    <>
      <circle cx="12" cy="12" r="8.5" />
      <circle cx="12" cy="12" r="4.5" />
      <circle cx="12" cy="12" r="1" fill="currentColor" stroke="none" />
    </>,
    size,
  );

export const IconListManage = ({ size }: { size?: number }) =>
  base(
    <>
      <path d="M9 6h11M9 12h11M9 18h11" />
      <path d="m4 5 1 1 2-2M4 11l1 1 2-2M4 17l1 1 2-2" />
    </>,
    size,
  );

export const IconBot = ({ size }: { size?: number }) =>
  base(
    <>
      <rect x="4" y="8" width="16" height="11" rx="2.5" />
      <path d="M12 8V4M9 4h6" />
      <circle cx="9" cy="13.5" r="1" fill="currentColor" stroke="none" />
      <circle cx="15" cy="13.5" r="1" fill="currentColor" stroke="none" />
      <path d="M9.5 16.5h5" />
    </>,
    size,
  );

export const IconPenSquare = ({ size }: { size?: number }) =>
  base(
    <>
      <path d="M12 20h9" />
      <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z" />
    </>,
    size,
  );

export const IconTemplate = ({ size }: { size?: number }) =>
  base(
    <>
      <rect x="3" y="3" width="8" height="8" rx="1.5" />
      <rect x="13" y="3" width="8" height="8" rx="1.5" />
      <rect x="3" y="13" width="8" height="8" rx="1.5" />
      <path d="M17 13v8M13 17h8" />
    </>,
    size,
  );

export const IconBulb = ({ size }: { size?: number }) =>
  base(
    <>
      <path d="M9 18h6M10 21h4" />
      <path d="M12 3a6 6 0 0 1 3.5 10.9c-.7.5-1 1.2-1 2.1h-5c0-.9-.3-1.6-1-2.1A6 6 0 0 1 12 3z" />
    </>,
    size,
  );

export const IconPlay = ({ size }: { size?: number }) =>
  base(<path d="M7 4.5v15l13-7.5z" fill="currentColor" stroke="none" />, size);

export const IconPause = ({ size }: { size?: number }) =>
  base(
    <>
      <rect x="6" y="4.5" width="4" height="15" rx="1" fill="currentColor" stroke="none" />
      <rect x="14" y="4.5" width="4" height="15" rx="1" fill="currentColor" stroke="none" />
    </>,
    size,
  );

export const IconExpand = ({ size }: { size?: number }) =>
  base(
    <>
      <path d="M9 4H4v5M15 4h5v5M9 20H4v-5M15 20h5v-5" />
    </>,
    size,
  );

export const IconVolume = ({ size }: { size?: number }) =>
  base(
    <>
      <path d="M4 9.5v5h3.5L12 19V5L7.5 9.5H4z" fill="currentColor" stroke="none" />
      <path d="M15.5 9.5a4 4 0 0 1 0 5M18 7a7.5 7.5 0 0 1 0 10" />
    </>,
    size,
  );

export const IconVolumeMute = ({ size }: { size?: number }) =>
  base(
    <>
      <path d="M4 9.5v5h3.5L12 19V5L7.5 9.5H4z" fill="currentColor" stroke="none" />
      <path d="m16 9.5 5 5M21 9.5l-5 5" />
    </>,
    size,
  );

/* --- Liquid Glass era icons (2026-12-17) --- */

export const IconCompose = ({ size }: { size?: number }) =>
  base(
    <>
      <circle cx="6" cy="6" r="3" />
      <circle cx="6" cy="18" r="3" />
      <path d="M8.1 7.9 20 19M8.1 16.1 20 5" strokeDasharray="3.2 2.6" />
    </>,
    size,
  );

export const IconArrowLeft = ({ size }: { size?: number }) =>
  base(
    <>
      <path d="M19 12H5" />
      <path d="m11 6-6 6 6 6" />
    </>,
    size,
  );

export const IconHome = ({ size }: { size?: number }) =>
  base(
    <>
      <path d="m3 10.5 9-7.5 9 7.5" />
      <path d="M5 9.5V21h14V9.5" />
      <path d="M9.5 21v-6h5v6" />
    </>,
    size,
  );

export const IconCanvasTab = ({ size }: { size?: number }) =>
  base(
    <>
      <rect x="3" y="3" width="18" height="18" rx="4" />
      <path d="M12 8v8M8 12h8" />
    </>,
    size,
  );

export const IconChat = ({ size }: { size?: number }) =>
  base(
    <>
      <path d="M21 11.5a8.5 8.5 0 0 1-8.5 8.5c-1.5 0-3-.4-4.2-1.1L3 20l1.1-5.3A8.5 8.5 0 1 1 21 11.5Z" />
      <path d="M8.5 10.5h.01M12.5 10.5h.01M16.5 10.5h.01" strokeWidth="2.6" />
    </>,
    size,
  );

export const IconUser = ({ size }: { size?: number }) =>
  base(
    <>
      <circle cx="12" cy="8" r="4" />
      <path d="M4.5 21c1.2-3.6 4-5.5 7.5-5.5s6.3 1.9 7.5 5.5" />
    </>,
    size,
  );

// 设置（齿轮）图标 — v0.10.1: bottom tab「设置」.
export const IconSettings = ({ size }: { size?: number }) =>
  base(
    <>
      <path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z" />
      <circle cx="12" cy="12" r="3" />
    </>,
    size,
  );

export const IconUndo = ({ size }: { size?: number }) =>
  base(
    <>
      <path d="M8.5 5.5 4 10l4.5 4.5" />
      <path d="M4 10h9a7 7 0 0 1 0 14h-3" transform="translate(0 -3)" />
    </>,
    size,
  );

export const IconRedo = ({ size }: { size?: number }) =>
  base(
    <>
      <path d="m15.5 5.5 4.5 4.5-4.5 4.5" />
      <path d="M20 10h-9a7 7 0 0 0 0 14h3" transform="translate(0 -3)" />
    </>,
    size,
  );

export const IconBolt = ({ size }: { size?: number }) =>
  base(<path d="M13 2 4.5 13.5H11L9.5 22 19 10h-6.5L13 2Z" />, size);

export const IconMore = ({ size }: { size?: number }) =>
  base(
    <path d="M5 12h.01M12 12h.01M19 12h.01" strokeWidth="2.8" />,
    size,
  );

export const IconStop = ({ size }: { size?: number }) =>
  base(<rect x="6" y="6" width="12" height="12" rx="2.5" fill="currentColor" stroke="none" />, size);

export const IconMic = ({ size }: { size?: number }) =>
  base(
    <>
      <rect x="9" y="2.5" width="6" height="11" rx="3" />
      <path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3.5M8.5 21.5h7" />
    </>,
    size,
  );

// 电商工坊 / 电商技能.
export const IconCart = ({ size }: { size?: number }) =>
  base(
    <>
      <path d="M3 4h2.2l2.3 11.2a1.8 1.8 0 0 0 1.8 1.4h7.9a1.8 1.8 0 0 0 1.8-1.4L20.5 8H6" />
      <circle cx="10" cy="20.4" r="1.3" fill="currentColor" stroke="none" />
      <circle cx="17.5" cy="20.4" r="1.3" fill="currentColor" stroke="none" />
    </>,
    size,
  );

// Asset lock （只改指定资产）: locked nodes are never regenerated,
// deleted or moved until the user unlocks them.
export const IconLock = ({ size }: { size?: number }) =>
  base(
    <>
      <rect x="5" y="11" width="14" height="9.5" rx="2.5" />
      <path d="M8.5 11V8a3.5 3.5 0 0 1 7 0v3" />
      <path d="M12 15.2v1.8" />
    </>,
    size,
  );

export const IconUnlock = ({ size }: { size?: number }) =>
  base(
    <>
      <rect x="5" y="11" width="14" height="9.5" rx="2.5" />
      <path d="M8.5 11V8a3.5 3.5 0 0 1 6.9-.8" />
      <path d="M12 15.2v1.8" />
    </>,
    size,
  );

// 作品广场：浏览量（眼睛）与查看制作（图层）。
export const IconEye = ({ size }: { size?: number }) =>
  base(
    <>
      <path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z" />
      <circle cx="12" cy="12" r="3" />
    </>,
    size,
  );

export const IconLayers = ({ size }: { size?: number }) =>
  base(
    <>
      <path d="m12 3 9 5-9 5-9-5 9-5z" />
      <path d="m3 13 9 5 9-5" />
    </>,
    size,
  );

export const IconMusic = ({ size }: { size?: number }) =>
  base(
    <>
      <path d="M9 18V5l12-2v13" />
      <circle cx="6" cy="18" r="3" />
      <circle cx="18" cy="16" r="3" />
    </>,
    size,
  );
