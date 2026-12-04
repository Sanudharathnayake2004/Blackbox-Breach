/**
 * Decoupled RoomEngine stub.
 *
 * Architecture rule (GEMINI.md):
 * This module MUST remain pure TypeScript with ZERO Socket.IO imports.
 * In Phase 3, RoomEngine will own all match state transitions, the 10 Hz Crisis
 * physics/math loop, Glitch Surges, heat/lockouts, and Blackbox telemetry.
 */
export class RoomEngine {
  public readonly roomCode: string;

  constructor(roomCode: string) {
    this.roomCode = roomCode;
  }
}
