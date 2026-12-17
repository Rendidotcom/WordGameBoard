export interface RoomUser {
  id: string;
  email?: string;
  user_metadata?: Record<string, unknown>;
}

export interface RoomRecord {
  code: string;
}

export function getRoom(code: string): RoomRecord | null;
export function getSyncedRoom(code: string, graceMs?: number): RoomRecord | null;
export function joinRoom(
  code: string,
  user: RoomUser,
): { ok: boolean; status?: number; error?: string; room?: RoomRecord };
export function startRoom(
  code: string,
  userId: string,
): { ok: boolean; error?: string; room?: RoomRecord };
export function setPlayerConnected(
  code: string,
  userId: string,
  connected: boolean,
): void;
export function updatePlayerEmblemInRooms(
  userId: string,
  equippedEmblem: string | null,
): string[];
export function submitRoomMove(
  code: string,
  user: RoomUser,
  placements: unknown,
  accessToken?: string | null,
): Promise<{
  ok: boolean;
  error?: string;
  room?: RoomRecord;
  move?: unknown;
  personalMove?: unknown;
  personalWallet?: unknown;
}>;
export function passRoomTurn(
  code: string,
  userId: string,
): { ok: boolean; error?: string; room?: RoomRecord };
export function swapRoomTiles(
  code: string,
  userId: string,
): { ok: boolean; error?: string; room?: RoomRecord };
export function finishRoomEarly(
  code: string,
  userId: string,
): { ok: boolean; error?: string; room?: RoomRecord };
export function addRoomChatMessage(
  code: string,
  user: RoomUser,
  rawText: unknown,
): { ok: boolean; reason?: string; error?: string; room?: RoomRecord; message?: unknown };
export function setRoomTimeoutBroadcast(
  callback: ((code: string, notice?: unknown) => void) | null,
): void;
export function serializeRoomForUser(room: unknown, userId: string): unknown;
