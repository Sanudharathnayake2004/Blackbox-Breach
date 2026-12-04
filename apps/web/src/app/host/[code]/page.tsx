import { HostLobbyClient } from "./HostLobbyClient";

export default async function HostRoomPage({
  params,
}: {
  params: Promise<{ code: string }>;
}) {
  const { code } = await params;
  const roomCode = code.trim().toUpperCase();

  return <HostLobbyClient roomCode={roomCode} />;
}
