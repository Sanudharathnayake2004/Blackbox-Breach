import { PlayLobbyClient } from "./PlayLobbyClient";

export default async function PlayRoomPage({
  params,
}: {
  params: Promise<{ code: string }>;
}) {
  const { code } = await params;
  const roomCode = code.trim().toUpperCase();

  return <PlayLobbyClient roomCode={roomCode} />;
}
