import type { Viewport } from "next";
import { PlayLobbyClient } from "./PlayLobbyClient";

export const viewport: Viewport = {
  themeColor: "#0A0B0E",
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
  viewportFit: "cover",
};

export default async function PlayRoomPage({
  params,
}: {
  params: Promise<{ code: string }>;
}) {
  const { code } = await params;
  const roomCode = code.trim().toUpperCase();

  return <PlayLobbyClient roomCode={roomCode} />;
}
