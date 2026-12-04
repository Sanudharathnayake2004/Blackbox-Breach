"use client";

import type { CSSProperties, HTMLAttributes, MouseEvent } from "react";

export type StealthViewportProps = HTMLAttributes<HTMLDivElement>;

export const STEALTH_GESTURE_LOCK_STYLE: CSSProperties = {
  touchAction: "none",
  userSelect: "none",
  WebkitUserSelect: "none",
  WebkitTouchCallout: "none",
  overscrollBehavior: "none",
};

/**
 * Full-viewport (100dvh) gesture-locked stealth container for the mobile controller.
 * Disables native scroll, pull-to-refresh, text selection, iOS callouts, and context menus.
 */
export function StealthViewport({
  className = "",
  style,
  onContextMenu,
  children,
  ...rest
}: StealthViewportProps) {
  const handleContextMenu = (event: MouseEvent<HTMLDivElement>) => {
    event.preventDefault();
    onContextMenu?.(event);
  };

  return (
    <div
      {...rest}
      onContextMenu={handleContextMenu}
      style={{ ...STEALTH_GESTURE_LOCK_STYLE, ...style }}
      className={`fixed inset-0 h-[100dvh] w-screen overflow-hidden bg-[#0A0B0E] select-none ${className}`}
    >
      {children}
    </div>
  );
}
