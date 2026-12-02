import type { Prisma } from '../../generated/prisma/client.js';
import {
  PARTICIPANT_SELECT,
  toParticipant,
} from '../sessions/participant.mapper.js';
import type { ConversationDto, MessageDto } from './dto/chat.dto.js';

/** Which column pair belongs to the viewer. */
export type Side = 'low' | 'high';

/** A message as stored (Prisma row or RETURNING row of the send query). */
export interface MessageRow {
  id: string;
  conversationId: string;
  senderId: string;
  seq: number;
  body: string;
  clientMessageId: string;
  createdAt: Date;
}

export const MESSAGE_SELECT = {
  id: true,
  conversationId: true,
  senderId: true,
  seq: true,
  body: true,
  clientMessageId: true,
  createdAt: true,
} as const satisfies Prisma.MessageSelect;

/** Everything a conversation card needs, in one query. Private user columns are never selected. */
export const CONVERSATION_INCLUDE = {
  userLow: { select: PARTICIPANT_SELECT },
  userHigh: { select: PARTICIPANT_SELECT },
  messages: { orderBy: { seq: 'desc' }, take: 1, select: MESSAGE_SELECT },
} as const satisfies Prisma.ConversationInclude;

export type ConversationRow = Prisma.ConversationGetPayload<{
  include: typeof CONVERSATION_INCLUDE;
}>;

interface Pair {
  userLowId: string;
  userHighId: string;
}
interface Watermarks extends Pair {
  lowLastReadSeq: number;
  highLastReadSeq: number;
}

/** The pair in stored order (UUIDs compare like PostgreSQL's uuid ordering when lower-case). */
export function orderedPair(a: string, b: string): [low: string, high: string] {
  return a < b ? [a, b] : [b, a];
}

export function sideOf(pair: Pair, userId: string): Side | null {
  if (pair.userLowId === userId) return 'low';
  if (pair.userHighId === userId) return 'high';
  return null;
}

export function otherParticipantId(pair: Pair, userId: string): string {
  return pair.userLowId === userId ? pair.userHighId : pair.userLowId;
}

/** The viewer's and the other student's read watermarks. */
export function watermarksFor(
  conv: Watermarks,
  userId: string,
): { mine: number; other: number } {
  return sideOf(conv, userId) === 'low'
    ? { mine: conv.lowLastReadSeq, other: conv.highLastReadSeq }
    : { mine: conv.highLastReadSeq, other: conv.lowLastReadSeq };
}

/** Messages after my watermark. My own messages move my watermark, so they never count. */
export function unreadCount(lastSeq: number, myLastReadSeq: number): number {
  return Math.max(0, lastSeq - myLastReadSeq);
}

/**
 * A message as `viewerId` sees it. Status and clientMessageId are only shown
 * on the viewer's own messages: SEEN once the other student's watermark reached it.
 */
export function toMessage(
  row: MessageRow,
  viewerId: string,
  otherLastReadSeq: number,
): MessageDto {
  const mine = row.senderId === viewerId;
  return {
    id: row.id,
    conversationId: row.conversationId,
    seq: row.seq,
    senderId: row.senderId,
    body: row.body,
    clientMessageId: mine ? row.clientMessageId : null,
    createdAt: row.createdAt.toISOString(),
    status: mine ? (row.seq <= otherLastReadSeq ? 'SEEN' : 'SENT') : null,
  };
}

export function toConversation(
  row: ConversationRow,
  viewerId: string,
  canSend: boolean,
): ConversationDto {
  const other = sideOf(row, viewerId) === 'low' ? row.userHigh : row.userLow;
  const marks = watermarksFor(row, viewerId);
  const last = row.messages[0];
  return {
    id: row.id,
    participant: toParticipant(other),
    lastSeq: row.lastSeq,
    lastMessage: last ? toMessage({ ...last }, viewerId, marks.other) : null,
    lastMessageAt: row.lastMessageAt?.toISOString() ?? null,
    unreadCount: unreadCount(row.lastSeq, marks.mine),
    myLastReadSeq: marks.mine,
    otherLastReadSeq: marks.other,
    canSend,
    createdAt: row.createdAt.toISOString(),
  };
}
