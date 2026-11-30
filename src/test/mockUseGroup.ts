/**
 * A controllable stand-in for the group data hooks, shared by the page and
 * panel tests. Tests set `groupState` and inspect `spies`.
 */
import { vi } from "vitest";
import type { GroupEvent, GroupMember, ListedMessage } from "@/hooks/useGroup";

export const groupState = {
  members: [] as GroupMember[],
  myRole: "member" as "admin" | "member",
  prefs: { muted_until: null as string | null, cleared_at: null as string | null },
  counts: { media: 0, links: 0, docs: 0 },
  mediaRows: [] as ListedMessage[],
  starredIds: new Set<string>(),
  starredMessages: [] as ListedMessage[],
  storage: { usage: [] as { kind: string; items: number; bytes: number }[], largest: [] as ListedMessage[] },
  events: [] as GroupEvent[],
};

const mutation = (fn: ReturnType<typeof vi.fn>) => ({ mutateAsync: fn, mutate: fn, isPending: false });

export const spies = {
  addMembers: vi.fn(async (_ids: string[]) => undefined),
  removeMember: vi.fn(async (_id: string) => undefined),
  setRole: vi.fn(async (_a: { userId: string; role: string }) => undefined),
  setTag: vi.fn(async (_a: { userId: string; tag: string | null }) => undefined),
  leaveGroup: vi.fn(async () => undefined),
  updateGroup: vi.fn(async (_p: Record<string, unknown>) => undefined),
  uploadAvatar: vi.fn(async (_f: File) => undefined),
  setMutedUntil: vi.fn(async (_v: string | null) => undefined),
  clearChat: vi.fn(async () => undefined),
  toggleStar: vi.fn((_a: { messageId: string; starred: boolean }) => undefined),
  deleteAttachment: vi.fn(async (_a: { messageId: string; path: string | null }) => undefined),
};

export function resetGroupMocks() {
  Object.assign(groupState, {
    members: [], myRole: "member", prefs: { muted_until: null, cleared_at: null }, counts: { media: 0, links: 0, docs: 0 },
    mediaRows: [], starredIds: new Set<string>(), starredMessages: [], storage: { usage: [], largest: [] }, events: [],
  });
  Object.values(spies).forEach((s) => s.mockClear());
}

const query = <T,>(data: T) => ({ data, isLoading: false, isError: false, refetch: vi.fn(), hasNextPage: false, isFetchingNextPage: false, fetchNextPage: vi.fn() });

export const useGroupModule = {
  useGroupMembers: () => ({
    members: groupState.members, myRole: groupState.myRole, isLoading: false,
    addMembers: mutation(spies.addMembers), removeMember: mutation(spies.removeMember),
    setRole: mutation(spies.setRole), setTag: mutation(spies.setTag), leaveGroup: mutation(spies.leaveGroup),
  }),
  useGroupDetails: () => ({ updateGroup: mutation(spies.updateGroup), uploadAvatar: mutation(spies.uploadAvatar) }),
  useMemberPrefs: () => ({ prefs: groupState.prefs, setMutedUntil: mutation(spies.setMutedUntil), clearChat: mutation(spies.clearChat) }),
  useStarredIds: () => query(groupState.starredIds),
  useToggleStar: () => mutation(spies.toggleStar),
  useStarredMessages: () => query(groupState.starredMessages),
  useConversationSearch: () => query([] as ListedMessage[]),
  useGroupMediaCounts: () => query(groupState.counts),
  useGroupMedia: () => ({ ...query({ pages: [{ rows: groupState.mediaRows, next: null }] }) }),
  useGroupStorage: () => query(groupState.storage),
  useGroupEvents: () => query(groupState.events),
  useDeleteOwnAttachment: () => mutation(spies.deleteAttachment),
  useSignedUrls: () => query(new Map<string, string>()),
  useProfilesByIds: () => query(new Map()),
  linksFromMessages: (rows: ListedMessage[]) =>
    rows.flatMap((m) => (m.content.match(/https?:\/\/\S+/g) ?? []).map((url) => ({ url, messageId: m.id, senderId: m.sender_id, createdAt: m.created_at }))),
};
